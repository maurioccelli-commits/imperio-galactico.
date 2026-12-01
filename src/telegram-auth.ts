import { createHash, createHmac, timingSafeEqual } from "node:crypto";
import { Router, type Request, type Response, type NextFunction } from "express";
import { prisma } from "./db.js";

type TelegramUser = { id: number; first_name?: string; last_name?: string; username?: string };

export type AuthenticatedRequest = Request & { telegramUser?: TelegramUser; playerId?: string };

function validateInitData(raw: string, botToken: string): TelegramUser | null {
  try {
    const params = new URLSearchParams(raw);
    const entries = [...params.entries()];
    if (entries.length === 0) return null;

    const seen = new Set<string>();
    for (const [key] of entries) {
      if (seen.has(key)) return null;
      seen.add(key);
    }

    const receivedHash = params.get("hash");
    const authDateRaw = params.get("auth_date");
    const userRaw = params.get("user");
    if (!receivedHash || !/^[a-f0-9]{64}$/i.test(receivedHash) || !authDateRaw || !userRaw) return null;

    const authDate = Number(authDateRaw);
    const now = Math.floor(Date.now() / 1000);
    if (!Number.isSafeInteger(authDate) || authDate > now + 30 || now - authDate > 600) return null;

    const dataCheckString = entries
      .filter(([key]) => key !== "hash")
      .map(([key, value]) => [key, value] as const)
      .sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0))
      .map(([key, value]) => `${key}=${value}`)
      .join("\n");

    const secretKey = createHmac("sha256", "WebAppData").update(botToken).digest();
    const expectedHash = createHmac("sha256", secretKey).update(dataCheckString).digest();
    const actualHash = Buffer.from(receivedHash, "hex");
    if (actualHash.length !== expectedHash.length || !timingSafeEqual(actualHash, expectedHash)) return null;

    const user = JSON.parse(userRaw) as TelegramUser;
    if (!Number.isSafeInteger(user.id) || user.id <= 0) return null;
    return user;
  } catch {
    return null;
  }
}

export function requireTelegram(req: AuthenticatedRequest, res: Response, next: NextFunction) {
  const botToken = process.env.TELEGRAM_BOT_TOKEN;
  if (!botToken) return res.status(503).json({ error: "La autenticación de Telegram no está configurada." });

  const authorization = req.get("authorization") ?? "";
  if (!authorization.startsWith("tma ") || authorization.length <= 4) {
    return res.status(401).json({ error: "Falta la credencial de Telegram." });
  }

  const user = validateInitData(authorization.slice(4), botToken);
  if (!user) return res.status(401).json({ error: "La sesión de Telegram no es válida o ha caducado. Volvé a abrir la Mini App." });
  req.telegramUser = user;
  next();
}

export const telegramAuthRouter = Router();

const claimAttempts = new Map<number, { count: number; resetAt: number }>();
const CLAIM_WINDOW_MS = 15 * 60 * 1000;
const CLAIM_MAX_ATTEMPTS = 5;

telegramAuthRouter.post("/claim-legacy", requireTelegram, async (req: AuthenticatedRequest, res: Response) => {
  const user = req.telegramUser!;
  const now = Date.now();
  if (claimAttempts.size > 5000) {
    for (const [telegramId, entry] of claimAttempts) {
      if (entry.resetAt <= now) claimAttempts.delete(telegramId);
    }
  }
  const attempt = claimAttempts.get(user.id);
  if (attempt && attempt.resetAt > now && attempt.count >= CLAIM_MAX_ATTEMPTS) {
    return res.status(429).json({ error: "Demasiados intentos. Esperá 15 minutos antes de volver a probar." });
  }
  if (!attempt || attempt.resetAt <= now) claimAttempts.set(user.id, { count: 1, resetAt: now + CLAIM_WINDOW_MS });
  else attempt.count += 1;

  const code = typeof req.body?.code === "string" ? req.body.code.trim() : "";
  if (!/^[A-Za-z0-9_-]{40,60}$/.test(code)) {
    return res.status(400).json({ error: "El código no es válido o ha vencido." });
  }

  const suppliedHash = createHash("sha256").update(code).digest("hex");

  try {
    const alreadyLinked = await prisma.player.findUnique({
      where: { telegramId: String(user.id) },
      select: { id: true }
    });
    if (alreadyLinked) return res.status(409).json({ error: "Este Telegram ya está vinculado a un comandante." });

    const result = await prisma.player.updateMany({
      where: { legacyClaimTokenHash: suppliedHash, legacyClaimExpiresAt: { gt: new Date() }, telegramId: null },
      data: { telegramId: String(user.id), legacyClaimTokenHash: null, legacyClaimExpiresAt: null }
    });
    if (result.count !== 1) return res.status(409).json({ error: "La cuenta ya fue vinculada o no está disponible." });

    claimAttempts.delete(user.id);
    return res.json({ linked: true, message: "Cuenta vinculada correctamente. Volvé a abrir la Mini App." });
  } catch {
    return res.status(503).json({ error: "No se pudo completar la vinculación. Intentá nuevamente más tarde." });
  }
});

const bootstrapAttempts = new Map<number, { count: number; resetAt: number }>();
const BOOTSTRAP_WINDOW_MS = 15 * 60 * 1000;
const BOOTSTRAP_MAX_ATTEMPTS = 3;

