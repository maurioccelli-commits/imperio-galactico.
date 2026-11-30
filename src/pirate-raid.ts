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
 * A victorious raid requests up to 10% of each resource. If the total exceeds
 * surviving cargo capacity, the available hold is shared proportionally.
 */
export function resolvePirateRaidFromBattle(
  battle: ReturnType<typeof resolveFleetBattle>,
  resources: Record<PirateResource, bigint>,
  cargoCapacity: number
): PirateRaidResult {
  const loot = Object.fromEntries(pirateLootResources.map(key => [key, 0n])) as Record<PirateResource, bigint>;
  const capacity = BigInt(Math.max(0, Math.floor(Number.isFinite(cargoCapacity) ? cargoCapacity : 0)));

  if (!battle.attackerWon || capacity === 0n) return { battle, loot, cargoUsed: 0n };

  const requested = Object.fromEntries(pirateLootResources.map(key => [
    key, resources[key] > 0n ? resources[key] / 10n : 0n
  ])) as Record<PirateResource, bigint>;
  const totalRequested = pirateLootResources.reduce((sum, key) => sum + requested[key], 0n);
  if (totalRequested <= capacity) {
    for (const key of pirateLootResources) loot[key] = requested[key];
  } else if (totalRequested > 0n) {
    let allocated = 0n;
    for (const key of pirateLootResources) {
      loot[key] = requested[key] * capacity / totalRequested;
      allocated += loot[key];
    }
    let remainder = capacity - allocated;
    for (const key of pirateLootResources) {
      if (remainder === 0n) break;
      if (loot[key] < requested[key]) {
        loot[key] += 1n;
        remainder -= 1n;
      }
    }
  }

  const cargoUsed = pirateLootResources.reduce((sum, key) => sum + loot[key], 0n);
  return { battle, loot, cargoUsed };
}

/** Resolves a raid in one step for callers that do not already have a battle result. */
export function resolvePirateRaid(
  attackerFleet: FleetComposition,
  defenderFleet: FleetComposition,
  shipStats: Parameters<typeof resolveFleetBattle>[2],
  resources: Record<PirateResource, bigint>,
  cargoCapacity: number
): PirateRaidResult {
  const battle = resolveFleetBattle(attackerFleet, defenderFleet, shipStats);
  return resolvePirateRaidFromBattle(battle, resources, cargoCapacity);
}

export function isPirateRaidCooldownActive(
  lastRaidAt: Date | null,
  now: Date,
  cooldownSeconds = 6 * 60 * 60
): boolean {
  if (!lastRaidAt) return false;
  const elapsed = now.getTime() - lastRaidAt.getTime();
  return elapsed >= 0 && elapsed < Math.max(0, cooldownSeconds) * 1000;
}
