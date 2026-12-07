import { beforeAll, beforeEach, describe, expect, it } from "vitest";
import { DEFAULT_SETTINGS, insert, openDb, q, update } from "@dotaka/db";
import { openRotationBlockNow, autopilotChannelIds, autopilotLanes, autopilotPublishOpts, autopilotTick, pipelineCoverage, resetAutopilotCampaigns, saveAutopilotSettings, setAutopilotEnabled, sharesWithFloor, videoRetryBlocked, videoStartHalt, claudeLimitResetMs } from "./autopilot.ts";
import type { NewsItem } from "./ai-news.ts";
import { lastParagraph, planForGoal } from "./runtime.ts";
import { channelAudience, saveChannelPositioning } from "./channel-positioning.ts";

let B = "";
// 10:00 giờ VN (ngoài giờ yên lặng 22h–7h)
const NOW = new Date("2026-10-07T03:00:00Z");

beforeAll(() => { openDb(":memory:"); });
beforeEach(() => {
  for (const t of ["biz", "dna_profile", "goal", "task", "content_item", "approval", "job", "audit_log", "publish_job", "channel"]) q.run(`DELETE FROM ${t}`);
  B = insert("biz", { name: "DOTAKA", timezone: "Asia/Ho_Chi_Minh", currency: "VND", settings: { ...DEFAULT_SETTINGS } }).id;
  insert("dna_profile", { biz_id: B, version: 1, status: "active", created_by: "test", data: {
    products: [
      { key: "khoa-ceo", name: "Khóa CEO Thực Chiến", summary: "Vận hành tự động", price: 12_000_000 },
      { key: "khoa-startup", name: "Khóa Startup 0-1", summary: "Từ ý tưởng tới doanh thu" },
    ],
  } });
});

describe("chia tỉ trọng có sàn thăm dò", () => {
  it("giữ mỗi bên ít nhất ở sàn, phần còn lại theo điểm", () => {
    const { share, floored } = sharesWithFloor([10, 0], [0.2, 0.2]);
    expect(share[1]).toBeCloseTo(0.2);
    expect(share[0]).toBeCloseTo(0.8);
    expect(floored).toEqual([false, true]);
  });
  it("chia đều khi chưa có điểm", () => {
    expect(sharesWithFloor([0, 0, 0], [0.2, 0.2, 0.2]).share.map((x) => Math.round(x * 100))).toEqual([33, 33, 33]);
  });
});

describe("kế hoạch nội dung của chiến dịch tự động", () => {
  const plan = [
    { channel: "zalo", format: "video", topic: "a" }, { channel: "facebook", format: "text", topic: "b" },
    { channel: "tiktok", format: "reel", topic: "c" }, { channel: "facebook", format: "image", topic: "d" },
  ];
  it("đưa mọi nội dung về đúng nền tảng + đúng số bài", () => {
    const out = planForGoal({ params: { autopilot: { platform: "facebook", contentCount: 3, videoMode: "none" } } }, plan);
    expect(out).toHaveLength(3);
    expect(out.every((i) => i.channel === "facebook")).toBe(true);
    expect(out[0].format).toBe("image"); // không làm video → video thành bài ảnh
  });
  it("TikTok luôn là video ngắn", () => {
    expect(planForGoal({ params: { autopilot: { platform: "tiktok", contentCount: 3, videoMode: "none" } } }, plan).every((i) => i.format === "reel")).toBe(true);
  });
  it("chiến dịch thường giữ nguyên", () => {
    expect(planForGoal({ params: {} }, plan)).toBe(plan);
  });
  it("chế độ 100% video: mọi mục là video ngắn, không bài viết / bài SEO website", () => {
    const out = planForGoal({ params: { autopilot: { platform: "facebook", contentCount: 4, videoMode: "flow_auto", contentFormat: "video" } } }, plan);
    expect(out.every((i) => i.format === "reel" && i.channel === "facebook")).toBe(true);
  });
});

describe("vòng lái tự động", () => {
  it("tắt thì không làm gì", async () => {
    const run = await autopilotTick(B, { now: NOW });
    expect(run.ran).toBe(false);
    expect(q.scalar<number>("SELECT COUNT(*) FROM goal")).toBe(0);
  });

  it("thiếu bài thì mở chiến dịch, đủ rồi thì thôi (không trùng)", async () => {
    setAutopilotEnabled(B, true, "test");
    const run = await autopilotTick(B, { now: NOW });
    expect(run.created).toHaveLength(1); // 1 bài/ngày × 3 ngày = 3 = 1 chiến dịch × 3 nội dung
    const g = q.get<any>("SELECT * FROM goal");
    expect(g.template).toBe("weekly_content");
    expect(g.budget_ads).toBe(0);
    expect(g.params.autopilot).toMatchObject({ platform: "facebook", contentCount: 3, gate: true, autoStrategy: true });
    expect(q.get<any>("SELECT input FROM task WHERE goal_id = ? AND agent_key = 'strategy'", g.id).input.contentCount).toBe(3);
    expect(pipelineCoverage(B, "facebook", undefined, NOW).inProduction).toBe(3);
    const again = await autopilotTick(B, { now: NOW });
    expect(again.created).toHaveLength(0);
    expect(q.scalar<number>("SELECT COUNT(*) FROM goal")).toBe(1);
  });

  it("chạm trần chiến dịch/ngày + xoay vòng khóa học", async () => {
    setAutopilotEnabled(B, true, "test");
    saveAutopilotSettings(B, { platforms: [{ platform: "facebook", postsPerDay: 5 }], maxGoalsPerDay: 2, contentFormat: "mixed" }, "test");
    const run = await autopilotTick(B, { now: NOW });
    expect(run.created).toHaveLength(2);
    expect(run.capReached).toBe(true);
    expect(new Set(run.created.map((c) => c.product)).size).toBe(2);
  });

  it("dừng khẩn cấp đăng bài thì không mở chiến dịch", async () => {
    setAutopilotEnabled(B, true, "test");
    const s = q.get<any>("SELECT settings FROM biz WHERE id = ?", B).settings;
    update("biz", B, { settings: { ...s, killSwitch: { ...s.killSwitch, publish: true } } });
    const run = await autopilotTick(B, { now: NOW });
    expect(run.reason).toBe("killed");
    expect(q.scalar<number>("SELECT COUNT(*) FROM goal")).toBe(0);
  });

  it("giờ yên lặng thì chờ lượt sau (trừ khi Sếp bấm Chạy ngay)", async () => {
    setAutopilotEnabled(B, true, "test");
    const night = new Date("2026-10-07T16:00:00Z"); // 23:00 VN
    expect((await autopilotTick(B, { now: night })).reason).toBe("quiet");
    expect((await autopilotTick(B, { now: night, manual: true })).created).toHaveLength(1);
  });
});

