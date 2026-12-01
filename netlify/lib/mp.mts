// Llamadas a la API de Mercado Pago (compartido por crear-pago y soporte-mensual).
import { SUP, SITE } from "./comun.mts";

export async function mp(path: string, body: unknown, token: string, method = "POST") {
  const r = await fetch("https://api.mercadopago.com" + path, {
    method: body === undefined ? "GET" : method,
    headers: {
      Authorization: "Bearer " + token,
      "Content-Type": "application/json",
      "X-Idempotency-Key": crypto.randomUUID(),
    },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  const d = await r.json();
  if (!r.ok) throw new Error("Mercado Pago " + r.status + ": " + (d.message || "error"));
  return d;
}

// Un solo plan de suscripción para el soporte; se reutiliza (su monto lo actualiza soporte-mensual el día 1).
export async function planSoporte(token: string, monto: number) {
  const l = await mp("/preapproval_plan/search?status=active&limit=50", undefined, token);
  const f = (l.results || []).find((x: { reason: string }) => x.reason === SUP.name);
  if (f) return f;
  return await mp("/preapproval_plan", {
    reason: SUP.name,
    auto_recurring: { frequency: 1, frequency_type: "months", transaction_amount: monto, currency_id: "ARS" },
    back_url: SITE + "/comprar.html?pago=soporte",
  }, token);
}
