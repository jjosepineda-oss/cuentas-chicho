// Legalizar con PDF: lee los recibos de uno o varios PDF, los compara con los gastos de Ismocol
// por legalizar y permite adjuntar cada recibo como soporte de su gasto.
// Los PDF con texto se leen dentro del teléfono (sin internet). Los PDF escaneados (imagen)
// se leen con el servicio de tu Drive cuando hay internet.
'use strict';
let CONCILIACION = null; // { sub, recibos: [...], pares: [...], sobrantes: [...], faltantes: [...] }

function cargarPdfJs() {
  if (window.pdfjsLib) return Promise.resolve(window.pdfjsLib);
  return new Promise((ok, mal) => {
    const s = document.createElement('script'); s.src = 'pdf.min.js';
    s.onload = () => { pdfjsLib.GlobalWorkerOptions.workerSrc = 'pdf.worker.min.js'; ok(pdfjsLib); };
    s.onerror = () => mal(new Error('No se pudo cargar el lector de PDF'));
    document.head.appendChild(s);
  });
}

// Texto de una página respetando las líneas (agrupa por posición vertical).
async function textoPagina(pagina) {
  const c = await pagina.getTextContent(), filas = new Map();
  for (const it of c.items) {
    if (!it.str || !it.str.trim()) continue;
    const y = Math.round(it.transform[5] / 3) * 3, x = it.transform[4];
    if (!filas.has(y)) filas.set(y, []);
    filas.get(y).push({ x, s: it.str });
  }
  return [...filas.entries()].sort((a, b) => b[0] - a[0])
    .map(([, l]) => l.sort((a, b) => a.x - b.x).map(t => t.s).join(' ').replace(/\s+/g, ' ').trim()).join('\n');
}
async function imagenPagina(pagina, escala) {
  const vp = pagina.getViewport({ scale: escala });
  const c = document.createElement('canvas'); c.width = Math.round(vp.width); c.height = Math.round(vp.height);
  const ctx = c.getContext('2d'); ctx.fillStyle = '#fff'; ctx.fillRect(0, 0, c.width, c.height);
  await pagina.render({ canvasContext: ctx, viewport: vp }).promise;
  return new Promise(ok => c.toBlob(ok, 'image/jpeg', 0.8));
}

async function leerPdfs(files, avisar) {
  const pdfjs = await cargarPdfJs(), recibos = [];
  for (const file of files) {
    const doc = await pdfjs.getDocument({ data: new Uint8Array(await file.arrayBuffer()) }).promise;
    for (let n = 1; n <= doc.numPages; n++) {
      avisar('Leyendo ' + file.name + ' · página ' + n + ' de ' + doc.numPages + '…');
      const pg = await doc.getPage(n);
      let texto = await textoPagina(pg), fuente = 'texto';
      const imagen = await imagenPagina(pg, 1.6);
      if (texto.replace(/\s/g, '').length < 40) { // página escaneada: necesita lectura de imagen
        if (puedeLeerEnLinea()) { try { texto = await leerFoto(imagen); fuente = 'foto'; } catch (e) { texto = ''; fuente = 'error'; } }
        else { texto = ''; fuente = 'sin internet'; }
      }
      const r = leerRecibo(texto);
      // Una página sin valor ni NIT en el mismo archivo se toma como continuación de la anterior.
      const prev = recibos[recibos.length - 1];
      if (!r.valor && !r.nit && prev && prev.archivo === file.name && fuente !== 'sin internet') {
        prev.paginas.push(n); prev.imagenes.push(imagen); prev.texto += '\n' + texto; continue;
      }
      recibos.push({ id: nuevoId(), archivo: file.name, paginas: [n], imagenes: [imagen], texto, fuente,
        valor: r.valor || 0, fecha: r.fecha || '', nit: r.nit || '', factura: r.factura || '', comercio: r.comercio || '' });
    }
  }
  return recibos;
}

