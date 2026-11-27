import { Prisma } from "@prisma/client";

type Tx = Prisma.TransactionClient;

export const buildingDefinitions: Record<string, {
  production: Record<string, number>;
  cost: { iron: bigint; titanium: bigint; crystal: bigint };
  durationSeconds: number;
}> = {
  iron_mine:      { production: { iron: 100 },     cost: { iron: 300n, titanium: 50n, crystal: 20n }, durationSeconds: 300 },
  titanium_mine:  { production: { titanium: 50 },  cost: { iron: 350n, titanium: 40n, crystal: 30n }, durationSeconds: 360 },
  uranium_mine:   { production: { uranium: 10 },   cost: { iron: 450n, titanium: 100n, crystal: 80n }, durationSeconds: 600 },
  crystal_mine:   { production: { crystal: 40 },   cost: { iron: 400n, titanium: 80n, crystal: 60n }, durationSeconds: 540 },
  fuel_refinery:  { production: { fuel: 80 },      cost: { iron: 500n, titanium: 120n, crystal: 80n }, durationSeconds: 600 },
  farm:           { production: { food: 150 },     cost: { iron: 250n, titanium: 30n, crystal: 20n }, durationSeconds: 240 },
  power_plant:    { production: { energy: 200 },   cost: { iron: 400n, titanium: 80n, crystal: 50n }, durationSeconds: 420 },
  warehouse:      { production: {},               cost: { iron: 350n, titanium: 100n, crystal: 40n }, durationSeconds: 360 },
  barracks:       { production: {},               cost: { iron: 500n, titanium: 150n, crystal: 100n }, durationSeconds: 600 },
  laboratory:     { production: {},               cost: { iron: 600n, titanium: 200n, crystal: 250n }, durationSeconds: 900 },
  shipyard:       { production: {},               cost: { iron: 1000n, titanium: 500n, crystal: 300n }, durationSeconds: 1200 }
};

const storageCapacity = 20000n;
const resources = ["iron", "titanium", "uranium", "crystal", "fuel", "food", "credits", "energy"] as const;

export async function settlePlanetEconomy(tx: Tx, planetId: string, now = new Date()) {
  const planet = await tx.planet.findUnique({
    where: { id: planetId },
    include: {
      buildings: true,
      constructionJobs: { where: { status: "building", completesAt: { lte: now } } }
    }
  });
  if (!planet) return null;

  const elapsedHours = Math.max(0, (now.getTime() - planet.lastEconomyUpdateAt.getTime()) / 3_600_000);
  const gains: Record<string, bigint> = {};

  for (const building of planet.buildings) {
    const definition = buildingDefinitions[building.type];
    if (!definition) continue;
    const multiplier = 1 + (building.level - 1) * 0.25;
    for (const [resource, hourlyRate] of Object.entries(definition.production)) {
      gains[resource] = (gains[resource] ?? 0n) + BigInt(Math.floor(hourlyRate * multiplier * elapsedHours));
    }
  }

  const data: Record<string, unknown> = { lastEconomyUpdateAt: now };
  for (const resource of resources) {
    const current = planet[resource];
    const gain = gains[resource] ?? 0n;
    const total = current + gain;
    data[resource] = total > storageCapacity ? storageCapacity : total;
  }
  await tx.planet.update({ where: { id: planetId }, data: data as Prisma.PlanetUpdateInput });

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
    include: { buildings: true, constructionJobs: { orderBy: { startedAt: "asc" } } }
  });
}
