import { createHash, randomBytes, timingSafeEqual } from "node:crypto";
import { Prisma } from "@prisma/client";
import { Router, type Response, type NextFunction } from "express";
import { prisma } from "./db.js";
import { shipCatalog } from "./galaxy.js";
import { researchDefinitions } from "./research.js";
import { buildingDefinitions } from "./economy.js";
import { isInterceptEligible } from "./fleet-movements.js";
import { requireTelegram, type AuthenticatedRequest } from "./telegram-auth.js";

export const adminRouter = Router();
const INTERNAL_MODELS = new Set(["AdminActionChallenge", "AdminAuditLog"]);
const ADMIN_READ_ONLY_MODELS = new Set(["SystemDiscovery", "PlanetDiscovery", "HyperlaneRoute", "Season", "SeasonStanding", "TestGrant", "FleetMission", "FleetMovement", "BattleReport", "ConstructionJob", "ResearchJob"]);
const ADMIN_STAGE_ONE_MODELS = new Set(["Planet", "Ship"]);
const ADMIN_STAGE_ONE_FIELDS: Record<string, { create?: Set<string>; update?: Set<string> }> = {
  Planet: { update: new Set(["iron", "titanium", "uranium", "crystal", "fuel", "food", "credits", "energy"]) },
  Ship: { create: new Set(["playerId", "planetId", "shipType", "quantity"]), update: new Set(["quantity"]) }
};
const ADMIN_READ_ONLY_REASON = "Este registro representa descubrimientos, rutas o clasificaciones de juego y solo puede modificarse mediante las reglas propias del juego.";
const ADMIN_DELETE_REQUIRES_CASCADE_REVIEW = new Set(["Player", "Sector", "StarSystem", "Planet", "Season"]);

export function adminDeleteProtectionReason(modelName: string): string | null {
  return ADMIN_DELETE_REQUIRES_CASCADE_REVIEW.has(modelName)
    ? "La eliminación de este modelo puede borrar registros relacionados en cascada. Esta operación requiere un procedimiento específico y no está disponible en el editor genérico."
    : null;
}

const SENSITIVE_FIELD = /(?:token|secret|password|credential|api.?key|private.?key|mnemonic|seed(?:phrase)?|init.?data|authorization|cookie|session)/i;
const ADMIN_PROTECTED_FIELDS: Record<string, Set<string>> = {
  // La vinculación Telegram es la identidad autenticada de la cuenta; nunca se cambia desde el editor genérico.
  Player: new Set(["telegramId", "legacyClaimExpiresAt", "createdAt"]),
  // La propiedad de capitales/colonias y la topología galáctica solo pueden
  // cambiar mediante flujos de juego específicos, nunca desde CRUD genérico.
  Planet: new Set(["ownerId", "mainOwnerId", "isMainPlanet", "systemId"]),
  StarSystem: new Set(["sectorId"]),
  // Event identity and lifecycle are generated and advanced by the season engine.
  GalacticEvent: new Set(["code", "status", "createdAt"])
};

// Las relaciones de pertenencia se fijan al crear el registro. Una edición
// genérica no puede trasladar flotas, edificios o investigaciones entre
// jugadores/planetas aunque ambos extremos existan y pasen las FK.
const ADMIN_IMMUTABLE_RELATION_FIELDS: Record<string, Set<string>> = {
  Ship: new Set(["playerId", "planetId"]),
  FleetMission: new Set(["playerId", "originPlanetId"]),
  FleetMovement: new Set(["playerId", "originPlanetId", "targetPlanetId"]),
  ResearchJob: new Set(["playerId", "planetId"]),
  ResearchProgress: new Set(["playerId"]),
  Building: new Set(["planetId"]),
  ConstructionJob: new Set(["planetId"]),
  GalacticEvent: new Set(["seasonId"])
};
const dmmf = (Prisma as any).dmmf;
const modelDefinitions: any[] = dmmf.datamodel.models;

export function adminPrepareErrorMessage(error: unknown): string {
  const message = error instanceof Error ? error.message : "";
  if (message === "MODEL_NOT_AVAILABLE") return "Modelo no disponible.";
  if (message === "MODEL_READ_ONLY") return ADMIN_READ_ONLY_REASON;
  if (message === "MODEL_WITHOUT_ID") return "El modelo no tiene un identificador administrable.";
  if (/^(?:Los datos deben ser un objeto JSON\.|Los datos del ajuste deben ser un objeto\.|Los datos del ajuste de naves deben ser un objeto\.|La cantidad de naves debe ser un entero distinto de cero; positiva para entregar y negativa para retirar\.|La cantidad de naves excede el límite admitido\.|La cantidad de naves supera el máximo admitido\.|El recurso indicado no está permitido\.|La cantidad debe ser un entero distinto de cero; usá positivo para entregar y negativo para retirar\.|La cantidad excede el límite admitido\.|El campo .+ debe ser (?:texto|un entero válido|un entero|numérico|verdadero o falso|una fecha válida|una lista|un objeto JSON|estar codificado en base64)\.|El campo .+ no puede ser nulo\.|El campo .+ no es válido\.|El campo .+ no pertenece a sus opciones permitidas\.|El campo .+ no existe o no es un campo simple\.|El identificador de un registro no se puede modificar\.|Tipo de campo no administrable: .+)$/.test(message)) return message;
  return "No se pudo preparar la operación administrativa. Revisá los datos e intentá nuevamente.";
}

export function adminModel(name: string) {
  const model = modelDefinitions.find(item => item.name === name);
  if (!model || INTERNAL_MODELS.has(name)) throw new Error("MODEL_NOT_AVAILABLE");
  return model;
}

export function adminWritableModel(name: string) {
  const model = adminModel(name);
  if (!ADMIN_STAGE_ONE_MODELS.has(name)) throw new Error("MODEL_READ_ONLY");
  return model;
}

/** Single source of truth for the only writes permitted during the test stage. */
export function adminStageOneOperationAllowed(modelName: string, operation: string): boolean {
  if (modelName === "Planet") return operation === "adjustResources";
  if (modelName === "Ship") return operation === "create" || operation === "adjustQuantity";
  return false;
}

function delegateFor(client: any, modelName: string) {
  const delegateName = modelName[0].toLowerCase() + modelName.slice(1);
  const delegate = client[delegateName];
  if (!delegate) throw new Error("MODEL_NOT_AVAILABLE");
  return delegate;
}

function idFieldFor(model: any) {
  const field = model.fields.find((item: any) => item.isId);
  if (!field) throw new Error("MODEL_WITHOUT_ID");
  return field;
}

function jsonSafe(value: any): any {
  if (typeof value === "bigint") return value.toString();
  if (value instanceof Date) return value.toISOString();
  if (Array.isArray(value)) return value.map(jsonSafe);
  if (value && typeof value === "object") {
    if (Buffer.isBuffer(value)) return value.toString("base64");
    return Object.fromEntries(Object.entries(value).map(([key, item]) => [key, jsonSafe(item)]));
  }
  return value;
}

export function parseAdminPagination(rawLimit: unknown, rawOffset: unknown, defaultLimit = 25, maxLimit = 100): { limit: number; offset: number } {
  const parse = (value: unknown, fallback: number) => {
    if (typeof value !== "string" && typeof value !== "number") return fallback;
    const raw = String(value);
    if (!/^\d+$/.test(raw)) return fallback;
    const parsed = Number(raw);
    return Number.isSafeInteger(parsed) ? parsed : fallback;
  };
  return {
    limit: Math.min(maxLimit, Math.max(1, parse(rawLimit, defaultLimit))),
    offset: Math.min(1000000, Math.max(0, parse(rawOffset, 0)))
  };
}


export function parseArgentinaAdminDay(raw: unknown): { start: Date; end: Date } {
  if (typeof raw !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(raw)) throw new Error("INVALID_ACTIVITY_DATE");
  const start = new Date(raw + "T03:00:00.000Z");
  if (!Number.isFinite(start.getTime()) || start.toISOString().slice(0, 10) !== raw) throw new Error("INVALID_ACTIVITY_DATE");
  return { start, end: new Date(start.getTime() + 24 * 60 * 60 * 1000) };
}

export function buildAdminAuditDateWhere(rawDate: unknown): { where: { createdAt?: { gte: Date; lt: Date } }; date: string | null } {
  if (rawDate === undefined || rawDate === null || rawDate === "") return { where: {}, date: null };
  const range = parseArgentinaAdminDay(rawDate);
  return { where: { createdAt: { gte: range.start, lt: range.end } }, date: rawDate as string };
}

export function paginateAdminActivityEvents<T extends { at: Date; id: string }>(
  events: T[],
  rawLimit: unknown,
  rawOffset: unknown
): { events: T[]; total: number; limit: number; offset: number } {
  const { limit, offset } = parseAdminPagination(rawLimit, rawOffset, 40, 100);
  const ordered = [...events].sort((a, b) => a.at.getTime() - b.at.getTime() || a.id.localeCompare(b.id));
  return { events: ordered.slice(offset, offset + limit), total: ordered.length, limit, offset };
}

export interface AdminAuditKeysetCursor {
  createdAt: Date;
  id: string;
}

/**
 * Stable keyset pagination for audit rows ordered by (createdAt, id).
 * The id tie-breaker is mandatory because many audit entries can share a timestamp.
 */
export function buildAdminAuditKeysetWhere(cursor?: AdminAuditKeysetCursor | null) {
  if (!cursor) return {};
  if (!(cursor.createdAt instanceof Date) || !Number.isFinite(cursor.createdAt.getTime()) ||
      typeof cursor.id !== "string" || cursor.id.trim().length === 0) {
    throw new Error("INVALID_ADMIN_AUDIT_CURSOR");
  }
  return {
    OR: [
      { createdAt: { gt: cursor.createdAt } },
      { createdAt: cursor.createdAt, id: { gt: cursor.id } }
    ]
  };
}

export function adminAuditCursorFromEntry(
  entry: { createdAt: Date; id: string } | null | undefined
): AdminAuditKeysetCursor | null {
  if (!entry) return null;
  if (!(entry.createdAt instanceof Date) || !Number.isFinite(entry.createdAt.getTime()) ||
      typeof entry.id !== "string" || entry.id.trim().length === 0) {
    throw new Error("INVALID_ADMIN_AUDIT_CURSOR");
  }
  return { createdAt: entry.createdAt, id: entry.id };
}

export function adminAuditPlanetIdsForPlayer(
  entries: Array<{ modelName: string; beforeData: unknown; afterData: unknown }>,
  playerId: string,
  currentPlanetIds: ReadonlySet<string>
): Set<string> {
  const planetIds = new Set(currentPlanetIds);
  for (const entry of entries) {
    if (entry.modelName !== "Planet") continue;
    for (const value of [entry.beforeData, entry.afterData]) {
      if (!value || typeof value !== "object" || Array.isArray(value)) continue;
      const snapshot = value as Record<string, unknown>;
      if ((snapshot.ownerId === playerId || snapshot.mainOwnerId === playerId) &&
          typeof snapshot.id === "string") planetIds.add(snapshot.id);
    }
  }
  return planetIds;
}

export function buildAdminAuditAffectedPlayers(
  entries: Array<{ id: string; modelName: string; recordId: string | null; beforeData: unknown; afterData: unknown; createdAt: Date }>
): Map<string, string[]> {
  const planetOwners = new Map<string, Set<string>>();
  const assignments = new Map<string, string[]>();
  const ambiguousEntries = adminAuditAmbiguousOwnershipEntries(entries);
  const snapshotObject = (value: unknown): Record<string, unknown> | null =>
    value && typeof value === "object" && !Array.isArray(value) ? value as Record<string, unknown> : null;
  const ownershipChangesByPlanetAndTime = new Map<string, number>();
  for (const entry of entries) {
    if (entry.modelName !== "Planet" || !(entry.createdAt instanceof Date) || !Number.isFinite(entry.createdAt.getTime())) continue;
    const before = snapshotObject(entry.beforeData);
    const after = snapshotObject(entry.afterData);
    const beforeState = before ? JSON.stringify([before.ownerId ?? null, before.mainOwnerId ?? null]) : null;
    const afterState = after ? JSON.stringify([after.ownerId ?? null, after.mainOwnerId ?? null]) : null;
    const hasOwner = [before, after].some(snapshot => snapshot && (snapshot.ownerId != null || snapshot.mainOwnerId != null));
    if (beforeState === afterState || !hasOwner) continue;
    const planetId = entry.recordId ?? (typeof after?.id === "string" ? after.id : typeof before?.id === "string" ? before.id : null);
    if (!planetId) continue;
    const key = planetId + "|" + entry.createdAt.getTime();
    ownershipChangesByPlanetAndTime.set(key, (ownershipChangesByPlanetAndTime.get(key) ?? 0) + 1);
  }
  const conflictedOwnershipTimes = new Set(
    [...ownershipChangesByPlanetAndTime].filter(([, count]) => count > 1).map(([key]) => key)
  );
  const addPlayer = (players: Set<string>, value: unknown) => {
    if (typeof value === "string" && value.length > 0) players.add(value);
  };
  const chronologicalEntries = [...entries].sort((a, b) =>
    a.createdAt.getTime() - b.createdAt.getTime() || a.id.localeCompare(b.id)
  );
  for (const entry of chronologicalEntries) {
    const players = new Set<string>();
    const before = snapshotObject(entry.beforeData);
    const after = snapshotObject(entry.afterData);
    for (const snapshot of [before, after]) {
      if (!snapshot) continue;
      for (const field of ["playerId", "attackerPlayerId", "defenderPlayerId", "ownerId", "mainOwnerId"]) {
        addPlayer(players, snapshot[field]);
      }
      if (typeof snapshot.planetId === "string" && !ambiguousEntries.has(entry.id)) {
        for (const owner of planetOwners.get(snapshot.planetId) ?? []) players.add(owner);
      }
    }
    if (entry.modelName === "Player" && entry.recordId) players.add(entry.recordId);
    if (entry.modelName === "Planet") {
      if (entry.recordId && !ambiguousEntries.has(entry.id)) {
        for (const owner of planetOwners.get(entry.recordId) ?? []) players.add(owner);
      }
      if (ambiguousEntries.has(entry.id)) {
        const planetId = entry.recordId ??
          (typeof after?.id === "string" ? after.id : typeof before?.id === "string" ? before.id : null);
        if (planetId) planetOwners.delete(planetId);
      } else {
        const planetId = entry.recordId ?? (typeof after?.id === "string" ? after.id : typeof before?.id === "string" ? before.id : null);
        const ownershipTimelineIsConflicted = !!planetId &&
          entry.createdAt instanceof Date &&
          conflictedOwnershipTimes.has(planetId + "|" + entry.createdAt.getTime());
        if (!ownershipTimelineIsConflicted) for (const snapshot of [before, after]) {
          if (snapshot && typeof snapshot.id === "string") {
            const id = snapshot.id;
            if (snapshot.ownerId === null && snapshot.mainOwnerId === null) {
              planetOwners.delete(id);
            } else {
              const owners = new Set<string>();
              addPlayer(owners, snapshot.ownerId);
              addPlayer(owners, snapshot.mainOwnerId);
              if (owners.size) planetOwners.set(id, owners);
            }
          }
        }
      }
      // A deleted Planet has a before snapshot but no after snapshot.
      if (before && typeof before.id === "string" && after === null) {
        planetOwners.delete(before.id);
      }
    }
    if (entry.modelName !== "Planet" && entry.recordId) {
      for (const owner of planetOwners.get(entry.recordId) ?? []) players.add(owner);
    }
    assignments.set(entry.id, [...players].sort());
  }
  return assignments;
}


