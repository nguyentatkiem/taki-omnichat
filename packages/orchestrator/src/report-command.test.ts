import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import { DEFAULT_SETTINGS, closeDb, insert, openDb, setAppSetting } from "@dotaka/db";
import { encryptSecret } from "@dotaka/shared";
import { buildReport, collectReport, renderReportText, reportDay, reportRequest, sendReportToChat } from "./daily-report.ts";
import { renderReportHtml } from "./daily-report-html.ts";
import { handleMessage } from "./telegram-assistant.ts";

/**
 * Sếp gõ "báo cáo" trên Telegram → đúng MẪU báo cáo tuần (tin chữ + file HTML: sản lượng video / SEO, reach & lượt xem từng kênh, tổng kết quảng cáo
 * tài khoản đang nối), gửi riêng cho chat đó — không để trợ lý tự viết (trước đây dài, lẫn nhiều tài khoản).
 */
let B: string;
const NOW = new Date("2026-11-09T02:00:00Z");
type Call = { method: string; chat: string; text?: string; file?: string };
const calls: Call[] = [];

beforeAll(() => {
  process.env.DB_PATH = ":memory:";
  openDb(":memory:");
  B = insert("biz", { name: "Shop", settings: { ...DEFAULT_SETTINGS, llm: { provider: "sandbox" } } }).id;
  const ch = insert("channel", { biz_id: B, platform: "facebook", kind: "page", name: "Taki Life", external_id: "P1", enabled: 1, whitelisted: 1, meta: {} });
  const y = reportDay(1, NOW);
  for (let i = 0; i < 2; i++) insert("post", { biz_id: B, channel_id: ch.id, external_id: `chrome:${i}`, kind: "reel", title: `Video ${i}`, body: "", published_at: new Date(Date.parse(y.from) + 3600_000 * (i + 2)).toISOString(), simulated: 0 });
  // 2 tài khoản quảng cáo: chỉ TAKI 01 trong whitelist
  insert("ad_account", { biz_id: B, platform: "meta", external_id: "act_1", name: "CÔNG TY TAKI 01 ( VAT)", currency: "VND", status: "active", whitelisted: 1, meta: {} });
  insert("ad_account", { biz_id: B, platform: "meta", external_id: "act_4", name: "CÔNG TY TAKI 04 (VAT)", currency: "VND", status: "active", whitelisted: 0, meta: {} });
  insert("connection", { biz_id: B, platform: "telegram", external_account_id: "9", display_name: "Bot", token_ciphertext: encryptSecret(JSON.stringify({ bot_token: "9:T" })), scopes: [], status: "active", mode: "live", config: {} });
  setAppSetting(`telegramAssistant:${B}`, { chats: [{ id: "77", name: "Sếp", at: "x" }, { id: "88", name: "Trợ lý", at: "x" }], botId: "9" });
  vi.stubGlobal("fetch", vi.fn(async (u: string, init?: RequestInit) => {
    const b = init?.body;
    const method = String(u).split("/").pop()!;
    if (b instanceof FormData) calls.push({ method, chat: String(b.get("chat_id")), file: (b.get("document") as File)?.name });
    else { const j = JSON.parse(String(b ?? "{}")); calls.push({ method, chat: String(j.chat_id ?? ""), text: j.text }); }
    return new Response(JSON.stringify({ ok: true, result: {} }));
  }));
});
afterEach(() => { calls.length = 0; });
afterAll(() => { vi.unstubAllGlobals(); closeDb(); });

const incoming = (text: string, chat = "77") => ({ chat: { id: Number(chat) }, from: { first_name: "Sếp" }, text });

describe("nhận ra yêu cầu báo cáo", () => {
  it.each([
    "báo cáo", "Báo cáo", "báo cáo.", "  BÁO CÁO  ", "báo cáo tuần", "báo cáo tuần này", "báo cáo 7 ngày", "/baocao", "/bao_cao tuan", "report",
    "cho tôi báo cáo 7 ngày", "Báo cáo tuần này nhé!", "báo cáo quảng cáo", "gửi em báo cáo kênh nhé", "báo cáo vận hành", "xin báo cáo tổng hợp",
  ])("%s → báo cáo tuần", (t) => {
    expect(reportRequest(t)).toBe("week");
  });
  it.each(["báo cáo ngày", "báo cáo hôm qua", "báo cáo hôm nay", "báo cáo vận hành ngày", "cho tôi báo cáo ngày nhé"])("%s → báo cáo ngày", (t) => {
    expect(reportRequest(t)).toBe("day");
  });
  it.each([
    "báo cáo quảng cáo tuần này so với tháng trước", "viết báo cáo cho khách", "báo cáo tài chính", "báo cáo doanh thu", "báo cáo cho khách hàng",
    "tôi cần viết một báo cáo dài 5 trang về AI", "", "xin chào", "hôm nay có gì mới", "quảng cáo tuần này thế nào",
  ])("%j → để trợ lý xử lý", (t) => {
    expect(reportRequest(t)).toBeNull();
  });
});

