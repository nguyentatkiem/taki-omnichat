import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import type { SeoArticle } from "@dotaka/contracts";
import { DEFAULT_SETTINGS, byId, getAppSetting, insert, openDb, q, setAppSetting, update } from "@dotaka/db";
import { finalizeTask } from "./runtime.ts";
import {
  addDirective, buildDayReport, cliAi, ensureRubric, evolveRubric, getRubric, improveLoop, learnFromSeo, outcomesOf, pauseSeo, removeDirective, resumeSeo, runRefresh, runSeoGate,
  sendSeoReport, seoAutoOverview, seoAutopilotDaily, seoTelegramCommand, type Evaluation, type SeoAi,
  geoAuditArticle, geoAuditText, seoGeoOverview, seoReviewChecks,
} from "./seo-auto.ts";
import { defaultRubric, seoChecks } from "./seo-auto-core.ts";
import { junkKeyword, linkablePage, saveSeoSettings, seoSettings } from "./seo-intel.ts";
import { goodArticle, KW } from "./seo-test-helpers.ts";

// Tạo ảnh bài SEO gọi AI thật (Chrome Flow / CLI): test không được chạm — trả "bỏ qua".
vi.mock("./seo-images.ts", async (orig) => ({ ...(await orig<typeof import("./seo-images.ts")>()), ensureSeoImages: vi.fn(async () => ({ words: 0, required: 0, have: 0, made: 0, failed: 0, skipped: "test", errors: [] })) }));

let B = "";
const DNA = {
  company: { name: "DOTAKA", brand: "DOTAKA", website: "https://dotaka.vn", industry: "Đào tạo kinh doanh" }, positioning: "Đào tạo kinh doanh cho CEO",
  audience: [{ name: "CEO", pains: ["vận hành thủ công"], goals: ["tự động hóa vận hành"] }], products: [{ key: "ceo", name: "Khóa CEO Vận Hành", summary: "x", format: "online", price: null }],
  differentiators: [], forbiddenClaims: ["cam kết doanh thu"], bannedChars: ["—"], voice: { style: [], do: [], dont: [], sample: "" }, offers: [], channels: [], goals: { yearTarget: 0, currentRunRate: 0, painPoint: "", competitors: [] },
};
const TABLES = ["biz", "dna_profile", "task", "job", "audit_log", "agent_config", "content_item", "app_setting", "seo_keyword", "seo_rank", "seo_competitor", "seo_competitor_page", "seo_suggestion", "seo_eval", "lesson", "exemplar", "review_score", "approval", "channel", "post"];
beforeAll(() => { openDb(":memory:"); });
beforeEach(() => {
  for (const t of TABLES) q.run(`DELETE FROM ${t}`);
  B = insert("biz", { name: "DOTAKA", timezone: "Asia/Ho_Chi_Minh", currency: "VND", settings: { ...DEFAULT_SETTINGS } }).id;
  insert("dna_profile", { biz_id: B, version: 1, status: "active", data: DNA, created_by: "test" });
  insert("agent_config", { biz_id: B, agent_key: "seo_web", autonomy: "L1", enabled: 1, tools: [], token_budget_run: 200000, token_budget_day: 500000, limits: {} });
});
afterEach(() => { vi.restoreAllMocks(); });

/** AI giả có kịch bản điểm: mỗi lần chấm lấy điểm kế tiếp (điểm cuối lặp lại). Ghi lại số lượt gọi. */
function fakeAi(scores: number[], o: { noEval?: boolean; noRewrite?: boolean } = {}) {
  const n = { ev: 0, rw: 0, rubric: 0 }, seen: { findings: string[][]; directives: string[][]; lessons: string[][] } = { findings: [], directives: [], lessons: [] };
  const ai: SeoAi = {
    async proposeRubric() { n.rubric++; return { criteria: [{ key: "intent", label: "Đúng ý định", weight: 40, description: "d" }, { key: "depth", label: "Chiều sâu", weight: 30, description: "d" }, { key: "trust", label: "Uy tín", weight: 30, description: "d" }], rationale: "AI tự đặt" }; },
    async evaluate(_b, i) {
      if (o.noEval) return null;
      const sc = scores[Math.min(n.ev++, scores.length - 1)];
      const ev: Evaluation = { criteria: i.rubric.criteria.map((c) => ({ key: c.key, score: sc, evidence: "trích đoạn", fix: sc < 95 ? `Sửa ${c.key}` : "" })), objections: sc < 95 ? [{ point: "Thiếu ví dụ thật", fix: "Thêm 1 ví dụ", severity: "high" }] : [] };
      return ev;
    },
    async rewrite(_b, i) {
      if (o.noRewrite) return null;
      n.rw++; seen.findings.push(i.findings); seen.directives.push(i.directives); seen.lessons.push(i.lessons);
      return { ...goodArticle(`r${n.rw}`), intent: "info", outline: ["a", "b", "c"] } as SeoArticle;
    },
  };
  return { ai, n, seen };
}
const asSeo = (a = goodArticle()): SeoArticle => ({ ...a, intent: "info", outline: ["a", "b", "c"] }) as SeoArticle;
const loopOpts = (ai: SeoAi, over: any = {}) => ({ intent: "info", rubric: defaultRubric(), passScore: 95, maxRounds: 3, directives: [], lessons: [], siteLinks: [], rules: { bannedChars: ["—"], forbidden: ["cam kết doanh thu"] }, ai, ...over });