describe("đăng ngay khi Sếp duyệt", () => {
  it("chỉ áp dụng cho bài của chiến dịch tự động", async () => {
    setAutopilotEnabled(B, true, "test");
    saveAutopilotSettings(B, { postWhenApproved: "now" }, "test");
    await autopilotTick(B, { now: NOW });
    const g = q.get<any>("SELECT id FROM goal");
    const auto = insert("content_item", { biz_id: B, goal_id: g.id, agent_key: "content", kind: "post", channel: "facebook", title: "t", body: "b", status: "approved" });
    const manual = insert("content_item", { biz_id: B, agent_key: "content", kind: "post", channel: "facebook", title: "t", body: "b", status: "approved" });
    expect(autopilotPublishOpts(B, auto.id, NOW)).toEqual({ now: true });
    expect(autopilotPublishOpts(B, manual.id, NOW)).toEqual({});
  });
});

describe("kênh vệ tinh chạy luồng riêng", () => {
  const page = (name: string, meta: Record<string, unknown> = {}) =>
    insert("channel", { biz_id: B, platform: "facebook", kind: "page", name, external_id: name, enabled: 1, meta }).id as string;

  it("chưa chọn kênh vệ tinh → như trước: 1 luồng chính, không ghi kênh vào chiến dịch", async () => {
    page("Trang chính", { isDefault: true }); page("Trang vệ tinh");
    setAutopilotEnabled(B, true, "test");
    expect(autopilotLanes(B).map((l) => l.key)).toEqual(["facebook"]);
    await autopilotTick(B, { now: NOW });
    expect(q.get<any>("SELECT params FROM goal").params.autopilot.channelId).toBeUndefined();
  });

  it("mỗi kênh vệ tinh một chiến dịch theo định vị + chủ đề của chính kênh đó, đăng riêng lên kênh đó", async () => {
    const main = page("Trang chính", { isDefault: true });
    const sat = page("Trang vệ tinh", { autoPublish: true });
    saveChannelPositioning(B, sat, { positioning: "Mẹo AI cho chủ shop nhỏ", voice: "Vui, đời thường", avoid: "Hứa doanh thu", topics: ["Chatbot trả lời khách", "Viết caption bằng AI"] }, "test");
    setAutopilotEnabled(B, true, "test");
    saveAutopilotSettings(B, { satellites: [sat] }, "test");
    expect(autopilotLanes(B).map((l) => l.key)).toEqual(["facebook", `facebook#${sat}`]);

    const run = await autopilotTick(B, { now: NOW });
    expect(run.created).toHaveLength(2); // đủ 3 bài cho từng luồng
    const goals = q.all<any>("SELECT * FROM goal ORDER BY created_at");
    const satGoal = goals.find((g) => g.params.autopilot.channelId === sat);
    const mainGoal = goals.find((g) => !g.params.autopilot.channelId);
    expect(satGoal.title).toContain("Trang vệ tinh");
    expect(satGoal.description).toContain("KÊNH VỆ TINH");
    expect(satGoal.description).toContain("ĐỊNH VỊ KÊNH NÀY: Mẹo AI cho chủ shop nhỏ");
    expect(satGoal.description).toContain("Chủ đề lần này (lấy từ hàng đợi của kênh): Chatbot trả lời khách");
    expect(mainGoal.description).not.toContain("Mẹo AI cho chủ shop nhỏ");

    // Độ phủ tách theo luồng: tick lại không mở thêm.
    expect((await autopilotTick(B, { now: NOW })).created).toHaveLength(0);

    // Bài của luồng vệ tinh chỉ lên kênh vệ tinh; bài luồng chính không rải sang kênh vệ tinh.
    const a = insert("content_item", { biz_id: B, goal_id: satGoal.id, agent_key: "content", kind: "post", channel: "facebook", title: "t", body: "b", status: "approved" });
    const b = insert("content_item", { biz_id: B, goal_id: mainGoal.id, agent_key: "content", kind: "post", channel: "facebook", title: "t", body: "b", status: "approved" });
    expect(autopilotChannelIds(B, a.id)).toEqual([sat]);
    expect(autopilotChannelIds(B, b.id)).toEqual([main]);
    expect(autopilotPublishOpts(B, a.id, NOW)).toEqual({ channelIds: [sat] });
  });

  it("sản phẩm \"không nhắc\" → chiến dịch thuần giá trị, không đưa tên / điểm chính / giá vào brief", async () => {
    page("Trang chính", { isDefault: true });
    q.run("UPDATE dna_profile SET data = ? WHERE biz_id = ?", JSON.stringify({ products: [{ key: "solo", name: "AI Solo Business", summary: "2 ngày thực chiến", price: 290_000, link: "https://aisolobusiness.taki.vn/", noMention: true }] }), B);
    setAutopilotEnabled(B, true, "test");
    await autopilotTick(B, { now: NOW });
    const g = q.get<any>("SELECT * FROM goal");
    expect(g.params.autopilot.product).toBe("solo");
    expect(g.description).toContain("nội dung thuần giá trị");
    expect(g.description).toContain("chỉ nằm ở bình luận đầu tiên");
    expect(g.description).not.toContain("2 ngày thực chiến");
    expect(g.description).not.toContain("290.000");
    expect(g.description).not.toContain("Chốt bằng");
  });

  it("tắt luồng chính: chỉ kênh vệ tinh nhận video, kênh khác (vd AI Scale Up) không", () => {
    const mk = (name: string) => insert("channel", { biz_id: B, platform: "facebook", kind: "page", name, external_id: name, enabled: 1, meta: {} }).id as string;
    const life = mk("Taki Life"), daily = mk("Taki Daily"); mk("AI Scale Up");
    saveAutopilotSettings(B, { satellites: [life, daily] }, "test");
    expect(autopilotLanes(B).map((l) => l.channelId)).toEqual([null, life, daily]);
    saveAutopilotSettings(B, { mainLane: false }, "test");
    expect(autopilotLanes(B).map((l) => l.channelId)).toEqual([life, daily]);
  });

  it("mọi kênh của nền tảng đều là vệ tinh → không còn luồng chính", () => {
    const x = page("A"), y = page("B");
    saveAutopilotSettings(B, { satellites: [x, y] }, "test");
    expect(autopilotLanes(B).map((l) => l.channelId)).toEqual([x, y]);
  });
});

