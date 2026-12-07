import { afterEach, describe, expect, it, vi } from "vitest";
import { cleanupStructure, createCampaignStructure, StructureCreateError } from "./create.ts";
import { groupPastCreatives, pastConversionOf, listPastAds, pastAdFromGraph, pastCreativeOf, pastStatsOf } from "./past-ads.ts";
import { templateTargeting } from "./targeting.ts";

/**
 * Trang "Quảng cáo đã chạy": đọc quảng cáo cũ (kể cả bài chạy ẩn) cùng nút + link của creative, rồi chạy lại bằng đúng creative_id —
 * không tạo creative / bài mới nên không vướng lỗi ứng dụng Meta ở chế độ Phát triển (100/1885183).
 */
const reply = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status });
const LANDING = "https://nguyentatkiem.com.vn/aiplus/";
const PAGE = "873080672549581";
afterEach(() => vi.unstubAllGlobals());

describe("pastCreativeOf: nút + link của quảng cáo đã chạy", () => {
  it("bài chạy ẩn dựng bằng link_data: lấy nút và link từ call_to_action", () => {
    const c = pastCreativeOf({
      id: "c1", name: "AI Power", effective_object_story_id: `${PAGE}_9`,
      object_story_spec: { page_id: PAGE, link_data: { link: LANDING, message: "Học AI", picture: "https://cdn/p.jpg", call_to_action: { type: "SIGN_UP", value: { link: LANDING } } } },
    });
    expect(c).toMatchObject({ id: "c1", cta: "SIGN_UP", link: LANDING, message: "Học AI", image: "https://cdn/p.jpg", storyId: `${PAGE}_9`, kind: "link", videoId: null, fromPost: false });
  });
  it("video_data: có mã video, loại video", () => {
    const c = pastCreativeOf({ id: "c2", object_story_spec: { page_id: PAGE, video_data: { video_id: "555", image_url: "https://cdn/t.jpg", message: "m", call_to_action: { type: "LEARN_MORE", value: { link: LANDING } } } } });
    expect(c).toMatchObject({ kind: "video", videoId: "555", cta: "LEARN_MORE", link: LANDING, image: "https://cdn/t.jpg" });
  });
  it("creative dùng lại bài có sẵn (object_story_id): nút lấy từ call_to_action_type, link ngoài Facebook mới tính là trang đích", () => {
    const c = pastCreativeOf({ id: "c3", object_story_id: `${PAGE}_7`, call_to_action_type: "SIGN_UP", link_url: `https://www.facebook.com/${PAGE}/posts/7`, thumbnail_url: "https://cdn/s.jpg" });
    expect(c).toMatchObject({ cta: "SIGN_UP", link: null, storyId: `${PAGE}_7`, image: "https://cdn/s.jpg", kind: "image", fromPost: true });
  });
  it("NO_BUTTON hoặc không có nút → cta = null; không có creative → null", () => {
    expect(pastCreativeOf({ id: "c4", call_to_action_type: "NO_BUTTON", object_story_id: `${PAGE}_1` })?.cta).toBeNull();
    expect(pastCreativeOf({ id: "c5" })?.cta).toBeNull();
    expect(pastCreativeOf(null)).toBeNull();
    expect(pastCreativeOf({})).toBeNull();
  });
  it("quảng cáo động (asset_feed_spec): lấy nút + link + chữ từ feed", () => {
    const c = pastCreativeOf({ id: "c6", asset_feed_spec: { call_to_action_types: ["SHOP_NOW"], link_urls: [{ website_url: LANDING }], bodies: [{ text: "nội dung" }], titles: [{ text: "tiêu đề" }] } });
    expect(c).toMatchObject({ cta: "SHOP_NOW", link: LANDING, message: "nội dung", headline: "tiêu đề" });
  });
});

