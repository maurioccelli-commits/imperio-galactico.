import { timingSafeEqual } from "node:crypto";
import { Router, type Request, type Response } from "express";

type TelegramUpdate = {
  message?: {
    text?: string;
    chat?: { id?: number; type?: string };
    from?: { id?: number };
  };
};

export const telegramBotRouter = Router();

telegramBotRouter.post("/webhook", async (req: Request, res: Response) => {
  const token = process.env.TELEGRAM_BOT_TOKEN;
  const webhookSecret = process.env.TELEGRAM_WEBHOOK_SECRET;
  if (!token || !webhookSecret || webhookSecret.length < 32) {
    return res.status(503).json({ error: "Webhook de Telegram no configurado." });
  }

  const received = req.get("x-telegram-bot-api-secret-token") ?? "";
  const receivedBytes = Buffer.from(received);
  const expectedBytes = Buffer.from(webhookSecret);
  if (receivedBytes.length !== expectedBytes.length || !timingSafeEqual(receivedBytes, expectedBytes)) {
    return res.sendStatus(401);
  }

  const update = req.body as TelegramUpdate;
  const text = update?.message?.text?.trim() ?? "";
  const chatId = update?.message?.chat?.id;
  const isMyIdRequest = /^\/myid(?:@[^\\s]+)?(?:\\s|$)/i.test(text);
  const isWelcomeRequest = /^\/(start|help)(?:\\s|$)/i.test(text);
  if (!chatId || (!isWelcomeRequest && !isMyIdRequest)) return res.sendStatus(200);
  if (isMyIdRequest && update.message?.chat?.type !== "private") return res.sendStatus(200);

  const miniAppUrl = process.env.TELEGRAM_MINI_APP_URL;
  const telegramUserId = update.message?.from?.id;
  if (isMyIdRequest && (!telegramUserId || !Number.isSafeInteger(telegramUserId))) return res.sendStatus(200);
  const replyText = isMyIdRequest
    ? "Tu ID de Telegram es: " + telegramUserId + "\nConfigurá ADMIN_TELEGRAM_IDS con ese número en las variables privadas del servidor."
    : miniAppUrl
      ? "¡Bienvenido a Imperio Galáctico, comandante! Abrí tu centro de mando desde el botón."
      : "¡Bienvenido a Imperio Galáctico! El bot está conectado, pero la Mini App todavía no fue configurada.";

  const replyMarkup = !isMyIdRequest && miniAppUrl && /^https:\/\//i.test(miniAppUrl)
    ? { inline_keyboard: [[{ text: "🚀 Abrir Imperio Galáctico", web_app: { url: miniAppUrl } }]] }
    : undefined;

  try {
    const response = await fetch(`https://api.telegram.org/bot${token}/sendMessage`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({
        chat_id: chatId,
        text: replyText,
        ...(replyMarkup ? { reply_markup: replyMarkup } : {})
      }),
      signal: AbortSignal.timeout(8000)
    });
    if (!response.ok) {
      const body = await response.text();
      console.error("Telegram sendMessage falló:", response.status, body.slice(0, 300));
      return res.sendStatus(502);
    }
    return res.sendStatus(200);
  } catch (error) {
    console.error("No se pudo responder a Telegram:", error);
    return res.sendStatus(502);
  }
});
