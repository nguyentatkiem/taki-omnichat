import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import { DEFAULT_SETTINGS, closeDb, insert, openDb, setAppSetting, update } from "@dotaka/db";
import { encryptSecret } from "@dotaka/shared";
import { buildDailyReport, collectDailyReport, collectReport, dailyReportState, dailyReportSweep, renderReportText, reportDay, reportState } from "./daily-report.ts";
import { renderReportHtml } from "./daily-report-html.ts";

let B: string;
const sent: string[] = [];
beforeAll(() => {
  process.env.DB_PATH = ":memory:";
  openDb(":memory:");
  B = insert("biz", { name: "Shop", settings: { ...DEFAULT_SETTINGS, llm: { provider: "sandbox" }, autopilot: { platforms: [{ platform: "facebook", postsPerDay: 3 }] } } }).id;
  const ch = insert("channel", { biz_id: B, platform: "facebook", kind: "page", name: "Taki Life", external_id: "P1", enabled: 1, whitelisted: 1, meta: {} });
  // Kênh vệ tinh của Lái tự động → có KPI 3 video/ngày.
  update("biz", B, { settings: { ...DEFAULT_SETTINGS, llm: { provider: "sandbox" }, autopilot: { platforms: [{ platform: "facebook", postsPerDay: 3 }], satellites: [ch.id] } } });
  // hôm qua (VN) đăng 2 video qua Chrome
  const y = reportDay(1, new Date("2026-11-09T02:00:00Z"));
  for (let i = 0; i < 2; i++) insert("post", { biz_id: B, channel_id: ch.id, external_id: `chrome:${i}`, kind: "reel", title: `V${i}`, body: "", published_at: new Date(Date.parse(y.from) + 3600_000 * (i + 2)).toISOString(), simulated: 0, meta: {} });
  insert("connection", { biz_id: B, platform: "telegram", external_account_id: "9", display_name: "Bot", token_ciphertext: encryptSecret(JSON.stringify({ bot_token: "9:T" })), scopes: [], status: "active", mode: "live", config: {} });
  setAppSetting(`telegramAssistant:${B}`, { chats: [{ id: "77", name: "Sếp", at: "x" }], botId: "9" });
  vi.stubGlobal("fetch", vi.fn(async (u: string, init?: RequestInit) => {
    const b = init?.body;
    sent.push(b instanceof FormData ? `${String(u).split("/").pop()}:${(b.get("document") as File)?.name}` : String(b ?? ""));
    return new Response(JSON.stringify({ ok: true, result: {} }));
  }));
});
afterEach(() => { sent.length = 0; });
afterAll(() => { vi.unstubAllGlobals(); closeDb(); });

describe("báo cáo vận hành hằng ngày", () => {
  it("reportDay: ngày hôm qua theo giờ VN", () => {
    expect(reportDay(1, new Date("2026-11-09T02:00:00Z"))).toEqual({ day: "2026-11-08", from: "2026-11-07T17:00:00.000Z", to: "2026-11-08T17:00:00.000Z" });
  });

  it("đếm sản lượng hôm qua; Trang đăng qua Chrome báo chưa đo được", async () => {
    const t = await buildDailyReport(B, new Date("2026-11-09T02:00:00Z"));
    expect(t).toContain("BÁO CÁO VẬN HÀNH NGÀY 08/11/2026");
    expect(t).toContain("Taki Life: 2 video");
    expect(t).toContain("chưa đo được");
  });

  it("trước 9:00 không gửi; 9:00 gửi 1 lần (báo cáo tuần tắt riêng) cho chat đã ghép nối; lần quét sau không gửi trùng", async () => {
    setAppSetting(`weeklyReport:${B}`, { enabled: false });
    expect(await dailyReportSweep(new Date("2026-11-09T01:59:00Z"))).toBe(0); // 8:59 VN
    expect(await dailyReportSweep(new Date("2026-11-09T02:00:00Z"))).toBe(1); // 9:00 VN
    expect(sent.some((b) => b.includes("BÁO CÁO VẬN HÀNH"))).toBe(true);
    expect(sent).toContain("sendDocument:bao-cao-van-hanh-2026-11-08.html");
    expect(dailyReportState(B).lastDay).toBe("2026-11-09");
    expect(await dailyReportSweep(new Date("2026-11-09T02:05:00Z"))).toBe(0);
    expect(await dailyReportSweep(new Date("2026-11-10T02:00:00Z"))).toBe(1); // hôm sau gửi tiếp
  });

  it("HTML ngày: 1 file tự chứa (không tải gì từ mạng, không JS), KHÔNG có quảng cáo, tên kênh được thoát ký tự", async () => {
    const d = await collectDailyReport(B, new Date("2026-11-09T02:00:00Z"));
    d.production.rows[0].name = "<b>Kênh</b>";
    const h = renderReportHtml(d);
    expect(h.startsWith("<!doctype html>")).toBe(true);
    for (const t of ["Sản lượng &amp; KPI", "Chỉ số từng kênh", "Kết quả thu về", '<span class="no">4</span>Phân tích &amp; hướng tối ưu']) expect(h).toContain(t);
    expect(h).not.toMatch(/Quảng cáo<\/h2>|Chi tiêu QC|Chi phí \/ kết quả/);
    expect(d.ads.included).toBe(false);
    const t = renderReportText(d);
    expect(t).not.toContain("QUẢNG CÁO");
    expect(t).toContain("**4. PHÂN TÍCH TỔNG QUAN");
    expect(h).toContain("&lt;b&gt;Kênh&lt;/b&gt;");
    expect(h).not.toMatch(/<script|src="http|href="http/);
  });

  it("báo cáo tuần: 7 ngày T2→CN, KPI x7, so với tuần trước", async () => {
    const d = await collectReport(B, new Date("2026-11-09T02:00:00Z"), "week");
    expect(d.dayLabel).toBe("02/11 – 08/11/2026");
    const life = d.production.rows.find((r) => r.name === "Taki Life")!;
    expect(life).toMatchObject({ done: 2, kpi: 21 });
    const t = renderReportText(d);
    expect(t).toContain("BÁO CÁO VẬN HÀNH TUẦN 02/11 – 08/11/2026");
    expect(t).toContain("tuần trước");
    expect(t).not.toContain("hôm kia");
    const h = renderReportHtml(d);
    expect(h).toContain("<h1>Tuần 02/11 – 08/11/2026</h1>");
    expect(d.ads.included).toBe(true);
    expect(t).toContain("**4. QUẢNG CÁO**");
    expect(t).toContain("**5. PHÂN TÍCH TỔNG QUAN");
    expect(h).toContain('<span class="no">4</span>Quảng cáo</h2>');
  });

  it("lịch tuần: chỉ thứ 2 từ 8:00, 1 lần/tuần; ngày thường không gửi", async () => {
    setAppSetting(`weeklyReport:${B}`, { enabled: true });
    setAppSetting(`dailyReport:${B}`, { enabled: false });
    expect(await dailyReportSweep(new Date("2026-11-16T00:59:00Z"))).toBe(0); // T2 7:59 VN
    expect(await dailyReportSweep(new Date("2026-11-16T01:00:00Z"))).toBe(1); // T2 8:00 VN
    expect(sent).toContain("sendDocument:bao-cao-tuan-2026-11-09_2026-11-15.html");
    expect(reportState(B, "week").lastDay).toBe("2026-11-16");
    expect(await dailyReportSweep(new Date("2026-11-16T03:00:00Z"))).toBe(0); // cùng ngày không gửi lại
    expect(await dailyReportSweep(new Date("2026-11-17T01:00:00Z"))).toBe(0); // thứ 3
  });
});
