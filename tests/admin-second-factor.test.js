import test from "node:test";
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import {
  canonicalJson,
  executeAdminAction,
  validateAdminChallenge
} from "../dist/admin-console.js";

const sha = value => createHash("sha256").update(value).digest("hex");
const TOKEN = "a".repeat(64);
const CODE = "a1b2c3d4e5f6";
const ADMIN = "1001";
const OTHER_ADMIN = "2002";

function fixture(now = new Date()) {
  const payload = {
    operation: "adjustResources",
    model: "Planet",
    recordId: "planet-test",
    data: { resource: "iron", delta: "5" },
    reason: "Prueba automatizada de seguridad"
  };
  const challenge = {
    id: "challenge-test",
    adminTelegramId: ADMIN,
    tokenHash: sha(TOKEN),
    actionHash: sha(canonicalJson(payload)),
    payload,
    usedAt: null,
    expiresAt: new Date(now.getTime() + 5 * 60_000),
    secondFactorCodeHash: sha(CODE),
    secondFactorExpiresAt: new Date(now.getTime() + 5 * 60_000),
    secondFactorAttempts: 0
  };
  const planet = { id: "planet-test", iron: 10n };
  const audit = [];
  const tx = {
    adminActionChallenge: {
      findUnique: async () => challenge,
      updateMany: async ({ where, data }) => {
        if (where.id !== challenge.id || where.adminTelegramId !== ADMIN ||
            (where.usedAt === null && challenge.usedAt !== null)) return { count: 0 };
        if (data.secondFactorAttempts?.increment) challenge.secondFactorAttempts += data.secondFactorAttempts.increment;
        if (data.expiresAt) challenge.expiresAt = data.expiresAt;
        if (data.usedAt) challenge.usedAt = data.usedAt;
        return { count: 1 };
      }
    },
    planet: {
      findUnique: async () => ({ ...planet }),
      update: async ({ data }) => {
        planet.iron += data.iron.increment;
        return { ...planet };
      }
    },
    adminAuditLog: {
      create: async ({ data }) => { audit.push(data); return data; }
    }
  };
  const client = { $transaction: async callback => callback(tx) };
  return { now, payload, challenge, planet, audit, client };
}

test("expired challenge and expired Telegram factor are rejected at their exact expiry boundary", () => {
  const now = new Date("2026-12-01T12:00:00.000Z");
  const base = fixture(now).challenge;
  assert.equal(validateAdminChallenge(
    { ...base, expiresAt: now }, ADMIN, "CONFIRMAR", CODE, now
  ), "CONFIRMATION_INVALID");
  assert.equal(validateAdminChallenge(
    { ...base, secondFactorExpiresAt: now }, ADMIN, "CONFIRMAR", CODE, now
  ), "SECOND_FACTOR_INVALID");
});

test("a different administrator cannot consume or invalidate another administrator's challenge", async () => {
  const state = fixture();
  await assert.rejects(
    executeAdminAction(state.client, TOKEN, OTHER_ADMIN, "CONFIRMAR", CODE),
    /CONFIRMATION_INVALID/
  );
  assert.equal(state.challenge.usedAt, null);
  assert.equal(state.challenge.secondFactorAttempts, 0);
  assert.equal(state.planet.iron, 10n);
  assert.equal(state.audit.length, 0);

  const result = await executeAdminAction(state.client, TOKEN, ADMIN, "CONFIRMAR", CODE);
  assert.equal(result.record.iron, "15");
});

test("a failed code attempt can be retried with the correct code before lockout", async () => {
  const state = fixture();
  await assert.rejects(
    executeAdminAction(state.client, TOKEN, ADMIN, "CONFIRMAR", "000000000000"),
    /SECOND_FACTOR_INVALID/
  );
  assert.equal(state.challenge.secondFactorAttempts, 1);
  assert.equal(state.challenge.usedAt, null);
  assert.equal(state.planet.iron, 10n);

  const result = await executeAdminAction(state.client, TOKEN, ADMIN, "CONFIRMAR", CODE);
  assert.equal(result.record.iron, "15");
  assert.equal(state.challenge.secondFactorAttempts, 1);
  assert.equal(state.audit.length, 1);
});

test("a phrase error does not execute the action and a corrected phrase can complete it", async () => {
  const state = fixture();
  await assert.rejects(
    executeAdminAction(state.client, TOKEN, ADMIN, "ELIMINAR", CODE),
    /CONFIRMATION_PHRASE/
  );
  assert.equal(state.challenge.usedAt, null);
  assert.equal(state.planet.iron, 10n);
  const result = await executeAdminAction(state.client, TOKEN, ADMIN, "CONFIRMAR", CODE);
  assert.equal(result.record.iron, "15");
});

test("a successfully consumed challenge cannot be replayed", async () => {
  const state = fixture();
  await executeAdminAction(state.client, TOKEN, ADMIN, "CONFIRMAR", CODE);
  assert.equal(state.planet.iron, 15n);
  assert.equal(state.audit.length, 1);

  await assert.rejects(
    executeAdminAction(state.client, TOKEN, ADMIN, "CONFIRMAR", CODE),
    /CONFIRMATION_INVALID/
  );
  assert.equal(state.planet.iron, 15n);
  assert.equal(state.audit.length, 1);
});

test("the challenge is rejected if its prepared action payload is changed", () => {
  const state = fixture();
  const altered = {
    ...state.challenge,
    payload: { ...state.challenge.payload, data: { resource: "iron", delta: "5000" } }
  };
  assert.equal(
    validateAdminChallenge(altered, ADMIN, "CONFIRMAR", CODE),
    "CONFIRMATION_INVALID"
  );
});

test("the fifth incorrect Telegram code locks the challenge and the correct code cannot recover it", async () => {
  const state = fixture();
  for (let attempt = 1; attempt <= 5; attempt++) {
    await assert.rejects(
      executeAdminAction(state.client, TOKEN, ADMIN, "CONFIRMAR", "000000000000"),
      /SECOND_FACTOR_INVALID/
    );
    assert.equal(state.challenge.secondFactorAttempts, attempt);
    assert.equal(state.challenge.usedAt, null);
    assert.equal(state.planet.iron, 10n);
    assert.equal(state.audit.length, 0);
  }

  await assert.rejects(
    executeAdminAction(state.client, TOKEN, ADMIN, "CONFIRMAR", CODE),
    /CONFIRMATION_INVALID/
  );
  assert.equal(state.planet.iron, 10n);
  assert.equal(state.audit.length, 0);
});
