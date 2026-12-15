// Cuentas Chicho — fase 1. Todo se guarda en el teléfono (IndexedDB) y, si está configurada,
// se copia a una hoja de Google privada. No hay datos personales en este código.
'use strict';
const VERSION = '2.1.3';
const CUENTAS = ['Efectivo', 'Bancolombia', 'Nequi'];
const GRUPOS = ['Personal', 'Casa', 'Ismocol'];
const SUBS = ['Caja menor', 'Operacional'];
const ultimoSub = () => { try { return localStorage.getItem('ultimoSub') || 'Caja menor'; } catch (e) { return 'Caja menor'; } };

const $ = id => document.getElementById(id);
let esperandoVinculo = null;
const URL_SERVICIO = 'https://script.google.com/macros/s/AKfycbylcGs9Ea8irM4py16ywFYznuhJda4sqCFIcyShWAixfPDVJ1iySleEZqFn0kDYRAdnMA/exec';
const money = n => (n < 0 ? '−$' : '$') + Math.abs(Math.round(n || 0)).toLocaleString('es-CO');
const num = s => Number(String(s || '').replace(/\D/g, '')) || 0;
const esc = s => String(s == null ? '' : s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const pad = n => String(n).padStart(2, '0');
const hoy = () => { const d = new Date(); return d.getFullYear() + '-' + pad(d.getMonth() + 1) + '-' + pad(d.getDate()); };
const nuevoId = () => Date.now().toString(36) + '-' + Math.random().toString(36).slice(2, 8);
const MESES = ['enero', 'febrero', 'marzo', 'abril', 'mayo', 'junio', 'julio', 'agosto', 'septiembre', 'octubre', 'noviembre', 'diciembre'];
function toast(t) { const e = $('toast'); e.textContent = t; e.style.opacity = 1; clearTimeout(e._t); e._t = setTimeout(() => e.style.opacity = 0, 2800); }

// ---------------- Base de datos ----------------
let db;
function abrirDB() {
  return new Promise((ok, mal) => {
    const r = indexedDB.open('cuentas-chicho', 2);
    r.onupgradeneeded = () => {
      const d = r.result;
      if (!d.objectStoreNames.contains('movs')) d.createObjectStore('movs', { keyPath: 'id' });
      if (!d.objectStoreNames.contains('fotos')) d.createObjectStore('fotos', { keyPath: 'id' });
      if (!d.objectStoreNames.contains('config')) d.createObjectStore('config', { keyPath: 'k' });
    };
    r.onsuccess = () => { db = r.result; ok(); };
    r.onerror = () => mal(r.error);
  });
}
function tx(store, modo, fn) {
  return new Promise((ok, mal) => {
    const t = db.transaction(store, modo); const s = t.objectStore(store); let res;
    const q = fn(s); if (q) q.onsuccess = () => { res = q.result; };
    t.oncomplete = () => ok(res); t.onerror = () => mal(t.error);
  });
}
const dbTodos = store => tx(store, 'readonly', s => s.getAll());
const dbGet = (store, id) => tx(store, 'readonly', s => s.get(id));
const dbPut = (store, v) => tx(store, 'readwrite', s => s.put(v));
const dbDel = (store, id) => tx(store, 'readwrite', s => s.delete(id));
async function cfg(k, def) { const r = await dbGet('config', k); return r ? r.v : def; }
const setCfg = (k, v) => dbPut('config', { k, v });

// ---------------- Estado ----------------
let MOVS = [], CONF = {};
let mesVista = hoy().slice(0, 7);
async function cargar() {
  MOVS = await dbTodos('movs');
  // Migración del prototipo: movimientos sin campos nuevos.
  for (const m of MOVS) {
    if (m.modificado && m.sincronizado !== undefined) continue;
    if (!m.modificado) m.modificado = m.creado || new Date().toISOString();
    if (m.sincronizado === undefined) m.sincronizado = false;
    await dbPut('movs', m);
  }
  CONF.saldos = await cfg('saldos', { Efectivo: 0, Bancolombia: 0, Nequi: 0 });
  CONF.plantillas = await cfg('plantillas', []);
  CONF.recurrentes = await cfg('recurrentes', []);
  CONF.sync = await cfg('sync', { url: '', token: '' });
  CONF.sync.url = URL_SERVICIO; // hay un solo servicio; la dirección no es secreta, la clave sí
  CONF.claveMala = localStorage.getItem('claveMala') === '1';
  CONF.borrados = await cfg('borrados', []);
  CONF.ultimoSync = await cfg('ultimoSync', '');
  CONF.ultimoRespaldo = await cfg('ultimoRespaldo', '');
}

// ---------------- Cálculos ----------------
function saldos() {
  const s = { ...CONF.saldos };
  CUENTAS.forEach(c => s[c] = Number(s[c]) || 0);
  MOVS.forEach(m => {
    if (m.tipo === 'Ingreso') s[m.cuenta] += m.valor;
    else if (m.tipo === 'Gasto') s[m.cuenta] -= netoMov(m);
    else if (m.tipo === 'Traslado') { s[m.cuenta] -= m.valor; s[m.cuentaDestino] += m.valor; }
  });
  return s;
}
const delMes = mes => MOVS.filter(m => m.fecha && m.fecha.startsWith(mes));
const esGastoIsmocol = m => m.tipo === 'Gasto' && m.grupo === 'Ismocol';
// Lo que realmente salió de la cuenta: en gastos de Ismocol con retenciones se paga el neto (la retención se descuenta al proveedor).
const netoMov = m => (esGastoIsmocol(m) && m.trib && window.Trib) ? Trib.calcularMov(m).neto : m.valor;
// (se reconoce también por su estado, así sobrevive a la sincronización sin columna nueva)
const esAnticipo = m => m.tipo === 'Ingreso' && m.grupo === 'Ismocol' && (m.anticipo || m.estado === 'Por legalizar' || m.estado === 'Legalizado' || m.estado === 'Fondo');
// Fondo de un subgrupo de Ismocol: todo lo que Ismocol te dio (anticipos + reembolsos) menos lo gastado.
function fondo(sub) {
  const de = m => m.grupo === 'Ismocol' && (!sub || m.subgrupo === sub);
  const ant = MOVS.filter(m => de(m) && esAnticipo(m)), reem = MOVS.filter(m => de(m) && m.tipo === 'Ingreso' && !esAnticipo(m));
  const gas = MOVS.filter(m => de(m) && m.tipo === 'Gasto');
  const suma = l => l.reduce((t, m) => t + netoMov(m), 0);
  const antPend = ant.filter(m => m.estado === 'Por legalizar');
  return { anticipos: suma(ant), reembolsos: suma(reem), gastado: suma(gas), saldo: suma(ant) + suma(reem) - suma(gas),
    porLegalizar: suma(gas.filter(m => m.estado === 'Por cobrar')), anticiposPend: suma(antPend), antPend, lista: ant.concat(reem) };
}
const porCobrar = sub => MOVS.filter(m => esGastoIsmocol(m) && m.estado === 'Por cobrar' && (!sub || m.subgrupo === sub));
const sinClasificar = () => MOVS.filter(m => esGastoIsmocol(m) && !SUBS.includes(m.subgrupo));
const ordenar = l => l.sort((a, b) => b.fecha.localeCompare(a.fecha) || (b.creado || '').localeCompare(a.creado || ''));

// ---------------- Navegación ----------------
let vista = 'inicio';
$('tabs').onclick = e => {
  const b = e.target.closest('button'); if (!b) return;
  vista = b.dataset.v;
  [...$('tabs').children].forEach(x => x.classList.toggle('on', x === b));
  document.querySelectorAll('.vista').forEach(v => v.classList.toggle('oculto', v.id !== 'v-' + vista));
  scrollTo(0, 0); pintar();
};
function moverMes(d) { const [a, m] = mesVista.split('-').map(Number); const f = new Date(a, m - 1 + d, 1); mesVista = f.getFullYear() + '-' + pad(f.getMonth() + 1); pintar(); }
$('mesAnt').onclick = () => moverMes(-1);
$('mesSig').onclick = () => moverMes(1);

// ---------------- Chips ----------------
function chips(id, valor) {
  const c = $(id);
  if (valor !== undefined) [...c.children].forEach(x => x.classList.toggle('on', x.dataset.v === valor));
  const on = c.querySelector('.on'); return on ? on.dataset.v : '';
}
['cTipo', 'cGrupo', 'cSub', 'cIngIsm', 'cEstado', 'cCuenta', 'cDestino', 'rGrupo', 'rSub', 'rCuenta', 'cCuentaPago', 'filtroGrupo', 'filtroSub'].forEach(id => $(id).addEventListener('click', e => {
  const ch = e.target.closest('.chip'); if (!ch) return; chips(id, ch.dataset.v);
  if (id === 'filtroGrupo') pintarMovs();
  else if (id === 'filtroSub') { seleccion.clear(); pintarIsmocol(); }
  else if (id === 'rGrupo') $('bloqueRSub').classList.toggle('oculto', chips('rGrupo') !== 'Ismocol');
  else ajustarHoja();
}));
document.addEventListener('input', e => {
  if (!e.target.classList.contains('dinero')) return;
  const n = num(e.target.value); e.target.value = n ? n.toLocaleString('es-CO') : '';
  if (e.target.id === 'fValor') revisarAlza();
});

// ---------------- Hoja de movimiento ----------------
let hojaTurno = 0, editando = null, fotoNueva = null, fotoQuitada = false, recPendiente = null, datosLectura = null;
function ajustarHoja() {
  const tipo = chips('cTipo');
  $('bloqueGrupo').classList.toggle('oculto', tipo === 'Traslado');
  $('bloqueDestino').classList.toggle('oculto', tipo !== 'Traslado');
  $('bloqueNit').classList.toggle('oculto', tipo === 'Traslado');
  $('bloqueBenef').classList.toggle('oculto', tipo === 'Traslado');
  $('lblCuenta').textContent = tipo === 'Traslado' ? 'Desde la cuenta' : tipo === 'Ingreso' ? 'Entró a la cuenta' : 'Pagado con';
  $('bloqueIsmocol').classList.toggle('oculto', !(tipo === 'Gasto' && chips('cGrupo') === 'Ismocol'));
  $('bloqueSub').classList.toggle('oculto', !(tipo !== 'Traslado' && chips('cGrupo') === 'Ismocol'));
  $('bloqueIngIsm').classList.toggle('oculto', tipo !== 'Ingreso');
  $('lblLegalizado').classList.toggle('oculto', chips('cIngIsm') !== 'Anticipo' || chips('cSub') === 'Caja menor');
  if (window.Trib) Trib.recalcular();
  $('lblPlantilla').classList.toggle('oculto', !!editando || tipo === 'Traslado');
}
async function abrirHoja(d = {}) {
  if (!d.id && FLUJO && Date.now() - FLUJO.t < 6e5) d = Object.assign({}, d, datosFlujo());
  editando = d.id ? d : null; fotoNueva = null; fotoQuitada = false; recPendiente = d.recurrenteId || null; datosLectura = d._lectura || null;
  $('hojaTitulo').textContent = editando ? 'Editar movimiento' : d.tipo === 'Traslado' ? 'Traslado entre cuentas' : 'Nuevo movimiento';
  chips('cTipo', d.tipo || 'Gasto');
  $('fValor').value = d.valor ? Number(d.valor).toLocaleString('es-CO') : '';
  $('fConcepto').value = d.concepto || '';
  $('fFecha').value = d.fecha || hoy();
  chips('cGrupo', d.grupo !== undefined && d.id ? d.grupo : d.grupo || 'Personal');
  chips('cEstado', d.estado && d.tipo !== 'Ingreso' ? d.estado : 'Por cobrar');
  chips('cIngIsm', d.tipo === 'Ingreso' && d.id && !esAnticipo(d) ? 'Reembolso' : 'Anticipo');
  $('chkLegalizado').checked = d.estado === 'Legalizado';
  chips('cSub', SUBS.includes(d.subgrupo) ? d.subgrupo : editando ? '' : ultimoSub());
  chips('cCuenta', d.cuenta || 'Efectivo');
  chips('cDestino', d.cuentaDestino || (d.cuenta === 'Bancolombia' ? 'Efectivo' : 'Bancolombia'));
  $('fTexto').value = d.textoRecibo || '';
  $('fNit').value = d.nit || ''; $('fFactura').value = d.numFactura || ''; $('fCentro').value = d.centroCosto || '';
  $('fBenef').value = d.beneficiario || ''; $('fPlaca').value = d.placa || '';
  const conocidos = window.Legalizacion ? Legalizacion.CENTROS : [];
  $('listaCentros').innerHTML = conocidos.map(x => '<option value="' + x.c + '">' + esc(x.r) + '</option>').join('') +
    [...new Set(MOVS.map(m => m.centroCosto).filter(c => c && !conocidos.some(x => x.c === c)))].sort().map(c => '<option value="' + esc(c) + '">').join('');
  if (window.Trib) Trib.abrir(d);
  $('fLeyendo').classList.add('oculto'); hojaTurno++; $('fFecha').dataset.auto = '';
  $('chkPlantilla').checked = false;
  $('fAvisoValor').classList.toggle('oculto', !(d._lectura && d._lectura.valor && d._lectura.valorSeguro === false));
  $('fAvisoDup').classList.add('oculto'); $('fAvisoAlza').classList.add('oculto');
  $('btnEliminar').classList.toggle('oculto', !editando);
  $('btnEliminar').textContent = 'Eliminar'; $('btnEliminar').dataset.confirmar = '';
  $('btnDespues').classList.toggle('oculto', !d._lectura);
  $('btnGuardar').dataset.forzar = '';
  const foto = editando && editando.tieneFoto ? await dbGet('fotos', editando.id) : null;
  if (d._foto) fotoNueva = d._foto;
  mostrarFoto(d._foto || (foto ? foto.blob : null));
  ajustarHoja();
  $('hoja').classList.remove('oculto');
}
function cerrarHoja() { $('hoja').classList.add('oculto'); editando = null; FLUJO = null; }
$('btnCerrar').onclick = cerrarHoja;
$('hoja').onclick = e => { if (e.target.id === 'hoja') cerrarHoja(); };
$('btnAnticipo').onclick = () => abrirHoja({ tipo: 'Ingreso', grupo: 'Ismocol', subgrupo: chips('filtroSub') || 'Operacional', anticipo: true,
  concepto: 'Anticipo ' + (chips('filtroSub') || 'Operacional').toLowerCase(), cuenta: (chips('filtroSub') || 'Operacional') === 'Caja menor' ? 'Efectivo' : 'Bancolombia' });
$('btnTraslado').onclick = () => abrirHoja({ tipo: 'Traslado', cuenta: 'Bancolombia', cuentaDestino: 'Efectivo', concepto: 'Retiro' });

function mostrarFoto(blob) {
  const img = $('fotoPrev');
  if (img._url) URL.revokeObjectURL(img._url);
  if (blob) { img._url = URL.createObjectURL(blob); img.src = img._url; }
  img.classList.toggle('oculto', !blob);
  $('btnQuitarFoto').classList.toggle('oculto', !blob);
  $('btnFoto').textContent = blob ? '📷 Cambiar foto' : '📷 Adjuntar foto';
}
$('btnFoto').onclick = () => $('fileFoto').click();
$('fileFoto').onchange = async e => {
  const f = e.target.files[0]; e.target.value = ''; if (!f) return;
  try { fotoNueva = await comprimir(f); fotoQuitada = false; mostrarFoto(fotoNueva); } catch (err) { toast('No pude leer la foto'); }
};
$('btnQuitarFoto').onclick = () => { fotoNueva = null; fotoQuitada = true; mostrarFoto(null); };
function comprimir(file, max = 1400) {
  return new Promise((ok, mal) => {
    const img = new Image(); const url = URL.createObjectURL(file);
    img.onload = () => {
      const k = Math.min(1, max / Math.max(img.width, img.height));
      const c = document.createElement('canvas'); c.width = Math.round(img.width * k); c.height = Math.round(img.height * k);
      c.getContext('2d').drawImage(img, 0, 0, c.width, c.height); URL.revokeObjectURL(url);
      c.toBlob(b => b ? ok(b) : mal(new Error('sin imagen')), 'image/jpeg', 0.72);
    };
    img.onerror = mal; img.src = url;
  });
}

// Aviso de alza en pagos fijos
function revisarAlza() {
  const r = recPendiente && CONF.recurrentes.find(x => x.id === recPendiente);
  const v = num($('fValor').value), el = $('fAvisoAlza');
  if (!r || !r.ultimoValor || !v || v <= r.ultimoValor * 1.03) { el.classList.add('oculto'); return; }
  el.textContent = '⚠️ Subió ' + Math.round((v / r.ultimoValor - 1) * 100) + '% frente al último pago (' + money(r.ultimoValor) + ').';
  el.classList.remove('oculto');
}

function leerHoja() {
  const tipo = chips('cTipo');
  return {
    tipo, valor: num($('fValor').value), concepto: $('fConcepto').value.trim(), fecha: $('fFecha').value || hoy(),
    grupo: tipo === 'Traslado' ? '' : chips('cGrupo'), cuenta: chips('cCuenta'),
    cuentaDestino: tipo === 'Traslado' ? chips('cDestino') : '',
    estado: tipo === 'Gasto' && chips('cGrupo') === 'Ismocol' ? chips('cEstado')
      : tipo === 'Ingreso' && chips('cGrupo') === 'Ismocol' && chips('cIngIsm') === 'Anticipo' ? (chips('cSub') === 'Caja menor' ? 'Fondo' : $('chkLegalizado').checked ? 'Legalizado' : 'Por legalizar') : '',
    subgrupo: tipo !== 'Traslado' && chips('cGrupo') === 'Ismocol' ? chips('cSub') : '',
    anticipo: tipo === 'Ingreso' && chips('cGrupo') === 'Ismocol' && chips('cIngIsm') === 'Anticipo',
    textoRecibo: $('fTexto').value,
    nit: tipo === 'Traslado' ? '' : $('fNit').value.trim(), numFactura: tipo === 'Traslado' ? '' : $('fFactura').value.trim().toUpperCase(),
    centroCosto: tipo === 'Gasto' && chips('cGrupo') === 'Ismocol' ? $('fCentro').value.trim().toUpperCase() : '',
    beneficiario: tipo === 'Traslado' ? '' : $('fBenef').value.trim(),
    placa: tipo === 'Gasto' && chips('cGrupo') === 'Ismocol' ? $('fPlaca').value.trim().toUpperCase() : '',
    trib: tipo === 'Gasto' && chips('cGrupo') === 'Ismocol' && window.Trib ? Trib.leer() : null
  };
}
async function guardarHoja(revisar) {
  const d = leerHoja();
  const tieneFoto = fotoNueva || (editando && editando.tieneFoto && !fotoQuitada);
  const porLeer = !d.valor && tieneFoto && !d.textoRecibo.trim();
  if (!d.valor && !porLeer) return toast('Escribe el valor');
  if (porLeer) revisar = true;
  if (d.tipo === 'Traslado' && d.cuenta === d.cuentaDestino) return toast('El traslado debe ser entre cuentas distintas');
  if (d.tipo !== 'Traslado' && !d.grupo) return toast('Elige el grupo: Personal, Casa o Ismocol');
  if (d.grupo === 'Ismocol' && d.tipo !== 'Traslado' && !d.subgrupo) return toast('Elige Caja menor u Operacional');
  if (d.tipo === 'Gasto' && d.grupo === 'Ismocol' && !d.centroCosto && !revisar) { $('fCentro').focus(); return toast('Escribe o elige el centro de costo'); }
  if (window.Trib && d.trib) Trib.recordarProveedor(d.nit, d.trib);
  if (d.subgrupo && d.tipo === 'Gasto') try { localStorage.setItem('ultimoSub', d.subgrupo); } catch (e) {}
  // Duplicados: mismo valor y fecha (otro movimiento)
  if (!$('btnGuardar').dataset.forzar && d.valor) {
    const dup = MOVS.find(m => m.valor === d.valor && m.fecha === d.fecha && m.tipo === d.tipo && (!editando || m.id !== editando.id));
    if (dup) {
      $('fAvisoDup').textContent = '⚠️ Ya existe un movimiento de ' + money(d.valor) + ' el ' + d.fecha + ' (' + (dup.concepto || dup.grupo) + '). Toca Guardar otra vez si no es repetido.';
      $('fAvisoDup').classList.remove('oculto'); $('btnGuardar').dataset.forzar = '1'; return;
    }
  }
  const ahora = new Date().toISOString();
  const m = Object.assign(editando ? { ...editando } : { id: nuevoId(), creado: ahora }, d, {
    modificado: ahora, sincronizado: false, revisar: !!revisar, porLeer,
    recurrenteId: recPendiente || (editando && editando.recurrenteId) || ''
  });
  if (fotoNueva) { await dbPut('fotos', { id: m.id, blob: fotoNueva }); m.tieneFoto = true; m.fotoSubida = false; }
  else if (fotoQuitada) { await dbDel('fotos', m.id); m.tieneFoto = false; m.fotoSubida = false; }
  await dbPut('movs', m);
  if (recPendiente) {
    const r = CONF.recurrentes.find(x => x.id === recPendiente);
    if (r) { r.ultimoValor = d.valor; await setCfg('recurrentes', CONF.recurrentes); }
  }
  if ($('chkPlantilla').checked && d.tipo !== 'Traslado') {
    CONF.plantillas.push({ id: nuevoId(), nombre: d.concepto || d.grupo, tipo: d.tipo, valor: d.valor, grupo: d.grupo, subgrupo: d.subgrupo, cuenta: d.cuenta, estado: d.estado });
    await setCfg('plantillas', CONF.plantillas);
  }
  cerrarHoja(); await cargar(); pintar();
  toast(porLeer ? 'Guardado. La foto se leerá sola cuando haya internet.' : revisar ? 'Guardado en "Por revisar"' : 'Guardado');
  sincronizar();
}
$('btnGuardar').onclick = () => guardarHoja(false);
$('btnDespues').onclick = () => guardarHoja(true);
$('btnEliminar').onclick = async () => {
  const b = $('btnEliminar');
  if (!b.dataset.confirmar) { b.dataset.confirmar = '1'; b.textContent = 'Toca otra vez para eliminar'; return; }
  const id = editando.id;
  await dbDel('movs', id); await dbDel('fotos', id);
  CONF.borrados.push(id); await setCfg('borrados', CONF.borrados);
  cerrarHoja(); await cargar(); pintar(); toast('Eliminado'); sincronizar();
};

// ---------------- Pegar del Atajo ----------------
function desdeTexto(texto) {
  const r = leerRecibo(texto);
  abrirHoja({ valor: r.valor, beneficiario: r.comercio, concepto: r.transferencia ? 'Transferencia' : '', fecha: r.fecha || hoy(), cuenta: r.cuenta || 'Efectivo', nit: r.nit, numFactura: r.factura,
    tipo: r.ingreso ? 'Ingreso' : 'Gasto', textoRecibo: texto, _lectura: r });
  toast(r.valor ? 'Leí ' + money(r.valor) + ' — revisa y guarda' : 'No encontré el valor: escríbelo');
}
$('btnPegar').onclick = async () => {
  try {
    const t = await navigator.clipboard.readText();
    if (!t || !t.trim()) return toast('El portapapeles está vacío. Corre el Atajo primero.');
    desdeTexto(t);
  } catch (e) {
    abrirHoja({ _lectura: {} }); $('fTexto').closest('details').open = true;
    toast('No pude leer el portapapeles: pega el texto abajo');
  }
};
$('btnReleer').onclick = () => {
  const r = leerRecibo($('fTexto').value);
  if (r.valor) $('fValor').value = r.valor.toLocaleString('es-CO');
  if (r.comercio && !$('fBenef').value) $('fBenef').value = r.comercio;
  if (r.transferencia && !$('fConcepto').value.trim()) $('fConcepto').value = 'Transferencia';
  if (r.iva && !num($('fIvaV').value)) $('fIvaV').value = r.iva.toLocaleString('es-CO');
  if (r.fecha) $('fFecha').value = r.fecha;
  if (r.cuenta) chips('cCuenta', r.cuenta);
  if (r.nit) $('fNit').value = r.nit;
  if (r.factura) $('fFactura').value = r.factura;
  toast(r.valor ? 'Leí ' + money(r.valor) : 'No encontré el valor');
};

// ---------------- Foto del recibo (lectura en tu Drive) ----------------
const puedeLeerEnLinea = () => !!(CONF.sync.url && CONF.sync.token && navigator.onLine);
// Lee el texto de una imagen. Ruta A: OCR de tu Google Drive (mejor con fotos de recibos).
// Ruta B: lector dentro del teléfono (Tesseract), sin internet y sin subir nada; se descarga una vez (~10 MB).
async function leerFoto(blob, avance) {
  if (puedeLeerEnLinea()) {
    try { const j = await llamarServicio({ accion: 'ocr', data: await blobA64(blob) }); if ((j.texto || '').trim()) return j.texto; }
    catch (err) { console.warn('OCR del servicio falló, uso el del teléfono', err.message); }
  }
  return leerFotoLocal(blob, avance);
}
let ocrLocal = null;
// Mejora la imagen para el lector del teléfono: escala de grises, fondo oscuro invertido y contraste alto,
// para que los textos grises pequeños (fechas de Wallet / Bancolombia) no se pierdan.
async function prepararParaOcr(blob) {
  const img = await createImageBitmap(blob);
  const esc = img.width < 1400 ? 2 : 1, w = img.width * esc, h = img.height * esc;
  const c = document.createElement('canvas'); c.width = w; c.height = h;
  const x = c.getContext('2d'); x.imageSmoothingQuality = 'high'; x.drawImage(img, 0, 0, w, h);
  const d = x.getImageData(0, 0, w, h), p = d.data; let suma = 0;
  for (let i = 0; i < p.length; i += 4) { const g = 0.299 * p[i] + 0.587 * p[i + 1] + 0.114 * p[i + 2]; p[i] = g; suma += g; }
  const oscuro = suma / (p.length / 4) < 110;
  for (let i = 0; i < p.length; i += 4) {
    let g = p[i]; if (oscuro) g = 255 - g;
    g = g < 200 ? Math.max(0, (g - 60) * 0.6) : 255; // gris de texto -> casi negro; fondos claros -> blanco
    p[i] = p[i + 1] = p[i + 2] = g;
  }
  x.putImageData(d, 0, 0);
  return await new Promise(ok => c.toBlob(ok, 'image/png'));
}
function textoAvance(m) {
  const p = m.progress ? ' ' + Math.round(m.progress * 100) + '%' : '';
  if (/load|download|initializ/i.test(m.status)) return 'Preparando el lector del teléfono (solo la primera vez)…' + p;
  return 'Leyendo…' + p;
}
function cargarScript(src) {
  return new Promise((ok, mal) => { const s = document.createElement('script'); s.src = src; s.onload = ok; s.onerror = () => mal(new Error('No pude cargar ' + src)); document.head.appendChild(s); });
}
const errorLector = () => new Error(navigator.onLine ? 'no se pudo cargar el lector del teléfono' : 'sin internet y el lector del teléfono aún no se ha descargado');
async function leerFotoLocal(blob, avance) {
  if (!ocrLocal) ocrLocal = (async () => {
    if (!window.Tesseract) { try { await cargarScript('ocr/tesseract.min.js'); } catch (e) {} }
    if (!window.Tesseract) throw errorLector();
    const base = new URL('ocr/', location.href).href;
    return Tesseract.createWorker('spa', 1, { workerPath: base + 'worker.min.js', corePath: base, langPath: base.slice(0, -1), gzip: true,
      logger: m => { if (window.__ocrAvance && m.status) window.__ocrAvance(m); } });
  })().catch(err => { ocrLocal = null; throw err; });
  window.__ocrAvance = avance || null;
  const w = await ocrLocal;
  const { data } = await w.recognize(await prepararParaOcr(blob));
  window.__ocrAvance = null;
  return data.text || '';
}
function llenarVacios(r, texto) {
  // Solo completa lo que el usuario no ha escrito.
  if (r.valor && !num($('fValor').value)) $('fValor').value = r.valor.toLocaleString('es-CO');
  if (r.comercio && !$('fBenef').value.trim()) $('fBenef').value = r.comercio;
  if (r.transferencia && !$('fConcepto').value.trim()) $('fConcepto').value = 'Transferencia';
  if (r.iva && !num($('fIvaV').value)) $('fIvaV').value = r.iva.toLocaleString('es-CO');
  if (window.Trib) Trib.alLeerNit();
  if (r.fecha && $('fFecha').dataset.auto === '1') $('fFecha').value = r.fecha;
  if (r.nit && !$('fNit').value.trim()) $('fNit').value = r.nit;
  if (r.factura && !$('fFactura').value.trim()) $('fFactura').value = r.factura;
  if (r.cuenta) chips('cCuenta', r.cuenta);
  $('fTexto').value = texto;
  $('fAvisoValor').classList.toggle('oculto', !(r.valor && r.valorSeguro === false));
}
$('fileCamara').onchange = async e => { const f = e.target.files[0]; e.target.value = ''; if (f) await procesarFoto(f); };
// Galería: una foto abre el formulario; varias se guardan como gastos "Por revisar" y se leen solas.
$('fileGaleria').onchange = async e => {
  const files = [...e.target.files]; e.target.value = ''; if (!files.length) return;
  if (files.length === 1) return procesarFoto(files[0]);
  const ahora = new Date().toISOString(); let n = 0;
  toast('⏳ Guardando ' + files.length + ' fotos…');
  for (const f of files) {
    let blob; try { blob = await comprimir(f, 1800); } catch (err) { continue; }
    const id = nuevoId();
    await dbPut('fotos', { id, blob });
    const fl = FLUJO && Date.now() - FLUJO.t < 6e5 ? datosFlujo() : {};
    await dbPut('movs', { id, tipo: fl.tipo || 'Gasto', valor: 0, concepto: fl.concepto || '', fecha: hoy(), grupo: fl.grupo || '', subgrupo: fl.subgrupo || '', cuenta: fl.cuenta || 'Efectivo', cuentaDestino: '', estado: fl.estado || '', anticipo: !!fl.anticipo,
      revisar: true, porLeer: true, tieneFoto: true, fotoSubida: false, origen: 'galeria', creado: ahora, modificado: ahora, sincronizado: false });
    n++;
  }
  FLUJO = null; await cargar(); pintar();
  toast('⏳ Leyendo ' + n + ' fotos…');
  try { await leerPendientes(); } catch (err) { toast('Fotos guardadas; no se pudieron leer ahora (' + err.message + '). Se reintenta al sincronizar.'); }
};
async function procesarFoto(f) {
  let blob; try { blob = await comprimir(f, 1800); } catch (err) { return toast('No pude abrir la foto'); }
  await abrirHoja({ _foto: blob, _lectura: {} });
  $('fFecha').dataset.auto = '1';
  const aviso = $('fLeyendo'), turno = hojaTurno;
  aviso.classList.remove('oculto');
  aviso.textContent = '⏳ Leyendo el recibo…';
  try {
    const texto = await leerFoto(blob, m => { if (turno === hojaTurno) aviso.textContent = '⏳ ' + textoAvance(m); });
    if (turno !== hojaTurno) return; // el formulario ya cambió
    const r = leerRecibo(texto); llenarVacios(r, texto);
    aviso.textContent = r.valor ? '✓ Leído: revisa los datos y guarda.' : 'Leí la foto pero no encontré el valor: escríbelo.';
  } catch (err) {
    if (turno !== hojaTurno) return;
    aviso.textContent = navigator.onLine ? 'No se pudo leer ahora (' + err.message + '). Guarda y se intentará de nuevo.'
      : '📶 Sin internet: guarda así y la foto se leerá sola al volver la señal.';
  }
}
$('fFecha').addEventListener('input', () => { $('fFecha').dataset.auto = ''; });

// Lee las fotos que quedaron pendientes por falta de internet.
async function leerPendientes() {
  const pend = (await dbTodos('movs')).filter(m => m.porLeer && m.tieneFoto);
  for (const m of pend) {
    const f = await dbGet('fotos', m.id); if (!f) continue;
    const texto = await leerFoto(f.blob), r = leerRecibo(texto);
    const act = await dbGet('movs', m.id); if (!act) continue;
    Object.assign(act, {
      valor: act.valor || r.valor || 0, fecha: r.fecha || act.fecha, beneficiario: act.beneficiario || r.comercio,
      trib: act.trib || (r.iva ? { ivaValor: r.iva } : null),
      nit: act.nit || r.nit, numFactura: act.numFactura || r.factura, textoRecibo: texto,
      porLeer: false, revisar: true, modificado: new Date().toISOString(), sincronizado: false
    });
    await dbPut('movs', act);
  }
  if (pend.length) { await cargar(); pintar(); toast(pend.length + ' foto(s) leída(s): revísalas en "Por revisar"'); }
}

// ---------------- Pagos fijos ----------------
let recEditando = null;
function abrirRec(r) {
  recEditando = r || null;
  $('recTitulo').textContent = r ? 'Editar pago fijo' : 'Nuevo pago fijo';
  $('rNombre').value = r ? r.nombre : '';
  $('rValor').value = r && r.valor ? r.valor.toLocaleString('es-CO') : '';
  $('rDia').value = r ? r.dia : '';
  chips('rGrupo', r ? r.grupo : 'Casa'); chips('rCuenta', r ? r.cuenta : 'Bancolombia');
  chips('rSub', r && r.subgrupo ? r.subgrupo : 'Caja menor');
  $('bloqueRSub').classList.toggle('oculto', chips('rGrupo') !== 'Ismocol');
  $('btnEliminarRec').classList.toggle('oculto', !r); $('btnEliminarRec').dataset.confirmar = ''; $('btnEliminarRec').textContent = 'Eliminar pago fijo';
  $('hojaRec').classList.remove('oculto');
}
$('btnNuevoRec').onclick = () => abrirRec();
$('btnCerrarRec').onclick = () => $('hojaRec').classList.add('oculto');
$('hojaRec').onclick = e => { if (e.target.id === 'hojaRec') $('hojaRec').classList.add('oculto'); };
$('btnGuardarRec').onclick = async () => {
  const nombre = $('rNombre').value.trim(), dia = Math.min(31, Math.max(1, num($('rDia').value)));
  if (!nombre || !num($('rDia').value)) return toast('Escribe nombre y día');
  const datos = { nombre, valor: num($('rValor').value), dia, grupo: chips('rGrupo'), cuenta: chips('rCuenta'), subgrupo: chips('rGrupo') === 'Ismocol' ? chips('rSub') : '' };
  if (recEditando) Object.assign(recEditando, datos); else CONF.recurrentes.push({ id: nuevoId(), ultimoValor: 0, ...datos });
  await setCfg('recurrentes', CONF.recurrentes);
  $('hojaRec').classList.add('oculto'); pintar(); toast('Pago fijo guardado');
};
$('btnEliminarRec').onclick = async () => {
  const b = $('btnEliminarRec');
  if (!b.dataset.confirmar) { b.dataset.confirmar = '1'; b.textContent = 'Toca otra vez para eliminar'; return; }
  CONF.recurrentes = CONF.recurrentes.filter(x => x !== recEditando);
  await setCfg('recurrentes', CONF.recurrentes); $('hojaRec').classList.add('oculto'); pintar();
};
function estadoRec(r, mes) {
  const pago = MOVS.find(m => m.recurrenteId === r.id && m.fecha.startsWith(mes));
  if (pago) return { pagado: true, pago };
  const [a, mm] = mes.split('-').map(Number);
  const ultimoDia = new Date(a, mm, 0).getDate();
  const vence = new Date(a, mm - 1, Math.min(r.dia, ultimoDia));
  const h = new Date(); h.setHours(0, 0, 0, 0);
  const dias = Math.round((vence - h) / 864e5);
  return { pagado: false, dias, vence };
}

// ---------------- Ismocol ----------------
const seleccion = new Set();
$('btnConfirmarPagado').onclick = async () => {
  if (!seleccion.size) return;
  const ahora = new Date().toISOString(); let total = 0;
  const subsSel = [...new Set([...seleccion].map(id => (MOVS.find(x => x.id === id) || {}).subgrupo))];
  for (const id of seleccion) {
    const m = MOVS.find(x => x.id === id); if (!m) continue;
    total += netoMov(m); await dbPut('movs', { ...m, estado: 'Pagado', fechaPago: hoy(), modificado: ahora, sincronizado: false });
  }
  // Operacionales: los anticipos pendientes se dan por legalizados con este reembolso.
  if (subsSel.length === 1 && subsSel[0] === 'Operacional')
    for (const a of fondo('Operacional').antPend) await dbPut('movs', { ...a, estado: 'Legalizado', modificado: ahora, sincronizado: false });
  total = num($('fValorPago').value);
  if ($('chkIngresoPago').checked && total > 0) {
    const subs = [...new Set([...seleccion].map(id => (MOVS.find(x => x.id === id) || {}).subgrupo).filter(Boolean))];
    await dbPut('movs', { id: nuevoId(), tipo: 'Ingreso', valor: total, concepto: 'Recobro Ismocol' + (subs.length === 1 ? ' ' + subs[0].toLowerCase() : '') + ' (' + seleccion.size + ' soportes)', fecha: hoy(),
      grupo: 'Ismocol', subgrupo: subs.length === 1 ? subs[0] : '', cuenta: chips('cCuentaPago'), cuentaDestino: '', estado: '', creado: ahora, modificado: ahora, sincronizado: false });
  }
  const n = seleccion.size; seleccion.clear(); await cargar(); pintar(); toast(n + ' marcados como pagados (' + money(total) + ')'); sincronizar();
};

async function urlFoto(id) { const f = await dbGet('fotos', id); return f ? URL.createObjectURL(f.blob) : ''; }
$('btnReporte').onclick = async () => {
  const sub = chips('filtroSub');
  const lista = ordenar(porCobrar(sub)).reverse();
  if (!lista.length) return toast('No hay gastos por cobrar' + (sub ? ' en ' + sub : ''));
  const total = lista.reduce((s, m) => s + m.valor, 0);
  let html = '<h2 style="color:#111;margin:10px 0 4px">Relación de gastos por legalizar — Ismocol' + (sub ? ' · ' + sub : '') + '</h2>' +
    '<p style="margin:0 0 10px;font-size:12px">Generado el ' + hoy() + ' · ' + lista.length + ' gastos · Total ' + money(total) + '</p>' +
    '<table><tr><th>#</th><th>Fecha</th><th>Concepto</th>' + (sub ? '' : '<th>Tipo</th>') + '<th>Pagado con</th><th class="v">Valor</th></tr>' +
    lista.map((m, i) => '<tr><td>' + (i + 1) + '</td><td>' + m.fecha + '</td><td>' + esc(m.concepto) + '</td>' + (sub ? '' : '<td>' + esc(m.subgrupo || 'Sin clasificar') + '</td>') + '<td>' + m.cuenta + '</td><td class="v">' + money(m.valor) + '</td></tr>').join('') +
    '<tr><th colspan="' + (sub ? 4 : 5) + '">Total</th><th class="v">' + money(total) + '</th></tr></table><div class="soportes">';
  for (let i = 0; i < lista.length; i++) {
    const m = lista[i]; if (!m.tieneFoto) continue;
    const u = await urlFoto(m.id);
    if (u) html += '<figure><img src="' + u + '"><figcaption>#' + (i + 1) + ' · ' + m.fecha + ' · ' + esc(m.concepto) + ' · ' + money(m.valor) + '</figcaption></figure>';
  }
  html += '</div>';
  const sinFoto = lista.filter(m => !m.tieneFoto).length;
  if (sinFoto) html += '<p style="font-size:12px;color:#a60">' + sinFoto + ' gasto(s) sin foto de soporte adjunta en la app.</p>';
  $('reporteCuerpo').innerHTML = html; $('reporte').classList.remove('oculto');
};
$('btnImprimir').onclick = () => window.print();
$('btnCerrarReporte').onclick = () => { $('reporte').classList.add('oculto'); $('reporteCuerpo').innerHTML = ''; };

// ---------------- Excel ----------------
async function compartirArchivo(blob, nombre, tipo) {
  const file = new File([blob], nombre, { type: tipo });
  if (navigator.canShare && navigator.canShare({ files: [file] })) {
    try { await navigator.share({ files: [file], title: nombre }); return true; } catch (e) { if (e.name === 'AbortError') return false; }
  }
  const a = document.createElement('a'); a.href = URL.createObjectURL(blob); a.download = nombre; document.body.appendChild(a); a.click();
  setTimeout(() => { URL.revokeObjectURL(a.href); a.remove(); }, 4000); return true;
}
function filasExcel(lista) {
  return lista.map(m => { const t = window.Trib && m.grupo === 'Ismocol' && m.tipo === 'Gasto' ? Trib.calcularMov(m) : null;
    return { Fecha: m.fecha, Tipo: m.tipo, Grupo: m.grupo, 'Subgrupo Ismocol': m.subgrupo || '', Concepto: m.concepto, Proveedor: m.beneficiario || '', Valor: m.tipo === 'Gasto' ? -m.valor : m.valor,
    Cuenta: m.cuenta, 'Hacia cuenta': m.cuentaDestino || '', NIT: m.nit || '', 'N° factura': m.numFactura || '', 'Centro de costo': m.centroCosto || '', Placa: m.placa || '',
    Base: t ? t.base : '', IVA: t ? t.iva : '', 'Imp. consumo': t ? t.inc : '', 'Rete fuente': t ? t.rteFte : '', 'Rete IVA': t ? t.reteIva : '', 'Rete ICA': t ? t.reteIca : '', 'Neto a legalizar': t ? t.neto : '',
    'Estado Ismocol': m.estado || '', 'Fecha pago Ismocol': m.fechaPago || '', 'Tiene soporte': m.tieneFoto ? 'Sí' : 'No' }; });
}
async function exportarExcel(lista, hojaNombre, archivo) {
  if (!window.XLSX) return toast('Cargando Excel… intenta de nuevo');
  if (!lista.length) return toast('No hay movimientos para exportar');
  const wb = XLSX.utils.book_new(), ws = XLSX.utils.json_to_sheet(filasExcel(lista));
  ws['!cols'] = [{ wch: 11 }, { wch: 9 }, { wch: 9 }, { wch: 14 }, { wch: 34 }, { wch: 13 }, { wch: 12 }, { wch: 12 }, { wch: 15 }, { wch: 12 }, { wch: 14 }, { wch: 13 }, { wch: 13 }, { wch: 10 }];
  XLSX.utils.book_append_sheet(wb, ws, hojaNombre);
  const s = saldos();
  XLSX.utils.book_append_sheet(wb, XLSX.utils.json_to_sheet(CUENTAS.map(c => ({ Cuenta: c, 'Saldo actual': s[c] }))), 'Saldos');
  const buf = XLSX.write(wb, { bookType: 'xlsx', type: 'array' });
  await compartirArchivo(new Blob([buf], { type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet' }), archivo,
    'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet');
}
$('btnExcelRenta').onclick = async () => {
  if (!window.XLSX) return toast('Cargando Excel… intenta de nuevo');
  const anio = mesVista.slice(0, 4), del = ordenar(MOVS.filter(m => m.fecha.startsWith(anio) && m.tipo !== 'Traslado')).reverse();
  if (!del.length) return toast('No hay movimientos en ' + anio);
  const wb = XLSX.utils.book_new();
  const gastos = del.filter(m => m.tipo === 'Gasto'), ingresos = del.filter(m => m.tipo === 'Ingreso');
  XLSX.utils.book_append_sheet(wb, XLSX.utils.json_to_sheet(filasExcel(gastos)), 'Gastos ' + anio);
  XLSX.utils.book_append_sheet(wb, XLSX.utils.json_to_sheet(filasExcel(ingresos)), 'Ingresos ' + anio);
  const porNit = {};
  gastos.forEach(m => { const p = porNit[m.nit || 'Sin NIT'] = porNit[m.nit || 'Sin NIT'] || { NIT: m.nit || 'Sin NIT', Proveedor: m.concepto || '', Compras: 0, 'Con N° factura': 0, Total: 0 };
    p.Compras++; if (m.numFactura) p['Con N° factura']++; p.Total += m.valor; });
  XLSX.utils.book_append_sheet(wb, XLSX.utils.json_to_sheet(Object.values(porNit).sort((a, b) => b.Total - a.Total)), 'Resumen por NIT');
  const porGrupo = GRUPOS.map(g => ({ Grupo: g, Gastos: gastos.filter(m => m.grupo === g).reduce((t, m) => t + m.valor, 0), Ingresos: ingresos.filter(m => m.grupo === g).reduce((t, m) => t + m.valor, 0) }));
  XLSX.utils.book_append_sheet(wb, XLSX.utils.json_to_sheet(porGrupo), 'Resumen por grupo');
  const buf = XLSX.write(wb, { bookType: 'xlsx', type: 'array' });
  await compartirArchivo(new Blob([buf]), 'Renta ' + anio + ' - Cuentas.xlsx', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet');
};
$('btnExcelMes').onclick = () => exportarExcel(ordenar(delMes(mesVista)).reverse(), 'Movimientos', 'Cuentas ' + mesVista + '.xlsx');
$('btnExcelIsmocol').onclick = () => { const sub = chips('filtroSub');
  exportarExcel(ordenar(MOVS.filter(m => m.grupo === 'Ismocol' && (!sub || m.subgrupo === sub))).reverse(), 'Ismocol', 'Ismocol ' + (sub ? sub + ' ' : '') + hoy() + '.xlsx'); };

// ---------------- Copia de seguridad ----------------
const blobA64 = b => new Promise(ok => { const r = new FileReader(); r.onload = () => ok(r.result); r.readAsDataURL(b); });
async function a64Blob(d) { return (await fetch(d)).blob(); }
$('btnRespaldo').onclick = async () => {
  const fotos = await dbTodos('fotos'), fotos64 = [];
  for (const f of fotos) fotos64.push({ id: f.id, data: await blobA64(f.blob) });
  const datos = { app: 'cuentas-chicho', version: VERSION, fecha: new Date().toISOString(), movs: MOVS,
    config: { saldos: CONF.saldos, plantillas: CONF.plantillas, recurrentes: CONF.recurrentes }, fotos: fotos64 };
  const ok = await compartirArchivo(new Blob([JSON.stringify(datos)], { type: 'application/json' }), 'Cuentas copia ' + hoy() + '.json', 'application/json');
  if (ok) { CONF.ultimoRespaldo = new Date().toISOString(); await setCfg('ultimoRespaldo', CONF.ultimoRespaldo); pintarAjustes(); }
};
$('btnRestaurar').onclick = () => $('fileRestaurar').click();
$('fileRestaurar').onchange = async e => {
  const f = e.target.files[0]; e.target.value = ''; if (!f) return;
  try {
    const d = JSON.parse(await f.text());
    if (d.app !== 'cuentas-chicho' || !Array.isArray(d.movs)) throw new Error('No es una copia de esta app');
    let n = 0;
    for (const m of d.movs) { const actual = MOVS.find(x => x.id === m.id); if (!actual || (m.modificado || '') > (actual.modificado || '')) { await dbPut('movs', { ...m, sincronizado: false }); n++; } }
    for (const ft of d.fotos || []) await dbPut('fotos', { id: ft.id, blob: await a64Blob(ft.data) });
    if (d.config) for (const k of ['saldos', 'plantillas', 'recurrentes']) if (d.config[k])
      await setCfg(k, k === 'saldos' ? { ...CONF.saldos, ...d.config.saldos } : d.config[k]); // saldos: solo cambia las cuentas que trae el archivo
    await cargar(); pintar(); toast('Cargados ' + n + ' movimientos'); sincronizar();
    if (d.cuadrar) irCuadre(d.cuadrar);
  } catch (err) { toast('No se pudo restaurar: ' + err.message); }
};

// ---------------- Sincronización con la hoja de Google ----------------
let sincronizando = false;
async function llamarServicio(cuerpo) {
  const r = await fetch(CONF.sync.url, { method: 'POST', headers: { 'Content-Type': 'text/plain;charset=utf-8' },
    body: JSON.stringify({ ...cuerpo, token: CONF.sync.token }) });
  const j = await r.json();
  if (!j.ok) throw new Error(j.error || 'Respuesta inválida');
  return j;
}
const sinFoto = m => { const c = { ...m }; delete c.textoRecibo; delete c.sincronizado; delete c.fotoSubida; delete c.porLeer; return c; };
async function sincronizar(manual) {
  if (!CONF.sync.url || !CONF.sync.token) { pintarEstadoSync(); return; }
  if (!navigator.onLine) { pintarEstadoSync(); if (manual) toast('Sin internet: se sincroniza al volver la señal'); return; }
  if (sincronizando) return; sincronizando = true; pintarEstadoSync('Sincronizando…');
  try {
    try { await leerPendientes(); } catch (e) { console.warn('Lectura pendiente falló', e.message); }
    const pend = MOVS.filter(m => !m.sincronizado);
    for (let i = 0; i < pend.length || (i === 0 && CONF.borrados.length); i += 200) {
      const lote = pend.slice(i, i + 200);
      await llamarServicio({ accion: 'guardar', movs: lote.map(sinFoto), borrados: i === 0 ? CONF.borrados : [] });
      for (const m of lote) { const act = await dbGet('movs', m.id); if (act && act.modificado === m.modificado) { act.sincronizado = true; await dbPut('movs', act); } }
      if (i === 0) { CONF.borrados = []; await setCfg('borrados', []); }
    }
    const fotosPend = (await dbTodos('movs')).filter(m => m.tieneFoto && !m.fotoSubida);
    for (const m of fotosPend) {
      const f = await dbGet('fotos', m.id); if (!f) continue;
      await llamarServicio({ accion: 'foto', id: m.id, fecha: m.fecha, concepto: m.concepto, data: await blobA64(f.blob) });
      const act = await dbGet('movs', m.id); if (act) { act.fotoSubida = true; await dbPut('movs', act); }
    }
    await llamarServicio({ accion: 'config', config: { saldos: CONF.saldos, plantillas: CONF.plantillas, recurrentes: CONF.recurrentes } });
    // Bajar lo que esté en la hoja y no tenga el teléfono (registros cargados desde otro lado o desde otro equipo).
    const j = await llamarServicio({ accion: 'todo' }), locales = new Map((await dbTodos('movs')).map(m => [m.id, m]));
    let bajados = 0;
    for (const m of j.movs || []) {
      if (!m.id || CONF.borrados.includes(m.id)) continue;
      const act = locales.get(m.id);
      if (!act || (act.sincronizado !== false && (m.modificado || '') > (act.modificado || ''))) {
        await dbPut('movs', { ...m, valor: Number(m.valor) || 0, sincronizado: true, fotoSubida: !!m.tieneFoto }); bajados++;
      }
    }
    if (bajados) { await cargar(); pintar(); }
    CONF.ultimoSync = new Date().toISOString(); await setCfg('ultimoSync', CONF.ultimoSync);
    CONF.claveMala = false; localStorage.removeItem('claveMala');
    await cargar(); if (manual) toast('Sincronizado con tu hoja de Google');
  } catch (e) {
    if (/clave incorrecta/i.test(e.message)) { CONF.claveMala = true; localStorage.setItem('claveMala', '1'); }
    $('syncInfo').textContent = 'Error al sincronizar: ' + e.message;
    if (manual) toast('No se pudo sincronizar: ' + e.message);
  } finally { sincronizando = false; pintarEstadoSync(); }
}
function pintarEstadoSync(txt) {
  const sinConexion = !CONF.sync.token || CONF.claveMala;
  $('btnConectar').classList.toggle('oculto', !sinConexion);
  if (!esperandoVinculo) $('btnConectar').textContent = CONF.claveMala ? '⚠️ La clave guardada no sirve: toca para conectar con Google' : '🔌 Conectar con Google (tus datos están solo en este teléfono)';
  const el = $('estadoSync'), pend = MOVS.filter(m => !m.sincronizado).length + CONF.borrados.length;
  el.className = 'pildora';
  if (txt) el.textContent = txt;
  else if (!CONF.sync.token || CONF.claveMala) { el.textContent = '⚠️ Sin conectar'; el.classList.add('pend'); }
  else if (!navigator.onLine) { el.textContent = 'Sin señal · ' + pend + ' pendientes'; el.classList.add('pend'); }
  else if (pend) { el.textContent = pend + ' por subir'; el.classList.add('pend'); }
  else { el.textContent = '✓ Sincronizado'; el.classList.add('ok'); }
}
$('estadoSync').onclick = () => sincronizar(true);
$('btnGuardarSync').onclick = async () => {
  CONF.sync = { url: $('syncUrl').value.trim(), token: $('syncToken').value.trim() };
  if (CONF.sync.url && !/^https:\/\/script\.google\.com\/macros\/s\/[\w-]+\/exec$/.test(CONF.sync.url)) return toast('La dirección debe ser de script.google.com y terminar en /exec');
  await setCfg('sync', CONF.sync); toast('Guardado'); sincronizar(true);
};
$('btnRestaurarHoja').onclick = async () => {
  if (!CONF.sync.url || !navigator.onLine) return toast('Configura la hoja y conéctate a internet');
  try {
    const j = await llamarServicio({ accion: 'todo' }); let n = 0;
    for (const m of j.movs || []) {
      const act = MOVS.find(x => x.id === m.id);
      if (!act || (m.modificado || '') > (act.modificado || '')) { await dbPut('movs', { ...m, sincronizado: true, fotoSubida: !!m.tieneFoto }); n++; }
    }
    if (j.config) for (const k of ['saldos', 'plantillas', 'recurrentes']) if (j.config[k]) await setCfg(k, j.config[k]);
    await cargar(); pintar(); toast('Recuperados ' + n + ' movimientos de la hoja');
  } catch (e) { toast('No se pudo: ' + e.message); }
};
addEventListener('online', () => sincronizar());
addEventListener('offline', () => pintarEstadoSync());
setInterval(() => { if (!document.hidden) sincronizar(); }, 5 * 60 * 1000);

// ---------------- Ajustes ----------------
$('btnGuardarSaldos').onclick = async () => {
  CONF.saldos = { Efectivo: num($('siEfectivo').value), Bancolombia: num($('siBancolombia').value), Nequi: num($('siNequi').value) };
  await setCfg('saldos', CONF.saldos); pintar(); toast('Saldos guardados'); sincronizar();
};

// ---------------- Empezar de cero ----------------
$('btnReiniciar').onclick = () => { $('confirmarReinicio').classList.remove('oculto'); $('txtReinicio').value = ''; $('txtReinicio').focus(); };
$('btnReiniciarSi').onclick = async () => {
  if ($('txtReinicio').value.trim().toUpperCase() !== 'BORRAR') return toast('Escribe BORRAR para confirmar');
  // Los ids borrados se envían a la hoja para quitarlos también allá.
  const ids = MOVS.map(m => m.id).concat(CONF.borrados);
  await tx('movs', 'readwrite', s => s.clear());
  await tx('fotos', 'readwrite', s => s.clear());
  await setCfg('saldos', { Efectivo: 0, Bancolombia: 0, Nequi: 0 });
  await setCfg('plantillas', []); await setCfg('recurrentes', []);
  await setCfg('borrados', CONF.sync.url ? ids : []);
  try { localStorage.removeItem('ultimoSub'); } catch (e) {}
  seleccion.clear(); $('confirmarReinicio').classList.add('oculto');
  await cargar(); pintar(); toast('Todo borrado. Empiezas de cero.');
  sincronizar();
};

// ---------------- Pintar ----------------
const filaMov = m => {
  const signo = m.tipo === 'Ingreso' ? '+' : m.tipo === 'Gasto' ? '−' : '';
  const color = m.tipo === 'Ingreso' ? 'verde' : m.tipo === 'Traslado' ? 'mut' : '';
  const det = m.tipo === 'Traslado' ? m.cuenta + ' → ' + m.cuentaDestino : (m.grupo || '<span class="naranja">Sin clasificar</span>') + (m.grupo === 'Ismocol' && m.subgrupo ? ' ' + m.subgrupo.toLowerCase() : '') + (m.estado ? ' (' + m.estado + ')' : '') + ' · ' + m.cuenta + (netoMov(m) !== m.valor ? ' · pagado neto ' + money(netoMov(m)) : '');
  return '<div class="mov" data-id="' + m.id + '"><div class="izq"><div>' + (m.tieneFoto ? '📎 ' : '') + (m.porLeer ? '⏳ ' : m.revisar ? '⚠️ ' : '') + esc(m.concepto || m.beneficiario || m.tipo) +
    '</div><div class="mut">' + m.fecha.slice(8) + '/' + m.fecha.slice(5, 7) + ' · ' + det + (m.sincronizado ? '' : ' · ⏳') + '</div></div><div class="movDer"><b class="' + color + '">' + signo + money(m.valor).replace('−', '') + '</b>' + botonEditar(m.id) + '</div></div>';
};
const botonEditar = id => '<button class="editar" data-editar="' + id + '" aria-label="Editar">✏️</button>';
// Abrir edición: con el botón ✏️ o tocando la fila (en todas las listas).
function manejarEditar(e) {
  if (e.target.closest('input, label.check, [data-pagar], [data-crear], [data-borrarp]')) return;
  const f = e.target.closest('[data-editar], .mov[data-id]'); if (!f) return;
  const m = MOVS.find(x => x.id === (f.dataset.editar || f.dataset.id)); if (m) { e.stopPropagation(); abrirHoja(m); }
}
document.body.addEventListener('click', manejarEditar);

function pintarInicio() {
  const s = saldos(), total = CUENTAS.reduce((t, c) => t + s[c], 0);
  const fc = fondo('Caja menor'), fo = fondo('Operacional');
  const deIsm = Math.max(0, fc.saldo) + Math.max(0, fo.saldo), meDebe = Math.max(0, -fc.saldo) + Math.max(0, -fo.saldo);
  const pers = total - deIsm;
  $('sPersonal').textContent = money(pers); $('sPersonal').className = pers < 0 ? 'rojo' : '';
  $('sPersonalDet').textContent = deIsm ? 'Tus cuentas suman ' + money(total) + '; de eso ' + money(deIsm) + ' es de Ismocol.' + (meDebe ? ' Ismocol te debe ' + money(meDebe) + '.' : '')
    : CUENTAS.map(c => c + ' ' + money(s[c])).join(' · ') + (meDebe ? ' · Ismocol te debe ' + money(meDebe) : '');
  const pintaF = (id, f) => {
    $(id).textContent = (f.saldo < 0 ? '−' : '') + money(Math.abs(f.saldo)); $(id).className = f.saldo < 0 ? 'naranja' : '';
    $(id + 'Det').textContent = (f.saldo < 0 ? 'Ismocol te debe · ' : 'Disponible · ') + 'por legalizar ' + money(f.porLegalizar);
  };
  pintaF('sCaja', fc); pintaF('sOper', fo);
  const rev = MOVS.filter(m => m.revisar).length;
  $('avisoRevisar').classList.toggle('oculto', !rev);
  $('avisoRevisar').textContent = '⚠️ ' + rev + (rev === 1 ? ' registro por revisar' : ' registros por revisar');
  // Personal: totales del mes
  const mes = delMes(mesVista).filter(m => m.grupo !== 'Ismocol');
  $('kCuentas').innerHTML = CUENTAS.map(c => '<div><span>' + c + '</span><b class="' + (s[c] < 0 ? 'rojo' : '') + '">' + money(s[c]) + '</b></div>').join('');
  const g = mes.filter(m => m.tipo === 'Gasto').reduce((t, m) => t + netoMov(m), 0);
  const i = mes.filter(m => m.tipo === 'Ingreso').reduce((t, m) => t + m.valor, 0);
  $('kGastos').textContent = money(g); $('kIngresos').textContent = money(i); $('kNum').textContent = mes.length;
  $('kBalance').textContent = money(i - g); $('kBalance').className = i - g < 0 ? 'rojo' : 'verde';
  // Por revisar
  const lrev = ordenar(MOVS.filter(m => m.revisar));
  $('bloqueRevisar').classList.toggle('oculto', !lrev.length); $('nRevisar').textContent = lrev.length;
  $('listaRevisar').innerHTML = lrev.map(filaMov).join('');
  // Rápidos
  $('plantillas').innerHTML = CONF.plantillas.map(p => '<div class="chip" data-p="' + p.id + '">' + esc(p.nombre) + (p.valor ? ' · ' + money(p.valor) : '') + '</div>').join('');
  $('sinPlantillas').classList.toggle('oculto', CONF.plantillas.length > 0);
  // Pagos fijos
  const recs = CONF.recurrentes.slice().sort((a, b) => a.dia - b.dia);
  $('listaRecurrentes').innerHTML = recs.length ? recs.map(r => {
    const e = estadoRec(r, mesVista);
    const est = e.pagado ? '<span class="verde">✓ Pagado ' + money(e.pago.valor) + '</span>'
      : e.dias < 0 ? '<span class="rojo">Vencido hace ' + (-e.dias) + ' día(s)</span>'
      : e.dias <= 3 ? '<span class="naranja">Vence ' + (e.dias === 0 ? 'hoy' : 'en ' + e.dias + ' día(s)') + '</span>'
      : '<span class="mut">Día ' + r.dia + '</span>';
    return '<div class="mov rec" data-r="' + r.id + '"><div class="izq"><div>' + esc(r.nombre) + '</div><div class="mut">' + r.grupo + ' · ' + r.cuenta +
      (r.ultimoValor ? ' · último ' + money(r.ultimoValor) : r.valor ? ' · aprox ' + money(r.valor) : '') + '</div><div style="font-size:12px">' + est + '</div></div>' +
      (e.pagado ? '' : '<button class="mini" data-pagar="' + r.id + '">Pagar</button>') + '</div>';
  }).join('') : '<p class="mut">Agrega la cuota del leasing, servicios, internet… y te aviso cuando venzan.</p>';
}
$('plantillas').onclick = e => {
  const ch = e.target.closest('[data-p]'); if (!ch) return;
  const p = CONF.plantillas.find(x => x.id === ch.dataset.p); if (!p) return;
  abrirHoja({ tipo: p.tipo, valor: p.valor, concepto: p.nombre, grupo: p.grupo, subgrupo: p.subgrupo, cuenta: p.cuenta, estado: p.estado });
};
$('listaRecurrentes').onclick = e => {
  const pagar = e.target.closest('[data-pagar]');
  if (pagar) {
    const r = CONF.recurrentes.find(x => x.id === pagar.dataset.pagar);
    const [a, m] = mesVista.split('-').map(Number);
    const fecha = mesVista === hoy().slice(0, 7) ? hoy() : a + '-' + pad(m) + '-' + pad(Math.min(r.dia, new Date(a, m, 0).getDate()));
    abrirHoja({ tipo: 'Gasto', valor: r.ultimoValor || r.valor, concepto: r.nombre, grupo: r.grupo, subgrupo: r.subgrupo, cuenta: r.cuenta, fecha, recurrenteId: r.id, estado: r.grupo === 'Ismocol' ? 'Por cobrar' : '' });
    return;
  }
  const f = e.target.closest('[data-r]'); if (f) abrirRec(CONF.recurrentes.find(x => x.id === f.dataset.r));
};

function pintarMovs() {
  const t = chips('filtroGrupo'), q = $('buscar').value.trim().toLowerCase();
  const l = ordenar(delMes(mesVista).filter(m => m.grupo !== 'Ismocol' && !m.revisar && (!t || m.tipo === t) &&
    (!q || ((m.concepto || '') + ' ' + (m.beneficiario || '')).toLowerCase().includes(q))));
  $('listaMovs').innerHTML = l.length ? l.map(filaMov).join('') : '<p class="mut">No hay movimientos en ' + MESES[+mesVista.slice(5) - 1] + '.</p>';
}
$('buscar').oninput = pintarMovs;

function pintarFondo(sub) {
  const f = fondo(sub), fila = (t, v, c) => '<tr' + (c ? ' class="' + c + '"' : '') + '><td>' + t + '</td><td class="v">' + v + '</td></tr>';
  $('fTitulo').textContent = 'Fondo ' + (sub ? sub.toLowerCase() : 'Ismocol (todos)');
  $('fondoTabla').innerHTML = fila('Anticipos recibidos', money(f.anticipos)) + fila('Reembolsos recibidos', money(f.reembolsos)) + fila('Gastado (neto pagado)', '−' + money(f.gastado)) +
    fila(f.saldo >= 0 ? 'Saldo disponible del fondo' : 'Gastaste de más: Ismocol te debe', money(Math.abs(f.saldo)), 'tot');
  $('fondoNota').textContent = sub === 'Caja menor' ? 'El saldo debe cuadrar con el efectivo que tienes en la caja.'
    : f.anticiposPend ? 'Anticipos sin legalizar: ' + money(f.anticiposPend) + '.' : '';
}
function pintarIsmocol() {
  const sub = chips('filtroSub');
  const pc = ordenar(porCobrar(sub));
  for (const id of [...seleccion]) if (!pc.find(m => m.id === id)) seleccion.delete(id);
  $('iPor').textContent = money(pc.reduce((t, m) => t + netoMov(m), 0));
  pintarFondo(sub);
  const sc = ordenar(sinClasificar());
  $('avisoSinClasificar').classList.toggle('oculto', !sc.length);
  $('listaSinClasificar').innerHTML = sc.map(filaMov).join('');
  const pagMes = MOVS.filter(m => esGastoIsmocol(m) && (!sub || m.subgrupo === sub) && m.estado === 'Pagado' && (m.fechaPago || m.fecha).startsWith(mesVista));
  $('iPag').textContent = money(pagMes.reduce((t, m) => t + m.valor, 0));
  $('listaPorCobrar').innerHTML = pc.length ? pc.map(m => '<div class="mov"><label class="check" style="margin:0;flex:1;min-width:0"><input type="checkbox" data-sel="' + m.id + '"' +
    (seleccion.has(m.id) ? ' checked' : '') + '><div class="izq"><div>' + (m.tieneFoto ? '📎 ' : '') + esc(m.concepto || m.beneficiario || 'Gasto') + '</div><div class="mut">' + m.fecha + ' · ' + m.cuenta + (m.centroCosto ? ' · CC ' + esc(m.centroCosto) : '') + '</div></div></label><div class="movDer"><b>' + money(m.valor) + '</b>' + botonEditar(m.id) + '</div></div>').join('')
    : '<p class="mut">Nada pendiente por cobrar' + (sub ? ' en ' + sub.toLowerCase() : '') + '.</p>';
  const tSel = pc.filter(m => seleccion.has(m.id)).reduce((t, m) => t + netoMov(m), 0);
  const subsSel = [...new Set(pc.filter(m => seleccion.has(m.id)).map(m => m.subgrupo))];
  const antOp = subsSel.length === 1 && subsSel[0] === 'Operacional' ? fondo('Operacional').anticiposPend : 0;
  if (document.activeElement !== $('fValorPago')) $('fValorPago').value = Math.max(0, tSel - antOp).toLocaleString('es-CO');
  $('notaPago').textContent = antOp ? 'Gastos ' + money(tSel) + ' − anticipos ' + money(antOp) + ' = ' + money(tSel - antOp) +
    (tSel - antOp < 0 ? ' (te sobró anticipo: lo devuelves a Ismocol)' : '') + '. Los anticipos quedan legalizados.' : '';
  $('iSelTxt').textContent = seleccion.size ? '· ' + seleccion.size + ' seleccionados (' + money(tSel) + ')' : '';
  $('formPagado').classList.toggle('oculto', !seleccion.size);
  const pag = ordenar(MOVS.filter(m => esGastoIsmocol(m) && m.estado === 'Pagado' && (!sub || m.subgrupo === sub))).slice(0, 15);
  const reg = ordenar(delMes(mesVista).filter(m => m.grupo === 'Ismocol' && (!sub || m.subgrupo === sub)));
  $('listaIsmocol').innerHTML = reg.length ? reg.map(filaMov).join('') : '<p class="mut">Sin registros de ' + (sub ? sub.toLowerCase() : 'Ismocol') + ' en ' + MESES[+mesVista.slice(5) - 1].toLowerCase() + '.</p>';
}
$('listaPorCobrar').onchange = e => {
  const id = e.target.dataset.sel; if (!id) return;
  e.target.checked ? seleccion.add(id) : seleccion.delete(id); pintarIsmocol();
};

function pintarAjustes() {
  $('siEfectivo').value = CONF.saldos.Efectivo ? Number(CONF.saldos.Efectivo).toLocaleString('es-CO') : '';
  $('siBancolombia').value = CONF.saldos.Bancolombia ? Number(CONF.saldos.Bancolombia).toLocaleString('es-CO') : '';
  $('siNequi').value = CONF.saldos.Nequi ? Number(CONF.saldos.Nequi).toLocaleString('es-CO') : '';
  if (document.activeElement !== $('syncUrl')) $('syncUrl').value = CONF.sync.url || '';
  if (document.activeElement !== $('syncToken')) $('syncToken').value = CONF.sync.token || '';
  $('syncInfo').textContent = CONF.ultimoSync ? 'Última sincronización: ' + new Date(CONF.ultimoSync).toLocaleString('es-CO') : CONF.sync.url ? 'Aún no se ha sincronizado.' : '';
  const dias = CONF.ultimoRespaldo ? Math.floor((Date.now() - new Date(CONF.ultimoRespaldo)) / 864e5) : null;
  $('respaldoInfo').textContent = dias === null ? 'Nunca has creado una copia en archivo.' : 'Última copia hace ' + dias + ' día(s).';
  $('ajPlantillas').innerHTML = CONF.plantillas.length ? CONF.plantillas.map(p => '<div class="mov"><div class="izq"><div>' + esc(p.nombre) + '</div><div class="mut">' +
    p.grupo + ' · ' + p.cuenta + (p.valor ? ' · ' + money(p.valor) : '') + '</div></div><button class="mini peligro" data-borrarp="' + p.id + '">Quitar</button></div>').join('') : '<p class="mut">No tienes rápidos guardados.</p>';
  $('version').textContent = 'Versión ' + VERSION;
}
$('ajPlantillas').onclick = async e => {
  const b = e.target.closest('[data-borrarp]'); if (!b) return;
  CONF.plantillas = CONF.plantillas.filter(p => p.id !== b.dataset.borrarp); await setCfg('plantillas', CONF.plantillas); pintar();
};

function pintar() {
  const [a, m] = mesVista.split('-').map(Number);
  $('mesTxt').textContent = MESES[m - 1] + (a !== new Date().getFullYear() ? ' ' + a : '');
  pintarInicio(); pintarMovs(); pintarIsmocol(); pintarAjustes(); pintarEstadoSync();
}

// ---------------- Face ID (WebAuthn, solo en este teléfono) ----------------
const b64 = buf => btoa(String.fromCharCode(...new Uint8Array(buf)));
const deB64 = s => Uint8Array.from(atob(s), c => c.charCodeAt(0));
const azar = n => crypto.getRandomValues(new Uint8Array(n));
const credFace = () => { try { return localStorage.getItem('faceid-cred'); } catch (e) { return null; } };
async function registrarFace() {
  const c = await navigator.credentials.create({ publicKey: {
    challenge: azar(32), rp: { name: 'Cuentas Chicho', id: location.hostname },
    user: { id: azar(16), name: 'chicho', displayName: 'Chicho' },
    pubKeyCredParams: [{ type: 'public-key', alg: -7 }, { type: 'public-key', alg: -257 }],
    authenticatorSelection: { authenticatorAttachment: 'platform', userVerification: 'required', residentKey: 'preferred' }, timeout: 60000 } });
  localStorage.setItem('faceid-cred', b64(c.rawId));
}
async function verificarFace() {
  await navigator.credentials.get({ publicKey: { challenge: azar(32), rpId: location.hostname, userVerification: 'required', timeout: 60000,
    allowCredentials: [{ type: 'public-key', id: deB64(credFace()) }] } });
}
function bloquear() {
  $('candado').classList.remove('oculto'); $('candadoErr').textContent = '';
  $('candadoTxt').textContent = credFace() ? 'Desbloquea con Face ID' : 'Primera vez: activa Face ID para esta app';
  $('btnDesbloquear').textContent = credFace() ? 'Desbloquear con Face ID' : 'Activar Face ID';
}
$('btnDesbloquear').onclick = async () => {
  try {
    if (!window.PublicKeyCredential) throw new Error('Este navegador no soporta Face ID para web');
    if (!credFace()) await registrarFace();
    await verificarFace();
    $('candado').classList.add('oculto'); sincronizar();
  } catch (e) { $('candadoErr').textContent = e.name === 'NotAllowedError' ? 'Cancelado. Toca de nuevo para intentarlo.' : 'No se pudo: ' + e.message; }
};
$('btnBorrarFace').onclick = () => { localStorage.removeItem('faceid-cred'); bloquear(); };
let salida = 0;
document.addEventListener('visibilitychange', () => {
  if (document.hidden) salida = Date.now();
  else { if (salida && Date.now() - salida > 120000) bloquear(); else sincronizar(); }
});

// ---------------- Arranque ----------------
(async () => {
  bloquear();
  await abrirDB(); await cargar(); pintar();
  if ('serviceWorker' in navigator) navigator.serviceWorker.register('sw.js').catch(() => {});
})();

// ---------------- Asistente: Ingreso / Gasto → Personal / Ismocol → fondo → cómo ----------------
let FLUJO = null, flujoPasos = [];
function datosFlujo() {
  const f = FLUJO; if (!f) return {};
  const d = { tipo: f.tipo, grupo: f.grupo };
  if (f.grupo === 'Ismocol') {
    d.subgrupo = f.sub;
    if (f.tipo === 'Gasto') { d.estado = 'Por cobrar'; d.cuenta = f.sub === 'Caja menor' ? 'Efectivo' : 'Bancolombia'; }
    else { d.anticipo = true; d.estado = f.sub === 'Caja menor' ? 'Fondo' : 'Por legalizar'; d.concepto = 'Anticipo ' + f.sub.toLowerCase(); d.cuenta = f.sub === 'Caja menor' ? 'Efectivo' : 'Bancolombia'; }
  } else if (f.tipo === 'Ingreso') d.cuenta = 'Bancolombia';
  return d;
}
function pasoFlujo() {
  const f = FLUJO, op = (id, t, sub) => '<button data-op="' + id + '">' + t + (sub ? '<small>' + sub + '</small>' : '') + '</button>';
  $('flujoTitulo').textContent = f.tipo === 'Gasto' ? '➖ Nuevo gasto' : '➕ Nuevo ingreso';
  $('flujoRuta').textContent = [f.grupo, f.sub].filter(Boolean).join(' › ');
  let h;
  if (!f.grupo) h = op('g:Personal', '👤 Personal', f.tipo === 'Gasto' ? 'Tus gastos y los de la casa' : 'Sueldo, pagos que recibes') +
    op('g:Ismocol', '🛢️ Ismocol', f.tipo === 'Gasto' ? 'Gastos para legalizar' : 'Anticipos y fondos');
  else if (f.grupo === 'Ismocol' && !f.sub) h = op('s:Caja menor', '💼 Caja menor') + op('s:Operacional', '🚚 Operacional');
  else h = op('c:foto', '📷 Tomar foto', 'Del recibo o comprobante') + op('c:galeria', '🖼️ De la galería', 'Una o varias fotos') + op('c:digitar', '✍️ Digitar') +
    (f.tipo === 'Gasto' && f.grupo === 'Personal' ? op('c:importar', '🏦 Varios desde el banco / Apple Pay', 'Pantallazos de movimientos') : '');
  $('flujoOpciones').innerHTML = h;
  $('btnFlujoAtras').classList.toggle('oculto', !f.grupo);
}
function abrirFlujo(tipo) { FLUJO = { tipo, t: Date.now() }; $('hojaFlujo').classList.remove('oculto'); pasoFlujo(); }
function cerrarFlujo(limpiar) { $('hojaFlujo').classList.add('oculto'); if (limpiar) FLUJO = null; }
$('btnIngreso').onclick = () => abrirFlujo('Ingreso');
$('btnDigitar').onclick = () => abrirFlujo('Gasto');
$('btnCerrarFlujo').onclick = () => cerrarFlujo(true);
$('hojaFlujo').onclick = e => { if (e.target.id === 'hojaFlujo') cerrarFlujo(true); };
$('btnFlujoAtras').onclick = () => { if (FLUJO.sub) FLUJO.sub = ''; else FLUJO.grupo = ''; pasoFlujo(); };
$('flujoOpciones').onclick = e => {
  const b = e.target.closest('[data-op]'); if (!b) return;
  const [k, v] = [b.dataset.op.slice(0, 1), b.dataset.op.slice(2)];
  if (k === 'g') { FLUJO.grupo = v; return pasoFlujo(); }
  if (k === 's') { FLUJO.sub = v; return pasoFlujo(); }
  cerrarFlujo(false);
  if (v === 'foto') $('fileCamara').click();
  else if (v === 'galeria') $('fileGaleria').click();
  else if (v === 'importar') { FLUJO = null; abrirImportar(); }
  else abrirHoja();
};
// Tocar un saldo lleva a su pestaña
document.querySelector('.saldos3').onclick = e => {
  const c = e.target.closest('[data-ir]'); if (!c) return;
  if (c.dataset.sub) chips('filtroSub', c.dataset.sub);
  document.querySelector('#tabs button[data-v="' + c.dataset.ir + '"]').click();
};
$('avisoRevisar').onclick = () => document.querySelector('#tabs button[data-v="movs"]').click();

// ---------------- Cuadrar con el banco ----------------
const numDec = v => { const t = String(v || '').replace(/[^\d,.-]/g, ''); if (!t) return 0;
  const c = t.lastIndexOf(','), p = t.lastIndexOf('.');
  // "1.234.567,89" (coma decimal) o "1,234,567.89" (punto decimal) o "6117547"
  if (c > p) return +t.replace(/\./g, '').replace(',', '.');
  if (p > c && t.length - p - 1 === 2 && c >= 0) return +t.replace(/,/g, '');
  return +(t.replace(/[.,](?=\d{3}(\D|$))/g, '').replace(',', '.')) || 0; };
function infoCuadre() {
  const c = chips('cCuadre'), app = saldos()[c], real = numDec($('cuadreReal').value), dif = Math.round(real - app);
  $('cuadreInfo').textContent = 'En la app: ' + money(app) + ($('cuadreReal').value ? ' · diferencia: ' + (dif === 0 ? 'ninguna ✅' : (dif > 0 ? '+' : '−') + money(Math.abs(dif))) : '');
  return { c, app, real, dif };
}
function irCuadre(cuenta) {
  document.querySelector('#tabs button[data-v="ajustes"]').click();
  chips('cCuadre', cuenta); $('cuadreReal').value = ''; infoCuadre();
  setTimeout(() => { $('tituloCuadre').scrollIntoView({ block: 'start' }); $('cuadreReal').focus(); }, 100);
}
$('btnIrCuadre').onclick = () => irCuadre('Bancolombia');
$('cCuadre').addEventListener('click', e => { const ch = e.target.closest('.chip'); if (ch) { chips('cCuadre', ch.dataset.v); infoCuadre(); } });
$('cuadreReal').addEventListener('input', infoCuadre);
$('btnCuadrar').onclick = async () => {
  if (!$('cuadreReal').value.trim()) return toast('Escribe el saldo que muestra el banco');
  const { c, dif } = infoCuadre();
  if (!dif) return toast('✅ ' + c + ' ya está cuadrada');
  const ahora = new Date().toISOString();
  await dbPut('movs', { id: nuevoId(), tipo: dif > 0 ? 'Ingreso' : 'Gasto', valor: Math.abs(dif), concepto: 'Ajuste de cuadre con el banco', fecha: hoy(),
    grupo: 'Personal', subgrupo: '', cuenta: c, cuentaDestino: '', estado: '', revisar: false, origen: 'cuadre', creado: ahora, modificado: ahora, sincronizado: false });
  await cargar(); pintar(); infoCuadre(); toast('✅ ' + c + ' cuadrada con un ajuste de ' + money(Math.abs(dif))); sincronizar();
};

// ---------------- Conectar con Google sin copiar la clave ----------------
// La app pide la conexión, llega un correo a tu cuenta de Google, tocas "Sí, conectar" y la app recibe la clave sola.
async function servicioSinClave(cuerpo) {
  const r = await fetch(CONF.sync.url || URL_SERVICIO, { method: 'POST', headers: { 'Content-Type': 'text/plain;charset=utf-8' }, body: JSON.stringify(cuerpo) });
  const j = await r.json(); if (!j.ok) throw new Error(j.error || 'Respuesta inválida'); return j;
}
async function esperarVinculo(id, codigo) {
  esperandoVinculo = id; localStorage.setItem('vinculo', JSON.stringify({ id, codigo, t: Date.now() }));
  $('btnConectar').textContent = codigo ? '🔑 Código de conexión: ' + codigo + ' — esperando aprobación…' : 'Esperando aprobación…';
  const fin = Date.now() + 15 * 60 * 1000;
  while (esperandoVinculo === id && Date.now() < fin) {
    await new Promise(r => setTimeout(r, 4000));
    if (document.hidden) continue;
    try {
      const j = await servicioSinClave({ accion: 'estadoVinculo', id });
      if (j.aprobado) {
        CONF.sync = { url: URL_SERVICIO, token: j.token }; await setCfg('sync', CONF.sync);
        CONF.claveMala = false; localStorage.removeItem('claveMala');
        localStorage.removeItem('vinculo'); esperandoVinculo = null;
        toast('✅ Conectada con tu Google'); pintarAjustes(); await sincronizar(true); return;
      }
    } catch (e) { if (/venci/.test(e.message)) break; }
  }
  localStorage.removeItem('vinculo'); esperandoVinculo = null;
  $('btnConectar').textContent = '🔌 Conectar con Google (tus datos están solo en este teléfono)';
}
$('btnConectar').onclick = async () => {
  if (!navigator.onLine) return toast('Necesitas internet para conectar');
  const pend = JSON.parse(localStorage.getItem('vinculo') || 'null');
  if (esperandoVinculo && pend && pend.codigo) return toast('Código ' + pend.codigo + ': falta que lo aprueben');
  esperandoVinculo = null; // solicitud vieja sin código: se pide una nueva
  try { const j = await servicioSinClave({ accion: 'vincular' }); toast('Código ' + j.codigo + ': pásaselo a Claude para aprobarlo'); esperarVinculo(j.id, j.codigo); }
  catch (e) { toast('No se pudo pedir la conexión: ' + e.message); }
};
setTimeout(() => { try { const v = JSON.parse(localStorage.getItem('vinculo') || 'null'); if (v && Date.now() - v.t < 15 * 60 * 1000 && !(CONF.sync && CONF.sync.token && !CONF.claveMala)) esperarVinculo(v.id, v.codigo); } catch (e) {} }, 2500);
