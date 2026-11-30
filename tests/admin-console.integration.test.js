import test from "node:test";
import assert from "node:assert/strict";
import { createHash, randomBytes, randomUUID } from "node:crypto";
import { PrismaClient } from "@prisma/client";
import { canonicalJson, executeAdminAction } from "../dist/admin-console.js";

const databaseUrl = process.env.DATABASE_URL;
let safeTestDatabase = false;
if (process.env.NODE_ENV === "test" && databaseUrl) {
  try {
    const parsed = new URL(databaseUrl);
    safeTestDatabase = ["localhost", "127.0.0.1", "::1"].includes(parsed.hostname) &&
      parsed.pathname === "/imperio_test";
  } catch {
    safeTestDatabase = false;
  }
}

test("admin database transactions persist CRUD and audit atomically", { skip: !safeTestDatabase }, async () => {
  const db = new PrismaClient();
  const adminTelegramId = "integration-" + randomUUID();
  const prefix = "admin-integration-" + randomUUID();
  const hash = (value) => createHash("sha256").update(value).digest("hex");

  async function prepare(payload) {
    const token = randomBytes(32).toString("hex");
    await db.adminActionChallenge.create({
      data: {
        adminTelegramId,
        tokenHash: hash(token),
        actionHash: hash(canonicalJson(payload)),
        payload,
        expiresAt: new Date(Date.now() + 60_000)
      }
    });
    return token;
  }

  async function action(operation, recordId, data, reason) {
    const payload = { operation, model: "Player", recordId, data, reason };
    const token = await prepare(payload);
    return executeAdminAction(db, token, adminTelegramId, operation === "delete" ? "ELIMINAR" : "CONFIRMAR");
  }

  try {
    const created = await action("create", null, { commanderName: prefix + "-crud" }, "Integration create record");
    assert.equal(created.operation, "create");
    const playerId = created.recordId;
    assert.equal((await db.player.findUnique({ where: { id: playerId } })).commanderName, prefix + "-crud");

    const updated = await action("update", playerId, { commanderName: prefix + "-updated" }, "Integration update record");
    assert.equal(updated.record.commanderName, prefix + "-updated");

    const sensitivePlayer = await db.player.create({
      data: {
        commanderName: prefix + "-sensitive",
        legacyClaimTokenHash: "sensitive-test-hash",
        legacyClaimExpiresAt: new Date(Date.now() + 60_000)
      }
    });
    const sanitizedUpdate = await action(
      "update",
      sensitivePlayer.id,
      { commanderName: prefix + "-sanitized" },
      "Integration sensitive response redaction"
    );
    assert.equal(sanitizedUpdate.record.commanderName, prefix + "-sanitized");
    assert.equal(Object.hasOwn(sanitizedUpdate.record, "legacyClaimTokenHash"), false);
    assert.equal(Object.hasOwn(sanitizedUpdate.record, "legacyClaimExpiresAt"), true);
    const sanitizedAudit = await db.adminAuditLog.findFirst({
      where: { adminTelegramId, recordId: sensitivePlayer.id, operation: "update" }
    });
    assert.equal(Object.hasOwn(sanitizedAudit.afterData, "legacyClaimTokenHash"), false);

    const audit = await db.adminAuditLog.findMany({
      where: { adminTelegramId },
      orderBy: { createdAt: "asc" }
    });
    assert.equal(audit.length, 3);
    assert.equal(audit.filter((entry) => entry.operation === "update").length, 2);
    const standardUpdateAudit = audit.find((entry) => entry.afterData?.commanderName === prefix + "-updated");
    assert.ok(standardUpdateAudit);
    assert.equal(standardUpdateAudit.beforeData.commanderName, prefix + "-crud");

    const deleted = await action("delete", playerId, null, "Integration delete record");
    assert.equal(deleted.operation, "delete");
    assert.equal(await db.player.findUnique({ where: { id: playerId } }), null);
    const deleteAudit = await db.adminAuditLog.findFirst({
      where: { adminTelegramId, operation: "delete" }
    });
    assert.equal(deleteAudit.recordId, playerId);

    await db.$executeRawUnsafe("DROP TRIGGER IF EXISTS reject_admin_audit_test_trigger ON \"AdminAuditLog\"");
    await db.$executeRawUnsafe("DROP FUNCTION IF EXISTS reject_admin_audit_test()");
    await db.$executeRawUnsafe(`
      CREATE FUNCTION reject_admin_audit_test() RETURNS trigger
      LANGUAGE plpgsql AS $$
      BEGIN
        RAISE EXCEPTION 'forced audit failure for transaction rollback test';
      END;
      $$;
    `);
    await db.$executeRawUnsafe(`
      CREATE TRIGGER reject_admin_audit_test_trigger
      BEFORE INSERT ON "AdminAuditLog"
      FOR EACH ROW EXECUTE FUNCTION reject_admin_audit_test();
    `);

    const rollbackName = prefix + "-rollback";
    const rollbackPayload = {
      operation: "create",
      model: "Player",
      recordId: null,
      data: { commanderName: rollbackName },
      reason: "Integration rollback audit"
    };
    const rollbackToken = await prepare(rollbackPayload);
    await assert.rejects(
      executeAdminAction(db, rollbackToken, adminTelegramId, "CONFIRMAR")
    );
    assert.equal(await db.player.count({ where: { commanderName: rollbackName } }), 0);
    const rollbackChallenge = await db.adminActionChallenge.findUnique({
      where: { tokenHash: hash(rollbackToken) }
    });
    assert.equal(rollbackChallenge.usedAt, null);

    await db.$executeRawUnsafe("DROP TRIGGER reject_admin_audit_test_trigger ON \"AdminAuditLog\"");
    await db.$executeRawUnsafe("DROP FUNCTION reject_admin_audit_test()");

    const concurrentName = prefix + "-concurrent";
    const concurrentPayload = {
      operation: "create",
      model: "Player",
      recordId: null,
      data: { commanderName: concurrentName },
      reason: "Integration concurrent consume"
    };
    const concurrentToken = await prepare(concurrentPayload);
    const concurrentResults = await Promise.allSettled([
      executeAdminAction(db, concurrentToken, adminTelegramId, "CONFIRMAR"),
      executeAdminAction(db, concurrentToken, adminTelegramId, "CONFIRMAR")
    ]);
    assert.equal(concurrentResults.filter((result) => result.status === "fulfilled").length, 1);
    assert.equal(await db.player.count({ where: { commanderName: concurrentName } }), 1);
    assert.equal(await db.adminAuditLog.count({
      where: { adminTelegramId, recordId: (concurrentResults.find((result) => result.status === "fulfilled")).value.recordId }
    }), 1);
  } finally {
    await db.$executeRawUnsafe("DROP TRIGGER IF EXISTS reject_admin_audit_test_trigger ON \"AdminAuditLog\"").catch(() => {});
    await db.$executeRawUnsafe("DROP FUNCTION IF EXISTS reject_admin_audit_test()").catch(() => {});
    await db.adminAuditLog.deleteMany({ where: { adminTelegramId } }).catch(() => {});
    await db.adminActionChallenge.deleteMany({ where: { adminTelegramId } }).catch(() => {});
    await db.player.deleteMany({ where: { commanderName: { startsWith: prefix } } }).catch(() => {});
    await db.$disconnect();
  }
});
