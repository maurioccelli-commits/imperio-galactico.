// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;
import "@openzeppelin/contracts/token/ERC20/ERC20.sol";
import "@openzeppelin/contracts/token/ERC20/IERC20.sol";
import "@openzeppelin/contracts/token/ERC20/utils/SafeERC20.sol";
import "@openzeppelin/contracts/token/ERC721/ERC721.sol";
import "@openzeppelin/contracts/access/Ownable.sol";
import "@openzeppelin/contracts/utils/ReentrancyGuard.sol";

contract ColonyCredit is ERC20, Ownable {
    address public game;
    uint256 public immutable cap;
    error OnlyGame();
    error CapExceeded();
    constructor(uint256 cap_) ERC20("Colony Credit", "CLY") Ownable(msg.sender) {
        require(cap_ > 0, "zero cap"); cap = cap_;
    }
    function setGame(address game_) external onlyOwner { require(game_ != address(0), "zero game"); game = game_; }
    function mint(address to, uint256 amount) external {
        if (msg.sender != game) revert OnlyGame();
        if (totalSupply() + amount > cap) revert CapExceeded();
        _mint(to, amount);
    }
}

contract ColonyLand is ERC721, Ownable, ReentrancyGuard {
    using SafeERC20 for IERC20;
    IERC20 public immutable wld;
    address public immutable treasury;
    uint256 public nextLandId = 1;
    struct Land { uint128 priceWld; uint8 biome; uint8 rarity; bool listed; }
    mapping(uint256 => Land) public lands;
    event LandCreated(uint256 indexed landId, uint256 priceWld, uint8 biome, uint8 rarity);
    event LandPurchased(uint256 indexed landId, address indexed buyer, uint256 priceWld);
    event LandPriceChanged(uint256 indexed landId, uint256 priceWld, bool listed);
    constructor(address wld_, address treasury_) ERC721("World Colonies Land", "WCLAND") Ownable(msg.sender) {
        require(wld_ != address(0) && treasury_ != address(0), "zero address");
        wld = IERC20(wld_); treasury = treasury_;
    }
    function createLand(uint128 priceWld, uint8 biome, uint8 rarity) external onlyOwner returns (uint256 landId) {
        require(priceWld > 0 && biome <= 4 && rarity <= 4, "invalid land");
        landId = nextLandId++; lands[landId] = Land(priceWld, biome, rarity, true);
        emit LandCreated(landId, priceWld, biome, rarity);
    }
    function setLandSale(uint256 landId, uint128 priceWld, bool listed) external onlyOwner {
        require(_ownerOf(landId) == address(0), "already sold");
        require(lands[landId].priceWld != 0, "unknown land");
        require(!listed || priceWld > 0, "zero price");
        lands[landId].priceWld = priceWld; lands[landId].listed = listed;
        emit LandPriceChanged(landId, priceWld, listed);
    }
    function buyLand(uint256 landId) external nonReentrant {
        Land memory item = lands[landId];
        require(item.listed && item.priceWld > 0, "not for sale");
        lands[landId].listed = false;
        wld.safeTransferFrom(msg.sender, treasury, item.priceWld);
        _safeMint(msg.sender, landId);
        emit LandPurchased(landId, msg.sender, item.priceWld);
    }
}

contract WorldColony is Ownable, ReentrancyGuard {
    uint256 public constant MAX_OFFLINE = 24 hours;
    uint256 public constant STARTER_CLY = 100 ether;
    ColonyCredit public immutable cly;
    ColonyLand public immutable land;
    struct Inventory { uint128 energy; uint128 ore; uint128 food; uint128 components; bool starterClaimed; }
    struct Plot { uint32 solar; uint32 mine; uint32 farm; uint32 factory; uint64 lastClaim; }
    mapping(address => Inventory) public inventory;
    mapping(uint256 => Plot) public plots;
    event StarterClaimed(address indexed player, uint256 indexed landId, uint256 cly);
    event ProductionClaimed(address indexed player, uint256 indexed landId, uint256 elapsed, uint256 clyMinted);
    event BuildingConstructed(address indexed player, uint256 indexed landId, uint8 buildingType, uint256 level, uint256 clyCost);
    constructor(address cly_, address land_) Ownable(msg.sender) {
        require(cly_ != address(0) && land_ != address(0), "zero address");
        cly = ColonyCredit(cly_); land = ColonyLand(land_);
    }
    function claimStarter(uint256 landId) external {
        require(land.ownerOf(landId) == msg.sender, "buy land first");
        Inventory storage inv = inventory[msg.sender];
        require(!inv.starterClaimed, "starter already claimed");
        inv.starterClaimed = true;
        inv.energy += 100; inv.ore += 50; inv.food += 50; inv.components += 20;
        plots[landId].lastClaim = uint64(block.timestamp);
        cly.mint(msg.sender, STARTER_CLY);
        emit StarterClaimed(msg.sender, landId, STARTER_CLY);
    }
    function construct(uint256 landId, uint8 buildingType) external nonReentrant {
        require(land.ownerOf(landId) == msg.sender, "not land owner");
        require(buildingType <= 3, "invalid building");
        Plot storage p = plots[landId];
        uint256 level;
        if (buildingType == 0) level = p.solar;
        else if (buildingType == 1) level = p.mine;
        else if (buildingType == 2) level = p.farm;
        else level = p.factory;
        require(level < 20, "max level");
        uint256 cost = (25 + level * 20) * 1 ether;
        Inventory storage inv = inventory[msg.sender];
        uint256 oreCost = 10 + level * 5;
        uint256 componentCost = 5 + level * 3;
        require(inv.ore >= oreCost && inv.components >= componentCost, "resources missing");
        cly.transferFrom(msg.sender, address(this), cost);
        inv.ore -= uint128(oreCost); inv.components -= uint128(componentCost);
        if (buildingType == 0) p.solar++;
        else if (buildingType == 1) p.mine++;
        else if (buildingType == 2) p.farm++;
        else p.factory++;
        if (p.lastClaim == 0) p.lastClaim = uint64(block.timestamp);
        emit BuildingConstructed(msg.sender, landId, buildingType, level + 1, cost);
    }
    function claimProduction(uint256 landId) external {
        require(land.ownerOf(landId) == msg.sender, "not land owner");
        Plot storage p = plots[landId];
        require(p.lastClaim != 0, "claim starter first");
        uint256 elapsed = block.timestamp - p.lastClaim;
        uint256 capped = elapsed > MAX_OFFLINE ? MAX_OFFLINE : elapsed;
        uint256 hoursElapsed = capped / 1 hours;
        require(hoursElapsed > 0, "nothing to claim yet");
        p.lastClaim += uint64(hoursElapsed * 1 hours);
        Inventory storage inv = inventory[msg.sender];
        inv.energy += uint128(uint256(p.solar) * hoursElapsed * 10);
        inv.ore += uint128(uint256(p.mine) * hoursElapsed * 5);
        inv.food += uint128(uint256(p.farm) * hoursElapsed * 8);
        inv.components += uint128(uint256(p.factory) * hoursElapsed * 2);
        uint256 minted = (uint256(p.solar) + p.mine + p.farm + p.factory) * hoursElapsed * 1 ether;
        if (minted > 0) cly.mint(msg.sender, minted);
        emit ProductionClaimed(msg.sender, landId, hoursElapsed * 1 hours, minted);
    }
    function getPlot(uint256 landId) external view returns (Plot memory) { return plots[landId]; }
}
