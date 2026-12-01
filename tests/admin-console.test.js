import test from "node:test";
import assert from "node:assert/strict";
import { adminModel, adminWritableModel, adminStageOneOperationAllowed, adminSafe, adminDeleteProtectionReason, adminAuditRecordBelongsToPlayer, adminAuditPlanetIdsForPlayer, buildAdminAuditCandidatesWhere, buildAdminAuditKeysetWhere, adminAuditCursorFromEntry, buildAdminAuditAffectedPlayers, buildAdminAuditAffectedPlayerResults, adminAuditAmbiguousOwnershipEntries, buildAdminAuthorizationMessage, canonicalJson, parseAdminData, parseAdminPagination, parseArgentinaAdminDay, buildAdminAuditDateWhere, paginateAdminActivityEvents, validateAdminOwnershipConsistency, validateAdminJobConsistency, validateAdminDomainValues, parseAdminResourceAdjustment, parseAdminShipAdjustment } from "../dist/admin-console.js";


test("admin resource adjustments accept only whitelisted integer deltas", () => {
  assert.deepEqual(parseAdminResourceAdjustment({ resource: "iron", delta: "250" }), {
    resource: "iron", delta: 250n
  });
  assert.deepEqual(parseAdminResourceAdjustment({ resource: "credits", delta: "-75" }), {
    resource: "credits", delta: -75n
  });
  for (const invalid of [
    { resource: "population", delta: "1" },
    { resource: "iron", delta: "0" },
    { resource: "iron", delta: "-0" },
    { resource: "iron", delta: "1.5" },
    { resource: "iron", delta: "1e3" },
    { resource: "iron", delta: 10 },
    { resource: "iron", delta: "9223372036854775808" }
  ]) {
    assert.throws(() => parseAdminResourceAdjustment(invalid));
  }
});


test("admin ship records accept only ship types present in the imperial catalog", () => {
  assert.doesNotThrow(() => validateAdminDomainValues("Ship", { playerId: "player-1", planetId: "planet-1", shipType: "scout", quantity: 1 }));
  for (const shipType of ["", "unknown", "SCOUT", "__proto__"]) {
    assert.throws(() => validateAdminDomainValues("Ship", { playerId: "player-1", planetId: "planet-1", shipType, quantity: 1 }));
  }
});


test("admin ship adjustments accept signed integer quantities within database bounds", () => {
  assert.deepEqual(parseAdminShipAdjustment({ delta: "12" }), { delta: 12 });
  assert.deepEqual(parseAdminShipAdjustment({ delta: "-7" }), { delta: -7 });
  for (const invalid of [
    { delta: "0" }, { delta: "-0" }, { delta: "1.5" },
    { delta: "1e2" }, { delta: 4 }, { delta: "2147483648" },
    { delta: "-2147483648" }, null, []
  ]) {
    assert.throws(() => parseAdminShipAdjustment(invalid));
  }
});


test("exploration collections use independent bounded pagination offsets", () => {
  const missions = parseAdminPagination("40", "80", 40, 100);
  const systems = parseAdminPagination("40", "0", 40, 100);
  const planets = parseAdminPagination("40", "120", 40, 100);
  assert.deepEqual([missions.limit, missions.offset], [40, 80]);
  assert.deepEqual([systems.limit, systems.offset], [40, 0]);
  assert.deepEqual([planets.limit, planets.offset], [40, 120]);
  assert.equal(parseAdminPagination("40", "-1", 40, 100).offset, 0);
});

test("admin audit keyset cursor advances by timestamp and unique id without skipping ties", () => {
  const first = buildAdminAuditKeysetWhere();
  assert.deepEqual(first, {});
  const cursor = { createdAt: new Date("2026-11-30T14:00:00.000Z"), id: "audit-2" };
  assert.deepEqual(buildAdminAuditKeysetWhere(cursor), {
    OR: [
      { createdAt: { gt: cursor.createdAt } },
      { createdAt: cursor.createdAt, id: { gt: "audit-2" } }
    ]
  });
  assert.deepEqual(adminAuditCursorFromEntry({ createdAt: cursor.createdAt, id: "audit-9" }), {
    createdAt: cursor.createdAt, id: "audit-9"
  });
  assert.equal(adminAuditCursorFromEntry(null), null);
  assert.throws(() => buildAdminAuditKeysetWhere({ createdAt: new Date("invalid"), id: "x" }), /INVALID_ADMIN_AUDIT_CURSOR/);
  assert.throws(() => buildAdminAuditKeysetWhere({ createdAt: cursor.createdAt, id: " " }), /INVALID_ADMIN_AUDIT_CURSOR/);
  assert.throws(() => adminAuditCursorFromEntry({ createdAt: cursor.createdAt, id: "" }), /INVALID_ADMIN_AUDIT_CURSOR/);
});

test("activity day boundaries use Argentina local midnight and reject invalid dates", () => {
  const range = parseArgentinaAdminDay("2026-11-30");
  assert.equal(range.start.toISOString(), "2026-11-30T03:00:00.000Z");
  assert.equal(range.end.toISOString(), "2026-12-01T03:00:00.000Z");
  assert.throws(() => parseArgentinaAdminDay("2026-02-30"), /INVALID_ACTIVITY_DATE/);
  assert.throws(() => parseArgentinaAdminDay("30-11-2026"), /INVALID_ACTIVITY_DATE/);
  assert.throws(() => parseArgentinaAdminDay(undefined), /INVALID_ACTIVITY_DATE/);
});

test("historical audit backfill attributes planet activity across ownership changes", () => {
  const at = (minute) => new Date(Date.UTC(2026, 10, 30, 12, minute));
  // Deliberately shuffled: reconstruction must not depend on database input order.
  const assignments = buildAdminAuditAffectedPlayers([
    { id: "build-new-owner", modelName: "ConstructionJob", recordId: "job-2", beforeData: null, afterData: { planetId: "planet-1" }, createdAt: at(4) },
    { id: "planet-delete", modelName: "Planet", recordId: "planet-1", beforeData: { id: "planet-1", ownerId: "player-2", mainOwnerId: null }, afterData: null, createdAt: at(5) },
    { id: "planet-transfer", modelName: "Planet", recordId: "planet-1", beforeData: { id: "planet-1", ownerId: "player-1", mainOwnerId: null }, afterData: { id: "planet-1", ownerId: "player-2", mainOwnerId: null }, createdAt: at(3) },
    { id: "build-old-owner", modelName: "ConstructionJob", recordId: "job-1", beforeData: { planetId: "planet-1" }, afterData: null, createdAt: at(2) },
    { id: "planet-create", modelName: "Planet", recordId: "planet-1", beforeData: null, afterData: { id: "planet-1", ownerId: "player-1", mainOwnerId: null }, createdAt: at(1) }
  ]);
  assert.deepEqual(assignments.get("planet-create"), ["player-1"]);
  assert.deepEqual(assignments.get("build-old-owner"), ["player-1"]);
  assert.deepEqual(assignments.get("planet-transfer"), ["player-1", "player-2"]);
  assert.deepEqual(assignments.get("build-new-owner"), ["player-2"]);
  assert.deepEqual(assignments.get("planet-delete"), ["player-2"]);
});

