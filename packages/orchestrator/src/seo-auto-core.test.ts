import { describe, expect, it } from "vitest";
import { goodArticle, KW } from "./seo-test-helpers.ts";
import {
  buildDailyReport, buildPlanNote, DEFAULT_CRITERIA, defaultRubric, lessonsFromOutcomes, lessonsFromWeakCriteria, normalizeCriteria, parseSeoCommand, seoChecks, weightedTotal,
  type DayReport, type Outcome,
} from "./seo-auto-core.ts";

describe("seo auto core: bộ tiêu chí tự đặt", () => {
  it("chuẩn hoá về tổng 100, bỏ trùng khoá/trọng số hỏng, tự thêm lại tiêu chí ý định", () => {
    const c = normalizeCriteria([
      { key: "depth", label: "Chiều sâu", weight: 30, description: "d" }, { key: "depth", label: "Trùng", weight: 5 }, { label: "Uy tín", weight: 30 },
      { label: "Hỏng", weight: -3 }, { label: "Cấu trúc", weight: 40 },
    ])!;
    expect(c.reduce((a, x) => a + x.weight, 0)).toBe(100);
    expect(c.some((x) => x.key === "intent")).toBe(true);           // AI quên → thêm lại
    expect(new Set(c.map((x) => x.key)).size).toBe(c.length);
    expect(c.every((x) => x.weight >= 2)).toBe(true);
    expect(normalizeCriteria([{ label: "Một", weight: 50 }, { label: "Hai", weight: 50 }])).toBeNull(); // < 3 tiêu chí → bỏ
    expect(DEFAULT_CRITERIA.reduce((a, x) => a + x.weight, 0)).toBe(100);
  });
  it("điểm tổng theo trọng số; tiêu chí bị bỏ sót tính 0", () => {
    const r = defaultRubric();
    expect(weightedTotal(r.criteria, r.criteria.map((c) => ({ key: c.key, score: 100 })))).toBe(100);
    expect(weightedTotal(r.criteria, r.criteria.slice(1).map((c) => ({ key: c.key, score: 100 })))).toBe(80); // thiếu "intent" (20%)
    expect(weightedTotal(r.criteria, r.criteria.map((c) => ({ key: c.key, score: 140 })))).toBe(100);         // kẹp 0-100
  });
});

describe("seo auto core: luật cứng của cổng 95", () => {
  it("bài chuẩn: trần 100", () => {
    const r = seoChecks(goodArticle(), { bannedChars: ["—"], forbidden: ["cam kết doanh thu"] });
    expect(r.checks.filter((c) => !c.passed && c.severity !== "hint")).toEqual([]); // gợi ý GEO (hint) không chặn
    expect(r.cap).toBe(100);
  });
  it("lỗi nặng → trần 89; chí mạng (tuyên bố cấm) → 60; từ 2 lỗi nhẹ → 94; 1 lỗi nhẹ vẫn cho 100", () => {
    expect(seoChecks(goodArticle("v0", { bodyMarkdown: "ngắn quá" })).cap).toBe(89);
    expect(seoChecks(goodArticle("v0", { bodyMarkdown: goodArticle().bodyMarkdown + "\nChúng tôi cam kết doanh thu tăng gấp đôi.\n" }), { forbidden: ["cam kết doanh thu"] }).cap).toBe(60);
    expect(seoChecks(goodArticle("v0", { title: "x".repeat(70) + ` ${KW}`, internalLinks: [] })).cap).toBe(94);
    expect(seoChecks(goodArticle("v0", { internalLinks: ["/a"] })).cap).toBe(100);
    expect(seoChecks(goodArticle("v0", { bodyMarkdown: "# H1 không được có\n\n" + goodArticle().bodyMarkdown })).cap).toBe(89);
    expect(seoChecks(goodArticle("v0", { title: goodArticle().title + "—" }), { bannedChars: ["—"] }).cap).toBe(89);
  });
});

describe("seo auto core: tự học từ kết quả", () => {
  const o = (kind: string, pos: number | null, extra: Partial<Outcome> = {}): Outcome => ({ keyword: `k-${kind}-${Math.random()}`, kind, intent: "info", words: 1500, score: 96, rounds: 2, daysLive: 14, position: pos, ...extra });
  it("chỉ rút bài học khi đủ mẫu và chênh rõ rệt", () => {
    expect(lessonsFromOutcomes([o("long_tail", 3), o("geo", null)])).toEqual([]);                    // < 6 bài
    const items = [o("long_tail", 4), o("long_tail", 7), o("long_tail", 9), o("super_broad", null), o("super_broad", 40), o("super_broad", null), o("product", 8), o("product", null)];
    const ls = lessonsFromOutcomes(items);
    const win = ls.find((l) => l.key === "outcome:kind:long_tail:up")!;
    expect(win.statement).toMatch(/từ khoá dài đang thắng: 3\/3/);
    expect(ls.find((l) => l.key === "outcome:kind:super_broad:down")!.statement).toMatch(/kém hiệu quả: chỉ 0\/3/);
    expect(ls.some((l) => l.key.includes("product"))).toBe(false);                                     // chỉ 2 bài
    expect(lessonsFromOutcomes(items.map((i) => ({ ...i, daysLive: 3 })))).toEqual([]);                // chưa đủ 7 ngày
  });
  it("tiêu chí hay mất điểm → quy tắc kèm cách sửa", () => {
    const ls = lessonsFromWeakCriteria([
      { key: "depth", label: "Chiều sâu", avg: 84, n: 6, fixes: ["thêm số liệu thật", "thêm ví dụ"] }, { key: "intent", label: "Đúng ý định", avg: 96, n: 6, fixes: [] }, { key: "x", label: "Ít mẫu", avg: 70, n: 2, fixes: [] },
    ]);
    expect(ls).toHaveLength(1);
    expect(ls[0].statement).toContain("thêm số liệu thật");
  });
});

