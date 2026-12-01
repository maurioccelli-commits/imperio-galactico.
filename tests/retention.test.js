import test from "node:test";
import assert from "node:assert/strict";
import { runRetentionCleanup } from "../dist/retention.js";

test("retention cleanup removes challenges older than seven days and fully deletes captains inactive for sixty days", async () => {
  const now = new Date("2026-12-01T12:00:00.000Z");
  const calls = [];
  const tx = {
    $queryRaw: async (strings, ...values) => {
      calls.push({ query: strings.join("?"), values });
      return [{ locked: true }];
    },
    adminActionChallenge: {
      deleteMany: async args => {
        calls.push({ challengeWhere: args.where });
        return { count: 3 };
      }
    },
    player: {
      findMany: async args => {
        calls.push({ playerFindWhere: args.where });
        return [{ id: "inactive-1" }, { id: "inactive-2" }];
      },
      deleteMany: async args => {
        calls.push({ playerDeleteWhere: args.where });
        return { count: 1 };
      }
    },
    battleReport: {
      deleteMany: async args => calls.push({ battleReportWhere: args.where })
    },
    planet: {
      findMany: async args => {
        calls.push({ planetFindWhere: args.where });
        return [{ id: "world-1" }, { id: "world-2" }];
      },
      deleteMany: async args => calls.push({ planetWhere: args.where })
    }
  };
  const client = { $transaction: async (callback, options) => {
    calls.push({ transactionOptions: options });
    return callback(tx);
  } };

  const result = await runRetentionCleanup(client, now);
  assert.deepEqual(result, { skipped: false, challengesDeleted: 3, playersDeleted: 2 });
  const challengeCutoff = new Date("2026-11-24T12:00:00.000Z");
  const inactiveCutoff = new Date("2026-10-02T12:00:00.000Z");
  assert.equal(calls.find(x => x.challengeWhere)?.challengeWhere.createdAt.lt.getTime(), challengeCutoff.getTime());
  assert.equal(calls.find(x => x.playerFindWhere)?.playerFindWhere.lastLoginAt.lt.getTime(), inactiveCutoff.getTime());
  assert.deepEqual(calls.find(x => x.playerFindWhere)?.playerFindWhere.telegramId, { not: null });
  assert.equal(calls.filter(x => x.battleReportWhere).length, 2);
  assert.equal(calls.filter(x => x.planetFindWhere).length, 2);
  assert.equal(calls.filter(x => x.planetWhere).length, 2);
  assert.equal(calls.filter(x => x.playerDeleteWhere).length, 2);
  assert.ok(calls.filter(x => x.playerDeleteWhere).every(x => x.playerDeleteWhere.telegramId.not === null));
  assert.ok(calls.every(x => !x.transactionOptions || x.transactionOptions.isolationLevel === "Serializable"));
});

test("retention cleanup does nothing when another instance holds the advisory lock", async () => {
  const client = { $transaction: async callback => callback({
    $queryRaw: async () => [{ locked: false }]
  }) };
  const result = await runRetentionCleanup(client, new Date("2026-12-01T12:00:00.000Z"));
  assert.deepEqual(result, { skipped: true, challengesDeleted: 0, playersDeleted: 0 });
});

test("retention cleanup preserves a captain's history if the captain becomes active before deletion", async () => {
  const calls = [];
  const tx = {
    $queryRaw: async () => [{ locked: true }],
    adminActionChallenge: { deleteMany: async () => ({ count: 0 }) },
    player: {
      findMany: async () => [{ id: "recently-active" }],
      deleteMany: async args => {
        calls.push({ playerDeleteWhere: args.where });
        return { count: 0 };
      }
    },
    planet: {
      findMany: async args => {
        calls.push({ planetFindWhere: args.where });
        return [{ id: "protected-world" }];
      },
      deleteMany: async args => calls.push({ planetDeleteWhere: args.where })
    },
    battleReport: {
      deleteMany: async args => calls.push({ battleReportDeleteWhere: args.where })
    }
  };
  const client = { $transaction: async callback => callback(tx) };

  const result = await runRetentionCleanup(client, new Date("2026-12-01T12:00:00.000Z"));
  assert.deepEqual(result, { skipped: false, challengesDeleted: 0, playersDeleted: 0 });
  assert.equal(calls.filter(x => x.playerDeleteWhere).length, 1);
  assert.equal(calls.filter(x => x.planetFindWhere).length, 1);
  assert.equal(calls.filter(x => x.planetDeleteWhere).length, 0);
  assert.equal(calls.filter(x => x.battleReportDeleteWhere).length, 0);
});
