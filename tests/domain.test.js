import test from "node:test";
import assert from "node:assert/strict";
import {
  costForLevel,
  durationForLevel,
  storageCapacityFor
} from "../dist/economy.js";
import { researchCost, researchDuration } from "../dist/research.js";
import { planetBonus, planetCatalog, shipCatalog } from "../dist/galaxy.js";
import { selectSafeFleetReturnPlanet, shouldReturnPirateInterceptionFleet, isNeutralPirateBase, fleetMovementFuelCost, fleetReturnTravelSeconds, isFleetMovementDue, isInterceptEligible, fleetMovementRetryAt, shouldTransferFleetOnArrival, retrySerializableTransaction } from "../dist/fleet-movements.js";

test("building costs scale by level and preserve integer resource amounts", () => {
  assert.deepEqual(costForLevel("iron_mine", 1), {
    iron: 300n, titanium: 50n, crystal: 20n
  });
  assert.deepEqual(costForLevel("iron_mine", 2), {
    iron: 495n, titanium: 83n, crystal: 33n
  });
  assert.equal(costForLevel("unknown_building", 1), null);
});

test("building construction time scales by level", () => {
  assert.equal(durationForLevel("iron_mine", 1), 300);
  assert.equal(durationForLevel("iron_mine", 2), 450);
  assert.equal(durationForLevel("unknown_building", 1), 0);
});

test("warehouse and logistics levels determine storage capacity", () => {
  assert.equal(storageCapacityFor([]), 20000n);
  assert.equal(storageCapacityFor([{ type: "warehouse", level: 2 }]), 40000n);
  assert.equal(storageCapacityFor([{ type: "warehouse", level: 2 }], 3), 52000n);
  assert.equal(storageCapacityFor([{ type: "warehouse", level: 2 }], 99), 60000n);
});

test("research costs scale by target level", () => {
  assert.deepEqual(researchCost("metallurgy", 1), {
    iron: 500n, titanium: 200n, crystal: 100n, uranium: 0n
  });
  assert.deepEqual(researchCost("metallurgy", 2), {
    iron: 850n, titanium: 340n, crystal: 170n, uranium: 0n
  });
  assert.equal(researchCost("missing_technology", 1), null);
});

test("computing research reduces research duration, capped at 25 percent", () => {
  assert.equal(researchDuration("metallurgy", 1, 0), 600);
  assert.equal(researchDuration("metallurgy", 1, 1), 570);
  assert.equal(researchDuration("metallurgy", 1, 5), 450);
  assert.equal(researchDuration("metallurgy", 1, 10), 450);
  assert.equal(researchDuration("missing_technology", 1), 0);
});

test("planet bonuses match the planet catalog", () => {
  assert.equal(planetBonus("oceanico", "food"), 0.30);
  assert.equal(planetBonus("oceanico", "crystal"), 0.10);
  assert.equal(planetBonus("toxico", "uranium"), 0.30);
  assert.equal(planetBonus("unknown_planet", "food"), 0);
  assert.equal(planetCatalog.gaseoso.habitability, 0);
});

test("ship catalog exposes valid movement and combat stats", () => {
  for (const [id, ship] of Object.entries(shipCatalog)) {
    assert.ok(ship.speed > 0, id + " must have positive speed");
    assert.ok(ship.attack >= 0 && ship.defense >= 0, id + " must have non-negative combat stats");
    assert.ok(ship.cost.iron > 0n && ship.cost.fuel > 0n, id + " must have positive construction costs");
  }
  assert.equal(shipCatalog.colonizer.speed, 65);
  assert.equal(shipCatalog.corvette.defense, 100);
});

import { findHyperlanePath } from "../dist/hyperlanes.js";

test("hyperlane routing chooses the cheapest connected route", () => {
  const routes = [
    { fromSystemId: "A", toSystemId: "B", distance: 10 },
    { fromSystemId: "B", toSystemId: "D", distance: 10 },
    { fromSystemId: "A", toSystemId: "C", distance: 12 },
    { fromSystemId: "C", toSystemId: "D", distance: 12 }
  ];
  assert.deepEqual(findHyperlanePath("A", "D", 20, routes), {
    distance: 9,
    systems: ["A", "B", "D"],
    legDistances: [4.5, 4.5]
  });
});