test("historical audit backfill handles main ownership, unowned planets, and deletion", () => {
  const at = (minute) => new Date(Date.UTC(2026, 10, 30, 13, minute));
  const assignments = buildAdminAuditAffectedPlayers([
    { id: "main-owner", modelName: "Planet", recordId: "planet-main", beforeData: null, afterData: { id: "planet-main", ownerId: null, mainOwnerId: "player-main" }, createdAt: at(1) },
    { id: "main-owner-job", modelName: "ConstructionJob", recordId: "job-main", beforeData: null, afterData: { planetId: "planet-main" }, createdAt: at(2) },
    { id: "unowned", modelName: "Planet", recordId: "planet-free", beforeData: null, afterData: { id: "planet-free", ownerId: null, mainOwnerId: null }, createdAt: at(3) },
    { id: "free-planet-job", modelName: "ConstructionJob", recordId: "job-free", beforeData: null, afterData: { planetId: "planet-free" }, createdAt: at(4) },
    { id: "main-owner-delete", modelName: "Planet", recordId: "planet-main", beforeData: { id: "planet-main", ownerId: null, mainOwnerId: "player-main" }, afterData: null, createdAt: at(5) },
    { id: "after-delete-job", modelName: "ConstructionJob", recordId: "job-after", beforeData: null, afterData: { planetId: "planet-main" }, createdAt: at(6) }
  ]);
  assert.deepEqual(assignments.get("main-owner-job"), ["player-main"]);
  assert.deepEqual(assignments.get("free-planet-job"), []);
  assert.deepEqual(assignments.get("main-owner-delete"), ["player-main"]);
  assert.deepEqual(assignments.get("after-delete-job"), []);
});

test("historical audit reconstruction does not infer ownership across same-time transfer ambiguity", () => {
  const at = new Date("2026-11-30T14:00:00.000Z");
  const assignments = buildAdminAuditAffectedPlayers([
    { id: "planet-initial", modelName: "Planet", recordId: "planet-a", beforeData: null, afterData: { id: "planet-a", ownerId: "player-1", mainOwnerId: null }, createdAt: new Date(at.getTime() - 1000) },
    { id: "same-time-build", modelName: "ConstructionJob", recordId: "job-1", beforeData: null, afterData: { planetId: "planet-a" }, createdAt: at },
    { id: "transfer-one", modelName: "Planet", recordId: "planet-a", beforeData: { id: "planet-a", ownerId: "player-1", mainOwnerId: null }, afterData: { id: "planet-a", ownerId: "player-2", mainOwnerId: null }, createdAt: at },
    { id: "transfer-two", modelName: "Planet", recordId: "planet-a", beforeData: { id: "planet-a", ownerId: "player-2", mainOwnerId: null }, afterData: { id: "planet-a", ownerId: "player-3", mainOwnerId: null }, createdAt: at },
    { id: "later-build", modelName: "ConstructionJob", recordId: "job-2", beforeData: null, afterData: { planetId: "planet-a" }, createdAt: new Date(at.getTime() + 1000) }
  ]);
  assert.deepEqual(assignments.get("same-time-build"), []);
  assert.deepEqual(assignments.get("transfer-one"), ["player-1", "player-2"]);
  assert.deepEqual(assignments.get("transfer-two"), ["player-2", "player-3"]);
  assert.deepEqual(assignments.get("later-build"), []);
});

test("historical audit reconstruction exposes ambiguity separately from an unowned planet", () => {
  const at = new Date("2026-11-30T14:00:00.000Z");
  const results = buildAdminAuditAffectedPlayerResults([
    { id: "free-planet-job", modelName: "ConstructionJob", recordId: "job-free", beforeData: null, afterData: { planetId: "planet-free" }, createdAt: new Date(at.getTime() - 1000) },
    { id: "transfer-a", modelName: "Planet", recordId: "planet-a", beforeData: { id: "planet-a", ownerId: "player-1" }, afterData: { id: "planet-a", ownerId: "player-2" }, createdAt: at },
    { id: "transfer-b", modelName: "Planet", recordId: "planet-a", beforeData: { id: "planet-a", ownerId: "player-2" }, afterData: { id: "planet-a", ownerId: "player-3" }, createdAt: at },
    { id: "same-time-build", modelName: "ConstructionJob", recordId: "job-same", beforeData: null, afterData: { planetId: "planet-a" }, createdAt: at }
  ]);
  assert.deepEqual(results.get("free-planet-job"), { playerIds: [], ambiguous: false, planetIds: ["planet-free"] });
  assert.deepEqual(results.get("same-time-build"), { playerIds: [], ambiguous: true, planetIds: ["planet-a"] });
  assert.deepEqual(results.get("transfer-a"), { playerIds: ["player-1", "player-2"], ambiguous: true, planetIds: ["planet-a"] });
});
test("historical audit backfill flags same-timestamp ownership changes as ambiguous", () => {
  const at = new Date("2026-11-30T14:00:00.000Z");
  const entries = [
    { id: "planet-a-transfer-1", modelName: "Planet", recordId: "planet-a", beforeData: { id: "planet-a", ownerId: "player-1" }, afterData: { id: "planet-a", ownerId: "player-2" }, createdAt: at },
    { id: "planet-a-transfer-2", modelName: "Planet", recordId: "planet-a", beforeData: { id: "planet-a", ownerId: "player-2" }, afterData: { id: "planet-a", ownerId: "player-3" }, createdAt: at },
    { id: "planet-a-resource-edit", modelName: "Planet", recordId: "planet-a", beforeData: { id: "planet-a", ownerId: "player-3", iron: 10 }, afterData: { id: "planet-a", ownerId: "player-3", iron: 20 }, createdAt: at },
    { id: "planet-b-transfer", modelName: "Planet", recordId: "planet-b", beforeData: { id: "planet-b", ownerId: "player-4" }, afterData: { id: "planet-b", ownerId: "player-5" }, createdAt: at },
    { id: "planet-a-later", modelName: "Planet", recordId: "planet-a", beforeData: { id: "planet-a", ownerId: "player-3" }, afterData: { id: "planet-a", ownerId: "player-4" }, createdAt: new Date(at.getTime() + 1) }
  ];
  entries.push({ id: "planet-a-same-time-job", modelName: "ConstructionJob", recordId: "job-same-time", beforeData: null, afterData: { planetId: "planet-a" }, createdAt: at });
  assert.deepEqual([...adminAuditAmbiguousOwnershipEntries(entries)].sort(), [
    "planet-a-same-time-job", "planet-a-transfer-1", "planet-a-transfer-2"
  ]);
});

