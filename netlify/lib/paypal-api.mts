// Llamadas a la API de PayPal (compartido por la función paypal y la revisión de devoluciones).
// Variables de entorno: PAYPAL_SECRET (prueba), PAYPAL_LIVE_SECRET (real).
// Client IDs (públicos). Si existe PAYPAL_LIVE_SECRET se cobra de verdad; si no, en modo prueba.
const SANDBOX_CLIENT_ID = "BAAk-I71iPAhmf9pzDyJctorVUX4kFwh9zUrQQFHC6beXIShL6WyxqiXQwFVjZXtUHKAGQHvW1U7EgHpLQ";
const LIVE_CLIENT_ID = "BAAUvaonxTFQO6SJpw5N7x_rqKRw8Tr8gmFvffjAsSWJ--1aWt6PuARSLo-zv2qmilzetO3UwVopfrrrYI";
export const live = () => !!Netlify.env.get("PAYPAL_LIVE_SECRET");
export const clientId = () => (live() ? LIVE_CLIENT_ID : SANDBOX_CLIENT_ID);
const base = () => (live() ? "https://api-m.paypal.com" : "https://api-m.sandbox.paypal.com");

async function token() {
  const sec = live() ? Netlify.env.get("PAYPAL_LIVE_SECRET") : Netlify.env.get("PAYPAL_SECRET");
  if (!sec) throw new Error("Falta configurar PayPal");
  const r = await fetch(base() + "/v1/oauth2/token", {
    method: "POST",
    headers: { Authorization: "Basic " + btoa(clientId() + ":" + sec), "Content-Type": "application/x-www-form-urlencoded" },
    body: "grant_type=client_credentials",
  });
  const d = await r.json();
  if (!r.ok) throw new Error("PayPal auth " + r.status);
  return d.access_token as string;
}
export async function pp(path: string, body?: unknown) {
  const r = await fetch(base() + path, {
    method: body === undefined ? "GET" : "POST",
    headers: {
      Authorization: "Bearer " + (await token()),
      "Content-Type": "application/json",
      "PayPal-Request-Id": crypto.randomUUID(),
    },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  const d = await r.json();
  if (!r.ok) throw new Error("PayPal " + r.status + ": " + (d.name || "error"));
  return d;
}

