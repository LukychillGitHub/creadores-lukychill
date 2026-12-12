/* Facturas.gs · Comprobantes de ARCA: Factura C/E y Nota de crédito C/E, con las leyendas obligatorias.
   Reemplaza marcarFactura y facturaPdf de Code.gs sin tocarlos (igual que Kit.gs con armarMail).
   Además:
   - marcarAlerta: la web avisa algo para revisar (accion "alerta") y queda en la columna Alerta de esa venta.
   - registrarVenta: guarda el cupón de descuento usado en la columna "Cupón".
   Leyenda "A CONSUMIDOR FINAL": obligatoria en comprobantes a consumidor final (RG 1415, texto de la RG 5866/2026, desde el 1/7/2026). */

var TIPOS_CBTE_ = {
  11: { letra: 'C', cod: '011', titulo: 'FACTURA', nombre: 'Factura C', nc: false },
  13: { letra: 'C', cod: '013', titulo: 'NOTA DE CRÉDITO', nombre: 'Nota de crédito C', nc: true },
  19: { letra: 'E', cod: '019', titulo: 'FACTURA', nombre: 'Factura E', nc: false },
  21: { letra: 'E', cod: '021', titulo: 'NOTA DE CRÉDITO', nombre: 'Nota de crédito E', nc: true }
};
function tipoCbte_(t) { return TIPOS_CBTE_[Number(t)] || TIPOS_CBTE_[11]; }
function nroCbte_(pv, n) { return ('0000' + pv).slice(-5) + '-' + ('0000000' + n).slice(-8); }
function fechaCbte_(s) { s = String(s || ''); return s.slice(6, 8) + '/' + s.slice(4, 6) + '/' + s.slice(0, 4); }
function htmlSeguro_(s) { return String(s == null ? '' : s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;'); }

// Busca la fila de una venta por ID y devuelve una función para escribir en una columna (la crea si no existe).
function filaVenta_(id) {
  var hoja = hojaVentas(), datos = hoja.getDataRange().getValues();
  var cab = datos[0].map(function (h) { return String(h).trim().toLowerCase(); });
  var col = function (n) { var c = cab.indexOf(n.toLowerCase()); if (c < 0) { c = cab.length; cab.push(n.toLowerCase()); hoja.getRange(1, c + 1).setValue(n); } return c; };
  var cId = cab.indexOf('id'), fila = -1;
  for (var r = 1; r < datos.length; r++) if (String(datos[r][cId]) === String(id)) { fila = r; break; }
  return {
    existe: fila > 0,
    leer: function (n) { var c = cab.indexOf(n.toLowerCase()); return fila > 0 && c >= 0 ? String(datos[fila][c] || '') : ''; },
    escribir: function (n, v) { if (fila > 0) hoja.getRange(fila + 1, col(n) + 1).setValue(v); },
    ultima: function (n, v) { hoja.getRange(hoja.getLastRow(), col(n) + 1).setValue(v); }
  };
}

marcarFactura = function (d) {
  var t = tipoCbte_(d.tipo), nro = nroCbte_(d.pv, d.numero);
  var asoc = d.asociada ? tipoCbte_(d.asociada.tipo).nombre + ' ' + nroCbte_(d.asociada.pv, d.asociada.numero) : '';
  var lock = LockService.getScriptLock(); lock.waitLock(20000);
  try {
    var v = filaVenta_(d.id);
    if (t.nc) {
      v.escribir('Nota de crédito', "'" + t.letra + ' ' + nro);
      v.escribir('CAE NC', "'" + d.cae);
      v.escribir('Estado', 'devuelta');
    } else {
      v.escribir('Factura', "'" + t.letra + ' ' + nro);
      v.escribir('CAE', "'" + d.cae);
    }
  } finally { lock.releaseLock(); }
  var pdf = facturaPdf(d, nro, t.letra);
  var nombre = d.nombre ? ' ' + String(d.nombre).split(' ')[0] : '';
  var asunto = t.nc ? 'Nota de crédito ' + t.letra + ' ' + nro + ' · Lukychill' : 'Tu factura ' + t.letra + ' ' + nro + ' · Lukychill';
  var texto = t.nc
    ? 'Hola' + nombre + ', te mando la nota de crédito que anula la ' + asoc + ' de tu compra (' + d.detalle + '), por la devolución. El dinero vuelve por el mismo medio con el que pagaste.'
    : 'Hola' + nombre + ', te mando la factura de tu compra (' + d.detalle + '). ¡Gracias!';
  if (d.email) GmailApp.sendEmail(d.email, asunto, texto, { attachments: [pdf], name: 'Lukychill', replyTo: CONTACTO, bcc: Session.getEffectiveUser().getEmail() });
  else GmailApp.sendEmail(Session.getEffectiveUser().getEmail(), '[Sin email del comprador] ' + asunto, texto, { attachments: [pdf] });
  return { ok: true, factura: nro };
};

facturaPdf = function (d, nro, letra) {
  var t = TIPOS_CBTE_[Number(d.tipo)] || (letra === 'E' ? TIPOS_CBTE_[19] : TIPOS_CBTE_[11]);
  var usd = d.moneda === 'DOL', e = d.emisor || {}, h = htmlSeguro_, fecha = fechaCbte_;
  var plata = function (n) { return (usd ? 'US$ ' : '$ ') + Number(n).toLocaleString('es-AR', { minimumFractionDigits: 2, maximumFractionDigits: 2 }); };
  var td = 'style="padding:6px 8px;border:1px solid #999;font-size:11px"';
  var leyendas = (d.leyendas || []).map(function (l) { return '<div style="font-weight:bold;font-size:12px;margin-top:4px">' + h(l) + '</div>'; }).join('');
  // En la nota de crédito, el período es el de la factura que anula.
  var periodo = d.asociada ? fecha(d.asociada.fecha) : fecha(d.fecha);
  var asociada = d.asociada
    ? '<p style="margin:8px 0;font-weight:bold">Comprobante asociado: ' + h(tipoCbte_(d.asociada.tipo).nombre) + ' ' + nroCbte_(d.asociada.pv, d.asociada.numero) + ' del ' + fecha(d.asociada.fecha) + '</p>' : '';
  var html = '<html><body style="font-family:Arial,sans-serif;font-size:11px;color:#000">' +
    '<table width="100%" style="border-collapse:collapse;border:1px solid #000"><tr>' +
    '<td width="45%" style="padding:10px;vertical-align:top"><div style="font-size:16px;font-weight:bold">' + h(e.razon) + '</div>' +
    '<div>Domicilio: ' + h(e.domicilio) + '</div><div>Condición frente al IVA: Responsable Monotributo</div></td>' +
    '<td width="10%" style="text-align:center;vertical-align:top;border-left:1px solid #000;border-right:1px solid #000"><div style="font-size:28px;font-weight:bold">' + t.letra + '</div><div style="font-size:9px">COD. ' + t.cod + '</div></td>' +
    '<td width="45%" style="padding:10px;vertical-align:top"><div style="font-size:16px;font-weight:bold">' + t.titulo + '</div>' +
    '<div>Punto de venta: ' + nro.split('-')[0] + ' &nbsp; Comp. Nro: ' + nro.split('-')[1] + '</div><div>Fecha de emisión: ' + fecha(d.fecha) + '</div>' +
    '<div>CUIT: ' + h(e.cuit) + '</div><div>Ingresos Brutos: ' + h(e.cuit) + '</div><div>Inicio de actividades: ' + h(e.inicio) + '</div></td></tr></table>' +
    '<p style="margin:10px 0">Período: ' + periodo + ' al ' + periodo + (t.nc ? '' : ' &nbsp; Vto. de pago: ' + fecha(d.fecha)) + '</p>' + asociada +
    '<table width="100%" style="border-collapse:collapse;border:1px solid #000"><tr><td style="padding:8px">' +
    '<div>Cliente: ' + h(d.nombre || (t.letra === 'E' ? 'Cliente del exterior' : 'Consumidor final')) + (d.email ? ' (' + h(d.email) + ')' : '') + '</div>' +
    '<div>Condición frente al IVA: ' + (t.letra === 'E' ? 'Cliente del exterior' : 'Consumidor Final') + '</div>' + (d.pais ? '<div>País: ' + h(d.pais) + '</div>' : '') +
    '<div>Condición de venta: Contado</div>' + leyendas + '</td></tr></table>' +
    '<table width="100%" style="border-collapse:collapse;margin-top:10px"><tr style="background:#ddd"><td ' + td + '>Producto / Servicio</td><td ' + td + '>Cant.</td><td ' + td + '>Precio unit.</td><td ' + td + '>Subtotal</td></tr>' +
    '<tr><td ' + td + '>' + (t.nc ? 'Devolución: ' : '') + h(d.detalle) + '</td><td ' + td + '>1</td><td ' + td + '>' + plata(d.total) + '</td><td ' + td + '>' + plata(d.total) + '</td></tr></table>' +
    '<p style="text-align:right;font-size:14px;font-weight:bold;margin:14px 0">Importe total: ' + plata(d.total) + '</p>' +
    (usd ? '<p style="text-align:right;margin:0 0 10px">Moneda: dólar estadounidense. Tipo de cambio: $ ' + Number(d.ctz).toLocaleString('es-AR') + '</p>' : '') +
    '<table width="100%"><tr><td width="130">' + (d.qrImg ? '<img src="' + d.qrImg + '" width="120" height="120">' : '') + '</td>' +
    '<td style="vertical-align:middle"><div style="font-weight:bold">Comprobante autorizado por ARCA</div><div>CAE N°: ' + h(d.cae) + '</div><div>Fecha de vto. de CAE: ' + fecha(d.caeVto) + '</div></td></tr></table>' +
    '</body></html>';
  return Utilities.newBlob(html, 'text/html', 'comprobante.html').getAs('application/pdf').setName(t.nombre + ' ' + nro + '.pdf');
};

// La web avisa algo para revisar a mano (factura que no sale, devolución parcial, etc.).
function marcarAlerta(d) {
  var alerta = String(d.alerta || '').slice(0, 500);
  if (!alerta) return { ok: false, error: 'sin alerta' };
  var lock = LockService.getScriptLock(); lock.waitLock(20000);
  var existe = false;
  try {
    var v = filaVenta_(d.id);
    existe = v.existe;
    if (existe) {
      var prev = v.leer('Alerta');
      if (prev.indexOf(alerta) < 0) v.escribir('Alerta', prev ? prev + ' | ' + alerta : alerta);
      v.escribir('Estado', 'revisar');
    }
  } finally { lock.releaseLock(); }
  GmailApp.sendEmail(Session.getEffectiveUser().getEmail(), '⚠️ REVISAR · venta ' + String(d.id || '-'),
    alerta + (existe ? '\n\nQuedó anotado en la planilla de ventas.' : '\n\nNo encontré esa venta en la planilla.'), { name: 'Página creadores' });
  return { ok: true };
}

// Guarda el cupón de descuento usado (por ej. "PRIMEROS20 (-10 %)") en la columna "Cupón" de la venta.
var registrarVentaOriginal_ = registrarVenta;
registrarVenta = function (d) {
  registrarVentaOriginal_(d);
  if (d.cupon) filaVenta_('').ultima('Cupón', String(d.cupon).slice(0, 60));
};

// Pruebas: te manda a vos los 4 PDF de ejemplo (no son comprobantes reales).
function probarComprobantes() {
  var em = { razon: 'Nombre de prueba', cuit: '20-00000000-0', domicilio: 'Calle 123', inicio: '01/12/2026' };
  var base = { emisor: em, fecha: '20261215', caeVto: '20261225', cae: '00000000000000', nombre: 'Comprador de prueba', qrImg: '' };
  var ej = [
    { tipo: 11, pv: 2, numero: 1, total: 288000, detalle: 'Plan Starter · Shorts', leyendas: ['A CONSUMIDOR FINAL'] },
    { tipo: 13, pv: 2, numero: 1, total: 288000, detalle: 'Plan Starter · Shorts', leyendas: ['A CONSUMIDOR FINAL'], asociada: { tipo: 11, pv: 2, numero: 1, fecha: '20261212' } },
    { tipo: 19, pv: 3, numero: 1, total: 70, moneda: 'DOL', ctz: 1450.5, pais: 'Estados Unidos', detalle: 'KIT · Shorts' },
    { tipo: 21, pv: 3, numero: 1, total: 70, moneda: 'DOL', ctz: 1450.5, pais: 'Estados Unidos', detalle: 'KIT · Shorts', asociada: { tipo: 19, pv: 3, numero: 1, fecha: '20261212' } }
  ];
  var pdfs = ej.map(function (x) { var d = Object.assign({}, base, x); return facturaPdf(d, nroCbte_(d.pv, d.numero), tipoCbte_(d.tipo).letra); });
  GmailApp.sendEmail(Session.getEffectiveUser().getEmail(), '[Prueba] Factura y nota de crédito C y E', 'PDF de ejemplo, no son comprobantes reales.', { attachments: pdfs });
}
