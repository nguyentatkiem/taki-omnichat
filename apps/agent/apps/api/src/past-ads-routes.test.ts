import Fastify, { type FastifyInstance } from "fastify";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { DEFAULT_SETTINGS, closeDb, insert, openDb, q, type Row } from "@dotaka/db";
import { clearPastAdsCache } from "@dotaka/orchestrator";
import { errorHandler } from "./http.ts";
import { connectRoutes } from "./routes/connect.ts";

/**
 * Trang "Quảng cáo đã chạy": GET /v1/ads/past (chỉ đọc) và POST /v1/ads/reuse (chạy lại bằng đúng creative). DB :memory:, tài khoản demo — không gọi Facebook.
 */
let B: string, app: FastifyInstance, acc: Row, page: Row;
const get = (url: string) => app.inject({ method: "GET", url, headers: { "x-biz-id": B } });
const post = (url: string, payload: unknown) => app.inject({ method: "POST", url, payload: payload as any, headers: { "x-biz-id": B } });
const body = (over: Record<string, unknown> = {}) => ({
  adAccountId: acc.id, channelId: page.id, templateId: null, dailyBudget: 300_000, startPaused: true, confirm: true,
  creatives: [{ creativeId: "91000000001" }, { creativeId: "91000000002" }], ...over,
});

beforeAll(async () => {
  process.env.DB_PATH = ":memory:";
  openDb(":memory:");
  B = insert("biz", { name: "Shop Lan", settings: { ...DEFAULT_SETTINGS, llm: { provider: "sandbox" } } }).id;
  app = Fastify({ logger: false });
  app.setErrorHandler(errorHandler);
  connectRoutes(app);
  await app.ready();
});
afterAll(async () => { await app.close(); closeDb(); });
beforeEach(() => {
  for (const t of ["ad", "campaign", "ad_candidate", "post", "post_ad_link", "ad_account", "channel", "ad_template", "job", "action"]) q.run(`DELETE FROM ${t}`);
  clearPastAdsCache();
  acc = insert("ad_account", { biz_id: B, platform: "meta", external_id: "act_1", name: "CÔNG TY TAKI 01", currency: "VND", status: "active", whitelisted: 1, meta: {} });
  page = insert("channel", { biz_id: B, platform: "facebook", kind: "page", name: "AI Scale Up", external_id: "P1", enabled: 1, whitelisted: 1, meta: {} });
});

describe("GET /v1/ads/past", () => {
  it("trả creative đã gộp kèm nút + URL; không ghi gì vào hệ thống", async () => {
    const r = await get(`/v1/ads/past?adAccountId=${acc.id}`);
    expect(r.statusCode).toBe(200);
    const j = r.json();
    expect(j.creatives[0]).toMatchObject({ id: "91000000001", cta: "SIGN_UP", link: "https://example.com/dang-ky" });
    expect(q.scalar<number>("SELECT COUNT(*) FROM campaign")).toBe(0);
    expect(q.scalar<number>("SELECT COUNT(*) FROM ad")).toBe(0);
  });
  it("tài khoản ngoài whitelist / không tồn tại bị từ chối", async () => {
    q.run("UPDATE ad_account SET whitelisted = 0");
    const off = await get(`/v1/ads/past?adAccountId=${acc.id}`);
    expect(off.statusCode).toBe(400);
    expect(off.json().code).toBe("NOT_WHITELISTED");
    expect((await get("/v1/ads/past?adAccountId=khong-co")).statusCode).toBe(404);
  });
});

describe("POST /v1/ads/reuse", () => {
  it("tạo chiến dịch từ creative cũ, tạm dừng, ghi 1 chiến dịch + quảng cáo không gắn bài", async () => {
    await get(`/v1/ads/past?adAccountId=${acc.id}`);
    const r = await post("/v1/ads/reuse", body({ adsets: [{}, {}] }));
    expect(r.statusCode).toBe(200);
    const j = r.json();
    expect(j.status).toBe("paused");
    expect(j.adsets).toHaveLength(2);
    expect(q.scalar<number>("SELECT COUNT(*) FROM campaign WHERE biz_id = ?", B)).toBe(1);
    const ads = q.all<Row>("SELECT * FROM ad WHERE biz_id = ?", B);
    expect(ads).toHaveLength(4);
    expect(ads.every((a) => a.post_id === null && a.daily_budget === 300_000)).toBe(true);
  });
  it("bắt buộc xác nhận (confirm) và mã creative hợp lệ", async () => {
    await get(`/v1/ads/past?adAccountId=${acc.id}`);
    expect((await post("/v1/ads/reuse", { ...body(), confirm: false })).statusCode).toBe(400);
    expect((await post("/v1/ads/reuse", body({ creatives: [{ creativeId: "abc" }] }))).statusCode).toBe(400);
    expect((await post("/v1/ads/reuse", body({ creatives: [] }))).statusCode).toBe(400);
    expect(q.scalar<number>("SELECT COUNT(*) FROM campaign")).toBe(0);
  });
  it("creative không có trong danh sách đã tải của tài khoản → từ chối", async () => {
    await get(`/v1/ads/past?adAccountId=${acc.id}`);
    const r = await post("/v1/ads/reuse", body({ creatives: [{ creativeId: "99999999999" }] }));
    expect(r.statusCode).toBe(400);
    expect(q.scalar<number>("SELECT COUNT(*) FROM campaign")).toBe(0);
  });
});
