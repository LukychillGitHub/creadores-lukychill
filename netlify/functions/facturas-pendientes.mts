// Tarea programada: cada hora reintenta las facturas que no salieron (ARCA caído, falta de configuración)
// y los avisos a la planilla que fallaron. Las funciones programadas no tienen URL pública.
import type { Config } from "@netlify/functions";
import { facturasStore, procesarFactura, reintentable, type RegFactura } from "../lib/facturas.mts";
import { arcaConfigurado, expoConfigurada, ultimoNumero, ultimoNumeroE } from "../lib/arca.mts";

export default async () => {
  // Control de la conexión con ARCA (solo lectura: pide el último número de Factura C, no factura nada).
  if (arcaConfigurado()) {
    try { console.log("arca ok, última Factura C:", await ultimoNumero()); } catch (e) { console.error("arca: no conecta", e); }
  }
  if (expoConfigurada()) {
    try { console.log("arca expo ok, última Factura E:", await ultimoNumeroE()); } catch (e) { console.error("arca expo: no conecta", e); }
  }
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
