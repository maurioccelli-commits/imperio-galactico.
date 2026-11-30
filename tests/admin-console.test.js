import test from "node:test";
import assert from "node:assert/strict";
import { adminModel, adminSafe, canonicalJson, parseAdminData } from "../dist/admin-console.js";

test("administrator confirmation hashes are independent of JSON key ordering", () => {
  assert.equal(
    canonicalJson({ operation: "update", data: { iron: "10", name: "A" } }),
    canonicalJson({ data: { name: "A", iron: "10" }, operation: "update" })
  );
});

test("admin editor parses large BigInt values without precision loss", () => {
  const planet = adminModel("Planet");
  const parsed = parseAdminData(planet, { iron: "900719925474099312345" }, "update");
  assert.equal(parsed.iron, 900719925474099312345n);
});

test("admin editor rejects invalid numeric values and immutable identifiers", () => {
  const planet = adminModel("Planet");
  assert.throws(() => parseAdminData(planet, { iron: "many" }, "update"), /entero válido/);
  assert.throws(() => parseAdminData(planet, { id: "replacement" }, "update"), /identificador/);
});

test("admin editor can clear nullable fields", () => {
  const player = adminModel("Player");
  const parsed = parseAdminData(player, { telegramId: null }, "update");
  assert.equal(parsed.telegramId, null);
});

test("credential-like fields are redacted and cannot be edited through the console", () => {
  const player = adminModel("Player");
  const safe = adminSafe({ commanderName: "Comandante", legacyClaimTokenHash: "sensitive-hash" });
  assert.deepEqual(safe, { commanderName: "Comandante" });
  assert.throws(
    () => parseAdminData(player, { legacyClaimTokenHash: "replacement" }, "update"),
    /no existe o no es un campo simple/
  );
});

import { createHash } from "node:crypto";
import { validateAdminChallenge } from "../dist/admin-console.js";

function makeChallenge(overrides = {}) {
  const payload = {
    operation: "update",
    model: "Planet",
    recordId: "planet-test",
    data: { iron: "25" },
    reason: "Prueba aislada de seguridad"
  };
  const canonical = canonicalJson(payload);
  return {
    adminTelegramId: "1001",
    usedAt: null,
    expiresAt: new Date("2026-11-30T20:05:00.000Z"),
    secondFactorCodeHash: createHash("sha256").update("a1b2c3d4e5f6").digest("hex"),
    secondFactorExpiresAt: new Date("2026-11-30T20:05:00.000Z"),
    payload,
    actionHash: createHash("sha256").update(canonical).digest("hex"),
    ...overrides
  };
}

test("admin challenge accepts only the matching administrator and confirmation phrase", () => {
  const challenge = makeChallenge();
  assert.equal(validateAdminChallenge(challenge, "1001", "CONFIRMAR", "a1b2c3d4e5f6", new Date("2026-11-30T20:00:00.000Z")), null);
});

test("admin challenge rejects use by a different administrator", () => {
  assert.equal(
    validateAdminChallenge(makeChallenge(), "2002", "CONFIRMAR", "a1b2c3d4e5f6", new Date("2026-11-30T20:00:00.000Z")),
    "CONFIRMATION_INVALID"
  );
});

test("admin challenge rejects expired and already consumed confirmations", () => {
  const now = new Date("2026-11-30T20:06:00.000Z");
  assert.equal(validateAdminChallenge(makeChallenge(), "1001", "CONFIRMAR", "a1b2c3d4e5f6", now), "CONFIRMATION_INVALID");
  assert.equal(
    validateAdminChallenge(makeChallenge({ usedAt: new Date("2026-11-30T20:01:00.000Z") }), "1001", "CONFIRMAR", "a1b2c3d4e5f6", now),
    "CONFIRMATION_INVALID"
  );
});