const soloDigitos = s => String(s || '').replace(/\D/g, '');
const nitBase = s => { const d = soloDigitos(s); return d.length >= 9 ? d.slice(0, 9) : d; }; // sin dígito de verificación
const diasEntre = (a, b) => (a && b) ? Math.abs((new Date(a) - new Date(b)) / 864e5) : 99;
function puntaje(r, m) {
  let p = 0;
  if (r.factura && m.numFactura && r.factura.replace(/\W/g, '') === m.numFactura.replace(/\W/g, '')) p += 6;
  if (r.nit && m.nit && nitBase(r.nit) === nitBase(m.nit)) p += 3;
  if (r.valor && r.valor === m.valor) p += 4; else if (r.valor && Math.abs(r.valor - m.valor) <= m.valor * 0.01) p += 2;
  const d = diasEntre(r.fecha, m.fecha); if (d === 0) p += 2; else if (d <= 3) p += 1;
  return p;
}
function conciliar(recibos, gastos) {
  const cand = [];
  recibos.forEach(r => gastos.forEach(m => { const p = puntaje(r, m); if (p >= 4) cand.push({ r, m, p }); }));
  cand.sort((a, b) => b.p - a.p);
  const usadosR = new Set(), usadosM = new Set(), pares = [];
  for (const c of cand) {
    if (usadosR.has(c.r.id) || usadosM.has(c.m.id)) continue;
    usadosR.add(c.r.id); usadosM.add(c.m.id);
    const difs = [];
    if (c.r.valor !== c.m.valor) difs.push('valor: recibo ' + money(c.r.valor) + ' / registrado ' + money(c.m.valor));
    if (c.r.fecha && c.r.fecha !== c.m.fecha) difs.push('fecha: recibo ' + c.r.fecha + ' / registrado ' + c.m.fecha);
    pares.push({ r: c.r, m: c.m, difs });
  }
  return { pares, sobrantes: recibos.filter(r => !usadosR.has(r.id)), faltantes: gastos.filter(m => !usadosM.has(m.id)) };
}

function pintarConciliacion() {
  const c = CONCILIACION; if (!c) { $('conciliacion').classList.add('oculto'); return; }
  // Recalcula contra los gastos actuales (pueden haber cambiado al crear o editar).
  Object.assign(c, conciliar(c.recibos, porCobrar(c.sub)));
  const totRec = c.recibos.reduce((t, r) => t + r.valor, 0), totReg = porCobrar(c.sub).reduce((t, m) => t + m.valor, 0);
  $('cTotRec').textContent = money(totRec); $('cTotReg').textContent = money(totReg);
  $('cDif').textContent = money(totRec - totReg); $('cDif').className = totRec === totReg ? 'verde' : 'naranja';
  $('cCoinc').textContent = c.pares.filter(p => !p.difs.length).length + ' de ' + Math.max(c.recibos.length, porCobrar(c.sub).length);
  const ref = r => esc(r.archivo) + ' p.' + r.paginas.join(',');
  let h = '<b>' + (c.sub || 'Todos') + '</b>';
  c.pares.forEach(p => {
    h += '<div class="mov"><div class="izq"><div>' + (p.difs.length ? '⚠️ ' : '✅ ') + esc(p.m.concepto || p.r.comercio) + '</div><div class="mut">' + p.m.fecha + ' · ' + ref(p.r) +
      (p.difs.length ? '<br><span class="naranja">' + p.difs.map(esc).join('<br>') + '</span>' : '') + '</div></div><div class="movDer"><b>' + money(p.m.valor) + '</b>' + botonEditar(p.m.id) + '</div></div>';
  });
  c.sobrantes.forEach(r => {
    h += '<div class="mov"><div class="izq"><div>➕ Recibo sin gasto registrado: ' + esc(r.comercio || 'sin nombre') + '</div><div class="mut">' + (r.fecha || 'sin fecha') + ' · ' + ref(r) +
      (r.fuente === 'sin internet' ? ' · página escaneada: se lee con internet' : r.fuente === 'error' ? ' · no se pudo leer' : '') +
      '</div><button class="mini" data-crear="' + r.id + '">Crear gasto</button></div><b>' + money(r.valor) + '</b></div>';
  });
  c.faltantes.forEach(m => {
    h += '<div class="mov"><div class="izq"><div>❌ Gasto sin recibo en el PDF: ' + esc(m.concepto || 'Gasto') + '</div><div class="mut">' + m.fecha + ' · ' + m.cuenta + '</div></div><div class="movDer"><b>' + money(m.valor) + '</b>' + botonEditar(m.id) + '</div></div>';
  });
  $('cLista').innerHTML = h;
  $('btnAdjuntarSoportes').classList.toggle('oculto', !c.pares.length);
  $('conciliacion').classList.remove('oculto');
}

