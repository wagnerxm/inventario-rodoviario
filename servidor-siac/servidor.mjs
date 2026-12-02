// Servidor próprio do Inventário Rodoviário para consultar contratos no SIAC.
// Roda na VPS, separado do KM Check. Sem dependências: node servidor.mjs
//
// Variáveis (em /etc/inventario-siac.env, nunca no repositório):
//   PORTA=8790              porta local (o proxy HTTPS da VPS encaminha para ela)
//   ORIGENS=https://wagnerxm.github.io   sites que podem chamar o servidor (vírgula)
//   SIGO_API_KEY / SIAC_CPF / SIAC_SENHA  acesso ao SIAC pela API do SIGO, lidos só por siac.mjs
import http from 'node:http';
import fs from 'node:fs/promises';
import path from 'node:path';
import { consultarContrato } from './siac.mjs';

const PORTA = +process.env.PORTA || 8790;
const ORIGENS = (process.env.ORIGENS || 'https://wagnerxm.github.io').split(',').map(s => s.trim()).filter(Boolean);
const CACHE = process.env.CACHE_DIR || path.join(import.meta.dirname, 'cache');
const VALIDADE = 12 * 3600e3;          // contrato consultado há menos de 12 h volta do cache
const LIMITE = { janela: 60e3, max: 6 }; // por IP: no máximo 6 consultas por minuto
const UFS = new Set('AC AL AM AP BA CE DF ES GO MA MG MS MT PA PB PE PI PR RJ RN RO RR RS SC SE SP TO'.split(' '));

const acessos = new Map();
const emAndamento = new Map(); // mesma consulta pedida duas vezes ao mesmo tempo vai uma vez só ao SIAC

function responder(res, status, corpo, origem) {
  const h = { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store', Vary: 'Origin' };
  if (origem && ORIGENS.includes(origem)) Object.assign(h, {
    'Access-Control-Allow-Origin': origem,
    'Access-Control-Allow-Methods': 'POST, GET, OPTIONS',
    'Access-Control-Allow-Headers': 'Content-Type',
    'Access-Control-Max-Age': '86400'
  });
  res.writeHead(status, h);
  res.end(status === 204 ? undefined : JSON.stringify(corpo));
}
function lerCorpo(req, max = 4096) {
  return new Promise((ok, falha) => {
    let t = '';
    req.on('data', d => { t += d; if (t.length > max) { falha(new Error('Pedido grande demais')); req.destroy(); } });
    req.on('end', () => { try { ok(JSON.parse(t || '{}')); } catch { falha(new Error('JSON inválido')); } });
    req.on('error', falha);
  });
}
function limitado(ip) {
  const agora = Date.now(), l = (acessos.get(ip) || []).filter(t => agora - t < LIMITE.janela);
  l.push(agora); acessos.set(ip, l);
  return l.length > LIMITE.max;
}
const arqCache = (n, uf) => path.join(CACHE, `${uf}-${n.replace(/[^\d]/g, '')}.json`);

async function contrato(numero, uf) {
  const arq = arqCache(numero, uf);
  try {
    const c = JSON.parse(await fs.readFile(arq, 'utf8'));
    if (Date.now() - c.em < VALIDADE) return { ...c.dados, cache: true };
  } catch {}
  const chave = `${uf}|${numero}`;
  if (!emAndamento.has(chave)) emAndamento.set(chave, (async () => {
    try {
      const dados = await consultarContrato(numero, uf);
      await fs.mkdir(CACHE, { recursive: true });
      await fs.writeFile(arq, JSON.stringify({ em: Date.now(), dados }));
      return dados;
    } finally { emAndamento.delete(chave); }
  })());
  return emAndamento.get(chave);
}

http.createServer(async (req, res) => {
  const origem = req.headers.origin;
  const url = new URL(req.url, 'http://x');
  try {
    if (req.method === 'OPTIONS') return responder(res, 204, null, origem);
    if (req.method === 'GET' && url.pathname === '/api/saude') return responder(res, 200, { ok: true }, origem);
    if (req.method !== 'POST' || url.pathname !== '/api/siac/contrato-completo') return responder(res, 404, { error: 'Não encontrado' }, origem);
    if (origem && !ORIGENS.includes(origem)) return responder(res, 403, { error: 'Origem não autorizada' });
    const ip = req.headers['x-real-ip'] || req.socket.remoteAddress;
    if (limitado(ip)) return responder(res, 429, { error: 'Muitas consultas seguidas. Espere um minuto.' }, origem);

    const { numero_contrato, fiscalizadora } = await lerCorpo(req);
    const numero = String(numero_contrato || '').trim(), uf = String(fiscalizadora || '').trim().toUpperCase();
    if (!/^\d{2} \d{5}\/\d{4}$/.test(numero)) return responder(res, 400, { error: 'Número do contrato no formato 14 00123/2024' }, origem);
    if (!UFS.has(uf)) return responder(res, 400, { error: 'UF fiscalizadora inválida' }, origem);

    const resultado = await contrato(numero, uf);
    console.log(new Date().toISOString(), 'contrato', uf, numero, resultado.cache ? '(cache)' : '');
    responder(res, 200, { resultado }, origem);
  } catch (err) {
    console.error(new Date().toISOString(), err);
    responder(res, err.status || 502, { error: err.publico || 'Falha ao consultar o SIAC' }, origem);
  }
}).listen(PORTA, '127.0.0.1', () => console.log(`SIAC do inventário em 127.0.0.1:${PORTA}, origens: ${ORIGENS.join(', ')}`));
