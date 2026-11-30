import { Prisma } from "@prisma/client";

type Tx = Prisma.TransactionClient;

export type ResearchDefinition = {
  id: string;
  name: string;
  branch: string;
  description: string;
  labLevel: number;
  maxLevel: number;
  prerequisites: { technologyId: string; level: number }[];
  cost: { iron: number; titanium: number; crystal: number; uranium: number };
  durationSeconds: number;
};

export const researchDefinitions: ResearchDefinition[] = [
  { id: "metallurgy", name: "Metalurgia avanzada", branch: "Industria", description: "Reduce un 3% por nivel el costo de construcción de todos los edificios, hasta un 15%.", labLevel: 1, maxLevel: 5, prerequisites: [], cost: { iron: 500, titanium: 200, crystal: 100, uranium: 0 }, durationSeconds: 600 },
  { id: "computing", name: "Computación", branch: "Ciencia", description: "Reduce un 5% por nivel el tiempo de futuras investigaciones, hasta un 25%.", labLevel: 1, maxLevel: 5, prerequisites: [], cost: { iron: 400, titanium: 100, crystal: 250, uranium: 0 }, durationSeconds: 720 },
  { id: "efficient_mining", name: "Extracción eficiente", branch: "Industria", description: "Aumenta un 10% por nivel la producción de las minas de hierro, titanio, uranio y cristal.", labLevel: 2, maxLevel: 5, prerequisites: [{ technologyId: "metallurgy", level: 1 }], cost: { iron: 800, titanium: 250, crystal: 200, uranium: 0 }, durationSeconds: 900 },
  { id: "interstellar_propulsion", name: "Propulsión interestelar", branch: "Exploración", description: "Aumenta un 10% por nivel la producción de combustible de las refinerías, hasta un 50%.", labLevel: 2, maxLevel: 5, prerequisites: [{ technologyId: "computing", level: 1 }], cost: { iron: 1000, titanium: 600, crystal: 300, uranium: 25 }, durationSeconds: 1500 },
  { id: "quantum_physics", name: "Física cuántica", branch: "Ciencia", description: "Aumenta un 10% por nivel la producción de energía de las centrales, hasta un 50%.", labLevel: 3, maxLevel: 5, prerequisites: [{ technologyId: "computing", level: 2 }, { technologyId: "metallurgy", level: 2 }], cost: { iron: 1200, titanium: 500, crystal: 700, uranium: 50 }, durationSeconds: 1800 },
  { id: "imperial_logistics", name: "Logística imperial", branch: "Economía", description: "Aumenta un 10% por nivel la capacidad de almacenamiento imperial, hasta un 50%.", labLevel: 3, maxLevel: 5, prerequisites: [{ technologyId: "computing", level: 2 }], cost: { iron: 1000, titanium: 300, crystal: 500, uranium: 20 }, durationSeconds: 1800 },
  { id: "planetary_shields", name: "Escudos planetarios", branch: "Defensa", description: "Investiga campos de protección para instalaciones y mundos.", labLevel: 3, maxLevel: 5, prerequisites: [{ technologyId: "quantum_physics", level: 2 }, { technologyId: "metallurgy", level: 2 }], cost: { iron: 1500, titanium: 700, crystal: 800, uranium: 75 }, durationSeconds: 2400 },
  { id: "advanced_colonization", name: "Colonización avanzada", branch: "Expansión", description: "Desarrolla conocimientos para ampliar la capacidad de expansión imperial.", labLevel: 4, maxLevel: 5, prerequisites: [{ technologyId: "interstellar_propulsion", level: 2 }, { technologyId: "quantum_physics", level: 1 }], cost: { iron: 2000, titanium: 1000, crystal: 1000, uranium: 100 }, durationSeconds: 3600 }
];

export function researchCost(technologyId: string, targetLevel: number) {
  const definition = researchDefinitions.find(item => item.id === technologyId);
  if (!definition) return null;
  const factor = 1.7 ** Math.max(0, targetLevel - 1);
  return {
    iron: BigInt(Math.ceil(definition.cost.iron * factor)),
    titanium: BigInt(Math.ceil(definition.cost.titanium * factor)),
    crystal: BigInt(Math.ceil(definition.cost.crystal * factor)),
    uranium: BigInt(Math.ceil(definition.cost.uranium * factor))
  };
}

export function researchDuration(technologyId: string, targetLevel: number, computingLevel = 0) {
  const definition = researchDefinitions.find(item => item.id === technologyId);
  if (!definition) return 0;
  const baseDuration = definition.durationSeconds * (1.6 ** Math.max(0, targetLevel - 1));
  const reductionPercent = Math.min(25, Math.max(0, computingLevel) * 5);
  return Math.ceil(baseDuration * (100 - reductionPercent) / 100);
}

export async function settleResearch(tx: Tx, playerId: string, now = new Date()) {
  const completed = await tx.researchJob.findMany({
    where: { playerId, status: "researching", completesAt: { lte: now } },
    orderBy: { completesAt: "asc" }
  });
  for (const job of completed) {
    await tx.researchProgress.upsert({
      where: { playerId_technologyId: { playerId, technologyId: job.technologyId } },
      update: { level: job.targetLevel },
      create: { playerId, technologyId: job.technologyId, level: job.targetLevel }
    });
    await tx.researchJob.update({ where: { id: job.id }, data: { status: "completed" } });
  }
}
