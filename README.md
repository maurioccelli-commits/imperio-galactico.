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


## World Colonies v1 · World Chain

Esta rama incorpora una primera versión on-chain separada del prototipo anterior:
- Tierras ERC-721 compradas con WLD.
- CLY como moneda interna con suministro máximo configurable.
- Kit inicial único para cada billetera propietaria de tierra.
- Cuatro edificios, inventario y producción registrados en contratos.
- Interfaz web conectada a billetera EVM en `web/index.html`.
- Contratos y pruebas en `contracts/`; reglas en `docs/WORLDCHAIN_V1.md`.

Para compilar y probar: entrar en `contracts/`, ejecutar `npm install`, `npm run compile` y `npm test`. Para desplegar en World Chain Sepolia, completar `.env` a partir de `.env.example` y ejecutar `npm run deploy:sepolia`. En Sepolia se puede desplegar automáticamente un WLD simulado; en mainnet se exige una dirección WLD real verificada.

La rama no despliega contratos ni mueve WLD real. La versión anterior en `main` permanece intacta.
