// Guarda la app en el teléfono para que abra sin internet. Los datos viven en IndexedDB, no aquí.
const CACHE = 'cuentas-chicho-v13';
const ARCHIVOS = ['./', 'index.html', 'estilos.css', 'app.js', 'lector.js', 'xlsx.mini.min.js', 'legalizar.js', 'impuestos.js', 'legalizacion.js', 'ismocol.js', 'exceljs.min.js', 'importar.js', 'pdf.min.js', 'pdf.worker.min.js', 'manifest.webmanifest',
  'icon-192.png', 'icon-512.png', 'apple-touch-icon.png'];

// El lector de fotos del teléfono (~10 MB) va en su propia caché, que no se borra al actualizar la app.
const CACHE_OCR = 'cuentas-chicho-ocr-5.1.1';
const OCR = ['ocr/tesseract.min.js', 'ocr/worker.min.js', 'ocr/tesseract-core-simd-lstm.wasm.js', 'ocr/tesseract-core-lstm.wasm.js', 'ocr/spa.traineddata.gz'];
self.addEventListener('install', e => {
  e.waitUntil(caches.open(CACHE).then(c => c.addAll(ARCHIVOS)).then(() => self.skipWaiting()));
  // Descarga el lector en segundo plano para que funcione sin internet; si falla, se baja cuando se use.
  caches.open(CACHE_OCR).then(async c => { for (const f of OCR) if (!(await c.match(f))) await c.add(f).catch(() => {}); });
});
self.addEventListener('activate', e => {
  e.waitUntil(caches.keys().then(ks => Promise.all(ks.filter(k => k !== CACHE && k !== CACHE_OCR).map(k => caches.delete(k))))
    .then(() => self.clients.claim()));
});
// Red primero (recibe actualizaciones); si no hay internet, usa la copia guardada.
self.addEventListener('fetch', e => {
  const url = new URL(e.request.url);
  if (e.request.method !== 'GET' || url.origin !== location.origin) return;
  if (url.pathname.includes('/ocr/')) { // caché primero: estos archivos no cambian
    e.respondWith(caches.open(CACHE_OCR).then(c => c.match(e.request, { ignoreSearch: true }).then(r => r ||
      fetch(e.request).then(res => { if (res.ok) c.put(e.request, res.clone()); return res; }))));
    return;
  }
  e.respondWith(
    fetch(e.request).then(r => {
      if (r.ok) { const copia = r.clone(); caches.open(CACHE).then(c => c.put(e.request, copia)); }
      return r;
    }).catch(() => caches.match(e.request, { ignoreSearch: true }).then(r => r || caches.match('index.html')))
  );
});
