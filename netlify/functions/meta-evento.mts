// El navegador avisa acá los pasos de la compra que también le mandó al píxel de Meta (ViewContent,
// InitiateCheckout, AddPaymentInfo), con el mismo event_id. Este servidor los reenvía por la API de Conversiones.
// La página solo llama si la persona aceptó las cookies de medición. La compra (Purchase) no entra por acá:
// la manda el servidor del cobro (Mercado Pago o PayPal) cuando el pago está confirmado.
import type { Config, Context } from "@netlify/functions";
import { SITE, origenValido, permitir } from "../lib/comun.mts";
import { enviarMeta, fbpValido, fbcValido } from "../lib/meta.mts";

const EVENTOS = new Set(["ViewContent", "InitiateCheckout", "AddPaymentInfo"]);
const CONTENIDO = /^(kit|starter|pro)-(shorts|horizontal|combo)$/;
const listo = () => new Response(null, { status: 204 });

export default async (req: Request, context: Context) => {
  if (req.method !== "POST") return new Response("Método no permitido", { status: 405 });
  if (!origenValido(req)) return new Response("Origen no permitido", { status: 403 });
  if (!Netlify.env.get("META_CAPI_TOKEN")) return listo();
  if (!(await permitir(context.ip, "meta", 60, 600))) return listo();
  let b: Record<string, unknown> = {};
  try { b = await req.json(); } catch { return listo(); }
  const nombre = String(b.evento || ""), id = String(b.id || ""), url = String(b.url || "");
  if (!EVENTOS.has(nombre) || !/^[a-z_]{3,20}-[a-z0-9]{4,12}-[a-z0-9]{4,12}$/.test(id)) return listo();
  if (url !== SITE && !url.startsWith(SITE + "/")) return listo();
  const datos: Record<string, unknown> = {};
  const valor = Number(b.valor), moneda = String(b.moneda || "");
  if (isFinite(valor) && valor > 0 && valor < 100000 && (moneda === "USD" || moneda === "ARS")) { datos.value = valor; datos.currency = moneda; }
  const cont = Array.isArray(b.contenido) ? b.contenido.map(String).filter((c) => CONTENIDO.test(c)).slice(0, 3) : [];
  if (cont.length) { datos.content_ids = cont; datos.content_type = "product"; datos.num_items = cont.length; }
  await enviarMeta({
    nombre, id, url: url.slice(0, 500), datos,
    usuario: { ip: context.ip, ua: req.headers.get("user-agent") || undefined, fbp: fbpValido(b.fbp), fbc: fbcValido(b.fbc) },
  });
  return listo();
};

export const config: Config = { path: "/api/meta-evento", method: ["POST"] };
