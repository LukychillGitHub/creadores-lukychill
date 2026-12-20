// Cupones personales para los creadores que dieron feedback del Editor: 20 % de descuento, UN solo uso cada uno.
//
// El repositorio es público, así que acá NO están los códigos: solo el SHA-256 de cada uno (con el prefijo
// "lukychill-cupon|"). Con el hash nadie puede sacar el código, y /api/cupon tiene límite de intentos por IP,
// así que tampoco se puede adivinar. La lista con los códigos en claro la tiene Lucas (no va al repo).
//
// Para sumar o sacar un creador: `node scripts/cupones-creadores.mjs "Nombre 1" "Nombre 2"` genera el código
// y la línea para pegar acá. Cada entrada es independiente: usar un código no afecta a los demás.
// El uso único y el descuento los controla cupones.mts (cupo max 1, una vez por mail y por cuenta de pago).
import type { Cupon } from "./cupones.mts";

export const CREADOR: Cupon = { pct: 20, max: 1, planes: ["kit", "starter", "pro"] };

// hash -> número interno (solo para ordenar; el código ya dice de quién es)
export const CREADORES: Record<string, number> = {
};
