import { resolveFleetBattle, type FleetComposition } from "./fleet-combat.js";

export const pirateLootResources = [
  "iron", "titanium", "uranium", "crystal", "fuel", "food", "credits", "energy"
] as const;

export type PirateResource = typeof pirateLootResources[number];

export interface PirateRaidResult {
  battle: ReturnType<typeof resolveFleetBattle>;
  loot: Record<PirateResource, bigint>;
  cargoUsed: bigint;
}

/**
 * A victorious raid takes up to 10% of each resource, constrained by
 * surviving raider cargo capacity. Resource order is stable and deterministic.
 */
export function resolvePirateRaid(
  attackerFleet: FleetComposition,
  defenderFleet: FleetComposition,
  shipStats: Parameters<typeof resolveFleetBattle>[2],
  resources: Record<PirateResource, bigint>,
  cargoCapacity: number
): PirateRaidResult {
  const battle = resolveFleetBattle(attackerFleet, defenderFleet, shipStats);
  const loot = Object.fromEntries(pirateLootResources.map(key => [key, 0n])) as Record<PirateResource, bigint>;
  let cargoUsed = 0n;
  let remaining = BigInt(Math.max(0, Math.floor(Number.isFinite(cargoCapacity) ? cargoCapacity : 0)));

  if (battle.attackerWon) {
    for (const resource of pirateLootResources) {
      if (remaining <= 0n) break;
      const stock = resources[resource] > 0n ? resources[resource] : 0n;
      const requested = stock / 10n;
      const taken = requested < remaining ? requested : remaining;
      loot[resource] = taken;
      cargoUsed += taken;
      remaining -= taken;
    }
  }

  return { battle, loot, cargoUsed };
}
