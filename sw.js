// Guarda o app no aparelho para funcionar sem sinal. Mude VERSAO a cada atualização dos arquivos.
const VERSAO = 'inventario-v6';
const ARQUIVOS = ['./', 'index.html', 'app.js', 'xlsx.js', 'fichas.json', 'manifest.webmanifest', 'icon.svg'];

self.addEventListener('install', e => {
  e.waitUntil(caches.open(VERSAO).then(c => c.addAll(ARQUIVOS)));
  self.skipWaiting();
});
self.addEventListener('activate', e => {
  e.waitUntil(caches.keys().then(ks => Promise.all(ks.filter(k => k !== VERSAO).map(k => caches.delete(k)))));
  self.clients.claim();
});
// Responde do cache na hora e atualiza o cache em segundo plano quando houver rede.
self.addEventListener('fetch', e => {
  if (e.request.method !== 'GET' || new URL(e.request.url).origin !== location.origin) return;
  e.respondWith(caches.open(VERSAO).then(async cache => {
    const salvo = await cache.match(e.request, { ignoreSearch: true });
    const rede = fetch(e.request).then(r => { if (r.ok) cache.put(e.request, r.clone()); return r; }).catch(() => salvo);
    return salvo || rede;
  }));
});