test("same-time non-ownership planet edits cannot restore a conflicted owner timeline", () => {
  const at = new Date("2026-11-30T14:00:00.000Z");
  const assignments = buildAdminAuditAffectedPlayers([
    { id: "z-resource-edit", modelName: "Planet", recordId: "planet-a", beforeData: { id: "planet-a", ownerId: "player-3", mainOwnerId: null, iron: 10 }, afterData: { id: "planet-a", ownerId: "player-3", mainOwnerId: null, iron: 20 }, createdAt: at },
    { id: "later-build", modelName: "ConstructionJob", recordId: "job-later", beforeData: null, afterData: { planetId: "planet-a" }, createdAt: new Date(at.getTime() + 1) },
    { id: "transfer-b", modelName: "Planet", recordId: "planet-a", beforeData: { id: "planet-a", ownerId: "player-2", mainOwnerId: null }, afterData: { id: "planet-a", ownerId: "player-3", mainOwnerId: null }, createdAt: at },
    { id: "initial-owner", modelName: "Planet", recordId: "planet-a", beforeData: null, afterData: { id: "planet-a", ownerId: "player-1", mainOwnerId: null }, createdAt: new Date(at.getTime() - 1000) },
    { id: "transfer-a", modelName: "Planet", recordId: "planet-a", beforeData: { id: "planet-a", ownerId: "player-1", mainOwnerId: null }, afterData: { id: "planet-a", ownerId: "player-2", mainOwnerId: null }, createdAt: at }
  ]);
  assert.deepEqual(assignments.get("z-resource-edit"), ["player-3"]);
  assert.deepEqual(assignments.get("later-build"), []);
});

test("ambiguous audit classification flags same-time planet events without id-collision false positives", () => {
  const at = new Date("2026-11-30T14:00:00.000Z");
  const rows = [
    { id: "transfer-1", modelName: "Planet", recordId: "planet-a", beforeData: { id: "planet-a", ownerId: "player-1", mainOwnerId: null }, afterData: { id: "planet-a", ownerId: "player-2", mainOwnerId: null }, createdAt: at },
    { id: "transfer-2", modelName: "Planet", recordId: "planet-a", beforeData: { id: "planet-a", ownerId: "player-2", mainOwnerId: null }, afterData: { id: "planet-a", ownerId: "player-3", mainOwnerId: null }, createdAt: at },
    { id: "job-on-planet", modelName: "ConstructionJob", recordId: "job-a", beforeData: null, afterData: { planetId: "planet-a" }, createdAt: at },
    { id: "unrelated-id-collision", modelName: "Ship", recordId: "planet-a", beforeData: { playerId: "player-9" }, afterData: null, createdAt: at },
    { id: "later-job", modelName: "ConstructionJob", recordId: "job-b", beforeData: null, afterData: { planetId: "planet-a" }, createdAt: new Date(at.getTime() + 1) }
  ];
  const ambiguous = adminAuditAmbiguousOwnershipEntries(rows);
  assert.equal(ambiguous.has("transfer-1"), true);
  assert.equal(ambiguous.has("transfer-2"), true);
  assert.equal(ambiguous.has("job-on-planet"), true);
  assert.equal(ambiguous.has("unrelated-id-collision"), false);
  assert.equal(ambiguous.has("later-job"), false);
});

test("daily admin audit database predicate covers direct, snapshot, and historical planet references", () => {
  const day = { createdAt: { gte: new Date("2026-11-30T03:00:00.000Z"), lt: new Date("2026-12-01T03:00:00.000Z") } };
  const where = buildAdminAuditCandidatesWhere("player-1", new Set(["planet-old", "planet-current"]), day);
  assert.deepEqual(where.createdAt, day.createdAt);
  assert.deepEqual(where.OR[0], { recordId: "player-1" });
  assert.deepEqual(where.OR[1], { recordId: { in: ["planet-old", "planet-current"] } });
  for (const field of ["playerId", "attackerPlayerId", "defenderPlayerId", "ownerId", "mainOwnerId"]) {
    assert.ok(where.OR.some(clause => clause.beforeData?.path?.[0] === field && clause.beforeData.equals === "player-1"));
    assert.ok(where.OR.some(clause => clause.afterData?.path?.[0] === field && clause.afterData.equals === "player-1"));
  }
  for (const planetId of ["planet-old", "planet-current"]) {
    assert.ok(where.OR.some(clause => clause.beforeData?.path?.[0] === "planetId" && clause.beforeData.equals === planetId));
    assert.ok(where.OR.some(clause => clause.afterData?.path?.[0] === "planetId" && clause.afterData.equals === planetId));
  }
  assert.equal(where.OR.length, 16);
});

test("daily admin audit filtering retains planets lost or deleted from current ownership", () => {
  const historical = adminAuditPlanetIdsForPlayer([
    { modelName: "Planet", beforeData: { id: "planet-former", ownerId: "player-1" }, afterData: { id: "planet-former", ownerId: "player-2" } },
    { modelName: "Planet", beforeData: { id: "planet-deleted", mainOwnerId: "player-1" }, afterData: null },
    { modelName: "Ship", beforeData: { id: "ship-1", playerId: "player-1" }, afterData: null },
    { modelName: "Planet", beforeData: { id: "planet-other", ownerId: "player-2" }, afterData: null }
  ], "player-1", new Set(["planet-current"]));
  assert.deepEqual([...historical].sort(), ["planet-current", "planet-deleted", "planet-former"]);
  assert.equal(adminAuditRecordBelongsToPlayer({ recordId: "construction-old", beforeData: { planetId: "planet-deleted" }, afterData: null }, "player-1", historical), true);
  assert.equal(adminAuditRecordBelongsToPlayer({ recordId: "ship-old", beforeData: { planetId: "planet-former" }, afterData: null }, "player-1", historical), true);
});

test("daily admin audit filtering includes related records and deleted records via before snapshots", () => {
  const owned = new Set(["planet-owned"]);
  assert.equal(adminAuditRecordBelongsToPlayer({ recordId: "player-1", beforeData: null, afterData: null }, "player-1", owned), true);
  assert.equal(adminAuditRecordBelongsToPlayer({ recordId: "planet-owned", beforeData: null, afterData: null }, "player-1", owned), true);
  assert.equal(adminAuditRecordBelongsToPlayer({ recordId: "ship-1", beforeData: { playerId: "player-1" }, afterData: null }, "player-1", owned), true);
  assert.equal(adminAuditRecordBelongsToPlayer({ recordId: "building-1", beforeData: { planetId: "planet-owned" }, afterData: null }, "player-1", owned), true);
  assert.equal(adminAuditRecordBelongsToPlayer({ recordId: "planet-deleted", beforeData: { ownerId: "player-1" }, afterData: null }, "player-1", owned), true);
  assert.equal(adminAuditRecordBelongsToPlayer({ recordId: "battle-1", beforeData: { defenderPlayerId: "player-1" }, afterData: null }, "player-1", owned), true);
  assert.equal(adminAuditRecordBelongsToPlayer({ recordId: "other-ship", beforeData: { playerId: "player-2" }, afterData: null }, "player-1", owned), false);
  assert.equal(adminAuditRecordBelongsToPlayer({ recordId: "other-record", beforeData: { planetId: "planet-other" }, afterData: null }, "player-1", owned), false);
});

