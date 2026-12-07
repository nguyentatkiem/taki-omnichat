import { beforeAll, beforeEach, describe, expect, it } from "vitest";
import { DEFAULT_SETTINGS, insert, openDb, q, update, type Row } from "@dotaka/db";
import { clearPastAdsCache, pastAdsFor, reusePastCreatives } from "./past-ads.ts";

/**
 * "Quảng cáo đã chạy": đọc quảng cáo cũ rồi chạy lại bằng đúng creative. Test dùng tài khoản demo (sandbox) — không gọi Meta thật —
 * để kiểm các cổng kiểm soát và việc ghi lại chiến dịch / quảng cáo / hành động.
 */
let B = "";
let acc: Row;
let page: Row;
const CREATIVES = [{ creativeId: "91000000001" }, { creativeId: "91000000002" }];
const input = (over: Record<string, unknown> = {}) => ({
  adAccountId: acc.id as string, channelId: page.id as string, creatives: CREATIVES, templateId: null,
  adsets: [{ dailyBudget: 200_000 }, { dailyBudget: 200_000 }], startPaused: true, actor: "ceo", ...over,
});

beforeAll(() => { openDb(":memory:"); });
beforeEach(() => {
  for (const t of ["biz", "ad_account", "channel", "campaign", "ad", "ad_candidate", "action", "kill_switch"]) { try { q.run(`DELETE FROM ${t}`); } catch { /* bảng không có ở bản này */ } }
  clearPastAdsCache();
  B = insert("biz", { name: "DOTAKA", settings: { ...DEFAULT_SETTINGS } }).id;
  acc = insert("ad_account", { biz_id: B, platform: "meta", external_id: "act_100", name: "CÔNG TY TAKI 01", currency: "VND", status: "active", whitelisted: 1, meta: {} });
  page = insert("channel", { biz_id: B, platform: "facebook", kind: "page", name: "AI Scale Up", external_id: "873", enabled: 1, whitelisted: 1, meta: {} });
});

describe("pastAdsFor (chỉ đọc)", () => {
  it("gộp theo creative, có nút + link, và lưu tạm để lần sau không gọi lại Meta", async () => {
    const r = await pastAdsFor(B, acc.id as string);
    expect(r.account.name).toBe("CÔNG TY TAKI 01");
    expect(r.creatives.map((c) => c.id).sort()).toEqual(["91000000001", "91000000002", "91000000003"]);
    const by = (id: string) => r.creatives.find((c) => c.id === id)!;
    expect(by("91000000001")).toMatchObject({ cta: "SIGN_UP", link: "https://example.com/dang-ky", objective: "sales", runnable: true, blockedReason: null });
    expect(by("91000000002")).toMatchObject({ cta: null, link: null });
    expect(await pastAdsFor(B, acc.id as string)).toBe(r); // từ bộ nhớ tạm
    expect(await pastAdsFor(B, acc.id as string, { refresh: true })).not.toBe(r);
  });
  it("tài khoản ngoài whitelist hoặc không phải Facebook bị từ chối", async () => {
    update("ad_account", acc.id as string, { whitelisted: 0 });
    await expect(pastAdsFor(B, acc.id as string)).rejects.toMatchObject({ code: "NOT_WHITELISTED" });
    const tt = insert("ad_account", { biz_id: B, platform: "tiktok", external_id: "t1", name: "TT", currency: "VND", status: "active", whitelisted: 1, meta: {} });
    await expect(pastAdsFor(B, tt.id as string)).rejects.toMatchObject({ code: "NOT_SUPPORTED" });
    await expect(pastAdsFor(B, "khong-co")).rejects.toMatchObject({ code: "NOT_FOUND" });
  });
});

describe("Trang của bài phải nằm trong whitelist", () => {
  it("bài của Trang chưa nối / chưa bật whitelist: không chạy lại được, nói rõ lý do; bật whitelist thì chạy được", async () => {
    let r = await pastAdsFor(B, acc.id as string);
    expect(r.creatives.find((c) => c.id === "91000000003")).toMatchObject({ pageId: "999000", page: null, runnable: false });
    expect(r.creatives.find((c) => c.id === "91000000003")!.blockedReason).toMatch(/chưa nối/);
    const other = insert("channel", { biz_id: B, platform: "facebook", kind: "page", name: "AI Coaching", external_id: "999000", enabled: 1, whitelisted: 0, meta: {} });
    r = await pastAdsFor(B, acc.id as string, { refresh: true });
    expect(r.creatives.find((c) => c.id === "91000000003")).toMatchObject({ page: { channelId: other.id, name: "AI Coaching" }, runnable: false });
    expect(r.creatives.find((c) => c.id === "91000000003")!.blockedReason).toMatch(/whitelist/);
    await expect(reusePastCreatives(B, input({ channelId: other.id, creatives: [{ creativeId: "91000000003" }] }))).rejects.toMatchObject({ code: "NOT_WHITELISTED" });
    update("channel", other.id as string, { whitelisted: 1 });
    r = await pastAdsFor(B, acc.id as string, { refresh: true });
    expect(r.creatives.find((c) => c.id === "91000000003")).toMatchObject({ runnable: true, blockedReason: null });
    // đúng Trang của bài thì chạy được; sai Trang thì từ chối
    await expect(reusePastCreatives(B, input({ channelId: page.id, creatives: [{ creativeId: "91000000003" }] }))).rejects.toMatchObject({ code: "INVALID" });
    await expect(reusePastCreatives(B, input({ channelId: other.id, creatives: [{ creativeId: "91000000003" }] }))).resolves.toBeTruthy();
  });
});

