import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { DEFAULT_SETTINGS, closeDb, getAppSetting, insert, openDb, q, setAppSetting, type Row } from "@dotaka/db";
import { encryptSecret } from "@dotaka/shared";
import { configureOmnichatOwner, handleIncoming, sendBotMessage } from "@dotaka/chat-engine";
import { OWNERSHIP_KEY, ownedByOmnichat, parseOwnership, refreshOwnership } from "./omnichat-ownership.ts";
import { sendZaloFollowUp, syncZalo } from "./zalo-followup.ts";

/**
 * GĐ3 bước 13 (ADR 0015): Agentic AI im lặng trên kênh bộ AI OmniChat (ZL CRM) đang lo.
 *  - hỏi ZL CRM (route nội bộ /ownership); lỗi → giữ bản cũ; chưa cấu hình → tắt, như trước;
 *  - zalo.sync bỏ qua nick do OmniChat lo; mọi nick đều do OmniChat lo → không hỏi danh sách hội thoại;
 *  - Messenger trên Fanpage đã nối Chatwoot: lưu + chấm, KHÔNG gửi gì (trả lời, chăm khách, follow-up);
 *  - follow-up Zalo của nick đã chuyển: không gửi kể cả Sếp đã duyệt.
 * ZL CRM / ZL-CRM là fetch giả; DB :memory:.
 */
let B: string;
const PAGE = "104857600123456";
const NICK = "nick1";
const ENV = { OPC_INTERNAL_TOKEN: "tok-test", CRM_INTERNAL_URL: "http://crm.test/" } as NodeJS.ProcessEnv;
const ok = (o: unknown) => new Response(JSON.stringify(o), { status: 200 });
const own = (zalo: string[], pages: string[]) => setAppSetting(OWNERSHIP_KEY, { zaloAccountIds: zalo, messengerPageIds: pages, generatedAt: "2026-12-08T03:00:00.000Z", fetchedAt: "2026-12-08T03:00:00.000Z" });

beforeAll(() => {
  process.env.DB_PATH = ":memory:";
  openDb(":memory:");
  B = insert("biz", { name: "Shop Hoa", settings: { ...DEFAULT_SETTINGS, quietHours: [0, 0], llm: { provider: "sandbox" } } }).id;
  insert("connection", {
    biz_id: B, platform: "zlcrm", external_account_id: "http://zl.test", token_ciphertext: encryptSecret(JSON.stringify({ api_key: "k" })), status: "active", mode: "live",
    config: { base_url: "http://zl.test", cursor: new Date(Date.now() - 3600_000).toISOString(), accounts: [] },
  });
  insert("channel", { biz_id: B, platform: "facebook", kind: "page", external_id: PAGE, name: "TAKI Page", enabled: 1, meta: {} });
  configureOmnichatOwner(ownedByOmnichat);
});
beforeEach(() => own([], []));
afterEach(() => vi.unstubAllGlobals());
afterAll(() => { configureOmnichatOwner(() => false); closeDb(); });

describe("parseOwnership", () => {
  it("nhận đúng dạng, bỏ trùng + sắp xếp; sai dạng / id lạ → null (giữ bản cũ)", () => {
    expect(parseOwnership({ zaloAccountIds: ["b", "a", "a"], messengerPageIds: [PAGE], generatedAt: "x" }, "t")).toEqual({ zaloAccountIds: ["a", "b"], messengerPageIds: [PAGE], generatedAt: "x", fetchedAt: "t" });
    expect(parseOwnership(null, "t")).toBeNull();
    expect(parseOwnership({ zaloAccountIds: [], messengerPageIds: [] }, "t")).toBeNull();
    expect(parseOwnership({ zaloAccountIds: ["a b; DROP"], messengerPageIds: [], generatedAt: "x" }, "t")).toBeNull();
    expect(parseOwnership({ zaloAccountIds: [], messengerPageIds: ["12"], generatedAt: "x" }, "t")).toBeNull();
  });
});

