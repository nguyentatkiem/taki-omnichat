import Fastify, { type FastifyInstance } from "fastify";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { DEFAULT_SETTINGS, closeDb, insert, openDb, q, type Row } from "@dotaka/db";
import { adScopeRule, reportForCurrentAccounts, startAdsReport, whitelistedAccounts } from "@dotaka/orchestrator";
import { errorHandler } from "./http.ts";
import { growthRoutes } from "./routes/growth.ts";

/**
 * Báo cáo quảng cáo qua Telegram (trợ lý Ngân Nguyệt) chỉ được nói về tài khoản Sếp chọn nối (whitelist). Trước đây ba endpoint số liệu không lọc
 * nên câu trả lời cộng cả nhiều tài khoản (~284 triệu) và còn tóm tắt lại báo cáo Ads cũ của các tài khoản đã gỡ.
 */
let B: string, app: FastifyInstance;
let on: Row, off: Row;
const get = (url: string) => app.inject({ method: "GET", url, headers: { "x-biz-id": B } });
const day = () => new Date().toISOString().slice(0, 10);
let n = 0;

function adIn(account: Row, spend: number, results: number, campaignName = "Camp") {
  const camp = insert("campaign", { biz_id: B, ad_account_id: account.id, platform: "meta", external_id: `c${++n}`, name: `${campaignName} ${n}`, objective: "messages", status: "active" });
  const ad = insert("ad", { biz_id: B, ad_account_id: account.id, platform: "meta", external_id: `a${++n}`, campaign_id: camp.id, name: `Ad ${n}`, status: "active", daily_budget: 500_000 });
  insert("metric_snapshot", { biz_id: B, entity_type: "ad", entity_id: ad.id, day: day(), metrics: { spend, impressions: 1000, clicks: 50, results, reach: 800 }, source: "meta", captured_at: new Date().toISOString() });
  return ad;
}

beforeAll(async () => {
  process.env.DB_PATH = ":memory:";
  openDb(":memory:");
  B = insert("biz", { name: "TAKI", settings: { ...DEFAULT_SETTINGS, llm: { provider: "sandbox" } } }).id;
  app = Fastify({ logger: false });
  app.setErrorHandler(errorHandler);
  growthRoutes(app);
  await app.ready();
});
afterAll(async () => { await app.close(); closeDb(); });
beforeEach(() => {
  for (const t of ["ad", "campaign", "ad_account", "metric_snapshot", "task", "job"]) q.run(`DELETE FROM ${t}`);
  on = insert("ad_account", { biz_id: B, platform: "meta", external_id: "act_1", name: "CÔNG TY TAKI 01 ( VAT)", currency: "VND", status: "active", whitelisted: 1, meta: {} });
  off = insert("ad_account", { biz_id: B, platform: "meta", external_id: "act_4", name: "CÔNG TY TAKI 04 (VAT)", currency: "VND", status: "active", whitelisted: 0, meta: {} });
  adIn(on, 300_000, 6);
  adIn(off, 900_000, 20);
  adIn(off, 700_000, 0);
});

