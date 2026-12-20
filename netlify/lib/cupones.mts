// Cupones de descuento. Todo se decide acá, en el servidor: la página solo manda el código y el mail.
//
// Reglas que no se pueden saltear desde la página:
// - El descuento sale de CUPONES (este archivo), nunca de lo que mande el navegador.
// - El precio con cupón nunca baja de la mitad del precio de lista ni de USD 1 (tope de seguridad).
// - Una vez por persona: se identifica por el mail (normalizado) y por la cuenta que paga (Mercado Pago o PayPal).
// - Cupos limitados (max): cada cupo es una entrada propia en Netlify Blobs que se toma con escritura
//   condicional (onlyIfNew / onlyIfMatch). Dos compras al mismo tiempo nunca pueden tomar el mismo cupo.
// - Al crear el pago se RESERVA un cupo por 2 horas. Recién cuando el pago se aprueba queda USADO.
//   Si nadie paga, el cupo se libera solo al vencer la reserva.
//
// Para crear, cambiar o dar de baja un cupón: editá CUPONES y publicá.
import { getStore } from "@netlify/blobs";
import { createHash } from "node:crypto";
import { CREADORES, CREADOR } from "./cupones-creadores.mts";

export type Cupon = { pct: number; max: number; planes: string[] };
export const CUPONES: Record<string, Cupon> = {
  // 10 % en todos los planes, solo para las primeras 20 compras. Una vez por persona.
  PRIMEROS20: { pct: 10, max: 20, planes: ["kit", "starter", "pro"] },
};

const PCT_TOPE = 50; // ningún cupón puede descontar más que esto, aunque alguien lo escriba mal en CUPONES

// Cupón de PRUEBA (para hacer compras reales de punta a punta casi gratis): el código NO está en el repositorio
// (que es público), vive en la variable de entorno CUPON_PRUEBA de Netlify. 99 % de descuento, solo KIT,
// UN solo uso en total: después de usarlo queda agotado. Sin la variable, no existe.
const PRUEBA: Cupon = { pct: 99, max: 1, planes: ["kit"] };
function codigoPrueba(): string {
  const v = String((globalThis as any).Netlify?.env?.get("CUPON_PRUEBA") || "").trim().toUpperCase();
  return /^[A-Z0-9]{8,24}$/.test(v) && !propio(CUPONES, v) ? v : "";
}
// Cupones personales de creadores: en el repositorio solo está el hash de cada código (ver cupones-creadores.mts).
const hashCodigo = (c: string) => createHash("sha256").update("lukychill-cupon|" + c).digest("hex");
const esCreador = (c: string) => /^[A-Z0-9]{6,24}$/.test(c) && propio(CREADORES, hashCodigo(c));
const cuponDe = (c: string): Cupon | null =>
  propio(CUPONES, c) ? CUPONES[c] : c && c === codigoPrueba() ? PRUEBA : c && esCreador(c) ? CREADOR : null;
const RESERVA_MS = 2 * 60 * 60 * 1000;
const propio = (o: object, k: string) => Object.prototype.hasOwnProperty.call(o, k);
const store = () => getStore({ name: "cupones", consistency: "strong" });

export function normCodigo(c: unknown): string | null {
  const s = String(c ?? "").trim().toUpperCase().replace(/\s+/g, "");
  if (!/^[A-Z0-9]{3,24}$/.test(s)) return null;
  const k = cuponDe(s);
  if (!k) return null;
  if (k === PRUEBA) return s;
  if (!Number.isInteger(k.pct) || k.pct < 1 || k.pct > PCT_TOPE || !Number.isInteger(k.max) || k.max < 1) return null;
  return s;
}

// Mail normalizado: minúsculas, sin "+algo" y, en Gmail, sin puntos (luca.s+x@gmail.com = lucas@gmail.com).
export function normEmail(e: unknown): string | null {
  const s = String(e ?? "").trim().toLowerCase();
  if (s.length > 120 || !/^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(s)) return null;
  let [u, d] = s.split("@");
  u = u.split("+")[0];
  if (d === "googlemail.com") d = "gmail.com";
  if (d === "gmail.com") u = u.replace(/\./g, "");
  if (!u) return null;
  return u + "@" + d;
}

async function sha(t: string) {
  const b = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(t));
  return [...new Uint8Array(b)].map((x) => x.toString(16).padStart(2, "0")).join("").slice(0, 40);
}

