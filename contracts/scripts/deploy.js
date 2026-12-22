const { ethers } = require("hardhat");

async function main() {
  const wld = process.env.WLD_TOKEN_ADDRESS;
  const treasury = process.env.TREASURY_ADDRESS;
  if (!wld || !ethers.isAddress(wld)) throw new Error("Set WLD_TOKEN_ADDRESS to the verified WLD ERC-20 address for the selected network.");
  if (!treasury || !ethers.isAddress(treasury)) throw new Error("Set TREASURY_ADDRESS to the receiving treasury wallet.");
  const cap = ethers.parseUnits(process.env.CLY_MAX_SUPPLY || "100000000", 18);
  const price = ethers.parseUnits(process.env.LAND_PRICE_WLD || "10", 18);
  const [deployer] = await ethers.getSigners();
  console.log("Deploying World Colonies with", deployer.address);

  const Credit = await ethers.getContractFactory("ColonyCredit");
  const credit = await Credit.deploy(cap);
  await credit.waitForDeployment();

  const Land = await ethers.getContractFactory("ColonyLand");
  const land = await Land.deploy(wld, treasury);
  await land.waitForDeployment();

  const Game = await ethers.getContractFactory("WorldColony");
  const game = await Game.deploy(await credit.getAddress(), await land.getAddress());
  await game.waitForDeployment();

  await (await credit.setGame(await game.getAddress())).wait();

  for (let i = 0; i < 40; i++) {
    const biome = i % 5;
    const rarity = i < 20 ? 0 : (i < 34 ? 1 : 2);
    const tierPrice = price * BigInt(1 + Math.floor(i / 10));
    await (await land.createLand(tierPrice, biome, rarity)).wait();
  }

  console.log(JSON.stringify({
    network: (await ethers.provider.getNetwork()).name,
    chainId: Number((await ethers.provider.getNetwork()).chainId),
    deployer: deployer.address,
    wld,
    treasury,
    cly: await credit.getAddress(),
    land: await land.getAddress(),
    game: await game.getAddress(),
    landCount: 40
  }, null, 2));
}
main().catch(error => { console.error(error); process.exitCode = 1; });