describe("API số liệu quảng cáo cho trợ lý: ?whitelist=1", () => {
  it("/v1/ads: chỉ chiến dịch / ad của tài khoản đang nối; không có tham số thì như cũ (giao diện web)", async () => {
    const scoped = (await get("/v1/ads?whitelist=1")).json();
    expect(scoped).toHaveLength(1);
    expect(scoped[0].ads).toHaveLength(1);
    expect(scoped[0].ads[0].m7.spend).toBe(300_000);
    expect((await get("/v1/ads")).json()).toHaveLength(3);
  });

  it("/v1/metrics/ads: tổng chi chỉ tính tài khoản đang nối", async () => {
    const scoped = (await get("/v1/metrics/ads?whitelist=1&days=1")).json();
    expect(scoped.series.at(-1).spend).toBe(300_000);
    expect((await get("/v1/metrics/ads?days=1")).json().series.at(-1).spend).toBe(1_900_000);
  });

  it("/v1/reports/summary: chi tiêu / kết quả chỉ tài khoản đang nối, kèm tên tài khoản", async () => {
    const r = (await get("/v1/reports/summary?days=1&whitelist=1")).json();
    expect(r.totals.spend).toBe(300_000);
    expect(r.totals.results).toBe(6);
    expect(r.adAccounts).toEqual(["CÔNG TY TAKI 01 ( VAT)"]);
    const all = (await get("/v1/reports/summary?days=1")).json();
    expect(all.totals.spend).toBe(1_900_000);
    expect(all.adAccounts).toBeUndefined();
  });

  it("whitelist trống → không có số quảng cáo nào", async () => {
    q.run("UPDATE ad_account SET whitelisted = 0");
    const r = (await get("/v1/reports/summary?days=1&whitelist=1")).json();
    expect(r.totals.spend).toBe(0);
    expect((await get("/v1/ads?whitelist=1")).json()).toHaveLength(0);
  });
});

describe("báo cáo Ads mới nhất cho trợ lý", () => {
  it("báo cáo cũ phủ nhiều tài khoản / chưa ghi tài khoản KHÔNG được trả lại", async () => {
    insert("task", { biz_id: B, agent_key: "ads", title: "Báo cáo cũ (tất cả tài khoản)", status: "done", input: { table: [] }, output: { summary: "284 triệu" }, depends_on: [] });
    const r = (await get("/v1/ads/report/latest?whitelist=1")).json();
    expect(r.title).toBeUndefined();
    expect(r.notice).toContain("chay_bao_cao_ads");
    // giao diện web (không tham số) vẫn thấy báo cáo mới nhất
    expect((await get("/v1/ads/report/latest")).json().title).toBe("Báo cáo cũ (tất cả tài khoản)");
  });

  it("báo cáo mới tạo sau khi chọn tài khoản ghi đúng tài khoản và được trả lại", async () => {
    const t = startAdsReport(B);
    expect(t.input.accounts).toEqual(["CÔNG TY TAKI 01 ( VAT)"]);
    expect(t.input.table.every((r: Row) => r.spend === 300_000)).toBe(true);
    expect(t.input.table).toHaveLength(1);
    const r = (await get("/v1/ads/report/latest?whitelist=1")).json();
    expect(r.id).toBe(t.id);
    expect(r.input).toBeUndefined();
  });

  it("đổi tài khoản đang nối → báo cáo trước đó hết hiệu lực", () => {
    startAdsReport(B);
    expect(reportForCurrentAccounts(B)).not.toBeNull();
    q.run("UPDATE ad_account SET whitelisted = 1 WHERE id = ?", off.id);
    expect(reportForCurrentAccounts(B)).toBeNull();
  });
});

describe("lời dặn của Ngân Nguyệt về báo cáo quảng cáo", () => {
  it("nêu đúng tài khoản đang nối, giới hạn phạm vi và độ dài", () => {
    const rule = adScopeRule(B);
    expect(rule).toContain("CÔNG TY TAKI 01 ( VAT)");
    expect(rule).not.toContain("TAKI 04");
    expect(rule).toMatch(/KHÔNG kèm nội dung bài, video Flow/);
    expect(rule).toMatch(/Tối đa khoảng 10 dòng/);
  });
  it("whitelist trống → dặn nói rõ chưa nối tài khoản nào", () => {
    q.run("UPDATE ad_account SET whitelisted = 0");
    expect(adScopeRule(B)).toContain("CHƯA nối tài khoản quảng cáo nào");
    expect(whitelistedAccounts(B).ids).toEqual([]);
  });
  it("tên tài khoản đổi theo whitelist, không hard-code", () => {
    q.run("UPDATE ad_account SET whitelisted = 1 WHERE id = ?", off.id);
    const rule = adScopeRule(B);
    expect(rule).toContain("CÔNG TY TAKI 01 ( VAT)");
    expect(rule).toContain("CÔNG TY TAKI 04 (VAT)");
  });
});