test("hyperlane alternatives can avoid a blocked edge", () => {
  const routes = [
    { fromSystemId: "A", toSystemId: "B", distance: 10 },
    { fromSystemId: "B", toSystemId: "D", distance: 10 },
    { fromSystemId: "A", toSystemId: "C", distance: 12 },
    { fromSystemId: "C", toSystemId: "D", distance: 12 }
  ];
  const blocked = new Set(["A::B"]);
  assert.deepEqual(findHyperlanePath("A", "D", 20, routes, blocked), {
    distance: 10.8,
    systems: ["A", "C", "D"],
    legDistances: [5.4, 5.4]
  });
});

test("hyperlane routing falls back to direct travel when no cheaper route exists", () => {
  const routes = [{ fromSystemId: "A", toSystemId: "B", distance: 100 }];
  assert.deepEqual(findHyperlanePath("A", "B", 10, routes), {
    distance: 10,
    systems: ["A", "B"],
    legDistances: [10]
  });
  assert.deepEqual(findHyperlanePath("A", "Z", 10, routes), {
    distance: 10,
    systems: ["A", "Z"],
    legDistances: [10]
  });
});

test("hyperlane routing handles a trip within the same system", () => {
  assert.deepEqual(findHyperlanePath("A", "A", 10, []), {
    distance: 0,
    systems: ["A"],
    legDistances: []
  });
});

import { resolveFleetBattle } from "../dist/fleet-combat.js";

test("fleet combat calculates power and returns survivors and losses", () => {
  const stats = {
    fighter: { attack: 35, defense: 18 },
    corvette: { attack: 95, defense: 100 }
  };
  const result = resolveFleetBattle({ fighter: 4 }, { corvette: 2 }, stats);
  assert.equal(result.attackPower, 140);
  assert.equal(result.defensePower, 200);
  assert.equal(result.attackerWon, false);
  assert.deepEqual(result.attacker.lost, { fighter: 3 });
  assert.deepEqual(result.attacker.survivors, { fighter: 1 });
  assert.deepEqual(result.defender.lost, { corvette: 1 });
  assert.deepEqual(result.defender.survivors, { corvette: 1 });
});

test("fleet combat applies the existing loss caps in overwhelming battles", () => {
  const stats = {
    fighter: { attack: 1000, defense: 0 },
    scout: { attack: 0, defense: 1 }
  };
  const result = resolveFleetBattle({ fighter: 10 }, { scout: 10 }, stats);
  assert.equal(result.attackerWon, true);
  assert.deepEqual(result.attacker.lost, {});
  assert.deepEqual(result.attacker.survivors, { fighter: 10 });
  assert.deepEqual(result.defender.lost, { scout: 10 });
  assert.deepEqual(result.defender.survivors, {});
});

test("fleet combat treats unknown ship types as zero-power units", () => {
  const result = resolveFleetBattle({ unknown: 3 }, { unknown: 2 }, {});
  assert.equal(result.attackPower, 0);
  assert.equal(result.defensePower, 0);
  assert.equal(result.attackerWon, false);
  assert.deepEqual(result.attacker.survivors, { unknown: 3 });
  assert.deepEqual(result.defender.survivors, { unknown: 2 });
});

import { canFoundColony, colonizationFuelCost, resolveColonizationArrival } from "../dist/colonization.js";

test("successful colonization consumes colonizers and returns escorts", () => {
  const result = resolveColonizationArrival({ colonizer: 2, fighter: 3, corvette: 1 }, true);
  assert.equal(result.success, true);
  assert.equal(result.colonizersConsumed, 2);
  assert.deepEqual(result.escortsToReturn, { fighter: 3, corvette: 1 });
});

test("failed colonization loses colonizers but returns surviving escorts", () => {
  const result = resolveColonizationArrival({ colonizer: 2, fighter: 3 }, false);
  assert.equal(result.success, false);
  assert.equal(result.colonizersConsumed, 2);
  assert.deepEqual(result.escortsToReturn, { fighter: 3 });
});

test("colonization arrival ignores empty and non-positive escort entries", () => {
  const result = resolveColonizationArrival({ colonizer: 1, fighter: 0, corvette: -2 }, true);
  assert.deepEqual(result.escortsToReturn, {});
});

test("colonization fuel cost scales with distance and total convoy ships", () => {
  assert.equal(colonizationFuelCost(10, { colonizer: 2, fighter: 3 }), 100n);
  assert.equal(colonizationFuelCost(10.2, { colonizer: 1 }), 21n);
  assert.equal(colonizationFuelCost(0, { colonizer: 4 }), 0n);
});


