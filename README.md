# Imperio Galáctico · World Colonies v1

Esta rama desarrolla una primera versión independiente del juego sobre World Chain. Conserva la versión anterior en main sin modificarla.

## Primera versión
- Compra de parcelas NFT ERC-721 con WLD.
- Token de utilidad CLY con límite de suministro definido al desplegar.
- Kit inicial único para cada billetera que posea tierra.
- Cuatro edificios: solar, mina, granja hidropónica y fábrica.
- Inventario y producción calculados y almacenados en contratos.
- Producción acumulada liquidable con un límite de 24 horas.
- Interfaz web adaptable a móvil y conexión con billetera EVM.

## Contratos
En la carpeta contracts:
1. Copiar .env.example a .env y completar las variables para World Chain Sepolia.
2. npm install
3. npm run compile
4. npm test
5. npm run deploy:sepolia

El despliegue requiere una clave de deployer, una dirección WLD verificada para esa red y una tesorería. No se incluyen claves ni direcciones ficticias.

## Interfaz
Abrir web/index.html desde un servidor estático. Después de desplegar en testnet, copiar las direcciones CLY, Land y Game a web/config.js. Para pruebas en Sepolia, cambiar chainId a 4801 en web/config.js.

## Límites de v1
No incluye aún mercado de recursos, comercio P2P, temporadas, facciones, combate ni staking. No hay promesas de precio, rendimiento o recompra de CLY. Los recursos permanecen en el inventario on-chain, pero no son tokens transferibles.

No desplegar en mainnet ni usar WLD real antes de verificar la dirección oficial del token, probar el flujo completo en World Chain Sepolia y revisar la seguridad de los contratos.
