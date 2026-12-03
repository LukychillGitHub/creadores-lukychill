// Tarea programada: todos los días revisa la suscripción de soporte de cada venta que lo pidió
// y lo anota en la columna "Soporte" de la planilla de ventas:
//   Activo       la suscripción está al día
//   Sin pagar    está activa pero el último cobro falló, o está pausada/suspendida
//   Cancelado    la persona (o el sistema) la canceló
//   Sin activar  pagó el armado pero nunca activó la suscripción
// Las ventas que pidieron soporte las guardan mp-webhook y paypal (Netlify Blobs, "soporte-ventas").
// Las funciones programadas no tienen URL pública. 15:00 UTC = 12:00 en Argentina.
// Variables de entorno: MP_ACCESS_TOKEN, PAYPAL_SECRET / PAYPAL_LIVE_SECRET, MAIL_CLAVE.
import type { Config } from "@netlify/functions";
import { SUP, planilla, ventasSoporte, type VentaSoporte } from "../lib/comun.mts";
import { mp } from "../lib/mp.mts";

type Estado = "Activo" | "Sin pagar" | "Cancelado" | "Sin activar";
// Si una venta tiene más de una suscripción (por ejemplo, la activó dos veces), vale la mejor.
const ORDEN: Estado[] = ["Activo", "Sin pagar", "Cancelado", "Sin activar"];
const mejor = (l: Estado[]) => ORDEN.find((e) => l.includes(e)) || "Sin activar";

// Mercado Pago: pending = nunca cargó un medio de pago; authorized = activa (semáforo yellow/red = cobro fallido);
// paused = pausada; canceled = cancelada.
function estadoMp(x: { status?: string; summarized?: { semaphore?: string } }): Estado {
  const sem = String(x.summarized?.semaphore || "");
  if (x.status === "authorized") return sem === "yellow" || sem === "red" ? "Sin pagar" : "Activo";
  if (x.status === "paused") return "Sin pagar";
  if (x.status === "canceled" || x.status === "cancelled") return "Cancelado";
  return "Sin activar";
}
// PayPal: ACTIVE (con cobros fallidos = Sin pagar), SUSPENDED, CANCELLED, EXPIRED, APPROVAL_PENDING/APPROVED.
function estadoPp(x: { status?: string; billing_info?: { failed_payments_count?: number } }): Estado {
  if (x.status === "ACTIVE") return (x.billing_info?.failed_payments_count || 0) > 0 ? "Sin pagar" : "Activo";
  if (x.status === "SUSPENDED") return "Sin pagar";
  if (x.status === "CANCELLED" || x.status === "EXPIRED") return "Cancelado";
  return "Sin activar";
}

// --- Mercado Pago: todas las suscripciones del plan de soporte, de una vez ---
async function suscripcionesMp(token: string) {
  const l = await mp("/preapproval_plan/search?limit=50", undefined, token);
  const planes = (l.results || []).filter((x: { reason: string }) => x.reason === SUP.name).map((x: { id: string }) => x.id);
  const subs: Record<string, any>[] = [];
  for (const plan of planes) {
    for (let off = 0; off < 2000; off += 50) {
      const s = await mp(`/preapproval/search?preapproval_plan_id=${plan}&limit=50&offset=${off}`, undefined, token);
      subs.push(...(s.results || []));
      if ((s.results || []).length < 50) break;
    }
  }
  return subs;
}
// La búsqueda no devuelve el email: si no coincide el payer_id, se busca por email.
async function estadoVentaMp(v: VentaSoporte, subs: Record<string, any>[], token: string): Promise<Estado> {
  let mias = v.payerId ? subs.filter((x) => String(x.payer_id) === v.payerId) : [];
  if (!mias.length && v.email) {
    const ids = new Set(subs.map((x) => x.preapproval_plan_id));
    const r = await mp("/preapproval/search?payer_email=" + encodeURIComponent(v.email) + "&limit=50", undefined, token);
    mias = (r.results || []).filter((x: { preapproval_plan_id?: string }) => ids.has(x.preapproval_plan_id) || !ids.size);
  }
  return mejor(mias.map(estadoMp));
}

// --- PayPal: cada suscripción guardada se consulta por su id ---
const PP_LIVE_ID = "BAAUvaonxTFQO6SJpw5N7x_rqKRw8Tr8gmFvffjAsSWJ--1aWt6PuARSLo-zv2qmilzetO3UwVopfrrrYI";
const PP_SANDBOX_ID = "BAAk-I71iPAhmf9pzDyJctorVUX4kFwh9zUrQQFHC6beXIShL6WyxqiXQwFVjZXtUHKAGQHvW1U7EgHpLQ";
async function tokenPp() {
  const liveSec = Netlify.env.get("PAYPAL_LIVE_SECRET"), sec = liveSec || Netlify.env.get("PAYPAL_SECRET");
  if (!sec) return null;
  const base = liveSec ? "https://api-m.paypal.com" : "https://api-m.sandbox.paypal.com";
  const r = await fetch(base + "/v1/oauth2/token", {
    method: "POST",
    headers: { Authorization: "Basic " + btoa((liveSec ? PP_LIVE_ID : PP_SANDBOX_ID) + ":" + sec), "Content-Type": "application/x-www-form-urlencoded" },
    body: "grant_type=client_credentials",
  });
  if (!r.ok) throw new Error("PayPal auth " + r.status);
  return { base, token: (await r.json()).access_token as string };
}
async function estadoVentaPp(v: VentaSoporte, pp: { base: string; token: string }): Promise<Estado> {
  const l: Estado[] = [];
  for (const id of v.subs || []) {
    if (!/^I-[A-Z0-9]{6,30}$/.test(id)) continue;
    const r = await fetch(pp.base + "/v1/billing/subscriptions/" + id, { headers: { Authorization: "Bearer " + pp.token } });
    if (r.ok) l.push(estadoPp(await r.json()));
    else if (r.status !== 404) throw new Error("PayPal " + r.status);
  }
  return mejor(l);
}

export default async () => {
  try {
    const store = ventasSoporte();
    const { blobs } = await store.list();
    const ventas = blobs.map((b) => b.key).filter((k) => !k.startsWith("pp-orden/"));
    if (!ventas.length) { console.log("soporte-estado: sin ventas con soporte"); return; }

    const mpToken = Netlify.env.get("MP_ACCESS_TOKEN");
    let subsMp: Record<string, any>[] | null = null, pp: Awaited<ReturnType<typeof tokenPp>> = null;
    const estados: { id: string; estado: Estado }[] = [];
    for (const id of ventas) {
      try {
        const v = (await store.get(id, { type: "json" })) as VentaSoporte | null;
        if (!v) continue;
        let estado: Estado;
        if (v.medio === "mp") {
          if (!mpToken) continue;
          subsMp ??= await suscripcionesMp(mpToken);
          estado = await estadoVentaMp(v, subsMp, mpToken);
        } else {
          pp ??= await tokenPp();
          if (!pp) continue;
          estado = await estadoVentaPp(v, pp);
        }
        estados.push({ id, estado });
      } catch (e) { console.error("soporte-estado", id, e); } // si una falla, se deja como estaba
    }
    const res = await planilla({ accion: "soporte", estados });
    console.log("soporte-estado", { revisadas: estados.length, actualizadas: res?.actualizadas, ok: !!res });
  } catch (e) {
    console.error("soporte-estado", e);
  }
};

export const config: Config = {
  schedule: "0 15 * * *",
};