describe("bài SEO website", () => {
  const site = (url: string) => insert("channel", { biz_id: B, platform: "website", kind: "blog", name: url, external_id: url, enabled: 1, meta: {} }).id as string;
  const seoGoals = () => q.all<any>("SELECT * FROM goal WHERE json_extract(params, '$.autopilot.seoSite') IS NOT NULL ORDER BY created_at");
  // Chiến dịch ghi giờ thật khi tạo → đặt lại theo giờ giả lập của lượt chạy để đếm "hôm nay" / "7 ngày" đúng.
  const tick = async (now: Date, news: NewsItem[] = []) => { await autopilotTick(B, { now, news }); q.run("UPDATE goal SET created_at = ? WHERE created_at > ?", now.toISOString(), "2026-10-31"); };

  it("làm dư bài SEO: kho dưới 3 ngày thì mỗi ngày viết thêm đúng 1 bài (không mở một lèo); đủ kho thì thôi; bài dư đăng 1 bài/ngày", async () => {
    saveAutopilotSettings(B, { maxGoalsPerDay: 10, seoAhead: { min: 3, max: 5 }, seoSites: [{ site: "taki.vn", perWeek: 7, skills: [], newsShare: 0 }] }, "test");
    setAutopilotEnabled(B, true, "test");
    await tick(NOW);
    expect(seoGoals()).toHaveLength(1); // kho 0 → hôm nay chỉ 1 bài (7 bài/tuần = 1 bài/ngày)
    await tick(NOW);
    expect(seoGoals()).toHaveLength(1); // chạy lại trong ngày không mở thêm
    await tick(new Date(NOW.getTime() + 86400_000));
    await tick(new Date(NOW.getTime() + 2 * 86400_000));
    expect(seoGoals()).toHaveLength(3);
    await tick(new Date(NOW.getTime() + 3 * 86400_000));
    expect(seoGoals()).toHaveLength(3); // kho đủ 3 ngày → không mở thêm
    // 1 bài đã đăng → kho còn 2 (< 3 ngày) → viết thêm 1.
    const g0 = seoGoals()[0];
    insert("content_item", { biz_id: B, goal_id: g0.id, agent_key: "seo_web", kind: "seo_article", channel: "website", title: g0.title, body: "b", status: "published" });
    q.run("UPDATE goal SET status = 'done' WHERE id = ?", g0.id);
    await tick(new Date(NOW.getTime() + 4 * 86400_000));
    expect(seoGoals()).toHaveLength(4);
    // Bài duyệt xong: không "đăng ngay", đăng theo khung giờ trống với trần 1 bài/ngày của website.
    const g = seoGoals().at(-1);
    const ci = insert("content_item", { biz_id: B, goal_id: g.id, agent_key: "seo_web", kind: "seo_article", channel: "website", title: "x", body: "b", status: "approved" });
    expect(autopilotPublishOpts(B, ci.id)).toMatchObject({ capPerDay: 1 });
    expect(autopilotPublishOpts(B, ci.id).now).toBeUndefined();
  });

  it("mỗi website 1 bài/ngày đến đủ số bài/tuần, đúng skill SEO, toàn bài SEO", async () => {
    saveAutopilotSettings(B, { maxGoalsPerDay: 10, seoSites: [{ site: "taki.vn", perWeek: 2, skills: ["taki-vn-blog-ai"], newsShare: 0.5 }, { site: "nguyentatkiem.com", perWeek: 1, skills: ["ntk-blog-ai"], newsShare: 0.5 }] }, "test");
    setAutopilotEnabled(B, true, "test");
    await tick(NOW);
    expect(seoGoals().map((g) => g.params.autopilot.seoSite).sort()).toEqual(["nguyentatkiem.com", "taki.vn"]);
    const g = seoGoals().find((x) => x.params.autopilot.seoSite === "taki.vn");
    expect(g.params).toMatchObject({ contentKind: "seo", contentCount: 1, autopilot: { platform: "website", seoSkills: ["taki-vn-blog-ai"], contentFormat: "seo" } });
    expect(g.description).toContain("taki-vn-blog-ai");
    await tick(NOW); // cùng ngày → không mở thêm
    expect(seoGoals()).toHaveLength(2);
    const day2 = new Date(NOW.getTime() + 86400_000);
    await tick(day2);
    expect(seoGoals().filter((x) => x.params.autopilot.seoSite === "taki.vn")).toHaveLength(2);
    expect(seoGoals().filter((x) => x.params.autopilot.seoSite === "nguyentatkiem.com")).toHaveLength(1); // đủ 1 bài/tuần
    await tick(new Date(NOW.getTime() + 2 * 86400_000));
    expect(seoGoals()).toHaveLength(3); // taki.vn đủ 2 bài/tuần
  });

  it("bài SEO chỉ đăng lên website trùng tên miền; chưa nối website đó thì không đăng nhầm sang website khác", async () => {
    const taki = site("https://taki.vn");
    saveAutopilotSettings(B, { seoSites: [{ site: "taki.vn", perWeek: 1, skills: [], newsShare: 0 }, { site: "nguyentatkiem.com", perWeek: 1, skills: [], newsShare: 0 }] }, "test");
    setAutopilotEnabled(B, true, "test");
    await tick(NOW);
    const item = (s: string) => {
      const g = seoGoals().find((x) => x.params.autopilot.seoSite === s);
      return insert("content_item", { biz_id: B, goal_id: g.id, agent_key: "seo_web", kind: "article", channel: "website", title: "Bài", body: "x", status: "approved" }).id as string;
    };
    expect(autopilotChannelIds(B, item("taki.vn"))).toEqual([taki]);
    const ntk = autopilotChannelIds(B, item("nguyentatkiem.com"))!;
    expect(ntk).toHaveLength(1);
    expect(ntk).not.toContain(taki);
  });

  const NEWS: NewsItem[] = [
    { title: "OpenAI ra mắt mô hình mới dành cho doanh nghiệp", source: "Báo A", date: "6/11/2026", link: "" },
    { title: "Anthropic mở rộng hợp tác với doanh nghiệp châu Á", source: "Báo B", date: "5/11/2026", link: "" },
  ];

  it("blog kiến thức và tin tức AI: không gắn sản phẩm, tin tức chỉ viết trên tin có nguồn, mỗi tin dùng một lần, hết tin thì làm bài kiến thức", async () => {
    saveAutopilotSettings(B, { maxGoalsPerDay: 10, seoSites: [{ site: "nguyentatkiem.com", perWeek: 7, skills: ["ntk-blog-ai"], newsShare: 1 }] }, "test");
    setAutopilotEnabled(B, true, "test");
    const day = (n: number) => new Date(NOW.getTime() + n * 86400_000);
    await tick(day(0), NEWS);
    const g = seoGoals()[0];
    expect(g.params.autopilot).toMatchObject({ seoKind: "news", newsTitle: NEWS[0].title, seoSkills: ["ntk-blog-ai"] });
    expect(g.params.autopilot.product).toBeUndefined();
    expect(g.description).toContain("TIN ĐƯỢC PHÉP DÙNG");
    expect(g.description).toContain("Báo A");
    expect(g.description).toContain("KHÔNG phải bài quảng cáo");
    expect(g.description).not.toMatch(/Học phí|Chốt bằng|Cửa vào cho khách/);
    await tick(day(1), NEWS);
    expect(seoGoals()[1].params.autopilot.newsTitle).toBe(NEWS[1].title); // không lặp tin
    await tick(day(2), NEWS);
    expect(seoGoals()[2].params.autopilot).toMatchObject({ seoKind: "knowledge" }); // hết tin → bài kiến thức, không bịa tin
    expect(seoGoals()[2].params.autopilot.newsTitle).toBeUndefined();
    expect(seoGoals()[2].description).toContain("DẠNG BÀI: KIẾN THỨC");
  });

  it("hai website không bao giờ viết cùng một tin (nội dung trùng lặp hại SEO cả hai)", async () => {
    saveAutopilotSettings(B, { maxGoalsPerDay: 10, seoSites: [{ site: "taki.vn", perWeek: 7, skills: [], newsShare: 1 }, { site: "nguyentatkiem.com", perWeek: 7, skills: [], newsShare: 1 }] }, "test");
    setAutopilotEnabled(B, true, "test");
    await tick(NOW, NEWS);
    expect(seoGoals().map((g) => g.params.autopilot.newsTitle).sort()).toEqual(NEWS.map((n) => n.title).sort());
  });

  it("tỉ lệ tin tức rải đều (không dồn cục); không lấy được tin thì luôn làm bài kiến thức; brief nêu các bài gần đây để khỏi lặp", async () => {
    saveAutopilotSettings(B, { maxGoalsPerDay: 10, seoSites: [{ site: "taki.vn", perWeek: 7, skills: ["taki-vn-blog-ai"], newsShare: 0.5 }] }, "test");
    setAutopilotEnabled(B, true, "test");
    const many: NewsItem[] = Array.from({ length: 6 }, (_, i) => ({ title: `Tin AI số ${i} có đủ dài để hợp lệ`, source: "Báo C", date: "6/11/2026", link: "" }));
    for (let i = 0; i < 4; i++) await tick(new Date(NOW.getTime() + i * 86400_000), many);
    expect(seoGoals().map((g) => g.params.autopilot.seoKind)).toEqual(["knowledge", "news", "knowledge", "news"]);
    const first = seoGoals()[0];
    insert("content_item", { biz_id: B, goal_id: first.id, agent_key: "seo_web", kind: "seo_article", channel: "website", title: "8 Cách Ứng Dụng AI Trong Bán Hàng", body: "x", status: "approved" });
    await tick(new Date(NOW.getTime() + 4 * 86400_000), []); // mất mạng: không có tin
    const last = seoGoals().at(-1);
    expect(last.params.autopilot.seoKind).toBe("knowledge");
    expect(last.description).toContain("8 Cách Ứng Dụng AI Trong Bán Hàng");
  });

  it("bài SEO: đoạn cuối bài được chấm như CTA (bài SEO không có trường cta)", () => {
    expect(lastParagraph("## A\n\nĐoạn đầu dài.\n\n- gạch\n\nNếu bạn muốn học tiếp, hãy đăng ký chương trình của TAKI Academy.")).toBe("Nếu bạn muốn học tiếp, hãy đăng ký chương trình của TAKI Academy.");
    expect(lastParagraph("")).toBe("");
  });
});

