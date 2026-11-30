import type { FleetComposition, CombatShipStats } from "./fleet-combat.js";

export interface PirateProgressSnapshot {
  ships: FleetComposition;
  planetBuildingLevels: number[];
  researchLevels: number[];
}

export interface PirateDifficulty {
  progressScore: number;
  targetPower: number;
  fleet: FleetComposition;
}

/**
 * Estimates empire progression from owned military ships, developed worlds,
 * buildings and completed research. Civilian ships do not inflate combat power.
 */
export function pirateProgressScore(snapshot: PirateProgressSnapshot, stats: CombatShipStats): number {
  const militaryPower = Object.entries(snapshot.ships).reduce((sum, [type, quantity]) => {
    if (!["fighter", "corvette", "frigate", "cruiser"].includes(type)) return sum;
    const ship = stats[type];
    return sum + (ship ? ship.attack + ship.defense : 0) * Math.max(0, Number(quantity) || 0);
  }, 0);
  const worldProgress = snapshot.planetBuildingLevels.length * 40
    + snapshot.planetBuildingLevels.reduce((sum, level) => sum + Math.max(0, Number(level) || 0), 0) * 10;
  const researchProgress = snapshot.researchLevels.reduce(
    (sum, level) => sum + Math.max(0, Number(level) || 0) * 30, 0
  );
  return Math.round(militaryPower + worldProgress + researchProgress);
}

/** Sums ship inventories across all owned worlds without overwriting duplicate types. */
export function aggregatePirateShipCounts(
  ships: Array<{ shipType: string; quantity: number }>
): FleetComposition {
  const totals: FleetComposition = {};
  for (const ship of ships) {
    const quantity = Math.max(0, Number(ship.quantity) || 0);
    if (!quantity) continue;
    totals[ship.shipType] = (totals[ship.shipType] || 0) + quantity;
  }
  return totals;
}

/** Creates a bounded pirate fleet whose combat power grows smoothly with the empire. */
export function buildPirateFleet(progressScore: number, stats: CombatShipStats): PirateDifficulty {
  const targetPower = Math.min(5000, Math.max(110, Math.round(100 + Math.max(0, progressScore) * 0.58)));
  const fleet: FleetComposition = {};
  const tiers = [
    { type: "cruiser", limit: 4 },
    { type: "frigate", limit: 6 },
    { type: "corvette", limit: 10 },
    { type: "fighter", limit: 12 }
  ];
  let remaining = targetPower;
  for (const tier of tiers) {
    // Fleet combat compares attacker attack against defender defense, so the
    // difficulty budget must be measured in attack points, not attack+defense.
    const power = stats[tier.type]?.attack || 0;
    if (power <= 0) continue;
    const count = Math.min(tier.limit, Math.floor(remaining / power));
    if (count > 0) {
      fleet[tier.type] = count;
      remaining -= count * power;
    }
  }
  // A minimum patrol ensures new commanders still encounter a meaningful threat.
  if (!Object.keys(fleet).length) fleet.fighter = 2;
  return { progressScore, targetPower, fleet };
}
