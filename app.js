'use strict';
/* Inventário rodoviário de campo – protótipo.
   Toda a estrutura das fichas vem de fichas.json; este arquivo não conhece nenhuma ficha pelo nome,
   exceto a regra de trilha de roda do Anexo V e o limite de 50% (pista + acostamento). */

/* ================= utilidades ================= */
const $ = (s, el = document) => el.querySelector(s);
const esc = v => String(v ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const uid = () => (crypto.randomUUID ? crypto.randomUUID() : Date.now().toString(36) + Math.random().toString(36).slice(2, 10));
const vazio = v => v === undefined || v === null || v === '';
const hoje = () => { const d = new Date(); return new Date(d.getTime() - d.getTimezoneOffset() * 60000).toISOString().slice(0, 10); };
const dataBR = s => (s ? s.split('-').reverse().join('/') : '');
const fmt = (v, c = 2) => (typeof v !== 'number' || !isFinite(v)) ? '—' : v.toLocaleString('pt-BR', { maximumFractionDigits: c });
const fmtKm = v => (vazio(v) || !isFinite(v)) ? '—' : Number(v).toLocaleString('pt-BR', { minimumFractionDigits: 1, maximumFractionDigits: 1 });
const numTxt = v => (vazio(v) ? '' : String(v).replace('.', ','));
const parseNum = s => {
  if (vazio(s)) return '';
  const t = String(s).trim().replace(/\s/g, '').replace(',', '.');
  const n = Number(t);
  return t !== '' && isFinite(n) ? n : String(s);
};
const arred = (v, c = 3) => (typeof v === 'number' && isFinite(v) ? Math.round(v * 10 ** c) / 10 ** c : v);
function dist(a, b) {
  const R = 6371000, r = Math.PI / 180;
  const dLat = (b.lat - a.lat) * r, dLon = (b.lon - a.lon) * r;
  const x = Math.sin(dLat / 2) ** 2 + Math.cos(a.lat * r) * Math.cos(b.lat * r) * Math.sin(dLon / 2) ** 2;
  return 2 * R * Math.asin(Math.sqrt(x));
}
function toast(msg) {
  let t = $('#toast');
  if (!t) { t = document.createElement('div'); t.id = 'toast'; t.setAttribute('role', 'status'); document.body.append(t); }
  t.textContent = msg; t.classList.add('on');
  clearTimeout(toast.h); toast.h = setTimeout(() => t.classList.remove('on'), 2800);
}
function baixar(blob, nome) {
  const a = document.createElement('a');
  a.href = URL.createObjectURL(blob); a.download = nome;
  document.body.append(a); a.click();
  setTimeout(() => { URL.revokeObjectURL(a.href); a.remove(); }, 5000);
}
function modal(html, acoes) {
  return new Promise(res => {
    const d = document.createElement('div');
    d.className = 'modal';
    d.innerHTML = `<div class="caixa" role="dialog" aria-modal="true">${html}<div class="acoes">${acoes.map((a, i) => `<button class="btn ${a.cls || ''}" data-i="${i}">${esc(a.t)}</button>`).join('')}</div></div>`;
    document.body.append(d);
    const inp = d.querySelector('input');
    if (inp) setTimeout(() => { inp.focus(); inp.select?.(); }, 60);
    d.addEventListener('click', e => {
      const b = e.target.closest('[data-i]');
      if (!b) return;
      const a = acoes[+b.dataset.i], vals = {};
      d.querySelectorAll('[name]').forEach(i => { vals[i.name] = i.type === 'checkbox' ? i.checked : i.value; });
      d.remove();
      res(a.v === undefined ? null : { acao: a.v, ...vals });
    });
  });
}
const confirmar = (msg, ok = 'Confirmar', cls = 'prim') => modal(`<p>${msg}</p>`, [{ t: 'Cancelar' }, { t: ok, v: true, cls }]).then(r => !!r);
const avisar = msg => modal(`<p>${msg}</p>`, [{ t: 'OK', v: true, cls: 'prim' }]);

/* ================= banco local (IndexedDB) ================= */
const DB = {
  db: null,
  open() {
    return new Promise((res, rej) => {
      const r = indexedDB.open('inventario-rodoviario', 1);
      r.onupgradeneeded = () => {
        const d = r.result;
        d.createObjectStore('inventarios', { keyPath: 'id' });
        d.createObjectStore('registros', { keyPath: 'id' }).createIndex('inv', 'inv');
        d.createObjectStore('fotos', { keyPath: 'id' });
      };
      r.onsuccess = () => { this.db = r.result; res(); };
      r.onerror = () => rej(r.error);
    });
  },
  st(s, m = 'readonly') { return this.db.transaction(s, m).objectStore(s); },
  req(r) { return new Promise((res, rej) => { r.onsuccess = () => res(r.result); r.onerror = () => rej(r.error); }); },
  get(s, k) { return this.req(this.st(s).get(k)); },
  all(s) { return this.req(this.st(s).getAll()); },
  porInv(id) { return this.req(this.st('registros').index('inv').getAll(id)); },
  put(s, o) { return this.req(this.st(s, 'readwrite').put(o)); },
  del(s, k) { return this.req(this.st(s, 'readwrite').delete(k)); }
};

/* ================= estado e especificação ================= */
const S = {
  spec: null, listas: {}, fichas: [], fichaPorId: {},
  view: 'home', invs: [], contagem: {}, inv: null, regs: [], tab: 'registrar', filtro: '',
  form: null, cabEdit: null,
  gps: null, gpsErro: null, ultimo: null, odo: Number(localStorage.getItem('odo') || 0), thumbs: {}
};

async function carregarSpec() {
  const r = await fetch('fichas.json');
  S.spec = await r.json();
  for (const [k, v] of Object.entries(S.spec.listas)) S.listas[k] = Array.isArray(v) ? v : (v.itens || []);
  S.fichas = S.spec.fichas;
  S.fichas.forEach(f => { S.fichaPorId[f.id] = f; });
}
const itens = id => S.listas[id] || [];
const rot = (lista, v) => {
  if (vazio(v)) return '';
  if (v === 'AD') return 'A definir';
  const it = itens(lista).find(i => i.valor === v);
  return it ? it.rotulo : v;
};

/* ================= fórmulas da especificação ================= */
const FN = {};
function compilar(expr) {
  if (FN[expr]) return FN[expr];
  const e = expr.replace(/soma\(\s*(\w+)\s*,\s*(\w+)\s*\)/g, "S('$1','$2')");
  const MAP = { se: 'SE', atributo: 'AT', min: 'Math.min', max: 'Math.max', S: 'S' };
  const re = /('[^']*')|([A-Za-z_][\w.]*)(\s*\()?/g;
  let out = '', last = 0, m;
  while ((m = re.exec(e))) {
    out += e.slice(last, m.index); last = re.lastIndex;
    if (m[1]) { out += JSON.stringify(m[1].slice(1, -1)); continue; }
    if (m[3]) { if (!MAP[m[2]]) throw new Error('função desconhecida: ' + m[2]); out += MAP[m[2]] + m[3]; continue; }
    if (m[2] === 'PI') out += 'Math.PI';
    else if (m[2] === 'true' || m[2] === 'false') out += m[2];
    else out += 'V(' + JSON.stringify(m[2]) + ')';
  }
  out += e.slice(last);
  return (FN[expr] = new Function('V', 'SE', 'AT', 'S', '"use strict";return (' + out + ');'));
}
function avaliar(expr, ctx) {
  try {
    const V = id => { const v = ctx[id]; return vazio(v) ? 0 : v; };
    const SE = (c, a, b) => (c ? a : b);
    const AT = (l, v, k) => { const it = itens(l).find(i => i.valor === v); return it && it[k] != null ? it[k] : 0; };
    const Sm = (sub, campo) => (ctx[sub] || []).reduce((a, r) => a + (Number(r[campo]) || 0), 0);
    const r = compilar(expr)(V, SE, AT, Sm);
    return typeof r === 'number' && !isFinite(r) ? null : r;
  } catch (err) { console.warn('fórmula', expr, err); return null; }
}
function aplicarCalc(k, ctx) {
  let v = avaliar(k.formula, ctx);
  if (typeof v === 'number' && k.arredondar === 'cima') v = Math.ceil(v - 1e-9);
  return v;
}
function calcular(f, d) {
  const ctx = { ...d };
  for (const c of f.campos) {
    if (c.tipo !== 'subtabela') continue;
    ctx[c.id] = (d[c.id] || []).map(row => {
      const rc = { ...ctx, ...row };
      for (const sc of c.campos) if (sc.padrao && vazio(row[sc.id])) rc[sc.id] = avaliar(sc.padrao, rc);
      for (const k of c.calculados || []) rc[k.id] = aplicarCalc(k, rc);
      const out = { ...row };
      c.campos.forEach(sc => { out[sc.id] = rc[sc.id]; });
      (c.calculados || []).forEach(k => { out[k.id] = rc[k.id]; });
      return out;
    });
  }
  for (const k of f.calculados || []) ctx[k.id] = aplicarCalc(k, ctx);
  return ctx;
}

/* ================= base do SNV (própria do app) ================= */
/* data/snv/ é gerado pelo scripts/atualizar-snv.mjs a partir do GeoServer público do DNIT (tarefa mensal no GitHub).
   O eixo e os segmentos ficam guardados no inventário: o km e o código SNV de cada registro saem do GPS, mesmo sem sinal. */
const BASE_SNV = 'data/snv/';
const DIST_MAX_EIXO = 150; // m: mais longe que isso do eixo, o km do SNV não vale (usa a calibração, se houver)

async function jsonCom(url, ms) {
  const r = await fetch(url, { signal: AbortSignal.timeout(ms), cache: 'no-cache' });
  if (!r.ok) { const e = new Error('HTTP ' + r.status); e.status = r.status; throw e; }
  return r.json();
}
async function carregarCatalogo() {
  const guardado = JSON.parse(localStorage.getItem('catalogo-snv') || 'null');
  try {
    const idx = await jsonCom(BASE_SNV + 'index.json', 20000);
    const cat = {
      rodovias: idx.rodovias.map(r => ({ br: r.br, uf: r.uf, km: r.km_max, kmMin: r.km_min, arquivo: r.arquivo })),
      versoes: [{ id: idx.snv, label: `SNV ${idx.snv.toUpperCase()}` }],
      atualizado: idx.atualizado, em: Date.now()
    };
    localStorage.setItem('catalogo-snv', JSON.stringify(cat));
    return cat;
  } catch (err) {
    if (guardado) return { ...guardado, offline: true };
    throw new Error(err.status === 404 ? 'a base do SNV ainda não foi gerada' : err.message);
  }
}
const rotVer = id => S.cat?.versoes.find(v => v.id === id)?.label || `SNV ${String(id).toUpperCase()}`;
async function baixarEixo(br, uf) {
  const ent = S.cat?.rodovias.find(r => r.br === br && r.uf === uf);
  if (!ent) throw new Error(`BR-${br}/${uf} não está na base do SNV`);
  const d = await jsonCom(BASE_SNV + ent.arquivo, 60000);
  const lat = [], lon = [], km = [];
  const n = Math.min(d.eixo?.lat?.length || 0, d.eixo?.lon?.length || 0, d.eixo?.km?.length || 0);
  for (let i = 0; i < n; i++) {
    const a = +d.eixo.lat[i], o = +d.eixo.lon[i], k = +d.eixo.km[i];
    if (isFinite(a) && isFinite(o) && isFinite(k) && Math.abs(a) <= 90 && Math.abs(o) <= 180) { lat.push(a); lon.push(o); km.push(k); }
  }
  if (lat.length < 2) throw new Error('o eixo veio sem pontos válidos');
  return { br, uf, snv: d.snv, lat, lon, km, kmMin: d.km_min, kmMax: d.km_max, segmentos: d.segmentos || [], baixado: Date.now(), fonte: 'SNV/DNIT' };
}
/* segmento do SNV que contém o km (no limite entre dois, vale o que começa ali) */
function segmentoNoKm(k, e = S.inv?.eixo) {
  if (typeof k !== 'number' || !e?.segmentos?.length) return null;
  return e.segmentos.find(s => k >= s.ki && k < s.kf) || e.segmentos.find(s => k >= s.ki && k <= s.kf) || null;
}
function segmentosNoTrecho(a, b, e) {
  if (typeof a !== 'number' || typeof b !== 'number' || !e?.segmentos?.length) return [];
  return e.segmentos.filter(s => s.kf > a && s.ki < b).sort((x, y) => x.ki - y.ki);
}
/* Projeta o ponto no eixo: km interpolado, distância ao eixo (m) e lado (E/D no sentido do km crescente). */
function projetarNoEixo(p, e) {
  const cos = Math.cos(p.lat * Math.PI / 180), M = 111320;
  let best = null;
  for (let i = 1; i < e.lat.length; i++) {
    const k1 = e.km[i - 1], k2 = e.km[i];
    if (Math.abs(k2 - k1) > 2) continue; // salto entre trechos do SNV: não é um segmento de verdade
    const ax = (e.lon[i - 1] - p.lon) * cos * M, ay = (e.lat[i - 1] - p.lat) * M;
    const dx = (e.lon[i] - p.lon) * cos * M - ax, dy = (e.lat[i] - p.lat) * M - ay;
    const L2 = dx * dx + dy * dy;
    const t = L2 > 0 ? Math.max(0, Math.min(1, -(ax * dx + ay * dy) / L2)) : 0;
    const qx = ax + t * dx, qy = ay + t * dy, d2 = qx * qx + qy * qy;
    if (!best || d2 < best.d2) {
      const s = k2 >= k1 ? 1 : -1;
      best = { d2, km: k1 + t * (k2 - k1), lado: (s * dx) * (-qy) - (s * dy) * (-qx) > 0 ? 'E' : 'D' };
    }
  }
  return best && { km: best.km, dist: Math.sqrt(best.d2), lado: best.lado };
}
function pontoNoKm(e, k) {
  for (let i = 1; i < e.km.length; i++) {
    const a = e.km[i - 1], b = e.km[i];
    if (Math.abs(b - a) > 2) continue;
    if ((a <= k && k <= b) || (b <= k && k <= a)) {
      const t = b === a ? 0 : (k - a) / (b - a);
      return { lat: e.lat[i - 1] + t * (e.lat[i] - e.lat[i - 1]), lon: e.lon[i - 1] + t * (e.lon[i] - e.lon[i - 1]) };
    }
  }
  return null;
}
function projAtual() {
  if (!S.inv?.eixo || !S.gps || Date.now() - S.gps.ts > 15000) return null;
  if (S.projTs !== S.gps.ts || S.projInv !== S.inv.id) {
    S.proj = projetarNoEixo(S.gps, S.inv.eixo); S.projTs = S.gps.ts; S.projInv = S.inv.id;
  }
  return S.proj;
}

/* ================= GPS, odômetro e km estimado ================= */
function iniciarGPS() {
  if (new URLSearchParams(location.search).has('sim')) return simularGPS();
  if (!('geolocation' in navigator)) { S.gpsErro = 'Aparelho sem GPS'; return; }
  navigator.geolocation.watchPosition(
    p => novaPosicao({ lat: p.coords.latitude, lon: p.coords.longitude, acc: Math.round(p.coords.accuracy), ts: Date.now() }),
    e => { S.gpsErro = e.code === 1 ? 'GPS sem permissão' : 'Sem sinal de GPS'; atualizarBarra(); },
    { enableHighAccuracy: true, maximumAge: 2000, timeout: 20000 }
  );
}
function simularGPS() { // ?sim na URL: anda a ~60 km/h (sobre o eixo do SNV, se o inventário tiver um), para testes em mesa
  let lat = -15.6, lon = -47.7, simKm = null, simInv = null;
  setInterval(() => {
    const e = S.inv?.eixo;
    if (e) {
      if (simInv !== S.inv.id) { simInv = S.inv.id; simKm = Number(S.inv.cab.km_inicial) || e.kmMin; }
      simKm += 0.0167;
      const pt = pontoNoKm(e, simKm);
      if (pt) return novaPosicao({ ...pt, lat: pt.lat + 0.00004, acc: 5, ts: Date.now() }); // ~4 m fora do eixo
    }
    lat += 0.00015; novaPosicao({ lat, lon, acc: 5, ts: Date.now() });
  }, 1000);
}
function novaPosicao(p) {
  S.gps = p; S.gpsErro = null;
  if (p.acc <= 30) {
    if (!S.ultimo) S.ultimo = p;
    else {
      const d = dist(S.ultimo, p), dt = (p.ts - S.ultimo.ts) / 1000;
      if (dt > 0 && d / dt >= 60) S.ultimo = p;            // salto de GPS: descarta
      else if (d >= 5) { S.odo += d; S.ultimo = p; localStorage.setItem('odo', S.odo.toFixed(1)); }
    }
  }
  atualizarBarra();
}
function kmEstimado() {
  const p = projAtual();
  if (p && p.dist <= DIST_MAX_EIXO) return Math.round(p.km * 10) / 10;
  const r = S.inv?.kmRef;
  if (!r) return null;
  return Math.round((r.km + r.dir * (S.odo - r.odo) / 1000) * 10) / 10;
}
let wake = null;
async function manterTela() {
  try {
    if ('wakeLock' in navigator && !wake && document.visibilityState === 'visible') {
      wake = await navigator.wakeLock.request('screen');
      wake.addEventListener('release', () => { wake = null; });
    }
  } catch { /* sem suporte */ }
}
document.addEventListener('visibilitychange', () => { if (S.view !== 'home') manterTela(); });

function atualizarBarra() {
  const g = $('#gps-pill');
  if (g) {
    if (S.gps && Date.now() - S.gps.ts < 15000) {
      g.textContent = `GPS ±${S.gps.acc} m`;
      g.className = 'pill ' + (S.gps.acc <= 10 ? 'bom' : S.gps.acc <= 30 ? 'medio' : 'ruim');
    } else { g.textContent = S.gpsErro || 'Procurando GPS…'; g.className = 'pill ruim'; }
  }
  const k = $('#km-pill');
  if (k) {
    const p = projAtual(), e = kmEstimado();
    if (p && p.dist <= DIST_MAX_EIXO) { k.innerHTML = `km ${fmtKm(e)} <small>SNV</small>`; k.className = 'pill km'; }
    else if (e != null) { k.innerHTML = `km ${fmtKm(e)} <small>${S.inv.kmRef.dir > 0 ? '▲' : '▼'} calibrado</small>`; k.className = 'pill km'; }
    else if (p) { k.innerHTML = `Fora do eixo · ${fmt(p.dist, 0)} m`; k.className = 'pill ruim'; }
    else { k.innerHTML = S.inv?.eixo ? 'Aguardando GPS' : 'Calibrar km'; k.className = 'pill km'; }
  }
  document.querySelectorAll('[data-odo-ini]').forEach(el => { el.textContent = `${fmt(Math.max(0, S.odo - Number(el.dataset.odoIni)), 0)} m`; });
}
async function calibrar() {
  const e = kmEstimado(), dir = S.inv.kmRef?.dir ?? 1;
  const r = await modal(
    `<h3>Calibrar km</h3>${S.inv.eixo ? `<p class="dica">Este inventário tem o eixo do ${esc(rotVer(S.inv.eixo.snv))}: o km já sai do GPS. A calibração só é usada quando você estiver a mais de ${DIST_MAX_EIXO} m do eixo.</p>` : ''}<p class="dica">Pare num marco quilométrico e informe o km SNV. A partir daqui o app soma a distância medida pelo GPS. Recalibre a cada marco que puder.</p>
     <label class="lab" for="m-km">km atual</label><input id="m-km" name="km" type="text" inputmode="decimal" value="${esc(numTxt(e ?? ''))}">
     <label class="lab" for="m-dir" style="margin-top:12px">Sentido do deslocamento</label>
     <select id="m-dir" name="dir"><option value="1"${dir > 0 ? ' selected' : ''}>km crescente</option><option value="-1"${dir < 0 ? ' selected' : ''}>km decrescente</option></select>`,
    [{ t: 'Cancelar' }, { t: 'Calibrar', v: 'ok', cls: 'prim' }]);
  if (!r) return;
  const km = parseNum(r.km);
  if (typeof km !== 'number') return avisar('km inválido.');
  S.inv.kmRef = { km, dir: Number(r.dir), odo: S.odo, ts: Date.now() };
  await DB.put('inventarios', S.inv);
  atualizarBarra(); toast(`km ${fmtKm(km)} calibrado`);
}

/* ================= fotos ================= */
async function processarFoto(file, linhas) {
  let bmp;
  try { bmp = await createImageBitmap(file, { imageOrientation: 'from-image' }); } catch { bmp = await createImageBitmap(file); }
  const sc = Math.min(1, 1920 / Math.max(bmp.width, bmp.height));
  const w = Math.round(bmp.width * sc), h = Math.round(bmp.height * sc);
  const cv = document.createElement('canvas'); cv.width = w; cv.height = h;
  const g = cv.getContext('2d');
  g.drawImage(bmp, 0, 0, w, h);
  const fs = Math.max(14, Math.round(w / 55)), pad = Math.round(fs * 0.6), lh = Math.round(fs * 1.35);
  const bh = linhas.length * lh + pad * 2;
  g.fillStyle = 'rgba(0,0,0,.62)'; g.fillRect(0, h - bh, w, bh);
  g.fillStyle = '#fff'; g.font = `600 ${fs}px system-ui, sans-serif`; g.textBaseline = 'top';
  linhas.forEach((l, i) => g.fillText(l, pad, h - bh + pad + i * lh));
  return new Promise(r => cv.toBlob(r, 'image/jpeg', 0.85));
}
function legendaFoto(f, d) {
  const k = !vazio(d.km) ? d.km : !vazio(d.km_inicial) ? d.km_inicial : kmEstimado();
  const g = S.gps && Date.now() - S.gps.ts < 15000 ? S.gps : null;
  const dt = new Date().toLocaleString('pt-BR');
  return [
    `${S.inv.cab.rodovia || ''} · ${f.nome}${d.lado ? ' · lado ' + d.lado : ''} · km ${fmtKm(k)}`,
    g ? `${g.lat.toFixed(6)}, ${g.lon.toFixed(6)} (±${g.acc} m) · ${dt}` : `sem GPS · ${dt}`
  ];
}
async function adicionarFotos(files, campo) {
  const reg = S.form.reg, f = S.fichaPorId[reg.ficha], d = reg.dados;
  toast('Processando…');
  for (const file of files) {
    let blob = file, ext = (file.name.split('.').pop() || 'bin').toLowerCase();
    if (file.type.startsWith('image/')) {
      try { blob = await processarFoto(file, legendaFoto(f, d)); ext = 'jpg'; } catch (err) { console.warn(err); }
    } else if (file.type === 'application/pdf') ext = 'pdf';
    const g = S.gps && Date.now() - S.gps.ts < 15000 ? { ...S.gps } : null;
    const foto = { id: uid(), blob, ext, nome: file.name, coord: g, ts: Date.now(), km: kmEstimado() };
    await DB.put('fotos', foto);
    (d[campo] ||= []).push({ id: foto.id, ext });
    (S.form.novas ||= []).push(foto.id);
  }
  S.form.sujo = true; render();
  toast(files.length > 1 ? `${files.length} arquivos adicionados` : 'Foto adicionada');
}
function idsFotos(r) {
  const f = S.fichaPorId[r.ficha], out = [];
  ['fotos', ...f.campos.filter(c => c.tipo === 'arquivos').map(c => c.id)]
    .forEach(c => (r.dados[c] || []).forEach(x => out.push(x.id)));
  return out;
}
async function apagarFotosOrfas(ids) {
  if (!ids.length) return;
  const usados = new Set();
  (await DB.all('registros')).forEach(r => idsFotos(r).forEach(i => usados.add(i)));
  for (const id of ids) {
    if (usados.has(id)) continue;
    await DB.del('fotos', id);
    if (S.thumbs[id]) { URL.revokeObjectURL(S.thumbs[id]); delete S.thumbs[id]; }
  }
}
async function carregarThumbs() {
  for (const img of document.querySelectorAll('img[data-thumb]')) {
    const id = img.dataset.thumb;
    if (!S.thumbs[id]) { const f = await DB.get('fotos', id); if (!f) continue; S.thumbs[id] = URL.createObjectURL(f.blob); }
    img.src = S.thumbs[id];
  }
}

/* ================= regras de registro ================= */
function statusDe(r) {
  const f = S.fichaPorId[r.ficha];
  if (f.localizacao.modo === 'linear' && r.odoIni != null && !r.encerrado) return 'aberto';
  return r.status || 'pendente';
}
function validar(f, d, reg) {
  const err = [], av = [], L = f.localizacao, cab = S.inv.cab;
  const aberto = reg && statusDe(reg) === 'aberto';
  if (L.snv && vazio(d.snv)) err.push('SNV');
  if (L.tipo_pista && vazio(d.tipo_pista)) err.push('Tipo de pista');
  if (L.lado && vazio(d.lado)) err.push('Lado');
  const kms = [];
  if (L.modo === 'pontual') { if (vazio(d.km)) err.push('km'); else kms.push(d.km); }
  else {
    if (vazio(d.km_inicial)) err.push('km inicial'); else kms.push(d.km_inicial);
    if (vazio(d.km_final)) { if (!aberto) err.push('km final'); } else kms.push(d.km_final);
    if (typeof d.km_inicial === 'number' && typeof d.km_final === 'number' && d.km_final < d.km_inicial)
      err.push('km final menor que o inicial (o inventário segue o km crescente)');
  }
  const a = Number(cab.km_inicial), b = Number(cab.km_final);
  kms.forEach(k => {
    if (typeof k !== 'number') err.push(`km inválido: ${k}`);
    else if (isFinite(a) && isFinite(b) && (k < a || k > b)) err.push(`km ${fmtKm(k)} fora do segmento (${fmtKm(a)} a ${fmtKm(b)})`);
  });
  const ver = (campos, alvo, ctx, pref) => {
    for (const c of campos) {
      if (c.tipo === 'fotos') continue;
      if (c.tipo === 'subtabela') {
        const rows = alvo[c.id] || [];
        if (rows.length < (c.min_linhas || 0)) err.push(`${c.rotulo}: ao menos ${c.min_linhas}`);
        rows.forEach((row, i) => ver(c.campos, row, { ...ctx, ...row }, `${c.rotulo} ${i + 1}: `));
        continue;
      }
      if (c.visivel_se && !avaliar(c.visivel_se, ctx)) continue;
      const v = alvo[c.id];
      const req = c.obrigatorio || (c.obrigatorio_se && avaliar(c.obrigatorio_se, ctx));
      if (c.tipo === 'arquivos') { if (req && !(v && v.length)) err.push(pref + c.rotulo); continue; }
      if (vazio(v)) { if (req) err.push(pref + c.rotulo); continue; }
      if (c.tipo === 'numero' || c.tipo === 'inteiro') {
        if (typeof v !== 'number') err.push(`${pref}${c.rotulo}: número inválido`);
        else {
          if (c.min != null && v < c.min) err.push(`${pref}${c.rotulo}: mínimo ${c.min}`);
          if (c.max != null && v > c.max) err.push(`${pref}${c.rotulo}: máximo ${c.max}`);
          if (c.tipo === 'inteiro' && !Number.isInteger(v)) err.push(`${pref}${c.rotulo}: use número inteiro`);
        }
      }
      if (v === 'AD') {
        const cc = campos.find(x => x.id === 'condicao' && x.tipo === 'lista');
        if (cc) {
          const it = itens(cc.lista).find(i => i.valor === alvo.condicao);
          if (!it || !it.implantacao) err.push(`${pref}${c.rotulo}: "A definir" só vale para elemento a implantar`);
        }
      }
    }
  };
  ver(f.campos, d, d, '');
  for (const v of f.validacoes || []) {
    if (v.regra.includes('inventario.')) continue; // tratada abaixo
    if (!avaliar(v.regra, d)) (v.nivel === 'aviso' ? av : err).push(v.mensagem);
  }
  if (f.id === 'intervencao_funcional' && d.solucao === 'III' && cab.pato_grupo_ii)
    av.push('O PATO tem Grupo II: se o motivo da solução III for trilha de roda, ela não entra aqui');
  const fotoObrig = f.campos.some(c => c.tipo === 'fotos' && c.obrigatorio);
  if (!(d.fotos && d.fotos.length)) fotoObrig ? err.push('Foto') : av.push('Sem foto (art. 20, §1º, II)');
  if (!(L.modo === 'pontual' ? d.coord : d.coord_inicial)) av.push('Sem coordenada GPS');
  return { err, av };
}

/* ================= navegação ================= */
async function irHome() {
  S.invs = (await DB.all('inventarios')).sort((a, b) => b.criado - a.criado);
  S.contagem = {};
  (await DB.all('registros')).forEach(r => { S.contagem[r.inv] = (S.contagem[r.inv] || 0) + 1; });
  S.view = 'home'; S.inv = null; render();
}
async function abrirInv(id) {
  S.inv = await DB.get('inventarios', id);
  S.regs = await DB.porInv(id);
  S.view = 'inv'; render(); manterTela();
}
function render() {
  const app = $('#app');
  app.innerHTML = { home: telaHome, cab: telaCab, inv: telaInv, form: telaForm }[S.view]();
  if (document.body.dataset.view !== S.view) window.scrollTo(0, 0);
  document.body.dataset.view = S.view;
  atualizarBarra(); carregarThumbs();
}

/* ================= telas ================= */
function topo(tit, voltar, comBarra) {
  return `<header class="topo"><div class="l1">${voltar ? `<button class="ic" data-a="${voltar}" aria-label="Voltar">‹</button>` : '<img src="icon.svg" alt="" class="logo">'}<div class="tit">${tit}</div></div>${comBarra ? '<div class="barra"><span id="gps-pill" class="pill"></span><button id="km-pill" class="pill km" data-a="calibrar"></button></div>' : ''}</header>`;
}

function telaHome() {
  return `${topo('<b>Inventário rodoviário</b><small>Resolução DNIT 8/2023 · Anexos II a V</small>')}
  <main class="pad">
    <button class="btn prim grande" data-a="novo-inv">+ Novo inventário</button>
    ${S.invs.length ? `<ul class="lista">${S.invs.map(i => `<li><button class="reg" data-a="abrir-inv" data-id="${i.id}">
      <div><b>${esc(i.cab.rodovia)}</b> <span class="mut">km ${fmtKm(i.cab.km_inicial)} a ${fmtKm(i.cab.km_final)}</span></div>
      <div class="mut">${esc(i.cab.trecho || '')}</div>
      <div class="tags"><span class="tag">${dataBR(i.cab.data)}</span><span class="tag">${S.contagem[i.id] || 0} registros</span>${i.edicao_anterior ? '<span class="tag">nova edição</span>' : ''}</div>
    </button></li>`).join('')}</ul>` : '<p class="vazio">Nenhum inventário neste aparelho.</p>'}
    <label class="btn grande">Importar cópia de segurança<input type="file" accept=".json,application/json" hidden data-importar></label>
    <p class="dica">Os dados ficam neste aparelho e o app funciona sem internet. Exporte uma cópia de segurança ao fim de cada dia de campo.</p>
  </main>`;
}

function campoCab(x, c) {
  const lab = `<label class="lab" for="cab-${x.id}">${esc(x.rotulo)}${x.obrigatorio ? ' <i class="req">*</i>' : ''}</label>`;
  const aj = x.ajuda ? `<small class="aj">${esc(x.ajuda)}</small>` : '';
  let inp;
  if (x.tipo === 'calculado') inp = `<div class="ro" id="cab-ext">${fmt(avaliar(x.formula, c), 1)} km</div>`;
  else if (x.tipo === 'data') inp = `<input id="cab-${x.id}" type="date" data-cab="${x.id}" value="${esc(c[x.id])}">`;
  else if (x.tipo === 'numero') inp = `<input id="cab-${x.id}" type="text" inputmode="decimal" data-cab="${x.id}" data-num="1" value="${esc(numTxt(c[x.id]))}">`;
  else if (x.tipo === 'lista_texto') inp = `<input id="cab-${x.id}" type="text" data-cab="${x.id}" data-lista="1" value="${esc((c[x.id] || []).join(', '))}" placeholder="Separe por vírgula">`;
  else if (x.tipo === 'texto_longo') inp = `<textarea id="cab-${x.id}" rows="3" data-cab="${x.id}">${esc(c[x.id])}</textarea>`;
  else inp = `<input id="cab-${x.id}" type="text" data-cab="${x.id}" value="${esc(c[x.id])}"${x.mascara ? ` placeholder="${esc(x.mascara)}"` : ''}>`;
  return `<div class="campo">${lab}${inp}${aj}</div>`;
}
function blocoSNV() {
  const c = S.cabEdit.cab, cat = S.cat, e = S.cabEdit.eixo;
  if (!cat) return `<section class="card"><h3>Rodovia na base do SNV</h3>${S.catErro
    ? `<p class="dica">Não foi possível carregar a base do SNV (${esc(S.catErro)}). Preencha à mão abaixo ou tente de novo com sinal.</p><button class="btn" data-a="cat-recarregar">Tentar de novo</button>`
    : '<p class="dica">Carregando as rodovias do SNV…</p>'}</section>`;
  const ufs = [...new Set(cat.rodovias.map(r => r.uf))].sort();
  const brs = cat.rodovias.filter(r => r.uf === c.rod_uf).sort((a, b) => a.br.localeCompare(b.br));
  const ver = c.snv_id || cat.versoes[0]?.id;
  const ok = e && e.br === c.rod_br && e.uf === c.rod_uf && e.snv === ver;
  return `<section class="card"><h3>Rodovia na base do SNV</h3>
    <p class="dica">Base do DNIT ${esc(rotVer(cat.versoes[0]?.id))}, atualizada em ${dataBR(cat.atualizado)}.${cat.offline ? ' Sem sinal: usando a lista guardada no aparelho.' : ''}</p>
    <div class="duas">
      <label class="campo"><span class="lab">UF</span><select data-snv="rod_uf"><option value=""></option>${ufs.map(u => `<option${u === c.rod_uf ? ' selected' : ''}>${u}</option>`).join('')}</select></label>
      <label class="campo"><span class="lab">Rodovia</span><select data-snv="rod_br"${c.rod_uf ? '' : ' disabled'}><option value=""></option>${brs.map(r => `<option value="${r.br}"${r.br === c.rod_br ? ' selected' : ''}>BR-${r.br} · ${fmt(r.km, 1)} km</option>`).join('')}</select></label>
    </div>
    <label class="campo"><span class="lab">Versão do SNV</span><select data-snv="snv_id">${cat.versoes.map(v => `<option value="${v.id}"${v.id === ver ? ' selected' : ''}>${esc(v.label)}</option>`).join('')}</select></label>
    ${ok
      ? `<div class="okbox"><b>Eixo do SNV guardado no aparelho.</b> BR-${e.br}/${e.uf} · ${esc(rotVer(e.snv))} · km ${fmtKm(e.kmMin)} a ${fmtKm(e.kmMax)} · ${(e.segmentos || []).length} segmentos. O km e o código SNV de cada registro saem do GPS.</div><div id="segs-lista">${listaSegmentos(c, e)}</div>`
      : `<button class="btn prim grande" data-a="baixar-eixo"${c.rod_br ? '' : ' disabled'}>Baixar eixo do SNV</button><p class="dica">Preenche rodovia, versão, trecho e códigos SNV abaixo e guarda o eixo no aparelho, para o km sair direto do GPS mesmo sem sinal.</p>`}
  </section>`;
}
function listaSegmentos(c, e) {
  const segs = segmentosNoTrecho(c.km_inicial, c.km_final, e);
  if (!segs.length) return '<p class="dica">Informe o km inicial e o final do segmento abaixo para ver os segmentos do SNV.</p>';
  return `<details class="segs"><summary>${segs.length} segmento(s) do SNV no trecho km ${fmtKm(c.km_inicial)} a ${fmtKm(c.km_final)}</summary><table class="tab"><tbody>${segs.map(s =>
    `<tr><td><b>${esc(s.c || '—')}</b><br><small class="mut">${esc(s.i || '')}${s.f ? ' – ' + esc(s.f) : ''}</small></td><td class="n">${fmtKm(s.ki)} a ${fmtKm(s.kf)}</td></tr>`).join('')}</tbody></table></details>`;
}
/* Com o eixo e o km do segmento, preenche códigos SNV e trecho a partir da base (só o que ainda não foi editado à mão). */
function preencherDoSNV(c, e) {
  const segs = segmentosNoTrecho(c.km_inicial, c.km_final, e);
  if (!segs.length) return;
  const codigos = segs.map(s => s.c).filter(Boolean);
  if (codigos.length && (!c.snv_codigos?.length || c._auto_codigos)) { c.snv_codigos = codigos; c._auto_codigos = true; }
  const ini = segs[0].i, fim = segs[segs.length - 1].f;
  if (ini && fim && (vazio(c.trecho) || c._auto_trecho)) { c.trecho = `${ini} – ${fim}`; c._auto_trecho = true; }
  const uls = [...new Set(segs.map(s => s.u).filter(Boolean))];
  if (uls.length && (vazio(c.unidade_local) || c._auto_ul)) { c.unidade_local = uls.join(' / '); c._auto_ul = true; }
}
async function abrirCab(inv) {
  const cab = inv ? structuredClone(inv.cab) : { data: hoje() };
  if (inv?.eixo && !cab.rod_br) { cab.rod_br = inv.eixo.br; cab.rod_uf = inv.eixo.uf; cab.snv_id = inv.eixo.snv; }
  S.cabEdit = { inv, cab, eixo: inv?.eixo || null };
  S.view = 'cab'; render();
  if (!S.cat) {
    S.catErro = null;
    try { S.cat = await carregarCatalogo(); } catch (err) { S.catErro = err.message; }
    if (S.view === 'cab') render();
  }
}
async function acaoBaixarEixo(b) {
  const c = S.cabEdit.cab;
  b.disabled = true; b.textContent = 'Baixando eixo…';
  try {
    const e = await baixarEixo(c.rod_br, c.rod_uf);
    S.cabEdit.eixo = e; c.snv_id = e.snv;
    c.rodovia = `BR-${c.rod_br}/${c.rod_uf}`;
    c.snv_versao = e.snv.toUpperCase();
    if (vazio(c.sre_uf)) c.sre_uf = `SRE/${c.rod_uf}`;
    preencherDoSNV(c, e);
    render(); toast(`Eixo baixado: ${e.lat.length.toLocaleString('pt-BR')} pontos`);
  } catch (err) { render(); avisar('Não foi possível baixar o eixo: ' + esc(err.message)); }
}
/* ================= contrato no SIAC (servidor próprio) ================= */
/* O app não fala com o SIAC: pede ao servidor próprio, que guarda o acesso ao SIAC e devolve
   { resultado: { contrato, empresa, rodovia, extensao, valor_total, itens[] } }. */
const SIAC_PADRAO = ''; // endereço do servidor próprio, ex.: https://siac.seudominio.com.br/api
const UFS = 'AC AL AM AP BA CE DF ES GO MA MG MS MT PA PB PE PI PR RJ RN RO RR RS SC SE SP TO'.split(' ');
const siacApi = () => (localStorage.getItem('siac-api') || SIAC_PADRAO).trim().replace(/\/+$/, '');
function numContrato(t) { // mesmo formato do SIAC: "14 00123/2024"
  const e = String(t || '').trim();
  if (/^\d{2}\s+\d{5}\/\d{4}$/.test(e)) return e;
  if (/^\d{5}\/\d{4}$/.test(e)) return `14 ${e}`;
  const m = e.match(/^(\d{1,5})\/(\d{4})$/);
  return m ? `14 ${m[1].padStart(5, '0')}/${m[2]}` : e;
}
function blocoSIAC() {
  const c = S.cabEdit.cab, s = c.siac, api = siacApi(), uf = c.siac_uf || c.rod_uf || '';
  return `<section class="card"><h3>Contrato no SIAC</h3>
    <div class="duas">
      <label class="campo"><span class="lab">Número do contrato</span><input type="text" data-cab="contrato" value="${esc(c.contrato)}" placeholder="14 00123/2024"></label>
      <label class="campo"><span class="lab">SRE fiscalizadora</span><select data-cab="siac_uf"><option value=""></option>${UFS.map(u => `<option${u === uf ? ' selected' : ''}>${u}</option>`).join('')}</select></label>
    </div>
    <button class="btn prim grande" data-a="buscar-siac"${api ? '' : ' disabled'}>Buscar no SIAC</button>
    ${s ? `<div class="okbox"><b>${esc(s.contrato)}</b> · ${esc(s.empresa || '')}${s.rodovia ? ' · ' + esc(s.rodovia) : ''}${s.extensao ? ' · ' + esc(s.extensao) : ''}<br><small>${s.itens} item(ns) de serviço · consultado em ${new Date(s.em).toLocaleString('pt-BR')}</small></div>` : ''}
    <details class="segs"><summary>Servidor do SIAC${api ? '' : ' (não configurado)'}</summary>
      <label class="campo"><span class="lab">Endereço</span><input type="url" data-siac-api value="${esc(api)}" placeholder="https://…/api"></label>
      <p class="dica">O login do SIAC fica só no servidor. O app envia apenas o número do contrato e a UF.</p>
    </details>
  </section>`;
}
async function acaoBuscarSIAC(b) {
  const c = S.cabEdit.cab, api = siacApi();
  const numero = numContrato(c.contrato), uf = c.siac_uf || c.rod_uf;
  if (!api) return avisar('Informe o endereço do servidor do SIAC.');
  if (!numero) return avisar('Informe o número do contrato.');
  if (!uf) return avisar('Escolha a SRE fiscalizadora.');
  b.disabled = true; b.textContent = 'Consultando o SIAC… pode levar até 2 minutos';
  try {
    const r = await fetch(api + '/siac/contrato-completo', {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ numero_contrato: numero, fiscalizadora: uf }), signal: AbortSignal.timeout(150000)
    });
    const j = await r.json().catch(() => ({}));
    if (!r.ok) throw new Error(j.error || 'HTTP ' + r.status);
    const x = j.resultado;
    if (!x) throw new Error('O servidor não devolveu os dados do contrato.');
    c.contrato = x.contrato || numero; c.siac_uf = uf;
    c.siac = { contrato: c.contrato, empresa: x.empresa || '', rodovia: x.rodovia || '', extensao: x.extensao || '', valor_total: x.valor_total || 0, itens: (x.itens || []).length, em: Date.now() };
    if (x.empresa) c.empresa = x.empresa;
    if (vazio(c.sre_uf)) c.sre_uf = `SRE/${uf}`;
    // Rodovia do contrato: escolhe UF e BR na base do SNV, se ainda não houver eixo
    const br = (x.rodovia || '').match(/BR[\s-]*(\d{3})/i)?.[1];
    const rodUf = (x.rodovia || '').match(/\/\s*([A-Z]{2})\b/)?.[1] || uf;
    let msg = 'Contrato encontrado no SIAC';
    if (br && !S.cabEdit.eixo && S.cat?.rodovias.some(r => r.br === br && r.uf === rodUf)) {
      c.rod_uf = rodUf; c.rod_br = br; msg += `. BR-${br}/${rodUf} selecionada: baixe o eixo do SNV`;
    }
    render(); toast(msg);
  } catch (err) {
    render();
    avisar(err.name === 'TimeoutError' ? 'O SIAC demorou mais de 2 minutos. Tente de novo.' : 'Não foi possível consultar o SIAC: ' + esc(err.message));
  }
}

