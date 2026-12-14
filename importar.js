// Importar movimientos desde pantallazos del banco (Bancolombia, Nequi) o de Apple Pay / Wallet.
// Saca varios movimientos por imagen, marca los que ya están registrados y agrega los que faltan
// como "Sin clasificar" en "Por revisar", para clasificarlos después editando cada uno.
'use strict';
let IMPORTADOS = [];

function abrirImportar() {
  IMPORTADOS = []; $('impLista').innerHTML = ''; $('impTexto').value = '';
  $('impEstado').classList.add('oculto'); $('btnImpGuardar').classList.add('oculto');
  $('hojaImp').classList.remove('oculto');
}
$('btnImportar').onclick = abrirImportar;
$('btnCerrarImp').onclick = () => $('hojaImp').classList.add('oculto');
$('hojaImp').onclick = e => { if (e.target.id === 'hojaImp') $('hojaImp').classList.add('oculto'); };
$('iCuenta').addEventListener('click', e => { const c = e.target.closest('.chip'); if (!c) return; chips('iCuenta', c.dataset.v); marcarRegistrados(); pintarImportados(); });

function estado(t) { const e = $('impEstado'); e.textContent = t; e.classList.remove('oculto'); }

// ¿Ya está registrado? Mismo valor, misma clase (gasto/ingreso) y fecha a máximo 2 días, en la cuenta elegida.
function yaRegistrado(x, cuenta, tomados) {
  return MOVS.find(m => !tomados.has(m.id) && m.valor === x.valor && m.tipo === x.tipo &&
    (m.cuenta === cuenta || m.cuentaDestino === cuenta) && Math.abs((new Date(m.fecha) - new Date(x.fecha)) / 864e5) <= 2);
}
function marcarRegistrados() {
  const cuenta = chips('iCuenta'), tomados = new Set();
  IMPORTADOS.forEach(x => {
    const m = yaRegistrado(x, cuenta, tomados), antes = x.regId;
    x.registrado = m ? (m.concepto || m.beneficiario || m.grupo || 'registrado') + ' · ' + m.fecha : '';
    x.regId = m ? m.id : '';
    if (m) tomados.add(m.id);
    if (!x.tocado || (m && !antes)) x.marcado = !m; // recién registrado (p. ej. desde ✏️): se desmarca
  });
}
function agregarTexto(texto) {
  const nuevos = leerMovimientos(texto, hoy());
  // Evita duplicados entre pantallazos que se solapan.
  nuevos.forEach(n => { if (!IMPORTADOS.some(x => x.valor === n.valor && x.fecha === n.fecha && x.descripcion === n.descripcion)) IMPORTADOS.push({ id: nuevoId(), ...n }); });
  marcarRegistrados(); pintarImportados();
  return nuevos.length;
}
function pintarImportados() {
  const n = IMPORTADOS.filter(x => x.marcado).length;
  $('impLista').innerHTML = IMPORTADOS.length ? '<div class="card">' + IMPORTADOS.map(x =>
    '<label class="imp"><input type="checkbox" data-imp="' + x.id + '"' + (x.marcado ? ' checked' : '') + '><div class="izq"><div>' + esc(x.descripcion) +
    (x.registrado ? '<span class="etq">ya registrado</span>' : '') + '</div><div class="mut">' + x.fecha + (x.fechaSegura ? '' : ' (fecha supuesta)') + ' · ' + x.tipo +
    (x.registrado ? ' · ' + esc(x.registrado) : '') + '</div></div><div class="movDer"><b class="' + (x.tipo === 'Ingreso' ? 'verde' : '') + '">' + (x.tipo === 'Ingreso' ? '+' : '−') + money(x.valor).replace('−', '') + '</b>' +
    (x.regId ? botonEditar(x.regId) : '<button class="editar" data-impedit="' + x.id + '" aria-label="Completar y guardar">✏️</button>') + '</div></label>').join('') + '</div>' : '';
  $('btnImpGuardar').textContent = 'Agregar ' + n + ' movimiento(s) a ' + chips('iCuenta');
  $('btnImpGuardar').classList.toggle('oculto', !n);
}
$('impLista').onchange = e => {
  const x = IMPORTADOS.find(i => i.id === e.target.dataset.imp); if (!x) return;
  x.marcado = e.target.checked; x.tocado = true; pintarImportados();
};