export function buildAdminAuditAffectedPlayerResults(
  entries: Array<{ id: string; modelName: string; recordId: string | null; beforeData: unknown; afterData: unknown; createdAt: Date }>
): Map<string, { playerIds: string[]; ambiguous: boolean; planetIds: string[] }> {
  const assignments = buildAdminAuditAffectedPlayers(entries);
  const ambiguousEntries = adminAuditAmbiguousOwnershipEntries(entries);
  const snapshotObject = (value: unknown): Record<string, unknown> | null =>
    value && typeof value === "object" && !Array.isArray(value) ? value as Record<string, unknown> : null;
  const results = new Map<string, { playerIds: string[]; ambiguous: boolean; planetIds: string[] }>();
  for (const entry of entries) {
    const before = snapshotObject(entry.beforeData);
    const after = snapshotObject(entry.afterData);
    const planetIds = new Set<string>();
    if (entry.modelName === "Planet") {
      if (entry.recordId) planetIds.add(entry.recordId);
      if (typeof before?.id === "string") planetIds.add(before.id);
      if (typeof after?.id === "string") planetIds.add(after.id);
    }
    for (const snapshot of [before, after]) {
      if (typeof snapshot?.planetId === "string") planetIds.add(snapshot.planetId);
    }
    results.set(entry.id, {
      playerIds: assignments.get(entry.id) ?? [],
      ambiguous: ambiguousEntries.has(entry.id),
      planetIds: [...planetIds].sort()
    });
  }
  return results;
}

export function adminAuditAmbiguousOwnershipEntries(
  entries: Array<{ id: string; modelName: string; recordId: string | null; beforeData: unknown; afterData: unknown; createdAt: Date }>
): Set<string> {
  const groups = new Map<string, { planetId: string; timestamp: number; ownershipEntryIds: Set<string> }>();
  const entriesByTimestamp = new Map<number, Array<{
    id: string; modelName: string; recordId: string | null; beforeData: unknown; afterData: unknown; createdAt: Date
  }>>();
  const snapshotObject = (value: unknown): Record<string, unknown> | null =>
    value && typeof value === "object" && !Array.isArray(value) ? value as Record<string, unknown> : null;
  const ownershipState = (snapshot: Record<string, unknown> | null): string | null => {
    if (!snapshot) return null;
    return JSON.stringify([snapshot.ownerId ?? null, snapshot.mainOwnerId ?? null]);
  };
  for (const entry of entries) {
    if (!(entry.createdAt instanceof Date) || !Number.isFinite(entry.createdAt.getTime())) continue;
    const timestamp = entry.createdAt.getTime();
    const sameTime = entriesByTimestamp.get(timestamp) ?? [];
    sameTime.push(entry);
    entriesByTimestamp.set(timestamp, sameTime);
    if (entry.modelName !== "Planet") continue;
    const before = snapshotObject(entry.beforeData);
    const after = snapshotObject(entry.afterData);
    const beforeState = ownershipState(before);
    const afterState = ownershipState(after);
    const ownershipChanged = beforeState !== afterState &&
      ((before && (before.ownerId != null || before.mainOwnerId != null)) ||
       (after && (after.ownerId != null || after.mainOwnerId != null)));
    if (!ownershipChanged) continue;
    const planetId = entry.recordId ?? (typeof after?.id === "string" ? after.id : typeof before?.id === "string" ? before.id : null);
    if (!planetId) continue;
    const key = planetId + "|" + timestamp;
    const group = groups.get(key) ?? { planetId, timestamp, ownershipEntryIds: new Set<string>() };
    group.ownershipEntryIds.add(entry.id);
    groups.set(key, group);
  }
  const ambiguous = new Set<string>();
  const conflictedPlanetsByTimestamp = new Map<number, Set<string>>();
  for (const group of groups.values()) {
    if (group.ownershipEntryIds.size < 2) continue;
    for (const id of group.ownershipEntryIds) ambiguous.add(id);
    const planets = conflictedPlanetsByTimestamp.get(group.timestamp) ?? new Set<string>();
    planets.add(group.planetId);
    conflictedPlanetsByTimestamp.set(group.timestamp, planets);
  }
  for (const [timestamp, planetIds] of conflictedPlanetsByTimestamp) {
    for (const entry of entriesByTimestamp.get(timestamp) ?? []) {
      if (entry.modelName === "Planet") continue;
      const before = snapshotObject(entry.beforeData);
      const after = snapshotObject(entry.afterData);
      if ([...planetIds].some(planetId =>
        before?.planetId === planetId || after?.planetId === planetId
      )) ambiguous.add(entry.id);
    }
  }
  return ambiguous;
}
export function buildAdminAuditCandidatesWhere(
  playerId: string,
  historicalPlanetIds: ReadonlySet<string>,
  dayFilter: { createdAt: { gte: Date; lt: Date } }
) {
  const snapshotFields = ["playerId", "attackerPlayerId", "defenderPlayerId", "ownerId", "mainOwnerId"];
  const snapshotMatches = snapshotFields.flatMap(field => [
    { beforeData: { path: [field], equals: playerId } },
    { afterData: { path: [field], equals: playerId } }
  ]);
  for (const planetId of historicalPlanetIds) {
    snapshotMatches.push(
      { beforeData: { path: ["planetId"], equals: planetId } },
      { afterData: { path: ["planetId"], equals: planetId } }
    );
  }
  return {
    ...dayFilter,
    OR: [
      { recordId: playerId },
      ...(historicalPlanetIds.size ? [{ recordId: { in: [...historicalPlanetIds] } }] : []),
      ...snapshotMatches
    ]
  };
}

export function adminAuditRecordBelongsToPlayer(
  entry: { recordId: string | null; beforeData: unknown; afterData: unknown },
  playerId: string,
  ownedPlanetIds: ReadonlySet<string>
): boolean {
  const snapshotBelongsToPlayer = (value: unknown) => {
    if (!value || typeof value !== "object" || Array.isArray(value)) return false;
    const snapshot = value as Record<string, unknown>;
    return snapshot.playerId === playerId ||
      snapshot.attackerPlayerId === playerId ||
      snapshot.defenderPlayerId === playerId ||
      snapshot.ownerId === playerId ||
      snapshot.mainOwnerId === playerId ||
      (typeof snapshot.planetId === "string" && ownedPlanetIds.has(snapshot.planetId));
  };
  return entry.recordId === playerId ||
    (typeof entry.recordId === "string" && ownedPlanetIds.has(entry.recordId)) ||
    snapshotBelongsToPlayer(entry.beforeData) ||
    snapshotBelongsToPlayer(entry.afterData);
}

export function buildAdminAuthorizationMessage(_operation: string, _model: string, _recordId: string | null, _reason: string, code: string): string {
  // Telegram entrega únicamente el código para facilitar su selección y copia.
  return code;
}

export function adminSafe(value: any): any {
  if (Array.isArray(value)) return value.map(adminSafe);
  if (value && typeof value === "object") {
    if (value instanceof Date || Buffer.isBuffer(value)) return jsonSafe(value);
    return Object.fromEntries(Object.entries(value)
      .filter(([key]) => !SENSITIVE_FIELD.test(key))
      .map(([key, item]) => [key, adminSafe(item)]));
  }
  return jsonSafe(value);
}

function parseScalar(field: any, value: any): any {
  if (value === null) {
    if (!field.isRequired) return field.type === "Json" ? Prisma.DbNull : null;
    if (field.type !== "Json") throw new Error("El campo " + field.name + " no puede ser nulo.");
  }
  if (field.type === "String") {
    if (typeof value !== "string") throw new Error("El campo " + field.name + " debe ser texto.");
    return value;
  }
  if (field.type === "BigInt") {
    if (!(typeof value === "string" && /^-?\d+$/.test(value)) && !(typeof value === "number" && Number.isSafeInteger(value))) {
      throw new Error("El campo " + field.name + " debe ser un entero válido.");
    }
    return BigInt(value);
  }
  if (field.type === "Int") {
    const parsed = typeof value === "number" ? value : Number(value);
    if (!Number.isSafeInteger(parsed)) throw new Error("El campo " + field.name + " debe ser un entero.");
    return parsed;
  }
  if (field.type === "Float" || field.type === "Decimal") {
    const parsed = Number(value);
    if (!Number.isFinite(parsed)) throw new Error("El campo " + field.name + " debe ser numérico.");
    return parsed;
  }
  if (field.type === "Boolean") {
    if (typeof value !== "boolean") throw new Error("El campo " + field.name + " debe ser verdadero o falso.");
    return value;
  }
  if (field.type === "DateTime") {
    const parsed = new Date(value);
    if (Number.isNaN(parsed.getTime())) throw new Error("El campo " + field.name + " debe ser una fecha válida.");
    return parsed;
  }
  if (field.type === "Json") {
    if (value === undefined) throw new Error("El campo " + field.name + " no es válido.");
    return value === null ? Prisma.JsonNull : value;
  }
  if (field.kind === "enum") {
    const definition = dmmf.datamodel.enums.find((item: any) => item.name === field.type);
    if (!definition?.values.some((item: any) => item.name === value)) {
      throw new Error("El valor del campo " + field.name + " no pertenece a sus opciones permitidas.");
    }
    return value;
  }
  if (field.type === "Bytes") {
    if (typeof value !== "string") throw new Error("El campo " + field.name + " debe estar codificado en base64.");
    return Buffer.from(value, "base64");
  }
  throw new Error("Tipo de campo no administrable: " + field.name);
}

export function parseAdminData(model: any, raw: any, operation: string) {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) throw new Error("Los datos deben ser un objeto JSON.");
  const output: Record<string, any> = {};
  for (const [name, value] of Object.entries(raw)) {
    const field = model.fields.find((item: any) => item.name === name);
    if (field?.isId && operation !== "create") throw new Error("El identificador de un registro no se puede modificar.");
    const stageFields = ADMIN_STAGE_ONE_FIELDS[model.name]?.[operation as "create" | "update"];
    // The HTTP mutation routes first enforce adminWritableModel(). Keep this
    // parser reusable for schema-level validation tests and internal callers,
    // while applying the stage-one field allowlist to the only writable models.
    if (!field || (ADMIN_STAGE_ONE_MODELS.has(model.name) && !stageFields?.has(name)) ||
        SENSITIVE_FIELD.test(name) || ADMIN_PROTECTED_FIELDS[model.name]?.has(name) ||
        (operation === "update" && ADMIN_IMMUTABLE_RELATION_FIELDS[model.name]?.has(name)) ||
        (field.kind !== "scalar" && field.kind !== "enum")) {
      throw new Error("El campo " + name + " no existe o no es un campo simple.");
    }
    if (field.isList) {
      if (!Array.isArray(value)) throw new Error("El campo " + name + " debe ser una lista.");
      output[name] = value.map(item => parseScalar(field, item));
    } else {
      output[name] = parseScalar(field, value);
    }
  }
  return output;
}

export function parseAdminResourceAdjustment(data: unknown) {
  const allowed = new Set(["iron", "titanium", "uranium", "crystal", "fuel", "food", "credits", "energy"]);
  if (!data || typeof data !== "object" || Array.isArray(data)) throw new Error("Los datos del ajuste deben ser un objeto.");
  const value = data as Record<string, unknown>;
  if (typeof value.resource !== "string" || !allowed.has(value.resource)) throw new Error("El recurso indicado no está permitido.");
  if (typeof value.delta !== "string" || !/^-?[0-9]+$/.test(value.delta) || value.delta === "-0" || value.delta === "0") {
    throw new Error("La cantidad debe ser un entero distinto de cero; usá positivo para entregar y negativo para retirar.");
  }
  const delta = BigInt(value.delta);
  const max = 9223372036854775807n;
  if (delta > max || delta < -max) throw new Error("La cantidad excede el límite admitido.");
  return { resource: value.resource, delta };
}

export function parseAdminShipAdjustment(data: unknown) {
  if (!data || typeof data !== "object" || Array.isArray(data)) throw new Error("Los datos del ajuste de naves deben ser un objeto.");
  const value = data as Record<string, unknown>;
  if (typeof value.delta !== "string" || !/^-?[0-9]+$/.test(value.delta) || value.delta === "0" || value.delta === "-0") {
    throw new Error("La cantidad de naves debe ser un entero distinto de cero; positiva para entregar y negativa para retirar.");
  }
  const delta = BigInt(value.delta);
  if (delta > 2147483647n || delta < -2147483647n) throw new Error("La cantidad de naves excede el límite admitido.");
  return { delta: Number(delta) };
}

export function validateAdminDomainValues(modelName: string, data: Record<string, any>, existing: Record<string, any> = {}) {
  const merged = { ...existing, ...data };
  if (modelName === "Ship" && merged.shipType !== undefined && (typeof merged.shipType !== "string" || !Object.prototype.hasOwnProperty.call(shipCatalog, merged.shipType))) {
    throw new Error("El tipo de nave indicado no existe en el catálogo imperial.");
  }
  if (modelName === "Player") {
    const pirateIdentity = "Corsarios del Vacío";
    if (existing.commanderName === pirateIdentity && merged.commanderName !== pirateIdentity) {
      throw new Error("La identidad del NPC pirata está reservada y no puede renombrarse desde el editor administrativo.");
    }
    if (existing.commanderName !== pirateIdentity && merged.commanderName === pirateIdentity) {
      throw new Error("Ese nombre está reservado para la flota NPC de Corsarios del Vacío.");
    }
  }
  const nonNegativeFields: Record<string, string[]> = {
    Planet: ["iron", "titanium", "uranium", "crystal", "fuel", "food", "credits", "energy", "population", "workers"],
    Ship: ["quantity"],
    FleetMission: ["quantity", "travelSeconds"],
    FleetMovement: ["travelSeconds"],
    ResearchProgress: ["level"],
    ResearchJob: ["targetLevel"],
    Building: ["level"],
    ConstructionJob: ["targetLevel"]
  };
  if (modelName === "Ship" && data.quantity !== undefined && data.quantity > 2147483647) {
    throw new Error("La cantidad de naves supera el máximo admitido.");
  }
  if (modelName === "Ship" && data.quantity !== undefined && data.quantity < 0) {
    throw new Error("La cantidad de naves no puede ser negativa.");
  }
  if (modelName === "Ship" && existing.id === undefined && data.quantity !== undefined && data.quantity < 1) {
    throw new Error("La entrega debe incluir al menos una nave.");
  }
  const nonNegativeDecimalFields: Record<string, string[]> = { FleetMission: ["distance"], FleetMovement: ["distance"] };
  for (const field of [...(nonNegativeFields[modelName] ?? []), ...(nonNegativeDecimalFields[modelName] ?? [])]) {
    const value = merged[field];
    if (value === undefined || value === null) continue;
    const valid = typeof value === "bigint" ? value >= 0n :
      typeof value === "number" && Number.isFinite(value) && value >= 0 && ((nonNegativeDecimalFields[modelName] ?? []).includes(field) || Number.isInteger(value));
    if (!valid) throw new Error("El campo " + field + " no puede ser negativo ni contener un valor inválido.");
  }
  if (modelName === "FleetMission" && merged.quantity !== undefined && merged.quantity < 1) {
    throw new Error("Una expedición debe contener al menos una nave.");
  }
  if (modelName === "FleetMission") {
    if (merged.shipType !== "scout" || !shipCatalog[merged.shipType]) {
      throw new Error("Una expedición de exploración debe utilizar una nave exploradora válida.");
    }
  }
  if (modelName === "ResearchJob" || modelName === "ResearchProgress") {
    const definition = researchDefinitions.find(item => item.id === merged.technologyId);
    if (!definition) throw new Error("La tecnología indicada no existe en el catálogo imperial.");
    if (modelName === "ResearchJob" &&
        (!Number.isInteger(merged.targetLevel) || merged.targetLevel < 1 || merged.targetLevel > definition.maxLevel)) {
      throw new Error("El nivel objetivo de investigación debe estar dentro del máximo permitido para esa tecnología.");
    }
    if (modelName === "ResearchProgress" &&
        (!Number.isInteger(merged.level) || merged.level < 0 || merged.level > definition.maxLevel)) {
      throw new Error("El nivel de progreso debe estar dentro del máximo permitido para esa tecnología.");
    }
  }
  if (modelName === "Building") {
    if (typeof merged.type !== "string" || !Object.prototype.hasOwnProperty.call(buildingDefinitions, merged.type)) {
      throw new Error("El edificio indicado no existe en el catálogo imperial.");
    }
    if (merged.level !== undefined && (!Number.isInteger(merged.level) || merged.level < 1 || merged.level > 20)) {
      throw new Error("El nivel del edificio debe estar entre 1 y 20.");
    }
  }
  if (modelName === "ConstructionJob") {
    if (typeof merged.buildingType !== "string" || !Object.prototype.hasOwnProperty.call(buildingDefinitions, merged.buildingType)) {
      throw new Error("El tipo de construcción no existe en el catálogo imperial.");
    }
    if (!Number.isInteger(merged.targetLevel) || merged.targetLevel < 1 || merged.targetLevel > 20) {
      throw new Error("El nivel objetivo de construcción debe estar entre 1 y 20.");
    }
    if (merged.status !== undefined && !["building", "completed"].includes(merged.status)) {
      throw new Error("El estado de la construcción no es válido.");
    }
    if (merged.startedAt instanceof Date && merged.completesAt instanceof Date &&
        merged.completesAt.getTime() < merged.startedAt.getTime()) {
      throw new Error("La finalización de la construcción no puede ser anterior a su inicio.");
    }
  }
  if (modelName === "ResearchJob") {
    if (merged.status !== undefined && !["researching", "completed"].includes(merged.status)) {
      throw new Error("El estado de la investigación no es válido.");
    }
    if (merged.startedAt instanceof Date && merged.completesAt instanceof Date &&
        merged.completesAt.getTime() < merged.startedAt.getTime()) {
      throw new Error("La finalización de la investigación no puede ser anterior a su inicio.");
    }
  }
  if (modelName === "GalacticEvent") {
    if (merged.startsAt instanceof Date && merged.endsAt instanceof Date &&
        merged.endsAt.getTime() <= merged.startsAt.getTime()) {
      throw new Error("La finalización del acontecimiento debe ser posterior a su inicio.");
    }
  }
  if (modelName === "FleetMovement") {
    const missionTypes = new Set(["transfer", "return", "pirate_return", "intercept", "colonize", "pirate_raid"]);
    const movementStatuses = new Set(["outbound", "completed", "failed", "intercepted"]);
    if (merged.missionType !== undefined &&
        (typeof merged.missionType !== "string" || !missionTypes.has(merged.missionType))) {
      throw new Error("El tipo de misión de flota no pertenece a las operaciones imperiales permitidas.");
    }
    if (merged.status !== undefined &&
        (typeof merged.status !== "string" || !movementStatuses.has(merged.status))) {
      throw new Error("El estado del movimiento de flota no es válido.");
    }
  }
  if (modelName === "FleetMovement" && merged.fleet !== undefined) {
    const fleet = merged.fleet;
    if (!fleet || typeof fleet !== "object" || Array.isArray(fleet)) {
      throw new Error("La composición de la flota debe ser un objeto válido.");
    }
    let totalShips = 0;
    for (const [shipType, quantity] of Object.entries(fleet)) {
      if (shipType === "_targetMovementId") {
        if (merged.missionType !== "intercept" || typeof quantity !== "string" || !quantity.trim()) {
          throw new Error("Los metadatos de intercepción solo admiten un identificador de movimiento válido.");
        }
        continue;
      }
      if (shipType.startsWith("_") || !Object.prototype.hasOwnProperty.call(shipCatalog, shipType)) {
        throw new Error("La flota contiene un tipo de nave desconocido o un campo reservado.");
      }
      if (typeof quantity !== "number" || !Number.isSafeInteger(quantity) || quantity < 0) {
        throw new Error("La cantidad de cada nave en la flota debe ser un entero no negativo.");
      }
      totalShips += quantity;
    }
    if (totalShips < 1) throw new Error("Un movimiento de flota debe transportar al menos una nave.");
  }
}

