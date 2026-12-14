// Mercado Pago avisa acá cada pago. No se confía en lo que llega: se vuelve a consultar el pago con
// nuestra clave. Si es una venta aprobada de un plan real, se registra (planilla + mails + WhatsApp)
// vía el Apps Script. Si el registro falla, se responde error para que Mercado Pago reintente.
// Variables de entorno: MP_ACCESS_TOKEN, MAIL_CLAVE, META_CAPI_TOKEN (opcional).
import type { Config } from "@netlify/functions";
import { cotizacionTarjeta, registrarVenta, guardarVentaSoporte, leerClave, producto } from "../lib/comun.mts";
import { facturarVenta, registrarDevolucion } from "../lib/facturas.mts";
import { leerReserva, confirmarCupon } from "../lib/cupones.mts";
import { leerPedido } from "../lib/pedidos.mts";

// Referencia: "plan-formato" (+ "-c-<reserva del cupón>") (+ "-soporte"), por ejemplo "kit-shorts",
// "pro-combo-soporte" o "starter-shorts-c-1a2b3c4d5e6f7a8b". Se aceptan también las viejas "starter" y "pro" (formato Shorts).
// "-p-<pedido>" lleva el mail donde el comprador quiere recibir la compra.
const REF = /^(kit|starter|pro)(-(shorts|horizontal|combo))?(-c-[a-f0-9]{16})?(-p-[a-f0-9]{12})?(-soporte)?$/;
const clavePlan = (ref: string) => ref.replace(/-soporte$/, "").replace(/-p-[a-f0-9]{12}$/, "").replace(/-c-[a-f0-9]{16}$/, "");
const pedidoDe = (ref: string) => (ref.match(/-p-([a-f0-9]{12})/) || [])[1] || "";
const reservaDe = (ref: string) => (ref.match(/-c-([a-f0-9]{16})/) || [])[1] || "";

// Compra en pesos para Meta (API de Conversiones). Así las ventas de Mercado Pago cuentan en los anuncios.
// Solo se manda si el comprador aceptó las cookies de medición (queda guardado en su pedido).
const META_PIXEL = "1249866514223902";
async function sha256(t: string) {
  const b = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(t.trim().toLowerCase()));
  return [...new Uint8Array(b)].map((x) => x.toString(16).padStart(2, "0")).join("");
}
async function avisarMeta(d: { id: string; email?: string; plan: string; moneda: string; monto: number }) {
  const token = Netlify.env.get("META_CAPI_TOKEN");
  if (!token) return;
  try {
    const user_data: Record<string, unknown> = {};
    if (d.email) user_data.em = [await sha256(d.email)];
    const r = await fetch(`https://graph.facebook.com/v25.0/${META_PIXEL}/events?access_token=${encodeURIComponent(token)}`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ data: [{
        event_name: "Purchase", event_time: Math.floor(Date.now() / 1000), event_id: d.id, action_source: "website",
        event_source_url: "https://creadores.lukychill.com/comprar.html", user_data,
        custom_data: { currency: d.moneda || "ARS", value: d.monto, content_name: d.plan },
      }] }),
    });
    console.log("meta", r.status);
  } catch (e) { console.error("meta", e); }
}

// En pesos el monto depende del dólar del día: se marca para revisar si quedó por debajo del 80 % esperado.
// Si no se puede verificar (sin cotización), también se marca para revisar.
async function montoRaro(plan: string, moneda: string, monto: number, usdCupon?: number) {
  const k = leerClave(plan), usd = usdCupon ?? (k ? producto(k.plan, k.fmt)?.usd : undefined);
  if (!usd || moneda !== "ARS" || !(monto > 0)) return true;
  try { return monto < usd * (await cotizacionTarjeta()) * 0.8; } catch { return true; }
}

type Venta = { id: string; email?: string; payerId?: string; nombre: string; plan: string; moneda: string; monto: number; soporte: boolean; reserva?: string; pedido?: string };
async function procesar(d: Venta) {
  // Si eligió otro mail en el carrito, la compra y la factura van a ese mail (el de Mercado Pago queda anotado aparte).
  const emailPago = d.email;
  let medir = false; // solo si aceptó las cookies de medición en la página
  if (d.pedido) { const ped = await leerPedido(d.pedido); if (ped?.email) d.email = ped.email; medir = ped?.meta === true; }
  // Cupón: el monto esperado es el de la reserva (calculado por el servidor), y la reserva tiene que ser de este mismo plan.
  let usdCupon: number | undefined, cupon = "", problemaCupon = "";
  if (d.reserva) {
    const r = await leerReserva(d.reserva);
    if (!r || r.plan + "-" + r.fmt !== d.plan) problemaCupon = "la reserva del cupón no corresponde a este plan";
    else {
      usdCupon = r.usd; cupon = `${r.cupon} (-${r.pct} %)`;
      problemaCupon = await confirmarCupon(d.reserva, { medio: "mp", pagador: d.payerId ? String(d.payerId) : "", venta: d.id });
    }
  }
  const raro = await montoRaro(d.plan, d.moneda, d.monto, usdCupon);
  const alertas = [
    raro ? "el monto es menor al esperado para este plan (o no se pudo verificar)" : "",
    problemaCupon ? "cupón: " + problemaCupon : "",
  ].filter(Boolean);
  const alerta = alertas.length ? "REVISAR: " + alertas.join("; ") + ". No entregar hasta revisar." : "";
  const r = await registrarVenta({
    id: d.id, email: d.email, nombre: d.nombre, plan: d.plan, moneda: d.moneda, monto: d.monto,
    soporte: false, soportePedido: d.soporte, medio: "Mercado Pago", ...(cupon ? { cupon } : {}), ...(alerta ? { alerta } : {}),
    ...(emailPago && emailPago !== d.email ? { emailPago } : {}),
  });
  if (r === "error") return false;
  // Si pidió soporte, se guarda para revisar cada día si activó y paga la suscripción.
  // Factura C automática (ARCA) de lo cobrado en pesos. Si falla, queda pendiente y se reintenta cada hora.
  if (d.moneda === "ARS" && d.monto > 0) {
    const k = leerClave(d.plan), p = k ? producto(k.plan, k.fmt) : null;
    await facturarVenta(d.id, { total: d.monto, email: d.email, nombre: d.nombre, detalle: p?.name || d.plan });
  }
  if (d.soporte) await guardarVentaSoporte(d.id, { medio: "mp", email: emailPago || d.email, payerId: d.payerId ? String(d.payerId) : undefined });
  if (r === "nueva" && !alerta && medir) await avisarMeta(d);
  return true;
}

