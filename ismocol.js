// Ismocol: IVA y retenciones en la hoja del gasto, y la planilla de legalización en Excel.
// Depende de app.js (helpers $, chips, num, money, esc, toast, MOVS, dbGet, dbPut...), impuestos.js y legalizacion.js.

// ---------------- IVA y retenciones en la hoja ----------------
const Trib = (() => {
  const C = Impuestos.CONCEPTOS;
  $('fTrib').innerHTML = Object.entries(C).map(([k, v]) => '<option value="' + k + '">' + esc(v.nombre) + '</option>').join('');
  let tocado = false; // el usuario eligió el tipo a mano: no lo cambio por el texto

  const leerProveedores = () => { try { return JSON.parse(localStorage.getItem('proveedores') || '{}'); } catch (e) { return {}; } };
  const claveNit = nit => String(nit || '').split('-')[0].replace(/\D/g, '');

  function poner(t) {
    $('fTrib').value = t.concepto && C[t.concepto] ? t.concepto : Impuestos.sugerirConcepto($('fConcepto').value + ' ' + $('fBenef').value);
    const prov = t.tipoProv || Impuestos.tipoProveedor($('fNit').value);
    chips('cProv', prov === 'PJ' ? 'PJ' : t.declarante === false ? 'PNN' : 'PN');
    $('chkAutoret').checked = !!t.autorretenedor; $('chkGranC').checked = !!t.granContribuyente;
    $('chkResp').checked = t.responsableIva !== undefined ? !!t.responsableIva : prov === 'PJ' || +t.ivaValor > 0;
    $('fIvaV').value = t.ivaValor ? Number(t.ivaValor).toLocaleString('es-CO') : '';
    $('fIvaT').value = t.ivaTarifa !== undefined && t.ivaTarifa !== null ? String(t.ivaTarifa) : '';
    $('fIca').value = t.icaTarifa !== undefined ? String(t.icaTarifa).replace('.', ',') : '1';
  }
  function leer() {
    const p = chips('cProv'), ivaT = $('fIvaT').value;
    return {
      concepto: $('fTrib').value, tipoProv: p === 'PJ' ? 'PJ' : 'PN', declarante: p !== 'PNN',
      autorretenedor: $('chkAutoret').checked, granContribuyente: $('chkGranC').checked, responsableIva: $('chkResp').checked,
      ivaValor: num($('fIvaV').value) || 0, ivaTarifa: ivaT === '' ? null : ivaT === 'INC' ? 'INC' : +ivaT,
      icaTarifa: parseFloat(String($('fIca').value).replace(',', '.')) || 0
    };
  }
  function datosCalculo(total, fecha, nit, t) {
    const d = Object.assign({}, t, { total, fecha, nit });
    if (d.ivaTarifa === null) delete d.ivaTarifa;
    if (!d.ivaValor) delete d.ivaValor;
    return d;
  }
  const calcularMov = m => Impuestos.calcular(datosCalculo(m.valor, m.fecha, m.nit,
    m.trib && m.trib.concepto ? m.trib : Object.assign({ concepto: Impuestos.sugerirConcepto((m.concepto || '') + ' ' + (m.beneficiario || '')) }, m.trib || {})));

  function recalcular() {
    if ($('bloqueIsmocol').classList.contains('oculto')) return;
    const cc = $('fCentro').value.trim().toUpperCase(), conocido = Legalizacion.CENTROS.find(x => x.c === cc);
    $('fCentroNombre').textContent = conocido ? conocido.r : cc ? 'Centro de costo nuevo (no está en la lista)' : '';
    const total = num($('fValor').value);
    if (!total) { $('fImpRes').innerHTML = '<span class="mut">Escribe el valor para calcular.</span>'; return; }
    const r = Impuestos.calcular(datosCalculo(total, $('fFecha').value, $('fNit').value, leer()));
    const fila = (t, v, neg) => v ? '<tr><td>' + t + '</td><td class="v">' + (neg ? '−' : '') + money(v) + '</td></tr>' : '';
    $('fImpRes').innerHTML = '<table>' + fila('Base', r.base) + fila(r.ivaTarifa === 'INC' ? 'Impuesto al consumo 8 %' : 'IVA ' + r.ivaTarifa + ' %', r.ivaTarifa === 'INC' ? r.inc : r.iva) +
      fila('Rete fuente ' + String(r.tasaFte).replace('.', ',') + ' %', r.rteFte, 1) + fila('Rete IVA 15 %', r.reteIva, 1) + fila('Rete ICA ' + String(r.icaTarifa).replace('.', ',') + ' %', r.reteIca, 1) +
      '<tr><td><b>Neto a legalizar</b></td><td class="v"><b>' + money(r.neto) + '</b></td></tr></table>' +
      r.motivos.map(t => '<div class="nota">' + esc(t) + '</div>').join('') +
      '<div class="nota">Base mínima: ' + r.baseMinUVT + ' UVT · ' + (r.norma === '572' ? 'Decreto 572/2025' : 'Decreto 1625/2016 (sin Decreto 572)') + '</div>';
  }
  function alLeerNit() {
    const p = leerProveedores()[claveNit($('fNit').value)];
    if (p) { const t = leer(); poner(Object.assign(t, p, { ivaValor: t.ivaValor, ivaTarifa: t.ivaTarifa, concepto: tocado ? t.concepto : p.concepto || t.concepto })); }
    else if (!tocado) { const t = leer(); t.tipoProv = Impuestos.tipoProveedor($('fNit').value); t.declarante = true; t.responsableIva = t.tipoProv === 'PJ' || t.ivaValor > 0; t.concepto = ''; poner(t); }
    recalcular();
  }
  function abrir(d) {
    tocado = !!(d.trib && d.trib.concepto);
    const p = leerProveedores()[claveNit(d.nit)] || {};
    poner(Object.assign({}, p, d.trib || {}));
    recalcular();
  }
  function recordarProveedor(nit, t) {
    const k = claveNit(nit); if (!k) return;
    const todos = leerProveedores();
    todos[k] = { tipoProv: t.tipoProv, declarante: t.declarante, autorretenedor: t.autorretenedor, granContribuyente: t.granContribuyente, responsableIva: t.responsableIva, concepto: t.concepto, icaTarifa: t.icaTarifa };
    try { localStorage.setItem('proveedores', JSON.stringify(todos)); } catch (e) {}
  }

  ['fValor', 'fIvaV', 'fIca', 'fFecha', 'fCentro'].forEach(id => $(id).addEventListener('input', recalcular));
  ['fIvaT', 'chkAutoret', 'chkGranC', 'chkResp'].forEach(id => $(id).addEventListener('change', recalcular));
  $('fTrib').addEventListener('change', () => { tocado = true; recalcular(); });
  $('fNit').addEventListener('change', alLeerNit);
  ['fConcepto', 'fBenef'].forEach(id => $(id).addEventListener('change', () => { if (!tocado) { $('fTrib').value = Impuestos.sugerirConcepto($('fConcepto').value + ' ' + $('fBenef').value); recalcular(); } }));
  $('fIvaV').addEventListener('change', () => { if (num($('fIvaV').value)) $('chkResp').checked = true; recalcular(); });
  $('cProv').addEventListener('click', e => { const ch = e.target.closest('.chip'); if (!ch) return; chips('cProv', ch.dataset.v);
    if (ch.dataset.v === 'PJ') $('chkResp').checked = true; recalcular(); });
  return { abrir, leer, recalcular, alLeerNit, recordarProveedor, calcularMov };
})();
window.Trib = Trib;