export async function validateAdminOwnershipConsistency(client: any, modelName: string, data: Record<string, any>, existing: Record<string, any> = {}) {
  const merged = { ...existing, ...data };
  if (modelName === "Planet") {
    if (merged.ownerId != null && merged.mainOwnerId != null) {
      throw new Error("Un planeta no puede tener simultáneamente propietario de colonia y propietario de capital.");
    }
    // Capital planets are represented by mainOwnerId and must carry the
    // isMainPlanet flag; colonies and neutral worlds must not carry it.
    if (merged.isMainPlanet === true && merged.ownerId != null) {
      throw new Error("Un planeta capital no puede tener ownerId de colonia.");
    }
    if (merged.mainOwnerId != null && merged.isMainPlanet !== true) {
      throw new Error("Un planeta con mainOwnerId debe estar marcado como capital.");
    }
    return;
  }
  const rules: Record<string, { player: string; planet: string; label: string }> = {
    Ship: { player: "playerId", planet: "planetId", label: "nave" },
    FleetMission: { player: "playerId", planet: "originPlanetId", label: "expedición" },
    FleetMovement: { player: "playerId", planet: "originPlanetId", label: "movimiento de flota" },
    ResearchJob: { player: "playerId", planet: "planetId", label: "investigación" }
  };
  const rule = rules[modelName];
  if (!rule) return;
  const playerId = merged[rule.player];
  const planetId = merged[rule.planet];
  if (typeof playerId !== "string" || typeof planetId !== "string") throw new Error("La " + rule.label + " debe tener un jugador y un planeta de origen válidos.");

  if (modelName === "FleetMovement" && merged.missionType === "pirate_return") {
    // Las flotas piratas pertenecen al NPC neutral, no a un jugador humano.
    // Su destino puede haber sido colonizado durante el viaje: en ese caso
    // el movimiento queda pendiente hasta encontrar otra base neutral.
    const [pirate, origin, destination] = await Promise.all([
      client.player.findUnique({ where: { id: playerId }, select: { commanderName: true } }),
      client.planet.findUnique({ where: { id: planetId }, select: { id: true } }),
      typeof merged.targetPlanetId === "string"
        ? client.planet.findUnique({ where: { id: merged.targetPlanetId }, select: { id: true } })
        : null
    ]);
    if (pirate?.commanderName !== "Corsarios del Vacío") {
      throw new Error("El retorno pirata solo puede pertenecer a Corsarios del Vacío.");
    }
    if (!origin) throw new Error("El planeta de origen del retorno pirata no existe.");
    if (!destination) throw new Error("El planeta de destino del retorno pirata no existe.");
  } else if (modelName === "FleetMovement" && merged.missionType === "return") {
    // A return movement starts at the encounter/previous destination, which
    // may no longer belong to the fleet owner. Its safe destination must.
    const [origin, safeDestination] = await Promise.all([
      client.planet.findUnique({ where: { id: planetId }, select: { id: true } }),
      typeof merged.targetPlanetId === "string"
        ? client.planet.findUnique({ where: { id: merged.targetPlanetId }, select: { ownerId: true, mainOwnerId: true } })
        : null
    ]);
    if (!origin) throw new Error("El planeta de origen del movimiento de flota no existe.");
    if (!safeDestination) throw new Error("El planeta de destino del regreso no existe.");
    if (safeDestination.ownerId !== playerId && safeDestination.mainOwnerId !== playerId) {
      throw new Error("El destino del regreso debe pertenecer al jugador de la flota.");
    }
  } else if (modelName === "Ship") {
    // Pirate NPC fleets are intentionally stationed on neutral worlds. Permit
    // that one game-owned exception without weakening player ship ownership.
    const [player, planet] = await Promise.all([
      client.player.findUnique({ where: { id: playerId }, select: { commanderName: true } }),
      client.planet.findUnique({ where: { id: planetId }, select: { ownerId: true, mainOwnerId: true } })
    ]);
    if (!planet) throw new Error("El planeta de origen de la nave no existe.");
    if (player?.commanderName === "Corsarios del Vacío" && planet.ownerId == null && planet.mainOwnerId == null) return;
    if (planet.ownerId !== playerId && planet.mainOwnerId !== playerId) {
      throw new Error("El jugador de la nave debe ser el propietario del planeta de origen.");
    }
  } else {
    const planet = await client.planet.findUnique({ where: { id: planetId }, select: { ownerId: true, mainOwnerId: true } });
    if (!planet) throw new Error("El planeta de origen de la " + rule.label + " no existe.");
    // The capital is owned through mainOwnerId; colonies use ownerId.
    if (planet.ownerId !== playerId && planet.mainOwnerId !== playerId) {
      throw new Error("El jugador de la " + rule.label + " debe ser el propietario del planeta de origen.");
    }
  }
  if (modelName === "FleetMission" && merged.targetPlanetId != null) {
    const target = await client.planet.findUnique({ where: { id: merged.targetPlanetId }, select: { systemId: true } });
    if (!target) throw new Error("El planeta de destino de la expedición no existe.");
    if (target.systemId !== merged.targetSystemId) {
      throw new Error("El planeta de destino debe pertenecer al sistema seleccionado para la expedición.");
    }
  }
  if (modelName === "FleetMovement" && merged.missionType === "intercept") {
    const fleet = merged.fleet && typeof merged.fleet === "object" ? merged.fleet : {};
    const targetMovementId = typeof fleet._targetMovementId === "string" ? fleet._targetMovementId : "";
    if (!targetMovementId) throw new Error("La intercepción debe apuntar a un movimiento enemigo válido.");
    const defender = await client.fleetMovement.findFirst({
      where: {
        id: targetMovementId,
        missionType: { in: ["colonize", "pirate_raid"] },
        status: "outbound"
      },
      select: { id: true, playerId: true, targetPlanetId: true, status: true, arrivesAt: true }
    });
    if (!defender) throw new Error("El convoy objetivo de la intercepción no existe o ya no está disponible.");
    if (defender.playerId === playerId) throw new Error("No se puede interceptar una flota del mismo jugador.");
    if (defender.targetPlanetId !== merged.targetPlanetId) {
      throw new Error("La intercepción y el convoy objetivo deben dirigirse al mismo planeta.");
    }
    const defenderArrival = new Date(defender.arrivesAt).getTime();
    const interceptorArrival = new Date(merged.arrivesAt).getTime();
    if (!Number.isFinite(defenderArrival) || !Number.isFinite(interceptorArrival) ||
        !isInterceptEligible(defender.status, new Date(defenderArrival), new Date(interceptorArrival))) {
      throw new Error("El convoy objetivo llegará antes que la intercepción o ya no está en tránsito.");
    }
  }
}
export async function validateAdminJobConsistency(client: any, modelName: string, data: Record<string, any>, existing: Record<string, any> = {}) {
  const merged = { ...existing, ...data };
  if (modelName === "ConstructionJob" && (merged.status === undefined || merged.status === "building")) {
    const planetId = merged.planetId;
    if (typeof planetId !== "string" || !planetId) throw new Error("La construcción debe indicar un planeta válido.");
    const planet = await client.planet.findUnique({ where: { id: planetId }, select: { id: true } });
    if (!planet) throw new Error("El planeta de la construcción no existe.");
    const [building, activeJobs] = await Promise.all([
      client.building.findUnique({ where: { planetId_type: { planetId, type: merged.buildingType } }, select: { level: true } }),
      client.constructionJob.findMany({ where: { planetId, status: "building" }, select: { id: true, buildingType: true } })
    ]);
    const otherActive = activeJobs.filter((job: any) => job.id !== existing.id);
    if (otherActive.length >= 2) throw new Error("La cola admite hasta 2 construcciones simultáneas.");
    if (otherActive.some((job: any) => job.buildingType === merged.buildingType)) {
      throw new Error("Ya hay una mejora de este edificio en curso.");
    }
    const expectedLevel = (building?.level ?? 0) + 1;
    if (merged.targetLevel !== expectedLevel) {
      throw new Error("El nivel objetivo de la construcción debe ser el siguiente nivel disponible (" + expectedLevel + ").");
    }
  }

  if (modelName === "ResearchJob" && (merged.status === undefined || merged.status === "researching")) {
    const definition = researchDefinitions.find(item => item.id === merged.technologyId);
    if (!definition) throw new Error("La investigación no existe en el catálogo imperial.");
    const [activeJobs, progress, laboratory] = await Promise.all([
      client.researchJob.findMany({ where: { playerId: merged.playerId, status: "researching" }, select: { id: true } }),
      client.researchProgress.findMany({ where: { playerId: merged.playerId }, select: { technologyId: true, level: true } }),
      client.building.findUnique({ where: { planetId_type: { planetId: merged.planetId, type: "laboratory" } }, select: { level: true } })
    ]);
    if (activeJobs.some((job: any) => job.id !== existing.id)) {
      throw new Error("Ya hay una investigación en curso para este comandante.");
    }
    const levels = Object.fromEntries(progress.map((item: any) => [item.technologyId, item.level]));
    const expectedLevel = (levels[definition.id] ?? 0) + 1;
    if (merged.targetLevel !== expectedLevel) {
      throw new Error("El nivel objetivo de la investigación debe ser el siguiente nivel disponible (" + expectedLevel + ").");
    }
    if (expectedLevel > definition.maxLevel) throw new Error("La investigación superaría el nivel máximo permitido.");
    if ((laboratory?.level ?? 0) < definition.labLevel) {
      throw new Error("El laboratorio no alcanza el nivel requerido para esta investigación.");
    }
    const missing = definition.prerequisites.filter(item => (levels[item.technologyId] ?? 0) < item.level);
    if (missing.length) {
      throw new Error("La investigación no cumple sus requisitos tecnológicos: " + missing.map(item => item.technologyId + " nivel " + item.level).join(", ") + ".");
    }
  }
}

export function canonicalJson(value: any): string {
  if (Array.isArray(value)) return "[" + value.map(canonicalJson).join(",") + "]";
  if (value && typeof value === "object") {
    return "{" + Object.keys(value).sort().map(key => JSON.stringify(key) + ":" + canonicalJson(value[key])).join(",") + "}";
  }
  return JSON.stringify(value);
}

function sha256(value: string) {
  return createHash("sha256").update(value).digest("hex");
}

export function validateAdminChallenge(
  challenge: any,
  adminTelegramId: string,
  phrase: string,
  secondFactorCode: string,
  now: Date = new Date()
): "CONFIRMATION_INVALID" | "CONFIRMATION_PHRASE" | "SECOND_FACTOR_INVALID" | null {
  if (!challenge || challenge.adminTelegramId !== adminTelegramId || challenge.usedAt ||
      (challenge.secondFactorAttempts ?? 0) >= 5 || new Date(challenge.expiresAt).getTime() <= now.getTime()) {
    return "CONFIRMATION_INVALID";
  }
  if (sha256(canonicalJson(challenge.payload)) !== challenge.actionHash) {
    return "CONFIRMATION_INVALID";
  }
  const factorExpiry = challenge.secondFactorExpiresAt ? new Date(challenge.secondFactorExpiresAt).getTime() : 0;
  const suppliedFactorHash = /^[a-f0-9]{12}$/.test(secondFactorCode) ? Buffer.from(sha256(secondFactorCode), "hex") : Buffer.alloc(32);
  const storedFactorHash = typeof challenge.secondFactorCodeHash === "string" && /^[a-f0-9]{64}$/.test(challenge.secondFactorCodeHash)
    ? Buffer.from(challenge.secondFactorCodeHash, "hex") : Buffer.alloc(32);
  if (!factorExpiry || factorExpiry <= now.getTime() || !challenge.secondFactorCodeHash ||
      !timingSafeEqual(suppliedFactorHash, storedFactorHash)) return "SECOND_FACTOR_INVALID";
  const requiredPhrase = challenge.payload?.operation === "delete" ? "ELIMINAR" : "CONFIRMAR";
  return phrase === requiredPhrase ? null : "CONFIRMATION_PHRASE";
}

