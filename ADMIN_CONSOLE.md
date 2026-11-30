# Consola administrativa

La consola administrativa está disponible en `/admin` y sus API bajo `/api/admin`.

## Habilitar el acceso

1. Enviar `/myid` al bot de Imperio Galáctico desde un chat privado. El bot devuelve el ID numérico de esa cuenta de Telegram.
2. En las variables privadas del servicio API de Railway, configurar `ADMIN_TELEGRAM_IDS` con ese ID. Para varios administradores, separar los IDs con comas.
3. Desplegar una versión que incluya el esquema Prisma actualizado y el código de la consola.
4. Abrir `https://imperio-galactico-production.up.railway.app/admin` desde Telegram, con la misma cuenta autorizada.

No guardar IDs ni secretos en el repositorio. La consola permanece cerrada si `ADMIN_TELEGRAM_IDS` no está configurada.

## Capacidades

- Lista de comandantes y vista de partida con mundos, recursos, edificios, naves, investigaciones, expediciones, movimientos, rutas, descubrimientos, temporadas y combates.
- Explorador dinámico de todos los modelos Prisma de juego.
- Crear, editar y eliminar registros; permite modificar campos escalares, enums, fechas, JSON, cantidades y relaciones mediante sus IDs.
- Los modelos y campos nuevos aparecen automáticamente en el explorador al actualizar el esquema y desplegar.
- Auditoría persistente de cada cambio, con administrador, fecha, entidad, registro, motivo y valores anteriores/nuevos.

## Protección de operaciones

- Cada solicitud requiere autenticación HMAC vigente de Telegram y un ID incluido en `ADMIN_TELEGRAM_IDS`.
- Las escrituras requieren preparar una operación y confirmarla por separado en menos de cinco minutos.
- Crear/editar requiere escribir `CONFIRMAR`; eliminar requiere escribir `ELIMINAR`.
- Cada confirmación es de un solo uso y está vinculada al administrador que la solicitó.
- Las mutaciones y su registro de auditoría se guardan en una transacción serializable.
- Los modelos internos de confirmaciones y auditoría no se exponen en el explorador.
- Los campos que parecen credenciales o tokens se excluyen de las vistas y no se pueden editar desde la consola.

La consola permite administrar datos directamente: una operación incorrecta puede afectar una partida o borrar entidades relacionadas. Revisar el registro, el motivo y el objeto antes de confirmar.
