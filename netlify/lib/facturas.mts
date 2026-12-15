// Factura automática de cada venta. Se guarda en Netlify Blobs ("facturas", clave = id de la venta) para no
// facturar dos veces la misma venta y para reintentar lo que falle (tarea facturas-pendientes, cada hora).
// Cuando la factura sale, el Apps Script anota número y CAE en la planilla, arma el PDF y se lo manda al comprador.
// Si la venta se devuelve, se emite la nota de crédito que la anula (C o E, según la factura) y se avisa igual.
// Datos del emisor para el PDF: ARCA_RAZON (nombre y apellido), ARCA_DOMICILIO, ARCA_INICIO (inicio de actividades, dd/mm/aaaa).
import { getStore } from "@netlify/blobs";
import { planilla } from "./comun.mts";
import { arcaConfigurado, expoConfigurada, emitirFacturaC, emitirFacturaE, nombreComprobante, FACTURA_E, type Factura } from "./arca.mts";

export type Devolucion = {
  estado: "pendiente" | "emitida" | "avisada" | "manual";
  total: number; detectada: string; origen: string;
  intentos?: number; error?: string; nota?: Factura; motivo?: string;
};
export type RegFactura = {
  // "anulada": la venta se devolvió antes de facturarla, así que no se factura.
  estado: "pendiente" | "emitida" | "avisada" | "anulada";
  total: number; email?: string; nombre?: string; detalle: string; creada: string;
  // Ventas por PayPal: moneda "DOL" y país del comprador (código ISO). Fuera de Argentina va Factura E.
  moneda?: "PES" | "DOL"; pais?: string;
  intentos?: number; error?: string; factura?: Factura;
  devolucion?: Devolucion;
};
export const facturasStore = () => getStore({ name: "facturas", consistency: "strong" });
// Se reintenta cada hora durante 7 días; después queda marcado para revisar a mano.
const MAX_INTENTOS = 24 * 7;

const emisor = () => ({
  razon: Netlify.env.get("ARCA_RAZON") || "", cuit: Netlify.env.get("ARCA_CUIT") || "",
  domicilio: Netlify.env.get("ARCA_DOMICILIO") || "", inicio: Netlify.env.get("ARCA_INICIO") || "",
});

// Avisa a la planilla: anota el comprobante y manda el PDF al comprador.
async function avisar(id: string, r: RegFactura, f: Factura) {
  const res = await planilla({
    accion: "factura", id, email: r.email, nombre: r.nombre, detalle: r.detalle, emisor: emisor(),
    tipo: f.tipo, titulo: nombreComprobante(f.tipo), leyendas: f.leyendas || [], asociada: f.asociada || null,
    moneda: f.moneda || "PES", ctz: f.ctz || 1, pais: f.pais || "",
    numero: f.numero, pv: f.pv, fecha: f.fecha, cae: f.cae, caeVto: f.caeVto, total: f.total, qr: f.qr, qrImg: f.qrImg,
  });
  return !!res;
}
// Avisa a la planilla algo que hay que revisar a mano (aparece en la columna de alertas de esa venta).
async function alertar(id: string, alerta: string) {
  console.error("REVISAR", id, alerta);
  await planilla({ accion: "alerta", id, alerta: "REVISAR: " + alerta });
}

const esExpo = (r: { moneda?: string; pais?: string }) => r.moneda === "DOL" && (r.pais || "").toUpperCase() !== "AR";

// Emite (si hace falta) y avisa. Nunca tira error: si algo falla, queda guardado para reintentar.
export async function facturarVenta(id: string, d: { total: number; email?: string; nombre?: string; detalle: string; moneda?: "PES" | "DOL"; pais?: string }) {
  // Mientras ARCA no esté configurado no se guarda nada: esas ventas se facturan a mano, como hasta ahora.
  if (!arcaConfigurado()) return;
  // Ventas al exterior: solo si está el punto de venta de exportación (si no, siguen a mano).
  if (esExpo(d) && !expoConfigurada()) return;
  // Sin país no se sabe si va Factura C o E: se deja a mano.
  if (d.moneda === "DOL" && !d.pais) { console.error("factura: venta en USD sin país, facturar a mano", id); return; }
  const st = facturasStore();
  let r: RegFactura | null = null;
  try { r = (await st.get(id, { type: "json" })) as RegFactura | null; } catch (e) { console.error("facturas", e); return; }
  if (r) {
    // Ya hay registro: otro aviso de la misma venta la está facturando (o ya la facturó). Si quedó pendiente,
    // la reintenta la tarea de cada hora. Nunca se emite desde dos avisos a la vez (evita facturas duplicadas).
    return;
  }
  r = {
    estado: "pendiente", total: d.total, email: d.email, nombre: d.nombre, detalle: d.detalle, creada: new Date().toISOString(), intentos: 0,
    ...(d.moneda === "DOL" ? { moneda: "DOL" as const, pais: d.pais!.toUpperCase() } : {}),
  };
  // Se reserva la venta con escritura condicional: si dos avisos llegan juntos (Mercado Pago avisa "order" y
  // "payment", o reintenta), solo el primero factura.
  try {
    const w = await st.setJSON(id, r, { onlyIfNew: true });
    if (!w.modified) return;
  } catch (e) { console.error("facturas", e); return; }
  await procesarFactura(id, r);
}