function telaCab() {
  const c = S.cabEdit.cab, inv = S.cabEdit.inv;
  return `${topo(`<b>${inv ? 'Editar' : 'Novo'} inventário</b><small>Cabeçalho do Anexo II e do resumo</small>`, inv ? 'abrir-atual' : 'home')}
  <main class="pad form">${blocoSIAC()}${blocoSNV()}<section class="card"><h3>Cabeçalho</h3>
    ${S.spec.cabecalho.campos.filter(x => x.tipo !== 'referencia' && x.id !== 'contrato').map(x => campoCab(x, c)).join('')}
    <label class="chk"><input type="checkbox" data-cab="pato_grupo_ii"${c.pato_grupo_ii ? ' checked' : ''}> O PATO tem o Grupo II (pista e acostamento por desempenho)</label>
    ${inv?.edicao_anterior ? `<label class="chk"><input type="checkbox" data-cab="declaracao_fiscal"${c.declaracao_fiscal ? ' checked' : ''}> O fiscal declarou que nada mudou desde a edição anterior (art. 87, §1º)</label>` : ''}
  </section></main>
  <footer class="rodape"><button class="btn prim" data-a="salvar-cab">Salvar</button></footer>`;
}

const GRUPOS = [
  ['Anexo II – Plataforma', f => f.anexo === 'II'],
  ['Drenagem', f => f.anexo === 'III' && parseInt(f.folha, 10) <= 6],
  ['OAE, faixa de domínio e defensas', f => f.anexo === 'III' && parseInt(f.folha, 10) >= 7 && parseInt(f.folha, 10) <= 11],
  ['Sinalização', f => f.anexo === 'III' && parseInt(f.folha, 10) >= 12],
  ['Anexos IV e V – Pavimento', f => f.anexo === 'IV' || f.anexo === 'V']
];
function telaInv() {
  const c = S.inv.cab;
  const abas = { registrar: abaRegistrar, registros: abaRegistros, resumo: abaResumoTela, exportar: abaExportar };
  return `${topo(`<b>${esc(c.rodovia)}</b><small>km ${fmtKm(c.km_inicial)} a ${fmtKm(c.km_final)} · ${dataBR(c.data)}${S.inv.edicao_anterior ? ' · nova edição' : ''}</small>`, 'home', true)}
  ${andamento()}
  <main class="pad">${abas[S.tab]()}</main>
  <nav class="abas">${[['registrar', 'Registrar', '＋'], ['registros', 'Registros', '☰'], ['resumo', 'Resumo', 'Σ'], ['exportar', 'Exportar', '⇩']]
    .map(([k, t, i]) => `<button data-a="aba" data-v="${k}" class="${S.tab === k ? 'on' : ''}"${S.tab === k ? ' aria-current="page"' : ''}><span aria-hidden="true">${i}</span>${t}</button>`).join('')}</nav>`;
}
function andamento() {
  const ab = S.regs.filter(r => statusDe(r) === 'aberto');
  if (!ab.length) return '';
  return `<div class="andamento">${ab.map(r => {
    const f = S.fichaPorId[r.ficha];
    return `<div class="and-item"><button class="lnk" data-a="abrir-reg" data-id="${r.id}"><b>${esc(f.nome)}</b>${r.dados.lado ? ' · ' + r.dados.lado : ''} · desde km ${fmtKm(r.dados.km_inicial)} · <b data-odo-ini="${r.odoIni}"></b></button><button class="btn prim sm" data-a="encerrar" data-id="${r.id}">■ Encerrar</button></div>`;
  }).join('')}</div>`;
}
function abaRegistrar() {
  const cont = {};
  S.regs.forEach(r => { cont[r.ficha] = (cont[r.ficha] || 0) + 1; });
  return GRUPOS.map(([t, fn]) => `<h2 class="grp">${t}</h2><div class="grade">${S.fichas.filter(fn).map(f => `
    <button class="ficha" data-a="nova" data-id="${f.id}">
      <span class="modo ${f.localizacao.modo}" aria-hidden="true"></span>
      <b>${esc(f.nome)}</b><small>${f.localizacao.modo} · ${f.anexo} ${f.folha}</small>
      ${cont[f.id] ? `<em>${cont[f.id]}</em>` : ''}
    </button>`).join('')}</div>`).join('');
}
const kmDe = r => { const d = r.dados, k = vazio(d.km) ? d.km_inicial : d.km; return typeof k === 'number' ? k : Infinity; };
function itemReg(r) {
  const f = S.fichaPorId[r.ficha], d = r.dados, st = statusDe(r);
  const loc = f.localizacao.modo === 'linear' ? `km ${fmtKm(d.km_inicial)} a ${fmtKm(d.km_final)}` : `km ${fmtKm(d.km)}`;
  const resumo = f.campos.filter(c => c.tipo === 'lista').slice(0, 2).map(c => rot(c.lista, d[c.id])).filter(Boolean).join(' · ');
  const ext = typeof d.extensao === 'number' ? ` · ${fmt(d.extensao, 1)} m` : '';
  const tag = st === 'aberto' ? '<span class="tag and">em andamento</span>' : st === 'pendente' ? '<span class="tag err">pendente</span>' : '<span class="tag ok">ok</span>';
  return `<li><button class="reg" data-a="abrir-reg" data-id="${r.id}">
    <div><b>${esc(f.nome)}</b> <span class="mut">${loc}${d.lado ? ' · ' + d.lado : ''}${ext}</span></div>
    ${resumo ? `<div class="mut">${esc(resumo)}</div>` : ''}
    <div class="tags">${tag}${r.revisto === false ? '<span class="tag warn">não revisto</span>' : ''}<span class="tag">${(d.fotos || []).length} foto(s)</span></div>
  </button>${r.revisto === false ? `<button class="btn sm" data-a="revisto" data-id="${r.id}">Sem alteração</button>` : ''}</li>`;
}
function abaRegistros() {
  const regs = S.regs.filter(r => !S.filtro || r.ficha === S.filtro).sort((a, b) => kmDe(a) - kmDe(b));
  const opts = S.fichas.filter(f => S.regs.some(r => r.ficha === f.id));
  return `<div class="filtro"><label class="lab" for="filtro">Ficha</label><select id="filtro" data-ch="filtro"><option value="">Todas (${S.regs.length})</option>${opts.map(f => `<option value="${f.id}"${S.filtro === f.id ? ' selected' : ''}>${esc(f.nome)} (${S.regs.filter(r => r.ficha === f.id).length})</option>`).join('')}</select></div>
  ${regs.length ? `<ul class="lista">${regs.map(itemReg).join('')}</ul>` : '<p class="vazio">Nenhum registro ainda. Use a aba Registrar.</p>'}`;
}