describe("vòng tự chấm → phản biện → hoàn thiện", () => {
  it("đạt ngưỡng ngay vòng đầu: không viết lại", async () => {
    const f = fakeAi([97]);
    const r = await improveLoop(B, asSeo(), loopOpts(f.ai));
    expect(r).toMatchObject({ kind: "pass", rounds: 1, score: 97 });
    expect(f.n).toMatchObject({ ev: 1, rw: 0 });
  });
  it("82 → 91 → 96: tự viết lại 2 lần rồi đạt; phản biện + điểm yếu được đưa vào lần viết lại", async () => {
    const f = fakeAi([82, 91, 96]);
    const r = await improveLoop(B, asSeo(), loopOpts(f.ai, { directives: ["giọng gần gũi"], lessons: ["Bài dài thắng"] }));
    expect(r).toMatchObject({ kind: "pass", rounds: 3, score: 96 });
    expect(f.n).toMatchObject({ ev: 3, rw: 2 });
    expect(f.seen.findings[0].join("\n")).toMatch(/Phản biện high.*Thiếu ví dụ thật/);
    expect(f.seen.findings[0].join("\n")).toMatch(/\[intent 82\/100\] Sửa intent/);
    expect(f.seen.directives[0]).toEqual(["giọng gần gũi"]);
    expect(f.seen.lessons[0]).toEqual(["Bài dài thắng"]);
    expect(r.output.title).toBe(goodArticle().title);
  });
  it("hết số vòng vẫn dưới ngưỡng → giữ lại, KHÔNG đạt; giữ bản điểm cao nhất chứ không phải bản cuối", async () => {
    const f = fakeAi([90, 93, 88, 92]);
    const r = await improveLoop(B, asSeo(), loopOpts(f.ai, { maxRounds: 3 }));
    expect(r.kind).toBe("held");
    expect(r.rounds).toBe(4);
    expect(r.score).toBe(93);
    expect(r.best.round).toBe(2);
    expect(f.n.rw).toBe(3);
  });
  it("điểm AI cao nhưng luật cứng chặn (bài ngắn) → không bao giờ qua 95; bỏ qua lượt chấm AI tốn token, sửa luôn", async () => {
    const f = fakeAi([99]);
    const r = await improveLoop(B, asSeo(goodArticle("v0", { bodyMarkdown: "bài quá ngắn" })), loopOpts(f.ai));
    expect(r.history[0]).toMatchObject({ round: 1, cap: 89, evaluation: null });
    expect(r.history[0].score).toBeLessThan(95);
    expect(f.seen.findings[0].join("\n")).toMatch(/\[Luật\] Bài đủ dài/);
    expect(r.kind).toBe("pass"); // sau khi viết lại bằng bài chuẩn thì đạt
    expect(f.n.ev).toBe(1);       // chỉ chấm AI 1 lượt thay vì 2
  });
  it("tuyên bố bị cấm trong bài viết lại vẫn bị chặn; ký tự cấm bị gỡ trước khi chấm", async () => {
    const bad = asSeo(goodArticle("v0", { bodyMarkdown: goodArticle().bodyMarkdown + "\nCam kết doanh thu tăng gấp đôi — chắc chắn.\n", title: `${KW} — hướng dẫn` }));
    const f = fakeAi([99]);
    const r = await improveLoop(B, bad, loopOpts(f.ai, { maxRounds: 0 }));
    expect(r.kind).toBe("held");
    expect(r.best.article.title).not.toContain("—");
    expect(r.best.cap).toBe(60);
  });
  it("AI không dùng được (chưa đăng nhập CLI) → 'unavailable', không chấm giả, không đăng", async () => {
    const r = await improveLoop(B, asSeo(), loopOpts(fakeAi([99], { noEval: true }).ai));
    expect(r.kind).toBe("unavailable");
    const r2 = await improveLoop(B, asSeo(), loopOpts(fakeAi([80], { noRewrite: true }).ai));
    expect(r2.kind).toBe("held");
    expect(r2.rounds).toBe(1);
  });
  it("từ khoá chính do kế hoạch giao, agent viết lại không được đổi", async () => {
    const ai = fakeAi([90, 96]).ai;
    const orig = ai.rewrite;
    ai.rewrite = async (b, i) => ({ ...(await orig(b, i))!, keyword: "từ khoá lạ" });
    const r = await improveLoop(B, asSeo(), loopOpts(ai));
    expect(r.output.keyword).toBe(KW);
  });
});

