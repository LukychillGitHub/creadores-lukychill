// Crea el cobro de Mercado Pago (Checkout Pro vía Orders API) con el precio en pesos del día (dólar tarjeta).
// El precio lo fija este servidor: la página solo manda el plan y el formato.
// Variable de entorno: MP_ACCESS_TOKEN.
import type { Config, Context } from "@netlify/functions";
import { SUP, SITE, producto, conSoporte, json, origenValido, cotizacionTarjeta, arsDe, permitir, demasiados } from "../lib/comun.mts";
import { mp, planSoporte } from "../lib/mp.mts";
import { reservarCupon } from "../lib/cupones.mts";
import { mailValido, guardarPedido } from "../lib/pedidos.mts";
import { fbpValido, fbcValido } from "../lib/meta.mts";


export default async (req: Request, context: Context) => {
  if (req.method !== "POST") return json({ error: "Método no permitido" }, 405);
  if (!origenValido(req)) return json({ error: "Origen no permitido" }, 403);
  if (!(await permitir(context.ip, "mp", 10, 600))) return demasiados();
  const token = Netlify.env.get("MP_ACCESS_TOKEN");
  if (!token) return json({ error: "Falta configurar el cobro" }, 503);
  let plan = "", fmt = "shorts", sup = false, cupon = "", email = "", medir = false, fbp: string | undefined, fbc: string | undefined;
  try {
    const b = await req.json(); plan = String(b.plan || ""); fmt = String(b.fmt || "shorts"); sup = b.sup === true;
    cupon = String(b.cupon || ""); email = String(b.email || ""); medir = b.medir === true;
    fbp = fbpValido(b.fbp); fbc = fbcValido(b.fbc);
  } catch { /* vacío */ }
  const p = producto(plan, fmt);
  if (!p) return json({ error: "Plan inválido" }, 400);
  if (!conSoporte(plan)) sup = false; // el KIT no lleva soporte
  // Cupón: se reserva un cupo y el precio con descuento lo calcula el servidor (el soporte mensual no lleva descuento).
  let usd = p.usd, ref = p.clave;
  if (cupon) {
    try {
      const c = await reservarCupon(cupon, email, plan, fmt, p.usd);
      if (!c.ok) return json({ error: c.error, cupon: true }, c.status || 409);
      usd = c.usd; ref = p.clave + "-c-" + c.res;
    } catch (e) { console.error("cupon", e); return json({ error: "No se pudo aplicar el cupón. Probá de nuevo.", cupon: true }, 502); }
  }
  // Mail donde el comprador quiere recibir la compra (puede ser distinto al de su cuenta de Mercado Pago).
  // También se guarda si aceptó las cookies de medición: sin eso, la compra no se le avisa a Meta.
  const mail = mailValido(email);
  if (mail || medir) {
    const meta = medir ? { meta: true, fbp, fbc, ip: context.ip, ua: req.headers.get("user-agent")?.slice(0, 500) || undefined } : {};
    try { ref += "-p-" + (await guardarPedido({ ...(mail ? { email: mail } : {}), ...meta })); } catch (e) { console.error("pedido", e); }
  }
  try {
    const rate = await cotizacionTarjeta();
    const ars = (usd: number) => arsDe(usd, rate);
    const monto = ars(usd).toFixed(2);
    const order = await mp("/v1/orders", {
      type: "online",
      processing_mode: "manual",
      total_amount: monto,
      external_reference: ref + (sup ? "-soporte" : ""),
      items: [{ title: p.name, unit_price: monto, quantity: 1 }],
      config: {
        online: {
          success_url: SITE + "/comprar.html?pago=ok",
          pending_url: SITE + "/comprar.html?pago=pendiente",
          failure_url: SITE + "/comprar.html?pago=error",
          auto_return: "approved",
        },
      },
    }, token);
    const out: Record<string, unknown> = { pago: order.checkout_url, monto: ars(usd), cotizacion: rate };
    if (sup) {
      const sub = await planSoporte(token, ars(SUP.usd));
      out.soporte = sub.init_point || "https://www.mercadopago.com.ar/subscriptions/checkout?preapproval_plan_id=" + sub.id;
      out.montoSoporte = sub.auto_recurring?.transaction_amount || ars(SUP.usd);
    }
    return json(out);
  } catch (e) {
    console.error(e);
    return json({ error: "No se pudo crear el pago" }, 502);
  }
};

export const config: Config = {
  path: "/api/crear-pago",
  method: ["POST"],
};