describe("refreshOwnership", () => {
  it("chưa có OPC_INTERNAL_TOKEN → không gọi mạng, không đổi gì", async () => {
    const f = vi.fn();
    const r = await refreshOwnership({ fetch: f as any, env: {} as NodeJS.ProcessEnv });
    expect(r).toMatchObject({ ok: false, skipped: expect.stringContaining("OPC_INTERNAL_TOKEN") });
    expect(f).not.toHaveBeenCalled();
  });

  it("hỏi đúng route + token nội bộ, lưu lại; ZL CRM lỗi / dữ liệu sai → GIỮ bản cũ", async () => {
    const f = vi.fn(async () => ok({ zaloAccountIds: [NICK], messengerPageIds: [PAGE], generatedAt: "g1" }));
    expect(await refreshOwnership({ fetch: f as any, env: ENV })).toEqual({ ok: true, zalo: 1, pages: 1, changed: true });
    const [url, init] = f.mock.calls[0] as unknown as [string, RequestInit];
    expect(url).toBe("http://crm.test/api/internal/agent/ownership");
    expect((init.headers as Row)["x-opc-internal-token"]).toBe("tok-test");
    expect(getAppSetting<Row>(OWNERSHIP_KEY)).toMatchObject({ zaloAccountIds: [NICK], messengerPageIds: [PAGE] });

    expect(await refreshOwnership({ fetch: (async () => new Response("x", { status: 500 })) as any, env: ENV })).toMatchObject({ ok: false, kept: true });
    expect(await refreshOwnership({ fetch: (async () => ok({ hello: 1 })) as any, env: ENV })).toMatchObject({ ok: false, kept: true });
    expect(await refreshOwnership({ fetch: (async () => { throw new Error("ECONNREFUSED"); }) as any, env: ENV })).toMatchObject({ ok: false, kept: true });
    expect(getAppSetting<Row>(OWNERSHIP_KEY)).toMatchObject({ zaloAccountIds: [NICK], messengerPageIds: [PAGE] });
  });
});

describe("Messenger trên Fanpage bộ AI OmniChat đang lo", () => {
  it("tin khách: lưu + chấm, không gửi gì; bot / chăm khách gửi → bị chặn trước khi gọi kênh", async () => {
    own([], [PAGE]);
    const r = await handleIncoming(B, { channel: "messenger", externalConversationId: "psid-1", customerName: "Khách A", text: "Khoá học giá bao nhiêu ạ?", messageId: "mid-1", pageExternalId: PAGE });
    expect(r.replied).toBe(false);
    const conv = q.get<Row>("SELECT * FROM conversation WHERE biz_id = ? AND external_id = 'psid-1'", B)!;
    expect(q.all<Row>("SELECT sender FROM message WHERE conversation_id = ?", conv.id).map((m) => m.sender)).toEqual(["customer"]);
    expect(conv.state).toBe("human_active"); // đi đúng đường "kênh tắt bot": giao người, không soạn trả lời
    await expect(sendBotMessage(B, conv.id, "Dạ em chào anh", { kind: "nurture_reminder" }, "k1")).rejects.toMatchObject({ code: "OMNICHAT_OWNED" });
    expect(q.scalar<number>("SELECT COUNT(*) FROM message WHERE conversation_id = ? AND direction = 'out'", conv.id)).toBe(0);
  });

  it("Trang không do OmniChat lo → không bị chặn; hội thoại cũ chưa ghi Trang + doanh nghiệp chỉ 1 Trang → tính theo Trang đó", () => {
    own([], [PAGE]);
    expect(ownedByOmnichat({ channel: "messenger", biz_id: B, ext: { pageId: "999999999999" } })).toBe(false);
    expect(ownedByOmnichat({ channel: "messenger", biz_id: B, ext: {} })).toBe(true);
    expect(ownedByOmnichat({ channel: "website", biz_id: B, ext: {} })).toBe(false);
    own([], []);
    expect(ownedByOmnichat({ channel: "messenger", biz_id: B, ext: { pageId: PAGE } })).toBe(false);
  });
});

