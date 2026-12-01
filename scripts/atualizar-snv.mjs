/* Gera a base própria do SNV do app (data/snv/) a partir do GeoServer público do DNIT (INDE).

   Uso:
     node scripts/atualizar-snv.mjs                      baixa a camada mais nova do SNV
     FORCAR=1 node scripts/atualizar-snv.mjs             refaz mesmo se a versão já estiver na base
     node scripts/atualizar-snv.mjs --geojson arq.json --versao 202610a   processa um GeoJSON local (teste)

   Saída:
     data/snv/index.json        versão, data e lista de rodovias (BR/UF, km mínimo e máximo, arquivo)
     data/snv/BR-xxx-UF.json    segmentos do trecho principal (código, km, locais de início e fim, superfície)
                                e o eixo (lat, lon, km) para tirar o km do GPS */
import { writeFileSync, mkdirSync, readFileSync, existsSync, readdirSync, rmSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

const RAIZ = join(dirname(fileURLToPath(import.meta.url)), '..');
const SAIDA = join(RAIZ, 'data', 'snv');
const WFS = 'https://geoservicos.inde.gov.br/geoserver/DNIT/wfs';
const TOL_M = 3;          // simplificação do traçado (m); o km de cada ponto mantido não muda
const POR_PAGINA = 1000;

const args = process.argv.slice(2);
const arg = n => { const i = args.indexOf(n); return i >= 0 ? args[i + 1] : null; };

async function pegar(url, como = 'json', tentativas = 6) {
  let ult;
  for (let i = 1; i <= tentativas; i++) {
    try {
      const r = await fetch(url, { signal: AbortSignal.timeout(180000) });
      if (!r.ok) throw new Error('HTTP ' + r.status);
      return como === 'json' ? await r.json() : await r.text();
    } catch (e) {
      ult = e;
      const espera = Math.min(60000, 5000 * 2 ** (i - 1));
      console.log(`  tentativa ${i}/${tentativas} falhou (${e.cause?.code || e.message}); nova tentativa em ${espera / 1000}s`);
      if (i < tentativas) await new Promise(r => setTimeout(r, espera));
    }
  }
  throw new Error(`${url.slice(0, 120)}… falhou: ${ult?.message}`);
}

async function camadaMaisNova() {
  const cap = await pegar(`${WFS}?service=WFS&version=1.0.0&request=GetCapabilities`, 'text');
  const camadas = [...cap.matchAll(/<Name>(DNIT:snv_\d{6}\w*)<\/Name>/g)].map(m => m[1]).sort();
  if (!camadas.length) throw new Error('nenhuma camada DNIT:snv_AAAAMMx no GeoServer');
  return camadas[camadas.length - 1];
}

async function baixarFeicoes(camada) {
  const feats = [];
  for (let ini = 0; ; ini += POR_PAGINA) {
    const url = `${WFS}?service=WFS&version=1.0.0&request=GetFeature&typeName=${camada}&outputFormat=application/json`
      + `&srsName=EPSG:4326&maxFeatures=${POR_PAGINA}&startIndex=${ini}`;
    const j = await pegar(url);
    feats.push(...j.features);
    console.log(`  ${feats.length} segmentos`);
    if (j.features.length < POR_PAGINA) break;
  }
  return feats;
}

/* O nome das colunas do SNV muda pouco entre versões, mas muda: tenta os nomes conhecidos e registra qual usou. */
const COLUNAS = {
  br: ['vl_br', 'br'],
  uf: ['sg_uf', 'uf'],
  tipo: ['sg_tipo_tr', 'sg_tipo_trecho', 'tipo_trecho'],
  codigo: ['vl_codigo', 'cd_codigo', 'ds_codigo', 'codigo', 'vl_cod_snv', 'cod_snv'],
  ki: ['vl_km_inic', 'vl_km_inicial', 'km_inicial', 'km_ini'],
  kf: ['vl_km_fina', 'vl_km_final', 'km_final', 'km_fim'],
  inicio: ['ds_local_i', 'ds_local_inicio', 'ds_loc_ini', 'local_inicio', 'ds_inicio'],
  fim: ['ds_local_f', 'ds_local_fim', 'ds_loc_fim', 'local_fim', 'ds_fim'],
  sup: ['ds_sup_fed', 'sg_sup_fed', 'ds_superfi', 'superficie']
};
function mapearColunas(props) {
  const chaves = Object.keys(props).map(k => k.toLowerCase());
  const m = {};
  for (const [nome, opcoes] of Object.entries(COLUNAS)) m[nome] = opcoes.find(o => chaves.includes(o)) || null;
  return m;
}
const valor = (p, col) => {
  if (!col) return null;
  const k = Object.keys(p).find(x => x.toLowerCase() === col);
  const v = k ? p[k] : null;
  return v === '' || v === undefined ? null : v;
};

/* Pontos [lon, lat] de uma geometria (LineString ou MultiLineString), na ordem em que vêm. */
function pontos(g) {
  if (!g) return [];
  const linhas = g.type === 'LineString' ? [g.coordinates] : g.type === 'MultiLineString' ? g.coordinates : [];
  const out = [];
  for (const l of linhas) for (const c of l) {
    let [x, y] = c;
    if (Math.abs(x) <= 35 && Math.abs(y) > 35) [x, y] = [y, x]; // veio lat,lon: no Brasil a longitude passa de 34°
    const u = out[out.length - 1];
    if (!u || u[0] !== x || u[1] !== y) out.push([x, y]);
  }
  return out;
}
const D2R = Math.PI / 180;
function distM(a, b) {
  const cos = Math.cos((a[1] + b[1]) / 2 * D2R);
  return Math.hypot((b[0] - a[0]) * cos, b[1] - a[1]) * 111320;
}
/* Douglas-Peucker em metros, mantendo os índices escolhidos. */
function simplificar(p, tol) {
  if (p.length <= 2) return p.map((_, i) => i);
  const manter = new Uint8Array(p.length); manter[0] = manter[p.length - 1] = 1;
  const pilha = [[0, p.length - 1]];
  while (pilha.length) {
    const [a, b] = pilha.pop();
    let maior = -1, idx = -1;
    const cos = Math.cos(p[a][1] * D2R);
    const ax = p[a][0] * cos * 111320, ay = p[a][1] * 111320, bx = p[b][0] * cos * 111320, by = p[b][1] * 111320;
    const dx = bx - ax, dy = by - ay, L = Math.hypot(dx, dy) || 1e-9;
    for (let i = a + 1; i < b; i++) {
      const px = p[i][0] * cos * 111320, py = p[i][1] * 111320;
      const d = Math.abs(dx * (ay - py) - dy * (ax - px)) / L;
      if (d > maior) { maior = d; idx = i; }
    }
    if (maior > tol) { manter[idx] = 1; pilha.push([a, idx], [idx, b]); }
  }
  return [...manter.keys()].filter(i => manter[i]);
}

function montarRodovia(segs, br, uf, snv) {
  segs.sort((a, b) => a.ki - b.ki);
  const lat = [], lon = [], km = [];
  for (const s of segs) {
    const p = s.pts;
    if (p.length < 2) continue;
    const acum = [0];
    for (let i = 1; i < p.length; i++) acum.push(acum[i - 1] + distM(p[i - 1], p[i]));
    const total = acum[acum.length - 1] || 1;
    for (const i of simplificar(p, TOL_M)) {
      lon.push(+p[i][0].toFixed(6)); lat.push(+p[i][1].toFixed(6));
      km.push(Math.round((s.ki + (acum[i] / total) * (s.kf - s.ki)) * 1000) / 1000);
    }
  }
  const segmentos = segs.map(s => ({ c: s.codigo, ki: s.ki, kf: s.kf, i: s.inicio, f: s.fim, s: s.sup }));
  return {
    br, uf, snv, km_min: Math.min(...segs.map(s => s.ki)), km_max: Math.max(...segs.map(s => s.kf)),
    segmentos, eixo: { lat, lon, km }
  };
}

async function main() {
  mkdirSync(SAIDA, { recursive: true });
  let feats, snv, camada;
  const local = arg('--geojson');
  if (local) {
    feats = JSON.parse(readFileSync(local, 'utf8')).features;
    snv = (arg('--versao') || 'teste').toLowerCase(); camada = 'arquivo local';
  } else {
    console.log('Procurando a camada mais nova do SNV no GeoServer do DNIT…');
    camada = await camadaMaisNova();
    snv = camada.split('snv_')[1].toLowerCase();
    console.log('Camada:', camada);
    const idxPath = join(SAIDA, 'index.json');
    if (existsSync(idxPath) && JSON.parse(readFileSync(idxPath, 'utf8')).snv === snv && process.env.FORCAR !== '1') {
      console.log(`A base já está no SNV ${snv}. Nada a fazer.`); return;
    }
    feats = await baixarFeicoes(camada);
  }
  if (!feats.length) throw new Error('nenhum segmento recebido');

  const col = mapearColunas(feats[0].properties);
  console.log('Colunas do SNV:', Object.keys(feats[0].properties).join(', '));
  console.log('Colunas usadas:', JSON.stringify(col));
  for (const n of ['br', 'uf', 'tipo', 'ki', 'kf']) if (!col[n]) throw new Error(`coluna obrigatória não encontrada: ${n}`);
  for (const n of ['codigo', 'inicio', 'fim']) if (!col[n]) console.warn(`⚠ coluna ${n} não encontrada: o campo fica vazio na base`);

  const porRodovia = {};
  let ignorados = 0;
  for (const f of feats) {
    const p = f.properties;
    if (String(valor(p, col.tipo) || '').trim().toUpperCase() !== 'B') { ignorados++; continue; } // só o trecho principal
    const ki = Number(valor(p, col.ki)), kf = Number(valor(p, col.kf));
    const pts = pontos(f.geometry);
    if (!isFinite(ki) || !isFinite(kf) || pts.length < 2) { ignorados++; continue; }
    const br = String(valor(p, col.br)).replace(/\D/g, '').padStart(3, '0');
    const uf = String(valor(p, col.uf)).trim().toUpperCase();
    (porRodovia[`${br}-${uf}`] ||= []).push({
      ki: Math.min(ki, kf), kf: Math.max(ki, kf), pts: ki <= kf ? pts : pts.reverse(),
      codigo: valor(p, col.codigo) != null ? String(valor(p, col.codigo)).trim() : null,
      inicio: valor(p, col.inicio), fim: valor(p, col.fim), sup: valor(p, col.sup)
    });
  }

  for (const f of readdirSync(SAIDA)) if (/^BR-\d{3}-[A-Z]{2}\.json$/.test(f)) rmSync(join(SAIDA, f));
  const hoje = new Date().toISOString().slice(0, 10);
  const indice = { snv, camada, atualizado: hoje, fonte: 'DNIT – GeoServer INDE', colunas: col, rodovias: [] };
  for (const chave of Object.keys(porRodovia).sort()) {
    const [br, uf] = chave.split('-');
    const r = montarRodovia(porRodovia[chave], br, uf, snv);
    const arquivo = `BR-${br}-${uf}.json`, corpo = JSON.stringify(r);
    writeFileSync(join(SAIDA, arquivo), corpo);
    indice.rodovias.push({ br, uf, km_min: r.km_min, km_max: r.km_max, segs: r.segmentos.length, arquivo, b: Buffer.byteLength(corpo) });
  }
  writeFileSync(join(SAIDA, 'index.json'), JSON.stringify(indice, null, 1));
  const total = indice.rodovias.reduce((a, r) => a + r.b, 0);
  console.log(`SNV ${snv}: ${indice.rodovias.length} rodovias, ${(total / 1048576).toFixed(1)} MB (${ignorados} segmentos fora do trecho principal ignorados)`);
}

main().catch(e => { console.error(e); process.exit(1); });
