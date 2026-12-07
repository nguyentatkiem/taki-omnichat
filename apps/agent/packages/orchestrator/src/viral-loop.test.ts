import { beforeAll, beforeEach, describe, expect, it } from "vitest";
import { DEFAULT_SETTINGS, insert, openDb, q, update } from "@dotaka/db";
import { autopilotSettings, autopilotTick, saveAutopilotSettings, setAutopilotEnabled, videoRetryBlocked, viralJumpQueue } from "./autopilot.ts";
import { VIRAL_DEFAULTS, applyScrapedViews, channelViralPosts, matchScraped, nextViralSeries, pickWinners, splitSeries, viralPending, viralSeries } from "./viral-loop.ts";

let B = "", CH = "";
// 10:00 giờ VN
const NOW = new Date("2026-11-10T03:00:00Z");
const hoursAgo = (h: number) => new Date(NOW.getTime() - h * 3600_000).toISOString();

/** 1 video đã đăng thật của kênh, có lượt xem đọc từ Business Suite. goalId = chiến dịch sinh ra nó (mặc định: chiến dịch thường). */
function reel(title: string, views: number | null, ageHours: number, goalId?: string) {
  const g = goalId ?? insert("goal", { biz_id: B, title: "Thường", description: "", template: "weekly_content", status: "done", params: { autopilot: { key: `k:${title}`, platform: "facebook", channelId: CH, product: "sp-goc", videoSkills: ["skill-goc"], contentCount: 3 } } }).id;
  if (!goalId) q.run("UPDATE goal SET created_at = '2026-11-01T00:00:00.000Z' WHERE id = ?", g); // chiến dịch cũ, không tính vào chỉ tiêu hôm nay
  const ci = insert("content_item", { biz_id: B, goal_id: g, agent_key: "creative", kind: "video", channel: "facebook", title, status: "published",
    body: `Caption của ${title}\n#Tag\n\n---\nLời thoại:\n[Cảnh 1] Hook của ${title}.\n[Cảnh 2] Thân bài.\n[Cảnh 3] Câu chốt?` });
  return insert("post", { biz_id: B, channel_id: CH, external_id: `x:${title}`, content_item_id: ci.id, kind: "reel", title, body: `Caption của ${title}\n#Tag`, published_at: hoursAgo(ageHours),
    ad_status: "none", simulated: 0, meta: views == null ? {} : { views, viewsAt: NOW.toISOString() } }).id as string;
}

beforeAll(() => { openDb(":memory:"); });
beforeEach(() => {
  for (const t of ["biz", "dna_profile", "goal", "task", "content_item", "approval", "job", "audit_log", "publish_job", "channel", "post", "post_metric_snapshot", "creative_job"]) q.run(`DELETE FROM ${t}`);
  B = insert("biz", { name: "TAKI", timezone: "Asia/Ho_Chi_Minh", currency: "VND", settings: { ...DEFAULT_SETTINGS } }).id;
  insert("dna_profile", { biz_id: B, version: 1, status: "active", created_by: "test", data: { products: [{ key: "sp", name: "AI Power" }, { key: "sp-goc", name: "AI Solo", noMention: true }] } });
  CH = insert("channel", { biz_id: B, kind: "page", platform: "facebook", name: "Taki Life", external_id: "life", enabled: 1, meta: { autoPublish: true } }).id;
  saveAutopilotSettings(B, { platforms: [{ platform: "facebook", postsPerDay: 3 }], satellites: [CH], videoMode: "flow_auto", contentFormat: "video", useScout: false, notifyTelegram: false }, "test");
  setAutopilotEnabled(B, true, "test");
});

