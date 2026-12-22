const { ethers } = require("hardhat");

async function main() {
  const [deployer] = await ethers.getSigners();
  const network = await ethers.provider.getNetwork();
  const chainId = Number(network.chainId);
  let wld = process.env.WLD_TOKEN_ADDRESS;
  let mockWldAddress = null;

  if (!wld && chainId === 4801) {
    const MockWLD = await ethers.getContractFactory("MockWLD");
    const mock = await MockWLD.deploy();
    await mock.waitForDeployment();
    await (await mock.mint(deployer.address, ethers.parseUnits("10000", 18))).wait();
    wld = await mock.getAddress();
    mockWldAddress = wld;
  }
  if (!wld || !ethers.isAddress(wld)) {
    throw new Error("Set WLD_TOKEN_ADDRESS to the verified WLD ERC-20 address for this network. Sepolia can deploy a mock token automatically.");
  }

  const treasury = process.env.TREASURY_ADDRESS || (chainId === 4801 ? deployer.address : "");
  if (!treasury || !ethers.isAddress(treasury)) {
    throw new Error("Set TREASURY_ADDRESS to the receiving treasury wallet.");
  }
  const cap = ethers.parseUnits(process.env.CLY_MAX_SUPPLY || "100000000", 18);
  const price = ethers.parseUnits(process.env.LAND_PRICE_WLD || "10", 18);
  console.log("Deploying World Colonies", { chainId, deployer: deployer.address, treasury });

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
    network: network.name,
    chainId,
    deployer: deployer.address,
    wld,
    mockWldAddress,
    treasury,
    cly: await credit.getAddress(),
    land: await land.getAddress(),
    game: await game.getAddress(),
    landCount: 40
  }, null, 2));
}
main().catch(error => { console.error(error); process.exitCode = 1; });