describe("mẫu báo cáo tuần", () => {
  it("quảng cáo chỉ tài khoản đang nối (whitelist), kể cả khi chưa chi đồng nào — nói rõ tài khoản", async () => {
    const d = await collectReport(B, NOW, "week");
    expect(d.ads.included).toBe(true);
    expect(d.ads.accounts).toEqual(["CÔNG TY TAKI 01 ( VAT)"]);
    const text = renderReportText(d);
    expect(text).toContain("**4. QUẢNG CÁO**");
    expect(text).toContain("Tài khoản: CÔNG TY TAKI 01 ( VAT) · không có quảng cáo chi tiêu trong tuần qua");
    expect(text).not.toContain("TAKI 04");
    const html = renderReportHtml(d);
    expect(html).toContain("CÔNG TY TAKI 01 ( VAT)");
    expect(html).not.toContain("TAKI 04");
    expect(html).toContain('<span class="no">4</span>Quảng cáo</h2>');
  });

  it("buildReport: cùng một mẫu cho mọi đường ra — tin chữ, HTML và tên file theo tuần", async () => {
    const r = await buildReport(B, NOW, "week");
    expect(r.file).toBe("bao-cao-tuan-2026-11-02_2026-11-08.html");
    expect(r.text).toContain("Taki Life");
    expect(r.html).toContain("Taki Life");
    expect(r.caption).toContain("Báo cáo tuần");
  });
});

describe("gửi báo cáo cho đúng chat", () => {
  it("sendReportToChat: tin chữ + file HTML chỉ tới chat hỏi, không báo chat khác", async () => {
    await sendReportToChat(B, "77", NOW, "week");
    expect(calls.map((c) => c.method)).toEqual(["sendMessage", "sendDocument"]);
    expect(calls.every((c) => c.chat === "77")).toBe(true);
    expect(calls[1].file).toBe("bao-cao-tuan-2026-11-02_2026-11-08.html");
    expect(calls[0].text).toContain("BÁO CÁO VẬN HÀNH TUẦN");
  });

  it("gõ \"báo cáo\" trên Telegram → gửi đúng mẫu cho chat đó, KHÔNG qua trợ lý", async () => {
    await handleMessage(B, "9:T", incoming("báo cáo", "88"));
    const methods = calls.filter((c) => c.method !== "sendChatAction");
    expect(methods.map((c) => c.method)).toEqual(["sendMessage", "sendDocument"]);
    expect(methods.every((c) => c.chat === "88")).toBe(true);
    expect(methods[1].file).toMatch(/^bao-cao-tuan-\d{4}-\d{2}-\d{2}_\d{4}-\d{2}-\d{2}\.html$/);
    expect(calls.some((c) => c.text?.includes("em chưa làm được"))).toBe(false);
  });

  it("câu lịch sự \"cho tôi báo cáo 7 ngày\" cũng dùng đúng mẫu, không qua trợ lý", async () => {
    await handleMessage(B, "9:T", incoming("cho tôi báo cáo 7 ngày"));
    const methods = calls.filter((c) => c.method !== "sendChatAction");
    expect(methods.map((c) => c.method)).toEqual(["sendMessage", "sendDocument"]);
    expect(methods[1].file).toMatch(/^bao-cao-tuan-/);
    expect(calls.some((c) => c.text?.includes("em chưa làm được"))).toBe(false);
  });

  it("câu khác (vd. \"báo cáo quảng cáo so với tháng trước\") vẫn đi qua trợ lý", async () => {
    await handleMessage(B, "9:T", incoming("báo cáo quảng cáo so với tháng trước"));
    expect(calls.some((c) => c.method === "sendDocument")).toBe(false);
    expect(calls.some((c) => c.text?.includes("Dạ em chưa làm được"))).toBe(true); // sandbox: trợ lý báo cần kết nối AI → chứng tỏ đã chuyển cho trợ lý
  });

  it("chat chưa ghép nối gõ \"báo cáo\" không nhận được gì", async () => {
    await handleMessage(B, "9:T", incoming("báo cáo", "999"));
    expect(calls.some((c) => c.method === "sendDocument")).toBe(false);
  });
});
