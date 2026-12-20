// API de Conversiones de Meta: los eventos que manda el navegador (píxel) también los manda el servidor,
// con el mismo event_id, para que Meta los cuente una sola vez y no se pierdan por bloqueadores o Safari.
// Solo se usa si la persona aceptó las cookies de medición en la página.
// Variables de entorno: META_CAPI_TOKEN (sin ella no se manda nada) y META_TEST_CODE (opcional, para probar
// en "Eventos de prueba" del Administrador de eventos; se borra después de probar).
export const META_PIXEL = "1249866514223902";

export async function sha256(t: string) {
  const b = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(t.trim().toLowerCase()));
  return [...new Uint8Array(b)].map((x) => x.toString(16).padStart(2, "0")).join("");
}

// Identificadores del navegador que pone el píxel (_fbp) o el clic en el anuncio (_fbc). Se validan antes de usarlos.
export const fbpValido = (v: unknown) => { const s = String(v ?? ""); return /^fb\.\d\.\d{10,13}\.\d{1,25}$/.test(s) ? s : undefined; };
export const fbcValido = (v: unknown) => { const s = String(v ?? ""); return s.length <= 500 && /^fb\.\d\.\d{10,13}\.[\w-]+$/.test(s) ? s : undefined; };

export type Usuario = { email?: string; ip?: string; ua?: string; fbp?: string; fbc?: string };

export async function enviarMeta(e: {
  nombre: string; id: string; url: string; usuario: Usuario;
  datos?: Record<string, unknown>;
}) {
  const token = Netlify.env.get("META_CAPI_TOKEN");
  if (!token) return;
  try {
    const u = e.usuario, user_data: Record<string, unknown> = {};
    if (u.email) user_data.em = [await sha256(u.email)];
    if (u.ip) user_data.client_ip_address = u.ip;
    if (u.ua) user_data.client_user_agent = u.ua.slice(0, 500);
    if (u.fbp) user_data.fbp = u.fbp;
    if (u.fbc) user_data.fbc = u.fbc;
    const body: Record<string, unknown> = {
      data: [{
        event_name: e.nombre, event_time: Math.floor(Date.now() / 1000), event_id: e.id,
        action_source: "website", event_source_url: e.url, user_data, custom_data: e.datos || {},
      }],
    };
    const test = Netlify.env.get("META_TEST_CODE");
    if (test) body.test_event_code = test;
    const r = await fetch(`https://graph.facebook.com/v25.0/${META_PIXEL}/events?access_token=${encodeURIComponent(token)}`, {
      method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body),
    });
    if (!r.ok) console.error("meta", e.nombre, r.status, (await r.text()).slice(0, 300));
  } catch (err) { console.error("meta", e.nombre, err); }
}
