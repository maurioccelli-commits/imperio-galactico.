import test from "node:test";
import assert from "node:assert/strict";
import { createHmac } from "node:crypto";
import { requireAdmin } from "../dist/admin-console.js";
import { validateInitData, requireTelegram } from "../dist/telegram-auth.js";

const botToken = "test-bot-token-never-used-in-production";

function signedInitData(userId = 1001, authDate = Math.floor(Date.now() / 1000)) {
  const params = new URLSearchParams();
  params.set("auth_date", String(authDate));
  params.set("query_id", "AAE-test-query");
  params.set("user", JSON.stringify({ id: userId, first_name: "Test" }));
  const entries = [...params.entries()].sort(([a], [b]) => a.localeCompare(b));
  const dataCheckString = entries.map(([key, value]) => key + "=" + value).join("\n");
  const secretKey = createHmac("sha256", "WebAppData").update(botToken).digest();
  const hash = createHmac("sha256", secretKey).update(dataCheckString).digest("hex");
  params.set("hash", hash);
  return params.toString();
}

function responseMock() {
  return {
    statusCode: 200,
    body: null,
    status(code) { this.statusCode = code; return this; },
    json(body) { this.body = body; return this; }
  };
}

test("Telegram init data accepts a correctly signed recent user", () => {
  const user = validateInitData(signedInitData(1001), botToken);
  assert.equal(user.id, 1001);
});

test("Telegram init data rejects modified content and an incorrect bot token", () => {
  const signed = signedInitData(1001);
  const changed = signed.replace("first_name%22%3A%22Test", "first_name%22%3A%22Other");
  assert.equal(validateInitData(changed, botToken), null);
  assert.equal(validateInitData(signed, "different-token"), null);
});

test("Telegram init data rejects duplicate keys, expired sessions and future timestamps", () => {
  const now = Math.floor(Date.now() / 1000);
  assert.equal(validateInitData(signedInitData(1001, now - 601), botToken), null);
  assert.equal(validateInitData(signedInitData(1001, now + 31), botToken), null);
  assert.equal(validateInitData(signedInitData(1001) + "&auth_date=" + now, botToken), null);
});

test("Telegram init data rejects invalid user identifiers and malformed input", () => {
  assert.equal(validateInitData(signedInitData(0), botToken), null);
  assert.equal(validateInitData("not-init-data", botToken), null);
  assert.equal(validateInitData("", botToken), null);
});

test("requireTelegram rejects missing credentials and accepts valid signed credentials", () => {
  const previous = process.env.TELEGRAM_BOT_TOKEN;
  process.env.TELEGRAM_BOT_TOKEN = botToken;
  try {
    const missingRes = responseMock();
    let missingNext = false;
    requireTelegram({ get: () => "" }, missingRes, () => { missingNext = true; });
    assert.equal(missingRes.statusCode, 401);
    assert.equal(missingNext, false);

    const validRes = responseMock();
    let validNext = false;
    const req = { get: () => "tma " + signedInitData(1001) };
    requireTelegram(req, validRes, () => { validNext = true; });
    assert.equal(validNext, true);
    assert.equal(req.telegramUser.id, 1001);
  } finally {
    if (previous === undefined) delete process.env.TELEGRAM_BOT_TOKEN;
    else process.env.TELEGRAM_BOT_TOKEN = previous;
  }
});

test("admin middleware denies everyone when the allowlist is empty", () => {
  const previous = process.env.ADMIN_TELEGRAM_IDS;
  delete process.env.ADMIN_TELEGRAM_IDS;
  try {
    const res = responseMock();
    let next = false;
    requireAdmin({ telegramUser: { id: 1001 } }, res, () => { next = true; });
    assert.equal(res.statusCode, 503);
    assert.equal(next, false);
  } finally {
    if (previous !== undefined) process.env.ADMIN_TELEGRAM_IDS = previous;
  }
});

test("admin middleware denies non-admin Telegram accounts", () => {
  const previous = process.env.ADMIN_TELEGRAM_IDS;
  process.env.ADMIN_TELEGRAM_IDS = "1001, 2002";
  try {
    const res = responseMock();
    let next = false;
    requireAdmin({ telegramUser: { id: 3003 } }, res, () => { next = true; });
    assert.equal(res.statusCode, 403);
    assert.equal(next, false);
  } finally {
    if (previous === undefined) delete process.env.ADMIN_TELEGRAM_IDS;
    else process.env.ADMIN_TELEGRAM_IDS = previous;
  }
});

test("admin middleware permits only an exact allowlisted Telegram identifier", () => {
  const previous = process.env.ADMIN_TELEGRAM_IDS;
  process.env.ADMIN_TELEGRAM_IDS = "1001, 2002";
  try {
    const res = responseMock();
    let next = false;
    requireAdmin({ telegramUser: { id: 2002 } }, res, () => { next = true; });
    assert.equal(next, true);
    assert.equal(res.body, null);
  } finally {
    if (previous === undefined) delete process.env.ADMIN_TELEGRAM_IDS;
    else process.env.ADMIN_TELEGRAM_IDS = previous;
  }
});
