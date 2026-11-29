import { createHmac, timingSafeEqual } from "node:crypto";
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

telegramAuthRouter.get("/me", requireTelegram, async (req: AuthenticatedRequest, res: Response) => {
  const telegramId = String(req.telegramUser!.id);
  const player = await prisma.player.findUnique({
    where: { telegramId },
    select: { id: true, commanderName: true, mainPlanet: { select: { id: true, name: true } } }
  });
  res.json({ authenticated: true, linked: Boolean(player), player: player ?? null });
});


export async function requireLinkedPlayer(req: AuthenticatedRequest, res: Response, next: NextFunction) {
  const user = req.telegramUser;
  if (!user) return res.status(401).json({ error: "Autenticación de Telegram requerida." });
  try {
    const player = await prisma.player.findUnique({
      where: { telegramId: String(user.id) },
      select: { id: true }
    });
    if (!player) return res.status(403).json({ error: "Tu Telegram todavía no está vinculado a un comandante." });
    req.playerId = player.id;
    return next();
  } catch {
    return res.status(503).json({ error: "No se pudo verificar el comandante." });
  }
}
