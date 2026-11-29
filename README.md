# Imperio Galáctico — versión 0.7.0

Prototipo backend para probar economía planetaria y construcción. Conserva el esquema de PostgreSQL de la versión 0.4.0 para que puedas actualizar el código sin borrar el comandante ni los sectores que ya creaste.

## Novedades
- Búsqueda de comandantes por nombre exacto, sin distinguir mayúsculas/minúsculas.
- La página pública muestra el ID interno, el planeta principal y su resumen económico al buscar un comandante.
- No crea comandantes duplicados al realizar una búsqueda.

- Producción pasiva calculada al consultar la economía del planeta.
- La producción offline se limita a 24 horas por liquidación.
- Almacén base de 20.000 unidades; cada nivel de almacén suma 10.000. Energía tiene el doble de capacidad.
- Construcción y mejora de edificios hasta nivel 20 (valores de prueba).
- Costos y tiempos aumentan por nivel.
- Hasta dos construcciones simultáneas.
- Transacciones serializables para reducir el riesgo de gastar recursos dos veces.
- Nuevas consultas de resumen planetario y catálogo de edificios.

## Actualizar una instalación existente
1. Descargá y descomprimí este ZIP.
2. Reemplazá los archivos de tu repositorio GitHub por los de esta versión. No borres el proyecto Railway ni la base PostgreSQL.
3. Hacé commit y push a la rama conectada a Railway.
4. Railway debería iniciar un nuevo despliegue automáticamente.
5. Revisá los logs y luego abrí `/health`. Debe mostrar `version: 0.7.0`.

**No borres la base de datos ni vuelvas a crear el proyecto.** Esta versión no cambia el esquema Prisma.

## Endpoints principales
- `GET /health`
- `GET /api/players/search?commanderName=Aetheriusar`
- `GET /api/players/:id`
- `GET /api/galaxy/sectors`
- `GET /api/planets/:planetId/economy`
- `GET /api/planets/:planetId/summary`
- `GET /api/buildings`
- `POST /api/planets/:planetId/buildings` con JSON `{"buildingType":"iron_mine"}`

Los endpoints de desarrollo existentes (`/api/dev/*`) se conservan para pruebas.

## Requisitos
- Node.js 20+
- PostgreSQL
- Variable `DATABASE_URL`

## Seguridad y estado
Este paquete sigue siendo un prototipo. Las rutas `/api/dev/*` y las rutas de juego todavía no tienen autenticación real de Telegram ni autorización completa por propietario. No lo publiques como juego abierto ni introduzcas secretos o datos personales. Antes de abrirlo al público hay que implementar autenticación Telegram, permisos, rate limiting, migraciones versionadas, pruebas automatizadas y monitoreo.

La liquidación de producción ocurre al consultar el planeta; todavía no existe un procesador global programado para todos los planetas.


## Novedades de la versión 0.7.0
- Panel web de comandante y planeta principal.
- Búsqueda por nombre y visualización de recursos, población, edificios y cola de construcción.
- Botones para iniciar construcciones y mejoras desde la página pública.
- La capital mantiene su relación protegida mediante `mainOwnerId`. `ownerId` se reserva para propiedad/conquista ordinaria y puede permanecer `null` en la capital; no es un error ni debe modificarse manualmente.
- No requiere cambios en el esquema Prisma ni borrar datos existentes.

## Actualización
Subí estos archivos al repositorio GitHub conectado a Railway. Conservá el servicio PostgreSQL y sus datos. Tras el despliegue, abrí la URL pública, buscá `Aetheriusar` y usá el panel del planeta.

**Seguridad de prototipo:** las rutas `/api/dev/*` siguen siendo herramientas sin autenticación. No compartas el enlace como juego público ni introduzcas información sensible. Antes de abrir el juego a jugadores reales habrá que implementar autenticación Telegram y autorización por propietario.


## Integración Telegram — rama experimental `integracion-telegram`

Se agregó el primer endpoint de identidad para una futura Mini App:

- `POST /api/telegram/webhook` (webhook de comandos `/start` y `/help`).\n- `GET /api/telegram/auth/me`
- Envía el encabezado `Authorization: tma <Telegram.WebApp.initData>`.
- El servidor valida la firma HMAC-SHA-256 usando `TELEGRAM_BOT_TOKEN`, comprueba que `auth_date` no tenga más de 10 minutos y devuelve si ese ID de Telegram ya está asociado a un comandante.
- No se utiliza `initDataUnsafe` como fuente de identidad.

**Estado:** se incorporó una primera pantalla Mini App y el webhook para `/start` y `/help`. Todavía no se registró el webhook en Telegram ni se configuró una URL HTTPS pública para abrir la Mini App. Tampoco se habilitó la vinculación de cuentas heredadas: `Aetheriusar` permanece intacta y no se asigna a nadie automáticamente. El próximo paso es implementar códigos de recuperación de un solo uso para reclamar cuentas antiguas y autorización por propietario antes de habilitar acciones de juego.

No desplegar esta rama en producción todavía. La autenticación y los controles de propietario están en esta rama experimental, pero la vinculación segura de cuentas existentes y la compilación automatizada aún no están verificadas.

### Variables adicionales para el bot (rama experimental)

- `TELEGRAM_BOT_TOKEN`: token del bot, guardado como secreto en Railway.
- `TELEGRAM_WEBHOOK_SECRET`: secreto aleatorio propio de al menos 32 caracteres; Telegram lo enviará en el encabezado de verificación.
- `TELEGRAM_MINI_APP_URL`: URL HTTPS pública de la Mini App cuando esté publicada.

El webhook responde a `/start` y `/help`. Cuando exista una URL HTTPS de Mini App, el bot mostrará un botón para abrirla. La ruta del webhook es `/api/telegram/webhook`; todavía hay que registrar esa URL en Telegram mediante `setWebhook`. No se registra automáticamente ni se debe desplegar hasta completar el resto de controles de acceso.

### Acceso y protección implementados en esta rama

- Todas las rutas de juego bajo `/api` requieren un `initData` firmado y vigente de Telegram y un comandante ya vinculado.
- Las consultas de comandante se limitan al jugador autenticado.
- Los endpoints de planeta comprueban `ownerId` o `mainOwnerId` antes de mostrar economía o iniciar construcciones.
- Las herramientas `/api/dev/*` quedan deshabilitadas.
- El mapa galáctico solo expone campos públicos básicos de los planetas.

La pantalla principal ahora funciona como Mini App y debe abrirse dentro de Telegram. Si la cuenta no está vinculada, informa el estado sin crear un comandante nuevo. La vinculación segura de cuentas heredadas continúa pendiente; por ese motivo, esta rama no se debe desplegar como versión jugable hasta terminar y verificar el reclamo de cuenta.
