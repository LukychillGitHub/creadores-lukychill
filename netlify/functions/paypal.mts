// Crea y captura cobros de PayPal (Orders API v2) en dólares. Los montos se fijan acá, nunca en la página.
// Al capturar se controla que el monto y el producto (plan + formato) coincidan con PRECIOS; si no, la compra queda "a revisar".
// Cada venta se registra (planilla + mails + WhatsApp) vía el Apps Script.
// Variables de entorno: PAYPAL_SECRET (prueba), PAYPAL_LIVE_SECRET (real), MAIL_CLAVE.
import type { Config, Context } from "@netlify/functions";
import { facturarVenta } from "../lib/facturas.mts";
import { reservarCupon, leerReserva, confirmarCupon, pagadorYaUso } from "../lib/cupones.mts";
import { mailValido, guardarPedido, leerPedido } from "../lib/pedidos.mts";
import { enviarMeta, fbpValido, fbcValido } from "../lib/meta.mts";
// custom_id del pedido de PayPal: "c-<reserva del cupón>" y/o "p-<pedido>", separados por "|".
const reservaDe = (c: string) => (c.match(/(?:^|\|)c-([a-f0-9]{16})/) || [])[1] || "";
const pedidoDe = (c: string) => (c.match(/(?:^|\|)p-([a-f0-9]{12})/) || [])[1] || "";
import { SUP, SITE, producto, leerClave, conSoporte, json, origenValido, registrarVenta, guardarVentaSoporte, ventasSoporte, permitir, demasiados } from "../lib/comun.mts";

import { live, clientId, pp } from "../lib/paypal-api.mts";

// Plan de suscripción mensual del soporte: se busca por nombre y, si no existe, se crea una sola vez.
let supPlan = "";
async function supPlanId() {
  if (supPlan) return supPlan;
  const l = await pp("/v1/billing/plans?page_size=20");
  const f = (l.plans || []).find((x: { name: string; status: string }) => x.name === SUP.name && x.status === "ACTIVE");
  if (f) return (supPlan = f.id);
  const prod = await pp("/v1/catalogs/products", { name: "Mantenimiento y soporte", type: "SERVICE", category: "SOFTWARE" });
  const plan = await pp("/v1/billing/plans", {
    product_id: prod.id,
    name: SUP.name,
    status: "ACTIVE",
    billing_cycles: [{
      frequency: { interval_unit: "MONTH", interval_count: 1 },
      tenure_type: "REGULAR", sequence: 1, total_cycles: 0,
      pricing_scheme: { fixed_price: { value: SUP.usd.toFixed(2), currency_code: "USD" } },
    }],
    payment_preferences: { auto_bill_outstanding: true, payment_failure_threshold: 2 },
  });
  return (supPlan = plan.id);
}