function calcularResumo() {
  const porFicha = {};
  for (const r of S.regs) {
    if (statusDe(r) === 'aberto') continue;
    (porFicha[r.ficha] ||= []).push(calcular(S.fichaPorId[r.ficha], r.dados));
  }
  const grupos = S.spec.resumo.grupos.map(g => ({
    ...g,
    itens: g.itens.map(it => {
      let total = 0;
      for (const fo of it.fontes) for (const ctx of porFicha[fo.ficha] || []) {
        const linhas = fo.subtabela ? (ctx[fo.subtabela] || []).map(sr => ({ ...ctx, ...sr })) : [ctx];
        for (const l of linhas) {
          if (fo.filtro && !avaliar(fo.filtro, l)) continue;
          total += (Number(l[fo.campo]) || 0) * (fo.fator || 1);
        }
      }
      return { ...it, total };
    })
  }));
  const soma = (fid, campo) => (porFicha[fid] || []).reduce((a, c) => a + (Number(c[campo]) || 0), 0);
  const base = soma('pista', 'area_m2') + soma('acostamento', 'area_m2');
  const interv = soma('intervencao_funcional', 'area');
  return { grupos, anexoV: { base, interv, pct: base ? interv / base : null } };
}
function abaResumoTela() {
  const R = calcularResumo(), p = R.anexoV;
  return `${R.grupos.map(g => `<h2 class="grp">${esc(g.nome)}</h2>${g.nota ? `<p class="dica">${esc(g.nota)}</p>` : ''}
    <table class="tab"><tbody>${g.itens.map(it => `<tr><td>${esc(it.rotulo)}${it.status === 'confirmar' ? ' <span class="prop">a confirmar</span>' : ''}</td><td class="n">${fmt(it.total, it.unidade === 'un' ? 0 : 2)}</td><td class="u">${esc(it.unidade)}</td></tr>`).join('')}</tbody></table>`).join('')}
  <h2 class="grp">Anexo V – limite de 50%</h2>
  <div class="card">${p.base ? `
    <div class="medidor" role="img" aria-label="${fmt(p.pct * 100, 1)}% de 50%"><div class="${p.pct > 0.5 ? 'ruim' : 'bom'}" style="width:${Math.min(100, p.pct * 200)}%"></div></div>
    <p>${fmt(p.interv, 0)} m² de intervenção sobre ${fmt(p.base, 0)} m² de pista e acostamento: <b>${fmt(p.pct * 100, 1)}%</b> (limite 50%).${p.pct > 0.5 ? ' <b class="errt">Acima do limite: a CGMRR analisa antes da aprovação do PATO.</b>' : ''}</p>`
    : '<p class="dica">Cadastre pista e acostamento no Anexo II para calcular o limite.</p>'}</div>
  <p class="dica">Trechos em andamento ficam fora do resumo até serem encerrados.</p>`;
}
function abaExportar() {
  const n = S.regs.length;
  const pend = S.regs.filter(r => statusDe(r) === 'pendente').length;
  const ab = S.regs.filter(r => statusDe(r) === 'aberto').length;
  const nr = S.regs.filter(r => r.revisto === false).length;
  const semFoto = S.regs.filter(r => !(r.dados.fotos || []).length).length;
  return `<div class="card"><h3>Situação</h3><ul class="sit">
      <li>${n} registro(s)</li>
      ${pend ? `<li class="errt">${pend} com pendências</li>` : ''}
      ${ab ? `<li class="warnt">${ab} trecho(s) em andamento</li>` : ''}
      ${semFoto ? `<li class="warnt">${semFoto} sem foto</li>` : ''}
      ${nr ? `<li class="warnt">${nr} não revisto(s) desde a edição anterior (art. 87)</li>` : ''}
    </ul></div>
  <div class="card"><h3>Exportar</h3>
    <button class="btn prim grande" data-a="xlsx">Planilha dos anexos (.xlsx)</button>
    <button class="btn grande" data-a="pacote">Planilha e fotos (.zip)</button>
    <button class="btn grande" data-a="backup">Cópia de segurança (.json)</button>
    <p class="dica">A planilha traz o resumo e uma aba por ficha, com o cabeçalho do inventário. Colunas com * usam fórmula ainda a confirmar.</p>
  </div>
  <div class="card"><h3>Inventário</h3>
    <button class="btn grande" data-a="editar-cab">Editar cabeçalho</button>
    <button class="btn grande" data-a="nova-edicao">Nova edição a partir desta</button>
    <button class="btn perigo grande" data-a="excluir-inv">Excluir inventário</button>
  </div>`;
}