test("normal fleet movement fuel cost preserves the established formula", () => {
  assert.equal(fleetMovementFuelCost(10, 4), 60n);
  assert.equal(fleetMovementFuelCost(10.2, 1), 16n);
  assert.equal(fleetMovementFuelCost(0, 8), 0n);
});

test("fleet movements settle only once when outbound and due", () => {
  const now = new Date("2026-11-30T12:00:00.000Z");
  assert.equal(isFleetMovementDue("outbound", new Date("2026-11-30T11:59:59.000Z"), now), true);
  assert.equal(isFleetMovementDue("outbound", now, now), true);
  assert.equal(isFleetMovementDue("outbound", new Date("2026-11-30T12:00:01.000Z"), now), false);
  assert.equal(isFleetMovementDue("completed", new Date("2026-11-30T11:00:00.000Z"), now), false);
  assert.equal(isFleetMovementDue("returning", new Date("2026-11-30T11:00:00.000Z"), now), false);
});

test("interception ordering is based on arrival timestamps, not delayed processing time", () => {
  const intercept = new Date("2026-11-30T12:00:00.000Z");
  assert.equal(isInterceptEligible("outbound", new Date("2026-11-30T12:00:01.000Z"), intercept), true);
  assert.equal(isInterceptEligible("outbound", intercept, intercept), false);
  assert.equal(isInterceptEligible("outbound", new Date("2026-11-30T11:59:59.000Z"), intercept), false);
  assert.equal(isInterceptEligible("completed", new Date("2026-11-30T12:10:00.000Z"), intercept), false);
});

test("stranded fleet retries are deferred instead of being reprocessed on every request", () => {
  const now = new Date("2026-11-30T12:00:00.000Z");
  assert.equal(fleetMovementRetryAt(now).toISOString(), "2026-11-30T12:15:00.000Z");
  assert.equal(fleetMovementRetryAt(now, 3600).toISOString(), "2026-11-30T13:00:00.000Z");
  assert.equal(fleetMovementRetryAt(now, 0).toISOString(), "2026-11-30T12:01:00.000Z");
});

test("returning fleets travel at the speed of their slowest surviving ship", () => {
  assert.equal(fleetReturnTravelSeconds(10, [100, 50, 80]), 720);
  assert.equal(fleetReturnTravelSeconds(1, [1000, 1000]), 60);
  assert.equal(fleetReturnTravelSeconds(10, []), 600);
  assert.equal(fleetReturnTravelSeconds(10, [0, -5, 50]), 720);
});

test("only player fleet transfers and returns are added to destination inventories", () => {
  assert.equal(shouldTransferFleetOnArrival("transfer"), true);
  assert.equal(shouldTransferFleetOnArrival("return"), true);
  assert.equal(shouldTransferFleetOnArrival("pirate_raid"), false);
  assert.equal(shouldTransferFleetOnArrival("pirate_return"), false);
  assert.equal(shouldTransferFleetOnArrival("intercept"), false);
  assert.equal(shouldTransferFleetOnArrival("colonize"), false);
});

import { isPirateRaidCooldownActive, resolvePirateRaid, resolvePirateRaidFromBattle } from "../dist/pirate-raid.js";

test("pirate raids only loot after victory and respect surviving cargo capacity", () => {
  const resources = {
    iron: 1000n, titanium: 500n, uranium: 300n, crystal: 200n,
    fuel: 400n, food: 600n, credits: 900n, energy: 100n
  };
  const result = resolvePirateRaid(
    { fighter: 3, corvette: 1 },
    {},
    shipCatalog,
    resources,
    100
  );
  assert.equal(result.battle.attackerWon, true);
  assert.equal(result.loot.iron, 26n);
  assert.equal(result.loot.titanium, 13n);
  assert.equal(result.loot.uranium, 7n);
  assert.equal(result.cargoUsed, 100n);
  assert.equal(Object.values(result.loot).reduce((sum, value) => sum + value, 0n), 100n);
});


test("pirate loot resolution reuses the supplied battle result", () => {
  const battle = resolveFleetBattle({ fighter: 3, corvette: 1 }, {}, shipCatalog);
  const result = resolvePirateRaidFromBattle(battle, {
    iron: 1000n, titanium: 500n, uranium: 300n, crystal: 200n,
    fuel: 400n, food: 600n, credits: 900n, energy: 100n
  }, 100);
  assert.equal(result.battle, battle);
  assert.equal(result.battle.attackerWon, true);
  assert.equal(result.cargoUsed, 100n);
});

