// Tarea programada: el día 1 de cada mes pasa el soporte mensual al dólar tarjeta del día,
// en el plan de suscripción de Mercado Pago y en cada suscripción activa.
// Las funciones programadas de Netlify no tienen URL pública: nadie de afuera puede dispararla.
// 15:00 UTC = 12:00 en Argentina (UTC-3, sin horario de verano).
import type { Config } from "@netlify/functions";
import { SUP, cotizacionTarjeta, arsDe } from "../lib/comun.mts";
import { mp, planSoporte } from "../lib/mp.mts";

export default async () => {
  const token = Netlify.env.get("MP_ACCESS_TOKEN");
  if (!token) { console.error("soporte-mensual: falta MP_ACCESS_TOKEN"); return; }
  try {
    const monto = arsDe(SUP.usd, await cotizacionTarjeta());
    const plan = await planSoporte(token, monto);
    const ar = { transaction_amount: monto, currency_id: "ARS" };
    if (plan.auto_recurring?.transaction_amount !== monto) await mp("/preapproval_plan/" + plan.id, { auto_recurring: ar }, token, "PUT");
    let n = 0, err = 0;
    for (let off = 0; off < 1000; off += 50) {
      const s = await mp("/preapproval/search?preapproval_plan_id=" + plan.id + "&status=authorized&limit=50&offset=" + off, undefined, token);
      for (const x of s.results || []) {
        if (x.auto_recurring?.transaction_amount === monto) continue;
        try { await mp("/preapproval/" + x.id, { auto_recurring: ar }, token, "PUT"); n++; } catch (e) { console.error(e); err++; }
      }
      if ((s.results || []).length < 50) break;
    }
    console.log("soporte-mensual", { monto, actualizadas: n, errores: err });
  } catch (e) {
    console.error("soporte-mensual", e);
  }
};

export const config: Config = {
  schedule: "0 15 1 * *",
};