/* ---------- formulário de ficha ---------- */
function chips(id, its, val, attrs = '') {
  return `<div class="chips" role="group">${its.map(i => `<button type="button" class="chip${i.valor === val ? ' on' : ''}" aria-pressed="${i.valor === val}" data-a="chip" data-f="${id}" data-v="${esc(i.valor)}"${attrs}>${esc(i.rotulo)}</button>`).join('')}</div>`;
}
function widgetFotos(id, lista, accept = 'image/*') {
  const img = accept === 'image/*';
  return `<div class="fotos">${(lista || []).map(f => `<div class="th">${f.ext === 'pdf' ? '<span class="pdf">PDF</span>' : `<img data-thumb="${f.id}" data-a="ver-foto" data-id="${f.id}" alt="Foto">`}<button type="button" class="x" data-a="foto-del" data-campo="${id}" data-id="${f.id}" aria-label="Remover">×</button></div>`).join('')}
    <label class="add"><input type="file" accept="${accept}"${img ? ' capture="environment"' : ''} multiple hidden data-foto="${id}"><span aria-hidden="true">${img ? '📷' : '📎'}</span>${img ? 'Câmera' : 'Arquivo'}</label>
    ${img ? `<label class="add"><input type="file" accept="image/*" multiple hidden data-foto="${id}"><span aria-hidden="true">🖼</span>Galeria</label>` : ''}</div>`;
}
function campo(c, alvo, ctx, attrs = '') {
  if (c.visivel_se && !avaliar(c.visivel_se, ctx)) return '';
  const v = alvo[c.id];
  const req = c.obrigatorio || (c.obrigatorio_se && avaliar(c.obrigatorio_se, ctx));
  const lab = `<span class="lab">${esc(c.rotulo)}${req ? ' <i class="req">*</i>' : ''}${c.proposta ? ' <span class="prop">proposta</span>' : ''}</span>`;
  const aj = c.ajuda ? `<small class="aj">${esc(c.ajuda)}</small>` : '';
  let inp;
  switch (c.tipo) {
    case 'lista': {
      const its = itens(c.lista).slice();
      if (!its.length) { // lista externa ainda não carregada (ex.: IPR 736): texto livre
        inp = `<input type="text" data-f="${c.id}"${attrs} value="${esc(v === 'AD' ? '' : v)}" placeholder="Lista ${esc(c.lista)} ainda não carregada: digite">`
          + (c.aceita_a_definir ? `<div class="chips" style="margin-top:6px">${chips(c.id, [{ valor: 'AD', rotulo: 'A definir' }], v, attrs).replace(/^<div class="chips" role="group">|<\/div>$/g, '')}</div>` : '');
        break;
      }
      if (c.aceita_a_definir && !its.some(i => i.valor === 'AD')) its.push({ valor: 'AD', rotulo: 'A definir' });
      if (its.length <= 6) inp = chips(c.id, its, v, attrs);
      else inp = `<select data-f="${c.id}"${attrs}><option value=""></option>${its.map(i => `<option value="${esc(i.valor)}"${i.valor === v ? ' selected' : ''}>${esc(i.rotulo)}</option>`).join('')}</select>`;
      break;
    }
    case 'numero': case 'inteiro': {
      const ph = c.padrao ? `= ${fmt(avaliar(c.padrao, ctx))}` : '';
      inp = `<div class="num"><input type="text" inputmode="${c.tipo === 'inteiro' ? 'numeric' : 'decimal'}" data-f="${c.id}" data-num="1"${attrs} value="${esc(numTxt(v))}" placeholder="${esc(ph)}">${c.unidade ? `<span>${esc(c.unidade)}</span>` : ''}</div>`;
      break;
    }
    case 'texto_longo': inp = `<textarea rows="3" data-f="${c.id}"${attrs}>${esc(v)}</textarea>`; break;
    case 'arquivos': inp = widgetFotos(c.id, v, 'image/*,application/pdf'); break;
    default: inp = `<input type="text" data-f="${c.id}"${attrs} value="${esc(v)}">`;
  }
  return `<div class="campo"><label>${lab}${inp}</label>${aj}</div>`;
}
function subtabela(c, d) {
  const rows = d[c.id] || [];
  return `<div class="campo"><span class="lab">${esc(c.rotulo)}</span>${rows.map((row, i) => {
    const at = ` data-sub="${c.id}" data-row="${i}"`;
    return `<div class="subcard"><div class="subtop"><b>${i + 1}</b><button type="button" class="btn sm" data-a="sub-del" data-sub="${c.id}" data-row="${i}">Remover</button></div>${c.campos.map(sc => campo(sc, row, { ...d, ...row }, at)).join('')}</div>`;
  }).join('')}<button type="button" class="btn" data-a="sub-add" data-sub="${c.id}">+ Adicionar</button></div>`;
}
const coordTxt = c => `<div class="coord">${c ? `${c.lat.toFixed(6)}, ${c.lon.toFixed(6)} · ±${c.acc} m` : 'sem coordenada'}</div>`;
const inputKm = (id, rotulo, d) => `<label class="campo km"><span class="lab">${rotulo} <i class="req">*</i></span><input type="text" inputmode="decimal" data-f="${id}" data-num="1" value="${esc(typeof d[id] === 'number' ? numTxt(d[id].toFixed(1)) : numTxt(d[id]))}" placeholder="km SNV"></label>`;
function blocoLocal(f, reg) {
  const d = reg.dados, L = f.localizacao;
  let h = '';
  if (L.modo === 'linear') {
    const aberto = statusDe(reg) === 'aberto';
    if (reg.odoIni == null && !reg.encerrado && vazio(d.km_inicial))
      h += `<button class="btn prim grande" data-a="iniciar">▶ Iniciar aqui</button><p class="dica">Grava km e coordenada do início. Siga pela rodovia e toque em Encerrar no fim do elemento: a extensão sai da distância medida pelo GPS.</p>`;
    if (aberto) h += `<div class="andando"><span>Em andamento · <b data-odo-ini="${reg.odoIni}"></b></span><button class="btn prim" data-a="encerrar-form">■ Encerrar aqui</button></div>`;
    h += `<div class="duas"><div>${inputKm('km_inicial', 'km inicial', d)}${coordTxt(d.coord_inicial)}</div><div>${inputKm('km_final', 'km final', d)}${coordTxt(d.coord_final)}</div></div>`;
  } else {
    h += `<div class="duas"><div>${inputKm('km', 'km', d)}</div><div><span class="lab">Coordenada</span>${coordTxt(d.coord)}<button type="button" class="btn sm" data-a="regravar">⌖ Posição atual</button></div></div>`;
  }
  if (L.snv) h += `<label class="campo"><span class="lab">SNV <i class="req">*</i></span><input type="text" list="snv-codigos" data-f="snv" value="${esc(d.snv)}"><datalist id="snv-codigos">${(S.inv.cab.snv_codigos || []).map(s => `<option value="${esc(s)}">`).join('')}</datalist></label>`;
  if (L.tipo_pista) h += `<div class="campo"><span class="lab">Tipo de pista <i class="req">*</i></span>${chips('tipo_pista', itens('tipo_pista'), d.tipo_pista)}</div>`;
  if (L.lado) h += `<div class="campo"><span class="lab">Lado <i class="req">*</i> <small class="mut">no sentido do inventário</small></span>${chips('lado', itens('lado'), d.lado)}</div>`;
  return h;
}
function htmlCalc(f, d) {
  const ctx = calcular(f, d);
  return (f.calculados || []).map(k => `<div class="linha"><span>${esc(k.rotulo)}${k.status === 'confirmar' ? ' <span class="prop">a confirmar</span>' : ''}</span><b>${fmt(ctx[k.id], k.unidade === 'un' ? 0 : 2)} ${esc(k.unidade || '')}</b></div>`).join('');
}
function htmlValid(f, reg) {
  const v = validar(f, reg.dados, reg);
  return (v.err.length ? `<div class="val err"><b>Falta ou está errado:</b><ul>${v.err.map(x => `<li>${esc(x)}</li>`).join('')}</ul></div>` : '')
    + (v.av.length ? `<div class="val av"><b>Atenção:</b><ul>${v.av.map(x => `<li>${esc(x)}</li>`).join('')}</ul></div>` : '');
}
function telaForm() {
  const { reg } = S.form, f = S.fichaPorId[reg.ficha], d = reg.dados;
  const fotoObrig = f.campos.some(c => c.tipo === 'fotos' && c.obrigatorio);
  const campos = f.campos.filter(c => c.tipo !== 'fotos');
  return `${topo(`<b>${esc(f.nome)}</b><small>Anexo ${f.anexo} · folha ${f.folha} · ${f.localizacao.modo}</small>`, 'voltar', true)}
  <main class="pad form">
    ${reg.revisto === false ? '<div class="aviso">Copiado da edição anterior. Confira e salve para marcar como revisto (art. 87).</div>' : ''}
    <section class="card"><h3>Localização</h3>${blocoLocal(f, reg)}</section>
    ${campos.length ? `<section class="card"><h3>Dados da ficha</h3>${campos.map(c => c.tipo === 'subtabela' ? subtabela(c, d) : campo(c, d, d)).join('')}</section>` : ''}
    ${(f.calculados || []).length ? `<section class="card calc"><h3>Calculado</h3><div id="calc">${htmlCalc(f, d)}</div></section>` : ''}
    <section class="card"><h3>Fotos${fotoObrig ? ' <i class="req">obrigatória</i>' : ''}</h3>${widgetFotos('fotos', d.fotos)}</section>
    <section class="card"><h3>Observações</h3><textarea rows="3" data-f="observacoes" aria-label="Observações">${esc(d.observacoes)}</textarea></section>
    <div id="valid">${htmlValid(f, reg)}</div>
  </main>
  <footer class="rodape">${!S.form.novo ? '<button class="btn perigo" data-a="excluir-reg">Excluir</button>' : ''}<button class="btn prim" data-a="salvar">Salvar</button></footer>`;
}
function atualizarVivos() {
  const f = S.fichaPorId[S.form.reg.ficha];
  const c = $('#calc'); if (c) c.innerHTML = htmlCalc(f, S.form.reg.dados);
  const v = $('#valid'); if (v) v.innerHTML = htmlValid(f, S.form.reg);
}

