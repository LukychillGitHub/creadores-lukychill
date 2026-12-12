// Revisa un cupón para mostrar el descuento en el carrito. No reserva nada: la reserva se hace al crear el pago.
import type { Config, Context } from "@netlify/functions";
import { producto, json, origenValido, permitir, demasiados } from "../lib/comun.mts";
import { revisarCupon } from "../lib/cupones.mts";

export default async (req: Request, context: Context) => {
  if (req.method !== "POST") return json({ error: "Método no permitido" }, 405);
  if (!origenValido(req)) return json({ error: "Origen no permitido" }, 403);
  // Pocos intentos por IP: así no se pueden adivinar códigos ni probar mails en masa.
  if (!(await permitir(context.ip, "cupon", 8, 600))) return demasiados();
  let b: Record<string, unknown> = {};
  try { b = await req.json(); } catch { /* vacío */ }
  const plan = String(b.plan || ""), fmt = String(b.fmt || "shorts");
  const p = producto(plan, fmt);
  if (!p) return json({ error: "Plan inválido" }, 400);
  try {
    const r = await revisarCupon(b.codigo, b.email, plan, p.usd);
    if (!r.ok) return json({ error: r.error }, 409);
    return json({ codigo: r.codigo, pct: r.pct, usd: r.usd, usdLista: p.usd });
  } catch (e) {
    console.error("cupon", e);
    return json({ error: "No se pudo revisar el cupón. Probá de nuevo." }, 502);
  }
};

export const config: Config = { path: "/api/cupon", method: ["POST"] };