describe("chọn video vượt trội trong 1 lứa", () => {
  const cohort = (views: number[], age = 48) => views.map((v, i) => ({ id: `p${i}`, views: v, ageHours: age }));
  it("đúng 4 tầng trong sơ đồ của Sếp: mỗi tầng chọn 2 video khoanh tròn", () => {
    const cfg = { ...VIRAL_DEFAULTS, minViews: 0 };
    expect(pickWinners(cohort([100, 200, 100, 100, 1000, 3000, 100, 100]), cfg).ids).toEqual(["p5", "p4"]);
    expect(pickWinners(cohort([1000, 2000, 3000, 1000, 10000, 1000, 5000, 2000]), cfg).ids).toEqual(["p4", "p6"]);
    expect(pickWinners(cohort([10000, 9000, 8000, 7000, 11000, 20000, 25000, 8000]), cfg).ids).toEqual(["p6", "p5"]);
    expect(pickWinners(cohort([20000, 21000, 100000, 10000, 20000, 200000, 5000, 10000]), cfg).ids).toEqual(["p5", "p2"]);
  });
  it("số liệu thật kênh Life: 3K và 1K thắng, 723 / 712 không lọt (chỉ lấy 2 video cao nhất)", () => {
    const r = pickWinners(cohort([164, 1000, 3000, 226, 723, 299, 246, 712, 4]), VIRAL_DEFAULTS);
    expect(r.ids).toEqual(["p2", "p1"]);
    expect(r.median).toBe(299);
  });
  it("cả lứa ngang nhau, hoặc dưới sàn lượt xem, hoặc chưa đủ video đủ tuổi → không kết luận", () => {
    expect(pickWinners(cohort([900, 1000, 1100, 950, 1050, 1200]), VIRAL_DEFAULTS).ids).toEqual([]);
    expect(pickWinners(cohort([10, 12, 40, 8, 9, 11]), VIRAL_DEFAULTS).ids).toEqual([]); // 40 gấp 4 lần nhưng dưới sàn 500
    expect(pickWinners(cohort([100, 100, 100, 5000, 100, 100], 2), VIRAL_DEFAULTS).ids).toEqual([]); // mới đăng 2 giờ
  });
  it("video còn mới mà đã vọt vẫn được chọn, nhưng không tính vào trung vị", () => {
    const posts = [...cohort([100, 120, 90, 110, 100]), { id: "new", views: 4000, ageHours: 3 }];
    const r = pickWinners(posts, VIRAL_DEFAULTS);
    expect(r.ids).toEqual(["new"]);
    expect(r.median).toBe(100);
  });
});

describe("chia chuỗi", () => {
  it("có lượt xem: mỗi nguồn tối thiểu 2 video, còn lại chia theo lượt xem", () => {
    const per = (w: number[]) => { const out = w.map(() => 0); splitSeries(10, w.length, 3, w).forEach((x) => { out[x.source] += x.count; }); return out; };
    expect(per([156200, 6855])).toEqual([8, 2]);
    expect(per([3059, 1225])).toEqual([6, 4]);
    expect(per([1000, 1000])).toEqual([5, 5]);
    expect(splitSeries(10, 2, 3, [156200, 6855])).toEqual([{ source: 0, count: 3, slot: 0 }, { source: 1, count: 2, slot: 0 }, { source: 0, count: 3, slot: 3 }, { source: 0, count: 2, slot: 6 }]);
  });
  it("10 video cho 2 video gốc = 5 + 5, mỗi chiến dịch ≤ 3 video, xen kẽ nguồn, góc khai thác không trùng", () => {
    expect(splitSeries(10, 2)).toEqual([{ source: 0, count: 3, slot: 0 }, { source: 1, count: 3, slot: 0 }, { source: 0, count: 2, slot: 3 }, { source: 1, count: 2, slot: 3 }]);
    expect(splitSeries(10, 1).map((x) => x.count)).toEqual([3, 3, 3, 1]);
    expect(splitSeries(10, 3).reduce((a, x) => a + x.count, 0)).toBe(10);
  });
});

