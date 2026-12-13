// Factura electrónica con ARCA (ex AFIP), sin intermediarios: WSAA (login con certificado) + WSFEv1 (Factura C)
// + WSFEX (Factura E, exportación de servicios a clientes del exterior).
// Variables de entorno:
//   ARCA_CUIT       CUIT del emisor, solo números
//   ARCA_PV         punto de venta de tipo "web services" (no el de Factura en Línea)
//   ARCA_CERT       certificado .crt que da ARCA (texto PEM completo)
//   ARCA_KEY        clave privada con la que se pidió el certificado (texto PEM completo)
//   ARCA_PV_EXPO    punto de venta de tipo "Comprobantes de Exportación - Web Services" (Factura E). Sin esta
//                   variable las ventas al exterior no se facturan solas.
//   ARCA_PRODUCCION "1" para facturar de verdad; si no está, se usa el entorno de prueba de ARCA (homologación)
import forge from "node-forge";
import qrcode from "qrcode-generator";
import { getStore } from "@netlify/blobs";
import https from "node:https";

export const arcaConfigurado = () =>
  !!(Netlify.env.get("ARCA_CUIT") && Netlify.env.get("ARCA_PV") && Netlify.env.get("ARCA_CERT") && Netlify.env.get("ARCA_KEY"));