// Precio con descuento, redondeado a centavos. Si da algo raro, se rechaza (devuelve null).
export function conDescuento(usd: number, pct: number, prueba = false): number | null {
  if (prueba) return usd > 0 ? Math.round(usd * (100 - PRUEBA.pct)) / 100 : null;
  if (!(usd > 0) || !Number.isInteger(pct) || pct < 1 || pct > PCT_TOPE) return null;
  const v = Math.round(usd * (100 - pct)) / 100;
  if (!(v >= 1) || v < usd / 2 || v >= usd) return null;
  return v;
}

type Persona = { estado: "reservado" | "usado"; res: string; cupo: number; vence: number; venta?: string };
type Cupo = { estado: "reservado" | "usado"; res: string; persona: string; vence: number; venta?: string };
export type Reserva = {
  cupon: string; persona: string; cupo: number; plan: string; fmt: string;
  usdLista: number; usd: number; pct: number; vence: number; estado: "reservado" | "usado"; venta?: string;
};
const activa = (x: { estado: string; vence: number }, ahora: number) => x.estado === "usado" || x.vence > ahora;
type Resultado<T> = { ok: boolean; error?: string; status?: number } & Partial<T>;

const MSG = {
  invalido: "Ese cupón no existe o ya no está vigente.",
  plan: "Ese cupón no sirve para este plan.",
  mail: "Escribí un mail válido: el cupón queda asociado a ese mail.",
  usado: "Ese cupón ya se usó con este mail. Es de un solo uso por persona.",
  agotado: "Se terminaron los cupos de este cupón.",
  ocupado: "Hay mucha gente usando el cupón ahora. Probá de nuevo en unos segundos.",
};

async function base(codigo: unknown, email: unknown, plan: string, usdLista: number) {
  const c = normCodigo(codigo);
  if (!c) return { ok: false as const, error: MSG.invalido };
  const k = cuponDe(c)!;
  if (!k.planes.includes(plan)) return { ok: false as const, error: MSG.plan };
  const m = normEmail(email);
  if (!m) return { ok: false as const, error: MSG.mail };
  const usd = conDescuento(usdLista, k.pct, k === PRUEBA);
  if (usd === null) return { ok: false as const, error: MSG.invalido };
  return { ok: true as const, c, k, persona: await sha(c + "|" + m), usd };
}

// Solo revisa (no reserva): lo usa el botón "Aplicar" del carrito.
export async function revisarCupon(codigo: unknown, email: unknown, plan: string, usdLista: number): Promise<Resultado<{ codigo: string; pct: number; usd: number }>> {
  const b = await base(codigo, email, plan, usdLista);
  if (!b.ok) return { ok: false, error: b.error };
  const s = store(), ahora = Date.now();
  const p = (await s.get(`${b.c}/persona/${b.persona}`, { type: "json" })) as Persona | null;
  if (p?.estado === "usado") return { ok: false, error: MSG.usado };
  if (!(p && activa(p, ahora))) {
    const { blobs } = await s.list({ prefix: `${b.c}/cupo/` });
    let ocupados = 0;
    for (const x of blobs) {
      const v = (await s.get(x.key, { type: "json" })) as Cupo | null;
      if (v && activa(v, ahora)) ocupados++;
    }
    if (ocupados >= b.k.max) return { ok: false, error: MSG.agotado };
  }
  return { ok: true, codigo: b.c, pct: b.k.pct, usd: b.usd };
}