async function unirImagenes(blobs) {
  if (blobs.length === 1) return blobs[0];
  const imgs = await Promise.all(blobs.map(b => createImageBitmap(b)));
  const w = Math.max(...imgs.map(i => i.width)), hgt = imgs.reduce((t, i) => t + i.height, 0);
  const c = document.createElement('canvas'); c.width = w; c.height = hgt; const ctx = c.getContext('2d');
  ctx.fillStyle = '#fff'; ctx.fillRect(0, 0, w, hgt); let y = 0; imgs.forEach(i => { ctx.drawImage(i, 0, y); y += i.height; });
  return new Promise(ok => c.toBlob(ok, 'image/jpeg', 0.75));
}

$('btnCargarPdf').onclick = () => {
  if (!chips('filtroSub')) return toast('Elige arriba Caja menor u Operacional');
  $('filePdf').click();
};
$('filePdf').onchange = async e => {
  const files = [...e.target.files]; e.target.value = ''; if (!files.length) return;
  const est = $('pdfEstado'); est.classList.remove('oculto');
  try {
    const recibos = await leerPdfs(files, t => { est.textContent = '⏳ ' + t; });
    CONCILIACION = { sub: chips('filtroSub'), recibos };
    pintarConciliacion();
    const esc_ = recibos.filter(r => r.fuente === 'sin internet').length;
    est.textContent = '✓ ' + recibos.length + ' recibo(s) leído(s) de ' + files.length + ' archivo(s).' + (esc_ ? ' ' + esc_ + ' página(s) escaneadas quedan sin leer hasta tener internet.' : '');
  } catch (err) { est.textContent = 'No se pudo leer el PDF: ' + err.message; }
};
$('cLista').onclick = async e => {
  const b = e.target.closest('[data-crear]'); if (!b) return;
  const r = CONCILIACION.recibos.find(x => x.id === b.dataset.crear); if (!r) return;
  await abrirHoja({ tipo: 'Gasto', grupo: 'Ismocol', subgrupo: CONCILIACION.sub, estado: 'Por cobrar', valor: r.valor, beneficiario: r.comercio, trib: r.iva ? { ivaValor: r.iva } : null,
    fecha: r.fecha || hoy(), nit: r.nit, numFactura: r.factura, textoRecibo: r.texto, _foto: await unirImagenes(r.imagenes), _lectura: {} });
};
$('btnAdjuntarSoportes').onclick = async () => {
  const c = CONCILIACION; let n = 0; const ahora = new Date().toISOString();
  for (const p of c.pares) {
    const m = await dbGet('movs', p.m.id); if (!m) continue;
    await dbPut('fotos', { id: m.id, blob: await unirImagenes(p.r.imagenes) });
    Object.assign(m, { tieneFoto: true, fotoSubida: false, nit: m.nit || p.r.nit, numFactura: m.numFactura || p.r.factura,
      soportePdf: p.r.archivo + ' p.' + p.r.paginas.join(','), modificado: ahora, sincronizado: false });
    await dbPut('movs', m); n++;
  }
  await cargar(); pintar(); toast(n + ' recibo(s) adjuntado(s) como soporte'); sincronizar();
};
// Mantener la conciliación al día cuando cambian los datos.
const _pintarOriginal = pintar;
pintar = function () { _pintarOriginal(); if (CONCILIACION) pintarConciliacion(); };
$('filtroSub').addEventListener('click', () => { if (CONCILIACION && CONCILIACION.sub !== chips('filtroSub')) { CONCILIACION = null; $('conciliacion').classList.add('oculto'); $('pdfEstado').classList.add('oculto'); } });
