import { planetBonus } from "./galaxy.js";
import { Prisma } from "@prisma/client";

type Tx = Prisma.TransactionClient;

export const resourceNames = [
  "iron", "titanium", "uranium", "crystal", "fuel", "food", "credits", "energy"
] as const;

export const buildingDefinitions: Record<string, {
  production: Partial<Record<typeof resourceNames[number], number>>;
  cost: { iron: bigint; titanium: bigint; crystal: bigint };
  durationSeconds: number;
}> = {
  iron_mine:     { production: { iron: 100 },     cost: { iron: 300n, titanium: 50n, crystal: 20n }, durationSeconds: 300 },
  titanium_mine: { production: { titanium: 50 },  cost: { iron: 350n, titanium: 40n, crystal: 30n }, durationSeconds: 360 },
  uranium_mine:  { production: { uranium: 10 },   cost: { iron: 450n, titanium: 100n, crystal: 80n }, durationSeconds: 600 },
  crystal_mine:  { production: { crystal: 40 },   cost: { iron: 400n, titanium: 80n, crystal: 60n }, durationSeconds: 540 },
  fuel_refinery: { production: { fuel: 80 },      cost: { iron: 500n, titanium: 120n, crystal: 80n }, durationSeconds: 600 },
  farm:          { production: { food: 150 },     cost: { iron: 250n, titanium: 30n, crystal: 20n }, durationSeconds: 240 },
  power_plant:   { production: { energy: 200 },   cost: { iron: 400n, titanium: 80n, crystal: 50n }, durationSeconds: 420 },
  warehouse:     { production: {},                cost: { iron: 350n, titanium: 100n, crystal: 40n }, durationSeconds: 360 },
  barracks:      { production: {},                cost: { iron: 500n, titanium: 150n, crystal: 100n }, durationSeconds: 600 },
  laboratory:    { production: {},                cost: { iron: 600n, titanium: 200n, crystal: 250n }, durationSeconds: 900 },
  shipyard:      { production: {},                cost: { iron: 1000n, titanium: 500n, crystal: 300n }, durationSeconds: 1200 }
};

const BASE_STORAGE = 20_000n;
const STORAGE_PER_WAREHOUSE_LEVEL = 10_000n;
const MAX_OFFLINE_HOURS = 24;
const LEVEL_COST_FACTOR = 1.65;
const LEVEL_TIME_FACTOR = 1.5;

export function storageCapacityFor(buildings: { type: string; level: number }[], logisticsLevel = 0) {
  const warehouses = buildings.find(b => b.type === "warehouse")?.level ?? 0;
  const base = BASE_STORAGE + BigInt(warehouses) * STORAGE_PER_WAREHOUSE_LEVEL;
  const bonusPercent = BigInt(Math.min(5, Math.max(0, logisticsLevel)) * 10);
  return base * (100n + bonusPercent) / 100n;
}

export async function settlePlanetEconomy(tx: Tx, planetId: string, now = new Date()) {
  const planet = await tx.planet.findUnique({
    where: { id: planetId },
    include: { buildings: true, constructionJobs: {
      where: { status: "building", completesAt: { lte: now } },
      orderBy: { completesAt: "asc" }
    } }
  });
  if (!planet) return null;

  const elapsedMs = Math.max(0, now.getTime() - planet.lastEconomyUpdateAt.getTime());
  const elapsedHours = Math.min(elapsedMs / 3_600_000, MAX_OFFLINE_HOURS);
  const researchOwnerId = planet.mainOwnerId ?? planet.ownerId;
  const research = researchOwnerId
    ? await tx.researchProgress.findMany({ where: { playerId: researchOwnerId } })
    : [];
  const researchLevels = Object.fromEntries(research.map(item => [item.technologyId, item.level]));
  const capacity = storageCapacityFor(planet.buildings, researchLevels.imperial_logistics ?? 0);
  const miningMultiplier = 1 + Math.min(5, researchLevels.efficient_mining ?? 0) * 0.10;
  const fuelMultiplier = 1 + Math.min(5, researchLevels.interstellar_propulsion ?? 0) * 0.10;
  const energyMultiplier = 1 + Math.min(5, researchLevels.quantum_physics ?? 0) * 0.10;
  const mineTypes = new Set(["iron_mine", "titanium_mine", "uranium_mine", "crystal_mine"]);
  const gains: Record<string, bigint> = {};

  for (const building of planet.buildings) {
    const definition = buildingDefinitions[building.type];
    if (!definition) continue;
    const levelMultiplier = 1 + (building.level - 1) * 0.25;
    for (const [resource, hourlyRate] of Object.entries(definition.production)) {
      const technologyMultiplier = (mineTypes.has(building.type) ? miningMultiplier
        : building.type === "fuel_refinery" ? fuelMultiplier
        : building.type === "power_plant" ? energyMultiplier : 1) * (1 + planetBonus(planet.planetType, resource));
      gains[resource] = (gains[resource] ?? 0n) +
        BigInt(Math.floor((hourlyRate ?? 0) * levelMultiplier * technologyMultiplier * elapsedHours));
    }
  }

  const update: Record<string, unknown> = { lastEconomyUpdateAt: now };
  for (const resource of resourceNames) {
    const current = planet[resource];
    const total = current + (gains[resource] ?? 0n);
    const resourceCap = resource === "energy" ? capacity * 2n : capacity;
    update[resource] = total > resourceCap ? resourceCap : total;
  }
  await tx.planet.update({ where: { id: planetId }, data: update as Prisma.PlanetUpdateInput });

  // Complete finished jobs in order. Upsert also supports future level upgrades.
  for (const job of planet.constructionJobs) {
    await tx.building.upsert({
      where: { planetId_type: { planetId, type: job.buildingType } },
      update: { level: job.targetLevel },
      create: { planetId, type: job.buildingType, level: job.targetLevel }
    });
    await tx.constructionJob.update({ where: { id: job.id }, data: { status: "completed" } });
  }

  return tx.planet.findUnique({
    where: { id: planetId },
    include: { buildings: { orderBy: { type: "asc" } },
      constructionJobs: { orderBy: { startedAt: "desc" } } }
  });
}

export function costForLevel(type: string, targetLevel: number) {
  const base = buildingDefinitions[type];
  if (!base) return null;
  const factor = LEVEL_COST_FACTOR ** Math.max(0, targetLevel - 1);
  return {
    iron: BigInt(Math.ceil(Number(base.cost.iron) * factor)),
    titanium: BigInt(Math.ceil(Number(base.cost.titanium) * factor)),
    crystal: BigInt(Math.ceil(Number(base.cost.crystal) * factor))
  };
}

export function durationForLevel(type: string, targetLevel: number) {
  const base = buildingDefinitions[type];
  if (!base) return 0;
  return Math.ceil(base.durationSeconds * (LEVEL_TIME_FACTOR ** Math.max(0, targetLevel - 1)));
}
