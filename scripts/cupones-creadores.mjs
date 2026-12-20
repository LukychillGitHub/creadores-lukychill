// Genera un cupón personal del 20 % por creador.
// Uso: node scripts/cupones-creadores.mjs "Nombre 1" "Nombre 2" ...
// Imprime el código (para mandarle al creador, NO va al repo) y la línea con el hash para netlify/lib/cupones-creadores.mts.
import { createHash, randomInt } from "node:crypto";

const ALFA = "ABCDEFGHJKMNPQRSTUVWXYZ23456789"; // sin 0/O ni 1/I/L, para que no se confundan al tipearlo
const azar = (n) => Array.from({ length: n }, () => ALFA[randomInt(ALFA.length)]).join("");
const base = (s) => s.normalize("NFD").replace(/[\u0300-\u036f]/g, "").toUpperCase().replace(/[^A-Z0-9]/g, "").slice(0, 12) || "CREADOR";
const hash = (c) => createHash("sha256").update("lukychill-cupon|" + c).digest("hex");

const nombres = process.argv.slice(2);
if (!nombres.length) { console.error('Uso: node scripts/cupones-creadores.mjs "Nombre 1" "Nombre 2"'); process.exit(1); }
const filas = nombres.map((n, i) => { const c = base(n) + "20" + azar(4); return { n, c, h: hash(c), i: i + 1 }; });
console.log("== Códigos (para cada creador, no subir al repo) ==");
for (const f of filas) console.log(`${f.n}\t${f.c}\thttps://creadores.lukychill.com/comprar?cupon=${f.c}`);
console.log("\n== Pegar en netlify/lib/cupones-creadores.mts, dentro de CREADORES ==");
for (const f of filas) console.log(`  "${f.h}": ${f.i},`);