// ---------------- Planilla de legalización ----------------
const TIPO_PLA = { 'Caja menor': 'caja', Operacional: 'oper' };
let plaSel = new Set();
async function formatoGuardado(tipo) { return await dbGet('config', 'formato-' + tipo); }
async function pintarFormato() {
  const tipo = TIPO_PLA[chips('cPlaTipo')], f = await formatoGuardado(tipo);
  $('plaFormato').textContent = f ? 'Formato: hoja "' + f.hoja + '" (cargado ' + f.fecha + '). Encabezado, responsable y pie se toman de ahí.'
    : 'Falta el formato. Carga una vez tu archivo de ' + chips('cPlaTipo').toLowerCase() + ' (.xlsx); uso la hoja más reciente.';
  $('btnPlaFormato').textContent = f ? '📂 Cambiar archivo de formatos' : '📂 Cargar archivo de formatos (.xlsx)';
  $('plaCaja').classList.toggle('oculto', tipo !== 'caja'); $('plaOper').classList.toggle('oculto', tipo !== 'oper');
  if (tipo === 'caja' && !$('plaUltimo').value && f && f.fechaHoja) $('plaUltimo').value = f.fechaHoja;
}
function gastosPla() { return ordenar(porCobrar(chips('cPlaTipo'))).reverse(); }
function pintarPla() {
  const lista = gastosPla();
  $('plaLista').innerHTML = lista.length ? lista.map(m => {
    const t = Trib.calcularMov(m);
    return '<div class="mov imp"><label class="check izq"><input type="checkbox" data-pla="' + m.id + '"' + (plaSel.has(m.id) ? ' checked' : '') + '><div class="izq"><div>' +
      esc(m.concepto || m.beneficiario || 'Gasto') + '</div><div class="mut">' + m.fecha + ' · ' + (m.centroCosto ? 'CC ' + esc(m.centroCosto) : '<b style="color:#e8a33d">sin centro de costo</b>') +
      (t.neto !== m.valor ? ' · neto ' + money(t.neto) : '') + '</div></div></label><div class="movDer"><b>' + money(m.valor) + '</b>' + botonEditar(m.id) + '</div></div>';
  }).join('') : '<p class="mut">No hay gastos por cobrar de ' + chips('cPlaTipo').toLowerCase() + '.</p>';
  const sel = lista.filter(m => plaSel.has(m.id)), calc = sel.map(Trib.calcularMov);
  const suma = k => calc.reduce((s, t) => s + t[k], 0);
  $('plaTotales').innerHTML = sel.length ? '<table><tr><td>' + sel.length + ' gastos · facturas</td><td class="v">' + money(sel.reduce((s, m) => s + m.valor, 0)) + '</td></tr>' +
    (suma('rteFte') + suma('reteIva') + suma('reteIca') ? '<tr><td>Retenciones</td><td class="v">−' + money(suma('rteFte') + suma('reteIva') + suma('reteIca')) + '</td></tr>' : '') +
    '<tr><td><b>Total planilla</b></td><td class="v"><b>' + money(suma('neto')) + '</b></td></tr></table>' : '';
  const sinCC = sel.filter(m => !m.centroCosto).length, sinNit = sel.filter(m => !m.nit).length, sinBen = sel.filter(m => !m.beneficiario).length;
  $('plaAvisos').innerHTML = [sinCC && '⚠️ ' + sinCC + ' sin centro de costo', sinBen && '⚠️ ' + sinBen + ' sin proveedor / beneficiario', sinNit && 'ℹ️ ' + sinNit + ' sin NIT o C.C.']
    .filter(Boolean).map(t => '<p class="aviso">' + t + '</p>').join('');
}
async function abrirPlanilla() {
  const sub = chips('filtroSub'); if (sub) chips('cPlaTipo', sub);
  if (!$('plaFecha').value) $('plaFecha').value = hoy();
  if (chips('cPlaTipo') === 'Operacional' && !num($('plaAnticipos').value)) { const a = fondo('Operacional').anticiposPend; if (a) $('plaAnticipos').value = a.toLocaleString('es-CO'); }
  plaSel = new Set(seleccion.size ? [...seleccion] : gastosPla().map(m => m.id));
  $('hojaPla').classList.remove('oculto'); await pintarFormato(); pintarPla();
}
$('btnPlanilla').onclick = abrirPlanilla;
$('btnCerrarPla').onclick = () => $('hojaPla').classList.add('oculto');
$('hojaPla').onclick = e => { if (e.target.id === 'hojaPla') $('hojaPla').classList.add('oculto'); };
$('cPlaTipo').addEventListener('click', async e => { const ch = e.target.closest('.chip'); if (!ch) return; chips('cPlaTipo', ch.dataset.v);
  plaSel = new Set(gastosPla().map(m => m.id)); $('plaUltimo').value = ''; await pintarFormato(); pintarPla(); });