export default async (req: Request, context: Context) => {
  if (req.method !== "POST") return json({ error: "Método no permitido" }, 405);
  if (!origenValido(req)) return json({ error: "Origen no permitido" }, 403);
  let b: Record<string, unknown> = {};
  try { b = await req.json(); } catch { /* vacío */ }
  try {
    if (b.action === "config") return json({ clientId: clientId(), live: live() });
    const limite = b.action === "capture" ? 20 : 10;
    if (!(await permitir(context.ip, "pp", limite, 600))) return demasiados();

    if (b.action === "create") {
      const plan = String(b.plan || ""), fmt = String(b.fmt || "shorts");
      const p = producto(plan, fmt);
      if (!p) return json({ error: "Plan inválido" }, 400);
      // Cupón: se reserva un cupo y el precio con descuento lo fija el servidor.
      let usd = p.usd, res = "";
      if (b.cupon) {
        const c = await reservarCupon(b.cupon, b.email, plan, fmt, p.usd);
        if (!c.ok) return json({ error: c.error, cupon: true }, c.status || 409);
        usd = c.usd; res = c.res;
      }
      // Mail donde el comprador quiere recibir la compra (puede ser distinto al de su cuenta de PayPal).
      // Si aceptó las cookies de medición, también los datos para avisarle la compra a Meta.
      const mail = mailValido(b.email), medir = b.medir === true;
      let pedido = "";
      if (mail || medir) {
        const meta = medir ? { meta: true, fbp: fbpValido(b.fbp), fbc: fbcValido(b.fbc), ip: context.ip, ua: req.headers.get("user-agent")?.slice(0, 500) || undefined } : {};
        try { pedido = await guardarPedido({ ...(mail ? { email: mail } : {}), ...meta }); } catch (e) { console.error("pedido", e); }
      }
      const custom = [res ? "c-" + res : "", pedido ? "p-" + pedido : ""].filter(Boolean).join("|");
      const v = usd.toFixed(2);
      const o = await pp("/v2/checkout/orders", {
        intent: "CAPTURE",
        purchase_units: [{
          reference_id: p.clave,
          ...(custom ? { custom_id: custom } : {}),
          description: p.name,
          amount: { currency_code: "USD", value: v, breakdown: { item_total: { currency_code: "USD", value: v } } },
          items: [{ name: p.name, quantity: "1", unit_amount: { currency_code: "USD", value: v }, category: "DIGITAL_GOODS" }],
        }],
        application_context: { brand_name: "Lukychill", shipping_preference: "NO_SHIPPING", user_action: "PAY_NOW" },
      });
      return json({ id: o.id });
    }

    if (b.action === "capture") {
      const id = String(b.id || "");
      if (!/^[A-Z0-9]{10,40}$/.test(id)) return json({ error: "Pedido inválido" }, 400);
      // Antes de cobrar: si el pedido tiene cupón y esta cuenta de PayPal ya lo usó, no se cobra.
      const previo = await pp("/v2/checkout/orders/" + id);
      const resPrevio = reservaDe(String(previo.purchase_units?.[0]?.custom_id || ""));
      const pagadorPrevio = String(previo.payer?.payer_id || "");
      if (resPrevio) {
        const r = await leerReserva(resPrevio);
        if (r && (await pagadorYaUso(r.cupon, "pp", pagadorPrevio, "pp-orden-" + id))) {
          return json({ status: "CUPON_USADO", error: "Esta cuenta de PayPal ya usó el cupón. No se te cobró nada." });
        }
      }
      const c = await pp("/v2/checkout/orders/" + id + "/capture", {});
      if (c.status !== "COMPLETED") return json({ status: c.status });

      const u = c.purchase_units?.[0] || {}, cap = u.payments?.captures?.[0] || {};
      const plan = String(u.reference_id || ""), k = leerClave(plan), p = k ? producto(k.plan, k.fmt) : null;
      const monto = Number(cap.amount?.value), moneda = String(cap.amount?.currency_code || "");
      // Si eligió otro mail en el carrito, la compra y la factura van a ese mail.
      const ped = await leerPedido(pedidoDe(String(u.custom_id || "")));
      const cliente = {
        email: ped?.email || c.payer?.email_address,
        ...(ped?.email && ped.email !== c.payer?.email_address ? { emailPago: c.payer?.email_address } : {}),
        nombre: [c.payer?.name?.given_name, c.payer?.name?.surname].filter(Boolean).join(" "),
      };
      const ventaId = "pp-" + (cap.id || id);

      // Cupón: el monto esperado sale de la reserva (calculada acá), que tiene que ser de este mismo plan.
      const res = reservaDe(String(u.custom_id || ""));
      let esperado = p?.usd, cupon = "", problemaCupon = "";
      if (res) {
        const r = await leerReserva(res);
        if (!r || r.plan + "-" + r.fmt !== plan) { problemaCupon = "la reserva del cupón no corresponde a este plan"; esperado = p?.usd; }
        else {
          esperado = r.usd; cupon = `${r.cupon} (-${r.pct} %)`;
          problemaCupon = await confirmarCupon(res, { medio: "pp", pagador: String(c.payer?.payer_id || pagadorPrevio), venta: ventaId });
        }
      }

      // Control: el cobro tiene que ser de un plan real, en USD y por el monto exacto que fija este servidor.
      if (!p || esperado === undefined || moneda !== "USD" || cap.status !== "COMPLETED" || Math.abs(monto - esperado) > 0.001 || problemaCupon) {
        console.error("pago sospechoso", { id, plan, monto, moneda, capStatus: cap.status });
        await registrarVenta({
          ...cliente, id: ventaId, medio: "PayPal", plan: plan || "desconocido", moneda,
          monto: isFinite(monto) ? monto : "", soporte: false, soportePedido: b.sup === true && !!k && conSoporte(k.plan),
          ...(cupon ? { cupon } : {}),
          alerta: "REVISAR: " + (problemaCupon ? "cupón: " + problemaCupon : "el monto o el plan no coinciden con los precios") + ". No entregar hasta revisar.",
        });
        return json({ status: "REVIEW" });
      }

      // El soporte no se da por pagado acá: se cobra aparte, con la suscripción.
      const soportePedido = b.sup === true && !!k && conSoporte(k.plan);
      const r = await registrarVenta({
        ...cliente, id: ventaId, medio: "PayPal", plan, moneda: "USD", monto,
        soporte: false, soportePedido, ...(cupon ? { cupon } : {}),
      });
      if (r === "error") console.error("PAGO COBRADO SIN REGISTRAR", ventaId, plan, monto, cliente.email);
      // Compra para Meta (API de Conversiones), con el mismo id que manda el píxel desde la página: cuenta una sola vez.
      if (ped?.meta) context.waitUntil(enviarMeta({
        nombre: "Purchase", id: ventaId, url: SITE + "/comprar.html",
        usuario: { email: cliente.email, ip: ped.ip, ua: ped.ua, fbp: ped.fbp, fbc: ped.fbc },
        datos: { currency: "USD", value: monto, content_ids: [plan], content_type: "product", num_items: 1 },
      }));
      // Factura: C en dólares si el comprador es de Argentina, E (exportación) si es del exterior.
      const pais = String(c.payer?.address?.country_code || "");
      // En segundo plano, para no demorar la respuesta al comprador (si falla, la reintenta facturas-pendientes).
      context.waitUntil(facturarVenta(ventaId, { total: monto, email: cliente.email, nombre: cliente.nombre, detalle: p.name, moneda: "DOL", pais }));
      if (soportePedido) {
        // Se anota la venta y el pedido de PayPal, para unir después la suscripción con esta venta.
        await guardarVentaSoporte(ventaId, { medio: "pp", email: c.payer?.email_address || cliente.email });
        try { await ventasSoporte().set("pp-orden/" + id, ventaId); } catch (e) { console.error("soporte-ventas", e); }
      }
      return json({ status: "COMPLETED", venta: ventaId });
    }

    if (b.action === "subscribe") {
      // Venta a la que pertenece esta suscripción (la página manda el id del pedido de PayPal recién pagado).
      const orden = String(b.orden || "");
      let ventaId = "";
      if (/^[A-Z0-9]{10,40}$/.test(orden)) {
        try { ventaId = String((await ventasSoporte().get("pp-orden/" + orden)) || ""); } catch (e) { console.error("soporte-ventas", e); }
      }
      const s = await pp("/v1/billing/subscriptions", {
        plan_id: await supPlanId(),
        ...(ventaId ? { custom_id: ventaId } : {}),
        application_context: {
          brand_name: "Lukychill", locale: "es-AR", shipping_preference: "NO_SHIPPING", user_action: "SUBSCRIBE_NOW",
          return_url: SITE + "/comprar.html?pago=soporte",
          cancel_url: SITE + "/comprar.html?pago=cancelado",
        },
      });
      const a = (s.links || []).find((x: { rel: string }) => x.rel === "approve");
      if (!a) throw new Error("Sin link de suscripción");
      if (ventaId) await guardarVentaSoporte(ventaId, { medio: "pp", subs: [s.id] });
      return json({ url: a.href });
    }
    return json({ error: "Acción inválida" }, 400);
  } catch (e) {
    console.error(e);
    return json({ error: "No se pudo procesar el pago" }, 502);
  }
};

export const config: Config = {
  path: "/api/paypal",
  method: ["POST"],
};
