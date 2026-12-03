// Tarea programada: cada hora reintenta las facturas que no salieron (ARCA caído, falta de configuración)
// y los avisos a la planilla que fallaron. Las funciones programadas no tienen URL pública.
import type { Config } from "@netlify/functions";
import { facturasStore, procesarFactura, reintentable, type RegFactura } from "../lib/facturas.mts";

export default async () => {
  const st = facturasStore();
  const { blobs } = await st.list();
  let n = 0;
  for (const b of blobs) {
    const r = (await st.get(b.key, { type: "json" })) as RegFactura | null;
    if (!r || !reintentable(r)) continue;
    await procesarFactura(b.key, r);
    n++;
  }
  if (n) console.log("facturas-pendientes", { revisadas: n });
};

export const config: Config = {
  schedule: "@hourly",
};
