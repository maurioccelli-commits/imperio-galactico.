export async function registerTelegramWebhook(): Promise<void> {
  const token = process.env.TELEGRAM_BOT_TOKEN;
  const secret = process.env.TELEGRAM_WEBHOOK_SECRET;
  const miniAppUrl = process.env.TELEGRAM_MINI_APP_URL;

  if (!token || !secret || secret.length < 32 || !miniAppUrl) {
    console.warn("Telegram webhook no registrado: faltan variables de configuración válidas.");
    return;
  }

  let webhookUrl: string;
  try {
    const baseUrl = new URL(miniAppUrl);
    if (baseUrl.protocol !== "https:") {
      console.warn("Telegram webhook no registrado: TELEGRAM_MINI_APP_URL debe usar HTTPS.");
      return;
    }
    webhookUrl = new URL("/api/telegram/webhook", baseUrl).toString();
  } catch {
    console.warn("Telegram webhook no registrado: TELEGRAM_MINI_APP_URL no es una URL válida.");
    return;
  }

  try {
    const response = await fetch(`https://api.telegram.org/bot${token}/setWebhook`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({
        url: webhookUrl,
        secret_token: secret,
        allowed_updates: ["message"]
      }),
      signal: AbortSignal.timeout(10000)
    });

    const result = await response.json() as { ok?: boolean; description?: string };
    if (!response.ok || !result.ok) {
      console.error("No se pudo registrar el webhook de Telegram:", {
        status: response.status,
        description: (result.description ?? "Respuesta no válida").slice(0, 200)
      });
      return;
    }

    console.log("Webhook de Telegram registrado correctamente.");
  } catch {
    console.error("No se pudo contactar a Telegram para registrar el webhook. El servidor seguirá funcionando.");
  }
}
