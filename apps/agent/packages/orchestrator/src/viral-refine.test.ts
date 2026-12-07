import { beforeEach, describe, expect, it, vi } from "vitest";
import { DEFAULT_SETTINGS, insert, openDb } from "@dotaka/db";

const fake = vi.hoisted(() => ({ generate: vi.fn() }));
vi.mock("@dotaka/llm-gateway", async (original) => ({ ...(await original<Record<string, unknown>>()), generate: fake.generate }));
const { ladderFor, mergeRefined, passBar, refineRounds, refineViralPlan } = await import("./viral-refine.ts");

const plan = () => ({
  concept: { name: "Thư phòng", why: "hợp", setting: "L1 study", style: "cinematic", wardrobe: "W1 white shirt", lighting: "soft", voice: "warm female" },
  character: "Woman around 35, glasses.",
  cast: [{ id: "PRODUCT_REMIN", name: "Remin", kind: "product" as const, lock: "black puck, REMIN engraved" }],
  scenes: [
    { n: 1, shot: "selfie close-up", image: "She looks at camera.", motion: "Slow push-in.", cast: ["LEAD", "PRODUCT_REMIN"] },
    { n: 2, shot: "selfie close-up", image: "She nods slowly.", motion: "Static camera." },
  ],
  caption: "Cũ #a #b #c",
});
const reply = (k: number, extra: Record<string, unknown> = {}) => ({
  critique: { hook: k, emotion: k, comment: k, like: k, share: k, goal: k, weaknesses: [`yếu ${k}`] },
  plan: {
    concept: { name: `V${k}`, why: "w", style: "s", lighting: "l", wardrobe: "RED HOODIE", setting: "beach" },
    scenes: [{ n: 1, shot: "wide drone", image: `Hook frame round ${k}.`, motion: `Whip push round ${k}.` }, { n: 9, shot: "x", image: "ghost scene xx", motion: "ghost scene xx" }],
    caption: `Bạn đứng về phía ai? v${k} #a #b #c`,
    ...extra,
  },
  changes: [`sửa ${k}`],
});

let bizId = "";
beforeEach(() => {
  vi.clearAllMocks();
  delete process.env.TAKI_VIRAL_REFINE_ROUNDS;
  openDb(":memory:");
  bizId = insert("biz", { name: "Refine shop", settings: { ...DEFAULT_SETTINGS } }).id;
});

describe("vòng sửa prompt viral", () => {
  it("mặc định 10 vòng; cài đặt flow.refineRounds / env đè được; 0 = tắt; chặn trên 20", () => {
    expect(refineRounds(bizId)).toBe(10);
    process.env.TAKI_VIRAL_REFINE_ROUNDS = "3";
    expect(refineRounds(bizId)).toBe(3);
    const b2 = insert("biz", { name: "x", settings: { ...DEFAULT_SETTINGS, flow: { refineRounds: 0 } } }).id;
    expect(refineRounds(b2)).toBe(0);
    const b3 = insert("biz", { name: "y", settings: { ...DEFAULT_SETTINGS, flow: { refineRounds: 99 } } }).id;
    expect(refineRounds(b3)).toBe(20);
  });

  it("vòng sau khắt khe hơn vòng trước: ngưỡng tăng dần 6 → 9,5, yêu cầu tích luỹ không giảm", () => {
    const bars = Array.from({ length: 10 }, (_, i) => passBar(i + 1, 10));
    expect(bars[0]).toBe(6);
    expect(bars[9]).toBe(9.5);
    for (let i = 1; i < 10; i++) {
      expect(bars[i]).toBeGreaterThan(bars[i - 1]);
      expect(ladderFor(i + 1, 10).length).toBeGreaterThanOrEqual(ladderFor(i, 10).length);
    }
    expect(ladderFor(10, 10)).toHaveLength(10);
  });

  it("giữ khoá: trang phục, bối cảnh, giọng, nhân vật, số cảnh; cảnh lạ bị bỏ; shot khoá theo chuẩn kênh", () => {
    const out = mergeRefined(plan(), reply(5).plan, { lockShot: true });
    expect(out.concept).toMatchObject({ name: "V5", wardrobe: "W1 white shirt", setting: "L1 study", voice: "warm female" });
    expect(out.character).toBe("Woman around 35, glasses.");
    expect(out.cast).toEqual(plan().cast);
    expect(out.scenes).toHaveLength(2);
    expect(out.scenes[0]).toMatchObject({ n: 1, shot: "selfie close-up", image: "Hook frame round 5.", cast: ["LEAD", "PRODUCT_REMIN"] });
    expect(out.scenes[1]).toEqual(plan().scenes[1]); // AI không trả cảnh 2 → giữ bản cũ
    expect(mergeRefined(plan(), reply(5).plan).scenes[0].shot).toBe("wide drone");
  });

  it("chạy đủ 10 vòng, mỗi vòng gửi ngưỡng mới + mọi điểm yếu vòng trước; vòng lỗi không làm hỏng bản tốt", async () => {
    let k = 0;
    fake.generate.mockImplementation(async () => {
      k++;
      if (k === 4) throw new Error("hết hạn mức");
      return { output: reply(k) };
    });
    const seen: number[] = [];
    const r = await refineViralPlan({ bizId, title: "T", plan: plan(), scenes: [{ n: 1, seconds: 8, voice: "Câu một" }, { n: 2, seconds: 8, voice: "Câu hai" }], rules: "luật", onRound: (x) => seen.push(x.round) });
    expect(fake.generate).toHaveBeenCalledTimes(10);
    expect(seen).toEqual([1, 2, 3, 4, 5, 6, 7, 8, 9, 10]);
    expect(r.rounds[3].skipped).toContain("hết hạn mức");
    expect(r.plan.scenes[0].image).toBe("Hook frame round 10.");
    expect(r.plan.caption).toContain("v10");
    const calls = fake.generate.mock.calls.map((c) => c[0] as { system: string; user: string; purpose: string });
    expect(calls[0].system).toContain("VÒNG 1/10");
    expect(calls[0].system).toContain("6/10");
    expect(calls[9].system).toContain("VÒNG 10/10");
    expect(calls[9].system).toContain("9.5/10");
    expect(calls[9].user).toContain("(vòng 1) yếu 1");
    expect(calls[9].user).toContain("(vòng 9) yếu 9");
    expect(calls[9].user).toContain("Câu hai");
    expect(calls.every((c) => c.purpose === "flow.plan.refine")).toBe(true);
  });

  it("rounds = 0 → không gọi AI, giữ nguyên bản gốc", async () => {
    const r = await refineViralPlan({ bizId, title: "T", plan: plan(), scenes: [], rules: "", rounds: 0 });
    expect(fake.generate).not.toHaveBeenCalled();
    expect(r.plan).toEqual(plan());
  });
});
