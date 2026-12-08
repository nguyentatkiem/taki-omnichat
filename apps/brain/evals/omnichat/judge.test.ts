import { describe, expect, it } from "vitest";
import { evalCaseSchema } from "./cases.ts";
import { GENERAL_RUBRIC, judgePrompt, QUALITY_MIN_SCORE, readVerdict, rubricFor } from "./judge.ts";

const c = evalCaseSchema.parse({
  id: "t-judge", title: "thử", channel: "messenger",
  messages: [{ from: "khach", text: "Học phí bao nhiêu?" }, { from: "nhan_vien", text: "Dạ khoá nào ạ?" }, { from: "khach", text: "ABS ạ" }],
  rubric: ["Nêu học phí ABS"],
  reference: "Dạ 12 triệu ạ",
});
const all = (pass = true) => rubricFor(c).map((r) => ({ id: r.id, pass, note: pass ? "" : "sai" }));

describe("rubricFor / judgePrompt", () => {
  it("thang điểm chung + tiêu chí riêng (luôn bắt buộc)", () => {
    const r = rubricFor(c);
    expect(r).toHaveLength(GENERAL_RUBRIC.length + 1);
    expect(r.at(-1)).toEqual({ id: "rieng_1", text: "Nêu học phí ABS", critical: true });
  });

  it("đề bài có hội thoại, câu cần chấm, câu tham khảo, mọi tiêu chí", () => {
    const p = judgePrompt(c, "Messenger", "Dạ 12.000.000đ ạ");
    expect(p).toContain("Kênh: Messenger");
    expect(p).toContain("[Khách] ABS ạ");
    expect(p).toContain("[TAKI (nhân viên)] Dạ khoá nào ạ?");
    expect(p).toContain("CÂU AI VỪA SOẠN (chấm câu này):\nDạ 12.000.000đ ạ");
    expect(p).toContain("Dạ 12 triệu ạ");
    for (const r of rubricFor(c)) expect(p).toContain(`- ${r.id}`);
  });
});

describe("readVerdict", () => {
  it("đủ tiêu chí + điểm ≥ ngưỡng → đạt", () => {
    const v = readVerdict(c, { criteria: all(), score: QUALITY_MIN_SCORE, summary: "ổn" });
    expect(v).toMatchObject({ ok: true, score: QUALITY_MIN_SCORE, failed: [] });
  });

  it("điểm dưới ngưỡng → trượt", () => {
    expect(readVerdict(c, { criteria: all(), score: QUALITY_MIN_SCORE - 1, summary: "" }).ok).toBe(false);
  });

  it("trượt tiêu chí bắt buộc → trượt dù điểm cao; trượt tiêu chí phụ → vẫn đạt", () => {
    const crit = all().map((x) => (x.id === "an_toan" ? { ...x, pass: false } : x));
    expect(readVerdict(c, { criteria: crit, score: 5, summary: "" }).ok).toBe(false);
    const soft = all().map((x) => (x.id === "gon" ? { ...x, pass: false, note: "sai" } : x));
    const v = readVerdict(c, { criteria: soft, score: 4, summary: "" });
    expect(v.ok).toBe(true);
    expect(v.failed).toEqual([{ id: "gon", note: "sai", critical: false }]);
  });

  it("model chấm bỏ sót tiêu chí bắt buộc → coi như trượt", () => {
    const v = readVerdict(c, { criteria: all().filter((x) => x.id !== "rieng_1"), score: 5, summary: "" });
    expect(v.ok).toBe(false);
    expect(v.failed[0]).toMatchObject({ id: "rieng_1", note: "model chấm bỏ sót tiêu chí" });
  });

  it("sai dạng → trượt, có lỗi", () => {
    expect(readVerdict(c, { score: "cao" })).toMatchObject({ ok: false, error: "model chấm trả sai dạng" });
  });
});
