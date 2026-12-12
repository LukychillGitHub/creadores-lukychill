// Tarea programada: cada hora reintenta las facturas y notas de crédito que no salieron (ARCA caído, falta de
// configuración) y los avisos a la planilla que fallaron. Las funciones programadas no tienen URL pública.
import type { Config } from "@netlify/functions";
import { getStore } from "@netlify/blobs";
import { facturasStore, procesarFactura, reintentable, type RegFactura } from "../lib/facturas.mts";
import { arcaConfigurado, expoConfigurada, enProduccion, ultimoNumero, ultimoNumeroE, emitirFacturaC, emitirFacturaE } from "../lib/arca.mts";

// Prueba de punta a punta, UNA sola vez y SOLO en el entorno de prueba de ARCA (homologación, sin validez fiscal):
// Factura C + su nota de crédito, y Factura E + su nota de crédito. El resultado queda en los registros.
async function pruebaHomologacion() {
  if (enProduccion()) return;
  const marcas = getStore({ name: "arca", consistency: "strong" }), k = "prueba-homo-nc-v1";
  if (await marcas.get(k)) return;
  await marcas.set(k, new Date().toISOString());
  const res: Record<string, string> = {};
  try {
    const fc = await emitirFacturaC(1, new Date());
    res.facturaC = `${fc.pv}-${fc.numero} CAE ${fc.cae} leyendas=${(fc.leyendas || []).join("/")}`;
    const nc = await emitirFacturaC(1, new Date(), "PES", fc);
    res.notaC = `${nc.pv}-${nc.numero} CAE ${nc.cae} anula ${nc.asociada?.pv}-${nc.asociada?.numero}`;
  } catch (e) { res.errorC = String((e as Error)?.message || e).slice(0, 300); }
  if (expoConfigurada()) {
    try {
      const fe = await emitirFacturaE({ total: 1, cliente: "Cliente de prueba", pais: "US", detalle: "Prueba de homologación" });
      res.facturaE = `${fe.pv}-${fe.numero} CAE ${fe.cae}`;
      const ne = await emitirFacturaE({ total: 1, cliente: "Cliente de prueba", pais: "US", detalle: "Devolución: prueba" }, new Date(), fe);
      res.notaE = `${ne.pv}-${ne.numero} CAE ${ne.cae} anula ${ne.asociada?.pv}-${ne.asociada?.numero}`;
    } catch (e) { res.errorE = String((e as Error)?.message || e).slice(0, 300); }
  }
  console.log("PRUEBA HOMOLOGACION ARCA", JSON.stringify(res));
}

export default async () => {
  // Control de la conexión con ARCA (solo lectura: pide el último número, no factura nada).
  if (arcaConfigurado()) {
    const modo = enProduccion() ? "PRODUCCION" : "homologacion (prueba)";
    try { console.log(`arca ok [${modo}], última Factura C:`, await ultimoNumero()); } catch (e) { console.error(`arca: no conecta [${modo}]`, e); }
    try { await pruebaHomologacion(); } catch (e) { console.error("prueba homologacion", e); }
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
