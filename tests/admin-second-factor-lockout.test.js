import test from "node:test";
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { canonicalJson, executeAdminAction } from "../dist/admin-console.js";

function sha(value) {
  return createHash("sha256").update(value).digest("hex");
}

function mockClient() {
  const challenge = {
    id: "challenge-test",
    adminTelegramId: "1001",
    tokenHash: sha("a".repeat(64)),
    actionHash: sha(canonicalJson({})),
    payload: {},
    usedAt: null,
    expiresAt: new Date(Date.now() + 60_000),
    secondFactorCodeHash: sha("a1b2c3d4e5f6"),
    secondFactorExpiresAt: new Date(Date.now() + 60_000),
    secondFactorAttempts: 0
  };
  const tx = {
    adminActionChallenge: {
      findUnique: async () => challenge,
      updateMany: async ({ where, data }) => {
        if (where.id !== challenge.id || challenge.usedAt) return { count: 0 };
        if (data.secondFactorAttempts?.increment) challenge.secondFactorAttempts += data.secondFactorAttempts.increment;
        if (data.expiresAt) challenge.expiresAt = data.expiresAt;
        return { count: 1 };
      }
    }
  };
  return {
    challenge,
    $transaction: async callback => callback(tx)
  };
}

test("failed Telegram codes persist their attempt count and the fifth attempt locks the challenge", async () => {
  const client = mockClient();
  const token = "a".repeat(64);

  for (let attempt = 1; attempt <= 5; attempt++) {
    await assert.rejects(
      executeAdminAction(client, token, "1001", "CONFIRMAR", "000000000000"),
      /SECOND_FACTOR_INVALID/
    );
    assert.equal(client.challenge.secondFactorAttempts, attempt);
  }

  assert.ok(client.challenge.expiresAt.getTime() <= Date.now());
  await assert.rejects(
    executeAdminAction(client, token, "1001", "CONFIRMAR", "a1b2c3d4e5f6"),
    /CONFIRMATION_INVALID/
  );
  assert.equal(client.challenge.secondFactorAttempts, 5);
});