export async function executeAdminAction(client: any, token: string, adminTelegramId: string, phrase: string, secondFactorCode: string) {
  if (!/^[a-f0-9]{64}$/.test(token)) throw new Error("CONFIRMATION_INVALID");
  const outcome = await client.$transaction(async (tx: any) => {
    const now = new Date();
    const challenge = await tx.adminActionChallenge.findUnique({ where: { tokenHash: sha256(token) } });
    const challengeFailure = validateAdminChallenge(challenge, adminTelegramId, phrase, secondFactorCode, now);
    if (challengeFailure === "SECOND_FACTOR_INVALID" && challenge && challenge.adminTelegramId === adminTelegramId && !challenge.usedAt) {
      const attempts = (challenge.secondFactorAttempts ?? 0) + 1;
      await tx.adminActionChallenge.updateMany({
        where: { id: challenge.id, adminTelegramId, usedAt: null, expiresAt: { gt: now } },
        data: { secondFactorAttempts: { increment: 1 }, ...(attempts >= 5 ? { expiresAt: now } : {}) }
      });
    }
    if (challengeFailure === "SECOND_FACTOR_INVALID") return { failure: challengeFailure };
    if (challengeFailure) throw new Error(challengeFailure);
    if (!challenge) throw new Error("CONFIRMATION_INVALID");
    const payload = challenge.payload as any;
    const consumed = await tx.adminActionChallenge.updateMany({
      where: { id: challenge.id, adminTelegramId, usedAt: null, expiresAt: { gt: now } },
      data: { usedAt: now }
    });
    if (consumed.count !== 1) throw new Error("CONFIRMATION_INVALID");

    const model = adminWritableModel(payload.model);
    if (!adminStageOneOperationAllowed(model.name, payload.operation)) throw new Error("MODEL_READ_ONLY");
    const idField = idFieldFor(model);
    const delegate = delegateFor(tx, model.name);
    let before: any = null;
    let after: any = null;
    let recordId: string | null = payload.recordId ?? null;
    if (payload.operation === "create") {
      const data = parseAdminData(model, payload.data, "create");
      await validateAdminOwnershipConsistency(tx, model.name, data);
      await validateAdminJobConsistency(tx, model.name, data);
      validateAdminDomainValues(model.name, data);
      if (model.name === "Ship") {
        const unique = { playerId_planetId_shipType: {
          playerId: data.playerId, planetId: data.planetId, shipType: data.shipType
        } };
        before = await delegate.findUnique({ where: unique });
        if (before && before.quantity + data.quantity > 2147483647) throw new Error("ADMIN_SHIP_QUANTITY_OVERFLOW");
        after = await delegate.upsert({
          where: unique,
          create: data,
          update: { quantity: { increment: data.quantity } }
        });
      } else {
        after = await delegate.create({ data });
      }
      recordId = String(after[idField.name]);
    } else {
      before = await delegate.findUnique({ where: { [idField.name]: payload.recordId } });
      if (!before) throw new Error("RECORD_NOT_FOUND");
      if (payload.operation === "update") {
        const data = parseAdminData(model, payload.data, "update");
        await validateAdminOwnershipConsistency(tx, model.name, data, before);
        await validateAdminJobConsistency(tx, model.name, data, before);
        validateAdminDomainValues(model.name, data, before);
        after = await delegate.update({ where: { [idField.name]: payload.recordId }, data });
      } else if (payload.operation === "adjustQuantity") {
        if (model.name !== "Ship") throw new Error("MODEL_READ_ONLY");
        const adjustment = parseAdminShipAdjustment(payload.data);
        await validateAdminOwnershipConsistency(tx, model.name, {}, before);
        const next = before.quantity + adjustment.delta;
        if (next < 0) throw new Error("ADMIN_SHIP_QUANTITY_INSUFFICIENT");
        if (next > 2147483647) throw new Error("ADMIN_SHIP_QUANTITY_OVERFLOW");
        after = await delegate.update({
          where: { [idField.name]: payload.recordId },
          data: { quantity: { increment: adjustment.delta } }
        });
      } else if (payload.operation === "adjustResources") {
        if (model.name !== "Planet") throw new Error("MODEL_READ_ONLY");
        const adjustment = parseAdminResourceAdjustment(payload.data);
        // Un ajuste de saldo no modifica la titularidad. No bloquearlo por
        // metadatos de propiedad heredados; la autorización del registro ya se validó.
        const current = BigInt(before[adjustment.resource] ?? 0);
        const next = current + adjustment.delta;
        if (next < 0n) throw new Error("ADMIN_RESOURCE_BALANCE_INSUFFICIENT");
        if (next > 9223372036854775807n) throw new Error("ADMIN_RESOURCE_BALANCE_OVERFLOW");
        after = await delegate.update({
          where: { [idField.name]: payload.recordId },
          data: { [adjustment.resource]: { increment: adjustment.delta } }
        });
      } else if (payload.operation === "delete") {
        const protectionReason = adminDeleteProtectionReason(model.name);
        if (protectionReason) throw new Error("ADMIN_DELETE_REQUIRES_CASCADE_REVIEW");
        await validateAdminOwnershipConsistency(tx, model.name, {}, before);
        validateAdminDomainValues(model.name, {}, before);
        await delegate.delete({ where: { [idField.name]: payload.recordId } });
      } else {
        throw new Error("INVALID_ADMIN_OPERATION");
      }
    }
    await tx.adminAuditLog.create({
      data: {
        adminTelegramId,
        operation: payload.operation,
        modelName: model.name,
        recordId,
        reason: payload.reason,
        beforeData: before === null ? Prisma.DbNull : adminSafe(before),
        afterData: after === null ? Prisma.DbNull : adminSafe(after)
      }
    });
    return { operation: payload.operation, model: model.name, recordId, record: after ? adminSafe(after) : null };
  }, { isolationLevel: Prisma.TransactionIsolationLevel.Serializable, timeout: 15000 });
  if (outcome && "failure" in outcome) throw new Error(outcome.failure);
  return outcome;
}

export function requireAdmin(req: AuthenticatedRequest, res: Response, next: NextFunction) {
  const configured = (process.env.ADMIN_TELEGRAM_IDS ?? "").split(",").map(value => value.trim()).filter(Boolean);
  if (configured.length === 0) return res.status(503).json({ error: "La lista de administradores no está configurada en el servidor." });
  const telegramId = String(req.telegramUser?.id ?? "");
  if (!telegramId || !configured.includes(telegramId)) return res.status(403).json({ error: "Acceso reservado a administradores." });
  next();
}

adminRouter.use(requireTelegram, requireAdmin, (_req, res, next) => {
  res.setHeader("Cache-Control", "no-store, private");
  res.setHeader("Pragma", "no-cache");
  next();
});

adminRouter.get("/session", (req: AuthenticatedRequest, res) => {
  res.json({ authenticated: true, administrator: true, telegramId: String(req.telegramUser!.id) });
});

adminRouter.get("/overview", async (_req, res) => {
  try {
    // The initial console view only needs the commander count. Counting every
    // Prisma model here fans out dozens of full-table COUNT queries before the
    // administrator has even selected a module.
    const playerCount = await prisma.player.count();
    res.json({ counts: { Player: playerCount } });
  } catch (error) {
    console.error("Admin overview failed:", error);
    res.status(503).json({ error: "No se pudo cargar el resumen administrativo." });
  }
});

adminRouter.get("/players", async (req, res) => {
  try {
    const { limit, offset } = parseAdminPagination(req.query.limit, req.query.offset);
    const [players, total] = await Promise.all([
      prisma.player.findMany({
        orderBy: [{ createdAt: "asc" }, { id: "asc" }],
        skip: offset,
        take: limit,
        select: { id: true, commanderName: true, telegramId: true, createdAt: true, mainPlanet: { select: { id: true, name: true } } }
      }),
      prisma.player.count()
    ]);
    res.json({ players: adminSafe(players), total, limit, offset });
  } catch (error) {
    console.error("Admin player list failed:", error);
    res.status(503).json({ error: "No se pudo cargar la lista de comandantes." });
  }
});

adminRouter.get("/players/:id/modules/:module", async (req, res) => {
  try {
    const playerId = req.params.id;
    const player = await prisma.player.findUnique({ where: { id: playerId }, select: { id: true } });
    if (!player) return res.status(404).json({ error: "Comandante no encontrado." });
    const moduleName = req.params.module;
    if (moduleName === "activity") {
      let range: { start: Date; end: Date };
      try { range = parseArgentinaAdminDay(req.query.date); }
      catch { return res.status(400).json({ error: "Indicá una fecha válida con formato AAAA-MM-DD." }); }
      const { limit: activityLimit, offset: requestedOffset } = parseAdminPagination(req.query.limit, req.query.offset, 40, 100);
      const activityOffset = Math.min(requestedOffset, 10000);
      // Fetch at most the first N candidates from each event stream; merging
      // those prefixes is sufficient to produce the requested global page.
      const candidateLimit = activityOffset + activityLimit;
      const ownedPlanet = { OR: [{ ownerId: playerId }, { mainOwnerId: playerId }] };
      const ownedPlanetsForAudit = await prisma.planet.findMany({ where: ownedPlanet, select: { id: true } });
      const ownedPlanetIds = new Set(ownedPlanetsForAudit.map(planet => planet.id));
      const auditDay = { createdAt: { gte: range.start, lt: range.end } };
      // First resolve only historical Planet audit rows that identify this
      // player's ownership. Avoid loading every administrator audit entry
      // created by every administrator on the selected day into Node.
      const historicalPlanetAudits = await prisma.adminAuditLog.findMany({
        where: {
          // Ownership can have changed long before the selected activity day.
          // Resolve the player's complete historical planet set, not only
          // planets whose ownership changed on the day being inspected.
          modelName: "Planet",
          OR: [
            { beforeData: { path: ["ownerId"], equals: playerId } },
            { beforeData: { path: ["mainOwnerId"], equals: playerId } },
            { afterData: { path: ["ownerId"], equals: playerId } },
            { afterData: { path: ["mainOwnerId"], equals: playerId } }
          ]
        },
        select: { modelName: true, beforeData: true, afterData: true }
      });
      const historicalPlanetIds = adminAuditPlanetIdsForPlayer(historicalPlanetAudits, playerId, ownedPlanetIds);
      const auditCandidatesWhere = buildAdminAuditCandidatesWhere(playerId, historicalPlanetIds, auditDay);
      const [battles, constructionsStarted, constructionsCompleted, researchStarted, researchCompleted, missionsDeparted, missionsDiscovered, systems, planets, movementsDeparted, movementsArrived, grants, auditCandidates] = await Promise.all([
        prisma.battleReport.findMany({ where: { createdAt: { gte: range.start, lt: range.end }, OR: [{ attackerPlayerId: playerId }, { defenderPlayerId: playerId }] }, orderBy: [{ createdAt: "asc" }, { id: "asc" }], take: candidateLimit }),
        prisma.constructionJob.findMany({ where: { startedAt: { gte: range.start, lt: range.end }, planet: ownedPlanet }, include: { planet: { select: { id: true, name: true } } }, orderBy: [{ startedAt: "asc" }, { id: "asc" }], take: candidateLimit }),
        prisma.constructionJob.findMany({ where: { completesAt: { gte: range.start, lt: range.end }, planet: ownedPlanet }, include: { planet: { select: { id: true, name: true } } }, orderBy: [{ completesAt: "asc" }, { id: "asc" }], take: candidateLimit }),
        prisma.researchJob.findMany({ where: { playerId, startedAt: { gte: range.start, lt: range.end } }, include: { planet: { select: { id: true, name: true } } }, orderBy: [{ startedAt: "asc" }, { id: "asc" }], take: candidateLimit }),
        prisma.researchJob.findMany({ where: { playerId, completesAt: { gte: range.start, lt: range.end } }, include: { planet: { select: { id: true, name: true } } }, orderBy: [{ completesAt: "asc" }, { id: "asc" }], take: candidateLimit }),
        prisma.fleetMission.findMany({ where: { playerId, departedAt: { gte: range.start, lt: range.end } }, include: { originPlanet: { select: { name: true } }, targetSystem: { select: { name: true } }, targetPlanet: { select: { name: true } } }, orderBy: [{ departedAt: "asc" }, { id: "asc" }], take: candidateLimit }),
        prisma.fleetMission.findMany({ where: { playerId, discoveredAt: { gte: range.start, lt: range.end } }, include: { originPlanet: { select: { name: true } }, targetSystem: { select: { name: true } }, targetPlanet: { select: { name: true } } }, orderBy: [{ discoveredAt: "asc" }, { id: "asc" }], take: candidateLimit }),
        prisma.systemDiscovery.findMany({ where: { playerId, discoveredAt: { gte: range.start, lt: range.end } }, include: { system: { select: { name: true } } }, orderBy: [{ discoveredAt: "asc" }, { id: "asc" }], take: candidateLimit }),
        prisma.planetDiscovery.findMany({ where: { playerId, discoveredAt: { gte: range.start, lt: range.end } }, include: { planet: { select: { name: true } } }, orderBy: [{ discoveredAt: "asc" }, { id: "asc" }], take: candidateLimit }),
        prisma.fleetMovement.findMany({ where: { playerId, departedAt: { gte: range.start, lt: range.end } }, include: { originPlanet: { select: { name: true } }, targetPlanet: { select: { name: true } } }, orderBy: [{ departedAt: "asc" }, { id: "asc" }], take: candidateLimit }),
        prisma.fleetMovement.findMany({ where: { playerId, arrivesAt: { gte: range.start, lt: range.end } }, include: { originPlanet: { select: { name: true } }, targetPlanet: { select: { name: true } } }, orderBy: [{ arrivesAt: "asc" }, { id: "asc" }], take: candidateLimit }),
        prisma.testGrant.findMany({ where: { playerId, grantedAt: { gte: range.start, lt: range.end } }, orderBy: [{ grantedAt: "asc" }, { id: "asc" }], take: candidateLimit }),
        prisma.adminAuditLog.findMany({
          where: auditCandidatesWhere,
          orderBy: [{ createdAt: "asc" }, { id: "asc" }],
          take: candidateLimit
        })
      ]);
      // Include every same-day ownership change for the player's historical
      // planets before classifying audit rows. Otherwise a page could miss the
      // second simultaneous transfer and incorrectly present a certain owner.
      const sameDayPlanetOwnershipAudits = historicalPlanetIds.size
        ? await prisma.adminAuditLog.findMany({
            where: {
              modelName: "Planet",
              recordId: { in: [...historicalPlanetIds] },
              createdAt: auditDay.createdAt
            },
            select: { id: true, modelName: true, recordId: true, beforeData: true, afterData: true, createdAt: true }
          })
        : [];
      const auditRowsById = new Map([...auditCandidates, ...sameDayPlanetOwnershipAudits].map(entry => [entry.id, entry]));
      const auditRowsForClassification = [...auditRowsById.values()];
      const ambiguousAuditIds = adminAuditAmbiguousOwnershipEntries(auditRowsForClassification);
      // The Prisma OR predicate mirrors adminAuditRecordBelongsToPlayer exactly;
      // keeping the bounded, ordered result avoids filtering away rows after take.
      const audits = auditCandidates;
      const events = [
        ...battles.map(x => ({ id: "battle:" + x.id, at: x.createdAt, type: "combate", title: "Informe de combate", detail: x.outcome, recordId: x.id })),
        ...constructionsStarted.map(x => ({ id: "construction-start:" + x.id, at: x.startedAt, type: "construcción", title: "Construcción iniciada", detail: x.buildingType + " · " + (x.planet?.name || x.planetId), recordId: x.id })),
        ...constructionsCompleted.map(x => ({ id: "construction-end:" + x.id, at: x.completesAt, type: "construcción", title: "Finalización programada de construcción", detail: x.buildingType + " · " + (x.planet?.name || x.planetId), recordId: x.id })),
        ...researchStarted.map(x => ({ id: "research-start:" + x.id, at: x.startedAt, type: "investigación", title: "Investigación iniciada", detail: x.technologyId + " · " + (x.planet?.name || x.planetId), recordId: x.id })),
        ...researchCompleted.map(x => ({ id: "research-end:" + x.id, at: x.completesAt, type: "investigación", title: "Finalización programada de investigación", detail: x.technologyId + " · " + (x.planet?.name || x.planetId), recordId: x.id })),
        ...missionsDeparted.map(x => ({ id: "mission-depart:" + x.id, at: x.departedAt, type: "expedición", title: "Expedición despachada", detail: x.shipType + " × " + x.quantity + " · " + (x.originPlanet?.name || "—") + " → " + (x.targetPlanet?.name || x.targetSystem?.name || "—"), recordId: x.id })),
        ...missionsDiscovered.filter(x => x.discoveredAt).map(x => ({ id: "mission-discovery:" + x.id, at: x.discoveredAt!, type: "exploración", title: "Descubrimiento durante expedición", detail: x.targetPlanet?.name || x.targetSystem?.name || "Destino explorado", recordId: x.id })),
        ...systems.map(x => ({ id: "system:" + x.id, at: x.discoveredAt, type: "exploración", title: "Sistema descubierto", detail: x.system?.name || x.systemId, recordId: x.id })),
        ...planets.map(x => ({ id: "planet:" + x.id, at: x.discoveredAt, type: "exploración", title: "Planeta descubierto", detail: x.planet?.name || x.planetId, recordId: x.id })),
        ...movementsDeparted.map(x => ({ id: "movement-depart:" + x.id, at: x.departedAt, type: "flota", title: "Movimiento iniciado", detail: (x.originPlanet?.name || "—") + " → " + (x.targetPlanet?.name || "—") + " · " + x.missionType, recordId: x.id })),
        ...movementsArrived.map(x => ({ id: "movement-arrive:" + x.id, at: x.arrivesAt, type: "flota", title: "Llegada programada de flota", detail: (x.originPlanet?.name || "—") + " → " + (x.targetPlanet?.name || "—") + " · " + x.missionType, recordId: x.id })),
        ...grants.map(x => ({ id: "grant:" + x.id, at: x.grantedAt, type: "administración", title: "Bonificación de prueba otorgada", detail: x.id, recordId: x.id })),
        ...audits.map(x => {
          const ambiguous = ambiguousAuditIds.has(x.id);
          return {
            id: "audit:" + x.id,
            at: x.createdAt,
            type: "administración",
            title: ambiguous ? "Atribución histórica incierta · " + x.modelName : x.operation + " · " + x.modelName,
            detail: ambiguous ? "Se detectaron cambios simultáneos de propiedad; no se puede asegurar a qué comandante corresponde este registro." : x.reason,
            recordId: x.id,
            ambiguous
          };
        })
      ];
      const [
        battleTotal, constructionStartedTotal, constructionCompletedTotal,
        researchStartedTotal, researchCompletedTotal, missionDepartedTotal,
        missionDiscoveredTotal, systemTotal, planetTotal, movementDepartedTotal,
        movementArrivedTotal, grantTotal, auditTotal
      ] = await Promise.all([
        prisma.battleReport.count({ where: { createdAt: { gte: range.start, lt: range.end }, OR: [{ attackerPlayerId: playerId }, { defenderPlayerId: playerId }] } }),
        prisma.constructionJob.count({ where: { startedAt: { gte: range.start, lt: range.end }, planet: ownedPlanet } }),
        prisma.constructionJob.count({ where: { completesAt: { gte: range.start, lt: range.end }, planet: ownedPlanet } }),
        prisma.researchJob.count({ where: { playerId, startedAt: { gte: range.start, lt: range.end } } }),
        prisma.researchJob.count({ where: { playerId, completesAt: { gte: range.start, lt: range.end } } }),
        prisma.fleetMission.count({ where: { playerId, departedAt: { gte: range.start, lt: range.end } } }),
        prisma.fleetMission.count({ where: { playerId, discoveredAt: { gte: range.start, lt: range.end } } }),
        prisma.systemDiscovery.count({ where: { playerId, discoveredAt: { gte: range.start, lt: range.end } } }),
        prisma.planetDiscovery.count({ where: { playerId, discoveredAt: { gte: range.start, lt: range.end } } }),
        prisma.fleetMovement.count({ where: { playerId, departedAt: { gte: range.start, lt: range.end } } }),
        prisma.fleetMovement.count({ where: { playerId, arrivesAt: { gte: range.start, lt: range.end } } }),
        prisma.testGrant.count({ where: { playerId, grantedAt: { gte: range.start, lt: range.end } } }),
        prisma.adminAuditLog.count({ where: auditCandidatesWhere })
      ]);
      const total = battleTotal + constructionStartedTotal + constructionCompletedTotal +
        researchStartedTotal + researchCompletedTotal + missionDepartedTotal + missionDiscoveredTotal +
        systemTotal + planetTotal + movementDepartedTotal + movementArrivedTotal + grantTotal + auditTotal;
      const page = paginateAdminActivityEvents(events, activityLimit, activityOffset);
      return res.json({ date: req.query.date, timezone: "America/Argentina/Buenos_Aires", start: range.start.toISOString(), end: range.end.toISOString(), events: adminSafe(page.events), total, limit: page.limit, offset: page.offset });
    }
    const { limit, offset } = parseAdminPagination(req.query.limit, req.query.offset, 40, 100);
    const boundedSkip = Math.min(offset, 100000);
    let records: any[] = [];
    let total = 0;
    let availablePlanets: any[] = [];
    const planetWhere = { OR: [{ ownerId: playerId }, { mainOwnerId: playerId }] };
    if (moduleName === "materials" || moduleName === "planets") {
      const [items, count] = await Promise.all([
        prisma.planet.findMany({ where: planetWhere, orderBy: [{ createdAt: "asc" }, { id: "asc" }], skip: boundedSkip, take: limit, select: moduleName === "materials"
          ? { id: true, name: true, isMainPlanet: true, iron: true, titanium: true, uranium: true, crystal: true, fuel: true, food: true, credits: true, energy: true, population: true, workers: true }
          : { id: true, name: true, planetType: true, size: true, isMainPlanet: true, habitability: true, createdAt: true } }),
        prisma.planet.count({ where: planetWhere })
      ]);
      records = items; total = count;
    } else if (moduleName === "fleet") {
      const [items, count, planetOptions] = await Promise.all([
        prisma.ship.findMany({ where: { playerId }, include: { planet: { select: { id: true, name: true } } }, orderBy: [{ planetId: "asc" }, { shipType: "asc" }], skip: boundedSkip, take: limit }),
        prisma.ship.count({ where: { playerId } }),
        prisma.planet.findMany({ where: { OR: [{ ownerId: playerId }, { mainOwnerId: playerId }] }, select: { id: true, name: true, isMainPlanet: true }, orderBy: [{ isMainPlanet: "desc" }, { name: "asc" }] })
      ]); records = items; total = count; availablePlanets = planetOptions;
    } else if (moduleName === "technologies") {
      const [items, count] = await Promise.all([
        prisma.researchProgress.findMany({ where: { playerId }, orderBy: [{ technologyId: "asc" }, { id: "asc" }], skip: boundedSkip, take: limit }),
        prisma.researchProgress.count({ where: { playerId } })
      ]); records = items; total = count;
    } else if (moduleName === "construction") {
      const [items, count] = await Promise.all([
        prisma.constructionJob.findMany({ where: { planet: planetWhere }, include: { planet: { select: { id: true, name: true } } }, orderBy: [{ startedAt: "desc" }, { id: "desc" }], skip: boundedSkip, take: limit }),
        prisma.constructionJob.count({ where: { planet: planetWhere } })
      ]); records = items; total = count;
    } else if (moduleName === "exploration") {
      const missionsPage = parseAdminPagination(req.query.limit, req.query.missionsOffset, 40, 100);
      const systemsPage = parseAdminPagination(req.query.limit, req.query.systemsOffset, 40, 100);
      const planetsPage = parseAdminPagination(req.query.limit, req.query.planetsOffset, 40, 100);
      const [missions, missionCount, discoveries, discoveryCount, planetDiscoveries, planetDiscoveryCount] = await Promise.all([
        prisma.fleetMission.findMany({ where: { playerId }, orderBy: [{ departedAt: "desc" }, { id: "desc" }], skip: missionsPage.offset, take: missionsPage.limit, include: { originPlanet: { select: { name: true } }, targetSystem: { select: { name: true } }, targetPlanet: { select: { name: true } } } }),
        prisma.fleetMission.count({ where: { playerId } }),
        prisma.systemDiscovery.findMany({ where: { playerId }, orderBy: [{ discoveredAt: "desc" }, { id: "desc" }], skip: systemsPage.offset, take: systemsPage.limit, include: { system: { select: { name: true } } } }),
        prisma.systemDiscovery.count({ where: { playerId } }),
        prisma.planetDiscovery.findMany({ where: { playerId }, orderBy: [{ discoveredAt: "desc" }, { id: "desc" }], skip: planetsPage.offset, take: planetsPage.limit, include: { planet: { select: { name: true, planetType: true } } } }),
        prisma.planetDiscovery.count({ where: { playerId } })
      ]);
      records = [{
        missions, missionTotal: missionCount, missionOffset: missionsPage.offset,
        discoveries, discoveryTotal: discoveryCount, discoveryOffset: systemsPage.offset,
        planetDiscoveries, planetDiscoveryTotal: planetDiscoveryCount, planetDiscoveryOffset: planetsPage.offset,
        limit
      }];
      total = missionCount + discoveryCount + planetDiscoveryCount;
    } else if (moduleName === "combat") {
      const where = { OR: [{ attackerPlayerId: playerId }, { defenderPlayerId: playerId }] };
      const [items, count] = await Promise.all([
        prisma.battleReport.findMany({ where, orderBy: [{ createdAt: "desc" }, { id: "desc" }], skip: boundedSkip, take: limit }),
        prisma.battleReport.count({ where })
      ]); records = items; total = count;
    } else {
      return res.status(404).json({ error: "Módulo administrativo no disponible." });
    }
    return res.json({ module: moduleName, records: adminSafe(records), total, limit, offset: boundedSkip, ...(moduleName === "fleet" ? { availablePlanets: adminSafe(availablePlanets) } : {}) });
  } catch (error) {
    console.error("Admin player module failed:", error);
    res.status(503).json({ error: "No se pudo cargar el módulo solicitado." });
  }
});