describe("seo auto core: báo cáo + lệnh Telegram", () => {
  const rep: DayReport = {
    date: "2026-11-14", target: 5, passScore: 95, published: [{ title: "Bài A", keyword: "a", score: 96.5, rounds: 2 }, { title: "Bài B", keyword: "b", score: 97, rounds: 1 }], held: [{ title: "Bài C", keyword: "c", score: 88, why: "Thiếu ví dụ" }],
    inProgress: 1, refreshed: [{ title: "Bài cũ", score: 95.5 }], avgScore: 96.8,
    rank: { tracked: 10, measured: 8, top3: 1, top10: 3, up: [{ keyword: "k1", from: 12, to: 8 }], down: [{ keyword: "k2", from: 5, to: null }] },
    competitor: [{ name: "FUNIX", title: "Bài mới của FUNIX" }], tomorrow: ["kw1"], lessons: ["Bài dài thắng"], warnings: ["Trần đăng 3/ngày"], paused: false, directives: ["giọng gần gũi"],
  };
  it("báo cáo đủ các phần quan trọng, nói rõ ngưỡng và cách dừng", () => {
    const t = buildDailyReport(rep);
    expect(t).toContain("Đã đăng 2/5 bài (chỉ đăng bài ≥ 95 điểm)");
    expect(t).toContain("14/11");
    expect(t).toContain("⛔ Giữ lại 1 bài");
    expect(t).toContain("↑ k1: 12 → 8");
    expect(t).toContain("↓ k2: 5 → >30");
    expect(t).toContain("FUNIX");
    expect(t).toContain("⚠️ Trần đăng 3/ngày");
    expect(t).toContain("/seo dung");
    expect(buildDailyReport({ ...rep, paused: true })).toContain("ĐANG DỪNG");
    expect(buildDailyReport({ ...rep, ga4: { sessions: 3800, users: 3100, organicSessions: 1700, keyEvents: 12 } })).toContain("📈 Google Analytics 28 ngày: 3.800 phiên · 3.100 người dùng · 1.700 phiên từ Google tìm kiếm · 12 sự kiện chính");
    expect(buildDailyReport({ ...rep, ga4: null })).not.toContain("Google Analytics");
    const multi = buildDailyReport({ ...rep, sites: [
      { host: "taki.vn", primary: true, clicks: 290, impressions: 16016, avgPosition: 10.7, sessions: 57, organicSessions: 3, error: null },
      { host: "nguyentatkiem.com", primary: false, clicks: 927, impressions: 18904, avgPosition: 6.6, sessions: 1512, organicSessions: 846, error: null },
    ] });
    expect(multi).toContain("🌐 Từng website (28 ngày):");
    expect(multi).toContain("• taki.vn (chính): 290 bấm · 16.016 hiển thị · hạng TB 10.7 · 57 phiên (3 từ Google)");
    expect(multi).toContain("• nguyentatkiem.com: 927 bấm · 18.904 hiển thị · hạng TB 6.6 · 1.512 phiên (846 từ Google)");
    expect(buildDailyReport({ ...rep, sites: [{ host: "taki.vn", primary: true, clicks: 1, impressions: 2, avgPosition: null, sessions: null, organicSessions: null, error: null }] })).not.toContain("Từng website");
    expect(buildDailyReport({ ...rep, published: [], held: [], rank: { ...rep.rank, measured: 0, note: "chưa đo được" } })).toContain("Thứ hạng: chưa đo được");
    expect(buildPlanNote({ date: "2026-11-14", passScore: 95, items: [{ title: "x", kind: "Viết mới" }] })).toContain("sẽ làm 1 bài");
  });
  it("đọc lệnh /seo bằng tiếng Việt có/không dấu", () => {
    expect(parseSeoCommand("/seo")).toEqual({ cmd: "status" });
    expect(parseSeoCommand("/seo dừng")).toEqual({ cmd: "pause" });
    expect(parseSeoCommand("/SEO dung")).toEqual({ cmd: "pause" });
    expect(parseSeoCommand("/seo chạy")).toEqual({ cmd: "resume" });
    expect(parseSeoCommand("/seo ngay")).toEqual({ cmd: "run" });
    expect(parseSeoCommand("/seo báo cáo")).toEqual({ cmd: "report" });
    expect(parseSeoCommand("/seo baocao")).toEqual({ cmd: "report" });
    expect(parseSeoCommand("/seo sửa giọng văn gần gũi hơn")).toEqual({ cmd: "edit", arg: "giọng văn gần gũi hơn" });
    expect(parseSeoCommand("/seo sua ab")).toEqual({ cmd: "help" });
    expect(parseSeoCommand("/seo bỏ 2")).toEqual({ cmd: "remove", arg: "2" });
    expect(parseSeoCommand("/seo linh tinh")).toEqual({ cmd: "help" });
    expect(parseSeoCommand("seo dừng")).toBeNull();
    expect(parseSeoCommand("/seoabc")).toBeNull();
  });
});
