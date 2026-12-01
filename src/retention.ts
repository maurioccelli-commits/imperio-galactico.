import { prisma } from "./db.js";

const CLEANUP_LOCK_ID = 726198003;
const DAY_MS = 24 * 60 * 60 * 1000;
const INACTIVITY_DAYS = 60;
const CHALLENGE_RETENTION_DAYS = 7;

export type RetentionCleanupResult = {
  skipped: boolean;
  challengesDeleted: number;
  playersDeleted: number;
};

export async function runRetentionCleanup(client: any = prisma, now: Date = new Date()): Promise<RetentionCleanupResult> {
  const challengeCutoff = new Date(now.getTime() - CHALLENGE_RETENTION_DAYS * DAY_MS);
  const inactiveCutoff = new Date(now.getTime() - INACTIVITY_DAYS * DAY_MS);

  return client.$transaction(async (tx: any) => {
    const locks = await tx.$queryRaw`SELECT pg_try_advisory_xact_lock(${CLEANUP_LOCK_ID}) AS locked`;
    if (!locks?.[0]?.locked) {
      return { skipped: true, challengesDeleted: 0, playersDeleted: 0 };
    }

    const challengeResult = await tx.adminActionChallenge.deleteMany({
      where: { createdAt: { lt: challengeCutoff } }
    });

    const inactivePlayers = await tx.player.findMany({
      where: { lastLoginAt: { lt: inactiveCutoff } },
      select: { id: true }
    });

    let playersDeleted = 0;
    for (const player of inactivePlayers) {
      await tx.battleReport.deleteMany({
        where: { OR: [{ attackerPlayerId: player.id }, { defenderPlayerId: player.id }] }
      });
      await tx.planet.deleteMany({
        where: { OR: [{ ownerId: player.id }, { mainOwnerId: player.id }] }
      });
      const deleted = await tx.player.deleteMany({ where: { id: player.id, lastLoginAt: { lt: inactiveCutoff } } });
      playersDeleted += deleted.count;
    }

    return {
      skipped: false,
      challengesDeleted: challengeResult.count,
      playersDeleted
    };
  }, { isolationLevel: "Serializable", timeout: 60000 });
}

export function startRetentionCleanupScheduler(): void {
  const run = () => {
    void runRetentionCleanup()
      .then(result => {
        if (!result.skipped && (result.challengesDeleted || result.playersDeleted)) {
          console.info("Retention cleanup completed:", result);
        }
      })
      .catch(error => console.error("Retention cleanup failed:", error));
  };

  run();
  const timer = setInterval(run, DAY_MS);
  timer.unref?.();
}