adminRouter.get("/players/:id/snapshot", async (req, res) => {
  try {
    const player = await prisma.player.findUnique({
      where: { id: req.params.id },
      include: {
        mainPlanet: { include: { buildings: true, ships: true, constructionJobs: true, researchJobs: true } },
        ownedPlanets: { include: { buildings: true, ships: true, constructionJobs: true, researchJobs: true } },
        researchProgress: true, researchJobs: true,
        seasonStandings: { include: { season: true } },
        ships: { include: { planet: { select: { id: true, name: true } } } },
        fleetMissions: { include: { originPlanet: { select: { id: true, name: true } }, targetSystem: true, targetPlanet: true } },
        discoveries: { include: { system: true } },
        planetDiscoveries: { include: { planet: { select: { id: true, name: true, planetType: true } } } },
        testGrants: true,
        fleetMovements: { include: { originPlanet: { select: { id: true, name: true } }, targetPlanet: { select: { id: true, name: true } } } },
        hyperlanes: { include: { fromSystem: true, toSystem: true } }
      }
    });
    if (!player) return res.status(404).json({ error: "Comandante no encontrado." });
    const battleReportWhere = { OR: [{ attackerPlayerId: player.id }, { defenderPlayerId: player.id }] };
    const [battleReports, battleReportTotal] = await Promise.all([
      prisma.battleReport.findMany({
        where: battleReportWhere,
        orderBy: [{ createdAt: "desc" }, { id: "desc" }],
        take: 200
      }),
      prisma.battleReport.count({ where: battleReportWhere })
    ]);
    res.json({
      player: adminSafe(player),
      battleReports: adminSafe(battleReports),
      battleReportTotal,
      battleReportsTruncated: battleReportTotal > battleReports.length
    });
  } catch (error) {
    console.error("Admin player snapshot failed:", error);
    res.status(503).json({ error: "No se pudo cargar la partida completa." });
  }
});

adminRouter.get("/models", (_req, res) => {
  const models = modelDefinitions.filter(model => !INTERNAL_MODELS.has(model.name)).map(model => ({
    name: model.name,
    writable: false,
    readOnlyReason: model.name === "Planet" ? "Los recursos se ajustan por cantidades desde el módulo Materiales; el editor de registros es de solo lectura." : model.name === "Ship" ? "Las naves se entregan y retiran desde el módulo Naves; el editor genérico es de solo lectura." : "En esta etapa solo se habilitan ajustes de recursos y naves.",
    idField: idFieldFor(model).name,
    fields: model.fields.filter((field: any) => !SENSITIVE_FIELD.test(field.name) && (field.kind === "scalar" || field.kind === "enum")).map((field: any) => ({
      name: field.name,
      type: field.type,
      kind: field.kind,
      required: field.isRequired,
      list: field.isList,
      id: field.isId,
      enumValues: field.kind === "enum" ? dmmf.datamodel.enums.find((item: any) => item.name === field.type)?.values.map((item: any) => item.name) ?? [] : []
    }))
  }));
  res.json({ models });
});

adminRouter.get("/models/:model/records", async (req, res) => {
  try {
    const model = adminModel(req.params.model);
    const idField = idFieldFor(model);
    const { limit: take, offset: skip } = parseAdminPagination(req.query.take, req.query.skip, 40, 100);
    const boundedSkip = Math.min(skip, 100000);
    const delegate = delegateFor(prisma, model.name);
    const [records, count] = await Promise.all([
      delegate.findMany({ orderBy: { [idField.name]: "asc" }, take, skip: boundedSkip }),
      delegate.count()
    ]);
    res.json({ records: adminSafe(records), count, take, skip: boundedSkip });
  } catch (error) {
    if (error instanceof Error && error.message === "MODEL_NOT_AVAILABLE") return res.status(404).json({ error: "Modelo no disponible." });
    console.error("Admin records failed:", error);
    res.status(503).json({ error: "No se pudieron cargar los registros." });
  }
});

adminRouter.get("/audit", async (req, res) => {
  try {
    const { limit, offset } = parseAdminPagination(req.query.limit, req.query.offset);
    const { where, date } = buildAdminAuditDateWhere(req.query.date);
    const [records, total] = await Promise.all([
      prisma.adminAuditLog.findMany({ where, orderBy: [{ createdAt: "desc" }, { id: "desc" }], skip: offset, take: limit }),
      prisma.adminAuditLog.count({ where })
    ]);
    res.json({ records: adminSafe(records), total, limit, offset, date, timezone: "America/Argentina/Buenos_Aires" });
  } catch (error) {
    if (error instanceof Error && error.message === "INVALID_ACTIVITY_DATE") {
      return res.status(400).json({ error: "Fecha inválida. Elegí un día válido." });
    }
    console.error("Admin audit failed:", error);
    res.status(503).json({ error: "No se pudo cargar la auditoría." });
  }
});

