import { randomBytes, createHash } from "node:crypto";
import { PrismaClient } from "@prisma/client";

const commanderName = process.argv[2] ?? "Aetheriusar";
const prisma = new PrismaClient();

try {
  const matches = await prisma.player.findMany({
    where: { commanderName: { equals: commanderName, mode: "insensitive" } },
    select: { id: true, commanderName: true, telegramId: true }
  });

  if (matches.length !== 1) {
    throw new Error(matches.length === 0
      ? "No se encontró ese comandante."
      : "Hay más de un comandante con ese nombre; no se generó ningún código.");
  }
  const player = matches[0];
  if (player.telegramId) throw new Error("El comandante ya está vinculado a Telegram.");

  const code = randomBytes(32).toString("base64url");
  const codeHash = createHash("sha256").update(code).digest("hex");
  const expiresAt = new Date(Date.now() + 24 * 60 * 60 * 1000).toISOString();

  console.log("=== DATOS PARA CONFIGURAR EN RAILWAY (variables privadas) ===");
  console.log("LEGACY_CLAIM_PLAYER_ID=" + player.id);
  console.log("LEGACY_CLAIM_CODE_HASH=" + codeHash);
  console.log("LEGACY_CLAIM_EXPIRES_AT=" + expiresAt);
  console.log("\n=== CÓDIGO PARA ENTREGAR AL TITULAR VERIFICADO ===");
  console.log(code);
  console.log("\nEl código vence en 24 horas. No lo publiques ni lo guardes en Git.");
} finally {
  await prisma.$disconnect();
}
