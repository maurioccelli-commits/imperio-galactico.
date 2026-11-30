import test from "node:test";
import assert from "node:assert/strict";
import {
  costForLevel,
  durationForLevel,
  storageCapacityFor
} from "../dist/economy.js";
import { researchCost, researchDuration } from "../dist/research.js";
import { planetBonus, planetCatalog, shipCatalog } from "../dist/galaxy.js";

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
