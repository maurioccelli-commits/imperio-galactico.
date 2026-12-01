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

## Reconstrucción histórica de auditoría

La atribución histórica de eventos a comandantes es, por ahora, una función de análisis en memoria. **No hay un proceso de backfill activo ni se escriben resultados reconstruidos en PostgreSQL.** La consola tampoco debe asumir que una atribución ambigua equivale a un planeta sin propietario.

Antes de habilitar cualquier proceso de reconstrucción persistente, debe cumplir estos requisitos:

1. **Solo lectura primero:** simulación completa que no ejecute `create`, `update`, `upsert`, `delete` ni SQL de escritura.
2. **Orden total estable:** leer por `createdAt ASC, id ASC`; el cursor compuesto debe usar ambos campos para no saltar filas que comparten fecha.
3. **Lotes con fronteras seguras:** no cerrar un grupo temporal de un planeta hasta haber leído todas sus entradas de propiedad de ese mismo instante. De lo contrario, dos transferencias simultáneas podrían parecer una sola.
4. **Reanudación verificable:** un checkpoint debe guardar versión del algoritmo, cursor confirmado, estado de propiedad necesario para continuar y contadores/hash de validación. Un checkpoint incompatible o incompleto debe detener el proceso, no adivinar.
5. **Idempotencia:** cada resultado persistido debe tener una clave única derivada del registro de auditoría de origen y de la versión del algoritmo. Repetir un lote no puede duplicar resultados.
6. **Validación antes de publicar:** comparar filas leídas, filas clasificadas, ambiguas, sin propietario y errores; comprobar que no haya claves duplicadas y que los recuentos por lote coincidan.
7. **Abortar sin efectos parciales:** la simulación y la validación deben completarse antes de habilitar escrituras. La futura fase de escritura deberá tener un plan de reversión probado.

Se añadieron utilidades y pruebas para construir el cursor compuesto, pero esto **no equivale** a un ejecutor por lotes ni a un checkpoint persistente. No ejecutar una reconstrucción sobre producción hasta implementar y probar esos componentes en una base aislada y definir explícitamente la migración de esquema necesaria.
