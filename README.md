# Imperio Galáctico

Proyecto de juego persistente multijugador. El repositorio conserva la versión base 0.7.0; la integración de Telegram se desarrolla de forma aislada en la rama experimental `integracion-telegram`.

## Estado de ramas

- `main`: versión estable anterior (0.7.0). No contiene la integración experimental.
- `integracion-telegram`: bot, webhook, primera Mini App, validación de identidad Telegram y controles iniciales de acceso.
- La rama experimental **no está lista para producción**: falta configurar la URL HTTPS de la Mini App y registrar el webhook, ejecutar la actualización controlada del esquema en la base existente y completar las pruebas de funcionamiento.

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
La ruta `POST /api/telegram/auth/claim-legacy` acepta el código desde una sesión Telegram verificada. El código se almacena como hash, vence en 24 horas y se consume al vincular: el hash y el vencimiento se borran en la misma actualización que asigna `telegramId`. Se limita a cinco intentos por Telegram cada 15 minutos. El código se genera desde un entorno administrativo conectado a la base PostgreSQL existente con `npm run legacy:claim -- Aetheriusar`. El script comprueba que exista exactamente un comandante con ese nombre y que aún no esté vinculado; genera 32 bytes aleatorios, guarda únicamente el hash y el vencimiento de 24 horas en el registro de ese comandante, y muestra el código para entregarlo por un canal privado al titular cuya identidad haya sido verificada por el administrador. Nunca ejecutar el script en un equipo o terminal compartidos ni copiar el código a Git, tickets o canales públicos. La verificación de identidad del titular sigue siendo un paso humano obligatorio: el nombre del comandante no demuestra propiedad.

El webhook todavía debe registrarse en Telegram con `setWebhook`. No se registra automáticamente.

## Vinculación de comandantes existentes

La cuenta heredada `Aetheriusar` debe conservarse junto con sus planetas y recursos. No se permite reclamarla únicamente escribiendo el nombre del comandante ni se debe asociar automáticamente al primer Telegram que la solicite.

El mecanismo de recuperación ya está implementado en la rama experimental y su compilación está aprobada. La emisión del código requiere acceso administrativo a la base de datos y verificación humana del titular; no se habilitará en producción hasta aplicar el esquema de forma controlada y probar el flujo completo.

## Base de datos y despliegue

- PostgreSQL y los datos existentes deben conservarse.
- No borrar ni recrear la base de datos.
- No ejecutar resets de Prisma.
- La rama experimental no debe desplegarse en el servicio de producción hasta completar la vinculación de cuentas y validar compilación, autenticación, permisos y webhook.
- Los cambios de esta rama no modifican `main` ni despliegan por sí solos en Railway.

## Compilación

El workflow de GitHub Actions ejecuta `npm install` y `npm run build` en Node.js 20 para la rama experimental y para pull requests hacia `main`. La compilación debe figurar como exitosa antes de considerar la integración lista.