describe("bộ tiêu chí tự đặt + tự tiến hoá", () => {
  it("lần đầu AI tự đặt tiêu chí (1 lần/ngày), sau đó dùng lại; AI lỗi thì dùng bản mặc định", async () => {
    const f = fakeAi([97]);
    const r = await ensureRubric(B, { ai: f.ai, ready: true });
    expect(r).toMatchObject({ source: "ai", version: 1 });
    expect(r.criteria.reduce((a, c) => a + c.weight, 0)).toBe(100);
    await ensureRubric(B, { ai: f.ai, ready: true });
    expect(f.n.rubric).toBe(1);
    q.run("DELETE FROM app_setting");
    expect((await ensureRubric(B, { ready: false })).source).toBe("default");
  });
  it("tiến hoá mỗi tuần khi đủ dữ liệu; chưa đủ 7 ngày hoặc < 12 lượt chấm thì giữ nguyên", async () => {
    const f = fakeAi([97]);
    await ensureRubric(B, { ai: f.ai, ready: true });
    expect(await evolveRubric(B, { ai: f.ai, ready: true })).toBeNull();
    const old = { ...getRubric(B), updatedAt: new Date(Date.now() - 8 * 86400_000).toISOString() };
    q.run("UPDATE app_setting SET value = ? WHERE key = ?", JSON.stringify(old), `seo:rubric:${B}`);
    expect(await evolveRubric(B, { ai: f.ai, ready: true })).toBeNull(); // 0 lượt chấm mới
    for (let i = 0; i < 12; i++) insert("seo_eval", { biz_id: B, keyword: "k", round: 1, score: 90, result: {}, mode: "write" });
    const next = await evolveRubric(B, { ai: f.ai, ready: true });
    expect(next).toMatchObject({ source: "evolved", version: old.version + 1 });
  });
});

/** Dựng 1 việc SEO tự động đã viết xong (đang ở bước hoàn thiện) kèm nội dung + bản chấm cũ. */
function mkTask(over: { seoAuto?: boolean; article?: SeoArticle; suggestion?: boolean } = {}) {
  const art = over.article ?? asSeo();
  const kw = q.get<any>("SELECT * FROM seo_keyword WHERE biz_id = ? AND keyword = ?", B, art.keyword)
    ?? insert("seo_keyword", { biz_id: B, keyword: art.keyword, kind: "long_tail", intent: "info", source: "manual", score: 70, status: "queued", tracked: 1, meta: {} });
  const sg = over.suggestion === false ? null : insert("seo_suggestion", { biz_id: B, kind: "write", source: "plan", title: "t", keyword: art.keyword, reason: "r", priority: 70, status: "assigned", day: "2026-11-14", meta: { keywordId: kw.id, key: `k:${kw.id}` } });
  const task = insert("task", { biz_id: B, goal_id: null, agent_key: "seo_web", title: "SEO", status: "in_review", output: art, depends_on: [], input: { standalone: true, noPublish: false, keyword: art.keyword, ...(over.seoAuto === false ? {} : { seoAuto: true, seoSuggestionId: sg?.id }) } });
  const content = (require_toContent(art)) as { title: string; body: string };
  const ci = insert("content_item", { biz_id: B, task_id: task.id, agent_key: "seo_web", kind: "seo_article", channel: "website", title: content.title, body: content.body, status: "in_review" });
  const rs = insert("review_score", { biz_id: B, subject_type: "content_item", subject_id: ci.id, rubric_key: "seo_article", rubric_version: 2, total: 80, verdict: "pass", result: {} });
  update("content_item", ci.id, { review_score_id: rs.id });
  update("seo_keyword", kw.id, { task_id: task.id });
  return { task: byId<any>("task", task.id)!, ci: byId<any>("content_item", ci.id)!, kw, sg };
}
const require_toContent = (a: SeoArticle) => ({ title: a.title, body: `Meta: ${a.metaDescription}\nTừ khóa: ${a.keyword}\n\n${a.bodyMarkdown}` });

