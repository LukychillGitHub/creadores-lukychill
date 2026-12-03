// Factura electrónica con ARCA (ex AFIP), sin intermediarios: WSAA (login con certificado) + WSFEv1 (Factura C).
// Variables de entorno:
//   ARCA_CUIT       CUIT del emisor, solo números
//   ARCA_PV         punto de venta de tipo "web services" (no el de Factura en Línea)
//   ARCA_CERT       certificado .crt que da ARCA (texto PEM completo)
//   ARCA_KEY        clave privada con la que se pidió el certificado (texto PEM completo)
//   ARCA_PRODUCCION "1" para facturar de verdad; si no está, se usa el entorno de prueba de ARCA (homologación)
import forge from "node-forge";
import qrcode from "qrcode-generator";
import { getStore } from "@netlify/blobs";

export const arcaConfigurado = () =>
  !!(Netlify.env.get("ARCA_CUIT") && Netlify.env.get("ARCA_PV") && Netlify.env.get("ARCA_CERT") && Netlify.env.get("ARCA_KEY"));
const prod = () => Netlify.env.get("ARCA_PRODUCCION") === "1";
const WSAA = () => (prod() ? "https://wsaa.afip.gov.ar/ws/services/LoginCms" : "https://wsaahomo.afip.gov.ar/ws/services/LoginCms");
const WSFE = () => (prod() ? "https://servicios1.afip.gov.ar/wsfev1/service.asmx" : "https://wswhomo.afip.gov.ar/wsfev1/service.asmx");
const cuit = () => String(Netlify.env.get("ARCA_CUIT") || "").replace(/\D/g, "");
const pv = () => Number(Netlify.env.get("ARCA_PV"));
// En las variables de Netlify los saltos de línea a veces quedan como "\n" literal.
const pem = (k: string) => String(Netlify.env.get(k) || "").replace(/\\n/g, "\n").trim();

const esc = (s: string) => s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
const desesc = (s: string) => s.replace(/&lt;/g, "<").replace(/&gt;/g, ">").replace(/&quot;/g, '"').replace(/&apos;/g, "'").replace(/&amp;/g, "&");
const tag = (xml: string, t: string) => xml.match(new RegExp(`<(?:\\w+:)?${t}>([\\s\\S]*?)</(?:\\w+:)?${t}>`))?.[1] ?? "";
const tags = (xml: string, t: string) => [...xml.matchAll(new RegExp(`<(?:\\w+:)?${t}>([\\s\\S]*?)</(?:\\w+:)?${t}>`, "g"))].map((m) => m[1]);

// Fecha en Argentina (UTC-3, sin horario de verano).
const arg = (d = new Date()) => new Date(d.getTime() - 3 * 3600e3);
export const ymd = (d = new Date()) => arg(d).toISOString().slice(0, 10).replace(/-/g, "");

async function soap(url: string, action: string, body: string) {
  const r = await fetch(url, {
    method: "POST",
    headers: { "Content-Type": "text/xml; charset=utf-8", SOAPAction: action },
    body: `<?xml version="1.0" encoding="UTF-8"?><soap:Envelope xmlns:soap="http://schemas.xmlsoap.org/soap/envelope/"><soap:Body>${body}</soap:Body></soap:Envelope>`,
  });
  const t = await r.text();
  if (!r.ok) throw new Error(`ARCA ${r.status}: ${desesc(tag(t, "faultstring")).slice(0, 200) || t.slice(0, 200)}`);
  return t;
}

