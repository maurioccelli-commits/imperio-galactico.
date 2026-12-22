# World Colonies — Primera versión

## Estado
Primera versión de contratos para World Chain. El código se entrega para revisión y despliegue de prueba; no hay contratos desplegados ni tokens reales habilitados por este commit.

## Bucle jugable
1. El jugador conecta una billetera compatible con World Chain.
2. Consulta el catálogo de tierras disponibles.
3. Aprueba WLD y compra una parcela NFT. El pago WLD se envía directamente a la tesorería configurada.
4. Reclama una única dotación inicial de CLY y recursos.
5. Construye una instalación en su parcela pagando CLY y consumiendo recursos.
6. Reclama producción acumulada. La producción se calcula en contrato, con un máximo de 24 horas por liquidación.
7. Amplía su colonia y repite el ciclo.

## Monedas
- WLD: solo compra primaria de tierras en la primera versión.
- CLY: moneda de uso interno para construir y progresar. Tiene un límite de suministro configurable al desplegar ColonyCredit; no se promete precio, liquidez, rentabilidad ni canje.

## Recursos
Energía, mineral, alimentos y componentes. Los inventarios se guardan en el contrato de juego. En esta primera versión no son tokens transferibles: permanecen on-chain dentro del inventario del jugador.

## Edificios
- Solar: genera energía.
- Mina: genera mineral.
- Granja: genera alimentos.
- Fábrica: genera componentes.

La producción y la emisión de CLY dependen de los niveles de edificios y del tiempo transcurrido. La liquidación está limitada a 24 horas para que la acumulación offline no sea ilimitada.

## Seguridad y límites
- Las tierras son ERC-721 transferibles.
- El catálogo y los precios de tierras son administrados por el propietario del contrato.
- La compra requiere aprobación ERC-20 WLD.
- CLY limita el suministro total al cap fijado en su constructor.
- El juego no custodia WLD: el pago va a la tesorería indicada.
- Los recursos no se pueden transferir ni vender todavía.
- No hay mercado P2P, facciones, temporadas, combate, staking ni recompensas por referidos en esta versión.
- Antes de mainnet: compilar, probar, auditar, verificar la dirección oficial de WLD en World Chain, desplegar primero en World Chain Sepolia y verificar contratos.

## Parámetros iniciales de balance
- Dotación inicial: 100 CLY, 100 energía, 50 mineral, 50 alimentos.
- Producción por nivel y hora: solar 10 energía; mina 5 mineral; granja 8 alimentos; fábrica 2 componentes.
- Emisión: 1 CLY por nivel total de edificios por hora.
- Construcción: 25 CLY + 10 mineral + 5 componentes en nivel 1. Los costes aumentan por nivel.
- Máximo 20 niveles por edificio.
- Producción offline liquidable: 24 horas.

Son parámetros de prototipo, no valores económicos finales.
