import type { PrismaClient } from "@prisma/client";
import { retrySerializableTransaction } from "./fleet-movements.js";

const SEASON_LENGTH_DAYS = 90;
const DAY = 24 * 60 * 60 * 1000;

const eventTemplates = [
  { code: "void-signal", day: 7, duration: 3, title: "La señal del Vacío", description: "Una transmisión desconocida atraviesa los sectores. Los observatorios imperiales registran una señal que podría cambiar la historia de la galaxia." },
  { code: "crystal-rain", day: 21, duration: 5, title: "Lluvia de cristales", description: "Una nube de fragmentos cristalinos cruza los sistemas habitados. Los comandantes documentan el fenómeno y sus consecuencias." },
  { code: "sector-convergence", day: 45, duration: 4, title: "Convergencia de sectores", description: "Anomalías gravitacionales acercan temporalmente rutas y regiones antes aisladas. Se abre un nuevo capítulo en los mapas galácticos." },
  { code: "ancient-awakening", day: 70, duration: 7, title: "El despertar de los antiguos", description: "Estructuras olvidadas emiten pulsos de energía. El acontecimiento queda registrado como uno de los hitos de la temporada." }
] as const;

type EmpireScoreInput = {
  mainPlanet: { id: string; buildings: { level: number }[] } | null;
  ownedPlanets: { id: string; buildings: { level: number }[] }[];
  researchProgress: { level: number }[];
};

export function seasonProgressScore(currentScore: bigint, baselineScore: bigint): bigint {
  return currentScore > baselineScore ? currentScore - baselineScore : 0n;
}

function empireScore(player: EmpireScoreInput): bigint {
  const planets = new Map<string, { buildings: { level: number }[] }>();
  if (player.mainPlanet) planets.set(player.mainPlanet.id, player.mainPlanet);
  for (const planet of player.ownedPlanets) planets.set(planet.id, planet);
  let buildingLevels = 0;
  for (const planet of planets.values()) {
    for (const building of planet.buildings) buildingLevels += building.level;
  }
  const researchLevels = player.researchProgress.reduce((sum, item) => sum + item.level, 0);
  return BigInt(planets.size * 500 + buildingLevels * 100 + researchLevels * 250);
}

async function seedSeasonRecords(prisma: PrismaClient, seasonId: string, startsAt: Date) {
  const players = await prisma.player.findMany({
    include: {
      mainPlanet: { include: { buildings: { select: { level: true } } } },
      ownedPlanets: { include: { buildings: { select: { level: true } } } },
      researchProgress: { select: { level: true } }
    }
  });
  for (const player of players) {
    await prisma.seasonStanding.upsert({
      where: { seasonId_playerId: { seasonId, playerId: player.id } },
      create: { seasonId, playerId: player.id, baselineScore: empireScore(player), score: 0n },
      update: {}
    });
  }

  for (const event of eventTemplates) {
    const starts = new Date(startsAt.getTime() + event.day * DAY);
    const ends = new Date(starts.getTime() + event.duration * DAY);
    await prisma.galacticEvent.upsert({
      where: { seasonId_code: { seasonId, code: event.code } },
      create: {
        seasonId, code: event.code, title: event.title, description: event.description,
        startsAt: starts, endsAt: ends, status: "scheduled"
      },
      update: {}
    });
  }
}

export async function ensureActiveSeason(prisma: PrismaClient) {
  const now = new Date();
  let season = await prisma.season.findFirst({ where: { status: "active" }, orderBy: { number: "desc" } });
  if (season && season.endsAt <= now) {
    await prisma.season.update({ where: { id: season.id }, data: { status: "completed" } });
    season = null;
  }
  if (!season) {
    const latest = await prisma.season.findFirst({ orderBy: { number: "desc" } });
    const number = (latest?.number ?? 0) + 1;
    const startsAt = now;
    const endsAt = new Date(startsAt.getTime() + SEASON_LENGTH_DAYS * DAY);
    try {
      season = await prisma.season.create({
        data: { number, name: `Temporada ${number}`, startsAt, endsAt, status: "active" }
      });
      await seedSeasonRecords(prisma, season.id, startsAt);
    } catch (error) {
      // Another application instance may have created the same season concurrently.
      season = await prisma.season.findFirst({ where: { status: "active" }, orderBy: { number: "desc" } });
      if (!season) throw error;
    }
  } else {
    // Backfill any players created after the season began without crediting their pre-season progress.
    const players = await prisma.player.findMany({
      include: {
        mainPlanet: { include: { buildings: { select: { level: true } } } },
        ownedPlanets: { include: { buildings: { select: { level: true } } } },
        researchProgress: { select: { level: true } }
      }
    });
    for (const player of players) {
      await prisma.seasonStanding.upsert({
        where: { seasonId_playerId: { seasonId: season.id, playerId: player.id } },
        create: { seasonId: season.id, playerId: player.id, baselineScore: empireScore(player), score: 0n },
        update: {}
      });
    }
    await seedSeasonEventsOnly(prisma, season.id, season.startsAt);
  }
  return season;
}

