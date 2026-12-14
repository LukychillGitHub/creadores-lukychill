// Datos del pedido que elige el comprador en el carrito: el mail donde quiere recibir la compra y si aceptó
// las cookies de medición (solo entonces se avisa la compra a Meta).
// Se guardan acá y viajan como "-p-<id>" en la referencia del pago: Mercado Pago y PayPal no reciben el mail.
import { getStore } from "@netlify/blobs";

const store = () => getStore({ name: "pedidos", consistency: "strong" });

// Mail para recibir la compra: se respeta tal cual lo escribió (sin normalizar), solo se valida.
export function mailValido(e: unknown): string | null {
  const s = String(e ?? "").trim();
  if (s.length > 120 || !/^[^\s@<>"']+@[^\s@<>"']+\.[^\s@<>"']{2,}$/.test(s)) return null;
  return s;
}
export async function guardarPedido(d: { email?: string; meta?: boolean }) {
  const id = crypto.randomUUID().replace(/-/g, "").slice(0, 12);
  await store().setJSON(id, { ...d, creado: new Date().toISOString() });
  return id;
}
export async function leerPedido(id: string): Promise<{ email?: string; meta?: boolean } | null> {
  if (!/^[a-f0-9]{12}$/.test(id)) return null;
  try { return (await store().get(id, { type: "json" })) as { email?: string; meta?: boolean } | null; } catch { return null; }
}