describe("ghép lượt xem đọc từ Business Suite", () => {
  it("ghép theo dòng đầu caption, bỏ hashtag và dấu câu", () => {
    const a = reel("A", null, 30), b = reel("B", null, 30);
    const row = (text: string, views: number) => ({ text, date: "", reach: 0, views, engagement: 0, reactions: 0, comments: 0, shares: 0 });
    const m = matchScraped([{ id: a, body: "Caption của A\n#Tag", title: "A" }, { id: b, body: "Caption của B\n#Tag", title: "B" }], [row("Caption của B #Tag", 3000), row("Bài khác hẳn không liên quan", 9), row("caption của a", 164)]);
    expect(m.get(a)?.views).toBe(164);
    expect(m.get(b)?.views).toBe(3000);
    expect(applyScrapedViews(B, CH, [row("Caption của B", 3000), row("Caption của A", 164)], NOW).matched).toBe(2);
    expect(channelViralPosts(B, CH, NOW).map((p) => p.views)).toEqual([164, 3000]);
  });
  it("bảng không có cột lượt xem (mọi dòng 0) → không ghi đè", () => {
    const a = reel("A", 500, 30);
    applyScrapedViews(B, CH, [{ text: "Caption của A", date: "", reach: 0, views: 0, engagement: 0, reactions: 0, comments: 0, shares: 0 }], NOW);
    expect(q.get<any>("SELECT meta FROM post WHERE id = ?", a).meta.views).toBe(500);
  });
});