adminRouter.post("/prepare", async (req: AuthenticatedRequest, res) => {
  try {
    const operation = req.body?.operation;
    const modelName = req.body?.model;
    const reason = typeof req.body?.reason === "string" ? req.body.reason.trim() : "";
    if (!["create", "update", "delete", "adjustResources", "adjustQuantity"].includes(operation)) return res.status(400).json({ error: "Operación administrativa inválida." });
    if (reason.length < 8 || reason.length > 300) return res.status(400).json({ error: "Explicá el motivo de la operación (8 a 300 caracteres)." });
    const model = adminWritableModel(modelName);
    if (!adminStageOneOperationAllowed(model.name, operation)) return res.status(409).json({ error: "En esta etapa los recursos y las naves se ajustan por cantidades desde sus módulos." });
    if (operation === "delete" && adminDeleteProtectionReason(model.name)) {
      return res.status(409).json({ error: "La eliminación puede afectar registros relacionados. No está permitida desde el editor genérico." });
    }
    const idField = idFieldFor(model);
    const recordId = typeof req.body?.recordId === "string" ? req.body.recordId : null;
    let data: any = null;
    if (operation === "create" || operation === "update" || operation === "adjustResources" || operation === "adjustQuantity") {
      if (!req.body?.data || typeof req.body.data !== "object" || Array.isArray(req.body.data)) return res.status(400).json({ error: "Los datos deben ser un objeto JSON." });
      if (operation === "adjustResources") {
        if (model.name !== "Planet") return res.status(409).json({ error: "Los ajustes de cantidades solo están disponibles para recursos planetarios." });
        parseAdminResourceAdjustment(req.body.data);
      } else if (operation === "adjustQuantity") {
        if (model.name !== "Ship") return res.status(409).json({ error: "El ajuste de cantidades solo está disponible para naves." });
        parseAdminShipAdjustment(req.body.data);
      } else {
        parseAdminData(model, req.body.data, operation);
      }
      data = req.body.data;
    }
    if (operation !== "create") {
      if (!recordId) return res.status(400).json({ error: "Falta el identificador del registro." });
      const current = await delegateFor(prisma, model.name).findUnique({ where: { [idField.name]: recordId } });
      if (!current) return res.status(404).json({ error: "El registro ya no existe." });
    }
    const payload = { operation, model: model.name, recordId, data, reason };
    const payloadJson = canonicalJson(payload);
    const botToken = process.env.TELEGRAM_BOT_TOKEN;
    if (!botToken) return res.status(503).json({ error: "No se puede enviar el código de seguridad: falta configurar el bot de Telegram." });
    const secondFactorCode = randomBytes(6).toString("hex");
    const token = randomBytes(32).toString("hex");
    const expiresAt = new Date(Date.now() + 5 * 60 * 1000);
    const adminTelegramId = String(req.telegramUser!.id);
    // Conteo e inserción serializables: evita que solicitudes simultáneas superen el límite.
    const rateWindowStart = new Date(Date.now() - 10 * 60 * 1000);
    const rateLimitedCreation = await prisma.$transaction(async tx => {
      const recentChallenges = await tx.adminActionChallenge.count({
        where: { adminTelegramId, createdAt: { gt: rateWindowStart } }
      });
      if (recentChallenges >= 3) return { limited: true as const };
      const created = await tx.adminActionChallenge.create({
        data: {
          adminTelegramId,
          tokenHash: sha256(token),
          actionHash: sha256(payloadJson),
          payload: payload as any,
          expiresAt,
          secondFactorCodeHash: sha256(secondFactorCode),
          secondFactorExpiresAt: expiresAt
        }
      });
      return { limited: false as const, created };
    }, { isolationLevel: Prisma.TransactionIsolationLevel.Serializable, timeout: 10000 });
    if (rateLimitedCreation.limited) {
      return res.status(429).json({ error: "Se alcanzó el límite de 3 códigos de seguridad cada 10 minutos. Esperá antes de volver a intentarlo." });
    }
    const created = rateLimitedCreation.created;
    try {
      const telegramResponse = await fetch("https://api.telegram.org/bot" + botToken + "/sendMessage", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ chat_id: adminTelegramId, text: buildAdminAuthorizationMessage(operation, model.name, recordId, reason, secondFactorCode) }),
        signal: AbortSignal.timeout(8000)
      });
      const telegramResult = await telegramResponse.json() as { ok?: boolean };
      if (!telegramResponse.ok || !telegramResult.ok) throw new Error("TELEGRAM_DELIVERY_FAILED");
    } catch {
      await prisma.adminActionChallenge.delete({ where: { id: created.id } }).catch(() => undefined);
      return res.status(503).json({ error: "Telegram no pudo entregar el código. La operación fue cancelada y no se aplicaron cambios." });
    }
    res.json({ challenge: token, expiresAt: expiresAt.toISOString(), operation, model: model.name, recordId });
  } catch (error) {
    if ((error as any)?.code === "P2034") {
      return res.status(429).json({ error: "Otra solicitud de código se procesó al mismo tiempo. Esperá un momento antes de volver a intentarlo." });
    }
    if (error instanceof Error && error.message === "MODEL_NOT_AVAILABLE") {
      return res.status(404).json({ error: "Modelo no disponible." });
    }
    if (error instanceof Error && error.message === "MODEL_READ_ONLY") return res.status(409).json({ error: ADMIN_READ_ONLY_REASON });
    console.error("Admin action preparation failed:", error);
    res.status(400).json({ error: adminPrepareErrorMessage(error) });
  }
});

adminRouter.post("/execute", async (req: AuthenticatedRequest, res) => {
  const token = typeof req.body?.challenge === "string" ? req.body.challenge : "";
  const phrase = typeof req.body?.confirmation === "string" ? req.body.confirmation : "";
  const secondFactorCode = typeof req.body?.secondFactorCode === "string" ? req.body.secondFactorCode.trim().toLowerCase() : "";
  if (!/^[a-f0-9]{64}$/.test(token)) return res.status(400).json({ error: "Confirmación inválida o vencida." });
  try {
    const result = await executeAdminAction(prisma, token, String(req.telegramUser!.id), phrase, secondFactorCode);
    res.json({ success: true, ...result });
  } catch (error) {
    const message = error instanceof Error ? error.message : "";
    if (message === "CONFIRMATION_INVALID") return res.status(409).json({ error: "La confirmación venció, ya fue usada o no corresponde a esta cuenta." });
    if (message === "CONFIRMATION_PHRASE") return res.status(400).json({ error: "La frase de confirmación no coincide." });
    if (message === "SECOND_FACTOR_INVALID") return res.status(401).json({ error: "El código de Telegram es incorrecto o venció. Prepará una nueva operación." });
    if (message === "RECORD_NOT_FOUND") return res.status(404).json({ error: "El registro ya no existe." });
    if (message === "MODEL_READ_ONLY") return res.status(409).json({ error: ADMIN_READ_ONLY_REASON });
    if (message === "ADMIN_DELETE_REQUIRES_CASCADE_REVIEW") return res.status(409).json({ error: "La eliminación puede afectar registros relacionados. No está permitida desde el editor genérico." });
    if (message === "ADMIN_RESOURCE_BALANCE_INSUFFICIENT") return res.status(409).json({ error: "El planeta no tiene saldo suficiente para retirar esa cantidad. No se aplicaron cambios." });
    if (message === "ADMIN_RESOURCE_BALANCE_OVERFLOW") return res.status(409).json({ error: "El saldo resultante supera el límite admitido. No se aplicaron cambios." });
    if (message === "ADMIN_SHIP_QUANTITY_INSUFFICIENT") return res.status(409).json({ error: "No hay suficientes naves de ese tipo para retirar esa cantidad. No se aplicaron cambios." });
    if (message === "ADMIN_SHIP_QUANTITY_OVERFLOW") return res.status(409).json({ error: "La cantidad resultante supera el límite admitido. No se aplicaron cambios." });
    if (message === "La cantidad de naves supera el máximo admitido.") return res.status(400).json({ error: "La cantidad de naves supera el máximo admitido." });
    console.error("Admin action failed:", error);
    res.status(400).json({ error: "La operación no pudo completarse. No se aplicaron cambios." });
  }
});