describe("pastStatsOf", () => {
  it("kết quả theo mục tiêu chiến dịch, CPA = chi tiêu / kết quả", () => {
    const row = { spend: "600000.4", impressions: "9000", clicks: "120", actions: [{ action_type: "lead", value: "12" }, { action_type: "link_click", value: "100" }] };
    expect(pastStatsOf(row, "OUTCOME_LEADS")).toEqual({ spend: 600000, impressions: 9000, clicks: 120, results: 12, cpa: 50000 });
  });
  it("0 kết quả → CPA null (không chia cho 0); không có số liệu → toàn 0", () => {
    expect(pastStatsOf({ spend: "100", actions: [] }, "OUTCOME_SALES")).toMatchObject({ spend: 100, results: 0, cpa: null });
    expect(pastStatsOf(undefined, "OUTCOME_SALES")).toEqual({ spend: 0, impressions: 0, clicks: 0, results: 0, cpa: null });
  });
});

describe("groupPastCreatives: 1 creative = 1 dòng", () => {
  const ad = (id: string, creativeId: string | null, created: string, spend: number, results: number, objective = "OUTCOME_LEADS") => pastAdFromGraph({
    id, name: `ad ${id}`, effective_status: "PAUSED", created_time: created, adset: { id: `s${id}`, name: "Nhóm" }, campaign: { id: "k1", name: "Camp", objective },
    ...(creativeId ? { creative: { id: creativeId, call_to_action_type: "SIGN_UP", object_story_id: `${PAGE}_${creativeId}` } } : {}),
  }, { spend: String(spend), actions: [{ action_type: "lead", value: String(results) }] });

  it("gộp quảng cáo dùng chung creative, cộng số liệu, tính lại CPA, bỏ quảng cáo không có creative", () => {
    const rows = groupPastCreatives([ad("1", "cA", "2026-11-01T00:00:00+0000", 300_000, 5), ad("2", "cA", "2026-11-03T00:00:00+0000", 300_000, 5), ad("3", "cB", "2026-11-02T00:00:00+0000", 100_000, 0), ad("4", null, "2026-11-04T00:00:00+0000", 1, 1)]);
    expect(rows.map((r) => r.id)).toEqual(["cA", "cB"]); // mới chạy gần nhất lên trước
    const a = rows[0];
    expect(a.ads.map((x) => x.adId)).toEqual(["1", "2"]);
    expect(a.stats).toMatchObject({ spend: 600_000, results: 10, cpa: 60_000 });
    expect(a.lastRun).toBe("2026-11-03T00:00:00+0000");
    expect(a.objective).toBe("sales");
    expect(rows[1].stats.cpa).toBeNull();
  });
  it("mục tiêu quy về 4 loại của hệ thống (Tin nhắn / Tương tác / Truy cập / Chuyển đổi)", () => {
    const obj = (o: string) => groupPastCreatives([ad("1", "cX", "2026-11-01T00:00:00+0000", 0, 0, o)])[0].objective;
    expect([obj("OUTCOME_SALES"), obj("OUTCOME_TRAFFIC"), obj("MESSAGES"), obj("OUTCOME_ENGAGEMENT"), obj("OUTCOME_AWARENESS")]).toEqual(["sales", "traffic", "messages", "engagement", "engagement"]);
  });
});

describe("listPastAds (chỉ đọc)", () => {
  it("đọc quảng cáo + số liệu; lỗi đọc số liệu không làm mất danh sách", async () => {
    const calls: string[] = [];
    vi.stubGlobal("fetch", vi.fn(async (url: string, init?: RequestInit) => {
      const u = String(url);
      calls.push(`${init?.method ?? "GET"} ${u.split("?")[0].split("/").slice(-2).join("/")}`);
      if (u.includes("/insights")) return reply({ error: { message: "(#200) thiếu quyền ads_read", code: 200 } }, 403);
      return reply({ data: [{ id: "a1", name: "ad1", effective_status: "ACTIVE", created_time: "2026-11-01T00:00:00+0000", adset: { id: "s1", name: "N" }, campaign: { id: "k1", name: "C", objective: "OUTCOME_SALES" }, creative: { id: "c1", call_to_action_type: "SIGN_UP", object_story_id: `${PAGE}_1` } }] });
    }));
    const r = await listPastAds("t", "123");
    expect(r.statsOk).toBe(false);
    expect(r.ads).toHaveLength(1);
    expect(r.ads[0].creative?.cta).toBe("SIGN_UP");
    expect(calls.every((c) => c.startsWith("GET"))).toBe(true); // không ghi gì lên Meta
    expect(calls[0]).toBe("GET act_123/ads");
  });
});

