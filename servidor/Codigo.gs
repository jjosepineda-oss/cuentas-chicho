/**
 * Cuentas Chicho — servicio de sincronización (Google Apps Script).
 * Guarda una copia privada de los movimientos en una hoja de Google y los soportes en una carpeta de Drive.
 * Solo responde si la petición trae la clave correcta, que vive en las propiedades del script (no en el código).
 *
 * Instalación (una sola vez):
 *   1. Ejecuta la función `configurar` y acepta los permisos. Crea la hoja, la carpeta y la clave.
 *   2. Mira la clave en Ver > Registros (o en Configuración del proyecto > Propiedades del script: TOKEN).
 *   3. Implementar > Nueva implementación > Aplicación web: Ejecutar como "Yo", Acceso "Cualquier usuario".
 *   4. En la app: Ajustes > Sincronización: pega la URL /exec y la clave.
 */
var COLUMNAS = ['id', 'fecha', 'tipo', 'grupo', 'concepto', 'valor', 'cuenta', 'cuentaDestino', 'estado', 'fechaPago',
  'recurrenteId', 'revisar', 'tieneFoto', 'fotoUrl', 'creado', 'modificado', 'subgrupo', 'nit', 'numFactura', 'centroCosto', 'beneficiario', 'placa', 'trib'];

// Agrega al encabezado las columnas nuevas (siempre al final) sin tocar los datos existentes.
function asegurarEncabezado(h) {
  var actual = h.getRange(1, 1, 1, Math.max(1, h.getLastColumn())).getValues()[0];
  if (actual.length < COLUMNAS.length || actual[COLUMNAS.length - 1] !== COLUMNAS[COLUMNAS.length - 1]) {
    h.getRange(1, 1, 1, COLUMNAS.length).setValues([COLUMNAS]).setFontWeight('bold');
  }
}

function configurar() {
  var p = PropertiesService.getScriptProperties();
  if (!p.getProperty('HOJA_ID')) {
    var ss = SpreadsheetApp.create('Cuentas Chicho - Datos');
    var h = ss.getSheets()[0]; h.setName('Movimientos');
    h.getRange(1, 1, 1, COLUMNAS.length).setValues([COLUMNAS]).setFontWeight('bold');
    h.setFrozenRows(1);
    ss.insertSheet('Config').getRange(1, 1, 1, 2).setValues([['clave', 'valor']]);
    p.setProperty('HOJA_ID', ss.getId());
  }
  if (!p.getProperty('CARPETA_ID')) p.setProperty('CARPETA_ID', DriveApp.createFolder('Cuentas Chicho - Soportes').getId());
  if (!p.getProperty('TOKEN')) p.setProperty('TOKEN', Utilities.getUuid().replace(/-/g, '') + Utilities.getUuid().replace(/-/g, '').slice(0, 8));
  Logger.log('Hoja: https://docs.google.com/spreadsheets/d/' + p.getProperty('HOJA_ID'));
  Logger.log('CLAVE PARA LA APP: ' + p.getProperty('TOKEN'));
}

function responder(o) { return ContentService.createTextOutput(JSON.stringify(o)).setMimeType(ContentService.MimeType.JSON); }

function doGet(e) { // No devuelve datos; solo aprueba la conexión de un teléfono desde el enlace del correo.
  var q = (e && e.parameter) || {};
  if (q.aprobar) return aprobarVinculo(q.aprobar, q.c);
  return responder({ ok: true, servicio: 'cuentas-chicho' });
}

