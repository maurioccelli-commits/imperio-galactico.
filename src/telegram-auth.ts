import { createHmac, timingSafeEqual } from "node:crypto";
import { Router, type Request, type Response, type NextFunction } from "express";
import { z } from "zod";
import { prisma } from "./db.js";

type TelegramUser = { id: number; first_name?: string; last_name?: string; username?: string };

type AuthenticatedRequest = Request & { telegramUser?: TelegramUser };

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
      .filter(([key]) => key !== "hash" && key !== "signature")
      .map(([key, value]) => [key, value] as const)
      .sort(([a], [b]) => a.localeCompare(b))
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

function requireTelegram(req: AuthenticatedRequest, res: Response, next: NextFunction) {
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

telegramAuthRouter.get("/me", requireTelegram, async (req: AuthenticatedRequest, res: Response) => {
  const telegramId = String(req.telegramUser!.id);
  const player = await prisma.player.findUnique({
    where: { telegramId },
    select: { id: true, commanderName: true, mainPlanet: { select: { id: true, name: true } } }
  });
  res.json({ authenticated: true, linked: Boolean(player), player: player ?? null });
});

const linkSchema = z.object({
  commanderName: z.string().trim().min(3).max(24),
  code: z.string().min(32).max(256)
});

telegramAuthRouter.post("/link-legacy", requireTelegram, async (req: AuthenticatedRequest, res: Response) => {
  const configuredCode = process.env.LEGACY_ACCOUNT_LINK_CODE;
  if (!configuredCode || configuredCode.length < 32) {
    return res.status(503).json({ error: "La vinculación de cuentas existentes todavía no está habilitada." });
  }

  const parsed = linkSchema.safeParse(req.body);
  if (!parsed.success) return res.status(400).json({ error: "Datos de vinculación inválidos." });

  const supplied = Buffer.from(parsed.data.code, "utf8");
  const expected = Buffer.from(configuredCode, "utf8");
  if (supplied.length !== expected.length || !timingSafeEqual(supplied, expected)) {
    return res.status(403).json({ error: "El código de vinculación no es correcto." });
  }

  const telegramId = String(req.telegramUser!.id);
  const alreadyLinked = await prisma.player.findUnique({ where: { telegramId }, select: { id: true } });
  if (alreadyLinked) return res.status(409).json({ error: "Esta cuenta de Telegram ya está vinculada a un comandante." });

  const matches = await prisma.player.findMany({
    where: { commanderName: { equals: parsed.data.commanderName, mode: "insensitive" } },
    select: { id: true, telegramId: true },
    take: 2
  });
  if (matches.length === 0) return res.status(404).json({ error: "No encontramos ese comandante." });
  if (matches.length > 1) return res.status(409).json({ error: "Hay más de un comandante con ese nombre. Se requiere revisión administrativa." });
  if (matches[0].telegramId) return res.status(409).json({ error: "Ese comandante ya está vinculado a una cuenta de Telegram." });

  try {
    const player = await prisma.player.update({
      where: { id: matches[0].id },
      data: { telegramId },
      select: { id: true, commanderName: true, mainPlanet: { select: { id: true, name: true } } }
    });
    return res.json({ linked: true, player });
  } catch {
    return res.status(409).json({ error: "No se pudo completar la vinculación. La cuenta pudo haberse vinculado en otro intento." });
  }
});