// Alta única y explícita del comandante de prueba. Nunca disponible fuera de Render testing.
telegramAuthRouter.post("/bootstrap-test-commander", requireTelegram, async (req: AuthenticatedRequest, res: Response) => {
  if (process.env.APP_ENV !== "testing" || process.env.ENABLE_TEST_BOOTSTRAP !== "true") {
    return res.status(404).json({ error: "Recurso no disponible." });
  }

  const telegramId = String(req.telegramUser!.id);
  const admins = (process.env.ADMIN_TELEGRAM_IDS ?? "").split(",").map(value => value.trim()).filter(Boolean);
  if (!admins.includes(telegramId)) {
    return res.status(403).json({ error: "Solo el administrador autorizado puede iniciar la partida de prueba." });
  }

  const now = Date.now();
  const attempt = bootstrapAttempts.get(req.telegramUser!.id);
  if (attempt && attempt.resetAt > now && attempt.count >= BOOTSTRAP_MAX_ATTEMPTS) {
    return res.status(429).json({ error: "Demasiados intentos. Esperá 15 minutos." });
  }
  if (!attempt || attempt.resetAt <= now) {
    bootstrapAttempts.set(req.telegramUser!.id, { count: 1, resetAt: now + BOOTSTRAP_WINDOW_MS });
  } else {
    attempt.count += 1;
  }

  try {
    const linked = await prisma.player.findUnique({ where: { telegramId }, select: { id: true } });
    if (linked) return res.status(409).json({ error: "Este Telegram ya está vinculado a un comandante." });

    const player = await prisma.$transaction(async tx => {
      if (await tx.player.count() !== 0) throw new Error("TEST_BOOTSTRAP_DATABASE_NOT_EMPTY");

      const capital = await tx.planet.findUnique({ where: { id: "world-1-1-1" }, select: { id: true, ownerId: true, mainOwnerId: true } });
      if (!capital || capital.ownerId || capital.mainOwnerId) throw new Error("TEST_BOOTSTRAP_CAPITAL_UNAVAILABLE");

      const created = await tx.player.create({
        data: { telegramId, commanderName: "Aetheriusar" },
        select: { id: true, commanderName: true }
      });
      const assigned = await tx.planet.updateMany({
        where: { id: capital.id, ownerId: null, mainOwnerId: null },
        data: {
          // Las capitales usan mainOwnerId; ownerId queda reservado para colonias.
          ownerId: null,
          mainOwnerId: created.id,
          isMainPlanet: true,
          name: "Capital de Aetheriusar",
          // Conserva el tamaño real del planeta semillado en la galaxia de pruebas.
        }
      });
      if (assigned.count !== 1) throw new Error("TEST_BOOTSTRAP_CAPITAL_RACE");

      await tx.adminAuditLog.create({
        data: {
          adminTelegramId: telegramId,
          operation: "bootstrap_test_commander",
          modelName: "Player",
          recordId: created.id,
          reason: "Alta inicial controlada del entorno de pruebas",
          afterData: { commanderName: created.commanderName, mainPlanetId: capital.id }
        }
      });
      return created;
    }, { isolationLevel: "Serializable" });

    bootstrapAttempts.delete(req.telegramUser!.id);
    return res.status(201).json({
      created: true,
      linked: true,
      commander: player.commanderName,
      message: "Comandante de prueba creado y vinculado. Volvé a abrir la Mini App."
    });
  } catch (error) {
    const message = error instanceof Error ? error.message : "";
    if (message === "TEST_BOOTSTRAP_DATABASE_NOT_EMPTY") {
      return res.status(409).json({ error: "El alta inicial solo funciona cuando no hay comandantes en la base de pruebas." });
    }
    if (message === "TEST_BOOTSTRAP_CAPITAL_UNAVAILABLE" || message === "TEST_BOOTSTRAP_CAPITAL_RACE") {
      return res.status(409).json({ error: "El planeta inicial no está disponible. No se modificó ninguna cuenta." });
    }
    console.error("No se pudo crear el comandante inicial de pruebas:", error);
    return res.status(503).json({ error: "No se pudo crear la cuenta de prueba. No se aplicaron cambios parciales." });
  }
});

telegramAuthRouter.get("/me", requireTelegram, async (req: AuthenticatedRequest, res: Response) => {
  const telegramId = String(req.telegramUser!.id);
  const player = await prisma.player.findUnique({
    where: { telegramId },
    select: { id: true, commanderName: true, mainPlanet: { select: { id: true, name: true } } }
  });
  if (player) await prisma.player.update({ where: { id: player.id }, data: { lastLoginAt: new Date() } });
  res.json({ authenticated: true, linked: Boolean(player), player: player ?? null });
});


export async function requireLinkedPlayer(req: AuthenticatedRequest, res: Response, next: NextFunction) {
  const user = req.telegramUser;
  if (!user) return res.status(401).json({ error: "Autenticación de Telegram requerida." });
  try {
    const player = await prisma.player.findUnique({
      where: { telegramId: String(user.id) },
      select: { id: true, lastLoginAt: true }
    });
    if (!player) return res.status(403).json({ error: "Tu Telegram todavía no está vinculado a un comandante." });
    const touchBefore = new Date(Date.now() - 5 * 60 * 1000);
    if (player.lastLoginAt < touchBefore) {
      await prisma.player.updateMany({
        where: { id: player.id, lastLoginAt: { lt: touchBefore } },
        data: { lastLoginAt: new Date() }
      });
    }
    req.playerId = player.id;
    return next();
  } catch {
    return res.status(503).json({ error: "No se pudo verificar el comandante." });
  }
}
