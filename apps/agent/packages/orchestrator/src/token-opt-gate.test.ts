import { beforeAll, beforeEach, describe, expect, it } from "vitest";
import { Brief } from "@dotaka/contracts";
import { DEFAULT_SETTINGS, insert, openDb, q } from "@dotaka/db";
import { optMode, setOptMode } from "@dotaka/llm-gateway";
import { qualityDrop, tokenOptGate, tokenOptReport } from "./token-opt-gate.ts";
import { autopilotBrief, compareBriefs } from "./autopilot-brief.ts";
import { followUpHardSkip } from "./zalo-followup.ts";

/** Cổng chất lượng: bật tối ưu mà chất lượng tụt → tự lùi về shadow; brief bằng code cho goal tự động; lọc follow-up. */
let B = "";
beforeAll(() => { openDb(":memory:"); });
beforeEach(() => {
  for (const t of ["biz", "review_score", "approval", "audit_log", "token_opt_log", "orders"]) q.run(`DELETE FROM ${t}`);
  B = insert("biz", { name: "Shop", settings: { ...DEFAULT_SETTINGS } }).id;
});
const W = (reviews: number, avgScore: number, passPct: number, decided = 0, rejectPct = 0) => ({ reviews, avgScore, passPct, decided, rejectPct });
/** Lùi ngày bật cờ về `at` (setOptMode ghi ngày hiện tại). */
const enabledAt = (key: string, at: Date) => q.run("UPDATE biz SET settings = json_set(settings, ?, ?) WHERE id = ?", `$.tokenOpt.since.${key}`, at.toISOString(), B);
const score = (at: Date, total: number, verdict: string) =>
  insert("review_score", { biz_id: B, subject_type: "content_item", subject_id: `s${Math.random()}`, rubric_key: "video_script", rubric_version: 1, total, verdict, result: {}, created_at: at.toISOString() });

describe("cổng chất lượng", () => {
  it("chỉ kết luận khi đủ số liệu, theo đúng ngưỡng", () => {
    expect(qualityDrop(W(10, 80, 60), W(10, 60, 20))).toBeNull(); // chưa đủ 15 lượt
    expect(qualityDrop(W(30, 80, 60), W(30, 78, 58))).toBeNull();
    expect(qualityDrop(W(30, 80, 60), W(30, 76, 60))).toMatch(/điểm review/);
    expect(qualityDrop(W(30, 80, 60), W(30, 80, 50))).toMatch(/tỷ lệ đạt/);
    expect(qualityDrop(W(30, 80, 60, 10, 10), W(30, 80, 60, 10, 30))).toMatch(/từ chối/);
  });
  it("chất lượng tụt sau khi bật → tự lùi về shadow + báo; chính sách model chỉ báo", () => {
    setOptMode(B, "autoFix", "on");
    setOptMode(B, "modelPolicy", "on");
    const since = new Date(Date.now() - 3 * 86400_000);
    enabledAt("autoFix", since); enabledAt("modelPolicy", since);
    for (let i = 0; i < 20; i++) score(new Date(since.getTime() - (i + 1) * 3600_000), 85, "pass");
    for (let i = 0; i < 20; i++) score(new Date(since.getTime() + (i + 1) * 3600_000), 70, "revise");
    const r = tokenOptGate(B);
    expect(r.map((x) => [x.key, x.reverted])).toEqual(expect.arrayContaining([["autoFix", true], ["modelPolicy", false]]));
    expect(optMode(B, "autoFix")).toBe("shadow");
    expect(optMode(B, "modelPolicy")).toBe("on");
    expect(tokenOptReport(B).flags.autoFix).toBe("shadow");
  });
  it("chất lượng giữ nguyên → không đổi gì", () => {
    setOptMode(B, "autoFix", "on");
    const since = new Date(Date.now() - 3 * 86400_000);
    enabledAt("autoFix", since);
    for (let i = 0; i < 20; i++) score(new Date(since.getTime() - (i + 1) * 3600_000), 82, "pass");
    for (let i = 0; i < 20; i++) score(new Date(since.getTime() + (i + 1) * 3600_000), 83, "pass");
    expect(tokenOptGate(B)).toEqual([]);
    expect(optMode(B, "autoFix")).toBe("on");
  });
});

describe("brief bằng code cho goal tự động", () => {
  const dna: any = { company: { name: "TAKI", brand: "TAKI Academy" }, products: [{ key: "ai-solo-business", name: "AI Solo Business", price: 290000 }], forbiddenClaims: ["cam kết thu nhập"] };
  const goal = { title: "Tự động · AI Solo Business · Facebook · tuần 45", description: "...", params: { autopilot: { key: "fb-main", platform: "facebook", product: "ai-solo-business", week: 45, contentCount: 2, contentFormat: "video" } } };
  it("đúng schema Brief, đúng kênh / sản phẩm / số bài, ngân sách 0", () => {
    const b = autopilotBrief(goal, dna)!;
    expect(Brief.safeParse(b).success).toBe(true);
    expect(b.channels).toEqual(["facebook"]);
    expect(b.products).toEqual(["AI Solo Business"]);
    expect(b.kpis[0].target).toBe(2);
    expect(b.budget.ads.amount).toBe(0);
    expect(b.constraints).toContain("cam kết thu nhập");
    expect(autopilotBrief({ title: "Sếp giao", params: {} }, dna)).toBeNull(); // goal Sếp tự giao vẫn dùng AI
  });
  it("so với brief AI: khớp / lệch từng trường", () => {
    const b = autopilotBrief(goal, dna)!;
    expect(compareBriefs(b, { ...b, products: ["Khoá AI Solo Business"] }).agree).toBe(true);
    const c = compareBriefs(b, { ...b, channels: ["facebook", "tiktok"], openQuestions: ["?"] });
    expect(c.agree).toBe(false);
    expect(c.diffs.length).toBe(2);
  });
});

describe("follow-up Zalo: tín hiệu chắc chắn", () => {
  it("bỏ qua khi hội thoại đã xong / khách từ chối nhận tin / đã có đơn", () => {
    expect(followUpHardSkip({ id: "c1", state: "resolved" })).toMatch(/xong/);
    expect(followUpHardSkip({ id: "c1", state: "opted_out" })).toMatch(/từ chối/);
    expect(followUpHardSkip({ id: "c2", state: "awaiting_customer" })).toBeNull();
    insert("orders", { biz_id: B, conversation_id: "c2", customer_name: "A", product: "X", total: 1, status: "pending" });
    expect(followUpHardSkip({ id: "c2", state: "awaiting_customer" })).toMatch(/đơn/);
    insert("orders", { biz_id: B, conversation_id: "c3", customer_name: "A", product: "X", total: 1, status: "cancelled" });
    expect(followUpHardSkip({ id: "c3", state: "awaiting_customer" })).toBeNull();
  });
});