// ---- Conectar un teléfono sin copiar la clave ----
// 1) La app pide conectar → llega un correo al dueño de la cuenta con un enlace.
// 2) El dueño toca el enlace → la solicitud queda aprobada.
// 3) La app pregunta el estado y recibe la clave una sola vez. La solicitud vence en 15 minutos.
function correoDueno() {
  var e = '';
  try { e = Session.getEffectiveUser().getEmail(); } catch (err) {}
  if (!e) try { e = DriveApp.getFileById(PropertiesService.getScriptProperties().getProperty('HOJA_ID')).getOwner().getEmail(); } catch (err) {}
  return e;
}
function pedirVinculo(prueba) {
  try {
  if (prueba) return { ok: true, correo: !!correoDueno() };
  var cache = CacheService.getScriptCache(), n = Number(cache.get('vinc-n2') || 0);
  if (n >= 10) return { ok: false, error: 'Demasiadas solicitudes; intenta en una hora' };
  cache.put('vinc-n2', String(n + 1), 3600);
  var id = Utilities.getUuid(), c = Utilities.getUuid().replace(/-/g, ''), codigo = String(100000 + Math.floor(Math.random() * 900000));
  cache.put('vinc-' + id, JSON.stringify({ c: c, ok: false }), 900);
  cache.put('cod-' + codigo, id, 900);
  // El correo es opcional: si no hay permiso de enviar correos, se aprueba con el código desde el editor.
  try { enviarCorreoVinculo(id, c); } catch (err) {}
  return { ok: true, id: id, codigo: codigo };
  } catch (err) { return { ok: false, error: String(err.message || err) }; }
}
function enviarCorreoVinculo(id, c) {
  var url = ScriptApp.getService().getUrl() + '?aprobar=' + id + '&c=' + c;
  MailApp.sendEmail({ to: correoDueno(), subject: 'Cuentas Chicho: conectar tu teléfono',
    htmlBody: '<p>La app Cuentas Chicho pidió conectarse a tu hoja de Google.</p><p><a href="' + url + '" style="font-size:18px">✅ Sí, conectar mi teléfono</a></p>' +
      '<p>Si no fuiste tú, ignora este correo. El enlace vence en 15 minutos.</p>' });
}
// Aprobar desde el editor: escribe el código que muestra la app y ejecuta aprobarTelefono.
var CODIGO_A_APROBAR = '';
function aprobarTelefono() {
  var cache = CacheService.getScriptCache(), id = cache.get('cod-' + CODIGO_A_APROBAR);
  if (!id) { Logger.log('Código no encontrado o vencido: ' + CODIGO_A_APROBAR); return; }
  var v = JSON.parse(cache.get('vinc-' + id) || 'null'); if (!v) { Logger.log('Solicitud vencida'); return; }
  v.ok = true; cache.put('vinc-' + id, JSON.stringify(v), 900); cache.remove('cod-' + CODIGO_A_APROBAR);
  Logger.log('Teléfono aprobado. La app se conecta sola en unos segundos.');
}
function aprobarVinculo(id, c) {
  var cache = CacheService.getScriptCache(), v = JSON.parse(cache.get('vinc-' + id) || 'null');
  if (!v || v.c !== c) return HtmlService.createHtmlOutput('<h2 style="font-family:sans-serif">El enlace venció o no es válido. Vuelve a tocar "Conectar" en la app.</h2>');
  v.ok = true; cache.put('vinc-' + id, JSON.stringify(v), 900);
  return HtmlService.createHtmlOutput('<h2 style="font-family:sans-serif">✅ Listo. Vuelve a la app: ya quedó conectada.</h2>');
}
function estadoVinculo(id, p) {
  var cache = CacheService.getScriptCache(), v = JSON.parse(cache.get('vinc-' + id) || 'null');
  if (!v) return { ok: false, error: 'La solicitud venció; vuelve a tocar Conectar' };
  if (!v.ok) return { ok: true, aprobado: false };
  cache.remove('vinc-' + id);
  return { ok: true, aprobado: true, token: p.getProperty('TOKEN') };
}
// Ejecutar una vez en el editor para dar el permiso de enviar el correo de conexión.
function autorizarCorreo() { Logger.log('Correos disponibles hoy: ' + MailApp.getRemainingDailyQuota()); }