test("admin challenge rejects tampered payloads and incorrect confirmation phrases", () => {
  const tampered = makeChallenge({ payload: { operation: "delete", model: "Planet", recordId: "planet-test" } });
  assert.equal(
    validateAdminChallenge(tampered, "1001", "ELIMINAR", "a1b2c3d4e5f6", new Date("2026-11-30T20:00:00.000Z")),
    "CONFIRMATION_INVALID"
  );
  assert.equal(
    validateAdminChallenge(makeChallenge(), "1001", "ELIMINAR", "a1b2c3d4e5f6", new Date("2026-11-30T20:00:00.000Z")),
    "CONFIRMATION_PHRASE"
  );
});

test("admin delete challenge requires the explicit ELIMINAR phrase", () => {
  const payload = { operation: "delete", model: "Planet", recordId: "planet-test", data: null, reason: "Prueba aislada de borrado" };
  const challenge = makeChallenge({
    payload,
    actionHash: createHash("sha256").update(canonicalJson(payload)).digest("hex")
  });
  assert.equal(validateAdminChallenge(challenge, "1001", "CONFIRMAR", "a1b2c3d4e5f6", new Date("2026-11-30T20:00:00.000Z")), "CONFIRMATION_PHRASE");
  assert.equal(validateAdminChallenge(challenge, "1001", "ELIMINAR", "a1b2c3d4e5f6", new Date("2026-11-30T20:00:00.000Z")), null);
});


test("successful admin action response uses the same recursive redaction as snapshots and audit", () => {
  const safe = adminSafe({
    id: "record-1",
    commanderName: "Comandante",
    privateKey: "must-not-leak",
    settings: { apiKey: "must-not-leak", visible: true },
    nested: [{ authorization: "must-not-leak", value: 7 }]
  });
  assert.deepEqual(safe, {
    id: "record-1",
    commanderName: "Comandante",
    settings: { visible: true },
    nested: [{ value: 7 }]
  });
});

test("admin snapshots recursively redact private keys, seed phrases, session data and Telegram init data", () => {
  const safe = adminSafe({
    commanderName: "Comandante",
    credentials: {
      privateKey: "private-value",
      mnemonic: "seed words",
      sessionToken: "session-value"
    },
    nested: [{ visible: "ok", authorization: "Bearer secret", telegramInitData: "init-data" }]
  });
  assert.deepEqual(safe, {
    commanderName: "Comandante",
    nested: [{ visible: "ok" }]
  });
});


test("admin challenge requires the matching unexpired Telegram one-time code", () => {
  const challenge = makeChallenge();
  const now = new Date("2026-11-30T20:00:00.000Z");
  assert.equal(validateAdminChallenge(challenge, "1001", "CONFIRMAR", "000000000000", now), "SECOND_FACTOR_INVALID");
  assert.equal(validateAdminChallenge(makeChallenge({ secondFactorExpiresAt: new Date("2026-11-30T19:59:00.000Z") }), "1001", "CONFIRMAR", "a1b2c3d4e5f6", now), "SECOND_FACTOR_INVALID");
  assert.equal(validateAdminChallenge(challenge, "1001", "CONFIRMAR", "a1b2c3d4e5f6", now), null);
  assert.equal(validateAdminChallenge(makeChallenge({ secondFactorAttempts: 5 }), "1001", "CONFIRMAR", "a1b2c3d4e5f6", now), "CONFIRMATION_INVALID");
});


import { adminPrepareErrorMessage } from "../dist/admin-console.js";

test("admin preparation returns safe validation details but hides database internals", () => {
  assert.equal(
    adminPrepareErrorMessage(new Error("El campo iron debe ser un entero válido.")),
    "El campo iron debe ser un entero válido."
  );
  assert.equal(
    adminPrepareErrorMessage(new Error("PrismaClientKnownRequestError: database connection string leaked")),
    "No se pudo preparar la operación administrativa. Revisá los datos e intentá nuevamente."
  );
  assert.equal(
    adminPrepareErrorMessage(new Error("MODEL_NOT_AVAILABLE")),
    "Modelo no disponible."
  );
});