describe("zalo.sync + follow-up Zalo", () => {
  const sentAt = () => new Date(Date.now() - 60_000).toISOString();
  function mockZl(accounts: string[], convs: { id: string; nick: string }[]) {
    const calls: string[] = [];
    vi.stubGlobal("fetch", vi.fn(async (url: string) => {
      const u = String(url);
      calls.push(u);
      if (u.includes("/api/public/zalo-accounts")) return ok({ accounts: accounts.map((id) => ({ id, displayName: `Nick ${id}`, status: "connected" })) });
      const m = /\/api\/public\/conversations\/([^/]+)\/messages/.exec(u);
      if (m) return ok({ messages: [{ id: `m-${m[1]}`, senderType: "contact", senderName: "Khách", content: "Cho em hỏi giá", contentType: "text", sentAt: sentAt() }] });
      if (u.includes("/api/public/conversations")) {
        return ok({ conversations: convs.map((c) => ({ id: c.id, externalThreadId: `t-${c.id}`, threadType: "user", zaloAccountId: c.nick, lastMessageAt: sentAt(), contact: { fullName: "Khách", phone: null }, zaloAccount: { displayName: `Nick ${c.nick}` } })) });
      }
      return ok({});
    }));
    return calls;
  }
  const rewind = () => q.run("UPDATE connection SET config = json_set(config, '$.cursor', ?) WHERE biz_id = ? AND platform = 'zlcrm'", new Date(Date.now() - 3600_000).toISOString(), B);

  it("nick do OmniChat lo → không đọc tin hội thoại của nick đó; nick khác vẫn như cũ", async () => {
    own([NICK], []);
    rewind();
    const calls = mockZl([NICK, "nick2"], [{ id: "zc-own", nick: NICK }, { id: "zc-old", nick: "nick2" }]);
    const r = await syncZalo(B, "test");
    expect(r).toMatchObject({ conversations: 2, inbound: 1, omnichat: 1 });
    expect(calls.some((u) => u.includes("/conversations/zc-own/messages"))).toBe(false);
    expect(q.get("SELECT id FROM conversation WHERE biz_id = ? AND external_id = 'zl:zc-own'", B)).toBeUndefined();
    expect(q.get("SELECT id FROM conversation WHERE biz_id = ? AND external_id = 'zl:zc-old'", B)).toBeTruthy();
  });

  it("mọi nick đều do OmniChat lo → không hỏi danh sách hội thoại, dời con trỏ", async () => {
    own([NICK, "nick2"], []);
    rewind();
    const before = Date.now();
    const calls = mockZl([NICK, "nick2"], [{ id: "zc-x", nick: NICK }]);
    const r = await syncZalo(B, "test");
    expect(r).toMatchObject({ conversations: 0, omnichat: 2 });
    expect(calls.filter((u) => u.includes("/api/public/conversations"))).toEqual([]);
    const cursor = q.get<Row>("SELECT config FROM connection WHERE biz_id = ? AND platform = 'zlcrm'", B)!.config.cursor;
    expect(new Date(cursor).getTime()).toBeGreaterThanOrEqual(before - 1000);
  });

  it("follow-up Zalo của nick đã chuyển: không gửi kể cả Sếp đã duyệt, lịch dừng", async () => {
    own([NICK], []);
    const conv = insert("conversation", {
      biz_id: B, channel: "zalo", external_id: "zl:zc-f", customer_ref: "cust_zl:zc-f", customer_name: "Khách F", state: "awaiting_customer",
      tags: [], unread: 0, ext: { zaloAccountId: NICK, threadId: "t-f", threadType: "user" },
    });
    const plan = insert("follow_up_plan", { biz_id: B, conversation_id: conv.id, template: "zalo_followup", step: 0, status: "awaiting_approval", next_at: new Date().toISOString(), meta: {} });
    const f = vi.fn();
    vi.stubGlobal("fetch", f);
    await expect(sendZaloFollowUp(B, plan.id, "Dạ anh còn quan tâm không ạ?", "ceo")).rejects.toMatchObject({ code: "OMNICHAT_OWNED" });
    expect(f).not.toHaveBeenCalled();
    expect(q.get<Row>("SELECT status FROM follow_up_plan WHERE id = ?", plan.id)!.status).toBe("stopped");
    expect(q.scalar<number>("SELECT COUNT(*) FROM message WHERE conversation_id = ?", conv.id)).toBe(0);
  });
});