/* ================= ações de registro ================= */
/* Código SNV do registro sai do segmento que contém o km (enquanto não for editado à mão). */
function snvDoKm(d, k) {
  const s = segmentoNoKm(k);
  if (s?.c && (vazio(d.snv) || d._snv_auto)) { d.snv = s.c; d._snv_auto = true; }
}
function novoRegistro(fid) {
  const f = S.fichaPorId[fid], L = f.localizacao;
  const pref = JSON.parse(localStorage.getItem('pref:' + S.inv.id) || '{}');
  const d = { fotos: [] };
  // com a base do SNV, o código sai do km (snvDoKm); sem ela, repete o último usado
  if (L.snv) { d.snv = S.inv.eixo?.segmentos?.length ? '' : pref.snv || (S.inv.cab.snv_codigos || [])[0] || ''; d._snv_auto = true; }
  if (L.tipo_pista) d.tipo_pista = pref.tipo_pista || 'PS';
  if (L.lado) d.lado = pref.lado || '';
  if (L.modo === 'pontual') {
    const k = kmEstimado(); d.km = k ?? '';
    if (S.gps && Date.now() - S.gps.ts < 15000) d.coord = { ...S.gps };
    snvDoKm(d, k);
  }
  f.campos.forEach(c => { if (c.tipo === 'subtabela') d[c.id] = Array.from({ length: c.min_linhas || 0 }, () => ({})); });
  S.form = { reg: { id: uid(), inv: S.inv.id, ficha: fid, dados: d, status: 'novo', criado: Date.now(), revisto: true }, novo: true, sujo: false, novas: [] };
  S.view = 'form'; render(); window.scrollTo(0, 0);
}
async function salvar(sair = true) {
  const reg = S.form.reg, f = S.fichaPorId[reg.ficha];
  const v = validar(f, reg.dados, reg);
  reg.status = v.err.length ? 'pendente' : 'ok';
  reg.revisto = true; reg.alterado = Date.now();
  const ant = S.regs.find(r => r.id === reg.id);
  await DB.put('registros', reg);
  const copia = structuredClone(reg);
  if (ant) S.regs[S.regs.indexOf(ant)] = copia; else S.regs.push(copia);
  if (ant) { const novos = new Set(idsFotos(reg)); await apagarFotosOrfas(idsFotos(ant).filter(i => !novos.has(i))); }
  const pref = JSON.parse(localStorage.getItem('pref:' + S.inv.id) || '{}');
  ['snv', 'tipo_pista', 'lado'].forEach(k => { if (!vazio(reg.dados[k])) pref[k] = reg.dados[k]; });
  localStorage.setItem('pref:' + S.inv.id, JSON.stringify(pref));
  S.form.novo = false; S.form.sujo = false; S.form.novas = [];
  if (sair) {
    S.view = 'inv'; render();
    toast(statusDe(reg) === 'aberto' ? 'Salvo: trecho segue em andamento' : v.err.length ? `Salvo com ${v.err.length} pendência(s)` : 'Salvo');
  }
}
async function iniciarAqui() {
  const reg = S.form.reg, d = reg.dados, k = kmEstimado();
  if (k != null) d.km_inicial = k;
  if (S.gps && Date.now() - S.gps.ts < 15000) d.coord_inicial = { ...S.gps };
  snvDoKm(d, k);
  reg.odoIni = S.odo; reg.encerrado = false;
  await salvar(false); render();
  toast(k == null ? 'Iniciado. Digite o km inicial (km não calibrado).' : 'Trecho iniciado. Pode voltar e seguir.');
}
async function encerrar(id) {
  const noForm = S.view === 'form' && S.form.reg.id === id;
  const reg = noForm ? S.form.reg : structuredClone(S.regs.find(r => r.id === id));
  const f = S.fichaPorId[reg.ficha], d = reg.dados, k = kmEstimado();
  if (k != null) d.km_final = k;
  if (S.gps && Date.now() - S.gps.ts < 15000) d.coord_final = { ...S.gps };
  const ce = f.campos.find(c => c.origem === 'gps_editavel');
  if (ce && reg.odoIni != null) {
    let m = S.odo - reg.odoIni;
    if (d.coord_inicial && d.coord_final) m = Math.max(m, dist(d.coord_inicial, d.coord_final));
    d[ce.id] = Math.round(m);
  }
  reg.encerrado = true; reg.odoFim = S.odo;
  S.form = { reg, novo: false, sujo: false, novas: noForm ? S.form.novas : [] };
  await salvar(false);
  S.view = 'form'; render(); window.scrollTo(0, 0);
  toast('Trecho encerrado. Confira os dados e salve.');
}
async function excluirReg() {
  if (!await confirmar('Excluir este registro e as fotos dele?', 'Excluir', 'perigo')) return;
  const reg = S.form.reg, ant = S.regs.find(r => r.id === reg.id);
  await DB.del('registros', reg.id);
  S.regs = S.regs.filter(r => r.id !== reg.id);
  await apagarFotosOrfas([...idsFotos(reg), ...(ant ? idsFotos(ant) : [])]);
  S.view = 'inv'; render(); toast('Registro excluído');
}