export default async (req: Request) => {
  const ok = () => new Response("ok", { status: 200 });
  const reintentar = () => new Response("reintentar", { status: 500 });
  const token = Netlify.env.get("MP_ACCESS_TOKEN");
  if (!token) return reintentar();
  const u = new URL(req.url);
  let b: Record<string, any> = {};
  try { b = await req.json(); } catch { /* puede venir sin cuerpo */ }
  const tipo = String(b.type || b.topic || u.searchParams.get("type") || u.searchParams.get("topic") || "");
  const id = String(b.data?.id || u.searchParams.get("data.id") || u.searchParams.get("id") || "");
  if (!/^[A-Za-z0-9]{5,40}$/.test(id)) return ok();
  const get = async (path: string) => {
    const r = await fetch("https://api.mercadopago.com" + path, { headers: { Authorization: "Bearer " + token } });
    if (!r.ok) { console.error("mp", path.split("/")[2], r.status); return null; }
    return await r.json();
  };
  try {
    // El mismo pedido puede avisar como "payment" y como "order": la clave es el id del pedido.
    if (tipo === "payment" && /^\d+$/.test(id)) {
      const p = await get("/v1/payments/" + id);
      const ref = String(p?.external_reference || "");
      if (!p || !REF.test(ref)) return ok();
      // Devolución (total o contracargo) o devolución parcial de una venta aprobada: va la nota de crédito.
      const ventaId = "mp-" + (p.order?.id || p.id);
      if (p.status === "refunded" || p.status === "charged_back") {
        await registrarDevolucion(ventaId, { parcial: false, origen: "Mercado Pago: " + p.status });
        return ok();
      }
      if (p.status === "approved" && Number(p.transaction_amount_refunded) > 0) {
        await registrarDevolucion(ventaId, { parcial: true, origen: "Mercado Pago: devolución parcial" });
        return ok();
      }
      if (p.status !== "approved") return ok();
      const nombre = [p.payer?.first_name, p.payer?.last_name].filter(Boolean).join(" ") ||
        [p.additional_info?.payer?.first_name, p.additional_info?.payer?.last_name].filter(Boolean).join(" ");
      const listo = await procesar({
        id: "mp-" + (p.order?.id || p.id), email: p.payer?.email, payerId: p.payer?.id, nombre, plan: clavePlan(ref),
        moneda: p.currency_id || "ARS", monto: Number(p.transaction_amount), soporte: ref.endsWith("-soporte"), reserva: reservaDe(ref), pedido: pedidoDe(ref),
      });
      return listo ? ok() : reintentar();
    } else if (tipo === "order") {
      const o = await get("/v1/orders/" + id);
      const ref = String(o?.external_reference || "");
      if (!o || !REF.test(ref)) return ok();
      if (o.status === "refunded") { await registrarDevolucion("mp-" + o.id, { parcial: false, origen: "Mercado Pago: orden devuelta" }); return ok(); }
      if (/partially_refunded/.test(String(o.status_detail || ""))) { await registrarDevolucion("mp-" + o.id, { parcial: true, origen: "Mercado Pago: devolución parcial" }); return ok(); }
      if (o.status !== "processed") return ok();
      const pay = o.transactions?.payments?.[0] || {};
      const listo = await procesar({
        id: "mp-" + o.id, email: o.payer?.email, nombre: [o.payer?.first_name, o.payer?.last_name].filter(Boolean).join(" "),
        plan: clavePlan(ref), moneda: o.currency || "ARS",
        monto: Number(pay.paid_amount || o.total_paid_amount || o.total_amount), soporte: ref.endsWith("-soporte"), reserva: reservaDe(ref), pedido: pedidoDe(ref),
      });
      return listo ? ok() : reintentar();
    }
  } catch (e) { console.error(e); return reintentar(); }
  return ok();
};

export const config: Config = {
  path: "/api/mp-webhook",
  method: ["POST"],
};