test("admin pagination clamps limits and offsets and rejects malformed query values", () => {
  assert.deepEqual(parseAdminPagination("25", "50"), { limit: 25, offset: 50 });
  assert.deepEqual(parseAdminPagination("1000", "-1"), { limit: 100, offset: 0 });
  assert.deepEqual(parseAdminPagination("0", "999999999999999999999"), { limit: 1, offset: 0 });
  assert.deepEqual(parseAdminPagination("abc", "1.5"), { limit: 25, offset: 0 });
  assert.deepEqual(parseAdminPagination(undefined, undefined), { limit: 25, offset: 0 });
});

test("Telegram admin authorization sends only the copyable security code", () => {
  const message = buildAdminAuthorizationMessage("delete", "Planet", "planet-123", "Retirar planeta duplicado", "a1b2c3d4e5f6");
  assert.equal(message, "a1b2c3d4e5f6");
  assert.doesNotMatch(message, /Eliminar|Registro|Motivo|iron|privateKey|token/i);
});

test("Telegram admin authorization sends only the code for new records too", () => {
  const message = buildAdminAuthorizationMessage("create", "Planet", null, "Crear\nplaneta\u0000 inicial", "abcdef123456");
  assert.equal(message, "abcdef123456");
  assert.equal(message.trim(), message);
});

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

test("admin console keeps exploration intelligence, season lifecycle, fleet lifecycle, construction and research jobs, battle history and competitive rankings read-only", () => {
  for (const model of ["SystemDiscovery", "PlanetDiscovery", "HyperlaneRoute", "Season", "SeasonStanding", "TestGrant", "FleetMission", "FleetMovement", "BattleReport", "ConstructionJob", "ResearchJob"]) {
    assert.doesNotThrow(() => adminModel(model), model + " remains inspectable");
    assert.throws(() => adminWritableModel(model), /MODEL_READ_ONLY/);
  }
  for (const model of ["Planet", "Ship"]) {
    assert.doesNotThrow(() => adminWritableModel(model), model + " remains administrable in stage one");
  }
  for (const model of ["Building", "ResearchProgress", "GalacticEvent", "Player", "Season"]) {
    assert.throws(() => adminWritableModel(model), /MODEL_READ_ONLY/);
  }
});

test("first-stage admin writes are restricted to resource balances and ship inventory", () => {
  const planet = adminModel("Planet");
  for (const field of ["iron", "titanium", "uranium", "crystal", "fuel", "food", "credits", "energy"]) assert.doesNotThrow(() => parseAdminData(planet, { [field]: "10" }, "update"));
  for (const field of ["name", "population", "workers", "lastEconomyUpdateAt", "isMainPlanet", "ownerId", "systemId"]) assert.throws(() => parseAdminData(planet, { [field]: "10" }, "update"), /no existe o no es un campo simple/);
  const ship = adminModel("Ship");
  assert.deepEqual(parseAdminData(ship, { quantity: 7 }, "update"), { quantity: 7 });
  assert.deepEqual(parseAdminData(ship, { playerId: "p1", planetId: "pl1", shipType: "scout", quantity: 7 }, "create"), { playerId: "p1", planetId: "pl1", shipType: "scout", quantity: 7 });
  for (const field of ["playerId", "planetId", "shipType"]) assert.throws(() => parseAdminData(ship, { [field]: "replacement" }, "update"), /no existe o no es un campo simple/);
});

test("admin editor protects season-owned event identity, lifecycle and dates", () => {
  const event = adminModel("GalacticEvent");
  for (const field of ["code", "status", "createdAt", "seasonId"]) {
    assert.throws(
      () => parseAdminData(event, { [field]: field === "createdAt" ? null : "replacement" }, "update"),
      /no existe o no es un campo simple/,
      "GalacticEvent." + field + " is managed by the season engine"
    );
  }
  assert.throws(
    () => validateAdminDomainValues("GalacticEvent", {
      startsAt: new Date("2026-12-02T00:00:00Z"),
      endsAt: new Date("2026-12-01T00:00:00Z")
    }),
    /posterior a su inicio/
  );
  assert.doesNotThrow(() => validateAdminDomainValues("GalacticEvent", {
    startsAt: new Date("2026-12-01T00:00:00Z"),
    endsAt: new Date("2026-12-02T00:00:00Z")
  }));
});

test("admin editor protects Telegram account identity and claim expiry fields", () => {
  const player = adminModel("Player");
  for (const field of ["telegramId", "legacyClaimExpiresAt", "createdAt"]) {
    assert.throws(() => parseAdminData(player, { [field]: null }, "update"), /no existe o no es un campo simple/);
    assert.throws(() => parseAdminData(player, { [field]: null }, "create"), /no existe o no es un campo simple/);
  }
});

test("admin editor protects planet ownership and galactic topology fields", () => {
  const planet = adminModel("Planet");
  for (const field of ["ownerId", "mainOwnerId", "isMainPlanet", "systemId"]) {
    assert.throws(() => parseAdminData(planet, { [field]: null }, "update"), /no existe o no es un campo simple/);
    assert.throws(() => parseAdminData(planet, { [field]: null }, "create"), /no existe o no es un campo simple/);
  }
  const system = adminModel("StarSystem");
  assert.throws(() => parseAdminData(system, { sectorId: "sector-other" }, "update"), /no existe o no es un campo simple/);
  assert.throws(() => parseAdminData(system, { sectorId: "sector-other" }, "create"), /no existe o no es un campo simple/);
});