describe("cổng điểm trong luồng viết bài", () => {
  // Tiêu chí đã được AI tự đặt từ trước → runSeoGate không gọi thêm AI thật để đặt tiêu chí.
  beforeEach(async () => { await ensureRubric(B, { ai: fakeAi([97]).ai, ready: true }); });
  it("việc không phải SEO tự động / đang dừng / đã tắt → cổng 'off' (bài đi đường duyệt thường)", async () => {
    const t = mkTask({ seoAuto: false });
    expect((await runSeoGate(t.task, t.ci, { ai: fakeAi([99]).ai })).kind).toBe("off");
    const t2 = mkTask();
    pauseSeo(B, "t");
    expect((await runSeoGate(t2.task, t2.ci, { ai: fakeAi([99]).ai })).kind).toBe("off");
  });
  it("đạt: lưu từng vòng chấm, ghi bản tốt nhất vào bài, không động tới bài khi đạt ngay", async () => {
    const t = mkTask();
    const f = fakeAi([90, 97]);
    const g = await runSeoGate(t.task, t.ci, { ai: f.ai, ready: true });
    expect(g).toMatchObject({ kind: "pass", rounds: 2 });
    const rows = q.all<any>("SELECT round, score, final, outcome FROM seo_eval WHERE task_id = ? ORDER BY round", t.task.id);
    expect(rows.map((r) => [r.round, r.final, r.outcome])).toEqual([[1, 0, null], [2, 1, "published"]]);
    expect(byId<any>("content_item", t.ci.id)!.body).toContain("ýr1");  // bản viết lại
    expect(byId<any>("task", t.task.id)!.output.bodyMarkdown).toContain("ýr1");
  });
  it("không đạt: trả 'held', bài giữ bản điểm cao nhất; từ khoá về hàng chờ, lần thứ 3 thì bỏ", async () => {
    const { seoGateHeld } = await import("./seo-auto.ts");
    const t = mkTask();
    const g = await runSeoGate(t.task, t.ci, { ai: fakeAi([80, 85, 83, 84]).ai, ready: true });
    expect(g).toMatchObject({ kind: "held", score: 85 });
    seoGateHeld(t.task, g);
    expect(byId<any>("seo_suggestion", t.sg!.id)!.status).toBe("held");
    expect(byId<any>("seo_keyword", t.kw.id)!).toMatchObject({ status: "new" });
    update("seo_keyword", t.kw.id, { meta: { failures: 2 } });
    seoGateHeld(t.task, g);
    expect(byId<any>("seo_keyword", t.kw.id)!.status).toBe("dismissed");
  });
  it("finalizeTask: đạt 95+ → tự duyệt + xếp lệnh đăng; chưa đạt → chặn, KHÔNG xếp lệnh đăng", async () => {
    const ok = mkTask();
    vi.spyOn(cliAi, "evaluate").mockImplementation(async (_b, i) => ({ criteria: i.rubric.criteria.map((c) => ({ key: c.key, score: 97, evidence: "", fix: "" })), objections: [] }));
    await finalizeTask(ok.task.id);
    expect(byId<any>("task", ok.task.id)!.status).toBe("done");
    expect(byId<any>("content_item", ok.ci.id)!.status).toBe("approved");
    expect(q.all<any>("SELECT name FROM job").map((j) => j.name)).toContain("publish.schedule");
    expect(q.get("SELECT id FROM approval WHERE subject_id = ?", ok.task.id)).toBeUndefined(); // không qua hộp duyệt

    q.run("DELETE FROM job");
    const bad = mkTask({ article: asSeo(goodArticle("b9", { keyword: "từ khoá khác về kế toán" })) });
    vi.spyOn(cliAi, "evaluate").mockImplementation(async (_b, i) => ({ criteria: i.rubric.criteria.map((c) => ({ key: c.key, score: 70, evidence: "", fix: "sửa" })), objections: [] }));
    vi.spyOn(cliAi, "rewrite").mockResolvedValue(null);
    await finalizeTask(bad.task.id);
    const t = byId<any>("task", bad.task.id)!;
    expect(t.status).toBe("blocked");
    expect(t.error.code).toBe("SEO_BELOW_PASS");
    expect(byId<any>("content_item", bad.ci.id)!.status).toBe("blocked");
    expect(q.all<any>("SELECT name FROM job").map((j) => j.name)).not.toContain("publish.schedule");
  });
  it("finalizeTask khi Sếp đã bấm dừng giữa chừng → bài về hộp Duyệt (người quyết), không tự đăng", async () => {
    const t = mkTask();
    pauseSeo(B, "t");
    await finalizeTask(t.task.id);
    expect(byId<any>("task", t.task.id)!.status).toBe("awaiting_approval");
    expect(q.get("SELECT id FROM approval WHERE subject_id = ? AND status = 'pending'", t.task.id)).toBeTruthy();
    expect(q.all<any>("SELECT name FROM job").map((j) => j.name)).not.toContain("publish.schedule");
  });
});

