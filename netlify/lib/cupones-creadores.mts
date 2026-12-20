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
  "8bc377d933a144fd4b47a31ade46942027e174b0f596242cd42a6d1576ee328d": 1,
  "f7359347c9fe6f75729f3929c37c9b7c3a8ff2b5ebd1c5b28de37ec36f89a13e": 2,
  "ba4670186e7e18af135bd367d35614887cc394e8cb910461fdf0ff3338c4e1d9": 3,
  "d04ddcaae6efd49072332077b9218d963d1862c98a0550a883e93a0b1196aa85": 4,
  "a70f0f0d30a8a1cde67d7d7cd6f610d54ca94531e59aa4170a2357a3c627ee55": 5,
  "69750694d645380bfff01cc4d870f424762dd243e1de0e379a124637d524df92": 6,
  "c77a7bf292b6460fb1627f6feb9527d0b6fb2abdcd63dba0cb920fb772d380a3": 7,
  "3583d429f22a571a11a58e89742fe4df54227a31f17c1206b44f2b38ad78df71": 8,
};