describe("lái tự động + feedback loop viral", () => {
  const life = () => [4, 712, 246, 299, 723, 226, 3000].map((v, i) => reel(`Video ${i + 1}`, v, 100 - i * 10)).concat([reel("Vàng cưới", 1000, 23), reel("Quạt trần", 164, 2)]);

  it("mặc định bật cho mọi doanh nghiệp, kể cả cấu hình lưu từ trước khi có rule", () => {
    expect(autopilotSettings(B).viralLoop).toEqual(VIRAL_DEFAULTS);
  });

  it("kênh có 2 video vượt trội → mở ngay chuỗi 10 video tầng 2 theo đúng 2 video đó, luồng thường nhường", async () => {
    const ids = life();
    const run = await autopilotTick(B, { now: NOW });
    const viral = run.created.filter((c) => c.viral);
    expect(viral).toHaveLength(4);
    expect(run.created).toHaveLength(4); // không mở thêm chiến dịch thường
    const goals = q.all<any>("SELECT * FROM goal WHERE json_extract(params, '$.autopilot.viral.seriesId') IS NOT NULL ORDER BY json_extract(params, '$.autopilot.key')");
    expect(goals.map((g) => g.params.autopilot.contentCount)).toEqual([3, 3, 3, 1]); // 3.000 lượt xem nhận 7 video, 1.000 nhận 3
    expect(goals.map((g) => g.params.autopilot.viral.source)).toEqual([ids[6], ids[7], ids[6], ids[6]]);
    const g = goals[0];
    expect(g.params.autopilot).toMatchObject({ channelId: CH, blockNow: true, videoSkills: ["skill-goc"], viral: { tier: 2, parent: null, size: 10, channelId: CH } });
    expect(g.params.autopilot.rotationSeq).toBeUndefined();
    expect(g.title).toContain("Chuỗi viral tầng 2");
    expect(g.description).toContain("CHUỖI VIRAL TẦNG 2");
    expect(g.description).toContain("3.000 lượt xem");
    expect(g.params.autopilot.product).toBe("sp-goc"); // đúng sản phẩm của video gốc, không phải sản phẩm đang tới lượt xoay vòng
    expect(g.description).toContain("Hook của Video 7"); // kịch bản thật của video gốc đi kèm brief
    expect(viralPending(B, CH, NOW)).toBe(10);
    // Lượt sau: không mở trùng, không mở chuỗi thứ hai từ 723 / 712, luồng thường vẫn nhường.
    const again = await autopilotTick(B, { now: new Date(NOW.getTime() + 15 * 60_000) });
    expect(again.created).toHaveLength(0);
    expect(viralSeries(B, CH)).toHaveLength(1);
  });

  it("không có video vượt trội → chạy như cũ", async () => {
    [300, 320, 280, 310, 305, 290].forEach((v, i) => reel(`V${i}`, v, 90 - i));
    const run = await autopilotTick(B, { now: NOW });
    expect(run.created.some((c) => c.viral)).toBe(false);
    expect(run.created).toHaveLength(1);
  });

  it("tắt rule → không mở chuỗi", async () => {
    life();
    saveAutopilotSettings(B, { viralLoop: { ...VIRAL_DEFAULTS, enabled: false } }, "test");
    expect((await autopilotTick(B, { now: NOW })).created.some((c) => c.viral)).toBe(false);
  });

  it("tầng 2 → tầng 3: trong chuỗi lại chọn video vượt trội; video thắng cũ không dùng lại", async () => {
    life();
    await autopilotTick(B, { now: NOW });
    const [s2] = viralSeries(B, CH);
    // 10 video của chuỗi tầng 2 đã đăng ≥ 24 giờ, 2 video vọt hẳn.
    const later = new Date(NOW.getTime() + 5 * 86400_000);
    const views = [1000, 2000, 3000, 1000, 10000, 1000, 5000, 2000, 1500, 1200];
    views.forEach((v, i) => {
      const id = reel(`T2-${i}`, v, 0, s2.goalIds[i % s2.goalIds.length]);
      update("post", id, { published_at: new Date(later.getTime() - (30 + i) * 3600_000).toISOString() });
    });
    for (const g of s2.goalIds) update("goal", g, { status: "done" });
    q.run("UPDATE goal SET params = json_set(params, '$.autopilot.contentCount', 0) WHERE json_extract(params, '$.autopilot.viral.seriesId') = ?", s2.seriesId); // coi như chuỗi đã đăng hết
    const next = nextViralSeries(B, CH, VIRAL_DEFAULTS, later)!;
    expect(next).toMatchObject({ tier: 3, parent: s2.seriesId });
    expect(next.sources.map((p) => p.views)).toEqual([10000, 5000]);
    const run = await autopilotTick(B, { now: later });
    expect(run.created.filter((c) => c.viral)).toHaveLength(4);
    const all = viralSeries(B, CH);
    expect(all.map((s) => s.tier).sort()).toEqual([2, 3]);
    expect(nextViralSeries(B, CH, VIRAL_DEFAULTS, later)).toBeNull(); // chuỗi tầng 3 còn dở → chưa mở thêm
  });

  it("chuỗi cũ còn dở: video bứt phá (156K so với chuỗi đang làm theo video 3K) vẫn mở chuỗi mới ngay, tín hiệu thường thì chờ", async () => {
    life();
    await autopilotTick(B, { now: NOW });
    expect(viralPending(B, CH, NOW)).toBe(10);
    // Hôm sau: 3 video mới, chưa đủ 5 video cùng lứa; mức thường lấy từ cả các video cũ.
    const later = new Date(NOW.getTime() + 28 * 3600_000);
    const mk = (title: string, views: number, age: number) => update("post", reel(title, views, 0), { published_at: new Date(later.getTime() - age * 3600_000).toISOString() });
    mk("Chê vợ nhẹ", 900, 26);
    expect(nextViralSeries(B, CH, VIRAL_DEFAULTS, later)).toBeNull(); // 900 vượt mức thường nhưng không bứt phá so với chuỗi 3K đang dở
    mk("Mẹ chê vợ trên mâm cơm", 156200, 27); mk("So vợ với vợ người ta", 6855, 23);
    const next = nextViralSeries(B, CH, VIRAL_DEFAULTS, later)!;
    expect(next).toMatchObject({ tier: 2, parent: null });
    expect(next.sources.map((p) => p.views)).toEqual([156200, 6855]);
    const run = await autopilotTick(B, { now: later });
    const goals = q.all<any>("SELECT params FROM goal WHERE json_extract(params, '$.autopilot.viral.sourceViews') = 156200");
    expect(goals.reduce((a, g) => a + g.params.autopilot.contentCount, 0)).toBe(8);
    expect(run.created.filter((c) => c.viral)).toHaveLength(4);
    expect(viralSeries(B, CH)).toHaveLength(2);
    expect(nextViralSeries(B, CH, VIRAL_DEFAULTS, later)).toBeNull();
  });

  it("Chrome Flow bị đăng xuất không tính là lỗi của kịch bản", () => {
    const ci = insert("content_item", { biz_id: B, agent_key: "video_script", kind: "video_script", channel: "facebook", title: "KB", body: "x", status: "approved" });
    const old = new Date(Date.now() - 5 * 3600_000).toISOString();
    for (let i = 0; i < 3; i++) insert("creative_job", { biz_id: B, tool: "flow-thu-cong", title: "KB", status: "blocked", source_content_id: ci.id, input: {}, error: "Chrome Flow chưa đăng nhập Google. Cửa sổ Chrome Flow đã mở", ended_at: old });
    expect(videoRetryBlocked(B, ci.id)).toBeNull();
    for (let i = 0; i < 2; i++) insert("creative_job", { biz_id: B, tool: "flow-thu-cong", title: "KB", status: "failed", source_content_id: ci.id, input: {}, error: "Thiếu clip cảnh 2", ended_at: old });
    expect(videoRetryBlocked(B, ci.id)).toContain("đã lỗi 2 lần");
  });

  it("kịch bản viral đã làm video lỗi đủ số lần không còn tính là chờ → luồng thường mở chiến dịch lại (kẹt 15–16/11)", async () => {
    life();
    await autopilotTick(B, { now: NOW });
    expect(viralPending(B, CH, NOW)).toBe(10);
    const goals = viralSeries(B, CH)[0].goalIds;
    const old = new Date(NOW.getTime() - 5 * 3600_000).toISOString();
    // Mọi kịch bản của chuỗi đã duyệt nhưng làm video lỗi 2 lần (lỗi của kịch bản, không phải lỗi máy).
    for (const g of goals) {
      const n = Number(q.get<any>("SELECT params FROM goal WHERE id = ?", g).params.autopilot.contentCount);
      for (let i = 0; i < n; i++) {
        const ci = insert("content_item", { biz_id: B, goal_id: g, agent_key: "video_script", kind: "video_script", channel: "facebook", title: `KB ${g}-${i}`, body: "x", status: "approved" });
        for (let k = 0; k < 2; k++) insert("creative_job", { biz_id: B, tool: "flow-thu-cong", title: "KB", status: "failed", source_content_id: ci.id, input: {}, error: "Thiếu clip cảnh 2", ended_at: old });
      }
    }
    expect(viralPending(B, CH, NOW)).toBe(0);
    const later = new Date(NOW.getTime() + 30 * 60_000);
    const run = await autopilotTick(B, { now: later });
    expect(run.created.filter((c) => !c.viral).length).toBeGreaterThan(0);
  });

  it("video viral lấy khung giờ đăng sớm hơn bài thường đang chờ", async () => {
    life();
    await autopilotTick(B, { now: NOW });
    const g = q.get<any>("SELECT id FROM goal WHERE json_extract(params, '$.autopilot.viral.seriesId') IS NOT NULL LIMIT 1");
    const normal = q.get<any>("SELECT id FROM content_item WHERE title = 'Video 1'");
    const viral = insert("content_item", { biz_id: B, goal_id: g.id, agent_key: "creative", kind: "video", channel: "facebook", title: "Viral", body: "x", status: "scheduled" });
    const t1 = new Date(Date.now() + 3 * 3600_000).toISOString(), t2 = new Date(Date.now() + 9 * 3600_000).toISOString();
    const jn = insert("publish_job", { biz_id: B, content_item_id: normal.id, channel_id: CH, scheduled_at: t1, status: "scheduled", mode: "publish", idempotency_key: "a" });
    const jv = insert("publish_job", { biz_id: B, content_item_id: viral.id, channel_id: CH, scheduled_at: t2, status: "scheduled", mode: "publish", idempotency_key: "b" });
    expect(viralJumpQueue(B, viral.id)).toBe(1);
    expect(q.get<any>("SELECT scheduled_at FROM publish_job WHERE id = ?", jv.id).scheduled_at).toBe(t1);
    expect(q.get<any>("SELECT scheduled_at FROM publish_job WHERE id = ?", jn.id).scheduled_at).toBe(t2);
    expect(viralJumpQueue(B, normal.id)).toBe(0); // bài thường không được chen
  });
});