async function seedSeasonEventsOnly(prisma: PrismaClient, seasonId: string, startsAt: Date) {
  for (const event of eventTemplates) {
    const starts = new Date(startsAt.getTime() + event.day * DAY);
    const ends = new Date(starts.getTime() + event.duration * DAY);
    await prisma.galacticEvent.upsert({
      where: { seasonId_code: { seasonId, code: event.code } },
      create: {
        seasonId, code: event.code, title: event.title, description: event.description,
        startsAt: starts, endsAt: ends, status: "scheduled"
      },
      update: {}
    });
  }
}

export async function getSeasonOverview(prisma: PrismaClient, playerId: string) {
  const season = await ensureActiveSeason(prisma);
  const now = new Date();
  await retrySerializableTransaction(() => prisma.$transaction(async tx => {
    const players = await tx.player.findMany({
      include: {
        mainPlanet: { include: { buildings: { select: { level: true } } } },
        ownedPlanets: { include: { buildings: { select: { level: true } } } },
        researchProgress: { select: { level: true } }
      }
    });

    for (const player of players) {
      const currentScore = empireScore(player);
      const standing = await tx.seasonStanding.upsert({
        where: { seasonId_playerId: { seasonId: season.id, playerId: player.id } },
        // If a record is missing (for example after an interrupted season seed), establish
        // the baseline now instead of crediting the empire's entire pre-existing value.
        create: { seasonId: season.id, playerId: player.id, baselineScore: currentScore, score: 0n },
        update: {}
      });
      const progress = seasonProgressScore(currentScore, standing.baselineScore);
      if (progress !== standing.score) {
        await tx.seasonStanding.update({ where: { id: standing.id }, data: { score: progress } });
      }
    }

    await tx.galacticEvent.updateMany({
      where: { seasonId: season.id, startsAt: { lte: now }, endsAt: { gt: now }, status: { not: "active" } },
      data: { status: "active" }
    });
    await tx.galacticEvent.updateMany({
      where: { seasonId: season.id, endsAt: { lte: now }, status: { not: "completed" } },
      data: { status: "completed" }
    });
  }, { isolationLevel: "Serializable", timeout: 15000 }));

  const [standings, myStanding, events] = await Promise.all([
    prisma.seasonStanding.findMany({
      where: { seasonId: season.id },
      orderBy: [{ score: "desc" }, { updatedAt: "asc" }],
      take: 20,
      include: { player: { select: { commanderName: true } } }
    }),
    prisma.seasonStanding.findUnique({
      where: { seasonId_playerId: { seasonId: season.id, playerId } }
    }),
    prisma.galacticEvent.findMany({ where: { seasonId: season.id }, orderBy: { startsAt: "asc" } })
  ]);
  const allRanked = await prisma.seasonStanding.findMany({
    where: { seasonId: season.id },
    orderBy: [{ score: "desc" }, { updatedAt: "asc" }],
    select: { playerId: true }
  });
  const myRank = allRanked.findIndex(item => item.playerId === playerId) + 1;

  return {
    playerId,
    season: {
      id: season.id, number: season.number, name: season.name, status: season.status,
      startsAt: season.startsAt, endsAt: season.endsAt,
      daysRemaining: Math.max(0, Math.ceil((season.endsAt.getTime() - now.getTime()) / DAY))
    },
    myStanding: { rank: myRank, score: myStanding?.score ?? 0n },
    leaderboard: standings.map((item, index) => ({
      rank: index + 1, playerId: item.playerId, commanderName: item.player.commanderName, score: item.score
    })),
    events
  };
}
