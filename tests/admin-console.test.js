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
