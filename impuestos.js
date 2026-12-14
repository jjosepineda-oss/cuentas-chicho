// Cálculo de IVA y retenciones para gastos de Ismocol (legalizaciones de caja menor y operacionales).
// Reglas: Estatuto Tributario y Decreto 1625 de 2016, con las bases mínimas del Decreto 572 de 2025.
//  - Decreto 572 vigente desde 01-jun-2025; suspendido por el Consejo de Estado del 08-may-2026 al 30-jun-2026
//    (DIAN, Comunicado 070); vuelve a regir desde 01-jul-2026 (auto del 2-jun-2026, expediente 30229).
//  - UVT 2026: $52.374 (Resolución DIAN 000238 de 2025). UVT 2025: $49.799.
//  - Retención de IVA: 15 % del IVA (art. 437-1 ET), con las mismas cuantías mínimas de renta (DUR 1.3.2.1.12).
//  - Restaurantes: impuesto nacional al consumo 8 % (art. 512-1 ET), no es IVA: no hay retención de IVA.
//  - ReteICA: tarifa municipal (Puerto Boyacá, Acuerdo 023 de 2016). Por defecto 1 % como en las planillas; editable.
// Todo es una sugerencia: el usuario puede cambiar cada valor en el gasto.
(function (raiz) {
  const UVT = { 2025: 49799, 2026: 52374 };

  // Conceptos: tarifa (declarante / no declarante / persona jurídica) y base mínima en UVT según norma.
  const CONCEPTOS = {
    compras:      { nombre: 'Compras (suministros, materiales, ferretería)', iva: 19, tarifaDecl: 2.5, tarifaNoDecl: 3.5, tarifaPJ: 2.5, base572: 10, base1625: 27 },
    servicios:    { nombre: 'Servicios generales (lavandería, mantenimiento, tecnomecánica)', iva: 19, tarifaDecl: 4, tarifaNoDecl: 6, tarifaPJ: 4, base572: 2, base1625: 4 },
    honorarios:   { nombre: 'Honorarios (exámenes, capacitación, asesoría)', iva: 0, tarifaDecl: 10, tarifaNoDecl: 10, tarifaPJ: 11, base572: 0, base1625: 0 },
    pasajeros:    { nombre: 'Transporte de pasajeros (taxis, transporte de personal)', iva: 0, tarifaDecl: 3.5, tarifaNoDecl: 3.5, tarifaPJ: 3.5, base572: 10, base1625: 27 },
    carga:        { nombre: 'Transporte de carga / envíos', iva: 19, tarifaDecl: 1, tarifaNoDecl: 1, tarifaPJ: 1, base572: 2, base1625: 4 },
    restaurante:  { nombre: 'Restaurantes y alimentación', iva: 'INC', tarifaDecl: 3.5, tarifaNoDecl: 3.5, tarifaPJ: 3.5, base572: 2, base1625: 4 },
    hotel:        { nombre: 'Hoteles y hospedaje', iva: 19, tarifaDecl: 3.5, tarifaNoDecl: 3.5, tarifaPJ: 3.5, base572: 2, base1625: 4 },
    arriendoInm:  { nombre: 'Arrendamiento de inmuebles', iva: 0, tarifaDecl: 3.5, tarifaNoDecl: 3.5, tarifaPJ: 3.5, base572: 10, base1625: 27 },
    arriendoMue:  { nombre: 'Arrendamiento de bienes muebles (equipos)', iva: 19, tarifaDecl: 4, tarifaNoDecl: 4, tarifaPJ: 4, base572: 0, base1625: 0 },
    combustible:  { nombre: 'Combustibles', iva: 0, tarifaDecl: 0.1, tarifaNoDecl: 0.1, tarifaPJ: 0.1, base572: 0, base1625: 0 },
    sinRetencion: { nombre: 'Sin retención (peajes, tasas, multas)', iva: 0, tarifaDecl: 0, tarifaNoDecl: 0, tarifaPJ: 0, base572: 0, base1625: 0 }
  };

  // Sugerir concepto por palabras del concepto o del proveedor.
  function sugerirConcepto(texto) {
    const t = String(texto || '').toLowerCase();
    if (/peaje|parqueo|multa|tasa|estampilla/.test(t)) return 'sinRetencion';
    if (/combustib|gasolina|acpm|diesel|terpel|primax|biomax|texaco|eds\b|estaci[oó]n de servicio/.test(t)) return 'combustible';
    if (/restaurante|alimentaci|almuerzo|comida|desayuno|cena|refrigerio|cafeter|asadero|piqueteadero/.test(t)) return 'restaurante';
    if (/hotel|hospedaje|alojamiento|hostal/.test(t)) return 'hotel';
    if (/taxi|transporte (rnm|personal|operador)|pasaje|bus|uber|didi|transporte de personal/.test(t)) return 'pasajeros';
    if (/env[ií]o|servientrega|interrapid|coordinadora|deprisa|mensajer|flete|acarreo|transporte de carga/.test(t)) return 'carga';
    if (/examen|capacitaci|curso|honorario|asesor|consultor|m[eé]dico|abogad/.test(t)) return 'honorarios';
    if (/arriendo|arrendamiento|alquiler/.test(t)) return /equipo|herramienta|veh[ií]culo|andamio|maquin/.test(t) ? 'arriendoMue' : 'arriendoInm';
    if (/lavander|aseo|mantenimiento|reparaci|tecnomec|revisi[oó]n|servicio|instalaci|mano de obra/.test(t)) return 'servicios';
    return 'compras';
  }

  const digitos = s => String(s || '').replace(/\D/g, '');
  // NIT de 9 dígitos que empieza por 8 o 9 (con o sin dígito de verificación) = persona jurídica.
  function tipoProveedor(nit) {
    const d = digitos(nit);
    if ((d.length === 9 || d.length === 10) && /^[89]/.test(d)) return 'PJ';
    return d ? 'PN' : 'PJ';
  }

  function norma(fecha) {
    const f = String(fecha || '');
    if (f && f < '2025-06-01') return '1625';
    if (f >= '2026-05-08' && f <= '2026-06-30') return '1625'; // suspensión provisional del Decreto 572
    return '572';
  }
  function uvtDe(fecha, uvtManual) {
    const a = +String(fecha || '').slice(0, 4) || new Date().getFullYear();
    return uvtManual || UVT[a] || UVT[Math.max(...Object.keys(UVT).map(Number))];
  }

  // Calcula base, IVA y retenciones. d: { total, fecha, concepto, nit, ivaTarifa, ivaValor, base,
  //   responsableIva, declarante, autorretenedor, granContribuyente, icaTarifa, quitar: { rteFte, reteIva, reteIca } }
  function calcular(d) {
    const c = CONCEPTOS[d.concepto] || CONCEPTOS.compras;
    const tipo = d.tipoProv || tipoProveedor(d.nit);
    // Si la factura trae IVA, el proveedor es responsable de IVA aunque sea persona natural.
    const responsable = d.responsableIva !== undefined ? d.responsableIva : (tipo === 'PJ' || +d.ivaValor > 0);
    let ivaTarifa = d.ivaTarifa !== undefined && d.ivaTarifa !== '' ? d.ivaTarifa : (responsable ? c.iva : 0);
    if (!responsable && ivaTarifa !== 'INC') ivaTarifa = 0;
    const total = Math.round(+d.total || 0);
    let base, iva = 0, inc = 0;
    if (ivaTarifa === 'INC') {
      base = d.base ? Math.round(d.base) : Math.round(total / 1.08); inc = total - base;
    } else {
      const t = +ivaTarifa || 0;
      if (d.base && d.ivaValor !== undefined && d.ivaValor !== '') { base = Math.round(d.base); iva = Math.round(+d.ivaValor); }
      else if (d.ivaValor && +d.ivaValor > 0) { iva = Math.round(+d.ivaValor); base = total - iva; }
      else { base = t ? Math.round(total / (1 + t / 100)) : total; iva = total - base; }
    }
    const nrm = norma(d.fecha), uvt = uvtDe(d.fecha, d.uvt);
    const baseMinUVT = nrm === '572' ? c.base572 : c.base1625, baseMin = Math.round(baseMinUVT * uvt);
    const tasaFte = tipo === 'PJ' ? c.tarifaPJ : (d.declarante === false ? c.tarifaNoDecl : c.tarifaDecl);
    const quitar = d.quitar || {};
    const superaBase = base >= baseMin;
    const rteFte = (!d.autorretenedor && tasaFte > 0 && superaBase && !quitar.rteFte) ? Math.round(base * tasaFte / 100) : 0;
    const reteIva = (iva > 0 && responsable && !d.granContribuyente && superaBase && !quitar.reteIva) ? Math.round(iva * 0.15) : 0;
    const icaTarifa = d.icaTarifa !== undefined ? +d.icaTarifa : 1;
    const reteIca = (rteFte > 0 && icaTarifa > 0 && !quitar.reteIca) ? Math.round(base * icaTarifa / 100) : 0;
    const motivos = [];
    if (!superaBase && baseMin) motivos.push('Base ' + fmt(base) + ' menor a la mínima ' + baseMinUVT + ' UVT (' + fmt(baseMin) + '): sin retención');
    if (d.autorretenedor) motivos.push('Proveedor autorretenedor: sin retención en la fuente');
    if (iva > 0 && d.granContribuyente) motivos.push('Proveedor gran contribuyente: sin retención de IVA');
    if (ivaTarifa === 'INC') motivos.push('Restaurante: impuesto al consumo 8 % (no es IVA, no se retiene)');
    return {
      concepto: d.concepto, tipoProv: tipo, responsableIva: responsable, ivaTarifa, base, iva, inc, total: ivaTarifa === 'INC' ? total : base + iva,
      norma: nrm, uvt, baseMinUVT, baseMin, tasaFte, rteFte, reteIva, icaTarifa, reteIca,
      neto: (ivaTarifa === 'INC' ? total : base + iva) - rteFte - reteIva - reteIca, motivos
    };
  }
  function fmt(n) { return '$' + Math.round(n || 0).toLocaleString('es-CO'); }

  const api = { UVT, CONCEPTOS, sugerirConcepto, tipoProveedor, norma, uvtDe, calcular };
  raiz.Impuestos = api;
  if (typeof module !== 'undefined') module.exports = api;
})(typeof window !== 'undefined' ? window : globalThis);
