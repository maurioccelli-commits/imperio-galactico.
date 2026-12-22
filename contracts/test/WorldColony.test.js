const assert = require("node:assert/strict");
const { ethers } = require("hardhat");

describe("World Colonies v1", function () {
  async function setup() {
    const [owner, player, treasury] = await ethers.getSigners();
    const Mock = await ethers.getContractFactory("MockWLD");
    const wld = await Mock.deploy();
    const Credit = await ethers.getContractFactory("ColonyCredit");
    const cly = await Credit.deploy(ethers.parseUnits("1000000", 18));
    const Land = await ethers.getContractFactory("ColonyLand");
    const land = await Land.deploy(await wld.getAddress(), treasury.address);
    const Game = await ethers.getContractFactory("WorldColony");
    const game = await Game.deploy(await cly.getAddress(), await land.getAddress());
    await cly.setGame(await game.getAddress());
    await land.createLand(ethers.parseUnits("10", 18), 0, 0);
    await wld.mint(player.address, ethers.parseUnits("100", 18));
    return { owner, player, treasury, wld, cly, land, game };
  }

  it("sells a land NFT only after WLD approval and sends WLD to treasury", async function () {
    const { player, treasury, wld, land } = await setup();
    await wld.connect(player).approve(await land.getAddress(), ethers.parseUnits("10", 18));
    await land.connect(player).buyLand(1);
    assert.equal(await land.ownerOf(1), player.address);
    assert.equal(await wld.balanceOf(treasury.address), ethers.parseUnits("10", 18));
  });

  it("gives one starter pack only to a land owner", async function () {
    const { player, wld, cly, land, game } = await setup();
    await assert.rejects(game.connect(player).claimStarter(1));
    await wld.connect(player).approve(await land.getAddress(), ethers.parseUnits("10", 18));
    await land.connect(player).buyLand(1);
    await game.connect(player).claimStarter(1);
    assert.equal(await cly.balanceOf(player.address), ethers.parseUnits("100", 18));
    const inv = await game.inventory(player.address);
    assert.equal(inv.energy, 100n);
    assert.equal(inv.ore, 50n);
    assert.equal(inv.food, 50n);
    assert.equal(inv.components, 20n);
    await assert.rejects(game.connect(player).claimStarter(1));
  });

  it("constructs on owned land and settles production on-chain", async function () {
    const { player, wld, cly, land, game } = await setup();
    await wld.connect(player).approve(await land.getAddress(), ethers.parseUnits("10", 18));
    await land.connect(player).buyLand(1);
    await game.connect(player).claimStarter(1);
    await cly.connect(player).approve(await game.getAddress(), ethers.parseUnits("25", 18));
    await game.connect(player).construct(1, 0);
    await ethers.provider.send("evm_increaseTime", [3600]);
    await ethers.provider.send("evm_mine", []);
    await game.connect(player).claimProduction(1);
    const inv = await game.inventory(player.address);
    const plot = await game.plots(1);
    assert.equal(plot.solar, 1n);
    assert.equal(inv.energy, 110n);
    assert.equal(await cly.balanceOf(player.address), ethers.parseUnits("76", 18));
  });
});