test("admin editor prevents reassignment of existing game records", () => {
  const cases = [
    ["Ship", "playerId"],
    ["Ship", "planetId"],
    ["FleetMission", "playerId"],
    ["FleetMission", "originPlanetId"],
    ["FleetMovement", "playerId"],
    ["FleetMovement", "originPlanetId"],
    ["FleetMovement", "targetPlanetId"],
    ["ResearchJob", "playerId"],
    ["ResearchJob", "planetId"],
    ["ResearchProgress", "playerId"],
    ["Building", "planetId"],
    ["ConstructionJob", "planetId"]
  ];
  for (const [modelName, field] of cases) {
    const model = adminModel(modelName);
    assert.throws(
      () => parseAdminData(model, { [field]: "replacement-reference" }, "update"),
      /no existe o no es un campo simple/,
      modelName + "." + field + " must not be reassigned"
    );
    assert.doesNotThrow(
      () => parseAdminData(model, { [field]: "replacement-reference" }, "create"),
      modelName + "." + field + " remains available when creating a controlled record"
    );
  }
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

test("admin editor rejects ships, missions, movements and research assigned to another player's planet", async () => {
  const client = {
    player: { findUnique: async () => ({ commanderName: "Aetheriusar" }) },
    planet: { findUnique: async ({ where }) => ({ ownerId: where.id === "owned-planet" ? "player-a" : null }) }
  };
  for (const [model, data] of [
    ["Ship", { playerId: "player-b", planetId: "owned-planet" }],
    ["FleetMission", { playerId: "player-b", originPlanetId: "owned-planet" }],
    ["FleetMovement", { playerId: "player-b", originPlanetId: "owned-planet" }],
    ["ResearchJob", { playerId: "player-b", planetId: "owned-planet" }]
  ]) {
    await assert.rejects(validateAdminOwnershipConsistency(client, model, data), /debe ser el propietario/);
  }
});

test("admin editor validates merged ownership when only one side of a relation changes", async () => {
  const client = {
    player: { findUnique: async () => ({ commanderName: "Aetheriusar" }) },
    planet: { findUnique: async () => ({ ownerId: "player-a" }) }
  };
  await assert.rejects(
    validateAdminOwnershipConsistency(client, "Ship", { playerId: "player-b" }, { playerId: "player-a", planetId: "owned-planet" }),
    /debe ser el propietario/
  );
  await validateAdminOwnershipConsistency(client, "Ship", { playerId: "player-a" }, { playerId: "player-a", planetId: "owned-planet" });
});

test("admin editor rejects ownership records pointing to missing planets", async () => {
  const client = { planet: { findUnique: async () => null } };
  await assert.rejects(
    validateAdminOwnershipConsistency(client, "FleetMovement", { playerId: "player-a", originPlanetId: "missing" }),
    /no existe/
  );
});


test("admin editor accepts a capital owned through mainOwnerId for ships, missions, movements and research", async () => {
  const client = {
    player: { findUnique: async () => ({ commanderName: "Aetheriusar" }) },
    planet: {
      findUnique: async () => ({ ownerId: null, mainOwnerId: "player-capital" })
    }
  };
  for (const [model, data] of [
    ["Ship", { playerId: "player-capital", planetId: "capital" }],
    ["FleetMission", { playerId: "player-capital", originPlanetId: "capital" }],
    ["FleetMovement", { playerId: "player-capital", originPlanetId: "capital" }],
    ["ResearchJob", { playerId: "player-capital", planetId: "capital" }]
  ]) {
    await validateAdminOwnershipConsistency(client, model, data);
  }
});

test("admin editor rejects a planet owned by neither ownerId nor mainOwnerId", async () => {
  const client = {
    player: { findUnique: async () => ({ commanderName: "Aetheriusar" }) },
    planet: {
      findUnique: async () => ({ ownerId: "player-a", mainOwnerId: null })
    }
  };
  await assert.rejects(
    validateAdminOwnershipConsistency(client, "Ship", { playerId: "player-b", planetId: "colony" }),
    /debe ser el propietario/
  );
});


test("admin editor prevents a planet from having colony and capital owners simultaneously", async () => {
  await assert.rejects(
    validateAdminOwnershipConsistency({}, "Planet", { ownerId: "player-a", mainOwnerId: "player-b" }),
    /simultáneamente/
  );
  await validateAdminOwnershipConsistency({}, "Planet", { isMainPlanet: false, ownerId: "player-a", mainOwnerId: null });
  await validateAdminOwnershipConsistency({}, "Planet", { isMainPlanet: true, ownerId: null, mainOwnerId: "player-a" });
});

test("admin editor keeps the main-planet flag consistent with capital ownership", async () => {
  // A former capital may be unowned after its player is deleted (the
  // optional Player relation is cleared by the database).
  await validateAdminOwnershipConsistency({}, "Planet", { isMainPlanet: true, ownerId: null, mainOwnerId: null });
  await assert.rejects(
    validateAdminOwnershipConsistency({}, "Planet", { isMainPlanet: false, ownerId: null, mainOwnerId: "player-a" }),
    /marcado como capital/
  );
  await assert.rejects(
    validateAdminOwnershipConsistency({}, "Planet", { isMainPlanet: true, ownerId: "player-a", mainOwnerId: "player-a" }),
    /simultáneamente/
  );
  await assert.rejects(
    validateAdminOwnershipConsistency({}, "Planet", { isMainPlanet: true, ownerId: "player-a", mainOwnerId: null }),
    /no puede tener ownerId/
  );
  // Updating a former neutral/capital world to a consistent capital
  // is valid because the merged record has isMainPlanet=true.
  await validateAdminOwnershipConsistency(
    {},
    "Planet",
    { isMainPlanet: true, ownerId: null, mainOwnerId: "player-a" },
    { isMainPlanet: false }
  );
});

test("admin editor ensures an expedition target planet belongs to its selected target system", async () => {
  const client = {
    planet: {
      findUnique: async ({ where }) => {
        if (where.id === "origin") return { ownerId: "player-a", mainOwnerId: null };
        if (where.id === "target") return { systemId: "system-b" };
        return null;
      }
    }
  };
  await assert.rejects(
    validateAdminOwnershipConsistency(client, "FleetMission", {
      playerId: "player-a", originPlanetId: "origin",
      targetSystemId: "system-a", targetPlanetId: "target"
    }),
    /pertenecer al sistema seleccionado/
  );
  await validateAdminOwnershipConsistency(client, "FleetMission", {
    playerId: "player-a", originPlanetId: "origin",
    targetSystemId: "system-b", targetPlanetId: "target"
  });
});


test("admin editor validates interception target ownership, destination and arrival window", async () => {
  const defender = {
    id: "enemy-convoy",
    playerId: "player-b",
    targetPlanetId: "shared-destination",
    status: "outbound",
    arrivesAt: new Date("2026-12-02T12:00:00Z")
  };
  const client = {
    planet: {
      findUnique: async () => ({ ownerId: "player-a", mainOwnerId: null })
    },
    fleetMovement: {
      findFirst: async ({ where }) => where.id === defender.id &&
        where.missionType.in.includes("colonize") && where.status === defender.status ? defender : null
    }
  };
  const valid = {
    playerId: "player-a",
    originPlanetId: "owned-origin",
    targetPlanetId: "shared-destination",
    missionType: "intercept",
    arrivesAt: new Date("2026-12-02T11:00:00Z"),
    fleet: { fighter: 2, _targetMovementId: "enemy-convoy" }
  };
  await validateAdminOwnershipConsistency(client, "FleetMovement", valid);

  await assert.rejects(
    validateAdminOwnershipConsistency(client, "FleetMovement", {
      ...valid, fleet: { ...valid.fleet, _targetMovementId: "missing-convoy" }
    }),
    /no existe o ya no está disponible/
  );
  defender.playerId = "player-a";
  await assert.rejects(validateAdminOwnershipConsistency(client, "FleetMovement", valid), /mismo jugador/);
  defender.playerId = "player-b";
  defender.targetPlanetId = "other-destination";
  await assert.rejects(validateAdminOwnershipConsistency(client, "FleetMovement", valid), /mismo planeta/);
  defender.targetPlanetId = "shared-destination";
  defender.arrivesAt = new Date("2026-12-02T10:30:00Z");
  await assert.rejects(validateAdminOwnershipConsistency(client, "FleetMovement", valid), /llegará antes que la intercepción/);
});

test("admin editor accepts return movements that depart from a planet no longer owned by the fleet player", async () => {
  const client = {
    planet: {
      findUnique: async ({ where }) => {
        if (where.id === "former-enemy-origin") return { id: "former-enemy-origin" };
        if (where.id === "owned-capital") return { ownerId: null, mainOwnerId: "player-a" };
        return null;
      }
    }
  };
  await validateAdminOwnershipConsistency(client, "FleetMovement", {
    playerId: "player-a",
    originPlanetId: "former-enemy-origin",
    targetPlanetId: "owned-capital",
    missionType: "return"
  });
});

test("admin editor permits pirate returns only for the Corsarios del Vacío NPC", async () => {
  const client = {
    player: { findUnique: async () => ({ commanderName: "Corsarios del Vacío" }) },
    planet: { findUnique: async ({ where }) => ({ id: where.id }) }
  };
  await validateAdminOwnershipConsistency(client, "FleetMovement", {
    playerId: "pirate-npc",
    originPlanetId: "neutral-origin",
    targetPlanetId: "neutral-destination",
    missionType: "pirate_return"
  });
});

test("admin editor rejects forged pirate returns from ordinary players", async () => {
  const client = {
    player: { findUnique: async () => ({ commanderName: "Aetheriusar" }) },
    planet: { findUnique: async ({ where }) => ({ id: where.id }) }
  };
  await assert.rejects(
    validateAdminOwnershipConsistency(client, "FleetMovement", {
      playerId: "player-a",
      originPlanetId: "origin",
      targetPlanetId: "destination",
      missionType: "pirate_return"
    }),
    /solo puede pertenecer a Corsarios del Vacío/
  );
});

test("admin editor rejects return movements whose safe destination belongs to another player", async () => {
  const client = {
    planet: {
      findUnique: async ({ where }) => {
        if (where.id === "former-enemy-origin") return { id: "former-enemy-origin" };
        if (where.id === "enemy-destination") return { ownerId: "player-b", mainOwnerId: null };
        return null;
      }
    }
  };
  await assert.rejects(
    validateAdminOwnershipConsistency(client, "FleetMovement", {
      playerId: "player-a",
      originPlanetId: "former-enemy-origin",
      targetPlanetId: "enemy-destination",
      missionType: "return"
    }),
    /destino del regreso debe pertenecer/
  );
});


test("admin editor reserves the pirate NPC identity", () => {
  assert.throws(
    () => validateAdminDomainValues("Player", { commanderName: "Corsarios del Vacío" }, { commanderName: "Aetheriusar" }),
    /reservado para la flota NPC/
  );
  assert.throws(
    () => validateAdminDomainValues("Player", { commanderName: "Corsarios Renombrados" }, { commanderName: "Corsarios del Vacío" }),
    /identidad del NPC pirata/
  );
  assert.doesNotThrow(
    () => validateAdminDomainValues("Player", { commanderName: "Corsarios del Vacío" }, { commanderName: "Corsarios del Vacío" })
  );
});

test("admin editor rejects negative economic balances and invalid ship quantities", () => {
  assert.throws(() => validateAdminDomainValues("Planet", { iron: -1n }), /no puede ser negativo/);
  assert.throws(() => validateAdminDomainValues("Planet", { credits: -5n }), /no puede ser negativo/);
  assert.throws(() => validateAdminDomainValues("Ship", { quantity: -1 }), /cantidad de naves no puede ser negativa/);
  assert.throws(() => validateAdminDomainValues("FleetMission", { quantity: 0 }), /al menos una nave/);
  assert.throws(() => validateAdminDomainValues("FleetMovement", { fleet: { fighter: -2 } }), /entero no negativo/);
  assert.throws(() => validateAdminDomainValues("FleetMovement", { fleet: { fighter: 1.5 } }), /entero no negativo/);
});

test("admin editor accepts legitimate fleet compositions and interception metadata", () => {
  assert.doesNotThrow(() => validateAdminDomainValues("FleetMovement", { distance: 12.5, travelSeconds: 900, missionType: "transfer", fleet: { fighter: 2 } }));
  assert.doesNotThrow(() => validateAdminDomainValues("Planet", { iron: 0n, credits: 100n, population: 0 }));
  assert.throws(() => validateAdminDomainValues("Ship", { quantity: 0 }), /al menos una nave/);
  assert.doesNotThrow(() => validateAdminDomainValues("Ship", { quantity: 0 }, { id: "ship-1", quantity: 3 }));
  assert.doesNotThrow(() => validateAdminDomainValues("FleetMovement", { missionType: "intercept", fleet: { fighter: 3, _targetMovementId: "movement-1" } }));
  assert.doesNotThrow(() => validateAdminDomainValues("FleetMovement", { missionType: "colonize", fleet: { colonizer: 1, corvette: 2 } }));
});

test("admin editor rejects empty, unknown, zero-only and forged fleet composition fields", () => {
  assert.throws(() => validateAdminDomainValues("FleetMovement", { missionType: "transfer", fleet: {} }), /al menos una nave/);
  assert.throws(() => validateAdminDomainValues("FleetMovement", { missionType: "transfer", fleet: { fighter: 0 } }), /al menos una nave/);
  assert.throws(() => validateAdminDomainValues("FleetMovement", { missionType: "transfer", fleet: { dreadnought: 1 } }), /tipo de nave desconocido/);
  assert.throws(() => validateAdminDomainValues("FleetMovement", { missionType: "transfer", fleet: { _arbitrary: 1 } }), /campo reservado/);
  assert.throws(() => validateAdminDomainValues("FleetMovement", { missionType: "transfer", fleet: { fighter: 1, _targetMovementId: "movement-1" } }), /metadatos de intercepción/);
  assert.throws(() => validateAdminDomainValues("FleetMovement", { missionType: "intercept", fleet: { fighter: 1, _targetMovementId: 42 } }), /identificador de movimiento válido/);
  assert.throws(() => validateAdminDomainValues("FleetMovement", { missionType: "teleport", status: "outbound", fleet: { fighter: 1 } }), /tipo de misión/);
  assert.throws(() => validateAdminDomainValues("FleetMovement", { missionType: "transfer", status: "teleported", fleet: { fighter: 1 } }), /estado del movimiento/);
  assert.doesNotThrow(() => validateAdminDomainValues("FleetMovement", { missionType: "return", status: "outbound", fleet: { transport: 2 } }));
});

test("admin editor restricts expedition and research records to real catalog definitions", () => {
  assert.throws(() => validateAdminDomainValues("FleetMission", { shipType: "dreadnought" }), /nave exploradora válida/);
  assert.doesNotThrow(() => validateAdminDomainValues("FleetMission", { shipType: "scout", quantity: 1 }));
  assert.throws(() => validateAdminDomainValues("ResearchJob", { technologyId: "invented_technology", targetLevel: 1 }), /no existe en el catálogo/);
  assert.throws(() => validateAdminDomainValues("ResearchJob", { technologyId: "metallurgy", targetLevel: 6 }), /máximo permitido/);
  assert.doesNotThrow(() => validateAdminDomainValues("ResearchJob", { technologyId: "metallurgy", targetLevel: 5 }));
  assert.throws(() => validateAdminDomainValues("ConstructionJob", { buildingType: "reactor", targetLevel: 1 }), /no existe en el catálogo/);
  assert.doesNotThrow(() => validateAdminDomainValues("ConstructionJob", { buildingType: "laboratory", targetLevel: 1 }));
  assert.throws(() => validateAdminDomainValues("ConstructionJob", { buildingType: "laboratory", targetLevel: 21 }), /entre 1 y 20/);
  assert.throws(() => validateAdminDomainValues("ConstructionJob", { buildingType: "laboratory", targetLevel: 1, status: "teleported" }), /estado de la construcción/);
  assert.throws(() => validateAdminDomainValues("ResearchJob", { technologyId: "metallurgy", targetLevel: 1, status: "instant" }), /estado de la investigación/);
  assert.throws(() => validateAdminDomainValues("ConstructionJob", { buildingType: "laboratory", targetLevel: 1, startedAt: new Date("2026-01-02T00:00:00Z"), completesAt: new Date("2026-01-01T00:00:00Z") }), /anterior a su inicio/);
  assert.throws(() => validateAdminDomainValues("ResearchJob", { technologyId: "metallurgy", targetLevel: 1, startedAt: new Date("2026-01-02T00:00:00Z"), completesAt: new Date("2026-01-01T00:00:00Z") }), /anterior a su inicio/);
  assert.throws(() => validateAdminDomainValues("Building", { type: "reactor", level: 1 }), /no existe en el catálogo/);
  assert.throws(() => validateAdminDomainValues("Building", { type: "laboratory", level: 21 }), /entre 1 y 20/);
  assert.throws(() => validateAdminDomainValues("Building", { type: "laboratory", level: 0 }), /entre 1 y 20/);
  assert.doesNotThrow(() => validateAdminDomainValues("Building", { type: "laboratory" }));
  assert.throws(() => validateAdminDomainValues("ConstructionJob", { buildingType: "laboratory", targetLevel: 0 }), /entre 1 y 20/);
});

test("admin editor validates merged numeric values when an update changes another field", () => {
  assert.throws(
    () => validateAdminDomainValues("Ship", { playerId: "player-b" }, { quantity: -4 }),
    /no puede ser negativo/
  );
});


test("admin editor permits Corsarios del Vacío ships on neutral pirate bases", async () => {
  const client = {
    player: { findUnique: async () => ({ commanderName: "Corsarios del Vacío" }) },
    planet: { findUnique: async () => ({ ownerId: null, mainOwnerId: null }) }
  };
  await validateAdminOwnershipConsistency(client, "Ship", {
    playerId: "pirate-npc", planetId: "neutral-base"
  });
});

test("admin editor does not permit ordinary player ships on neutral worlds", async () => {
  const client = {
    player: { findUnique: async () => ({ commanderName: "Aetheriusar" }) },
    planet: { findUnique: async () => ({ ownerId: null, mainOwnerId: null }) }
  };
  await assert.rejects(
    validateAdminOwnershipConsistency(client, "Ship", {
      playerId: "player-a", planetId: "neutral-world"
    }),
    /debe ser el propietario/
  );
});


test("admin editor enforces construction queue capacity, uniqueness and next building level", async () => {
  const client = {
    planet: { findUnique: async () => ({ id: "planet-a" }) },
    building: { findUnique: async () => ({ level: 2 }) },
    constructionJob: { findMany: async () => [{ id: "job-a", buildingType: "iron_mine" }] }
  };
  await assert.rejects(
    validateAdminJobConsistency(client, "ConstructionJob", { planetId: "planet-a", buildingType: "iron_mine", targetLevel: 3 }),
    /mejora de este edificio/
  );
  client.constructionJob.findMany = async () => [
    { id: "job-a", buildingType: "iron_mine" },
    { id: "job-b", buildingType: "farm" }
  ];
  await assert.rejects(
    validateAdminJobConsistency(client, "ConstructionJob", { planetId: "planet-a", buildingType: "laboratory", targetLevel: 3 }),
    /hasta 2 construcciones/
  );
  client.constructionJob.findMany = async () => [];
  await assert.rejects(
    validateAdminJobConsistency(client, "ConstructionJob", { planetId: "planet-a", buildingType: "laboratory", targetLevel: 4 }),
    /siguiente nivel disponible/
  );
  await validateAdminJobConsistency(client, "ConstructionJob", { planetId: "planet-a", buildingType: "laboratory", targetLevel: 3 });
});

test("admin editor prevents research concurrency, skipped levels, insufficient lab and unmet prerequisites", async () => {
  const client = {
    researchJob: { findMany: async () => [{ id: "active-job" }] },
    researchProgress: { findMany: async () => [] },
    building: { findUnique: async () => ({ level: 4 }) }
  };
  const base = { playerId: "player-a", planetId: "planet-a", technologyId: "metallurgy", targetLevel: 1 };
  await assert.rejects(validateAdminJobConsistency(client, "ResearchJob", base), /Ya hay una investigación/);
  client.researchJob.findMany = async () => [];
  await assert.rejects(
    validateAdminJobConsistency(client, "ResearchJob", { ...base, targetLevel: 2 }),
    /siguiente nivel disponible/
  );
  client.building.findUnique = async () => ({ level: 0 });
  await assert.rejects(
    validateAdminJobConsistency(client, "ResearchJob", base),
    /laboratorio no alcanza/
  );
  client.building.findUnique = async () => ({ level: 2 });
  client.researchProgress.findMany = async () => [];
  await assert.rejects(
    validateAdminJobConsistency(client, "ResearchJob", { ...base, technologyId: "efficient_mining" }),
    /requisitos tecnológicos/
  );
  client.researchProgress.findMany = async () => [{ technologyId: "metallurgy", level: 1 }];
  await validateAdminJobConsistency(client, "ResearchJob", {
    ...base, technologyId: "efficient_mining"
  });
});

test("admin editor allows updating the same active job without counting itself as a duplicate", async () => {
  const constructionClient = {
    planet: { findUnique: async () => ({ id: "planet-a" }) },
    building: { findUnique: async () => ({ level: 1 }) },
    constructionJob: { findMany: async () => [{ id: "job-a", buildingType: "laboratory" }] }
  };
  await validateAdminJobConsistency(
    constructionClient, "ConstructionJob",
    { targetLevel: 2 }, { id: "job-a", planetId: "planet-a", buildingType: "laboratory", status: "building", targetLevel: 2 }
  );
  const researchClient = {
    researchJob: { findMany: async () => [{ id: "research-a" }] },
    researchProgress: { findMany: async () => [] },
    building: { findUnique: async () => ({ level: 1 }) }
  };
  await validateAdminJobConsistency(
    researchClient, "ResearchJob",
    { targetLevel: 1 }, { id: "research-a", playerId: "player-a", planetId: "planet-a", technologyId: "metallurgy", status: "researching", targetLevel: 1 }
  );
});


test("daily activity pagination keeps stable timestamp ties across consecutive pages", () => {
  const at = new Date("2026-11-30T12:00:00.000Z");
  const events = [
    { id: "event-c", at, title: "C" },
    { id: "event-a", at, title: "A" },
    { id: "event-d", at: new Date(at.getTime() + 1000), title: "D" },
    { id: "event-b", at, title: "B" }
  ];
  const first = paginateAdminActivityEvents(events, "2", "0");
  const second = paginateAdminActivityEvents(events, "2", "2");
  assert.deepEqual(first.events.map(event => event.id), ["event-a", "event-b"]);
  assert.deepEqual(second.events.map(event => event.id), ["event-c", "event-d"]);
  assert.equal(first.total, 4);
  assert.equal(second.total, 4);
  assert.equal(first.limit, 2);
  assert.equal(second.offset, 2);
  assert.deepEqual([...first.events, ...second.events].map(event => event.id), ["event-a", "event-b", "event-c", "event-d"]);
});

test("daily activity pagination clamps oversized limits and offsets", () => {
  const events = Array.from({ length: 125 }, (_, index) => ({
    id: "event-" + String(index).padStart(3, "0"),
    at: new Date(1000 + index)
  }));
  const page = paginateAdminActivityEvents(events, "500", "100");
  assert.equal(page.limit, 100);
  assert.equal(page.offset, 100);
  assert.equal(page.total, 125);
  assert.equal(page.events.length, 25);
  assert.equal(page.events[0].id, "event-100");
});


test("admin editor rejects null for required numeric and date fields instead of coercing it to zero or epoch", () => {
  for (const type of ["Int", "Float", "Decimal", "DateTime", "BigInt", "String", "Boolean"]) {
    const model = {
      name: "RequiredFieldFixture",
      fields: [{ name: "value", type, kind: "scalar", isRequired: true, isList: false, isId: false }]
    };
    assert.throws(
      () => parseAdminData(model, { value: null }, "create"),
      /El campo value no puede ser nulo\./,
      type
    );
  }
  const nullableModel = {
    name: "NullableFieldFixture",
    fields: [{ name: "value", type: "Int", kind: "scalar", isRequired: false, isList: false, isId: false }]
  };
  assert.deepEqual(parseAdminData(nullableModel, { value: null }, "create"), { value: null });
});


test("generic admin delete blocks entities whose deletion cascades into game records", () => {
  for (const model of ["Player", "Sector", "StarSystem", "Planet", "Season"]) {
    assert.match(adminDeleteProtectionReason(model), /registros relacionados en cascada/);
  }
  for (const model of ["Building", "Ship", "ResearchProgress", "AdminAuditLog"]) {
    assert.equal(adminDeleteProtectionReason(model), null);
  }
});


test("stage-one ship grants require a positive quantity and allow zero only when adjusting inventory", () => {
  assert.throws(() => validateAdminDomainValues("Ship", { quantity: 0 }), /al menos una nave/);
  assert.throws(() => validateAdminDomainValues("Ship", { quantity: -1 }), /no puede ser negativa/);
  assert.doesNotThrow(() => validateAdminDomainValues("Ship", { quantity: 0 }, { id: "ship-1", quantity: 3 }));
  assert.doesNotThrow(() => validateAdminDomainValues("Ship", { quantity: 4 }));
  assert.throws(() => validateAdminDomainValues("Ship", { quantity: 2147483648 }), /supera el máximo/);
  assert.throws(() => validateAdminDomainValues("Ship", {}, { id: "ship-1", quantity: -1 }), /no puede ser negativo/);
});

test("stage-one admin operation matrix allows only resource and ship quantity adjustments", () => {
  assert.equal(adminStageOneOperationAllowed("Planet", "adjustResources"), true);
  for (const operation of ["create", "update", "delete", "adjustQuantity", "unknown"]) {
    assert.equal(adminStageOneOperationAllowed("Planet", operation), false, "Planet " + operation + " must remain blocked");
  }
  assert.equal(adminStageOneOperationAllowed("Ship", "create"), true);
  assert.equal(adminStageOneOperationAllowed("Ship", "adjustQuantity"), true);
  for (const operation of ["update", "delete", "adjustResources", "unknown"]) {
    assert.equal(adminStageOneOperationAllowed("Ship", operation), false, "Ship " + operation + " must remain blocked");
  }
  for (const model of ["Player", "Building", "ResearchProgress", "FleetMission", "FleetMovement", "ResearchJob", "ConstructionJob", "Season", "GalacticEvent"]) {
    for (const operation of ["create", "update", "delete", "adjustResources", "adjustQuantity"]) {
      assert.equal(adminStageOneOperationAllowed(model, operation), false, model + " " + operation + " must remain blocked");
    }
  }
});

test("admin audit date filter applies an exact Argentina local-day half-open range", () => {
  const filtered = buildAdminAuditDateWhere("2026-12-01");
  assert.equal(filtered.date, "2026-12-01");
  assert.equal(filtered.where.createdAt.gte.toISOString(), "2026-12-01T03:00:00.000Z");
  assert.equal(filtered.where.createdAt.lt.toISOString(), "2026-12-02T03:00:00.000Z");
  assert.deepEqual(buildAdminAuditDateWhere(undefined), { where: {}, date: null });
  assert.deepEqual(buildAdminAuditDateWhere(""), { where: {}, date: null });
  for (const invalid of ["2026-02-30", "2026-13-01", "2026-12-1", "yesterday", 20261201]) {
    assert.throws(() => buildAdminAuditDateWhere(invalid), /INVALID_ACTIVITY_DATE/);
  }
});
