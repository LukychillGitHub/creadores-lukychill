// Factura automática de cada venta. Se guarda en Netlify Blobs ("facturas", clave = id de la venta) para no
// facturar dos veces la misma venta y para reintentar lo que falle (tarea facturas-pendientes, cada hora).
// Cuando la factura sale, el Apps Script anota número y CAE en la planilla, arma el PDF y se lo manda al comprador.
// Datos del emisor para el PDF: ARCA_RAZON (nombre y apellido), ARCA_DOMICILIO, ARCA_INICIO (inicio de actividades, dd/mm/aaaa).
import { getStore } from "@netlify/blobs";
import { planilla } from "./comun.mts";
import { arcaConfigurado, emitirFacturaC, type Factura } from "./arca.mts";

export type RegFactura = {
  estado: "pendiente" | "emitida" | "avisada";
  total: number; email?: string; nombre?: string; detalle: string; creada: string;
  intentos?: number; error?: string; factura?: Factura;
};
export const facturasStore = () => getStore({ name: "facturas", consistency: "strong" });
const MAX_INTENTOS = 24;

const emisor = () => ({
  razon: Netlify.env.get("ARCA_RAZON") || "", cuit: Netlify.env.get("ARCA_CUIT") || "",
  domicilio: Netlify.env.get("ARCA_DOMICILIO") || "", inicio: Netlify.env.get("ARCA_INICIO") || "",
});

// Avisa a la planilla: anota la factura y manda el PDF al comprador.
async function avisar(id: string, r: RegFactura) {
  const f = r.factura!;
  const res = await planilla({
    accion: "factura", id, email: r.email, nombre: r.nombre, detalle: r.detalle, emisor: emisor(),
    numero: f.numero, pv: f.pv, fecha: f.fecha, cae: f.cae, caeVto: f.caeVto, total: f.total, qr: f.qr, qrImg: f.qrImg,
  });
  return !!res;
}

// Emite (si hace falta) y avisa. Nunca tira error: si algo falla, queda guardado para reintentar.
export async function facturarVenta(id: string, d: { total: number; email?: string; nombre?: string; detalle: string }) {
  // Mientras ARCA no esté configurado no se guarda nada: esas ventas se facturan a mano, como hasta ahora.
  if (!arcaConfigurado()) return;
  const st = facturasStore();
  let r: RegFactura | null = null;
  try { r = (await st.get(id, { type: "json" })) as RegFactura | null; } catch (e) { console.error("facturas", e); return; }
  if (r?.estado === "avisada") return;
  r ??= { estado: "pendiente", total: d.total, email: d.email, nombre: d.nombre, detalle: d.detalle, creada: new Date().toISOString(), intentos: 0 };
  await procesarFactura(id, r);
}

export async function procesarFactura(id: string, r: RegFactura) {
  const st = facturasStore();
  if (r.estado === "pendiente") {
    if (!arcaConfigurado()) { r.error = "Falta configurar ARCA"; await st.setJSON(id, r); return; }
    try {
      r.factura = await emitirFacturaC(r.total); // con la fecha de hoy: ARCA no acepta fechas anteriores a la última factura
      r.estado = "emitida"; delete r.error;
    } catch (e) {
      r.intentos = (r.intentos || 0) + 1; r.error = String((e as Error)?.message || e).slice(0, 300);
      console.error("factura", id, r.error);
    }
    await st.setJSON(id, r);
  }
  if (r.estado === "emitida" && (await avisar(id, r))) { r.estado = "avisada"; await st.setJSON(id, r); }
}

export const reintentable = (r: RegFactura) =>
  r.estado === "emitida" || (r.estado === "pendiente" && (r.intentos || 0) < MAX_INTENTOS);
