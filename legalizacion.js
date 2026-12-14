// Genera la planilla de legalización (una sola hoja, solo el reembolso a presentar) en el formato de Ismocol,
// copiando encabezado, logo, pie y estilos de la hoja más reciente del archivo de formatos que el usuario cargó.
//   Caja menor: ICQ-GRAL-F-049 · Operacional: ICA-GRAL-F-052
// Funciona en el navegador (window.ExcelJS) y en node (require('exceljs')) para pruebas.
(function (raiz) {
  const EJ = () => raiz.ExcelJS || (typeof require !== 'undefined' ? require('exceljs') : null);
  const CODIGO = { caja: 'ICQ-GRAL-F-049', oper: 'ICA-GRAL-F-052' };

  // Centros de costo conocidos (de las planillas) con su rótulo de sección en caja menor.
  const CENTROS = [
    { c: 'ECM-150301', r: 'EQUIPO FRANK300 - TORRE 1' },
    { c: 'EX-150301', r: 'EQUIPO COOPER LTO 750 - TORRE 2' },
    { c: 'EAS-150301', r: 'EQUIPO HIDECO H35 - TORRE 3' },
    { c: 'EAT-150301', r: 'EQUIPO IDECO H37 - TORRE 4' },
    { c: 'EAB-150301', r: 'EQUIPO CABOT - TORRE 5' },
    { c: 'ECN-150301', r: 'EQUIPO SERVICE KING775 - TORRE 6' },
    { c: '091-150301', r: 'EQUIPO FRANK2 - TORRE 7' },
    { c: '094-150301', r: 'EQUIPO TAYLOR BIG T - TORRE 8' },
    { c: 'EP-1502G10', r: 'C.C. CAD19 - RECOBRO ECOPETROL (LINEA BASE AMBIENTAL)' },
    { c: 'EP-1502G16', r: 'COSTO ISMOCOL S.A. - CAMPO BASE' },
    { c: 'EP-1502G99', r: 'COSTO ISMOCOL S.A.' }
  ];
  const rotulo = c => (CENTROS.find(x => x.c === c) || {}).r || ('CENTRO DE COSTO ' + (c || 'SIN ASIGNAR'));

  const texto = v => v == null ? '' : typeof v === 'object' ? (v.richText ? v.richText.map(t => t.text).join('') : v.result != null ? String(v.result) : v.text || '') : String(v);
  const tipoHoja = ws => { for (let r = 1; r <= 3; r++) for (let c = 1; c <= 12; c++) { const t = texto(ws.getCell(r, c).value);
    if (t.includes(CODIGO.caja)) return 'caja'; if (t.includes(CODIGO.oper)) return 'oper'; } return ''; };
  function buscar(ws, prueba, desde = 1, hasta = 80) {
    for (let r = desde; r <= hasta; r++) for (let c = 1; c <= 15; c++) if (prueba(texto(ws.getCell(r, c).value).trim().toUpperCase(), c)) return { r, c };
    return null;
  }

  // Del libro completo deja solo la hoja más reciente del tipo pedido (la última en el orden de pestañas).
  // En caja menor prefiere la hoja de TORRES porque trae los rótulos de sección.
  async function extraerFormato(buffer, tipo) {
    const wb = new (EJ().Workbook)(); await wb.xlsx.load(buffer);
    const hojas = wb.worksheets.filter(ws => tipoHoja(ws) === tipo);
    if (!hojas.length) throw new Error('El archivo no tiene hojas del formato ' + CODIGO[tipo]);
    const elegida = (tipo === 'caja' && hojas.filter(h => /TORRE/i.test(h.name)).pop()) || hojas[hojas.length - 1];
    wb.worksheets.filter(ws => ws !== elegida).forEach(ws => wb.removeWorksheet(ws.id));
    return { buffer: await wb.xlsx.writeBuffer(), hoja: elegida.name };
  }

  const clon = o => o ? JSON.parse(JSON.stringify(o)) : o;
  function copiarFila(src, rs, dst, rd, conValores, ultimaCol) {
    const f = src.getRow(rs), g = dst.getRow(rd);
    if (f.height) g.height = f.height;
    for (let c = 1; c <= ultimaCol; c++) {
      const a = src.getCell(rs, c), b = dst.getCell(rd, c);
      b.style = clon(a.style) || {};
      if (conValores && a.value != null && !a.isMerged || conValores && a.isMerged && a.master === a) b.value = clon(a.value);
    }
  }
  function copiarUniones(src, dst, r1, r2, desplaz) {
    const uniones = (src.model.merges || []);
    uniones.forEach(m => {
      const [a, b] = m.split(':'), fa = +a.replace(/\D/g, ''), fb = +b.replace(/\D/g, '');
      if (fa >= r1 && fb <= r2) dst.mergeCells(a.replace(/\d+/, fa + desplaz) + ':' + b.replace(/\d+/, fb + desplaz));
    });
  }
  const aMayus = s => String(s || '').toUpperCase();
  const numNit = n => { const d = String(n || '').split('-')[0].replace(/\D/g, ''); return d ? +d : ''; };
  const MESES = ['ENERO', 'FEBRERO', 'MARZO', 'ABRIL', 'MAYO', 'JUNIO', 'JULIO', 'AGOSTO', 'SEPTIEMBRE', 'OCTUBRE', 'NOVIEMBRE', 'DICIEMBRE'];
  const fechaUTC = f => { const [y, m, d] = f.split('-').map(Number); return new Date(Date.UTC(y, m - 1, d)); };

  // Líneas de la planilla para un gasto: la línea del gasto y, debajo, IVA y retenciones (negativas).
  // g: { fecha, beneficiario, nit, concepto, centroCosto, placa, imp: resultado de Impuestos.calcular }
  function lineas(g, conCodigoEnConcepto) {
    const imp = g.imp, ref = conCodigoEnConcepto && g.centroCosto ? ' (' + g.centroCosto.replace(/-/g, '') + ')' : '';
    const concepto = aMayus(g.concepto) + (g.placa ? ' ' + aMayus(g.placa) : '') + ref;
    const out = [{ clase: 'gasto', concepto, valor: imp.iva > 0 ? imp.base : imp.total }];
    if (imp.iva > 0) out.push({ clase: 'iva', concepto: 'IVA ' + imp.ivaTarifa + '%', valor: imp.iva });
    if (imp.rteFte) out.push({ clase: 'rte', concepto: 'RTE FTE ' + String(imp.tasaFte).replace('.', ',') + '%', tasa: imp.tasaFte, base: imp.base, valor: -imp.rteFte });
    if (imp.reteIva) out.push({ clase: 'reteiva', concepto: 'RTE IVA 15%', valor: -imp.reteIva });
    if (imp.reteIca) out.push({ clase: 'ica', concepto: 'RTE ICA ' + String(imp.icaTarifa).replace('.', ',') + '%', tasa: imp.icaTarifa, base: imp.base, valor: -imp.reteIca });
    return out;
  }
  // Fórmula para que contabilidad vea el cálculo: si la base es la celda del gasto, referencia; si no, el número.
  function formula(l, filaGasto, filaIva, valorGasto, col) {
    if (l.clase === 'reteiva') return { formula: '-ROUND(' + col + filaIva + '*15%,0)', result: l.valor };
    if (l.clase === 'rte' || l.clase === 'ica') {
      const b = l.base === valorGasto ? col + filaGasto : l.base;
      return { formula: '-ROUND(' + b + '*' + String(l.tasa) + '%,0)', result: l.valor };
    }
    return l.valor;
  }

  // datos: { tipo:'caja'|'oper', fecha:'AAAA-MM-DD', fechaUltimo, anticipos, justificacion, gastos:[...] }
  async function generar(formatoBuffer, datos) {
    const E = EJ(), wb = new E.Workbook(); await wb.xlsx.load(formatoBuffer);
    const src = wb.worksheets[0], tipo = tipoHoja(src);
    if (tipo !== datos.tipo) throw new Error('El formato guardado no es de ' + (datos.tipo === 'caja' ? 'caja menor' : 'operacionales'));
    const nombre = (datos.tipo === 'caja' ? 'CAJA ' : 'F-052 ') + datos.fecha;
    const dst = wb.addWorksheet(nombre.slice(0, 31) + ' ', { properties: clon(src.properties), pageSetup: clon(src.pageSetup), views: clon(src.views) });
    const ultimaCol = datos.tipo === 'caja' ? 9 : 15;
    for (let c = 1; c <= Math.max(ultimaCol, 15); c++) { const w = src.getColumn(c).width; if (w) dst.getColumn(c).width = w; }
    const r = datos.tipo === 'caja' ? await cajaMenor(src, dst, datos, ultimaCol) : await operacional(src, dst, datos, ultimaCol);
    // Logo y demás imágenes del encabezado
    src.getImages().forEach(im => {
      const tl = im.range.tl; if (tl.nativeRow >= r.finEncabezado) return;
      const pos = { tl: { col: tl.col, row: tl.row } };
      if (im.range.br) pos.br = { col: im.range.br.col, row: im.range.br.row }; else if (im.range.ext) pos.ext = im.range.ext;
      dst.addImage(im.imageId, pos);
    });
    dst.pageSetup.printArea = 'A1:' + (datos.tipo === 'caja' ? 'H' : 'O') + r.ultimaFila;
    wb.removeWorksheet(src.id);
    return { buffer: await wb.xlsx.writeBuffer(), total: r.total, filas: r.filas };
  }

  async function cajaMenor(src, dst, d, uc) {
    const enc = buscar(src, t => t === 'BENEFICIARIO');
    const pie = buscar(src, t => t.startsWith('FONDO PERMANENTE'));
    if (!enc || !pie) throw new Error('No reconozco el formato de caja menor (encabezado o pie)');
    let finPie = pie.r; while (finPie < pie.r + 15 && buscar(src, () => true, finPie + 1, finPie + 1)) finPie++;
    const filaItem = buscar(src, (t, c) => c === 1 && /^\d+$/.test(t), enc.r + 1, pie.r - 1) || { r: enc.r + 2 };
    const filaRot = buscar(src, (t, c) => c === 2 && t.startsWith('EQUIPO'), enc.r + 1, pie.r - 1) || { r: enc.r + 1 };
    for (let r = 1; r <= enc.r; r++) copiarFila(src, r, dst, r, true, uc);
    copiarUniones(src, dst, 1, enc.r, 0);
    dst.getCell('C4').value = fechaUTC(d.fecha);
    if (d.fechaUltimo) dst.getCell('E4').value = fechaUTC(d.fechaUltimo);
    else { const c4 = src.getCell('C4').value; if (c4 instanceof Date) dst.getCell('E4').value = c4; }

    // Secciones por centro de costo, en el orden de la lista conocida y luego los demás.
    const orden = c => { const i = CENTROS.findIndex(x => x.c === c); return i < 0 ? 99 : i; };
    const grupos = {}; d.gastos.forEach(g => (grupos[g.centroCosto || ''] = grupos[g.centroCosto || ''] || []).push(g));
    const codigos = Object.keys(grupos).sort((a, b) => orden(a) - orden(b) || a.localeCompare(b));
    let fila = enc.r + 1, n = 0; const subtotales = [];
    for (const cod of codigos) {
      copiarFila(src, filaRot.r, dst, fila, false, uc);
      dst.mergeCells('B' + fila + ':H' + fila); dst.getCell('B' + fila).value = rotulo(cod) + (cod && !rotulo(cod).includes(cod) ? '  (' + cod + ')' : '');
      fila++; const ini = fila; let num = 0;
      for (const g of grupos[cod]) {
        let fGasto = 0, fIva = 0, vGasto = 0;
        for (const l of lineas(g, false)) {
          copiarFila(src, filaItem.r, dst, fila, false, uc);
          dst.mergeCells('B' + fila + ':C' + fila); dst.mergeCells('E' + fila + ':F' + fila);
          if (l.clase === 'gasto') { dst.getCell('A' + fila).value = ++num; fGasto = fila; vGasto = l.valor; n++; }
          if (l.clase === 'iva') fIva = fila;
          dst.getCell('B' + fila).value = aMayus(g.beneficiario);
          dst.getCell('D' + fila).value = numNit(g.nit);
          dst.getCell('E' + fila).value = cod;
          dst.getCell('G' + fila).value = l.concepto;
          dst.getCell('H' + fila).value = formula(l, fGasto, fIva, vGasto, 'H');
          fila++;
        }
      }
      const tot = d.gastos.filter(g => (g.centroCosto || '') === cod).reduce((s, g) => s + lineas(g).reduce((t, l) => t + l.valor, 0), 0);
      dst.getCell('I' + (fila - 1)).value = { formula: 'SUM(H' + ini + ':H' + (fila - 1) + ')', result: tot };
      dst.getCell('I' + (fila - 1)).numFmt = '#,##0';
      subtotales.push({ celda: 'I' + (fila - 1), tot });
    }
    // Pie: se copia tal cual y se reescriben las fórmulas con las filas nuevas.
    const desp = fila - pie.r;
    for (let r = pie.r; r <= finPie; r++) copiarFila(src, r, dst, r + desp, true, 8);
    copiarUniones(src, dst, pie.r, finPie, desp);
    const total = subtotales.reduce((s, x) => s + x.tot, 0);
    const fFondo = fila, fLeg = buscar(dst, t => t.startsWith('VALOR A LEGALIZAR'), fila, fila + 10).r;
    const fVales = buscar(dst, t => t.startsWith('MENOS VALES'), fila, fila + 10).r, fEfec = buscar(dst, t => t.startsWith('MENOS EFECTIVO'), fila, fila + 10).r;
    const fTot = buscar(dst, t => t.startsWith('VALOR REEMBOLSO'), fila, fila + 10).r;
    dst.getCell('I' + fTot).value = { formula: subtotales.map(x => x.celda).join('+') || '0', result: total };
    dst.getCell('H' + fTot).value = { formula: 'I' + fTot, result: total };
    dst.getCell('D' + fLeg).value = { formula: 'H' + fTot, result: total };
    dst.getCell('D' + fEfec).value = { formula: 'D' + fFondo + '-D' + fLeg + '-D' + fVales, result: (+texto(src.getCell('D' + pie.r).value) || 0) - total };
    ['J', 'K'].forEach(c => { for (let r = fila; r <= finPie + desp; r++) dst.getCell(c + r).value = null; });
    return { finEncabezado: enc.r, ultimaFila: finPie + desp, total, filas: n };
  }

  async function operacional(src, dst, d, uc) {
    const enc = buscar(src, (t, c) => c === 1 && t === 'FECHA');
    const pie = buscar(src, t => t === 'TOTAL GASTOS');
    if (!enc || !pie) throw new Error('No reconozco el formato de operacionales (encabezado o pie)');
    const finEnc = enc.r + 1; let finPie = pie.r; while (finPie < pie.r + 15 && buscar(src, () => true, finPie + 1, finPie + 1)) finPie++;
    for (let r = 1; r <= finEnc; r++) copiarFila(src, r, dst, r, true, uc);
    copiarUniones(src, dst, 1, finEnc, 0);
    const f = fechaUTC(d.fecha);
    const cCiudad = buscar(dst, t => t.startsWith('CIUDAD Y FECHA'), 1, finEnc);
    const lugar = (texto(src.getCell(cCiudad.r + 1, cCiudad.c).value).split('-')[0] || 'PUERTO BOYACA ').trim();
    dst.getCell(cCiudad.r + 1, cCiudad.c).value = lugar + ' - ' + MESES[f.getUTCMonth()] + ' ' + f.getUTCDate() + ' DE ' + f.getUTCFullYear();

    const lin = [];
    d.gastos.forEach(g => lineas(g, true).forEach(l => lin.push({ g, l })));
    const filasFormato = pie.r - (finEnc + 1);
    const nFilas = Math.max(filasFormato, lin.length);
    let fila = finEnc + 1, fGasto = 0, fIva = 0, vGasto = 0, n = 0;
    for (let i = 0; i < nFilas; i++, fila++) {
      copiarFila(src, finEnc + 1, dst, fila, false, uc);
      dst.mergeCells('D' + fila + ':E' + fila); dst.mergeCells('J' + fila + ':O' + fila);
      const x = lin[i]; if (!x) continue;
      const fe = fechaUTC(x.g.fecha);
      if (x.l.clase === 'gasto') { fGasto = fila; vGasto = x.l.valor; n++; }
      if (x.l.clase === 'iva') fIva = fila;
      dst.getCell('A' + fila).value = fe.getUTCDate(); dst.getCell('B' + fila).value = fe.getUTCMonth() + 1; dst.getCell('C' + fila).value = fe.getUTCFullYear() % 100;
      dst.getCell('D' + fila).value = aMayus(x.g.beneficiario);
      dst.getCell('F' + fila).value = numNit(x.g.nit);
      dst.getCell('G' + fila).value = x.l.concepto;
      dst.getCell('H' + fila).value = formula(x.l, fGasto, fIva, vGasto, 'H');
    }
    const desp = fila - pie.r;
    for (let r = pie.r; r <= finPie; r++) copiarFila(src, r, dst, r + desp, true, uc);
    copiarUniones(src, dst, pie.r, finPie, desp);
    const total = lin.reduce((s, x) => s + x.l.valor, 0), fT = pie.r + desp;
    dst.getCell('H' + fT).value = { formula: 'SUM(H' + (finEnc + 1) + ':H' + (fila - 1) + ')', result: total };
    dst.getCell('H' + (fT + 1)).value = +d.anticipos || 0;
    dst.getCell('H' + (fT + 2)).value = { formula: 'H' + fT + '-H' + (fT + 1), result: total - (+d.anticipos || 0) };
    const j = buscar(dst, t => t.startsWith('JUSTIFICACI'), fT, finPie + desp);
    if (j && d.justificacion) dst.getCell(j.r, j.c).value = 'JUSTIFICACIÓN:  ' + aMayus(d.justificacion);
    return { finEncabezado: finEnc, ultimaFila: finPie + desp, total, filas: n };
  }

  const api = { CENTROS, rotulo, extraerFormato, generar, lineas, tipoHoja };
  raiz.Legalizacion = api;
  if (typeof module !== 'undefined') module.exports = api;
})(typeof window !== 'undefined' ? window : globalThis);