export async function procesarFactura(id: string, r: RegFactura) {
  const st = facturasStore();
  if (r.estado === "pendiente") {
    if (!arcaConfigurado() || (esExpo(r) && !expoConfigurada())) { r.error = "Falta configurar ARCA"; await st.setJSON(id, r); return; }
    try {
      // Con la fecha de hoy: ARCA no acepta fechas anteriores a la última factura.
      r.factura = esExpo(r)
        ? await emitirFacturaE({ total: r.total, cliente: r.nombre || r.email || "", pais: r.pais!, detalle: r.detalle })
        : await emitirFacturaC(r.total, new Date(), r.moneda === "DOL" ? "DOL" : "PES");
      r.estado = "emitida"; delete r.error;
    } catch (e) {
      r.intentos = (r.intentos || 0) + 1; r.error = String((e as Error)?.message || e).slice(0, 300);
      console.error("factura", id, r.error);
      if (r.intentos === MAX_INTENTOS) await alertar(id, "la factura no salió en 7 días de reintentos: " + r.error);
    }
    await st.setJSON(id, r);
  }
  if (r.estado === "emitida" && (await avisar(id, r, r.factura!))) { r.estado = "avisada"; await st.setJSON(id, r); }
  if (r.devolucion) await procesarDevolucion(id, r);
}

// ---------- Devoluciones ----------
// Se llama cuando Mercado Pago o PayPal informan que la venta se devolvió (webhook o revisión periódica).
// Devolución total: nota de crédito por el total de la factura. Devolución parcial: queda para hacer a mano.
export async function registrarDevolucion(id: string, d: { parcial: boolean; origen: string }) {
  const st = facturasStore();
  let r: RegFactura | null = null;
  try { r = (await st.get(id, { type: "json" })) as RegFactura | null; } catch (e) { console.error("facturas", e); return; }
  if (!r) return; // venta que no factura el sistema (ARCA sin configurar): se maneja a mano
  if (r.devolucion || r.estado === "anulada") return; // ya registrada
  // Devuelta antes de que saliera la factura: no se factura.
  if (r.estado === "pendiente") {
    r.estado = "anulada"; delete r.error;
    await st.setJSON(id, r);
    console.log("factura anulada antes de emitirse", id, d.origen);
    return;
  }
  r.devolucion = { estado: d.parcial ? "manual" : "pendiente", total: r.factura!.total, detectada: new Date().toISOString(), origen: d.origen, intentos: 0 };
  await st.setJSON(id, r);
  if (d.parcial) {
    r.devolucion.motivo = "devolución parcial";
    await st.setJSON(id, r);
    await alertar(id, `devolución parcial: hacer a mano la nota de crédito por el monto devuelto (${nombreComprobante(r.factura!.tipo)} ${r.factura!.pv}-${r.factura!.numero})`);
    return;
  }
  await procesarDevolucion(id, r);
}

export async function procesarDevolucion(id: string, r: RegFactura) {
  const st = facturasStore(), dv = r.devolucion!;
  if (dv.estado === "pendiente") {
    try {
      const f = r.factura!;
      dv.nota = f.tipo === FACTURA_E
        ? await emitirFacturaE({ total: dv.total, cliente: r.nombre || r.email || "", pais: r.pais!, detalle: "Devolución: " + r.detalle }, new Date(), f)
        : await emitirFacturaC(dv.total, new Date(), f.moneda === "DOL" ? "DOL" : "PES", f);
      dv.estado = "emitida"; delete dv.error;
    } catch (e) {
      dv.intentos = (dv.intentos || 0) + 1; dv.error = String((e as Error)?.message || e).slice(0, 300);
      console.error("nota de crédito", id, dv.error);
      if (dv.intentos === MAX_INTENTOS) await alertar(id, "la nota de crédito no salió en 7 días de reintentos: " + dv.error);
    }
    await st.setJSON(id, r);
  }
  if (dv.estado === "emitida" && (await avisar(id, r, dv.nota!))) { dv.estado = "avisada"; await st.setJSON(id, r); }
}

// Una factura recién reservada (menos de 10 minutos, sin intentos) la está emitiendo el aviso de pago: no se toca.
const enCurso = (r: RegFactura) => r.estado === "pendiente" && !r.intentos && !r.error && Date.now() - Date.parse(r.creada) < 10 * 60 * 1000;
export const reintentable = (r: RegFactura) =>
  r.estado === "emitida" || (r.estado === "pendiente" && !enCurso(r) && (r.intentos || 0) < MAX_INTENTOS) ||
  (!!r.devolucion && (r.devolucion.estado === "emitida" || (r.devolucion.estado === "pendiente" && (r.devolucion.intentos || 0) < MAX_INTENTOS)));