test("pirate raids take no resources after defeat", () => {
  const result = resolvePirateRaid(
    { fighter: 1 },
    { cruiser: 5 },
    shipCatalog,
    {
      iron: 1000n, titanium: 1000n, uranium: 1000n, crystal: 1000n,
      fuel: 1000n, food: 1000n, credits: 1000n, energy: 1000n
    },
    5000
  );
  assert.equal(result.battle.attackerWon, false);
  assert.equal(result.cargoUsed, 0n);
  assert.equal(Object.values(result.loot).every(value => value === 0n), true);
});

test("pirate loot is zero when cargo capacity or resources are unavailable", () => {
  const result = resolvePirateRaid(
    { fighter: 3 },
    {},
    shipCatalog,
    {
      iron: 0n, titanium: 0n, uranium: 0n, crystal: 0n,
      fuel: 0n, food: 0n, credits: 0n, energy: 0n
    },
    -20
  );
  assert.equal(result.cargoUsed, 0n);
  assert.equal(Object.values(result.loot).every(value => value === 0n), true);
});

test("pirate raid cooldown prevents immediate respawns but expires on schedule", () => {
  const now = new Date("2026-11-30T18:00:00.000Z");
  assert.equal(isPirateRaidCooldownActive(null, now), false);
  assert.equal(isPirateRaidCooldownActive(new Date("2026-11-30T12:00:00.000Z"), now), false);
  assert.equal(isPirateRaidCooldownActive(new Date("2026-11-30T17:59:59.000Z"), now), true);
  assert.equal(isPirateRaidCooldownActive(new Date("2026-11-30T18:00:01.000Z"), now), false);
});


import { aggregatePirateShipCounts, buildPirateFleet, pirateProgressScore } from "../dist/pirate-difficulty.js";
import { seasonProgressScore } from "../dist/seasons.js";

test("pirate difficulty starts with a bounded patrol for a new empire", () => {
  const score = pirateProgressScore({
    ships: { scout: 20, transport: 10, colonizer: 5 },
    planetBuildingLevels: [2],
    researchLevels: []
  }, shipCatalog);
  const difficulty = buildPirateFleet(score, shipCatalog);
  assert.equal(score, 60);
  assert.equal(difficulty.targetPower, 135);
  assert.deepEqual(difficulty.fleet, { corvette: 1, fighter: 1 });
  const attackPower = Object.entries(difficulty.fleet).reduce(
    (sum, [type, quantity]) => sum + shipCatalog[type].attack * quantity, 0
  );
  assert.equal(attackPower, 130);
  assert.ok(attackPower <= difficulty.targetPower);
});

test("pirate difficulty scales with military ships, buildings, worlds and research", () => {
  const early = pirateProgressScore({
    ships: { fighter: 1 },
    planetBuildingLevels: [2],
    researchLevels: []
  }, shipCatalog);
  const developed = pirateProgressScore({
    ships: { corvette: 2, frigate: 1, transport: 20 },
    planetBuildingLevels: [6, 5, 4],
    researchLevels: [2, 3, 1]
  }, shipCatalog);
  const earlyFleet = buildPirateFleet(early, shipCatalog);
  const developedFleet = buildPirateFleet(developed, shipCatalog);
  assert.ok(developed > early);
  assert.ok(developedFleet.targetPower > earlyFleet.targetPower);
  const earlyAttack = Object.entries(earlyFleet.fleet).reduce(
    (sum, [type, quantity]) => sum + shipCatalog[type].attack * quantity, 0
  );
  const developedAttack = Object.entries(developedFleet.fleet).reduce(
    (sum, [type, quantity]) => sum + shipCatalog[type].attack * quantity, 0
  );
  assert.ok(developedAttack > earlyAttack);
  assert.equal(developedFleet.fleet.transport, undefined);
});

test("pirate fleet scaling is capped and never creates unbounded capital fleets", () => {
  const difficulty = buildPirateFleet(1_000_000, shipCatalog);
  assert.equal(difficulty.targetPower, 5000);
  assert.ok((difficulty.fleet.cruiser || 0) <= 4);
  assert.ok((difficulty.fleet.frigate || 0) <= 6);
  assert.ok((difficulty.fleet.corvette || 0) <= 10);
  assert.ok((difficulty.fleet.fighter || 0) <= 12);
  const attackPower = Object.entries(difficulty.fleet).reduce(
    (sum, [type, quantity]) => sum + shipCatalog[type].attack * quantity, 0
  );
  assert.ok(attackPower <= difficulty.targetPower);
  assert.ok(difficulty.targetPower - attackPower < shipCatalog.fighter.attack);
});


