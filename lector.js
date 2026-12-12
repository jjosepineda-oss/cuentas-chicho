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

  function leerComercio(lineas) {
    // Comprobantes de transferencia: "Para <nombre>"
    for (let i = 0; i < lineas.length; i++) {
      const m = lineas[i].match(/^\s*para\s*:?\s*(.*)$/i);
      if (m) return (m[1] || lineas[i + 1] || '').trim().slice(0, 40);
    }
    const ruido = /nit|factura|fecha|hora|caja|cajero|tel|dir|calle|carrera|cra|cl\.?\s|régimen|regimen|resoluci|iva|www|http|@|\d{5,}|comprobante|recibo|tiquete|pos|^\W*$/i;
    const l = lineas.find(x => x.trim().length >= 3 && /[a-záéíóúñ]{3}/i.test(x) && !ruido.test(x));
    return l ? l.trim().replace(/\s+/g, ' ').slice(0, 40) : '';
  }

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
      cuenta: leerCuenta(t),
      ingreso: /te\s*(envi|lleg|recib)|recibiste|abono\s*recibido|consignaci[oó]n\s*recibida/i.test(t)
    };
  }

  raiz.leerRecibo = leerRecibo;
  raiz.aPesos = aPesos;
  if (typeof module !== 'undefined') module.exports = { leerRecibo, aPesos };
})(typeof window !== 'undefined' ? window : globalThis);
