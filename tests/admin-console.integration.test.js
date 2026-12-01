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
    safeTestDatabase = ["localhost", "127.0.0.1", "::1"].includes(parsed.hostname) && parsed.pathname === "/imperio_test";
  } catch { safeTestDatabase = false; }
}

test("admin resource adjustments use atomic deltas, are audited, and single-use", { skip: !safeTestDatabase }, async () => {
  const db = new PrismaClient();
  const adminTelegramId = "integration-" + randomUUID();
  const prefix = "admin-integration-" + randomUUID();
  const hash = value => createHash("sha256").update(value).digest("hex");
  let playerId;
  let planetId;
  async function prepare(payload) {
    const token = randomBytes(32).toString("hex");
    await db.adminActionChallenge.create({ data: {
      adminTelegramId, tokenHash: hash(token), actionHash: hash(canonicalJson(payload)), payload,
      expiresAt: new Date(Date.now() + 60_000), secondFactorCodeHash: hash("a1b2c3d4e5f6"),
      secondFactorExpiresAt: new Date(Date.now() + 60_000)
    } });
    return token;
  }
  async function resourceAction(delta, reason) {
    const payload = { operation: "adjustResources", model: "Planet", recordId: planetId, data: { resource: "iron", delta: String(delta) }, reason };
    const token = await prepare(payload);
    return executeAdminAction(db, token, adminTelegramId, "CONFIRMAR", "a1b2c3d4e5f6");
  }
  try {
    const player = await db.player.create({ data: { commanderName: prefix } });
    playerId = player.id;
    const planet = await db.planet.create({ data: {
      name: prefix + "-world", planetType: "terrestre", size: "mediano", ownerId: playerId, iron: 10n
    } });
    planetId = planet.id;
    const updated = await resourceAction(10, "Integration resource adjustment");
    assert.equal(updated.operation, "adjustResources");
    assert.equal(updated.model, "Planet");
    assert.equal(updated.record.iron, "20");
    assert.equal((await db.planet.findUnique({ where: { id: planetId } })).iron, 20n);
    const audit = await db.adminAuditLog.findMany({ where: { adminTelegramId }, orderBy: { createdAt: "asc" } });
    assert.equal(audit.length, 1);
    assert.equal(audit[0].beforeData.iron, "10");
    assert.equal(audit[0].afterData.iron, "20");
    const concurrentToken = await prepare({ operation: "adjustResources", model: "Planet", recordId: planetId, data: { resource: "iron", delta: "20" }, reason: "Integration concurrent consume" });
    const concurrentResults = await Promise.allSettled([
      executeAdminAction(db, concurrentToken, adminTelegramId, "CONFIRMAR", "a1b2c3d4e5f6"),
      executeAdminAction(db, concurrentToken, adminTelegramId, "CONFIRMAR", "a1b2c3d4e5f6")
    ]);
    assert.equal(concurrentResults.filter(result => result.status === "fulfilled").length, 1);
    assert.equal((await db.planet.findUnique({ where: { id: planetId } })).iron, 40n);
    assert.equal(await db.adminAuditLog.count({ where: { adminTelegramId, operation: "adjustResources", recordId: planetId } }), 2);
    const insufficientToken = await prepare({
      operation: "adjustResources", model: "Planet", recordId: planetId,
      data: { resource: "iron", delta: "-41" }, reason: "Integration prevent negative balance"
    });
    await assert.rejects(
      executeAdminAction(db, insufficientToken, adminTelegramId, "CONFIRMAR", "a1b2c3d4e5f6"),
      /ADMIN_RESOURCE_BALANCE_INSUFFICIENT/
    );
    assert.equal((await db.planet.findUnique({ where: { id: planetId } })).iron, 40n);

    const shipCreatePayload = {
      operation: "create", model: "Ship", recordId: null,
      data: { playerId, planetId, shipType: "scout", quantity: 3 },
      reason: "Integration ship grant"
    };
    const shipCreateToken = await prepare(shipCreatePayload);
    const granted = await executeAdminAction(db, shipCreateToken, adminTelegramId, "CONFIRMAR", "a1b2c3d4e5f6");
    const shipId = granted.record.id;
    assert.equal(granted.model, "Ship");
    assert.equal(granted.record.quantity, 3);

    const repeatedGrantToken = await prepare({
      operation: "create", model: "Ship", recordId: null,
      data: { playerId, planetId, shipType: "scout", quantity: 1 },
      reason: "Integration repeated ship grant"
    });
    const repeatedGrant = await executeAdminAction(db, repeatedGrantToken, adminTelegramId, "CONFIRMAR", "a1b2c3d4e5f6");
    assert.equal(repeatedGrant.record.id, shipId);
    assert.equal(repeatedGrant.record.quantity, 4);

    const shipGrantAdjustment = await prepare({
      operation: "adjustQuantity", model: "Ship", recordId: shipId,
      data: { delta: "2" }, reason: "Integration add ships by delta"
    });
    const increased = await executeAdminAction(db, shipGrantAdjustment, adminTelegramId, "CONFIRMAR", "a1b2c3d4e5f6");
    assert.equal(increased.record.quantity, 6);

    const shipWithdrawAdjustment = await prepare({
      operation: "adjustQuantity", model: "Ship", recordId: shipId,
      data: { delta: "-6" }, reason: "Integration remove ships by delta"
    });
    const withdrawn = await executeAdminAction(db, shipWithdrawAdjustment, adminTelegramId, "CONFIRMAR", "a1b2c3d4e5f6");
    assert.equal(withdrawn.record.quantity, 0);
    assert.equal((await db.ship.findUnique({ where: { id: shipId } })).quantity, 0);

    const excessiveWithdrawal = await prepare({
      operation: "adjustQuantity", model: "Ship", recordId: shipId,
      data: { delta: "-1" }, reason: "Integration reject excessive ship withdrawal"
    });
    await assert.rejects(
      executeAdminAction(db, excessiveWithdrawal, adminTelegramId, "CONFIRMAR", "a1b2c3d4e5f6"),
      /ADMIN_SHIP_QUANTITY_INSUFFICIENT/
    );
    assert.equal((await db.ship.findUnique({ where: { id: shipId } })).quantity, 0);
    assert.equal(await db.adminAuditLog.count({ where: { adminTelegramId, modelName: "Ship" } }), 4);
  } finally {
    await db.adminAuditLog.deleteMany({ where: { adminTelegramId } }).catch(() => {});
    await db.adminActionChallenge.deleteMany({ where: { adminTelegramId } }).catch(() => {});
    if (planetId) await db.planet.deleteMany({ where: { id: planetId } }).catch(() => {});
    if (playerId) await db.player.deleteMany({ where: { id: playerId } }).catch(() => {});
    await db.$disconnect();
  }
});