/* ================= inventário ================= */
async function salvarCab() {
  const c = S.cabEdit.cab;
  const falta = S.spec.cabecalho.campos
    .filter(x => x.obrigatorio && (vazio(c[x.id]) || (Array.isArray(c[x.id]) && !c[x.id].length)))
    .map(x => x.rotulo);
  if (falta.length) return avisar('Preencha: ' + falta.map(esc).join(', ') + '.');
  if (typeof c.km_inicial !== 'number' || typeof c.km_final !== 'number' || c.km_final <= c.km_inicial)
    return avisar('O km final do segmento precisa ser maior que o inicial.');
  const e = S.cabEdit.eixo;
  if (e && (e.br !== c.rod_br || e.uf !== c.rod_uf || e.snv !== (c.snv_id || e.snv)))
    return avisar('A rodovia ou a versão do SNV mudou depois do download. Baixe o eixo de novo.');
  if (e && (c.km_inicial < e.kmMin - 0.05 || c.km_final > e.kmMax + 0.05))
    return avisar(`O segmento precisa estar dentro da BR-${e.br}/${e.uf} no ${esc(rotVer(e.snv))}: km ${fmtKm(e.kmMin)} a ${fmtKm(e.kmMax)}.`);
  if (!e && !await confirmar('Sem o eixo do SNV, o km de cada registro vai depender da calibração em marcos. Salvar assim mesmo?', 'Salvar sem eixo')) return;
  c.extensao_km = arred(c.km_final - c.km_inicial, 1);
  let inv = S.cabEdit.inv;
  if (inv) inv.cab = c; else inv = { id: uid(), cab: c, criado: Date.now(), edicao_anterior: null, kmRef: null };
  inv.eixo = e || inv.eixo || null;
  await DB.put('inventarios', inv);
  S.tab = 'registrar';
  await abrirInv(inv.id); toast('Inventário salvo');
}
async function novaEdicao() {
  if (!await confirmar('Criar uma nova edição a partir desta? Todos os registros são copiados como "não revistos". Cada um precisa ser conferido antes da exportação (art. 87).', 'Criar edição')) return;
  const inv = { id: uid(), cab: { ...structuredClone(S.inv.cab), data: hoje(), declaracao_fiscal: false }, criado: Date.now(), edicao_anterior: S.inv.id, kmRef: null, eixo: S.inv.eixo || null };
  await DB.put('inventarios', inv);
  for (const r of S.regs) {
    if (statusDe(r) === 'aberto') continue;
    await DB.put('registros', { ...structuredClone(r), id: uid(), inv: inv.id, revisto: false });
  }
  S.tab = 'registros'; await abrirInv(inv.id); toast('Nova edição criada');
}
async function excluirInv() {
  if (!await confirmar(`Excluir o inventário ${esc(S.inv.cab.rodovia)} com ${S.regs.length} registro(s) e as fotos deles? Não dá para desfazer.`, 'Excluir', 'perigo')) return;
  const ids = S.regs.flatMap(idsFotos);
  for (const r of S.regs) await DB.del('registros', r.id);
  await DB.del('inventarios', S.inv.id);
  await apagarFotosOrfas(ids);
  localStorage.removeItem('pref:' + S.inv.id);
  await irHome(); toast('Inventário excluído');
}