describe("createCampaignStructure với creative dùng lại", () => {
  const spec = { adAccountId: "123", pageId: PAGE, campaignName: "Chạy lại", minorFactor: 1, objective: "messages" as const, postIds: [`${PAGE}_1`, `${PAGE}_2`],
    adsets: [{ dailyBudget: 100_000, targeting: templateTargeting({}) }, { dailyBudget: 100_000, targeting: templateTargeting({}) }] };

  it("không tạo creative mới; mỗi nhóm có đủ quảng cáo trỏ đúng creative_id cũ", async () => {
    const posted: { path: string; body: URLSearchParams }[] = [];
    let n = 0;
    vi.stubGlobal("fetch", vi.fn(async (url: string, init: RequestInit) => { posted.push({ path: String(url).split("/").pop()!, body: init.body as URLSearchParams }); return reply({ id: `new${++n}` }); }));
    const r = await createCampaignStructure("t", { ...spec, reuseCreativeIds: ["c100", "c200"] });
    expect(posted.map((p) => p.path)).toEqual(["campaigns", "adsets", "ads", "ads", "adsets", "ads", "ads"]);
    const creativesOfAds = posted.filter((p) => p.path === "ads").map((p) => JSON.parse(p.body.get("creative")!).creative_id);
    expect(creativesOfAds).toEqual(["c100", "c200", "c100", "c200"]);
    expect(r.adsets.map((a) => a.ads.map((x) => x.creativeId))).toEqual([["c100", "c200"], ["c100", "c200"]]);
  });
  it("lỗi giữa chừng: dọn chiến dịch nhưng KHÔNG xoá creative cũ của người dùng", async () => {
    const calls: string[] = [];
    vi.stubGlobal("fetch", vi.fn(async (url: string, init: RequestInit) => {
      const u = String(url);
      calls.push(`${init.method} ${u.split("/").pop()}`);
      if (init.method === "POST" && u.endsWith("/ads")) return reply({ error: { message: "creative không hợp lệ", code: 100 } }, 400);
      return reply({ id: "new1" });
    }));
    const err: any = await createCampaignStructure("t", { ...spec, reuseCreativeIds: ["c100", "c200"] }).catch((e) => e);
    expect(err).toBeInstanceOf(StructureCreateError);
    expect(err.step).toBe("ad");
    expect(err.created.creativeIds).toEqual([]);
    await cleanupStructure("t", err.created);
    const deletes = calls.filter((c) => c.startsWith("DELETE"));
    expect(deletes).toEqual(["DELETE new1"]); // chỉ chiến dịch vừa tạo
    expect(calls.join(" ")).not.toContain("c100");
  });
  it("số creative không khớp số bài → báo lỗi trước khi gọi Meta", async () => {
    const f = vi.fn(async () => reply({ id: "x" }));
    vi.stubGlobal("fetch", f);
    await expect(createCampaignStructure("t", { ...spec, reuseCreativeIds: ["c100"] })).rejects.toThrow(/không khớp/);
    expect(f).not.toHaveBeenCalled();
  });
});

describe("pastConversionOf", () => {
  it("keeps the source adset's custom conversion / pixel event for re-runs", () => {
    expect(pastConversionOf({ promoted_object: { pixel_id: "px", custom_event_type: "OTHER", custom_conversion_id: "198" } })).toEqual({ pixelId: "px", conversionEvent: null, customConversionId: "198" });
    expect(pastConversionOf({ promoted_object: { pixel_id: "px", custom_event_type: "PURCHASE" } })).toEqual({ pixelId: "px", conversionEvent: "PURCHASE", customConversionId: null });
    expect(pastConversionOf({ promoted_object: { page_id: "1" } })).toBeNull();
    expect(pastConversionOf({})).toBeNull();
  });
});