test("pirate progress aggregates the same ship type across multiple owned planets", () => {
  assert.deepEqual(aggregatePirateShipCounts([
    { shipType: "fighter", quantity: 3 },
    { shipType: "corvette", quantity: 2 },
    { shipType: "fighter", quantity: 4 },
    { shipType: "transport", quantity: 5 },
    { shipType: "fighter", quantity: -2 }
  ]), { fighter: 7, corvette: 2, transport: 5 });
});


test("serializable transaction retries transient write conflicts and returns the committed result", async () => {
  let attempts = 0;
  const result = await retrySerializableTransaction(async () => {
    attempts++;
    if (attempts < 3) {
      const error = new Error("serialization conflict");
      error.code = "P2034";
      throw error;
    }
    return "committed";
  });
  assert.equal(result, "committed");
  assert.equal(attempts, 3);
});

test("serializable transaction does not retry unrelated errors", async () => {
  let attempts = 0;
  await assert.rejects(retrySerializableTransaction(async () => {
    attempts++;
    const error = new Error("database unavailable");
    error.code = "P1001";
    throw error;
  }), /database unavailable/);
  assert.equal(attempts, 1);
});

test("serializable transaction stops after the configured retry limit", async () => {
  let attempts = 0;
  await assert.rejects(retrySerializableTransaction(async () => {
    attempts++;
    const error = new Error("serialization conflict");
    error.code = "P2034";
    throw error;
  }, 2), /serialization conflict/);
  assert.equal(attempts, 2);
});


test("season scoring excludes progress earned before a commander's baseline", () => {
  assert.equal(seasonProgressScore(1500n, 1500n), 0n);
  assert.equal(seasonProgressScore(1800n, 1500n), 300n);
  assert.equal(seasonProgressScore(1200n, 1500n), 0n);
});

test("new season standings start at zero without crediting existing empire value", () => {
  const currentEmpireScore = 8750n;
  const baselineAtFirstRegistration = currentEmpireScore;
  assert.equal(seasonProgressScore(currentEmpireScore, baselineAtFirstRegistration), 0n);
});


test("colony capacity is rechecked at arrival and never exceeds the current limit", () => {
  const neutral = { ownerId: null, mainOwnerId: null, habitability: 50 };
  assert.equal(canFoundColony(neutral, 2, 3), true);
  assert.equal(canFoundColony(neutral, 3, 3), false);
  assert.equal(canFoundColony(neutral, 3, 4), true);
});

test("colony arrival rejects occupied, dual-owned, and uninhabitable targets", () => {
  assert.equal(canFoundColony({ ownerId: "player-a", mainOwnerId: null, habitability: 50 }, 1, 3), false);
  assert.equal(canFoundColony({ ownerId: null, mainOwnerId: "player-a", habitability: 50 }, 1, 3), false);
  assert.equal(canFoundColony({ ownerId: null, mainOwnerId: null, habitability: 0 }, 1, 3), false);
});


test("pirate interception survivors return only when the raid cannot continue", () => {
  assert.equal(shouldReturnPirateInterceptionFleet(true, 3), true);
  assert.equal(shouldReturnPirateInterceptionFleet(false, 0), true);
  assert.equal(shouldReturnPirateInterceptionFleet(false, 2), false);
});

test("fleet fallback prefers its owned origin and otherwise uses an owned capital", () => {
  const origin = { id: "origin", ownerId: "other", mainOwnerId: null };
  const capital = { id: "capital", ownerId: null, mainOwnerId: "player-a" };
  assert.equal(selectSafeFleetReturnPlanet({ id: "owned-origin", ownerId: "player-a", mainOwnerId: null }, capital, "player-a").id, "owned-origin");
  assert.equal(selectSafeFleetReturnPlanet(origin, capital, "player-a").id, "capital");
});

test("fleet fallback never selects an enemy planet and reports no safe home", () => {
  const enemy = { id: "enemy", ownerId: "player-b", mainOwnerId: null };
  assert.equal(selectSafeFleetReturnPlanet(enemy, null, "player-a"), null);
  assert.equal(selectSafeFleetReturnPlanet(null, enemy, "player-a"), null);
});


test("pirate fleets are deposited directly only at neutral bases", () => {
  assert.equal(isNeutralPirateBase(null, null), true);
  assert.equal(isNeutralPirateBase(undefined, null), true);
  assert.equal(isNeutralPirateBase("player-a", null), false);
  assert.equal(isNeutralPirateBase(null, "player-a"), false);
});