/* ================= exportação ================= */
const nomeBase = () => {
  const c = S.inv.cab;
  return `inventario_${c.rodovia}_km${fmtKm(c.km_inicial)}-${fmtKm(c.km_final)}_${c.data}`.replace(/[^\w.\-]+/g, '_');
};
const kmLabel = r => { const k = kmDe(r); return isFinite(k) ? 'km' + k.toFixed(1) : 'km-sem'; };
const nomeArq = (r, campo, x, i) => `fotos/${r.ficha}/${kmLabel(r)}_${r.id.slice(0, 6)}${campo === 'fotos' ? '' : '_' + campo}_${i + 1}.${x.ext}`;
const nomesArqs = (r, campo) => (r.dados[campo] || []).map((x, i) => nomeArq(r, campo, x, i));
const situacao = r => { const s = statusDe(r); return ({ aberto: 'em andamento', pendente: 'pendente', ok: 'ok' }[s] || s) + (r.revisto === false ? ' · não revisto' : ''); };
const cel = (v, s = 5) => (typeof v === 'number' && isFinite(v) ? { v: s === 6 ? v : arred(v, 3), s } : { v: vazio(v) ? '' : String(v), s: 3 });

function linhasCab() {
  const c = S.inv.cab, L = t => ({ v: t, s: 4 });
  return [
    [L('Superintendência Regional'), c.sre_uf, null, L('Rodovia'), c.rodovia],
    [L('Trecho'), c.trecho, null, L('Subtrecho'), c.subtrecho],
    [L('SNV – versão'), c.snv_versao, null, L('Códigos SNV'), (c.snv_codigos || []).join(', ')],
    [L('Segmento'), `km ${fmtKm(c.km_inicial)} – km ${fmtKm(c.km_final)}`, null, L('Extensão (km)'), arred(c.km_final - c.km_inicial, 1)],
    [L('Data do inventário'), dataBR(c.data), null, L('Unidade local'), c.unidade_local]
  ];
}
function colunasFicha(f) {
  const L = f.localizacao, C = [];
  const add = (t, get, w = 14, s = 5) => C.push({ t, get, w, s });
  const lat = c => (c ? arred(c.lat, 6) : ''), lon = c => (c ? arred(c.lon, 6) : '');
  const val = (c, o) => (c.tipo === 'lista' ? rot(c.lista, o[c.id]) : o[c.id]);
  const KM = 7, CO = 6;
  if (L.snv) add('SNV', x => x.snv, 16);
  if (L.tipo_pista) add('Tipo de pista', x => rot('tipo_pista', x.tipo_pista), 22);
  if (L.modo === 'linear') {
    add('km inicial', x => x.km_inicial, 10, KM); add('km final', x => x.km_final, 10, KM);
    add('Lat. inicial', x => lat(x.coord_inicial), 12, CO); add('Long. inicial', x => lon(x.coord_inicial), 12, CO);
    add('Lat. final', x => lat(x.coord_final), 12, CO); add('Long. final', x => lon(x.coord_final), 12, CO);
  } else {
    add('km', x => x.km, 10, KM); add('Latitude', x => lat(x.coord), 12, CO); add('Longitude', x => lon(x.coord), 12, CO);
  }
  if (L.lado) add('Lado', x => x.lado, 7);
  for (const c of f.campos) {
    if (c.tipo === 'fotos') continue;
    if (c.tipo === 'arquivos') { add(c.rotulo, x => nomesArqs(x.__reg, c.id).join('; '), 30); continue; }
    if (c.tipo === 'subtabela') {
      c.campos.forEach(sc => add(sc.rotulo, (x, sr) => (sr ? val(sc, sr) : ''), 18));
      (c.calculados || []).forEach(k => add(k.rotulo + (k.status === 'confirmar' ? ' *' : ''), (x, sr) => (sr ? arred(sr[k.id]) : ''), 14));
      continue;
    }
    add(c.rotulo + (c.proposta ? ' (proposta)' : ''), x => val(c, x), c.tipo === 'lista' ? 22 : c.tipo.startsWith('texto') ? 28 : 14);
  }
  // calculado da ficha-mãe numa ficha com subtabela: só na 1ª linha, para a coluna poder ser somada
  (f.calculados || []).forEach(k => add(k.rotulo + (k.status === 'confirmar' ? ' *' : ''), (x, sr, i) => (i > 0 ? '' : arred(x[k.id])), 14));
  add('Observações', x => x.observacoes, 30);
  add('Fotos', x => nomesArqs(x.__reg, 'fotos').join('; '), 40);
  add('Situação', x => situacao(x.__reg), 14);
  return C;
}
function abaFicha(f) {
  const regs = S.regs.filter(r => r.ficha === f.id).sort((a, b) => kmDe(a) - kmDe(b));
  const cols = colunasFicha(f);
  const rows = [[{ v: `ANEXO ${f.anexo} – ${f.nome.toUpperCase()} (folha ${f.folha})`, s: 2 }], ...linhasCab(), [], cols.map(c => ({ v: c.t, s: 1 }))];
  const freeze = rows.length;
  const sub = f.campos.find(c => c.tipo === 'subtabela');
  for (const r of regs) {
    const ctx = calcular(f, r.dados); ctx.__reg = r;
    const subRows = sub ? (ctx[sub.id] && ctx[sub.id].length ? ctx[sub.id] : [{}]) : [null];
    subRows.forEach((sr, i) => rows.push(cols.map(c => cel(c.get(ctx, sr, i), c.s))));
  }
  if (!regs.length) rows.push([{ v: 'Sem registros neste inventário.', s: 0 }]);
  const confirmarAlgum = [...(f.calculados || []), ...(sub?.calculados || [])].some(k => k.status === 'confirmar');
  if (confirmarAlgum) rows.push([], [{ v: '* Fórmula a confirmar (ver pendências da especificação).', s: 0 }]);
  return { name: f.aba, rows, cols: cols.map(c => c.w), freeze };
}
function abaResumoXlsx() {
  const R = calcularResumo(), c = S.inv.cab, p = R.anexoV;
  const rows = [[{ v: 'ANEXO III – RESUMO DO INVENTÁRIO (folha 16 de 16)', s: 2 }], ...linhasCab(), []];
  for (const g of R.grupos) {
    rows.push([{ v: g.nome, s: 1 }, { v: 'Unidade', s: 1 }, { v: 'Total', s: 1 }, { v: 'Observação', s: 1 }]);
    g.itens.forEach(it => rows.push([
      { v: it.rotulo, s: 3 }, { v: it.unidade, s: 3 }, cel(it.total),
      { v: [it.status === 'confirmar' ? 'Fórmula a confirmar' : '', it.pendente ? 'Pendente: ' + it.pendente : '', it.nota || ''].filter(Boolean).join(' · '), s: 3 }
    ]));
    if (g.nota) rows.push([{ v: g.nota, s: 0 }]);
    rows.push([]);
  }
  rows.push([{ v: 'Anexo V – intervenção funcional', s: 1 }, { v: 'Unidade', s: 1 }, { v: 'Total', s: 1 }, { v: 'Observação', s: 1 }]);
  rows.push([{ v: 'Área de pista e acostamento (Anexo II)', s: 3 }, { v: 'm²', s: 3 }, cel(p.base), { v: '', s: 3 }]);
  rows.push([{ v: 'Área de intervenção funcional', s: 3 }, { v: 'm²', s: 3 }, cel(p.interv), { v: p.pct != null && p.pct > 0.5 ? 'Acima de 50%: análise da CGMRR' : '', s: 3 }]);
  rows.push([{ v: 'Percentual', s: 3 }, { v: '%', s: 3 }, cel(p.pct != null ? p.pct * 100 : ''), { v: 'Limite: 50%', s: 3 }]);
  rows.push([], [{ v: 'Observações', s: 4 }, c.observacoes || ''], [{ v: 'Responsável', s: 4 }, c.responsavel_nome || ''], [{ v: 'Cargo e função', s: 4 }, c.responsavel_cargo_funcao || '']);
  return { name: S.spec.resumo.aba, rows, cols: [46, 10, 14, 50] };
}
async function podeExportar() {
  const nr = S.regs.filter(r => r.revisto === false).length;
  if (S.inv.edicao_anterior && nr && !S.inv.cab.declaracao_fiscal)
    return confirmar(`${nr} registro(s) vieram da edição anterior e ainda não foram revistos. O art. 87 não aceita cópia sem revisão. Exportar mesmo assim, como rascunho?`, 'Exportar rascunho');
  return true;
}
const gerarXlsx = () => XLSX_MINI.workbook([abaResumoXlsx(), ...S.fichas.map(abaFicha)]);
async function exportarXlsx() {
  if (!await podeExportar()) return;
  baixar(gerarXlsx(), nomeBase() + '.xlsx'); toast('Planilha gerada');
}
async function exportarPacote() {
  if (!await podeExportar()) return;
  toast('Montando pacote…');
  const files = [{ name: nomeBase() + '.xlsx', data: new Uint8Array(await gerarXlsx().arrayBuffer()) }];
  for (const r of S.regs) {
    const f = S.fichaPorId[r.ficha];
    for (const campoId of ['fotos', ...f.campos.filter(c => c.tipo === 'arquivos').map(c => c.id)]) {
      for (const [i, x] of (r.dados[campoId] || []).entries()) {
        const foto = await DB.get('fotos', x.id);
        if (foto) files.push({ name: nomeArq(r, campoId, x, i), data: new Uint8Array(await foto.blob.arrayBuffer()) });
      }
    }
  }
  baixar(XLSX_MINI.zip(files), nomeBase() + '.zip'); toast(`Pacote com ${files.length - 1} arquivo(s) de foto`);
}
const blobParaDataURL = b => new Promise((res, rej) => { const fr = new FileReader(); fr.onload = () => res(fr.result); fr.onerror = () => rej(fr.error); fr.readAsDataURL(b); });
async function exportarBackup() {
  toast('Gerando cópia…');
  const fotos = [];
  for (const id of new Set(S.regs.flatMap(idsFotos))) {
    const f = await DB.get('fotos', id);
    if (f) { const { blob, ...meta } = f; fotos.push({ ...meta, data: await blobParaDataURL(blob) }); }
  }
  const json = { formato: 'inventario-rodoviario-backup', versao: 1, gerado: new Date().toISOString(), inventario: S.inv, registros: S.regs, fotos };
  baixar(new Blob([JSON.stringify(json)], { type: 'application/json' }), nomeBase() + '_backup.json');
}
async function importarBackup(file) {
  const j = JSON.parse(await file.text());
  if (j.formato !== 'inventario-rodoviario-backup') throw new Error('arquivo não é uma cópia de segurança deste app');
  const existe = await DB.get('inventarios', j.inventario.id);
  if (existe && !await confirmar('Este inventário já existe neste aparelho. Substituir pelos dados da cópia?', 'Substituir', 'perigo')) return;
  await DB.put('inventarios', j.inventario);
  for (const r of j.registros) await DB.put('registros', r);
  for (const f of j.fotos) { const { data, ...meta } = f; await DB.put('fotos', { ...meta, blob: await (await fetch(data)).blob() }); }
  await irHome(); toast(`Importado: ${j.registros.length} registro(s)`);
}