// Reserva un cupo para esta persona y devuelve el id de reserva y el precio final.
export async function reservarCupon(codigo: unknown, email: unknown, plan: string, fmt: string, usdLista: number): Promise<Resultado<{ res: string; usd: number; codigo: string; pct: number }>> {
  const b = await base(codigo, email, plan, usdLista);
  if (!b.ok) return { ok: false, error: b.error, status: 409 };
  const s = store(), ahora = Date.now(), vence = ahora + RESERVA_MS;
  const kP = `${b.c}/persona/${b.persona}`;
  const datos = { cupon: b.c, persona: b.persona, plan, fmt, usdLista, usd: b.usd, pct: b.k.pct, vence, estado: "reservado" as const };

  // 1) La persona es el candado: tiene UNA sola reserva a la vez.
  const pm = await s.getWithMetadata(kP, { type: "json" });
  const prev = (pm?.data as Persona | null) || null;
  if (prev?.estado === "usado") return { ok: false, error: MSG.usado, status: 409 };
  if (prev && activa(prev, ahora)) {
    // Ya tiene una reserva vigente (volvió a intentar pagar): se reutiliza la misma, con el plan de ahora.
    if (!prev.cupo) return { ok: false, error: MSG.ocupado, status: 409 }; // otra pestaña suya la está creando
    await s.setJSON(`res/${prev.res}`, { ...datos, cupo: prev.cupo } as Reserva);
    return { ok: true, res: prev.res, usd: b.usd, codigo: b.c, pct: b.k.pct };
  }
  const res = crypto.randomUUID().replace(/-/g, "").slice(0, 16);
  const marca: Persona = { estado: "reservado", res, cupo: 0, vence: ahora + 60 * 1000 };
  const wP = pm ? await s.setJSON(kP, marca, { onlyIfMatch: pm.etag }) : await s.setJSON(kP, marca, { onlyIfNew: true });
  if (!wP.modified) return { ok: false, error: MSG.ocupado, status: 409 };

  // 2) El cupo: se toma el primero libre (o vencido). Cada toma es condicional: nadie más puede tomar el mismo.
  let cupo = 0;
  for (let n = 1; !cupo && n <= b.k.max; n++) {
    const kC = `${b.c}/cupo/${n}`, cm = await s.getWithMetadata(kC, { type: "json" });
    const c = cm?.data as Cupo | null;
    const nuevo: Cupo = { estado: "reservado", res, persona: b.persona, vence };
    if (!cm) { if ((await s.setJSON(kC, nuevo, { onlyIfNew: true })).modified) cupo = n; }
    else if (c && !activa(c, ahora)) { if ((await s.setJSON(kC, nuevo, { onlyIfMatch: cm.etag })).modified) cupo = n; }
  }
  if (!cupo) {
    await s.delete(kP).catch(() => {});
    return { ok: false, error: MSG.agotado, status: 409 };
  }
  await s.setJSON(`res/${res}`, { ...datos, cupo } as Reserva);
  await s.setJSON(kP, { estado: "reservado", res, cupo, vence } as Persona, { onlyIfMatch: wP.etag });
  return { ok: true, res, usd: b.usd, codigo: b.c, pct: b.k.pct };
}

export async function leerReserva(res: string): Promise<Reserva | null> {
  if (!/^[a-f0-9]{16}$/.test(res)) return null;
  try { return (await store().get(`res/${res}`, { type: "json" })) as Reserva | null; } catch { return null; }
}

// ¿Esta cuenta de pago ya usó el cupón en otra compra? (con otro mail, por ejemplo)
export async function pagadorYaUso(cupon: string, medio: "mp" | "pp", pagador: string, venta: string) {
  if (!pagador) return false;
  const v = (await store().get(`${cupon}/pagador/${medio}-${pagador}`, { type: "json" })) as { venta: string } | null;
  return !!v && v.venta !== venta;
}

// Al aprobarse el pago: marca el cupo como usado. Devuelve un motivo si hay algo para revisar ("" si está todo bien).
export async function confirmarCupon(res: string, d: { medio: "mp" | "pp"; pagador?: string; venta: string }): Promise<string> {
  const s = store(), r = await leerReserva(res);
  if (!r) return "cupón sin reserva válida";
  const motivos: string[] = [];
  // La cuenta que pagó: se anota la primera vez; si ya figuraba con otra venta, se marca para revisar.
  if (d.pagador) {
    const kPag = `${r.cupon}/pagador/${d.medio}-${d.pagador}`;
    const w = await s.setJSON(kPag, { venta: d.venta, persona: r.persona }, { onlyIfNew: true });
    if (!w.modified && (await pagadorYaUso(r.cupon, d.medio, d.pagador, d.venta))) motivos.push("esta cuenta de pago ya había usado el cupón");
  }
  if (r.estado === "usado") {
    if (r.venta !== d.venta) motivos.push("la reserva del cupón ya se usó en otra venta");
    return motivos.join("; ");
  }
  const kP = `${r.cupon}/persona/${r.persona}`;
  const per = (await s.get(kP, { type: "json" })) as Persona | null;
  if (per?.estado === "usado" && per.venta !== d.venta) motivos.push("esta persona ya había usado el cupón en otra compra");
  else if (per && per.res !== res) motivos.push("la reserva del cupón no es la vigente de esta persona");
  const kC = `${r.cupon}/cupo/${r.cupo}`, cm = await s.getWithMetadata(kC, { type: "json" });
  const c = cm?.data as Cupo | null;
  if (cm && c && c.res === res && c.estado === "reservado") {
    await s.setJSON(kC, { ...c, estado: "usado", venta: d.venta }, { onlyIfMatch: cm.etag });
  } else if (!(c && c.res === res)) {
    motivos.push("la reserva del cupón había vencido y el cupo lo tomó otra persona");
  }
  if (!(per?.estado === "usado")) await s.setJSON(kP, { estado: "usado", res, cupo: r.cupo, vence: r.vence, venta: d.venta } as Persona);
  await s.setJSON(`res/${res}`, { ...r, estado: "usado", venta: d.venta });
  return motivos.join("; ");
}