$('btnImpFotos').onclick = () => $('fileImp').click();
$('btnImpCamara').onclick = () => $('fileImpCam').click();
$('fileImpCam').onchange = e => $('fileImp').onchange(e);
// ✏️ en una fila nueva: abre el formulario completo con lo leído; al guardar, la fila pasa a "ya registrado".
$('impLista').addEventListener('click', e => {
  const b = e.target.closest('[data-impedit]'); if (!b) return;
  e.preventDefault(); e.stopPropagation();
  const x = IMPORTADOS.find(i => i.id === b.dataset.impedit); if (!x) return;
  abrirHoja({ tipo: x.tipo, valor: x.valor, concepto: x.descripcion, fecha: x.fecha, cuenta: chips('iCuenta'), grupo: '' });
}, true);
$('btnImpManual').onclick = () => abrirHoja({ tipo: 'Gasto', cuenta: chips('iCuenta'), fecha: hoy() });
// Cada vez que la app se repinta (p. ej. tras guardar desde ✏️) se vuelve a revisar qué ya está registrado.
const pintarAntesImp = pintar;
pintar = function () { const r = pintarAntesImp.apply(this, arguments);
  if (!$('hojaImp').classList.contains('oculto') && IMPORTADOS.length) { marcarRegistrados(); pintarImportados(); } return r; };
$('fileImp').onchange = async e => {
  const files = [...e.target.files]; e.target.value = ''; if (!files.length) return;
  let total = 0;
  for (let i = 0; i < files.length; i++) {
    estado('⏳ Leyendo pantallazo ' + (i + 1) + ' de ' + files.length + '…');
    try {
      const texto = await leerFoto(await comprimir(files[i], 2400), m => estado('⏳ Pantallazo ' + (i + 1) + ' de ' + files.length + ': ' + textoAvance(m)));
      $('impTexto').value += ($('impTexto').value ? '\n' : '') + texto;
      total += agregarTexto(texto);
    } catch (err) { estado('No se pudo leer el pantallazo ' + (i + 1) + ': ' + err.message); return; }
  }
  estado(total ? '✓ Encontré ' + total + ' movimiento(s). Revisa y marca los que quieres agregar.' : 'No encontré movimientos. Pega el texto abajo para revisarlo.');
};
$('btnImpPegar').onclick = async () => {
  try {
    const t = await navigator.clipboard.readText();
    if (!t || !t.trim()) return toast('El portapapeles está vacío. Corre el Atajo primero.');
    $('impTexto').value = t; const n = agregarTexto(t);
    estado(n ? '✓ Encontré ' + n + ' movimiento(s).' : 'No encontré movimientos en el texto.');
  } catch (err) { $('impTexto').closest('details').open = true; toast('No pude leer el portapapeles: pega el texto abajo'); }
};
$('btnImpLeer').onclick = () => {
  IMPORTADOS = []; const n = agregarTexto($('impTexto').value);
  estado(n ? '✓ Encontré ' + n + ' movimiento(s).' : 'No encontré movimientos en el texto.');
};
$('btnImpGuardar').onclick = async () => {
  const cuenta = chips('iCuenta'), ahora = new Date().toISOString(); let n = 0;
  for (const x of IMPORTADOS.filter(i => i.marcado)) {
    await dbPut('movs', { id: nuevoId(), tipo: x.tipo, valor: x.valor, concepto: x.descripcion, fecha: x.fecha, grupo: '', cuenta, cuentaDestino: '',
      estado: '', revisar: true, origen: 'importado', creado: ahora, modificado: ahora, sincronizado: false });
    n++;
  }
  $('hojaImp').classList.add('oculto'); await cargar(); pintar();
  toast(n + ' movimiento(s) agregado(s). Clasifícalos en "Por revisar" (✏️).'); sincronizar();
};