describe("reusePastCreatives", () => {
  it("chạy lại: ghi chiến dịch + quảng cáo (không gắn bài), tạm dừng, có hành động và đếm vào giới hạn lượt tạo/ngày", async () => {
    await pastAdsFor(B, acc.id as string);
    const r = await reusePastCreatives(B, input());
    expect(r.status).toBe("paused");
    expect(r.adsets).toHaveLength(2);
    expect(r.adsets[0].ads.map((a) => a.creativeId)).toEqual(["91000000001", "91000000002"]);
    const ads = q.all<Row>("SELECT * FROM ad WHERE biz_id = ?", B);
    expect(ads).toHaveLength(4);
    expect(ads.every((a) => a.post_id === null && a.status === "paused" && a.daily_budget === 200_000)).toBe(true);
    expect(ads[0].meta.reusedCreativeId).toBeTruthy();
    expect(q.scalar<number>("SELECT COUNT(*) FROM campaign WHERE biz_id = ?", B)).toBe(1);
    expect(q.get<Row>("SELECT * FROM action WHERE type = 'create_ad_from_creative'")).toMatchObject({ target_type: "campaign", status: "done" });
  });

  it("creative không nằm trong danh sách đã tải của tài khoản → từ chối (không nhận mã tuỳ ý)", async () => {
    await pastAdsFor(B, acc.id as string);
    await expect(reusePastCreatives(B, input({ creatives: [{ creativeId: "99999999999" }] }))).rejects.toMatchObject({ code: "INVALID" });
    expect(q.scalar<number>("SELECT COUNT(*) FROM campaign")).toBe(0);
  });
  it("máy chủ khởi động lại (mất danh sách tạm) → tự đọc lại từ Meta rồi chạy lại được, không bắt mở lại danh sách", async () => {
    await pastAdsFor(B, acc.id as string);
    clearPastAdsCache(); // như khi máy chủ khởi động lại
    const r = await reusePastCreatives(B, input());
    expect(r.adsets[0].ads.map((a) => a.creativeId)).toEqual(["91000000001", "91000000002"]);
  });
  it("chưa tải danh sách lần nào → vẫn tự đọc lại; creative thiếu nút + URL (91000000002) vẫn chạy lại y như cũ", async () => {
    const r = await reusePastCreatives(B, input({ creatives: [{ creativeId: "91000000002" }] }));
    expect(r.adsets.flatMap((s) => s.ads.map((a) => a.creativeId))).toEqual(["91000000002", "91000000002"]);
  });
  it("mất danh sách tạm mà creative không có trong tài khoản → vẫn từ chối mã tuỳ ý", async () => {
    await expect(reusePastCreatives(B, input({ creatives: [{ creativeId: "99999999999" }] }))).rejects.toMatchObject({ code: "INVALID", message: expect.stringMatching(/không nằm trong/) });
    expect(q.scalar<number>("SELECT COUNT(*) FROM campaign")).toBe(0);
  });
  it("bài của Trang khác → từ chối", async () => {
    await pastAdsFor(B, acc.id as string);
    await expect(reusePastCreatives(B, input({ creatives: [{ creativeId: "91000000001", storyId: "999_1" }] }))).rejects.toMatchObject({ code: "INVALID" });
    await expect(reusePastCreatives(B, input({ creatives: [{ creativeId: "91000000001", storyId: "873_1" }] }))).resolves.toBeTruthy(); // đúng Trang thì qua
  });
  it("chọn trùng một creative hoặc không chọn creative nào → từ chối", async () => {
    await pastAdsFor(B, acc.id as string);
    await expect(reusePastCreatives(B, input({ creatives: [CREATIVES[0], CREATIVES[0]] }))).rejects.toMatchObject({ code: "INVALID" });
    await expect(reusePastCreatives(B, input({ creatives: [] }))).rejects.toMatchObject({ code: "INVALID" });
  });
  it("Fanpage hoặc tài khoản ngoài whitelist → từ chối", async () => {
    await pastAdsFor(B, acc.id as string);
    update("channel", page.id as string, { whitelisted: 0 });
    await expect(reusePastCreatives(B, input())).rejects.toMatchObject({ code: "NOT_WHITELISTED" });
    update("channel", page.id as string, { whitelisted: 1 });
    update("ad_account", acc.id as string, { whitelisted: 0 });
    await expect(reusePastCreatives(B, input())).rejects.toMatchObject({ code: "NOT_WHITELISTED" });
  });
  it("bật ngay mà vượt trần ngân sách ngày → từ chối; để tạm dừng thì không tính trần", async () => {
    await pastAdsFor(B, acc.id as string);
    const cap = (DEFAULT_SETTINGS as any).caps.maxTotalDailyAdBudget as number;
    const big = { adsets: [{ dailyBudget: cap + 1 }] };
    await expect(reusePastCreatives(B, input({ ...big, startPaused: false }))).rejects.toMatchObject({ code: "CAP_EXCEEDED" });
    await expect(reusePastCreatives(B, input({ ...big, startPaused: true }))).resolves.toBeTruthy();
  });
  it("hết giới hạn lượt tạo/ngày → từ chối lượt tiếp theo", async () => {
    await pastAdsFor(B, acc.id as string);
    const max = (DEFAULT_SETTINGS as any).caps.maxAdsCreatedPerDay as number;
    for (let i = 0; i < max; i++) await reusePastCreatives(B, input({ adsets: [{ dailyBudget: 50_000 }] }));
    await expect(reusePastCreatives(B, input({ adsets: [{ dailyBudget: 50_000 }] }))).rejects.toMatchObject({ code: "CAP_EXCEEDED" });
  });
});