// --- WSAA: el ticket de acceso dura 12 h y ARCA no da otro mientras haya uno vigente, así que se guarda. ---
type TA = { token: string; sign: string; vence: number };
const store = () => getStore({ name: "arca", consistency: "strong" });
async function ticket(): Promise<TA> {
  const k = (prod() ? "ta-prod-" : "ta-homo-") + cuit();
  const g = (await store().get(k, { type: "json" })) as TA | null;
  if (g && g.vence - Date.now() > 10 * 60e3) return g;

  const ahora = Date.now();
  const iso = (ms: number) => new Date(ms).toISOString().replace(/\.\d+Z$/, "Z");
  const tra = `<?xml version="1.0" encoding="UTF-8"?><loginTicketRequest version="1.0"><header><uniqueId>${Math.floor(ahora / 1000)}</uniqueId>` +
    `<generationTime>${iso(ahora - 60e3)}</generationTime><expirationTime>${iso(ahora + 10 * 60e3)}</expirationTime></header><service>wsfe</service></loginTicketRequest>`;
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
export async function ultimoNumero() {
  const r = await wsfe("FECompUltimoAutorizado", `<PtoVta>${pv()}</PtoVta><CbteTipo>${FACTURA_C}</CbteTipo>`);
  const n = tag(r, "CbteNro");
  if (n === "") throw new Error("ARCA: " + (errores(r) || "sin último número"));
  return Number(n);
}

export type Factura = { numero: number; pv: number; tipo: number; fecha: string; cae: string; caeVto: string; total: number; cuit: string; qr: string; qrImg: string };

// Factura C a consumidor final, por servicios, en pesos. Si dos ventas piden el mismo número a la vez,
// ARCA rechaza la segunda (10016): se reintenta con el número siguiente.
export async function emitirFacturaC(total: number, fecha = new Date()): Promise<Factura> {
  if (!(total > 0)) throw new Error("Monto inválido");
  const imp = total.toFixed(2), f = ymd(fecha);
  for (let intento = 0; intento < 3; intento++) {
    const n = (await ultimoNumero()) + 1;
    const det = `<FeCAEReq><FeCabReq><CantReg>1</CantReg><PtoVta>${pv()}</PtoVta><CbteTipo>${FACTURA_C}</CbteTipo></FeCabReq><FeDetReq><FECAEDetRequest>` +
      `<Concepto>2</Concepto><DocTipo>99</DocTipo><DocNro>0</DocNro><CbteDesde>${n}</CbteDesde><CbteHasta>${n}</CbteHasta><CbteFch>${f}</CbteFch>` +
      `<ImpTotal>${imp}</ImpTotal><ImpTotConc>0</ImpTotConc><ImpNeto>${imp}</ImpNeto><ImpOpEx>0</ImpOpEx><ImpTrib>0</ImpTrib><ImpIVA>0</ImpIVA>` +
      `<FchServDesde>${f}</FchServDesde><FchServHasta>${f}</FchServHasta><FchVtoPago>${f}</FchVtoPago>` +
      `<MonId>PES</MonId><MonCotiz>1</MonCotiz><CondicionIVAReceptorId>5</CondicionIVAReceptorId></FECAEDetRequest></FeDetReq></FeCAEReq>`;
    const r = await wsfe("FECAESolicitar", det);
    const d = tag(r, "FECAEDetResponse");
    if (tag(d, "Resultado") === "A" && tag(d, "CAE")) {
      const fac = { numero: n, pv: pv(), tipo: FACTURA_C, fecha: f, cae: tag(d, "CAE"), caeVto: tag(d, "CAEFchVto"), total: Number(imp), cuit: cuit() };
      const q = qrArca(fac);
      return { ...fac, qr: q, qrImg: qrImagen(q) };
    }
    const err = errores(r);
    if (/10016/.test(err)) continue; // número ya usado: probar con el siguiente
    throw new Error("ARCA rechazó la factura: " + (err || "sin detalle"));
  }
  throw new Error("ARCA: no se pudo obtener un número libre");
}

// QR obligatorio de ARCA (RG 4291): link a afip.gob.ar/fe/qr con los datos del comprobante en base64.
function qrArca(f: { numero: number; pv: number; tipo: number; fecha: string; cae: string; total: number; cuit: string }) {
  const datos = {
    ver: 1, fecha: `${f.fecha.slice(0, 4)}-${f.fecha.slice(4, 6)}-${f.fecha.slice(6, 8)}`, cuit: Number(f.cuit), ptoVta: f.pv, tipoCmp: f.tipo,
    nroCmp: f.numero, importe: f.total, moneda: "PES", ctz: 1, tipoDocRec: 99, nroDocRec: 0, tipoCodAut: "E", codAut: Number(f.cae),
  };
  return "https://www.afip.gob.ar/fe/qr/?p=" + btoa(JSON.stringify(datos));
}
function qrImagen(texto: string) {
  const q = qrcode(0, "M");
  q.addData(texto);
  q.make();
  return q.createDataURL(4, 8); // GIF en base64, para la factura en PDF
}