/* ================= eventos ================= */
function alvoDe(el) {
  const d = S.form.reg.dados;
  return el.dataset.sub ? d[el.dataset.sub][Number(el.dataset.row)] : d;
}
function atribuir(el) {
  const alvo = alvoDe(el), f = el.dataset.f;
  alvo[f] = el.dataset.num ? parseNum(el.value) : el.value;
  S.form.sujo = true;
  if (f === 'snv') alvo._snv_auto = false;
  if ((f === 'km' || f === 'km_inicial') && !el.dataset.sub) { // km digitado: o código SNV acompanha
    snvDoKm(alvo, alvo[f]);
    const s = $('input[data-f=snv]'); if (s && alvo._snv_auto) s.value = alvo.snv;
  }
}
function atribuirCab(el) {
  const c = S.cabEdit.cab, id = el.dataset.cab;
  c[id] = el.type === 'checkbox' ? el.checked : el.dataset.num ? parseNum(el.value) : el.dataset.lista ? el.value.split(',').map(s => s.trim()).filter(Boolean) : el.value;
  if (id === 'trecho') c._auto_trecho = false;
  if (id === 'snv_codigos') c._auto_codigos = false;
  if (id === 'unidade_local') c._auto_ul = false;
  const x = $('#cab-ext');
  if (x) x.textContent = `${fmt(typeof c.km_final === 'number' && typeof c.km_inicial === 'number' ? c.km_final - c.km_inicial : NaN, 1)} km`;
  const e = S.cabEdit.eixo;
  if (e && (id === 'km_inicial' || id === 'km_final')) { // códigos e trecho acompanham o km digitado
    preencherDoSNV(c, e);
    const t = $('[data-cab=trecho]'); if (t && c._auto_trecho) t.value = c.trecho;
    const s = $('[data-cab=snv_codigos]'); if (s && c._auto_codigos) s.value = c.snv_codigos.join(', ');
    const u = $('[data-cab=unidade_local]'); if (u && c._auto_ul) u.value = c.unidade_local;
    const l = $('#segs-lista'); if (l) l.innerHTML = listaSegmentos(c, e);
  }
}

document.addEventListener('click', async e => {
  const b = e.target.closest('[data-a]');
  if (!b) return;
  const a = b.dataset.a, id = b.dataset.id;
  try {
    switch (a) {
      case 'home': return irHome();
      case 'novo-inv': return abrirCab(null);
      case 'baixar-eixo': return acaoBaixarEixo(b);
      case 'buscar-siac': return acaoBuscarSIAC(b);
      case 'cat-recarregar': S.cat = null; return abrirCab(S.cabEdit.inv);
      case 'abrir-inv': S.tab = 'registrar'; S.filtro = ''; return abrirInv(id);
      case 'abrir-atual': S.view = 'inv'; return render();
      case 'editar-cab': return abrirCab(S.inv);
      case 'salvar-cab': return salvarCab();
      case 'aba': S.tab = b.dataset.v; render(); return window.scrollTo(0, 0);
      case 'calibrar': return calibrar();
      case 'nova': return novoRegistro(id);
      case 'abrir-reg': {
        S.form = { reg: structuredClone(S.regs.find(x => x.id === id)), novo: false, sujo: false, novas: [] };
        S.view = 'form'; render(); return window.scrollTo(0, 0);
      }
      case 'voltar':
        if (S.form.sujo && !await confirmar('Sair sem salvar as alterações?', 'Sair', 'perigo')) return;
        await apagarFotosOrfas(S.form.novas || []);
        S.view = 'inv'; return render();
      case 'chip': {
        const al = alvoDe(b), f = b.dataset.f;
        al[f] = al[f] === b.dataset.v ? '' : b.dataset.v;
        S.form.sujo = true; return render();
      }
      case 'sub-add': S.form.reg.dados[b.dataset.sub].push({}); S.form.sujo = true; return render();
      case 'sub-del': S.form.reg.dados[b.dataset.sub].splice(Number(b.dataset.row), 1); S.form.sujo = true; return render();
      case 'iniciar': return iniciarAqui();
      case 'encerrar-form': return encerrar(S.form.reg.id);
      case 'encerrar': return encerrar(id);
      case 'regravar': {
        if (!S.gps || Date.now() - S.gps.ts > 15000) return avisar('Sem posição de GPS no momento.');
        const d = S.form.reg.dados; d.coord = { ...S.gps };
        const k = kmEstimado(); if (k != null) { d.km = k; snvDoKm(d, k); }
        S.form.sujo = true; return render();
      }
      case 'salvar': return salvar();
      case 'excluir-reg': return excluirReg();
      case 'foto-del': {
        const l = S.form.reg.dados[b.dataset.campo], i = l.findIndex(x => x.id === id);
        if (i >= 0) l.splice(i, 1);
        S.form.sujo = true; return render();
      }
      case 'ver-foto': return modal(`<img class="full" src="${S.thumbs[id] || ''}" alt="Foto">`, [{ t: 'Fechar', v: true }]);
      case 'revisto': {
        const r = S.regs.find(x => x.id === id); r.revisto = true;
        await DB.put('registros', r); return render();
      }
      case 'xlsx': return exportarXlsx();
      case 'pacote': return exportarPacote();
      case 'backup': return exportarBackup();
      case 'nova-edicao': return novaEdicao();
      case 'excluir-inv': return excluirInv();
    }
  } catch (err) { console.error(err); avisar('Erro: ' + esc(err.message)); }
});
document.addEventListener('input', e => {
  const el = e.target;
  if (el.dataset.cab) return atribuirCab(el);
  if (el.dataset.f !== undefined && S.view === 'form' && el.tagName !== 'SELECT') { atribuir(el); atualizarVivos(); }
});
document.addEventListener('change', async e => {
  const el = e.target;
  try {
    if (el.dataset.foto !== undefined) {
      const files = [...el.files]; el.value = '';
      if (files.length) await adicionarFotos(files, el.dataset.foto);
      return;
    }
    if (el.hasAttribute('data-importar')) {
      const file = el.files[0]; el.value = '';
      if (file) await importarBackup(file);
      return;
    }
    if (el.dataset.ch === 'filtro') { S.filtro = el.value; return render(); }
    if (el.hasAttribute('data-siac-api')) {
      const v = el.value.trim();
      if (v && !/^https:\/\/|^http:\/\/(localhost|127\.0\.0\.1)(:|\/|$)/.test(v)) { el.value = siacApi(); return avisar('Use um endereço https://.'); }
      if (v) localStorage.setItem('siac-api', v); else localStorage.removeItem('siac-api');
      return render();
    }
    if (el.dataset.snv) {
      const c = S.cabEdit.cab; c[el.dataset.snv] = el.value;
      if (el.dataset.snv === 'rod_uf') c.rod_br = '';
      return render();
    }
    if (el.tagName === 'SELECT' && el.dataset.f) { atribuir(el); return render(); }
  } catch (err) { console.error(err); avisar('Erro: ' + esc(err.message)); }
});

/* ================= início ================= */
(async function init() {
  try {
    await carregarSpec();
    await DB.open();
    navigator.storage?.persist?.();
    iniciarGPS();
    await irHome();
    if ('serviceWorker' in navigator && location.protocol !== 'file:') navigator.serviceWorker.register('sw.js').catch(() => {});
  } catch (err) {
    console.error(err);
    $('#app').innerHTML = `<p class="vazio">Erro ao iniciar: ${esc(err.message)}</p>`;
  }
})();
