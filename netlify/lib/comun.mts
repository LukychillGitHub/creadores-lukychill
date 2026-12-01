// Código compartido por las funciones de cobro (fuera de netlify/functions, así no se publica como función).
// Las claves viven en las variables de entorno de Netlify, nunca en el código.
import { getStore } from "@netlify/blobs";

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

// Límite de pedidos por IP. Cada pedido deja una marca en Netlify Blobs (una por pedido, sin contadores
// compartidos) y se cuentan las marcas recientes de esa IP. Si el almacenamiento falla, deja pasar
// (el cobro no se corta por esto) y queda en los registros.
export async function permitir(ip: string, accion: string, max: number, segundos: number) {
  try {
    const store = getStore({ name: "limite-pedidos", consistency: "strong" });
    const pref = accion + "/" + (ip || "sin-ip").replace(/[^0-9a-fA-F:.]/g, "_") + "/";
    const ahora = Date.now();
    const { blobs } = await store.list({ prefix: pref });
    let recientes = 0;
    for (const b of blobs) {
      const t = Number(b.key.slice(pref.length).split("-")[0]);
      if (ahora - t < segundos * 1000) recientes++;
      else store.delete(b.key).catch(() => {});
    }
    if (recientes >= max) return false;
    await store.set(pref + ahora + "-" + crypto.randomUUID().slice(0, 8), "1");
    return true;
  } catch (e) { console.error("limite", e); return true; }
}
export const demasiados = () => json({ error: "Demasiados intentos. Probá de nuevo en unos minutos." }, 429);
