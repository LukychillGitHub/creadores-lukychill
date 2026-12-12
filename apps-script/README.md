# Apps Script "Mails de compra - Lukychill"

Copia de respaldo de `Facturas.gs` (el proyecto vive en la cuenta lukychillcontacto@gmail.com).
`Code.gs` no se guarda acá porque tiene datos privados.

Cambio hecho en `Code.gs` (dentro de `doPost`, después de la línea de `accion === 'factura'`):

```js
// Algo para revisar a mano (factura que no sale, devolución parcial): se anota en la venta (Facturas.gs).
if (d.accion === 'alerta') return out(marcarAlerta(d));
// Cualquier otra acción desconocida se rechaza: nunca debe registrarse como venta.
if (d.accion) return out({ ok: false, error: 'accion' });
```

Después de cambiar el código hay que publicar una versión nueva:
Implementar → Administrar implementaciones → lápiz → Versión: Nueva versión → Implementar (la URL no cambia).