function doPost(e) {
  var p = PropertiesService.getScriptProperties();
  var datos;
  try { datos = JSON.parse(e.postData.contents); } catch (err) { return responder({ ok: false, error: 'Petición inválida' }); }
  if (datos.accion === 'vincular') return responder(pedirVinculo(datos.prueba === true));
  if (datos.accion === 'estadoVinculo') return responder(estadoVinculo(String(datos.id || ''), p));
  var token = p.getProperty('TOKEN');
  if (!token || datos.token !== token) { Utilities.sleep(800); return responder({ ok: false, error: 'Clave incorrecta' }); }
  var lock = LockService.getScriptLock();
  if (!lock.tryLock(20000)) return responder({ ok: false, error: 'Ocupado, intenta de nuevo' });
  try {
    var ss = SpreadsheetApp.openById(p.getProperty('HOJA_ID'));
    if (datos.accion === 'guardar') return responder(guardar(ss.getSheetByName('Movimientos'), datos.movs || [], datos.borrados || []));
    if (datos.accion === 'foto') return responder(guardarFoto(ss.getSheetByName('Movimientos'), datos, p.getProperty('CARPETA_ID')));
    if (datos.accion === 'config') { ss.getSheetByName('Config').getRange(2, 1, 1, 2).setValues([['app', JSON.stringify(datos.config || {})]]); return responder({ ok: true }); }
    if (datos.accion === 'todo') return responder(todo(ss));
    if (datos.accion === 'ocr') return responder(leerTexto(datos));
    return responder({ ok: false, error: 'Acción desconocida' });
  } catch (err) {
    return responder({ ok: false, error: String(err.message || err) });
  } finally { lock.releaseLock(); }
}

function indicePorId(h) {
  var n = h.getLastRow(), mapa = {};
  if (n < 2) return mapa;
  var ids = h.getRange(2, 1, n - 1, 1).getValues();
  for (var i = 0; i < ids.length; i++) mapa[ids[i][0]] = i + 2;
  return mapa;
}

function guardar(h, movs, borrados) {
  asegurarEncabezado(h);
  var mapa = indicePorId(h), nuevas = [], fotoCol = COLUMNAS.indexOf('fotoUrl') + 1;
  movs.forEach(function (m) {
    var fila = COLUMNAS.map(function (c) {
      var v = m[c];
      if (v === undefined || v === null) return '';
      if (typeof v === 'boolean') return v ? 'sí' : '';
      if (typeof v === 'object') return JSON.stringify(v);
      if (typeof v === 'string' && /^[=+\-@]/.test(v)) return "'" + v; // evita que un texto se ejecute como fórmula
      return v;
    });
    var r = mapa[m.id];
    if (r) { fila[fotoCol - 1] = h.getRange(r, fotoCol).getValue(); h.getRange(r, 1, 1, COLUMNAS.length).setValues([fila]); }
    else nuevas.push(fila);
  });
  if (nuevas.length) h.getRange(h.getLastRow() + 1, 1, nuevas.length, COLUMNAS.length).setValues(nuevas);
  // Borrar de abajo hacia arriba para no correr los números de fila.
  var filas = borrados.map(function (id) { return mapa[id]; }).filter(Boolean).sort(function (a, b) { return b - a; });
  filas.forEach(function (r) { h.deleteRow(r); });
  return { ok: true, guardados: movs.length, borrados: filas.length };
}