export const adminConsoleHtml = String.raw`<!doctype html>
<html lang="es"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1,viewport-fit=cover">
<meta name="theme-color" content="#081326"><script src="https://telegram.org/js/telegram-web-app.js?65"></script>
<title>Imperio Galáctico · Consola administrativa</title>
<style>
:root{color-scheme:dark;background:#07101f;color:#edf4ff;font:14px system-ui}*{box-sizing:border-box}body{margin:0;background:radial-gradient(ellipse at top,#1a3559,#07101f 65%);min-height:100vh}.wrap{max-width:1100px;margin:auto;padding:16px 14px 50px}.top{display:flex;justify-content:space-between;align-items:center;gap:12px;margin:5px 0 18px}.top h1{font-size:20px;margin:0}.muted{color:#91a8c8;font-size:11px}.panel{background:#101e34;border:1px solid #2a4262;border-radius:14px;padding:14px;margin:12px 0}.stats{display:grid;grid-template-columns:repeat(auto-fit,minmax(125px,1fr));gap:8px}.stat{background:#0a172a;border:1px solid #2a4262;border-radius:10px;padding:10px}.stat b{display:block;font-size:18px}.stat small{color:#9bb2d0}.controls{display:grid;grid-template-columns:1fr 1fr;gap:9px}.controls label{display:grid;gap:5px;color:#a9bdd8;font-size:11px}select,input,textarea{width:100%;background:#091528;color:#eaf3ff;border:1px solid #344f70;border-radius:8px;padding:10px;font:inherit}textarea{min-height:280px;font:12px/1.5 ui-monospace,monospace;resize:vertical}.buttons{display:flex;flex-wrap:wrap;gap:8px;margin-top:10px}button{border:1px solid #456b99;background:#1d4268;color:#fff;border-radius:9px;padding:10px 13px;font-weight:700}button.danger{background:#60293a;border-color:#a64d67}button.secondary{background:#172944;border-color:#385273}.split{display:grid;grid-template-columns:minmax(220px,.8fr) minmax(0,1.2fr);gap:12px}.records{max-height:390px;overflow:auto;display:grid;gap:6px}.record{background:#0a172a;border:1px solid #2a4262;border-radius:8px;padding:9px;text-align:left;overflow-wrap:anywhere;font-size:11px}.record.active{border-color:#72d7f5}.status{padding:10px;border-radius:9px;background:#0b1729;color:#b9d3ef;margin:10px 0;white-space:pre-wrap}.audit{font-size:11px;border-bottom:1px solid #2a4262;padding:8px 0;overflow-wrap:anywhere}.snapshot-view{display:grid;gap:10px}.module-grid{display:grid;grid-template-columns:repeat(auto-fit,minmax(120px,1fr));gap:8px;margin:10px 0}.module-grid button.active{border-color:#72d7f5;background:#24577c}.module-record{background:#0a172a;border:1px solid #2a4262;border-radius:9px;padding:9px;margin:6px 0;overflow-wrap:anywhere}.module-record small{color:#91a8c8}.module-record b{display:block;margin-bottom:4px}.module-empty{color:#91a8c8;padding:10px}.snap-grid{display:grid;grid-template-columns:repeat(auto-fit,minmax(125px,1fr));gap:8px}.snap-card{background:#0a172a;border:1px solid #2a4262;border-radius:10px;padding:10px;min-width:0}.snap-card b{display:block;font-size:15px;overflow-wrap:anywhere}.snap-card small,.snap-muted{color:#91a8c8;font-size:11px}.snap-section{background:#0a172a;border:1px solid #2a4262;border-radius:10px;padding:10px}.snap-section summary{cursor:pointer;font-weight:700;color:#dcecff}.snap-table{width:100%;border-collapse:collapse;font-size:11px;margin-top:8px}.snap-table td,.snap-table th{text-align:left;padding:6px;border-bottom:1px solid #263d5a;overflow-wrap:anywhere}.snap-table th{color:#91a8c8}.snap-empty{color:#91a8c8;font-size:11px;padding:8px 0}.hidden{display:none!important}@media(max-width:680px){.split,.controls{grid-template-columns:1fr}.wrap{padding:10px}.top h1{font-size:17px}}
</style></head><body><main class="wrap">
<header class="top"><div><div class="muted">IMPERIO GALÁCTICO · CONTROL CENTRAL</div><h1>Consola administrativa</h1></div><a href="/" style="color:#8edff5">Volver al juego ↗</a></header>
<div id="status" class="status">Verificando credenciales de administrador…</div>
<section id="workspace" class="hidden">
<div id="stats" class="stats"></div>
<section class="panel"><h2 style="font-size:15px;margin:0 0 10px">Partidas de los comandantes</h2><div class="controls"><label>Jugador<select id="player-select"></select></label><label>Actividad del día<input id="activity-date" type="date"></label></div><div class="buttons"><button class="secondary" id="players-prev">← Anteriores</button><span class="muted" id="players-page">Página 1</span><button class="secondary" id="players-next">Siguientes →</button><button class="secondary" id="activity-load">Consultar actividad del día</button></div><p class="muted">Elegí un solo módulo para cargarlo. Al cambiar de módulo se cancela la consulta anterior y se limpia su contenido.</p><div class="module-grid"><button class="secondary" data-module="materials">Materiales</button><button class="secondary" data-module="fleet">Naves</button><button class="secondary" data-module="technologies">Tecnologías</button><button class="secondary" data-module="construction">Construcciones</button><button class="secondary" data-module="planets">Planetas</button><button class="secondary" data-module="exploration">Exploración</button><button class="secondary" data-module="combat">Combates</button></div><div id="player-snapshot" class="snapshot-view" style="margin-top:10px"><div class="muted">Seleccioná un comandante y después el módulo que querés consultar.</div></div></section>
<section class="panel"><h2 style="font-size:15px;margin:0 0 10px">Explorador completo de datos</h2><p class="muted">Los modelos y campos se cargan directamente del esquema de datos. Las nuevas entidades y campos simples aparecerán aquí automáticamente al actualizar el juego.</p>
<div class="controls"><label>Entidad / modelo<select id="model"></select></label><label>Motivo obligatorio de la operación<input id="reason" maxlength="300" placeholder="Ej.: compensación de soporte / corrección de partida"></label></div>
<div class="split" style="margin-top:12px"><div><div class="muted" id="record-count">Registros</div><div class="buttons"><button class="secondary" id="records-prev">← Anteriores</button><span class="muted" id="records-page">Página 1</span><button class="secondary" id="records-next">Siguientes →</button></div><div class="records" id="records"></div><div class="buttons"><button class="secondary" id="new">＋ Crear registro</button><button class="secondary" id="refresh">Actualizar</button></div></div>
<div><div class="muted" id="editor-title">Seleccioná un registro o creá uno</div><textarea id="editor" spellcheck="false" placeholder="Los campos del registro aparecerán como JSON editable."></textarea><div class="buttons"><button id="save">Guardar cambios</button><button class="danger" id="delete">Eliminar registro</button></div></div></div></section>
<section class="panel"><div style="display:flex;justify-content:space-between;gap:8px;align-items:center"><h2 style="font-size:15px;margin:0">Registro de auditoría</h2><button class="secondary" id="audit-refresh">Actualizar</button></div><div class="controls" style="margin-top:10px"><label>Actividad administrativa del día<input id="audit-date" type="date"></label></div><div class="buttons"><button class="secondary" id="audit-search">Consultar fecha</button><button class="secondary" id="audit-clear">Ver todo el historial</button><button class="secondary" id="audit-prev">← Anteriores</button><span class="muted" id="audit-page">Página 1</span><button class="secondary" id="audit-next">Siguientes →</button></div><div id="audit" class="muted" style="margin-top:10px">Cargando…</div></section>
</section></main>
<script>
(function(){
 const tg=window.Telegram&&window.Telegram.WebApp; if(tg){tg.ready();tg.expand()}
 const $=id=>document.getElementById(id); let models=[],selectedModel="",selectedId=null,records=[],recordsOffset=0,playersOffset=0,auditOffset=0,moduleController=null,activePlayerModule="",moduleOffsets={},explorationOffsets={missions:0,systems:0,planets:0}; const pageSize=25;
 function say(message,error){$("status").textContent=message;$("status").style.color=error?"#ff9eae":"#b9d3ef"}
 async function api(path,options){const controller=new AbortController();if(options?.signal){if(options.signal.aborted)controller.abort();else options.signal.addEventListener("abort",()=>controller.abort(),{once:true})}const timeout=setTimeout(()=>controller.abort(),15000);try{const headers={"authorization":"tma "+(tg?.initData||""),...(options?.body?{"content-type":"application/json"}:{})};const response=await fetch("/api/admin"+path,{...options,signal:controller.signal,headers:{...headers,...(options?.headers||{})},cache:"no-store"});const data=await response.json().catch(()=>({error:"Respuesta inválida"}));if(!response.ok)throw new Error(data.error||("Error HTTP "+response.status));return data}catch(error){if(error?.name==="AbortError")throw new Error("El servidor tardó demasiado en responder ("+path+"). Cerrá y reabrí la consola; si persiste, informá este mensaje.");throw error}finally{clearTimeout(timeout)}}
 function escapeHtml(value){return String(value).replace(/[&<>"']/g,c=>({"&":"&amp;","<":"&lt;",">":"&gt;",'"':"&quot;","'":"&#39;"}[c]))}
 async function boot(){try{say("Credenciales verificadas. Cargando modelos administrativos…");await api("/session");$("workspace").classList.remove("hidden");say("Cargando estructura de datos…");const modelData=await api("/models");models=modelData.models;say("Cargando cantidad de comandantes…");const overview=await api("/overview");$("model").innerHTML=models.map(m=>'<option value="'+escapeHtml(m.name)+'">'+escapeHtml(m.name)+(m.writable?'':' · solo lectura')+' ('+m.fields.length+' campos)</option>').join("");$("stats").innerHTML=Object.entries(overview.counts).map(([name,count])=>'<div class="stat"><b>'+Number(count).toLocaleString("es-AR")+'</b><small>'+escapeHtml(name)+'</small></div>').join("");selectedModel=$("model").value;updateEditorAccess();say("Cargando comandantes…");await loadPlayers();$("record-count").textContent="Registros sin consultar · elegí un modelo o presioná Actualizar";$("records").innerHTML='<div class="muted">La lista se cargará cuando solicites ese modelo.</div>';$("audit").textContent="Auditoría sin consultar · presioná Actualizar para cargar el historial.";say("Acceso administrativo autorizado. Los registros y la auditoría se cargan bajo demanda; las operaciones de escritura requieren doble confirmación.");}catch(e){say("No se pudo completar la carga: "+(e?.message||String(e)),true)}}
  async function loadPlayers(){const data=await api("/players?limit="+pageSize+"&offset="+playersOffset);$("player-select").innerHTML=data.players.map(p=>'<option value="'+escapeHtml(p.id)+'">'+escapeHtml(p.commanderName)+' · '+escapeHtml(p.mainPlanet?.name||'Sin capital')+'</option>').join("");$("players-page").textContent="Mostrando "+(data.total?data.offset+1:0)+"–"+(data.offset+data.players.length)+" de "+data.total;$("players-prev").disabled=data.offset===0;$("players-next").disabled=data.offset+data.players.length>=data.total||data.offset+data.players.length>=1000000;if(!data.players.length)$("player-snapshot").innerHTML='<div class="muted">No hay comandantes en esta página.</div>';}

 async function loadRecords(){selectedModel=$("model").value;selectedId=null;updateEditorAccess();$("editor").value="";$("editor-title").textContent="Seleccioná un registro o creá uno";let data=await api("/models/"+encodeURIComponent(selectedModel)+"/records?take=25&skip="+recordsOffset);if(recordsOffset>=data.count&&recordsOffset>0){recordsOffset=Math.max(0,Math.floor((data.count-1)/25)*25);data=await api("/models/"+encodeURIComponent(selectedModel)+"/records?take=25&skip="+recordsOffset)}records=data.records;$("record-count").textContent=data.count+" registros · mostrando "+(data.count?data.skip+1:0)+"–"+(data.skip+records.length);$("records-page").textContent="Página "+(Math.floor(data.skip/25)+1)+" · "+data.count+" total";$("records-prev").disabled=data.skip===0;$("records-next").disabled=data.skip+records.length>=data.count||data.skip+records.length>=100000;$("records").innerHTML=records.map((r,i)=>'<button class="record" data-index="'+i+'">'+escapeHtml(String(r[models.find(m=>m.name===selectedModel).idField]??"sin ID"))+' · '+escapeHtml(JSON.stringify(r).slice(0,130))+'</button>').join("");$("records").querySelectorAll("button").forEach(button=>button.addEventListener("click",()=>selectRecord(Number(button.dataset.index),button)))}
 function updateEditorAccess(){const model=models.find(m=>m.name===selectedModel);const writable=!!model?.writable;["new","save","delete"].forEach(id=>$(id).disabled=!writable||(selectedModel==="Planet"&&id!=="save"));$("editor").readOnly=!writable;if(!writable){$("editor-title").textContent=(selectedId?"Registro "+selectedId:"Modelo")+" · solo lectura";}else if(selectedModel==="Planet"){$("editor-title").textContent="Ajuste de recursos · solo se pueden modificar los ocho saldos imperiales";}}
 function selectRecord(index,button){selectedId=String(records[index][models.find(m=>m.name===selectedModel).idField]);$("editor").value=JSON.stringify(records[index],null,2);$("editor-title").textContent="Registro "+selectedId;document.querySelectorAll(".record").forEach(x=>x.classList.remove("active"));button.classList.add("active")}
 function esc(value){return escapeHtml(value===null||value===undefined?"—":String(value))}
 function snapTable(items,columns){if(!items||!items.length)return '<div class="snap-empty">Sin registros</div>';return '<table class="snap-table"><thead><tr>'+columns.map(c=>'<th>'+esc(c.label)+'</th>').join('')+'</tr></thead><tbody>'+items.map(item=>'<tr>'+columns.map(c=>'<td>'+esc(typeof c.value==='function'?c.value(item):item[c.key])+'</td>').join('')+'</tr>').join('')+'</tbody></table>'}
 function snapDetails(title,items,columns){return '<details class="snap-section"><summary>'+esc(title)+' · '+(items?.length||0)+'</summary>'+snapTable(items,columns)+'</details>'}

 function modulePager(module,data){const offset=Number(data.offset)||0,limit=Number(data.limit)||40,total=Number(data.total)||0,items=data.records||data.events||[],end=Math.min(offset+items.length,total);return '<div class="buttons"><button class="secondary" data-module-prev="'+esc(module)+'" '+(offset<=0?'disabled':'')+'>← Anteriores</button><span class="snap-muted">Mostrando '+(total?offset+1:0)+'–'+end+' de '+total+'</span><button class="secondary" data-module-next="'+esc(module)+'" '+(end>=total||end>=100000?'disabled':'')+'>Siguientes →</button></div>'}
function bindModulePager(module,data){const root=$("player-snapshot");const date=module==="activity"?$("activity-date").value:undefined;root.querySelector("[data-module-prev]")?.addEventListener("click",()=>loadPlayerModule(module,date,Math.max(0,(Number(data.offset)||0)-(Number(data.limit)||40))));root.querySelector("[data-module-next]")?.addEventListener("click",()=>loadPlayerModule(module,date,(Number(data.offset)||0)+(Number(data.limit)||40)))}
function explorationPager(key,offset,count,limit){const end=Math.min(offset+limit,count);return '<div class="buttons"><button class="secondary" data-exploration-prev="'+key+'" '+(offset<=0?'disabled':'')+'>← Anteriores</button><span class="snap-muted">Mostrando '+(count?offset+1:0)+'–'+end+' de '+count+'</span><button class="secondary" data-exploration-next="'+key+'" '+(end>=count||end>=1000000?'disabled':'')+'>Siguientes →</button></div>'}
function bindExplorationPager(x){const root=$("player-snapshot");for(const [key,offsetName,countName] of [["missions","missionOffset","missionTotal"],["systems","discoveryOffset","discoveryTotal"],["planets","planetDiscoveryOffset","planetDiscoveryTotal"]]){const offset=Number(x[offsetName])||0,count=Number(x[countName])||0,limit=Number(x.limit)||40;root.querySelector('[data-exploration-prev="'+key+'"]')?.addEventListener("click",()=>loadPlayerModule("exploration",undefined,undefined,{[key]:Math.max(0,offset-limit)}));root.querySelector('[data-exploration-next="'+key+'"]')?.addEventListener("click",()=>loadPlayerModule("exploration",undefined,undefined,{[key]:offset+limit}))}}
function renderModule(module,data){
  const root=$("player-snapshot");const rows=data.records||[];
  if(module==="activity"){
   const events=data.events||[];root.innerHTML='<div class="snap-muted">Fecha '+esc(data.date)+' · '+esc(data.timezone)+' · '+esc(data.total)+' acontecimientos</div>'+(events.length?events.map(x=>'<div class="module-record"><small>'+esc(new Date(x.at).toLocaleString("es-AR"))+' · '+esc(x.type)+'</small><b>'+esc(x.title)+'</b>'+esc(x.detail)+'</div>').join(''):'<div class="module-empty">No hay acontecimientos registrados para esa fecha.</div>')+modulePager(module,data);bindModulePager(module,data);return;
  }
  if(module==="fleet"){
   const shipNames={scout:"Exploradora",colonizer:"Colonizadora",transport:"Transporte",fighter:"Caza interceptor",corvette:"Corbeta",frigate:"Fragata",cruiser:"Crucero"};
   const planetOptions=(data.availablePlanets||[]).map(p=>'<option value="'+esc(p.id)+'">'+esc(p.name)+(p.isMainPlanet?' · Capital':'')+'</option>').join('');
   const shipOptions=Object.entries(shipNames).map(([key,name])=>'<option value="'+key+'">'+name+'</option>').join('');
   root.innerHTML='<div class="snap-muted">Inventario de naves · '+esc(data.total)+' registros. Las entregas y retiradas se aplican sobre la cantidad vigente.</div><section class="snap-section"><b>Entregar naves</b><div class="snap-grid"><label>Planeta<select id="admin-ship-planet">'+planetOptions+'</select></label><label>Tipo de nave<select id="admin-ship-type">'+shipOptions+'</select></label><label>Cantidad<input id="admin-ship-quantity" type="number" min="1" max="2147483647" step="1" value="1"></label></div><div class="buttons"><button class="secondary" id="admin-ship-grant" '+(planetOptions?'':'disabled')+'>Entregar naves</button></div><label style="display:block;margin-top:8px">Motivo de la operación (mínimo 8 caracteres)<input id="admin-ship-grant-reason" maxlength="300" placeholder="Ej.: entrega de exploradora para prueba administrativa"></label></section>'+rows.map(ship=>'<section class="snap-section"><b>'+esc(shipNames[ship.shipType]||ship.shipType)+' · '+esc(ship.quantity)+'</b><div class="snap-muted">'+esc(ship.planet?.name||'Planeta sin nombre')+'</div><div class="snap-grid"><label>Cantidad (+ entregar / − retirar)<input data-ship-delta type="number" step="1" min="-2147483647" max="2147483647" placeholder="Ej.: 5 o -2"></label></div><div class="buttons"><button class="secondary" data-adjust-ship="'+esc(ship.id)+'">Aplicar ajuste</button></div><label style="display:block;margin-top:8px">Motivo de la operación (mínimo 8 caracteres)<input data-ship-reason maxlength="300" placeholder="Ej.: retiro de naves para prueba administrativa"></label></section>').join('')||'<div class="module-empty">No hay naves en el inventario.</div>';root.innerHTML+=modulePager(module,data);bindModulePager(module,data);
   root.querySelector("#admin-ship-grant")?.addEventListener("click",async()=>{const planetId=root.querySelector("#admin-ship-planet")?.value;const shipType=root.querySelector("#admin-ship-type")?.value;const quantity=Number(root.querySelector("#admin-ship-quantity")?.value);const reason=root.querySelector("#admin-ship-grant-reason")?.value.trim();if(!planetId||!shipType||!Number.isSafeInteger(quantity)||quantity<1){say("Elegí planeta, tipo de nave y una cantidad entera positiva.",true);return}if(!reason||reason.length<8){say("Escribí un motivo de al menos 8 caracteres debajo de Entregar naves.",true);return}try{selectedModel="Ship";$("model").value="Ship";selectedId=null;await confirmAction("create",{playerId:$("player-select").value,planetId,shipType,quantity},reason);await loadPlayerModule("fleet")}catch(error){say(error.message,true)}});
   root.querySelectorAll("[data-adjust-ship]").forEach(button=>button.addEventListener("click",async()=>{const ship=rows.find(item=>item.id===button.dataset.adjustShip);if(!ship)return;const card=button.closest(".snap-section");const delta=card?.querySelector("[data-ship-delta]")?.value.trim();const reason=card?.querySelector("[data-ship-reason]")?.value.trim();if(!reason||reason.length<8){say("Escribí un motivo de al menos 8 caracteres debajo de Aplicar ajuste.",true);return}if(!delta||! /^-?[0-9]+$/.test(delta)||delta==="0"||delta==="-0"||!Number.isSafeInteger(Number(delta))||Math.abs(Number(delta))>2147483647){say("Ingresá una cantidad entera distinta de cero dentro del límite permitido.",true);return}try{selectedModel="Ship";$("model").value="Ship";selectedId=ship.id;await confirmAction("adjustQuantity",{delta},reason);await loadPlayerModule("fleet")}catch(error){say(error.message,true)}}));return;
  }
  if(module==="materials"){
   const resourceNames={iron:"Hierro",titanium:"Titanio",uranium:"Uranio",crystal:"Cristal",fuel:"Combustible",food:"Alimentos",credits:"Créditos",energy:"Energía"};
   const resourceOptions=Object.entries(resourceNames).map(([key,name])=>'<option value="'+key+'">'+name+'</option>').join('');
   root.innerHTML='<div class="snap-muted">Materiales de '+data.total+' planetas. Los ajustes se aplican por cantidad sobre el saldo vigente; positiva para entregar y negativa para retirar.</div>'+rows.map(p=>'<section class="snap-section"><h3 style="margin:0 0 8px">'+esc(p.name)+(p.isMainPlanet?' · Capital':'')+'</h3><div class="snap-grid">'+[['Hierro','iron'],['Titanio','titanium'],['Uranio','uranium'],['Cristal','crystal'],['Combustible','fuel'],['Alimentos','food'],['Créditos','credits'],['Energía','energy'],['Población','population'],['Trabajadores','workers']].map(([label,key])=>'<div class="snap-card"><small>'+label+'</small><b>'+esc(Number(p[key]||0).toLocaleString("es-AR"))+'</b></div>').join('')+'</div><div class="snap-grid"><label>Recurso<select data-resource>'+resourceOptions+'</select></label><label>Cantidad (+ entregar / − retirar)<input data-delta type="number" step="1" min="-9223372036854775807" max="9223372036854775807" placeholder="Ej.: 1000 o -500"></label></div><div class="buttons"><button class="secondary" data-adjust-planet="'+esc(p.id)+'">Aplicar ajuste</button></div><label style="display:block;margin-top:8px">Motivo de la operación (mínimo 8 caracteres)<input data-adjust-reason maxlength="300" placeholder="Ej.: entrega de hierro para prueba administrativa"></label></section>').join('')||'<div class="module-empty">No hay planetas propios.</div>';root.innerHTML+=modulePager(module,data);bindModulePager(module,data);root.querySelectorAll("[data-adjust-planet]").forEach(button=>button.addEventListener("click",async()=>{const card=button.closest(".snap-section");const resource=card?.querySelector("[data-resource]")?.value;const delta=card?.querySelector("[data-delta]")?.value;const reason=card?.querySelector("[data-adjust-reason]")?.value.trim();if(!resource||!delta||! /^-?[0-9]+$/.test(delta)||delta==="0"||delta==="-0"){say("Elegí un recurso e ingresá una cantidad entera distinta de cero.",true);return}if(!reason||reason.length<8){say("Escribí un motivo de al menos 8 caracteres debajo de Aplicar ajuste.",true);return}try{selectedModel="Planet";$("model").value="Planet";selectedId=rows.find(item=>item.id===button.dataset.adjustPlanet)?.id;await confirmAction("adjustResources",{resource,delta},reason);await loadPlayerModule("materials")}catch(error){say(error.message,true)}}));return;
  }
  if(module==="exploration"){
   const x=rows[0]||{};const sections=[["Expediciones",x.missions||[],["shipType","quantity","status","departedAt"],"missions","missionOffset","missionTotal"],["Sistemas descubiertos",x.discoveries||[],["system","discoveredAt"],"systems","discoveryOffset","discoveryTotal"],["Planetas descubiertos",x.planetDiscoveries||[],["planet","discoveredAt"],"planets","planetDiscoveryOffset","planetDiscoveryTotal"]];
   root.innerHTML=sections.map(([title,items,keys,key,offsetName,countName])=>{const offset=Number(x[offsetName])||0,count=Number(x[countName])||0,limit=Number(x.limit)||40;return '<section class="snap-section"><b>'+title+' · '+count+'</b>'+(items.length?items.map(item=>'<div class="module-record">'+keys.map(k=>'<div>'+esc(k)+': '+esc(typeof item[k]==="object"?(item[k]?.name||JSON.stringify(item[k])):item[k])+'</div>').join('')+'</div>').join(''):'<div class="module-empty">Sin registros en esta colección.</div>')+explorationPager(key,offset,count,limit)+'</section>'}).join('');bindExplorationPager(x);return;
  }
  const labels={fleet:"Naves",technologies:"Progreso tecnológico",construction:"Construcciones",planets:"Planetas",combat:"Informes de combate"};
  const entries=rows.map(item=>'<div class="module-record">'+Object.entries(item).filter(([k])=>!/(token|secret|password|credential|key|session|authorization)/i.test(k)).map(([k,v])=>'<div><small>'+esc(k)+'</small>: '+esc(v&&typeof v==="object"?(v.name||JSON.stringify(v)):v)+'</div>').join('')+'</div>').join('');
  root.innerHTML='<div class="snap-muted">'+esc(labels[module]||module)+' · '+esc(data.total)+' registros</div>'+(entries||'<div class="module-empty">No hay registros en este módulo.</div>')+modulePager(module,data);bindModulePager(module,data);
 }
 async function loadPlayerModule(module,date,requestedOffset,requestedExplorationOffsets){
  if(moduleController)moduleController.abort();moduleController=new AbortController();activePlayerModule=module;
  document.querySelectorAll("[data-module]").forEach(button=>button.classList.toggle("active",button.dataset.module===module));
  $("player-snapshot").innerHTML='<div class="module-empty">Cargando '+esc(module)+'…</div>';
  const playerId=$("player-select").value;if(!playerId){$("player-snapshot").innerHTML='<div class="module-empty">No hay comandante seleccionado.</div>';return}
  try{const offset=Number.isSafeInteger(requestedOffset)&&requestedOffset>=0?requestedOffset:(moduleOffsets[module]||0);moduleOffsets[module]=offset;let query;if(module==="activity"){const params=new URLSearchParams({date:String(date||""),limit:"40",offset:String(offset)});query="?"+params.toString()}else if(module==="exploration"){if(requestedExplorationOffsets){explorationOffsets={...explorationOffsets,...requestedExplorationOffsets}}const params=new URLSearchParams({limit:"40",missionsOffset:String(explorationOffsets.missions),systemsOffset:String(explorationOffsets.systems),planetsOffset:String(explorationOffsets.planets)});query="?"+params.toString()}else{query="?limit=40&offset="+offset}const data=await api("/players/"+encodeURIComponent(playerId)+"/modules/"+module+query,{signal:moduleController.signal});if(moduleController.signal.aborted||activePlayerModule!==module)return;renderModule(module,data)}
  catch(error){if(moduleController.signal.aborted||activePlayerModule!==module)return;$("player-snapshot").innerHTML='<div class="module-empty">'+esc(error.message||"No se pudo cargar el módulo.")+'</div>'}
 }
 function renderPlanet(planet){const resources=['iron','titanium','uranium','crystal','fuel','food','credits','energy'];const resourceCards=resources.map(key=>'<div class="snap-card"><small>'+esc(({iron:'Hierro',titanium:'Titanio',uranium:'Uranio',crystal:'Cristal',fuel:'Combustible',food:'Alimentos',credits:'Créditos',energy:'Energía'})[key])+'</small><b>'+esc(Number(planet[key]||0).toLocaleString('es-AR'))+'</b></div>').join('');return '<section class="snap-section"><h3 style="margin:0 0 8px">'+esc(planet.name)+(planet.isMainPlanet?' · Capital principal':'')+'</h3><div class="snap-muted">'+esc(planet.planetType)+' · '+esc(planet.size)+' · Habitabilidad '+esc(planet.habitability)+' · Población '+esc(planet.population)+' · Trabajadores '+esc(planet.workers)+'</div><div class="snap-grid" style="margin-top:9px">'+resourceCards+'</div>'+snapDetails('Edificios',planet.buildings,[{label:'Edificio',key:'type'},{label:'Nivel',key:'level'},{label:'ID',key:'id'}])+snapDetails('Flota estacionada',planet.ships,[{label:'Nave',key:'shipType'},{label:'Cantidad',key:'quantity'}])+snapDetails('Construcciones',planet.constructionJobs,[{label:'Edificio',key:'buildingType'},{label:'Nivel objetivo',key:'targetLevel'},{label:'Estado',key:'status'},{label:'Finalización',value:x=>x.completesAt?new Date(x.completesAt).toLocaleString('es-AR'):'—'}])+snapDetails('Investigaciones en curso e históricas',planet.researchJobs,[{label:'Tecnología',key:'technologyId'},{label:'Nivel objetivo',key:'targetLevel'},{label:'Estado',key:'status'}])+'</section>'}
 function renderSnapshot(data){const p=data.player||{};const planets=[...(p.mainPlanet?[p.mainPlanet]:[]),...(p.ownedPlanets||[])];const sections=[['Progreso tecnológico',p.researchProgress,[{label:'Tecnología',key:'technologyId'},{label:'Nivel',key:'level'}]],['Investigaciones',p.researchJobs,[{label:'Tecnología',key:'technologyId'},{label:'Nivel objetivo',key:'targetLevel'},{label:'Estado',key:'status'}]],['Flota general',p.ships,[{label:'Nave',key:'shipType'},{label:'Cantidad',key:'quantity'},{label:'Planeta',value:x=>x.planet?.name||x.planetId}]],['Expediciones',p.fleetMissions,[{label:'Nave',value:x=>x.shipType+' × '+x.quantity},{label:'Estado',key:'status'},{label:'Origen',value:x=>x.originPlanet?.name||'—'},{label:'Destino',value:x=>x.targetPlanet?.name||x.targetSystem?.name||'—'},{label:'Llegada',value:x=>x.arrivesAt?new Date(x.arrivesAt).toLocaleString('es-AR'):'—'}]],['Descubrimientos',p.discoveries,[{label:'Sistema',value:x=>x.system?.name||x.systemId},{label:'Fecha',value:x=>x.discoveredAt?new Date(x.discoveredAt).toLocaleString('es-AR'):'—'}]],['Planetas descubiertos',p.planetDiscoveries,[{label:'Planeta',value:x=>x.planet?.name||x.planetId},{label:'Tipo',value:x=>x.planet?.planetType||'—'}]],['Movimientos de flota',p.fleetMovements,[{label:'Origen',value:x=>x.originPlanet?.name||'—'},{label:'Destino',value:x=>x.targetPlanet?.name||'—'},{label:'Estado',key:'status'}]],['Rutas hiperespaciales',p.hyperlanes,[{label:'Desde',value:x=>x.fromSystem?.name||'—'},{label:'Hasta',value:x=>x.toSystem?.name||'—'}]],['Bonificaciones de prueba',p.testGrants,[{label:'ID',key:'id'},{label:'Fecha',value:x=>x.grantedAt?new Date(x.grantedAt).toLocaleString('es-AR'):'—'}]],['Informes de combate',data.battleReports,[{label:'Resultado',key:'outcome'},{label:'Atacante',key:'attackerPlayerId'},{label:'Defensor',key:'defenderPlayerId'},{label:'Poder atacante',key:'attackPower'},{label:'Poder defensor',key:'defensePower'},{label:'Fecha',value:x=>x.createdAt?new Date(x.createdAt).toLocaleString('es-AR'):'—'}]]];const battleReportNotice=data.battleReportsTruncated?'Se muestran los 200 informes más recientes de '+Number(data.battleReportTotal).toLocaleString('es-AR')+'. Hay informes anteriores que no aparecen en esta ficha.':('Se muestran '+(data.battleReports?.length||0)+' de '+Number(data.battleReportTotal??data.battleReports?.length??0).toLocaleString('es-AR')+' informes.');$("player-snapshot").innerHTML='<div class="snap-grid"><div class="snap-card"><small>Comandante</small><b>'+esc(p.commanderName)+'</b></div><div class="snap-card"><small>Planetas</small><b>'+planets.length+'</b></div><div class="snap-card"><small>Antigüedad</small><b>'+esc(p.createdAt?new Date(p.createdAt).toLocaleDateString('es-AR'):'—')+'</b></div><div class="snap-card"><small>Informes de combate</small><b>'+(data.battleReports?.length||0)+' / '+Number(data.battleReportTotal??data.battleReports?.length??0).toLocaleString('es-AR')+'</b></div></div><div class="snap-muted">'+esc(battleReportNotice)+'</div><div class="snap-muted">ID de jugador: '+esc(p.id)+' · Cuenta Telegram: '+esc(p.telegramId)+'</div><h3 style="margin:4px 0 0">Planetas y economía</h3>'+planets.map(renderPlanet).join('')+sections.map(s=>snapDetails(s[0],s[1],s[2])).join('')+'</div>'}
 document.querySelectorAll("[data-module]").forEach(button=>button.addEventListener("click",()=>loadPlayerModule(button.dataset.module)));$("activity-load").addEventListener("click",()=>{if(!$("activity-date").value){say("Elegí una fecha para consultar la actividad.",true);return}moduleOffsets.activity=0;loadPlayerModule("activity",$("activity-date").value,0)});$("player-select").addEventListener("change",()=>{if(moduleController)moduleController.abort();moduleOffsets={};explorationOffsets={missions:0,systems:0,planets:0};activePlayerModule="";$("player-snapshot").innerHTML='<div class="module-empty">Comandante cambiado. Elegí el módulo que querés consultar.</div>';document.querySelectorAll("[data-module]").forEach(button=>button.classList.remove("active"))});
 $("model").addEventListener("change",()=>{recordsOffset=0;loadRecords().catch(e=>say(e.message,true))});$("records-prev").addEventListener("click",()=>{recordsOffset=Math.max(0,recordsOffset-25);loadRecords().catch(e=>say(e.message,true))});$("records-next").addEventListener("click",()=>{recordsOffset+=25;loadRecords().catch(e=>say(e.message,true))});
 $("refresh").addEventListener("click",()=>loadRecords().then(()=>say("Registros actualizados.")).catch(e=>say(e.message,true)));
 $("new").addEventListener("click",()=>{selectedId=null;document.querySelectorAll(".record").forEach(x=>x.classList.remove("active"));$("editor").value="{}";$("editor-title").textContent="Nuevo registro · completá los campos requeridos";});
 async function requestAdminConfirmation(phrase){return await new Promise(resolve=>{const dialog=document.createElement("dialog");dialog.setAttribute("aria-labelledby","admin-confirm-title");dialog.style.cssText="width:min(92vw,440px);border:1px solid #64748b;border-radius:14px;padding:20px;background:var(--panel,#fff);color:var(--text,#111827);box-shadow:0 18px 60px #0006";dialog.innerHTML='<form method="dialog" style="display:grid;gap:12px"><h3 id="admin-confirm-title" style="margin:0">Confirmar operación administrativa</h3><p style="margin:0">Cambiá a Telegram para consultar el código y luego regresá aquí. Esta ventana permanecerá abierta.</p><label style="display:grid;gap:6px">Código de seguridad de Telegram<input name="code" type="text" autocomplete="one-time-code" autocapitalize="none" spellcheck="false" required maxlength="64" style="width:100%;box-sizing:border-box;padding:12px"></label><label style="display:grid;gap:6px">Escribí exactamente '+phrase+'<input name="confirmation" type="text" autocomplete="off" required style="width:100%;box-sizing:border-box;padding:12px"></label><div style="display:flex;gap:8px;justify-content:flex-end"><button type="button" data-cancel>Cancelar</button><button type="submit">Confirmar</button></div></form>';document.body.appendChild(dialog);const form=dialog.querySelector("form");let settled=false;const finish=value=>{if(settled)return;settled=true;if(dialog.open)dialog.close();dialog.remove();resolve(value)};dialog.addEventListener("cancel",event=>{event.preventDefault();finish(null)});dialog.querySelector("[data-cancel]").addEventListener("click",()=>finish(null));form.addEventListener("submit",event=>{event.preventDefault();const values=new FormData(form);const code=String(values.get("code")||"").trim().toLowerCase();const accepted=String(values.get("confirmation")||"").trim();if(!code||accepted!==phrase){say("Revisá el código y escribí exactamente "+phrase+".",true);return}finish({code})});dialog.addEventListener("close",()=>finish(null));dialog.showModal();dialog.querySelector('input[name="code"]').focus()})}
 async function confirmAction(operation,data,reasonOverride){const model=models.find(m=>m.name===selectedModel);if(!model?.writable&&!(selectedModel==="Planet"&&operation==="adjustResources")&&!(selectedModel==="Ship"&&["create","adjustQuantity"].includes(operation))){say(model?.readOnlyReason||"Este modelo es de solo lectura.",true);return}const reason=(typeof reasonOverride==="string"?reasonOverride:$("reason").value).trim();if(reason.length<8){say("Escribí un motivo de al menos 8 caracteres.",true);return}const payload={operation,model:selectedModel,recordId:selectedId,data,reason};const challenge=await api("/prepare",{method:"POST",body:JSON.stringify(payload)});const phrase=operation==="delete"?"ELIMINAR":"CONFIRMAR";const confirmation=await requestAdminConfirmation(phrase);if(!confirmation){say("Operación cancelada. No se modificaron datos.");return}const result=await api("/execute",{method:"POST",body:JSON.stringify({challenge:challenge.challenge,confirmation:phrase,secondFactorCode:confirmation.code})});say("Operación completada: "+result.operation+" · "+result.model+" · "+result.recordId);await loadRecords();await loadAudit()}
 $("save").addEventListener("click",async()=>{try{const raw=JSON.parse($("editor").value);if(!raw||typeof raw!=="object"||Array.isArray(raw))throw new Error("El editor debe contener un objeto JSON.");if(selectedId)delete raw[models.find(m=>m.name===selectedModel).idField];await confirmAction(selectedId?"update":"create",raw)}catch(e){say(e.message,true)}});
 $("delete").addEventListener("click",async()=>{if(!selectedId){say("Seleccioná un registro para eliminar.",true);return}const warnings={Planet:"ATENCIÓN: eliminar este planeta puede borrar en cascada las naves estacionadas, construcciones, investigaciones, expediciones, movimientos de flota y descubrimientos asociados. Los movimientos en tránsito pueden perderse.",Player:"ATENCIÓN: eliminar este jugador puede borrar en cascada sus naves, expediciones, movimientos, investigaciones, descubrimientos, rutas hiperespaciales, clasificaciones de temporada y bonificaciones de prueba. Sus planetas (incluida su capital) pueden quedar sin propietario. Los informes de combate se conservan como referencias históricas.",Ship:"Se eliminará este registro de nave y su cantidad dejará de estar disponible en la partida.",FleetMovement:"Se eliminará este movimiento de flota. Las naves asociadas al movimiento podrían dejar de estar representadas en tránsito."};const warning=warnings[selectedModel]||"Se eliminará este registro. Las relaciones dependientes pueden verse afectadas por las reglas de borrado de la base de datos.";if(!window.confirm(warning+"\n\nEsta acción no se puede deshacer. ¿Querés continuar con la preparación de la eliminación?")){say("Eliminación cancelada. No se modificaron datos.");return}try{await confirmAction("delete",null)}catch(e){say(e.message,true)}});
 async function loadAudit(){const date=$("audit-date").value.trim();const query=new URLSearchParams({limit:String(pageSize),offset:String(auditOffset)});if(date)query.set("date",date);const data=await api("/audit?"+query.toString());$("audit").innerHTML=data.records.length?data.records.map(item=>'<div class="audit"><b>'+escapeHtml(item.operation.toUpperCase())+' · '+escapeHtml(item.modelName)+'</b> · '+escapeHtml(item.recordId||"nuevo")+'<br>'+escapeHtml(item.reason)+'<br><span class="muted">Admin '+escapeHtml(item.adminTelegramId)+' · '+escapeHtml(new Date(item.createdAt).toLocaleString("es-AR"))+'</span></div>').join(""):'Sin operaciones registradas para '+(date?escapeHtml(date):"el historial")+'.';$("audit-page").textContent="Mostrando "+(data.total?data.offset+1:0)+"–"+(data.offset+data.records.length)+" de "+data.total+ (date?" · "+date+" (Argentina)":" · historial completo");$("audit-prev").disabled=data.offset===0;$("audit-next").disabled=data.offset+data.records.length>=data.total||data.offset+data.records.length>=1000000}
 $("players-prev").addEventListener("click",()=>{playersOffset=Math.max(0,playersOffset-pageSize);loadPlayers().catch(e=>say(e.message,true))});
 $("players-next").addEventListener("click",()=>{playersOffset+=pageSize;loadPlayers().catch(e=>say(e.message,true))});
 $("audit-prev").addEventListener("click",()=>{auditOffset=Math.max(0,auditOffset-pageSize);loadAudit().catch(e=>say(e.message,true))});
 $("audit-next").addEventListener("click",()=>{auditOffset+=pageSize;loadAudit().catch(e=>say(e.message,true))});
 $("audit-refresh").addEventListener("click",()=>loadAudit().catch(e=>say(e.message,true)));
  $("audit-search").addEventListener("click",()=>{auditOffset=0;loadAudit().catch(e=>say(e.message,true))});
  $("audit-clear").addEventListener("click",()=>{$("audit-date").value="";auditOffset=0;loadAudit().catch(e=>say(e.message,true))});
  $("audit-date").addEventListener("keydown",event=>{if(event.key==="Enter"){event.preventDefault();auditOffset=0;loadAudit().catch(e=>say(e.message,true))}});
 boot();
})();
</script></body></html>`;