describe("tự lên ≥ 5 bài mỗi ngày", () => {
  const seedKeywords = (n = 14) => { for (let i = 0; i < n; i++) insert("seo_keyword", { biz_id: B, keyword: `từ khoá riêng biệt số ${i * 7 + 1} ${["alpha", "beta", "gamma", "delta", "omega", "sigma", "kappa"][i % 7]}`, kind: (["long_tail", "product", "geo", "industry", "short", "super_broad", "long_tail"] as const)[i % 7], intent: i % 3 === 0 ? "transactional" : "info", source: "manual", score: 80 - i, status: "new", tracked: 0, meta: { relevance: 0.8 } }); };
  it("mỗi ngày giao ĐÚNG ≥ 5 việc SEO tự động (cờ seoAuto + đăng sau duyệt + chỉ dẫn của Sếp), báo kế hoạch lên Telegram; chạy lại không giao thêm", async () => {
    seedKeywords();
    addDirective(B, "mỗi bài có 1 ví dụ thực tế", "t");
    const msgs: string[] = [];
    const deps = { ready: true, ai: fakeAi([97]).ai, notify: async (_b: string, t: string) => void msgs.push(t), now: new Date("2026-11-14T00:30:00Z") };
    const r = await seoAutopilotDaily(B, deps);
    expect(r.dispatched).toBeGreaterThanOrEqual(5);
    const tasks = q.all<any>("SELECT * FROM task WHERE agent_key = 'seo_web'");
    expect(tasks.length).toBe(r.dispatched);
    expect(tasks.every((t) => t.input.seoAuto === true && t.input.noPublish === false)).toBe(true);
    expect(tasks[0].input.instruction).toContain("CHỈ DẪN BẮT BUỘC CỦA SẾP");
    expect(tasks[0].input.instruction).toContain("mỗi bài có 1 ví dụ thực tế");
    expect(msgs[0]).toMatch(/sẽ làm \d+ bài \(chỉ đăng bài ≥ 95 điểm\)/);
    expect((await seoAutopilotDaily(B, deps)).skipped).toBe("enough");
    expect(q.scalar<number>("SELECT COUNT(*) FROM task WHERE agent_key = 'seo_web'")).toBe(r.dispatched!);
  });
  it("đang dừng / tắt → không làm gì; chưa có CLI → không viết, nhắc đúng 1 lần/ngày", async () => {
    seedKeywords();
    const msgs: string[] = [];
    const base = { ai: fakeAi([97]).ai, notify: async (_b: string, t: string) => void msgs.push(t), now: new Date("2026-11-14T00:30:00Z") };
    pauseSeo(B, "t");
    expect((await seoAutopilotDaily(B, { ...base, ready: true })).skipped).toBe("paused");
    resumeSeo(B, "t");
    expect((await seoAutopilotDaily(B, { ...base, ready: false })).skipped).toBe("cli");
    await seoAutopilotDaily(B, { ...base, ready: false });
    expect(msgs.filter((m) => m.includes("tài khoản CLI"))).toHaveLength(1);
    expect(q.scalar<number>("SELECT COUNT(*) FROM task")).toBe(0);
    saveSeoSettings(B, { auto: false }, "t");
    expect((await seoAutopilotDaily(B, { ...base, ready: true })).skipped).toBe("off");
  });
  it("đề xuất tối ưu từ thứ hạng cho bài ĐÃ CÓ → làm mới bài cũ (không viết trùng bài mới)", async () => {
    seedKeywords(6);
    const old = mkTask({ suggestion: false });
    update("content_item", old.ci.id, { status: "approved" });
    insert("seo_suggestion", { biz_id: B, kind: "optimize", source: "rank", title: `"${KW}" đang hạng 7`, keyword: KW, reason: "Gần top 3", priority: 99, status: "open", day: "2026-11-14", meta: { key: "rank:x:optimize" } });
    const r = await seoAutopilotDaily(B, { ready: true, ai: fakeAi([97]).ai, notify: async () => {}, now: new Date("2026-11-14T00:30:00Z") });
    expect(r.dispatched).toBeGreaterThanOrEqual(5);
    const refresh = q.all<any>("SELECT payload FROM job WHERE name = 'seo.refresh'");
    expect(refresh).toHaveLength(1);
    expect(refresh[0].payload.contentItemId).toBe(old.ci.id);
    expect(q.scalar<number>("SELECT COUNT(*) FROM task WHERE agent_key = 'seo_web' AND json_extract(input, '$.keyword') = ?", KW)).toBe(1); // chỉ bài cũ
  });
  it("làm mới bài: đạt ngưỡng thì ghi bản mới (giữ từ khoá), không đạt thì giữ nguyên bản cũ", async () => {
    const t = mkTask({ suggestion: false });
    update("content_item", t.ci.id, { status: "approved" });
    const sg = insert("seo_suggestion", { biz_id: B, kind: "optimize", source: "rank", title: "t", keyword: KW, reason: "Gần top 3", priority: 80, status: "assigned", day: "2026-11-14", meta: { key: "k1" } });
    const f = fakeAi([90, 97]);
    expect(await runRefresh(B, t.ci.id, sg.id, { ai: f.ai, ready: true, publish: false })).toMatchObject({ kind: "pass" });
    expect(f.seen.findings[0].join("\n")).toContain("[Thứ hạng/đối thủ] Gần top 3");
    const ci = byId<any>("content_item", t.ci.id)!;
    expect(ci.body).toContain("ýr1");
    expect(ci.body).toContain(`Từ khóa: ${KW}`);
    expect(byId<any>("seo_suggestion", sg.id)!.status).toBe("done");
    const before = ci.body;
    const t2 = mkTask({ suggestion: false, article: asSeo(goodArticle("z", { keyword: "chủ đề khác hẳn" })) });
    update("content_item", t2.ci.id, { status: "approved" });
    expect(await runRefresh(B, t2.ci.id, null, { ai: fakeAi([70]).ai, ready: true, publish: false })).toMatchObject({ kind: "held" });
    expect(byId<any>("content_item", t2.ci.id)!.body).toContain("ýz0");
    expect(before).toBe(byId<any>("content_item", t.ci.id)!.body);
  });
});

