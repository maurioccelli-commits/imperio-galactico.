# Imperio Galáctico 0.4.0 — paquete de prueba GitHub + Railway

Este paquete contiene un prototipo inicial ejecutable del backend y una página web sencilla para probarlo.

## 1. Subir a GitHub
1. Descargá y descomprimí `imperio_galactico_github_railway_v0_4.zip`.
2. Creá un repositorio vacío en GitHub, por ejemplo `imperio-galactico`.
3. Subí **el contenido de la carpeta** a la raíz del repositorio (no la carpeta ZIP).
4. Confirmá que `.env` no se suba. El archivo `.gitignore` ya lo excluye.

## 2. Desplegar en Railway
1. En Railway, creá un proyecto nuevo desde tu repositorio GitHub.
2. Agregá un servicio **PostgreSQL** dentro del mismo proyecto.
3. En el servicio de la aplicación, agregá la variable `DATABASE_URL` como referencia a la variable `DATABASE_URL` del servicio PostgreSQL. Railway permite seleccionar la referencia desde el panel de variables.
4. Railway detectará `railway.toml`. El build instala dependencias y compila; el inicio aplica el esquema Prisma y levanta el servidor.
5. Generá un dominio público para el servicio de la aplicación.
6. Abrí el dominio: aparecerá la página de prueba. El endpoint `/health` debe devolver `ok: true`.

Variables:
- `DATABASE_URL`: obligatoria; usar la referencia interna del PostgreSQL de Railway.
- `PORT`: Railway la asigna automáticamente; localmente usa 3000.
- `NODE_ENV`: Railway puede configurarla como `production`.

## 3. Probar localmente (opcional)
Requiere Node.js 20+ y PostgreSQL.
1. Copiá `.env.example` como `.env`.
2. Configurá `DATABASE_URL` para tu PostgreSQL local.
3. Ejecutá `npm install`.
4. Ejecutá `npm run db:generate`.
5. Ejecutá `npm run db:push`.
6. Ejecutá `npm run dev`.
7. Abrí `http://localhost:3000`.

## 4. Qué se puede probar
- Página inicial en `/`.
- Estado del servidor en `/health`.
- Crear un comandante de prueba desde la página.
- Asignación de su planeta principal y recursos iniciales.
- Generación idempotente de 2 sectores de prueba (3 sistemas y 5 planetas por sector).
- Consultar jugador: `GET /api/players/:id`.
- Consultar galaxia: `GET /api/galaxy/sectors`.
- Consultar economía: `GET /api/planets/:planetId/economy`.
- Iniciar construcción: `POST /api/planets/:planetId/buildings` con JSON `{"buildingType":"iron_mine"}`.

## 5. Límites importantes de esta versión
- Es un prototipo de prueba, no el juego completo.
- Las rutas `/api/dev/*` están abiertas y no deben compartirse como servicio público de producción.
- Todavía no está conectada la autenticación de Telegram Mini App.
- La economía y los tiempos son valores iniciales de prueba.
- El esquema se aplica con `prisma db push` para facilitar el primer prototipo. Antes de un lanzamiento real hay que pasar a migraciones Prisma versionadas, respaldos y un proceso de despliegue controlado.
- La producción offline se liquida al consultar la economía del planeta; todavía falta un trabajador programado global que procese todos los planetas.
- No se han implementado todavía combate, viajes, investigación, alianzas, mercado ni pagos Stars.

No incluyas tokens, contraseñas ni archivos `.env` en GitHub.
