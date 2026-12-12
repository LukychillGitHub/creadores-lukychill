// Tarea programada: cada 3 horas revisa si alguna venta facturada en los últimos 120 días se devolvió en PayPal
// o en Mercado Pago (por si el aviso de Mercado Pago no llegó). Si se devolvió, emite la nota de crédito.
// Las funciones programadas no tienen URL pública.
import type { Config } from "@netlify/functions";
import { facturasStore, registrarDevolucion, type RegFactura } from "../lib/facturas.mts";
import { pp } from "../lib/paypal-api.mts";

const DIAS = 120;

async function estadoPayPal(captura: string) {
  const c = await pp("/v2/payments/captures/" + captura);
  return String(c.status || "");
}
async function estadoMP(orden: string, token: string) {
  const r = await fetch("https://api.mercadopago.com/v1/orders/" + orden, { headers: { Authorization: "Bearer " + token } });
  if (r.ok) { const o = await r.json(); return { status: String(o.status || ""), detalle: String(o.status_detail || "") }; }
  // Ventas viejas registradas con el id del pago en vez del de la orden.
  const p = await fetch("https://api.mercadopago.com/v1/payments/" + orden, { headers: { Authorization: "Bearer " + token } });
  if (!p.ok) throw new Error("Mercado Pago " + p.status);
  const j = await p.json();
  return { status: String(j.status || ""), detalle: Number(j.transaction_amount_refunded) > 0 ? "partially_refunded" : "" };
}

export default async () => {
  const st = facturasStore(), mpToken = Netlify.env.get("MP_ACCESS_TOKEN") || "";
  const { blobs } = await st.list();
  const desde = Date.now() - DIAS * 86400e3;
  let revisadas = 0, devueltas = 0;
  for (const b of blobs) {
    const r = (await st.get(b.key, { type: "json" })) as RegFactura | null;
    if (!r || r.devolucion || r.estado === "anulada" || Date.parse(r.creada) < desde) continue;
    try {
      if (b.key.startsWith("pp-")) {
        const s = await estadoPayPal(b.key.slice(3));
        revisadas++;
        if (s === "REFUNDED") { await registrarDevolucion(b.key, { parcial: false, origen: "PayPal: devuelto" }); devueltas++; }
        else if (s === "PARTIALLY_REFUNDED") { await registrarDevolucion(b.key, { parcial: true, origen: "PayPal: devolución parcial" }); devueltas++; }
      } else if (b.key.startsWith("mp-") && mpToken) {
        const s = await estadoMP(b.key.slice(3), mpToken);
        revisadas++;
        if (s.status === "refunded" || s.status === "charged_back") { await registrarDevolucion(b.key, { parcial: false, origen: "Mercado Pago: " + s.status }); devueltas++; }
        else if (/partially_refunded/.test(s.detalle)) { await registrarDevolucion(b.key, { parcial: true, origen: "Mercado Pago: devolución parcial" }); devueltas++; }
      }
    } catch (e) { console.error("devoluciones", b.key, e); }
  }
  console.log("devoluciones", { revisadas, devueltas });
};

export const config: Config = { schedule: "0 */3 * * *" };