describe("tự học: nối Feedback loop", () => {
  /** Tạo bài đã đăng + kết quả hạng thật. `daysAgo`: bài lên mạng từ bao giờ. */
  function published(kind: string, pos: number | null, o: { daysAgo?: number; score?: number; i: number }) {
    const art = asSeo(goodArticle(`p${o.i}`, { keyword: `từ khoá bài đã đăng số ${o.i}`, title: `Bài đã đăng số ${o.i}: ${KW}` }));
    const t = mkTask({ article: art, suggestion: false });
    const at = new Date(Date.now() - (o.daysAgo ?? 14) * 86400_000).toISOString();
    q.run("UPDATE content_item SET status = 'approved', updated_at = ? WHERE id = ?", at, t.ci.id);
    update("seo_keyword", t.kw.id, { kind, last_position: pos, last_checked_at: new Date().toISOString() });
    insert("seo_eval", { biz_id: B, task_id: t.task.id, content_item_id: t.ci.id, keyword: art.keyword, round: 2, score: o.score ?? 96, final: 1, outcome: "published", result: { criteria: [{ key: "depth", score: 80, fix: "thêm số liệu thật" }] } });
    return t;
  }
  it("rút bài học từ kết quả thật vào bảng lesson (active, agent seo_web) + ví dụ mẫu từ bài thắng; chạy lại không nhân đôi", () => {
    let i = 0;
    for (const [k, pos] of [["long_tail", 3], ["long_tail", 6], ["long_tail", 9], ["super_broad", null], ["super_broad", null], ["super_broad", 45]] as const) published(k, pos, { i: i++ });
    const n = learnFromSeo(B);
    expect(n).toBeGreaterThan(0);
    const ls = q.all<any>("SELECT * FROM lesson WHERE agent_key = 'seo_web'");
    expect(ls.every((l) => l.status === "active")).toBe(true);
    expect(ls.some((l) => /từ khoá dài đang thắng: 3\/3/.test(l.statement))).toBe(true);
    expect(ls.some((l) => /siêu rộng kém hiệu quả/.test(l.statement))).toBe(true);
    const winners = q.all<any>("SELECT * FROM exemplar WHERE kind = 'winner' AND agent_key = 'seo_web'");
    expect(winners).toHaveLength(3);
    expect(learnFromSeo(B)).toBe(0);
    expect(q.scalar<number>("SELECT COUNT(*) FROM lesson WHERE agent_key = 'seo_web'")).toBe(ls.length);
  });
  it("bài mới đăng < 7 ngày chưa được dùng để kết luận; chỉ giữ 5 bài học active", () => {
    for (let i = 0; i < 6; i++) published("long_tail", 2, { i, daysAgo: 2 });
    learnFromSeo(B);
    expect(q.all<any>("SELECT evidence FROM lesson WHERE agent_key = 'seo_web'").some((l) => String(l.evidence.key).startsWith("outcome:"))).toBe(false); // chưa đủ 7 ngày: không kết luận về kết quả
    expect(q.scalar<number>("SELECT COUNT(*) FROM exemplar")).toBe(0);
    for (let i = 0; i < 8; i++) insert("lesson", { biz_id: B, agent_key: "seo_web", statement: `bài học ${i}`, evidence: { key: `x${i}` }, status: "active" });
    learnFromSeo(B);
    expect(q.scalar<number>("SELECT COUNT(*) FROM lesson WHERE agent_key = 'seo_web' AND status = 'active'")).toBe(5);
  });
  it("bài học active đi vào ngữ cảnh lần viết kế tiếp (qua bảng lesson mà learnDaily/runtime đã đọc) và learnDaily gọi móc SEO", async () => {
    const { learnDaily } = await import("./learning.ts");
    let i = 0;
    for (const [k, pos] of [["long_tail", 3], ["long_tail", 6], ["long_tail", 9], ["super_broad", null], ["super_broad", null], ["super_broad", 45]] as const) published(k, pos, { i: i++ });
    learnDaily(B);
    expect(q.scalar<number>("SELECT COUNT(*) FROM lesson WHERE agent_key = 'seo_web' AND status = 'active'")).toBeGreaterThan(0);
    expect(outcomesOf(B)).toHaveLength(6);
  });
});