describe("chế độ 100% video: chỉ tiêu theo ngày cho từng kênh", () => {
  const page = (name: string) => insert("channel", { biz_id: B, platform: "facebook", kind: "page", name, external_id: name, enabled: 1, meta: { autoPublish: true } }).id as string;
  const setup = () => {
    const life = page("Taki Life"), daily = page("Taki Daily");
    saveAutopilotSettings(B, { platforms: [{ platform: "facebook", postsPerDay: 3 }], contentFormat: "video", videoMode: "flow_auto", satellites: [life, daily], seoSites: [], maxGoalsPerDay: 8 }, "test");
    setAutopilotEnabled(B, true, "test");
    return { life, daily };
  };
  const goalsOf = (ch: string) => q.all<any>("SELECT * FROM goal WHERE status != 'cancelled' AND json_extract(params, '$.autopilot.channelId') = ?", ch);
  // Chiến dịch ghi giờ thật khi tạo → đặt lại theo giờ giả lập của lượt chạy để đếm "hôm nay" đúng.
  const tick = async (now: Date) => { const r = await autopilotTick(B, { now }); q.run("UPDATE goal SET created_at = ? WHERE created_at > ?", now.toISOString(), "2026-10-31"); return r; };

  it("mỗi kênh 3 video/ngày = 1 chiến dịch 3 kịch bản; chạy lại trong ngày không mở thêm; sang ngày mới mở tiếp", async () => {
    const { life, daily } = setup();
    expect((await tick(NOW)).created).toHaveLength(2);
    expect(goalsOf(life)).toHaveLength(1);
    expect(goalsOf(daily)).toHaveLength(1);
    expect(goalsOf(life)[0].params.autopilot).toMatchObject({ contentFormat: "video", contentCount: 3 });
    expect((await tick(NOW)).created).toHaveLength(0);
    // Video hôm nay đã lên nháp (Sếp tự đăng trong Business Suite) KHÔNG làm kênh "đủ" cho ngày mai.
    insert("content_item", { biz_id: B, goal_id: goalsOf(life)[0].id, agent_key: "creative", kind: "video", channel: "facebook", title: "v", body: "b", status: "draft_on_channel" });
    expect((await tick(new Date(NOW.getTime() + 86400_000))).created).toHaveLength(2);
  });

  it("doanh nghiệp có skill video mặc định (REMIN.AI): 3 video/ngày theo skill đó, không bài viết / SEO, không ép thể loại đạo lý", async () => {
    insert("skill", { biz_id: B, key: "phim-ban-hang-viral-flow", kind: "skill", name: "phim-ban-hang-viral-flow", description: "", body: "x", refs: [], source_path: "/x/SKILL.md", hash: "h", version: 1, size: 1, grp: "g", status: "active", synced_at: NOW.toISOString() });
    const cur = q.get<any>("SELECT settings FROM biz WHERE id = ?", B).settings;
    update("biz", B, { settings: { ...cur, defaultVideoSkill: "phim-ban-hang-viral-flow" } });
    page("Remin Cafe");
    saveAutopilotSettings(B, { platforms: [{ platform: "facebook", postsPerDay: 3 }], contentFormat: "video", videoMode: "flow_auto", seoSites: [] }, "test");
    setAutopilotEnabled(B, true, "test");
    expect((await tick(NOW)).created).toHaveLength(1);
    const g = q.get<any>("SELECT * FROM goal WHERE status != 'cancelled'");
    expect(g.params.autopilot).toMatchObject({ contentFormat: "video", contentCount: 3, videoSkills: ["phim-ban-hang-viral-flow"] });
    expect(g.description).toContain("phim-ban-hang-viral-flow");
    expect(g.description).not.toContain("NÓI ĐẠO LÝ");
    expect((await tick(NOW)).created).toHaveLength(0);
  });

  it("trần chiến dịch/ngày tính theo ngày giờ VN: 8 chiến dịch mở chiều hôm qua không chặn chiến dịch sáng nay", async () => {
    const { life } = setup();
    // 8 chiến dịch tạo lúc 14:30 hôm qua (giờ VN) — còn trong 24 giờ trượt nhưng đã sang ngày mới.
    const morning = new Date(new Date(`${new Date(NOW.getTime() + 7 * 3600_000).toISOString().slice(0, 10)}T09:30:00+07:00`).getTime() + 86400_000);
    const yesterday = new Date(morning.getTime() - 19 * 3600_000).toISOString();
    for (let i = 0; i < 8; i++) insert("goal", { biz_id: B, title: `cũ ${i}`, description: "", template: "weekly_content", status: "done", budget_ads: 0, params: { autopilot: { key: `old:${i}`, platform: "facebook", channelId: life } }, created_at: yesterday });
    q.run("UPDATE goal SET created_at = ? WHERE title LIKE 'cũ %'", yesterday);
    const run = await tick(morning);
    expect(run.capReached).toBeFalsy();
    expect(run.created.length).toBeGreaterThan(0);
  });

  it("xoay vòng định dạng theo khối 10 video: bắt đầu lái xe đủ đúng 10 video → 10 video đi bộ → lại lái xe; bị từ chối thì bù trong khối", async () => {
    const life = page("Taki Life");
    saveChannelPositioning(B, life, { positioning: "Đạo lý", videoSkills: ["walk-a", "walk-b"], videoRotation: { blockSize: 10, groups: [["walk-a", "walk-b"], ["lai-xe"]], startGroup: 1 } }, "test");
    saveAutopilotSettings(B, { platforms: [{ platform: "facebook", postsPerDay: 3 }], contentFormat: "video", videoMode: "flow_auto", satellites: [life], seoSites: [], maxGoalsPerDay: 10 }, "test");
    setAutopilotEnabled(B, true, "test");
    const seen: string[] = [];
    for (let d = 0; d < 8; d++) {
      await tick(new Date(NOW.getTime() + d * 86400_000));
      // video của ngày đã làm xong → ngày sau làm tiếp
      q.run("UPDATE goal SET status = 'done' WHERE status = 'active'");
    }
    for (const g of q.all<any>("SELECT params FROM goal ORDER BY created_at, rowid")) seen.push(`${g.params.autopilot.rotationSeq}:${g.params.autopilot.videoSkills.join("+")}:${g.params.autopilot.contentCount}`);
    const sum = (seq: number) => q.all<any>("SELECT params FROM goal").filter((g) => g.params.autopilot.rotationSeq === seq).reduce((a, g) => a + g.params.autopilot.contentCount, 0);
    expect(seen[0]).toBe("1:lai-xe:3");
    expect(sum(1)).toBe(10);
    expect(sum(2)).toBe(10);
    expect(seen.filter((x) => x.startsWith("2:")).every((x) => x.includes("walk-"))).toBe(true);
    expect(seen.some((x) => x.startsWith("3:lai-xe"))).toBe(true);
    const lastDrive = q.all<any>("SELECT description FROM goal").map((g) => g.description).find((t: string) => t.includes("lai-xe"));
    expect(lastDrive).not.toContain("walk-a"); // brief của khối lái xe chỉ ghi skill lái xe
  });

  it("mở ngay khối định dạng: đủ 10 video (3+3+3+1) cùng lúc, ngoài chỉ tiêu ngày; ngày sau sang khối kế", async () => {
    const life = page("Taki Life");
    saveChannelPositioning(B, life, { videoRotation: { blockSize: 10, groups: [["walk-a"], ["lai-xe"]], startGroup: 1 } }, "test");
    saveAutopilotSettings(B, { platforms: [{ platform: "facebook", postsPerDay: 3 }], contentFormat: "video", videoMode: "flow_auto", satellites: [life], seoSites: [], maxGoalsPerDay: 10 }, "test");
    setAutopilotEnabled(B, true, "test");
    const r = openRotationBlockNow(B, life, "test", NOW);
    expect(r.created.map((c) => c.videos)).toEqual([3, 3, 3, 1]);
    expect(r.created.every((c) => c.skills.join() === "lai-xe")).toBe(true);
    q.run("UPDATE goal SET status = 'done', created_at = ?", NOW.toISOString()); // khối mở hôm nay
    await tick(new Date(NOW.getTime() + 86400_000));
    const last = q.all<any>("SELECT params FROM goal ORDER BY created_at DESC, rowid DESC")[0];
    expect(last.params.autopilot.videoSkills).toEqual(["walk-a"]);
  });

  it("kịch bản bị từ chối được bù; còn nhiều mục chờ duyệt thì dừng tạo thêm", async () => {
    const { life } = setup();
    await tick(NOW);
    const g = goalsOf(life)[0];
    insert("content_item", { biz_id: B, goal_id: g.id, agent_key: "video_script", kind: "video_script", channel: "facebook", title: "k", body: "b", status: "rejected" });
    expect(pipelineCoverage(B, "facebook", undefined, NOW, autopilotLanes(B).find((l) => l.channelId === life)).inProduction).toBe(2);
    expect((await tick(NOW)).created.map((c) => c.channel)).toEqual(["Taki Life"]);
    // 6 mục (2 ngày) đang chờ Sếp duyệt → kênh tạm dừng tạo thêm
    q.run("UPDATE goal SET created_at = ?", "2026-10-06T02:00:00Z");
    for (let i = 0; i < 6; i++) insert("content_item", { biz_id: B, goal_id: g.id, agent_key: "video_script", kind: "video_script", channel: "facebook", title: `k${i}`, body: "b", status: "awaiting_approval" });
    const cov = pipelineCoverage(B, "facebook", undefined, NOW, autopilotLanes(B).find((l) => l.channelId === life));
    expect(cov).toMatchObject({ daily: true, target: 3, awaiting: 6 });
    expect(cov.total).toBeGreaterThanOrEqual(cov.target);
  });

  it("bài SEO và khối \"Làm ngay\" không ăn trần chiến dịch: kênh video nào cũng đủ 3 video/ngày", async () => {
    const life = page("Taki Life"), daily = page("Taki Daily");
    insert("channel", { biz_id: B, platform: "website", kind: "site", name: "taki.vn", external_id: "https://taki.vn", enabled: 1, meta: {} });
    insert("channel", { biz_id: B, platform: "website", kind: "site", name: "ntk", external_id: "https://nguyentatkiem.com", enabled: 1, meta: {} });
    saveAutopilotSettings(B, { platforms: [{ platform: "facebook", postsPerDay: 3 }], contentFormat: "video", videoMode: "flow_auto", satellites: [life, daily], maxGoalsPerDay: 1,
      seoAhead: { min: 3, max: 5 }, seoSites: [{ site: "taki.vn", perWeek: 7, skills: [], newsShare: 0 }, { site: "nguyentatkiem.com", perWeek: 7, skills: [], newsShare: 0 }] }, "test");
    setAutopilotEnabled(B, true, "test");
    // 10 chiến dịch SEO cũ hôm nay không được chặn kênh video.
    for (let i = 0; i < 10; i++) insert("goal", { biz_id: B, title: `seo ${i}`, description: "", template: "weekly_content", status: "done", budget_ads: 0, params: { autopilot: { key: `website#x:${i}`, platform: "website", seoSite: "x.vn" } } });
    q.run("UPDATE goal SET created_at = ?", NOW.toISOString());
    const run = await tick(NOW);
    const ch = run.created.map((c) => c.channel);
    expect(ch.filter((c) => c === "Taki Life")).toHaveLength(1);
    expect(ch.filter((c) => c === "Taki Daily")).toHaveLength(1);
    // Mỗi website đúng 1 bài/ngày → tổng 2 bài SEO.
    expect(ch.filter((c) => c === "taki.vn")).toHaveLength(1);
    expect(ch.filter((c) => c === "nguyentatkiem.com")).toHaveLength(1);
    expect(run.capReached).toBeFalsy();
  });

  it("đặt lại chiến dịch: huỷ chiến dịch tự động chưa xong, trần chiến dịch/ngày đếm lại từ 0", async () => {
    setup();
    for (let i = 0; i < 8; i++) insert("goal", { biz_id: B, title: `cũ ${i}`, description: "x", template: "weekly_content", budget_ads: 0, status: "active", params: { autopilot: { key: `facebook:old:${i}`, platform: "facebook" } } });
    q.run("UPDATE goal SET created_at = ?", NOW.toISOString());
    const run = await autopilotTick(B, { now: NOW });
    expect(run.created).toHaveLength(0);
    expect(run.capReached).toBe(true);
    const r = resetAutopilotCampaigns(B, "test", new Date(NOW.getTime() + 60_000));
    expect(r.cancelled).toBe(8);
    expect(q.scalar("SELECT COUNT(*) FROM goal WHERE status = 'cancelled'")).toBe(8);
    expect((await autopilotTick(B, { now: new Date(NOW.getTime() + 120_000) })).created).toHaveLength(2);
  });

  it("kênh có 2 skill chuẩn: mỗi chiến dịch 1 skill, xoay vòng; khán giả của sản phẩm không chen vào brief của kênh có khán giả riêng", async () => {
    const { life, daily } = setup();
    q.run("UPDATE dna_profile SET data = ? WHERE biz_id = ?", JSON.stringify({ products: [{ key: "solo", name: "AI Solo Business", summary: "x", price: 290_000, audience: "CEO, freelancer, nhân viên văn phòng", noMention: true }] }), B);
    saveChannelPositioning(B, life, { positioning: "Đạo lý hôn nhân", audience: "Chị em đã có gia đình, đang chịu thiệt trong hôn nhân", videoSkills: ["skill-a", "skill-b"] }, "test");
    saveChannelPositioning(B, daily, { positioning: "Đạo lý kinh doanh", audience: "Người làm kinh doanh muốn trưởng thành", videoSkills: ["skill-k"] }, "test");
    await tick(NOW);
    await tick(new Date(NOW.getTime() + 86400_000));
    const skills = (ch: string) => goalsOf(ch).sort((a, b) => a.created_at.localeCompare(b.created_at)).map((g) => g.params.autopilot.videoSkills);
    expect(skills(life)).toEqual([["skill-a"], ["skill-b"]]);
    expect(skills(daily)).toEqual([["skill-k"], ["skill-k"]]);
    const g = goalsOf(life)[0];
    expect(g.description).toContain("Chị em đã có gia đình");
    expect(g.description).not.toContain("freelancer");
    expect(channelAudience(life)).toMatchObject({ name: "Taki Life", skills: ["skill-a", "skill-b"] });
  });
});

