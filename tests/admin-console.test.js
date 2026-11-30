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
    payload,
    actionHash: createHash("sha256").update(canonical).digest("hex"),
    ...overrides
  };
}

test("admin challenge accepts only the matching administrator and confirmation phrase", () => {
  const challenge = makeChallenge();
  assert.equal(validateAdminChallenge(challenge, "1001", "CONFIRMAR", new Date("2026-11-30T20:00:00.000Z")), null);
});

test("admin challenge rejects use by a different administrator", () => {
  assert.equal(
    validateAdminChallenge(makeChallenge(), "2002", "CONFIRMAR", new Date("2026-11-30T20:00:00.000Z")),
    "CONFIRMATION_INVALID"
  );
});

test("admin challenge rejects expired and already consumed confirmations", () => {
  const now = new Date("2026-11-30T20:06:00.000Z");
  assert.equal(validateAdminChallenge(makeChallenge(), "1001", "CONFIRMAR", now), "CONFIRMATION_INVALID");
  assert.equal(
    validateAdminChallenge(makeChallenge({ usedAt: new Date("2026-11-30T20:01:00.000Z") }), "1001", "CONFIRMAR", now),
    "CONFIRMATION_INVALID"
  );
});

test("admin challenge rejects tampered payloads and incorrect confirmation phrases", () => {
  const tampered = makeChallenge({ payload: { operation: "delete", model: "Planet", recordId: "planet-test" } });
  assert.equal(
    validateAdminChallenge(tampered, "1001", "ELIMINAR", new Date("2026-11-30T20:00:00.000Z")),
    "CONFIRMATION_INVALID"
  );
  assert.equal(
    validateAdminChallenge(makeChallenge(), "1001", "ELIMINAR", new Date("2026-11-30T20:00:00.000Z")),
    "CONFIRMATION_PHRASE"
  );
});

test("admin delete challenge requires the explicit ELIMINAR phrase", () => {
  const payload = { operation: "delete", model: "Planet", recordId: "planet-test", data: null, reason: "Prueba aislada de borrado" };
  const challenge = makeChallenge({
    payload,
    actionHash: createHash("sha256").update(canonicalJson(payload)).digest("hex")
  });
  assert.equal(validateAdminChallenge(challenge, "1001", "CONFIRMAR", new Date("2026-11-30T20:00:00.000Z")), "CONFIRMATION_PHRASE");
  assert.equal(validateAdminChallenge(challenge, "1001", "ELIMINAR", new Date("2026-11-30T20:00:00.000Z")), null);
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
    credentials: {},
    nested: [{ visible: "ok" }]
  });
});