describe("báo cáo Telegram + dừng/sửa", () => {
  it("báo cáo cuối ngày: đã đăng / giữ lại / cảnh báo; gửi qua Telegram", async () => {
    const t = mkTask();
    await runSeoGate(t.task, t.ci, { ai: fakeAi([97]).ai, ready: true });
    const t2 = mkTask({ article: asSeo(goodArticle("q", { keyword: "bài thứ hai" })) });
    await runSeoGate(t2.task, t2.ci, { ai: fakeAi([80]).ai, ready: true });
    const msgs: string[] = [];
    const text = await sendSeoReport(B, { notify: async (_b, m) => void msgs.push(m) });
    expect(msgs).toEqual([text]);
    expect(text).toContain("Đã đăng 1/5 bài");
    expect(text).toContain("⛔ Giữ lại 1 bài");
    expect(text).toMatch(/Trần đăng website\/ngày đang là 3, thấp hơn 5/);
    expect(text).toContain("Chưa nối kênh website");
    expect(getAppSetting<any>(`seo:run:${B}:report`)?.ok).toBe(true);
    expect(buildDayReport(B).published).toHaveLength(1);
  });
  it("/seo dừng · chạy · sửa · bỏ · ngay · báo cáo — Telegram điều khiển được, lệnh khác trả null", async () => {
    expect(await seoTelegramCommand(B, "xin chào")).toBeNull();
    expect(await seoTelegramCommand(B, "/seo dừng")).toMatch(/Đã dừng/);
    expect(seoSettings(B).paused).toBe(true);
    expect(await seoTelegramCommand(B, "/seo chạy")).toMatch(/chạy lại/);
    expect(seoSettings(B).paused).toBe(false);
    expect(await seoTelegramCommand(B, "/seo sửa viết giọng gần gũi hơn")).toMatch(/chỉ dẫn #1/);
    expect(await seoTelegramCommand(B, "/seo sửa thêm 1 ví dụ mỗi bài")).toMatch(/chỉ dẫn #2/);
    expect(seoSettings(B).directives).toEqual(["viết giọng gần gũi hơn", "thêm 1 ví dụ mỗi bài"]);
    const status = (await seoTelegramCommand(B, "/seo"))!;
    expect(status).toContain("đang tự chạy 100%");
    expect(status).toContain("2. thêm 1 ví dụ mỗi bài");
    expect(await seoTelegramCommand(B, "/seo bỏ 1")).toMatch(/Đã bỏ chỉ dẫn #1/);
    expect(seoSettings(B).directives).toEqual(["thêm 1 ví dụ mỗi bài"]);
    await expect(seoTelegramCommand(B, "/seo bỏ 9")).rejects.toThrow(/Không có chỉ dẫn/);
    expect(await seoTelegramCommand(B, "/seo ngay")).toMatch(/xếp lượt viết/);
    expect(q.all<any>("SELECT name FROM job").map((j) => j.name)).toContain("seo.auto");
    expect(() => removeDirective(B, 5, "t")).toThrow();
  });
  it("tổng quan cho giao diện: trạng thái, tiêu chí, kết quả hôm nay, bài học, cảnh báo", async () => {
    const t = mkTask();
    await runSeoGate(t.task, t.ci, { ai: fakeAi([97]).ai, ready: true });
    const o = seoAutoOverview(B);
    expect(o.state).toMatchObject({ on: true, paused: false, active: true });
    expect(o.settings).toMatchObject({ dailyArticles: 5, passScore: 95, maxRounds: 3 });
    expect(o.today).toHaveLength(1);
    expect(o.rubric.criteria.length).toBeGreaterThanOrEqual(3);
    expect(o.cap).toBe(3);
  });
  it("cài đặt: tối thiểu 5 bài/ngày, ngưỡng 90-100", () => {
    expect(() => saveSeoSettings(B, { dailyArticles: 4 }, "t")).toThrow();
    expect(() => saveSeoSettings(B, { passScore: 80 }, "t")).toThrow();
    expect(saveSeoSettings(B, { dailyArticles: 8, passScore: 96 }, "t")).toMatchObject({ dailyArticles: 8, passScore: 96 });
    expect(seoSettings(B)).toMatchObject({ auto: true, paused: false, dailyArticles: 8 });
  });
});

describe("trang GEO & Kiểm chứng (code, 0 token)", () => {
  const body = (a: ReturnType<typeof goodArticle>) => `Meta: ${a.metaDescription}\nTừ khóa: ${a.keyword}\n\n${a.bodyMarkdown}`;
  it("tổng quan: chấm GEO từng bài, phát hiện bài trùng, đọc lượt chấm có kiểm chứng + Sổ lỗi", () => {
    const g = goodArticle();
    const a = insert("content_item", { biz_id: B, agent_key: "seo_web", kind: "seo_article", channel: "website", title: g.title, body: body(g), status: "approved" });
    insert("content_item", { biz_id: B, agent_key: "seo_web", kind: "seo_article", channel: "website", title: "Bài khác hẳn tiêu đề", body: body(g), status: "approved" });
    insert("seo_eval", { biz_id: B, content_item_id: a.id, keyword: KW, mode: "write", round: 2, score: 89, rubric_version: 1, final: 1, outcome: "held", words: 900,
      result: { checks: [{ check: "GEO: mở bài trả lời thẳng", severity: "minor" }], claims: [{ quote: "Tăng 300% doanh thu", problem: "invented", fix: "Bỏ" }], criteria: [{ key: "geo", score: 70 }] } });
    saveSeoSettings(B, { errorRules: [{ find: "cam kết 100%", replace: null, message: "không hứa" }] }, "test");
    const o = seoGeoOverview(B);
    expect(o.summary).toMatchObject({ articles: 2, checked: 2, duplicates: 2, flaggedClaims: 1 });
    expect(o.articles[0].uniqueness).toBe(0);
    expect(o.articles[0].blocking).toContain("Nội dung riêng so với bài đã có (≥ 60%)");
    expect(o.evals[0]).toMatchObject({ geo: 70, claims: [{ problem: "invented" }] });
    expect(o.ledger.rules).toEqual([{ find: "cam kết 100%", replace: null, message: "không hứa" }]);
    expect(o.rubricGeo?.key).toBe("geo");
    const d = geoAuditArticle(B, a.id);
    expect(d.lastEval?.claims).toHaveLength(1);
    expect(d.checks.length).toBeGreaterThan(15);
  });
  it("dán bài để kiểm: cụm trong Sổ lỗi chặn bài, câu thiếu nguồn được liệt kê", () => {
    saveSeoSettings(B, { errorRules: [{ find: "cam kết 100%", replace: null, message: "không hứa" }] }, "test");
    const g = goodArticle();
    const r = geoAuditText(B, { ...g, bodyMarkdown: `${g.bodyMarkdown}\n\nChúng tôi cam kết 100% hiệu quả, theo khảo sát năm 2025.\n` });
    expect(r.cap).toBe(89);
    expect(r.claims.some((c) => !c.cited)).toBe(true);
    expect(r.uniqueness).toBeNull();
  });
});

describe("bài SEO ngoài cổng tự động: kiểm code ở bước Duyệt theo pillar", () => {
  it("bài tin tức (pillar tin tức của website): luật nguồn giữ mức nặng; lỗi GEO khác hạ còn nhẹ; bài cổng tự động bỏ qua", async () => {
    setAppSetting("seo:pillars:dotaka.vn", [
      { key: "tin-tuc", label: "Tin tức", type: "news", wpCategoryId: 1, share: 0.3, keywords: ["ra mat"] },
      { key: "kien-thuc", label: "Kiến thức", type: "knowledge", wpCategoryId: 2, share: 0.7, keywords: [] },
    ]);
    const g = goodArticle();
    const out = { ...g, intent: "info", outline: ["a", "b", "c"], bodyMarkdown: `${g.bodyMarkdown}\n\nCổ phiếu tăng 12% năm 2025.\n` };
    const task = { biz_id: B, agent_key: "seo_web", input: { item: { angle: "Bài TIN TỨC về sự kiện" } } };
    const c = await seoReviewChecks(task, out, { http: null });
    expect(c.find((x) => x.check === "[Tin tức] Tin tức: ≥ 2 nguồn độc lập có liên kết")).toMatchObject({ passed: false, severity: "major" });
    expect(c.find((x) => x.check.startsWith("[Tin tức] Câu khẳng định"))?.severity).toBe("major");
    expect(c.every((x) => (x.severity as string) !== "hint")).toBe(true);
    const k = await seoReviewChecks({ ...task, input: {} }, out, { http: null });
    expect(k[0].check.startsWith("[Kiến thức]")).toBe(true);
    expect(k.filter((x) => !x.passed && x.severity === "major")).toEqual([]);
    expect(await seoReviewChecks({ ...task, input: { seoAuto: true } }, out, { http: null })).toEqual([]);
  });
});

describe("sửa 9/9 bài bị giữ ngày 18/11", () => {
  it("câu phủ định không bị coi là tuyên bố cấm (máy KHÔNG chống nước, không cam kết kết quả)", () => {
    const g = goodArticle();
    const ok = seoChecks({ ...g, bodyMarkdown: `${g.bodyMarkdown}\n\nLưu ý máy không chống nước. Không cam kết kết quả.\n` }, { forbidden: ["chống nước", "cam kết kết quả"] });
    expect(ok.cap).toBe(100);
    const bad = seoChecks({ ...g, bodyMarkdown: `${g.bodyMarkdown}\n\nMáy chống nước tuyệt đối.\n` }, { forbidden: ["chống nước"] });
    expect(bad.cap).toBe(60);
  });
  it("website chưa có danh sách trang: không bắt lỗi liên kết nội bộ", () => {
    const g = { ...goodArticle(), internalLinks: [] };
    expect(seoChecks(g, { siteLinks: 0 }).checks.find((c) => c.check.startsWith("Có ≥ 2 liên kết"))?.passed).toBe(true);
    expect(seoChecks(g, { siteLinks: 5 }).checks.find((c) => c.check.startsWith("Có ≥ 2 liên kết"))?.passed).toBe(false);
  });
  it("dừng sớm khi điểm kẹt xa ngưỡng (tiết kiệm token)", async () => {
    const f = fakeAi([70, 71, 72, 73]);
    const r = await improveLoop(B, asSeo(), loopOpts(f.ai, { maxRounds: 3 }));
    expect(r).toMatchObject({ kind: "held", rounds: 2 });
    expect(f.n.ev).toBe(2);
    const g = fakeAi([84, 90, 96]);                                   // còn tiến bộ → vẫn viết tiếp tới khi đạt
    expect(await improveLoop(B, asSeo(), loopOpts(g.ai, { maxRounds: 3 }))).toMatchObject({ kind: "pass", rounds: 3 });
  });
  it("lọc từ khoá rác ở kế hoạch", () => {
    expect(junkKeyword("tóm tắt", "short")).toBe(true);
    expect(junkKeyword("meta blueprint", "short")).toBe(true);
    expect(junkKeyword("tải video tiktok không logo miễn phí", "long_tail")).toBe(true);
    expect(junkKeyword("xóa logo tiktok", "industry")).toBe(true);
    expect(junkKeyword("remin ai", "product", ["REMIN AI"])).toBe(false);
    expect(junkKeyword("máy ghi âm AI cho cuộc họp", "long_tail")).toBe(false);
  });
});
describe("trang để liên kết nội bộ từ sitemap", () => {
  it("giữ bài / sản phẩm / giải pháp, bỏ trang chủ, bản ngôn ngữ, chính sách", () => {
    const keep = ["https://remin.ai/blog/may-ghi-am-cuoc-hop", "https://remin.ai/solutions/founder", "https://remin.ai/product"];
    const drop = ["https://remin.ai/", "https://remin.ai/?hl=ja-JP", "https://remin.ai/policy/refund", "https://remin.ai/contact", "https://khac.com/blog/x"];
    expect(keep.every((u) => linkablePage(u, "remin.ai"))).toBe(true);
    expect(drop.some((u) => linkablePage(u, "remin.ai"))).toBe(false);
  });
});
