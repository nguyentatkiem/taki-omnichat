import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import { DEFAULT_SETTINGS, closeDb, getAppSetting, insert, openDb, setAppSetting } from "@dotaka/db";
import { encryptSecret } from "@dotaka/shared";
import { createTelegramInvite, revokeTelegramInvite, telegramAssistantStatus } from "./telegram-assistant.ts";

let B: string;
beforeAll(() => {
  process.env.DB_PATH = ":memory:";
  openDb(":memory:");
  B = insert("biz", { name: "Shop", settings: { ...DEFAULT_SETTINGS, llm: { provider: "sandbox" } } }).id;
});
afterEach(() => vi.unstubAllGlobals());
afterAll(() => closeDb());

describe("Ngân Nguyệt trên Telegram — đổi Bot token", () => {
  it("dán token bot mới → quên tên bot, offset, mã ghép nối của bot cũ; link ghép nối trỏ bot mới", async () => {
    setAppSetting(`telegramAssistant:${B}`, { chats: [], botId: "111", offset: 49017676, bot: { username: "old_bot", name: "Old" }, pair: { code: "123456", until: new Date(Date.now() + 600_000).toISOString() } });
    insert("connection", { biz_id: B, platform: "telegram", external_account_id: "222", display_name: "Bot mới", token_ciphertext: encryptSecret(JSON.stringify({ bot_token: "222:NEW" })), scopes: [], status: "active", mode: "live", config: {} });
    vi.stubGlobal("fetch", vi.fn(async () => new Response(JSON.stringify({ ok: true, result: { username: "new_bot", first_name: "New" } }))));
    const st = await telegramAssistantStatus(B);
    expect(st.bot).toEqual({ username: "new_bot", name: "New" });
    expect(st.pair).toBeNull();
    const saved = getAppSetting<any>(`telegramAssistant:${B}`);
    expect(saved).toMatchObject({ botId: "222", offset: 0 });
  });

  it("mã vĩnh viễn: tạo, có link bot, thu hồi", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => new Response(JSON.stringify({ ok: true, result: { username: "new_bot", first_name: "New" } }))));
    const st = await createTelegramInvite(B, "t");
    expect(st.invite!.code).toMatch(/^[A-Z2-9]{10}$/);
    expect(st.invite!.link).toBe(`https://t.me/new_bot?start=${st.invite!.code}`);
    expect((await revokeTelegramInvite(B, "t")).invite).toBeNull();
  });
});
