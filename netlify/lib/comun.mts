// Código compartido por las funciones de cobro (fuera de netlify/functions, así no se publica como función).
// Las claves viven en las variables de entorno de Netlify, nunca en el código.

export const SITE = "https://creadores.lukychill.com";

export const PLANS: Record<string, { name: string; usd: number }> = {
  starter: { name: "Plan Starter – Automatización de edición", usd: 150 },
  pro: { name: "Plan Pro – Automatización de edición", usd: 500 },
};
export const SUP = { name: "Mantenimiento y soporte (mensual)", usd: 80 };

// Solo acepta planes propios (evita trucos como "constructor" o "__proto__").
export const esPlan = (k: string) => Object.prototype.hasOwnProperty.call(PLANS, k);

export const json = (b: unknown, status = 200) => Response.json(b, { status });

// Mismo sitio: solo se aceptan pedidos que vienen de la propia página.
export function origenValido(req: Request) {
  const o = req.headers.get("origin");
  if (!o) return true; // algunos navegadores no lo mandan en el mismo sitio
  try {
    const h = new URL(o).hostname;
    return h === "creadores.lukychill.com" || h.endsWith(".netlify.app") || h === "localhost";
  } catch { return false; }
}

export async function cotizacionTarjeta() {
  const d = await fetch("https://dolarapi.com/v1/dolares/tarjeta").then((r) => r.json());
  const rate = Number(d.venta);
  if (!(rate > 0)) throw new Error("Sin cotización");
  return rate;
}
export const arsDe = (usd: number, rate: number) => Math.ceil((usd * rate) / 100) * 100;

// Registro de la venta + mails + aviso por WhatsApp: lo hace el Apps Script "Mails de compra - Lukychill",
// que guarda cada venta una sola vez en la planilla "Ventas - creadores.lukychill.com".
// Devuelve "nueva", "repetida" o "error".
const MAIL_URL = "https://script.google.com/macros/s/AKfycbwi0KeyvEO8aPJEDkcDYssDVJqX2vb9WzHhS2R5ru2ABQ5UfT-Gj3Ym9qqw0XALJuH7/exec";
export async function registrarVenta(d: Record<string, unknown>): Promise<"nueva" | "repetida" | "error"> {
  const clave = Netlify.env.get("MAIL_CLAVE");
  if (!clave) { console.error("registro: falta la variable MAIL_CLAVE"); return "error"; }
  try {
    const r = await fetch(Netlify.env.get("MAIL_URL") || MAIL_URL, {
      method: "POST",
      headers: { "Content-Type": "text/plain" },
      body: JSON.stringify({ ...d, clave }),
    });
    const t = await r.text();
    let res: { ok?: boolean; repetido?: boolean; error?: string } = {};
    try { res = JSON.parse(t); } catch { /* respuesta no JSON */ }
    if (!r.ok || !res.ok) { console.error("registro", r.status, t.slice(0, 160)); return "error"; }
    return res.repetido ? "repetida" : "nueva";
  } catch (e) { console.error("registro", e); return "error"; }
}

// Límite de pedidos por IP que aplica Netlify antes de ejecutar la función.
export const LIMITE = { windowLimit: 15, windowSize: 60, aggregateBy: ["ip", "domain"] as ("ip" | "domain")[] };
