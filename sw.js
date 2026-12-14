// Guarda la app en el teléfono para que abra sin internet. Los datos viven en IndexedDB, no aquí.
const CACHE = 'cuentas-chicho-v9';
const ARCHIVOS = ['./', 'index.html', 'estilos.css', 'app.js', 'lector.js', 'xlsx.mini.min.js', 'legalizar.js', 'impuestos.js', 'legalizacion.js', 'ismocol.js', 'exceljs.min.js', 'importar.js', 'pdf.min.js', 'pdf.worker.min.js', 'manifest.webmanifest',
  'icon-192.png', 'icon-512.png', 'apple-touch-icon.png'];

self.addEventListener('install', e => {
  e.waitUntil(caches.open(CACHE).then(c => c.addAll(ARCHIVOS)).then(() => self.skipWaiting()));
});
self.addEventListener('activate', e => {
  e.waitUntil(caches.keys().then(ks => Promise.all(ks.filter(k => k !== CACHE).map(k => caches.delete(k))))
    .then(() => self.clients.claim()));
});
// Red primero (recibe actualizaciones); si no hay internet, usa la copia guardada.
self.addEventListener('fetch', e => {
  if (e.request.method !== 'GET' || new URL(e.request.url).origin !== location.origin) return;
  e.respondWith(
    fetch(e.request).then(r => {
      if (r.ok) { const copia = r.clone(); caches.open(CACHE).then(c => c.put(e.request, copia)); }
      return r;
    }).catch(() => caches.match(e.request, { ignoreSearch: true }).then(r => r || caches.match('index.html')))
  );
});
