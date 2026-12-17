// Link de descarga del KIT que va en el mail de entrega (lo arma el Apps Script "Mails de compra - Lukychill").
// GET  /kit?v=<venta>&f=<archivo de Drive>&s=<firma>  → página con el botón "Descargar mi KIT" (no anota nada,
//      así los antivirus de los correos que abren links solos no cuentan como descarga).
// POST /kit (mismos datos, desde ese botón) → anota la fecha en la planilla de ventas (columna "Descarga KIT")
//      y lleva al archivo en Google Drive.
// La firma es HMAC-SHA256 con la clave compartida MAIL_CLAVE: nadie puede armar links para otros archivos o ventas.
import type { Config, Context } from "@netlify/functions";
import { createHmac, timingSafeEqual } from "node:crypto";
import { getStore } from "@netlify/blobs";
import { SITE, planilla, permitir, demasiados } from "../lib/comun.mts";

const esc = (s: string) => s.replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" })[c] as string);

function leer(p: URLSearchParams) {
  const v = String(p.get("v") || ""), f = String(p.get("f") || ""), s = String(p.get("s") || "").toLowerCase();
  if (!/^[A-Za-z0-9_.:-]{1,80}$/.test(v) || !/^[A-Za-z0-9_-]{20,80}$/.test(f) || !/^[0-9a-f]{32}$/.test(s)) return null;
  const clave = Netlify.env.get("MAIL_CLAVE") || "";
  if (clave.length < 32) return null;
  const esperada = createHmac("sha256", clave).update(v + "|" + f).digest("hex").slice(0, 32);
  if (!timingSafeEqual(Buffer.from(esperada), Buffer.from(s))) return null;
  return { v, f, s };
}

function pagina(d: { v: string; f: string; s: string }) {
  return `<!doctype html><html lang="es"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<meta name="robots" content="noindex,nofollow"><title>Tu KIT · Lukychill</title><link rel="icon" href="/favicon.svg">
<style>body{margin:0;min-height:100vh;display:grid;place-items:center;background:#0d0d10;color:#f4f2ec;font-family:Inter,'Segoe UI',Helvetica,Arial,sans-serif}
.c{max-width:440px;margin:24px;padding:32px 28px;background:#1a1a20;border:1px solid #2c2c35;border-radius:24px}
.l{display:inline-block;width:30px;height:30px;line-height:30px;border-radius:9px;background:linear-gradient(135deg,#ff6a2b,#ffc531);color:#14100c;text-align:center;font-weight:800}
h1{font-size:26px;line-height:1.15;margin:18px 0 10px}p{color:#a2a1ab;line-height:1.6;font-size:15px;margin:0 0 20px}
button{font:inherit;font-weight:700;font-size:16px;padding:15px 28px;border:0;border-radius:999px;background:#ff6a2b;color:#14100c;cursor:pointer}
small{display:block;margin-top:16px;color:#7c7b85;font-size:12px;line-height:1.6}a{color:#7c7b85}</style></head>
<body><main class="c"><span class="l">L</span><h1>Tu KIT del Editor Lukychill</h1>
<p>Está compartido con tu mail en Google Drive. Si Drive te pide acceso, entrá con la misma cuenta de Google donde recibiste el mail.</p>
<form method="post" action="/kit"><input type="hidden" name="v" value="${esc(d.v)}"><input type="hidden" name="f" value="${esc(d.f)}"><input type="hidden" name="s" value="${esc(d.s)}">
<button type="submit">Descargar mi KIT →</button></form>
<small>Al descargarlo queda registrada la fecha. Una vez descargado, el valor del KIT no se reintegra. <a href="/reembolsos.html">Ver reembolsos</a></small></main></body></html>`;
}

const html = (b: string, status = 200) =>
  new Response(b, { status, headers: { "Content-Type": "text/html; charset=utf-8", "Cache-Control": "no-store", "X-Robots-Tag": "noindex" } });

export default async (req: Request, context: Context) => {
  const url = new URL(req.url);
  if (req.method === "GET") {
    const d = leer(url.searchParams);
    if (!d) return Response.redirect(SITE + "/", 302);
    return html(pagina(d));
  }
  if (req.method !== "POST") return new Response("Método no permitido", { status: 405 });
  if (!(await permitir(context.ip, "kit", 20, 600))) return demasiados();
  let form: URLSearchParams;
  try { form = new URLSearchParams(await req.text()); } catch { return Response.redirect(SITE + "/", 303); }
  const d = leer(form);
  if (!d) return Response.redirect(SITE + "/", 303);
  const cuando = new Date().toISOString();
  // Respaldo propio (por si la planilla no responde) y aviso a la planilla, sin demorar la descarga más de 4 s.
  try {
    const store = getStore({ name: "kit-descargas", consistency: "strong" });
    await store.setJSON(d.v + "/" + Date.now(), { venta: d.v, archivo: d.f, cuando });
  } catch (e) { console.error("kit-descargas", e); }
  await Promise.race([
    planilla({ accion: "descarga", id: d.v, cuando }).then((r) => { if (!r) console.error("kit: la planilla no anotó la descarga", d.v); }),
    new Promise((r) => setTimeout(r, 4000)),
  ]);
  return Response.redirect("https://drive.google.com/file/d/" + d.f + "/view?usp=sharing", 303);
};

export const config: Config = { path: "/kit", method: ["GET", "POST"] };
