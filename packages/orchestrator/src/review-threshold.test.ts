import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { closeDb, insert, openDb } from "@dotaka/db";
import type { Dna } from "@dotaka/agents";

/** Kiểm duyệt MKT (model) chấm 75 → với rubric đạt ở 72 thì KHÔNG ép sửa nữa (trước đây cứng < 80 → vòng sửa thừa). */
const mkt = { score: 75, verdict: "dat", issues: [], dnaViolations: [] as string[], aiTraces: [], fix: "" };
const systems: string[] = [];
vi.mock("@dotaka/llm-gateway", async (orig) => {
  const real = await orig<typeof import("@dotaka/llm-gateway")>();
  return {
    ...real,
    effectiveProvider: () => ({ provider: "anthropic" }),
    generate: async (req: any) => {
      if (req.agentKey === "review") { systems.push(req.system); return { output: mkt, usage: { input: 0, output: 0, cached: 0, costMicros: 0 }, model: "fake" }; }
      return real.generate({ ...req, bizId: req.bizId });
    },
  };
});
vi.mock("@dotaka/skills", async (orig) => {
  const real = await orig<typeof import("@dotaka/skills")>();
  return { ...real, agentPlaybook: (biz: string, key: string) => (key === "review" ? { text: "skill kiểm duyệt", parts: [] } : real.agentPlaybook(biz, key)) };
});

const dna = {
  company: { name: "Shop", brand: "Shop", website: "shop.vn", industry: "x", ceo: "A", scale: "nhỏ" },
  positioning: "p", mission: "m", audience: [{ name: "Mẹ", pains: ["mệt"], goals: ["khỏe"] }],
  products: [{ key: "sua-x", name: "Sữa X", summary: "s", format: "Affiliate", price: 250_000 }],
  offers: [], voice: { style: ["gần gũi"], do: [], dont: [], sample: "" }, differentiators: [], forbiddenClaims: [], channels: [],
  goals: { yearTarget: 0, currentRunRate: 0, painPoint: "", competitors: [] },
} as unknown as Dna;

describe("ngưỡng Kiểm duyệt MKT = ngưỡng đạt của rubric", () => {
  beforeAll(() => { process.env.DB_PATH = ":memory:"; openDb(":memory:"); });
  afterAll(() => closeDb());

  it("điểm MKT 75 ≥ ngưỡng 72 → không bị ép 'revise' vì MKT; prompt báo đúng ngưỡng", async () => {
    const { reviewOutput } = await import("./review.ts");
    const biz = insert("biz", { name: "R", settings: { llm: { provider: "sandbox" } } }).id;
    const body = "Mẹ nào cũng mệt khi con biếng ăn. Sữa X ít đường, vị dịu, bé dễ uống hơn. Pha 1 cốc mỗi sáng, mẹ nhẹ người hẳn. ".repeat(3);
    const output = { channel: "facebook", format: "text", title: "Sữa X", variants: [{ key: "A", hook: "Bé biếng ăn?", body, cta: "Xem link dưới bình luận", hashtags: ["#suax"] }, { key: "B", hook: "Mẹ mệt?", body, cta: "Inbox", hashtags: [] }], facts: [], productRefs: ["sua-x"], openQuestions: [] };
    const r = await reviewOutput({ bizId: biz, subjectType: "task", subjectId: "t", rubricKey: "content_social", output, dna, contentView: { title: "Sữa X", hook: "Bé biếng ăn?", body, cta: "Xem link", channel: "facebook" } });
    expect(systems.at(-1)).toContain(">=72");
    expect(r.criteria.some((c) => c.key === "mkt_qa")).toBe(true);
  });

  it("luật MKT: 75 với ngưỡng 72 vẫn 'pass'; dưới ngưỡng hoặc vi phạm DNA → 'revise'; không nâng bậc bản chưa đạt", async () => {
    const { applyMktRule } = await import("./review.ts");
    expect(applyMktRule("pass", { score: 75, dnaViolations: [] }, 72)).toBe("pass"); // trước đây: revise (cứng < 80)
    expect(applyMktRule("pass", { score: 71, dnaViolations: [] }, 72)).toBe("revise");
    expect(applyMktRule("pass", { score: 95, dnaViolations: ["giá lạ"] }, 72)).toBe("revise");
    expect(applyMktRule("revise", { score: 95, dnaViolations: [] }, 72)).toBe("revise");
    expect(applyMktRule("pass", null, 72)).toBe("pass");
  });
});

describe("isRealDnaViolation: mục ĐẠT / lưu ý nhẹ model chép vào dnaViolations không tính là vi phạm", () => {
  it("bỏ câu báo đạt, giữ lỗi thật", async () => {
    const { isRealDnaViolation } = await import("./review.ts");
    for (const ok of [
      "Không có em-dash, không hứa làm giàu nhanh, không cam kết kết quả",
      "Không thấy em-dash \"—\" trong nội dung. Đạt.",
      "Chưa thấy em-dash, không hứa làm giàu nhanh, không cam kết thu nhập. Đạt.",
      "Rủi ro Meta thấp: không nhắm thuộc tính cá nhân, không hứa kết quả.",
      "Rủi ro Meta: gần như không có.",
      "Lưu ý nhẹ: giá trong DNA còn ⚠️, video không nêu giá nên an toàn.",
      "Không có số liệu bịa về TAKI. Các số đều gắn rõ là ví dụ giả định, nên không vi phạm.",
    ]) expect(isRealDnaViolation(ok), ok).toBe(false);
    for (const bad of [
      "Số liệu không có trong DNA: \"13%\" là số tự đặt.",
      "Phân khúc khách lệch: không nằm trong 4 phân khúc ưu tiên.",
      "Giá 5.000.000đ khớp san-pham.md nhưng cần Steve chốt lại.",
      "Chưa xác định lớp brand và người đứng tên.",
      "Dùng em-dash trong hook.",
    ]) expect(isRealDnaViolation(bad), bad).toBe(true);
  });
});