describe("không lặp vô ích khi Flow lỗi", () => {
  const NOW_MS = NOW.getTime();
  const job = (status: string, error: string, endedMsAgo: number, extra: Record<string, unknown> = {}) =>
    insert("creative_job", { biz_id: B, tool: "flow-thu-cong", title: "v", input: {}, status, error, ended_at: new Date(NOW_MS - endedMsAgo).toISOString(), ...extra });
  const H = 3600_000;
  beforeEach(() => q.run("DELETE FROM creative_job"));

  it("lần Flow gần nhất bị chặn vì lý do dùng chung (hết tín dụng, bị chặn, chưa đăng nhập) → dừng mọi video tự động 3 giờ, rồi thử lại", () => {
    job("blocked", "Hết tín dụng Flow, thiếu clip cảnh 1", 1 * H);
    expect(videoStartHalt(B, NOW_MS)).toContain("tín dụng");
    expect(videoStartHalt(B, NOW_MS + 3 * H)).toBeNull(); // hết thời gian nghỉ
    job("done", "", 10 * 60_000); // video sau đó làm được → hết chặn
    expect(videoStartHalt(B, NOW_MS)).toBeNull();
  });

  it("lỗi riêng của 1 video (sai lời, lệch bối cảnh) hoặc việc không phải Flow thì không dừng cả hệ", () => {
    job("failed", "Cảnh 2 sai lời thoại", 60_000);
    expect(videoStartHalt(B, NOW_MS)).toBeNull();
    q.run("DELETE FROM creative_job");
    insert("creative_job", { biz_id: B, tool: "auto-video", title: "v", input: {}, status: "blocked", error: "Hết tín dụng", ended_at: new Date(NOW_MS - 60_000).toISOString() });
    expect(videoStartHalt(B, NOW_MS)).toBeNull(); // Video tự động không dùng tín dụng Flow
  });

  it("mỗi kịch bản làm lỗi tối đa 2 lần và nghỉ 3 giờ giữa các lần", () => {
    const ci = insert("content_item", { biz_id: B, agent_key: "video_script", kind: "video_script", channel: "facebook", title: "k", body: "b", status: "approved" }).id as string;
    expect(videoRetryBlocked(B, ci, NOW_MS)).toBeNull();
    job("failed", "x", 30 * 60_000, { source_content_id: ci });
    expect(videoRetryBlocked(B, ci, NOW_MS)).toContain("nghỉ");
    expect(videoRetryBlocked(B, ci, NOW_MS + 4 * H)).toBeNull();
    job("blocked", "y", 5 * H, { source_content_id: ci });
    expect(videoRetryBlocked(B, ci, NOW_MS + 4 * H)).toContain("2 lần");
  });

  describe("Claude hết giới hạn lượt (lỗi dùng chung, không phải lỗi kịch bản)", () => {
    const LIMIT = "Agent lỗi: You've hit your 5-hour limit · resets 6pm (Asia/Saigon)";
    const at = (iso: string) => Date.parse(iso);
    const limitJob = (endedIso: string, extra: Record<string, unknown> = {}) =>
      insert("creative_job", { biz_id: B, tool: "flow-thu-cong", title: "v", input: {}, status: "blocked", error: LIMIT, ended_at: endedIso, ...extra });

    it("đọc giờ mở lại từ thông báo: 6pm Asia/Saigon = 11:00 UTC cùng ngày, hoặc ngày kế nếu đã qua", () => {
      expect(claudeLimitResetMs(LIMIT, at("2026-11-09T10:01:09Z"))).toBe(at("2026-11-09T11:00:00Z")); // lỗi 17:01 VN → mở 18:00 VN
      expect(claudeLimitResetMs(LIMIT, at("2026-11-09T12:00:00Z"))).toBe(at("2026-11-10T11:00:00Z")); // lỗi 19:00 VN → mở 18:00 hôm sau
      expect(claudeLimitResetMs("hit your 5-hour limit · resets 9:30am (UTC)", at("2026-11-09T10:00:00Z"))).toBe(at("2026-11-10T09:30:00Z"));
      expect(claudeLimitResetMs("hit your limit · resets 12am (UTC)", at("2026-11-09T10:00:00Z"))).toBe(at("2026-11-10T00:00:00Z"));
    });

    it("không đọc được giờ (giới hạn tuần ghi cả ngày) → nghỉ 1 giờ rồi thử lại", () => {
      const weekly = "You've hit your weekly limit · resets Nov 12, 9am";
      expect(claudeLimitResetMs(weekly, at("2026-11-09T10:00:00Z"))).toBe(at("2026-11-09T11:00:00Z"));
    });

    it("dừng làm video tới đúng giờ Claude mở lại, rồi chạy lại ngay (không chờ đủ 3 giờ)", () => {
      limitJob("2026-11-09T10:01:09Z");
      expect(videoStartHalt(B, at("2026-11-09T10:16:00Z"))).toContain("5-hour limit");
      expect(videoStartHalt(B, at("2026-11-09T10:59:59Z"))).toContain("5-hour limit");
      expect(videoStartHalt(B, at("2026-11-09T11:00:01Z"))).toBeNull(); // 18:00 VN: Claude đã mở lại
    });

    it("lần bị chặn vì hết lượt Claude không tính vào số lần lỗi và thời gian nghỉ của kịch bản", () => {
      const ci = insert("content_item", { biz_id: B, agent_key: "video_script", kind: "video_script", channel: "facebook", title: "k", body: "b", status: "approved" }).id as string;
      limitJob("2026-11-09T09:30:00Z", { source_content_id: ci });
      limitJob("2026-11-09T10:01:00Z", { source_content_id: ci });
      limitJob("2026-11-09T10:16:00Z", { source_content_id: ci });
      expect(videoRetryBlocked(B, ci, at("2026-11-09T11:05:00Z"))).toBeNull(); // 3 lần hết lượt vẫn được làm lại
      // Lỗi thật của kịch bản vẫn tính như cũ: 1 lần lỗi thật + vừa lỗi → nghỉ; thêm 1 lần nữa → bỏ.
      insert("creative_job", { biz_id: B, tool: "flow-thu-cong", title: "v", input: {}, status: "failed", error: "Cảnh 2 sai lời thoại", ended_at: "2026-11-09T11:00:00Z", source_content_id: ci });
      expect(videoRetryBlocked(B, ci, at("2026-11-09T11:05:00Z"))).toContain("nghỉ");
      insert("creative_job", { biz_id: B, tool: "flow-thu-cong", title: "v", input: {}, status: "failed", error: "Thiếu clip cảnh 3", ended_at: "2026-11-09T04:00:00Z", source_content_id: ci });
      expect(videoRetryBlocked(B, ci, at("2026-11-09T11:05:00Z"))).toContain("2 lần");
    });
  });
});