function guardarFoto(h, d, carpetaId) {
  var m = /^data:(image\/[\w+]+);base64,(.+)$/.exec(d.data || '');
  if (!m) return { ok: false, error: 'Foto inválida' };
  var nombre = (d.fecha || '') + ' ' + String(d.concepto || 'soporte').replace(/[\\/:*?"<>|]/g, '').slice(0, 40) + ' ' + d.id + '.jpg';
  var carpeta = DriveApp.getFolderById(carpetaId);
  var viejos = carpeta.searchFiles('title contains "' + d.id + '"');
  while (viejos.hasNext()) viejos.next().setTrashed(true);
  var archivo = carpeta.createFile(Utilities.newBlob(Utilities.base64Decode(m[2]), m[1], nombre));
  var r = indicePorId(h)[d.id];
  if (r) h.getRange(r, COLUMNAS.indexOf('fotoUrl') + 1).setValue(archivo.getUrl());
  return { ok: true, url: archivo.getUrl() };
}

// Lee el texto de la foto con el reconocimiento de texto (OCR) de Google Drive, en tu propia cuenta.
// Crea un documento temporal, saca el texto y lo elimina. Requiere el servicio avanzado "Drive API" (v3).
function leerTexto(d) {
  var m = /^data:(image\/[\w+]+);base64,(.+)$/.exec(d.data || '');
  if (!m) return { ok: false, error: 'Foto inválida' };
  var blob = Utilities.newBlob(Utilities.base64Decode(m[2]), m[1], 'recibo.jpg');
  var doc = Drive.Files.create({ name: 'Cuentas Chicho - lectura temporal', mimeType: 'application/vnd.google-apps.document' }, blob, { ocrLanguage: 'es' });
  try {
    return { ok: true, texto: DocumentApp.openById(doc.id).getBody().getText() };
  } finally {
    try { Drive.Files.remove(doc.id); } catch (e) { DriveApp.getFileById(doc.id).setTrashed(true); }
  }
}

// Ejecuta esta función una vez desde el editor para autorizar la lectura de fotos.
function probarLectura() {
  Logger.log('Permisos OK: ' + (typeof DocumentApp.create === 'function') + ' / Drive: ' + (typeof Drive !== 'undefined'));
}

function todo(ss) {
  var h = ss.getSheetByName('Movimientos'); asegurarEncabezado(h); var n = h.getLastRow(), movs = [];
  if (n >= 2) h.getRange(2, 1, n - 1, COLUMNAS.length).getValues().forEach(function (f) {
    var m = {}; COLUMNAS.forEach(function (c, i) { m[c] = f[i]; });
    m.valor = Number(m.valor) || 0; m.revisar = m.revisar === 'sí'; m.tieneFoto = m.tieneFoto === 'sí';
    if (m.fecha instanceof Date) m.fecha = Utilities.formatDate(m.fecha, 'America/Bogota', 'yyyy-MM-dd');
    if (m.fechaPago instanceof Date) m.fechaPago = Utilities.formatDate(m.fechaPago, 'America/Bogota', 'yyyy-MM-dd');
    ['creado', 'modificado'].forEach(function (c) { if (m[c] instanceof Date) m[c] = m[c].toISOString(); });
    if (m.trib) { try { m.trib = JSON.parse(m.trib); } catch (e) { m.trib = null; } } else m.trib = null;
    delete m.fotoUrl; movs.push(m);
  });
  var c = ss.getSheetByName('Config').getRange(2, 2).getValue();
  return { ok: true, movs: movs, config: c ? JSON.parse(c) : null };
}

// Carga registros preparados en un archivo JSON privado de tu Drive (lo deja Claude) y luego lo manda a la papelera.
// Sincronizar la app los baja al teléfono.
function cargarDesdeDrive(fileId) {
  var p = PropertiesService.getScriptProperties(), h = SpreadsheetApp.openById(p.getProperty('HOJA_ID')).getSheetByName('Movimientos');
  var f = DriveApp.getFileById(fileId), movs = JSON.parse(f.getBlob().getDataAsString('UTF-8'));
  var r = guardar(h, movs, []);
  f.setTrashed(true);
  Logger.log('Cargados ' + movs.length + ' registros: ' + JSON.stringify(r));
}
function cargarExtracto15dic() { cargarDesdeDrive('1npKcKE7TNHzpuaXHjXZyaYeoHNcdWD3a'); }
