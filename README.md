# Imperio Galáctico

Proyecto de juego persistente multijugador. El repositorio conserva la versión base 0.7.0; la integración de Telegram se desarrolla de forma aislada en la rama experimental `integracion-telegram`.

## Estado de ramas

- `main`: versión estable anterior (0.7.0). No contiene la integración experimental.
- `integracion-telegram`: bot, webhook, primera Mini App, validación de identidad Telegram y controles iniciales de acceso.
- La rama experimental **no está lista para producción**: falta resolver la vinculación segura de cuentas existentes, configurar el webhook y la URL HTTPS de la Mini App, y completar las pruebas de compilación y funcionamiento.

## Integración de Telegram (rama experimental)

### Endpoints

- `GET /health`: estado del servidor.
- `POST /api/telegram/webhook`: recibe actualizaciones de Telegram y responde a `/start` y `/help`.
- `GET /api/telegram/auth/me`: valida `Telegram.WebApp.initData` y devuelve si el ID de Telegram está vinculado.
- Las rutas de juego bajo `/api` requieren `Authorization: tma <initData>` válido y un jugador previamente vinculado.
- Las rutas `/api/dev/*` están deshabilitadas.

### Seguridad implementada

- Validación HMAC-SHA-256 de `initData` con `TELEGRAM_BOT_TOKEN`.
- Rechazo de datos duplicados, hash inválido y credenciales con más de 10 minutos.
- Comparación de hash en tiempo constante.
- Autorización de las rutas de planeta mediante `ownerId` o `mainOwnerId`.
- La consulta de jugadores solo permite acceder al jugador asociado al Telegram autenticado.
- El mapa galáctico devuelve únicamente campos públicos básicos de los planetas.
- La Mini App utiliza `initData` firmado y no confía en `initDataUnsafe`.

### Variables de entorno

- `DATABASE_URL`: conexión PostgreSQL existente.
- `TELEGRAM_BOT_TOKEN`: token secreto del bot. No publicarlo ni compartirlo.
- `TELEGRAM_WEBHOOK_SECRET`: secreto aleatorio de al menos 32 caracteres para validar el encabezado del webhook.
- `TELEGRAM_MINI_APP_URL`: URL HTTPS pública de la Mini App cuando esté desplegada.
- `LEGACY_CLAIM_PLAYER_ID`: ID interno del comandante heredado que se autoriza a recuperar.
- `LEGACY_CLAIM_CODE_HASH`: SHA-256 hexadecimal del código de recuperación aleatorio; nunca guardar el código en esta variable.
- `LEGACY_CLAIM_EXPIRES_AT`: vencimiento del código en formato ISO 8601.

La ruta `POST /api/telegram/auth/claim-legacy` acepta el código desde una sesión Telegram verificada. El código se compara en tiempo constante, tiene vencimiento configurable, limita a cinco intentos por Telegram cada 15 minutos y la asociación se realiza con una actualización condicional que solo funciona si `telegramId` sigue vacío. El código debe generarse fuera de la aplicación con al menos 32 bytes aleatorios y entregarse únicamente al titular legítimo. No configurar estas variables hasta disponer de un procedimiento fiable para verificar al titular de la cuenta heredada.

El webhook todavía debe registrarse en Telegram con `setWebhook`. No se registra automáticamente.

## Vinculación de comandantes existentes

La cuenta heredada `Aetheriusar` debe conservarse junto con sus planetas y recursos. No se permite reclamarla únicamente escribiendo el nombre del comandante ni se debe asociar automáticamente al primer Telegram que la solicite.

La vinculación se implementará mediante un mecanismo de recuperación de un solo uso, con vencimiento y verificación segura. Hasta que ese proceso esté implementado y probado, las cuentas antiguas no pueden iniciar sesión mediante Telegram.

## Base de datos y despliegue

- PostgreSQL y los datos existentes deben conservarse.
- No borrar ni recrear la base de datos.
- No ejecutar resets de Prisma.
- La rama experimental no debe desplegarse en el servicio de producción hasta completar la vinculación de cuentas y validar compilación, autenticación, permisos y webhook.
- Los cambios de esta rama no modifican `main` ni despliegan por sí solos en Railway.

## Compilación

El workflow de GitHub Actions ejecuta `npm install` y `npm run build` en Node.js 20 para la rama experimental y para pull requests hacia `main`. La compilación debe figurar como exitosa antes de considerar la integración lista.