const prod = () => Netlify.env.get("ARCA_PRODUCCION") === "1";
export const enProduccion = prod;
const WSAA = () => (prod() ? "https://wsaa.afip.gov.ar/ws/services/LoginCms" : "https://wsaahomo.afip.gov.ar/ws/services/LoginCms");
const WSFE = () => (prod() ? "https://servicios1.afip.gov.ar/wsfev1/service.asmx" : "https://wswhomo.afip.gov.ar/wsfev1/service.asmx");
const WSFEX = () => (prod() ? "https://servicios1.afip.gov.ar/wsfexv1/service.asmx" : "https://wswhomo.afip.gov.ar/wsfexv1/service.asmx");
export const expoConfigurada = () => arcaConfigurado() && Number(Netlify.env.get("ARCA_PV_EXPO")) > 0;
const pvExpo = () => Number(Netlify.env.get("ARCA_PV_EXPO"));
const cuit = () => String(Netlify.env.get("ARCA_CUIT") || "").replace(/\D/g, "");
const pv = () => Number(Netlify.env.get("ARCA_PV"));
// Normaliza un PEM pegado en Netlify: acepta saltos de línea reales, "\\n" literales, espacios en lugar de saltos,
// comillas alrededor o solo el bloque base64 sin encabezado. Siempre devuelve el formato estándar (líneas de 64).
const pem = (k: string) => {
  let v = String(Netlify.env.get(k) || "").replace(/\\r/g, "").replace(/\\n/g, "\n").trim().replace(/^["']|["']$/g, "");
  const m = v.match(/-----BEGIN ([A-Z0-9 ]+)-----([\s\S]*?)-----END \1-----/);
  let tipo: string, cuerpo: string;
  if (m) { tipo = m[1]; cuerpo = m[2]; }
  else { tipo = k === "ARCA_CERT" ? "CERTIFICATE" : "PRIVATE KEY"; cuerpo = v; }
  cuerpo = cuerpo.replace(/[^A-Za-z0-9+/=]/g, "");
  if (k === "ARCA_KEY" && !/PRIVATE KEY/.test(tipo)) throw new Error(`ARCA_KEY no es una clave privada (es "${tipo}")`);
  if (!m && k === "ARCA_KEY" && !cuerpo.slice(0, 48).includes("BgkqhkiG9w0BAQEFAAS")) tipo = "RSA PRIVATE KEY"; // PKCS#1 sin encabezado
  return `-----BEGIN ${tipo}-----\n${cuerpo.match(/.{1,64}/g)?.join("\n") || ""}\n-----END ${tipo}-----`;
};

const esc = (s: string) => s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
const desesc = (s: string) => s.replace(/&lt;/g, "<").replace(/&gt;/g, ">").replace(/&quot;/g, '"').replace(/&apos;/g, "'").replace(/&amp;/g, "&");
const tag = (xml: string, t: string) => xml.match(new RegExp(`<(?:\\w+:)?${t}>([\\s\\S]*?)</(?:\\w+:)?${t}>`))?.[1] ?? "";
const tags = (xml: string, t: string) => [...xml.matchAll(new RegExp(`<(?:\\w+:)?${t}>([\\s\\S]*?)</(?:\\w+:)?${t}>`, "g"))].map((m) => m[1]);

// Fecha en Argentina (UTC-3, sin horario de verano).
const arg = (d = new Date()) => new Date(d.getTime() - 3 * 3600e3);
export const ymd = (d = new Date()) => arg(d).toISOString().slice(0, 10).replace(/-/g, "");

// Los servidores de ARCA negocian una clave Diffie-Hellman de 1024 bits. Node 24 (OpenSSL 3.5) la rechaza por
// defecto ("dh key too small"), así que solo para ARCA se baja el nivel de seguridad de OpenSSL a 1 (el que usaba
// Node 22). El certificado del servidor se sigue verificando igual.
const arcaAgent = new https.Agent({ keepAlive: true, ciphers: "DEFAULT@SECLEVEL=1" });
function post(url: string, headers: Record<string, string>, body: string): Promise<{ status: number; text: string }> {
  return new Promise((resolve, reject) => {
    const q = https.request(url, { method: "POST", agent: arcaAgent, headers: { ...headers, "Content-Length": String(Buffer.byteLength(body)) }, timeout: 25000 }, (res) => {
      const partes: Buffer[] = [];
      res.on("data", (c: Buffer) => partes.push(c));
      res.on("end", () => resolve({ status: res.statusCode || 0, text: Buffer.concat(partes).toString("utf8") }));
      res.on("error", reject);
    });
    q.on("timeout", () => q.destroy(new Error("ARCA: tiempo de espera agotado")));
    q.on("error", reject);
    q.end(body);
  });
}

async function soap(url: string, action: string, body: string) {
  const r = await post(url, { "Content-Type": "text/xml; charset=utf-8", SOAPAction: action },
    `<?xml version="1.0" encoding="UTF-8"?><soap:Envelope xmlns:soap="http://schemas.xmlsoap.org/soap/envelope/"><soap:Body>${body}</soap:Body></soap:Envelope>`);
  const t = r.text;
  if (r.status < 200 || r.status >= 300) throw new Error(`ARCA ${r.status}: ${desesc(tag(t, "faultstring")).slice(0, 200) || t.slice(0, 200)}`);
  return t;
}

// --- WSAA: el ticket de acceso dura 12 h y ARCA no da otro mientras haya uno vigente, así que se guarda. ---
type TA = { token: string; sign: string; vence: number };
const store = () => getStore({ name: "arca", consistency: "strong" });
// Cada servicio (wsfe, wsfex) tiene su propio ticket.
async function ticket(servicio: "wsfe" | "wsfex" = "wsfe"): Promise<TA> {
  const k = (prod() ? "ta-prod-" : "ta-homo-") + cuit() + (servicio === "wsfe" ? "" : "-" + servicio);
  const g = (await store().get(k, { type: "json" })) as TA | null;
  if (g && g.vence - Date.now() > 10 * 60e3) return g;

  const ahora = Date.now();
  const iso = (ms: number) => new Date(ms).toISOString().replace(/\.\d+Z$/, "Z");
  const tra = `<?xml version="1.0" encoding="UTF-8"?><loginTicketRequest version="1.0"><header><uniqueId>${Math.floor(ahora / 1000)}</uniqueId>` +
    `<generationTime>${iso(ahora - 60e3)}</generationTime><expirationTime>${iso(ahora + 10 * 60e3)}</expirationTime></header><service>${servicio}</service></loginTicketRequest>`;
  const p7 = forge.pkcs7.createSignedData();
  p7.content = forge.util.createBuffer(tra, "utf8");
  const cert = forge.pki.certificateFromPem(pem("ARCA_CERT"));
  p7.addCertificate(cert);
  p7.addSigner({
    key: forge.pki.privateKeyFromPem(pem("ARCA_KEY")) as forge.pki.rsa.PrivateKey,
    certificate: cert,
    digestAlgorithm: forge.pki.oids.sha256,
    authenticatedAttributes: [
      { type: forge.pki.oids.contentType, value: forge.pki.oids.data },
      { type: forge.pki.oids.messageDigest },
      { type: forge.pki.oids.signingTime, value: new Date() as unknown as string },
    ],
  });
  p7.sign();
  const cms = forge.util.encode64(forge.asn1.toDer(p7.toAsn1()).getBytes());
  const r = await soap(WSAA(), "", `<loginCms xmlns="http://wsaa.view.sua.dvadac.desein.afip.gov"><in0>${cms}</in0></loginCms>`);
  const xml = desesc(tag(r, "loginCmsReturn"));
  const ta = { token: tag(xml, "token"), sign: tag(xml, "sign"), vence: Date.parse(tag(xml, "expirationTime")) };
  if (!ta.token || !ta.sign) throw new Error("ARCA: login sin token");
  await store().setJSON(k, ta);
  return ta;
}

const NS = "http://ar.gov.afip.dif.FEV1/";
async function wsfe(metodo: string, cuerpo: string) {
  const ta = await ticket();
  const auth = `<Auth><Token>${ta.token}</Token><Sign>${ta.sign}</Sign><Cuit>${cuit()}</Cuit></Auth>`;
  const r = await soap(WSFE(), NS + metodo, `<${metodo} xmlns="${NS}">${auth}${cuerpo}</${metodo}>`);
  return r;
}
const errores = (xml: string) =>
  [...tags(tag(xml, "Errors"), "Err"), ...tags(tag(xml, "Observaciones"), "Obs")]
    .map((e) => `${tag(e, "Code")}: ${desesc(tag(e, "Msg"))}`).join(" | ");

export const FACTURA_C = 11;
export const NC_C = 13; // Nota de crédito C
export async function ultimoNumero(tipo = FACTURA_C) {
  const r = await wsfe("FECompUltimoAutorizado", `<PtoVta>${pv()}</PtoVta><CbteTipo>${tipo}</CbteTipo>`);
  const n = tag(r, "CbteNro");
  if (n === "") throw new Error("ARCA: " + (errores(r) || "sin último número"));
  return Number(n);
}

export type Factura = {
  numero: number; pv: number; tipo: number; fecha: string; cae: string; caeVto: string; total: number; cuit: string; qr: string; qrImg: string;
  moneda?: "PES" | "DOL"; ctz?: number; pais?: string; // pais: nombre del país del cliente (solo Factura E)
  // Leyendas obligatorias que tiene que mostrar el PDF (por ej. "A CONSUMIDOR FINAL", RG 1415 según RG 5866/2026).
  leyendas?: string[];
  // Solo notas de crédito: el comprobante que anulan.
  asociada?: { tipo: number; pv: number; numero: number; fecha: string };
};
// Comprobantes a consumidor final: la leyenda es obligatoria desde el 1/7/2026 (RG 5866/2026).
const LEYENDA_CF = "A CONSUMIDOR FINAL";
export const nombreComprobante = (tipo: number) =>
  ({ 11: "Factura C", 13: "Nota de crédito C", 19: "Factura E", 21: "Nota de crédito E" } as Record<number, string>)[tipo] || "Comprobante " + tipo;

// Cotización oficial del dólar que ARCA exige (día hábil anterior).
async function cotizacionWsfe(moneda: string) {
  const r = await wsfe("FEParamGetCotizacion", `<MonId>${moneda}</MonId>`);
  const c = Number(tag(tag(r, "ResultGet"), "MonCotiz"));
  if (!(c > 0)) throw new Error("ARCA: sin cotización " + moneda + " " + errores(r));
  return c;
}

// Factura C (o su nota de crédito) a consumidor final, por servicios, en pesos (o en dólares, para quien paga con PayPal
// desde Argentina). Si dos ventas piden el mismo número a la vez, ARCA rechaza la segunda (10016): se reintenta con el siguiente.
export async function emitirFacturaC(total: number, fecha = new Date(), moneda: "PES" | "DOL" = "PES", asoc?: Factura): Promise<Factura> {
  if (!(total > 0)) throw new Error("Monto inválido");
  if (asoc && asoc.tipo !== FACTURA_C) throw new Error("La nota de crédito C solo anula una Factura C");
  const tipo = asoc ? NC_C : FACTURA_C;
  const imp = total.toFixed(2), f = ymd(fecha);
  const ctz = moneda === "PES" ? 1 : await cotizacionWsfe(moneda);
  // CanMisMonExt=S: el cliente paga en la misma moneda extranjera de la factura.
  const mon = moneda === "PES" ? `<MonId>PES</MonId><MonCotiz>1</MonCotiz>` : `<MonId>${moneda}</MonId><MonCotiz>${ctz}</MonCotiz><CanMisMonExt>S</CanMisMonExt>`;
  const cbtesAsoc = asoc
    ? `<CbtesAsoc><CbteAsoc><Tipo>${asoc.tipo}</Tipo><PtoVta>${asoc.pv}</PtoVta><Nro>${asoc.numero}</Nro><Cuit>${cuit()}</Cuit><CbteFch>${asoc.fecha}</CbteFch></CbteAsoc></CbtesAsoc>`
    : "";
  let conVtoPago = true;
  for (let intento = 0; intento < 4; intento++) {
    const n = (await ultimoNumero(tipo)) + 1;
    const det = `<FeCAEReq><FeCabReq><CantReg>1</CantReg><PtoVta>${pv()}</PtoVta><CbteTipo>${tipo}</CbteTipo></FeCabReq><FeDetReq><FECAEDetRequest>` +
      `<Concepto>2</Concepto><DocTipo>99</DocTipo><DocNro>0</DocNro><CbteDesde>${n}</CbteDesde><CbteHasta>${n}</CbteHasta><CbteFch>${f}</CbteFch>` +
      `<ImpTotal>${imp}</ImpTotal><ImpTotConc>0</ImpTotConc><ImpNeto>${imp}</ImpNeto><ImpOpEx>0</ImpOpEx><ImpTrib>0</ImpTrib><ImpIVA>0</ImpIVA>` +
      `<FchServDesde>${asoc ? asoc.fecha : f}</FchServDesde><FchServHasta>${asoc ? asoc.fecha : f}</FchServHasta>${conVtoPago ? `<FchVtoPago>${f}</FchVtoPago>` : ""}` +
      `${mon}<CondicionIVAReceptorId>5</CondicionIVAReceptorId>${cbtesAsoc}</FECAEDetRequest></FeDetReq></FeCAEReq>`;
    const r = await wsfe("FECAESolicitar", det);
    const d = tag(r, "FECAEDetResponse");
    if (tag(d, "Resultado") === "A" && tag(d, "CAE")) {
      const fac: Factura = {
        numero: n, pv: pv(), tipo, fecha: f, cae: tag(d, "CAE"), caeVto: tag(d, "CAEFchVto"), total: Number(imp), cuit: cuit(), moneda, ctz,
        leyendas: [LEYENDA_CF], qr: "", qrImg: "",
        ...(asoc ? { asociada: { tipo: asoc.tipo, pv: asoc.pv, numero: asoc.numero, fecha: asoc.fecha } } : {}),
      };
      const q = qrArca(fac);
      return { ...fac, qr: q, qrImg: qrImagen(q) };
    }
    const err = errores(r);
    if (/10016/.test(err)) continue; // número ya usado: probar con el siguiente
    // Algunas notas de crédito no aceptan fecha de vencimiento de pago: se reintenta sin ella.
    if (asoc && conVtoPago && /FchVtoPago/i.test(err)) { conVtoPago = false; continue; }
    throw new Error(`ARCA rechazó la ${nombreComprobante(tipo)}: ` + (err || "sin detalle"));
  }
  throw new Error("ARCA: no se pudo obtener un número libre");
}

// QR obligatorio de ARCA (RG 4291): link a afip.gob.ar/fe/qr con los datos del comprobante en base64.
// En la Factura E no va documento del receptor (son campos opcionales del QR).
function qrArca(f: { numero: number; pv: number; tipo: number; fecha: string; cae: string; total: number; cuit: string; moneda?: string; ctz?: number }) {
  const datos = {
    ver: 1, fecha: `${f.fecha.slice(0, 4)}-${f.fecha.slice(4, 6)}-${f.fecha.slice(6, 8)}`, cuit: Number(f.cuit), ptoVta: f.pv, tipoCmp: f.tipo,
    nroCmp: f.numero, importe: f.total, moneda: f.moneda || "PES", ctz: f.ctz || 1,
    ...(f.tipo === FACTURA_E || f.tipo === NC_E ? {} : { tipoDocRec: 99, nroDocRec: 0 }), tipoCodAut: "E", codAut: Number(f.cae),
  };
  return "https://www.afip.gob.ar/fe/qr/?p=" + btoa(JSON.stringify(datos));
}
function qrImagen(texto: string) {
  const q = qrcode(0, "M");
  q.addData(texto);
  q.make();
  return q.createDataURL(4, 8); // GIF en base64, para la factura en PDF
}

// ---------- Factura E (WSFEX): exportación de servicios, cliente del exterior, en dólares ----------
export const FACTURA_E = 19;
export const NC_E = 21; // Nota de crédito E
const NSX = "http://ar.gov.afip.dif.fexv1/";
async function wsfex(metodo: string, cuerpo: string, authExtra = "") {
  const ta = await ticket("wsfex");
  const auth = `<Auth><Token>${ta.token}</Token><Sign>${ta.sign}</Sign><Cuit>${cuit()}</Cuit>${authExtra}</Auth>`;
  const r = await soap(WSFEX(), NSX + metodo, `<${metodo} xmlns="${NSX}">${auth}${cuerpo}</${metodo}>`);
  const code = tag(tag(r, "FEXErr"), "ErrCode");
  if (code && code !== "0") throw new Error(`ARCA ${metodo} ${code}: ${desesc(tag(tag(r, "FEXErr"), "ErrMsg")).slice(0, 200)}`);
  return r;
}
export async function ultimoNumeroE(tipo = FACTURA_E) {
  const r = await wsfex("FEXGetLast_CMP", "", `<Pto_venta>${pvExpo()}</Pto_venta><Cbte_Tipo>${tipo}</Cbte_Tipo>`);
  return Number(tag(tag(r, "FEXResult_LastCMP"), "Cbte_nro") || 0);
}

// Códigos de país de ARCA (destino y "CUIT país" del cliente). Se piden una vez y se guardan 30 días.
const sinAcentos = (s: string) => s.normalize("NFD").replace(/[̀-ͯ]/g, "").toUpperCase().replace(/[^A-Z ]/g, " ").replace(/\s+/g, " ").trim();
type Paises = { dst: { c: string; d: string }[]; cuit: { c: string; d: string }[]; hasta: number };
async function paises(): Promise<Paises> {
  const k = (prod() ? "fex-paises-prod" : "fex-paises-homo");
  const g = (await store().get(k, { type: "json" })) as Paises | null;
  if (g && g.hasta > Date.now()) return g;
  const a = await wsfex("FEXGetPARAM_DST_pais", "");
  const b = await wsfex("FEXGetPARAM_DST_CUIT", "");
  const p: Paises = {
    dst: tags(a, "ClsFEXResponse_DST_pais").map((x) => ({ c: tag(x, "DST_Codigo"), d: sinAcentos(desesc(tag(x, "DST_Ds"))) })),
    cuit: tags(b, "ClsFEXResponse_DST_cuit").map((x) => ({ c: tag(x, "DST_CUIT"), d: sinAcentos(desesc(tag(x, "DST_Ds"))) })),
    hasta: Date.now() + 30 * 86400e3,
  };
  if (!p.dst.length || !p.cuit.length) throw new Error("ARCA: sin tabla de países");
  await store().setJSON(k, p);
  return p;
}
// Nombres que ARCA escribe distinto que el nombre común en español.
const ALIAS: Record<string, string[]> = {
  US: ["ESTADOS UNIDOS"], GB: ["REINO UNIDO", "GRAN BRETANA"], KR: ["COREA REPUBLICANA", "COREA DEL SUR", "COREA REPUBLICA"],
  RU: ["RUSIA", "FEDERACION RUSA"], CZ: ["CHEQUIA", "REPUBLICA CHECA"], DO: ["REPUBLICA DOMINICANA", "DOMINICANA REPUBLICA"],
  NL: ["PAISES BAJOS", "HOLANDA"], AE: ["EMIRATOS ARABES UNIDOS"], BO: ["BOLIVIA"], VE: ["VENEZUELA"],
};
export function nombrePais(iso: string) {
  try { return new Intl.DisplayNames(["es"], { type: "region" }).of(iso.toUpperCase()) || iso; } catch { return iso; }
}
export async function codigosPais(iso: string) {
  const p = await paises();
  const nombres = [...(ALIAS[iso.toUpperCase()] || []), sinAcentos(nombrePais(iso))];
  const dst = nombres.map((n) => p.dst.find((x) => x.d === n) || p.dst.find((x) => x.d.startsWith(n + " "))).find(Boolean);
  const deCuit = (n: string) => p.cuit.filter((x) => x.d === n || x.d.startsWith(n + " ") || x.d.startsWith(n + "-"));
  const cs = nombres.map(deCuit).find((l) => l.length) || [];
  const cuitPais = (cs.find((x) => /FISICA/.test(x.d)) || cs[0])?.c;
  if (!dst || !cuitPais) throw new Error(`ARCA: no encuentro el código del país ${iso} (${nombres.join("/")})`);
  return { dst: dst.c, cuitPais };
}

// Factura E por un servicio digital pagado en dólares con PayPal por un cliente del exterior (o su nota de crédito, con asoc).
export async function emitirFacturaE(d: { total: number; cliente: string; pais: string; detalle: string }, fecha = new Date(), asoc?: Factura): Promise<Factura> {
  if (!(d.total > 0)) throw new Error("Monto inválido");
  if (asoc && asoc.tipo !== FACTURA_E) throw new Error("La nota de crédito E solo anula una Factura E");
  const tipo = asoc ? NC_E : FACTURA_E;
  const imp = d.total.toFixed(2), f = ymd(fecha), n = (await ultimoNumeroE(tipo)) + 1;
  const { dst, cuitPais } = await codigosPais(d.pais);
  const r1 = await wsfex("FEXGetPARAM_Ctz", `<Mon_id>DOL</Mon_id>`);
  const ctz = Number(tag(tag(r1, "FEXResultGet"), "Mon_ctz"));
  if (!(ctz > 0)) throw new Error("ARCA: sin cotización del dólar");
  // El Id es único por pedido: si se reenvía el mismo, ARCA devuelve la misma factura en vez de hacer otra.
  const id = Number(tag(await wsfex("FEXGetLast_ID", ""), "Id") || 0) + 1;
  const pais = nombrePais(d.pais);
  const x = (s: string, max: number) => esc(s.slice(0, max));
  const cmpsAsoc = asoc
    ? `<Cmps_asoc><Cmp_asoc><Cbte_tipo>${asoc.tipo}</Cbte_tipo><Cbte_punto_vta>${asoc.pv}</Cbte_punto_vta><Cbte_nro>${asoc.numero}</Cbte_nro><Cbte_cuit>${cuit()}</Cbte_cuit></Cmp_asoc></Cmps_asoc>`
    : "";
  const cmp = `<Cmp><Id>${id}</Id><Fecha_cbte>${f}</Fecha_cbte><Cbte_Tipo>${tipo}</Cbte_Tipo><Punto_vta>${pvExpo()}</Punto_vta><Cbte_nro>${n}</Cbte_nro>` +
    `<Tipo_expo>2</Tipo_expo><Permiso_existente></Permiso_existente><Dst_cmp>${dst}</Dst_cmp><Cliente>${x(d.cliente || "Cliente del exterior", 200)}</Cliente>` +
    `<Cuit_pais_cliente>${cuitPais}</Cuit_pais_cliente><Domicilio_cliente>${x(pais, 300)}</Domicilio_cliente>` +
    `<Moneda_Id>DOL</Moneda_Id><Moneda_ctz>${ctz}</Moneda_ctz><CanMisMonExt>S</CanMisMonExt><Imp_total>${imp}</Imp_total>${cmpsAsoc}` +
    `<Forma_pago>PayPal</Forma_pago><Idioma_cbte>1</Idioma_cbte>` +
    `<Items><Item><Pro_ds>${x(d.detalle, 4000)}</Pro_ds><Pro_qty>1</Pro_qty><Pro_umed>7</Pro_umed><Pro_precio_uni>${imp}</Pro_precio_uni>` +
    `<Pro_bonificacion>0</Pro_bonificacion><Pro_total_item>${imp}</Pro_total_item></Item></Items><Fecha_pago>${f}</Fecha_pago></Cmp>`;
  const r = await wsfex("FEXAuthorize", cmp);
  const a = tag(r, "FEXResultAuth");
  if (tag(a, "Resultado") !== "A" || !tag(a, "Cae")) throw new Error(`ARCA rechazó la ${nombreComprobante(tipo)}: ` + (tag(a, "Motivos_Obs") || tag(a, "Resultado") || "sin detalle"));
  const fac: Factura = { numero: Number(tag(a, "Cbte_nro")) || n, pv: pvExpo(), tipo, fecha: f, cae: tag(a, "Cae"), caeVto: tag(a, "Fch_venc_Cae"),
    total: Number(imp), cuit: cuit(), moneda: "DOL" as const, ctz, pais, qr: "", qrImg: "",
    ...(asoc ? { asociada: { tipo: asoc.tipo, pv: asoc.pv, numero: asoc.numero, fecha: asoc.fecha } } : {}) };
  const q = qrArca(fac);
  return { ...fac, qr: q, qrImg: qrImagen(q) };
}