$('plaLista').addEventListener('change', e => { const c = e.target.closest('[data-pla]'); if (!c) return; c.checked ? plaSel.add(c.dataset.pla) : plaSel.delete(c.dataset.pla); pintarPla(); });
$('plaAnticipos').addEventListener('input', e => { const v = num(e.target.value); e.target.value = v ? v.toLocaleString('es-CO') : ''; });
// Al editar un gasto desde la planilla, la lista se refresca cuando se cierra la hoja del gasto.
new MutationObserver(() => { if ($('hoja').classList.contains('oculto') && !$('hojaPla').classList.contains('oculto')) pintarPla(); })
  .observe($('hoja'), { attributes: true, attributeFilter: ['class'] });

$('btnPlaFormato').onclick = () => $('filePlaFormato').click();
$('filePlaFormato').onchange = async e => {
  const f = e.target.files[0]; e.target.value = ''; if (!f) return;
  const tipo = TIPO_PLA[chips('cPlaTipo')];
  $('plaFormato').textContent = 'Leyendo el archivo…';
  try {
    await cargarExcelJS();
    const r = await Legalizacion.extraerFormato(await f.arrayBuffer(), tipo);
    // Fecha de la hoja (caja menor C4) como sugerencia de "último reembolso".
    let fechaHoja = '';
    try { const wb = new ExcelJS.Workbook(); await wb.xlsx.load(r.buffer); const v = wb.worksheets[0].getCell('C4').value;
      if (v instanceof Date) fechaHoja = v.toISOString().slice(0, 10); } catch (err) {}
    await dbPut('config', { k: 'formato-' + tipo, buffer: r.buffer, hoja: r.hoja, fecha: hoy(), fechaHoja });
    $('plaUltimo').value = ''; await pintarFormato(); toast('Formato guardado: ' + r.hoja);
  } catch (err) { $('plaFormato').textContent = '❌ ' + err.message; }
};
function cargarExcelJS() {
  if (window.ExcelJS) return Promise.resolve();
  return new Promise((ok, mal) => { const s = document.createElement('script'); s.src = 'exceljs.min.js'; s.onload = ok; s.onerror = () => mal(new Error('No pude cargar el generador de Excel')); document.head.appendChild(s); });
}
$('btnPlaGenerar').onclick = async () => {
  const tipo = TIPO_PLA[chips('cPlaTipo')], sel = gastosPla().filter(m => plaSel.has(m.id));
  if (!sel.length) return toast('Marca al menos un gasto');
  if (sel.some(m => !m.centroCosto)) return toast('Hay gastos sin centro de costo: edítalos con ✏️');
  const f = await formatoGuardado(tipo); if (!f) return toast('Primero carga el archivo de formatos');
  const b = $('btnPlaGenerar'); b.disabled = true; b.textContent = 'Generando…';
  try {
    await cargarExcelJS();
    const gastos = sel.slice().sort((a, b) => a.fecha.localeCompare(b.fecha)).map(m => ({
      fecha: m.fecha, beneficiario: m.beneficiario || m.concepto, nit: m.nit, concepto: m.concepto || m.beneficiario, centroCosto: m.centroCosto, placa: m.placa, imp: Trib.calcularMov(m) }));
    const r = await Legalizacion.generar(f.buffer, { tipo, fecha: $('plaFecha').value || hoy(), fechaUltimo: $('plaUltimo').value,
      anticipos: num($('plaAnticipos').value), justificacion: $('plaJustif').value.trim(), gastos });
    const nombre = (tipo === 'caja' ? 'Reembolso caja menor ' : 'Reembolso operacionales ') + ($('plaFecha').value || hoy()) + '.xlsx';
    await compartirArchivo(new Blob([r.buffer], { type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet' }), nombre,
      'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet');
    toast('Planilla lista: ' + r.filas + ' gastos · ' + money(r.total));
  } catch (err) { toast('No se pudo generar: ' + err.message); }
  b.disabled = false; b.textContent = '📄 Generar Excel';
};
