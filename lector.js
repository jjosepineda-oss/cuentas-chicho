// Lector de texto de recibos colombianos. Recibe el texto que extrae el iPhone
// (Atajo "Extraer texto de imagen") y propone valor, fecha, comercio, NIT y cuenta.
// Todo corre en el teléfono: nada sale a internet.
(function (raiz) {
  const MESES = { ene:1, feb:2, mar:3, abr:4, may:5, jun:6, jul:7, ago:8, sep:9, set:9, oct:10, nov:11, dic:12 };

  // Convierte "45.900", "45,900", "45.900,00", "$45900", "1.250.000" a número entero de pesos.
  function aPesos(s) {
    let t = String(s).replace(/[$\sCOP]/gi, '');
    if (!/\d/.test(t)) return null;
    // Si termina en separador + 2 dígitos y antes hay otro separador o más de 3 dígitos -> son centavos.
    const cent = t.match(/^(.*\d)[.,](\d{2})$/);
    if (cent && (/[.,]/.test(cent[1]) || cent[1].replace(/\D/g, '').length > 3)) t = cent[1];
    const n = parseInt(t.replace(/[.,]/g, ''), 10);
    return isFinite(n) ? n : null;
  }

  const RE_MONTO = /\$?\s?\d{1,3}(?:[.,]\d{3})+(?:[.,]\d{2})?(?!\d)|\$\s?\d{3,9}(?!\d)/g;

  function montos(linea) {
    const limpia = linea.replace(/NIT[^\n]*/i, '').replace(/\b\d{2}[\/-]\d{2}[\/-]\d{2,4}\b/g, '');
    return (limpia.match(RE_MONTO) || []).map(aPesos).filter(v => v && v >= 50);
  }

  function leerValor(lineas) {
    const clave = /(total\s*a\s*pagar|valor\s*total|neto\s*a\s*pagar|total\s*pagado|total\s*factura|total\s*venta|^\s*total\b|valor\s*(enviado|transferido|pagado)|monto|¿?cu[aá]nto\??)/i;
    const excluir = /sub\s*-?\s*total|total\s*(iva|impuesto|items?|art|unidades|descuento|ahorro)|base\s*gravable|cambio|efectivo\s*recibido|recibido/i;
    let candidatos = [];
    lineas.forEach((l, i) => {
      if (!clave.test(l) || excluir.test(l)) return;
      let v = montos(l);
      if (!v.length && lineas[i + 1]) v = montos(lineas[i + 1]);
      v.forEach(x => candidatos.push({ v: x, peso: /a\s*pagar|valor\s*total|neto|pagado|enviado|transferido/i.test(l) ? 2 : 1 }));
    });
    if (candidatos.length) {
      candidatos.sort((a, b) => b.peso - a.peso || b.v - a.v);
      return { valor: candidatos[0].v, seguro: true };
    }
    // Sin palabra clave: el monto más grande que no sea subtotal/cambio.
    const todos = lineas.filter(l => !excluir.test(l)).flatMap(montos);
    if (!todos.length) return { valor: null, seguro: false };
    return { valor: Math.max(...todos), seguro: false };
  }

  function dosDig(n) { return String(n).padStart(2, '0'); }
  function fechaValida(a, m, d) {
    if (a < 100) a += 2000;
    if (m < 1 || m > 12 || d < 1 || d > 31 || a < 2000 || a > 2100) return null;
    return a + '-' + dosDig(m) + '-' + dosDig(d);
  }

  function leerFecha(texto) {
    let m;
    if ((m = texto.match(/\b(20\d{2})[\/.-](\d{1,2})[\/.-](\d{1,2})\b/))) return fechaValida(+m[1], +m[2], +m[3]);
    if ((m = texto.match(/\b(\d{1,2})[\/.-](\d{1,2})[\/.-](\d{2,4})\b/))) return fechaValida(+m[3], +m[2], +m[1]); // dd/mm/aaaa (Colombia)
    if ((m = texto.match(/\b(\d{1,2})\s*(?:de\s*)?(ene|feb|mar|abr|may|jun|jul|ago|sept?|oct|nov|dic)[a-z]*\.?\s*(?:de\s*)?(\d{2,4})\b/i)))
      return fechaValida(+m[3], MESES[m[2].toLowerCase().slice(0, 3)] || MESES[m[2].toLowerCase()], +m[1]);
    return null;
  }

  function leerNit(texto) {
    const m = texto.match(/N\.?\s?I\.?\s?T\.?\s*[:.#]?\s*([\d.]{6,15}\s*-?\s*\d?)/i);
    return m ? m[1].replace(/\s/g, '') : '';
  }

  // IVA y subtotal discriminados en la factura.
  function leerIvaSubtotal(lineas) {
    let iva = 0, sub = 0;
    lineas.forEach((l, i) => {
      if (/rete|reten|r[eé]gimen|responsable|no responsable|base|excluid|exent/i.test(l)) return;
      if (/\bI\.?V\.?A\b/i.test(l)) {
        let v = montos(l.replace(/\d{1,2}(?:[.,]\d+)?\s?%/g, '')); if (!v.length && lineas[i + 1]) v = montos(lineas[i + 1]);
        if (v.length) iva = Math.max(iva, ...v);
      }
      if (/sub\s*-?\s*total|valor antes de iva|total antes de iva|base gravable|gravado/i.test(l) && !/iva\s*$/i.test(l)) {
        let v = montos(l); if (!v.length && lineas[i + 1]) v = montos(lineas[i + 1]);
        if (v.length) sub = Math.max(sub, ...v);
      }
    });
    return { iva, subtotal: sub };
  }

  // Número de factura: "Factura electrónica de venta No. FE-998", "Factura POS 12345", "No. Factura: SETP990001"
  function leerFactura(texto) {
    const lineas = texto.split('\n');
    for (const l of lineas) {
      if (!/factura|fact\.|tiquete|ticket|comprobante\s*n/i.test(l) || /resoluci|autoriza|rango|desde|hasta/i.test(l)) continue;
      const m = l.match(/(?:n[o°º]?\.?|n[uú]m(?:ero)?\.?|#|:)\s*([A-Z]{0,6}[- ]?\d{2,12})\b/i) || l.match(/\b((?:FE|FEV|FV|SETP|POS|FAC)[- ]?\d{2,12})\b/i);
      if (m) return m[1].replace(/\s+/g, '').toUpperCase();
    }
    const m = texto.match(/\b((?:FE|FEV|FV|SETP)[- ]?\d{3,12})\b/);
    return m ? m[1].replace(/\s+/g, '') : '';
  }

  function leerCuenta(texto) {
    if (/nequi/i.test(texto)) return 'Nequi';
    if (/bancolombia/i.test(texto)) return 'Bancolombia';
    return '';
  }

  // Nombre del proveedor / beneficiario. En comprobantes de transferencia o pago (Bancolombia, Nequi, Daviplata)
  // el nombre va después de una etiqueta ("Para", "Destinatario", "Pagaste a"...). Las frases de estado
  // ("¡Transferencia exitosa!", "Pago aprobado") nunca son nombre.
  const ESTADO = /exitos|aprobad|realizad|completad|\blisto\b|rechazad|pendiente|en proceso|^\W*(transferencia|env[ií]o|pago|compra|transacci[oó]n|comprobante|recibo|detalle|resumen)\b/i;
  const ETIQUETA = /^\s*(?:para|destinatario|nombre del destinatario|nombre del beneficiario|beneficiario|le enviaste a|enviaste a|enviado a|pagaste a|pago a|comercio|establecimiento|convenio|empresa|raz[oó]n social)\s*:?\s*(.*)$/i;
  const NO_NOMBRE = /^\s*(ahorros|corriente|cuenta|nequi|daviplata|bancolombia|banco|\*+\s*\d+|\d[\d\s*.-]*|\$.*|cop\b.*)\s*$/i;
  function leerComercio(lineas) {
    for (let i = 0; i < lineas.length; i++) {
      const m = lineas[i].match(ETIQUETA);
      if (!m) continue;
      const cand = [m[1], lineas[i + 1], lineas[i + 2]].map(x => (x || '').trim()).find(x => x.length >= 3 && /[a-záéíóúñ]{3}/i.test(x) && !NO_NOMBRE.test(x) && !ESTADO.test(x) && !ETIQUETA.test(x));
      if (cand) return cand.replace(/\s+/g, ' ').slice(0, 40);
    }
    const ruido = /nit|factura|fecha|hora|caja|cajero|tel|dir|calle|carrera|cra|cl\.?\s|régimen|regimen|resoluci|iva|www|http|@|\d{5,}|comprobante|recibo|tiquete|pos|valor|monto|costo|referencia|n[uú]mero|producto|origen|destino|tipo de|cuenta|\d{1,2}:\d{2}|\b\d{1,2}\s*(de\s*)?(ene|feb|mar|abr|may|jun|jul|ago|sep|oct|nov|dic)[a-z]*\b|^\W*$/i;
    const l = lineas.find(x => x.trim().length >= 3 && /[a-záéíóúñ]{3}/i.test(x) && !ruido.test(x) && !ESTADO.test(x) && !/[¡!]/.test(x) && !NO_NOMBRE.test(x));
    return l ? l.trim().replace(/\s+/g, ' ').slice(0, 40) : '';
  }
  const esTransferencia = t => /transferencia|env[ií]o (de dinero|exitoso)|enviaste|le enviaste|producto destino|transf\./i.test(t);

  function leerRecibo(texto) {
    const t = String(texto || '').replace(/\r/g, '');
    const lineas = t.split('\n').map(s => s.trim()).filter(Boolean);
    const v = leerValor(lineas);
    return {
      valor: v.valor,
      valorSeguro: v.seguro,
      fecha: leerFecha(t),
      comercio: leerComercio(lineas),
      nit: leerNit(t),
      factura: leerFactura(t),
      ...(() => { const x = leerIvaSubtotal(lineas); return { iva: x.iva, subtotal: x.subtotal }; })(),
      cuenta: leerCuenta(t),
      transferencia: esTransferencia(t),
      ingreso: /te\s*(envi|lleg|recib)|recibiste|abono\s*recibido|consignaci[oó]n\s*recibida/i.test(t)
    };
  }

  // ---------- Listas de movimientos (pantallazos de Bancolombia, Apple Pay / Wallet, Nequi) ----------
  const DIAS = ['domingo', 'lunes', 'martes', 'miércoles', 'jueves', 'viernes', 'sábado'];
  const sinTilde = s => s.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase();
  function isoDe(d) { return d.getFullYear() + '-' + dosDig(d.getMonth() + 1) + '-' + dosDig(d.getDate()); }
  // Fecha que aparece en una línea: absoluta o relativa (Hoy, Ayer, Hace 3 horas, martes).
  function fechaEnLinea(l, ref) {
    const t = sinTilde(l);
    if (/\bhoy\b|hace\s+\d+\s*(min|minutos?|horas?|h\b|segundos?)|ahora|justo ahora/.test(t)) return isoDe(ref);
    if (/\bayer\b/.test(t)) { const d = new Date(ref); d.setDate(d.getDate() - 1); return isoDe(d); }
    const abs = leerFecha(l);
    if (abs) return abs;
    // "12 dic" sin año → año de referencia (o el anterior si quedaría en el futuro)
    let m = t.match(/\b(\d{1,2})\s*(?:de\s*)?(ene|feb|mar|abr|may|jun|jul|ago|sep|set|oct|nov|dic)[a-z]*\.?(?!\s*(?:de\s*)?\d{2,4})/);
    if (m) {
      let a = ref.getFullYear(); const mm = MESES[m[2]];
      if (new Date(a, mm - 1, +m[1]) > ref) a--;
      return fechaValida(a, mm, +m[1]);
    }
    m = t.match(/\b(\d{1,2})\/(\d{1,2})\b(?!\/)/); // 12/12 sin año
    if (m && +m[2] <= 12) { let a = ref.getFullYear(); if (new Date(a, +m[2] - 1, +m[1]) > ref) a--; return fechaValida(a, +m[2], +m[1]); }
    for (let i = 0; i < 7; i++) {
      if (new RegExp('^\\s*' + sinTilde(DIAS[i]) + '\\b').test(t)) {
        const d = new Date(ref); let back = (d.getDay() - i + 7) % 7; if (back === 0) back = 7; d.setDate(d.getDate() - back); return isoDe(d);
      }
    }
    // Error típico del lector: "7/12/26" leído como "71/12/26" (día imposible): se prueba con el primer dígito.
    m = t.match(/^\s*(\d)(\d)\/(\d{1,2})\/(\d{2,4})\s*$/);
    if (m && +(m[1] + m[2]) > 31) { let a = +m[4]; if (a < 100) a += 2000; const f = fechaValida(a, +m[3], +m[1]); if (f) return f; }
    return null;
  }
  const RE_MONTO_MOV = /([+\-−–]\s?)?\$\s?\d{1,3}(?:[.,]\d{3})*(?:[.,]\d{2})?(?!\d)|([+\-−–]\s?)\d{1,3}(?:[.,]\d{3})+(?:[.,]\d{2})?(?!\d)/g;
  const RUIDO_MOV = /saldo|disponible|total|cupo|l[ií]mite|pagos? m[ií]nimo|movimientos|transacciones|ver m[aá]s|buscar|filtrar|ingresos|egresos|resumen|cuenta de ahorros|tarjeta|\*{2,}\d{3,4}|^\s*\d{1,2}:\d{2}\s*$/i;
  const INGRESO_MOV = /abono|recib|te (envi|lleg)|consignaci|reembolso|devoluci|pago de n[oó]mina|n[oó]mina|intereses|transferencia de|desde /i;

  function leerMovimientos(texto, refHoy) {
    const ref = refHoy ? new Date(refHoy + 'T12:00:00') : new Date();
    const lineas = String(texto || '').replace(/\r/g, '').split('\n').map(x => x.trim()).filter(Boolean);
    const salida = []; let fechaGrupo = null; const usadas = new Set();
    // Formato: fecha como encabezado del grupo (Bancolombia, Nequi) o debajo de cada movimiento (Wallet).
    const esSoloFecha = c => !!fechaEnLinea(c, ref) && c.replace(/[^a-záéíóúñ]/gi, '').length <= 22 && !(c.match(RE_MONTO_MOV) || []).length;
    const esMov = c => (c.match(RE_MONTO_MOV) || []).length > 0 && !(RUIDO_MOV.test(c) && !/compra|pago|retiro|transferencia|abono/i.test(c));
    const primeraFecha = lineas.findIndex(esSoloFecha), primerMov = lineas.findIndex(esMov);
    const fechaDebajo = primeraFecha >= 0 && primerMov >= 0 && primeraFecha > primerMov;
    for (let i = 0; i < lineas.length; i++) {
      const l = lineas[i];
      if (usadas.has(i)) continue;
      const montos = [...l.matchAll(RE_MONTO_MOV)];
      if (!montos.length) {
        // Encabezado de fecha (línea corta con fecha y sin monto)
        const f = fechaEnLinea(l, ref);
        if (f && l.replace(/[^a-záéíóúñ]/gi, '').length <= 14) fechaGrupo = f;
        continue;
      }
      if (RUIDO_MOV.test(l) && !/compra|pago|retiro|transferencia|abono/i.test(l)) continue;
      const tm = montos[montos.length - 1], bruto = tm[0], signo = (tm[1] || tm[2] || '').trim();
      const valor = aPesos(bruto.replace(/[+\-−–]/g, ''));
      if (!valor) continue;
      // Descripción: texto de la misma línea o la línea anterior con letras que no sea fecha ni ruido.
      let desc = l.replace(tm[0], '').replace(/\s+/g, ' ').trim();
      if (!/[a-záéíóúñ]{3}/i.test(desc) || fechaEnLinea(desc, ref) && desc.replace(/[^a-z]/gi, '').length <= 14) {
        desc = '';
        for (let k = i - 1; k >= Math.max(0, i - 3); k--) {
          const c = lineas[k];
          if (usadas.has(k) || RE_MONTO_MOV.test(c)) { RE_MONTO_MOV.lastIndex = 0; break; }
          RE_MONTO_MOV.lastIndex = 0;
          if (/[a-záéíóúñ]{3}/i.test(c) && !RUIDO_MOV.test(c) && !(fechaEnLinea(c, ref) && c.replace(/[^a-z]/gi, '').length <= 14)) { desc = c; usadas.add(k); break; }
        }
      }
      // Fecha: en la misma línea, en una línea vecina corta (Wallet pone "Ayer" debajo) o el encabezado vigente.
      let fecha = fechaEnLinea(l.replace(tm[0], ''), ref);
      if (!fecha && fechaDebajo && lineas[i + 1] && esSoloFecha(lineas[i + 1])) { fecha = fechaEnLinea(lineas[i + 1], ref); usadas.add(i + 1); }
      const ingreso = /^[+]/.test(signo) || (!/^[\-−–]/.test(signo) && INGRESO_MOV.test(desc));
      salida.push({ fecha: fecha || fechaGrupo || isoDe(ref), descripcion: desc.replace(/^[-–•·\s]+/, '').slice(0, 50) || 'Movimiento',
        valor, tipo: ingreso ? 'Ingreso' : 'Gasto', fechaSegura: !!(fecha || fechaGrupo) });
    }
    return salida;
  }

  raiz.leerMovimientos = leerMovimientos;
  raiz.leerRecibo = leerRecibo;
  raiz.aPesos = aPesos;
  if (typeof module !== 'undefined') module.exports = { leerRecibo, aPesos, leerMovimientos };
})(typeof window !== 'undefined' ? window : globalThis);
