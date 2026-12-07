import { describe, expect, it } from "vitest";
import { AdsetScaleConfig, planAdsetScale, verdict, type AdsetStat } from "./adset-scale.ts";

const C = AdsetScaleConfig.parse({ goodMinResults: 2 }); // 40k ngon (≥2 KQ trong test) · tệ: tiêu ≥150k mà 0 KQ hoặc CPA >75k · tối đa 8 nhóm, +2/ngày
const s = (id: string, spend: number, results: number, extra: Partial<AdsetStat> = {}): AdsetStat => ({ id, name: `nhóm ${id}`, active: true, spend, results, dailyBudget: 300_000, lastCopiedAt: null, ...extra });

describe("adset scale (nhân nhóm ngon / thay nhóm tệ)", () => {
  it("mặc định: nhóm ngon cần ≥ 5 kết quả", () => {
    const D = AdsetScaleConfig.parse({});
    expect(verdict(s("a", 160_000, 4), D)).toBe("wait"); // CPA 40k nhưng mới 4 KQ
    expect(verdict(s("a", 200_000, 5), D)).toBe("good"); // 5 KQ, CPA 40k
  });
  it("chấm nhóm theo ngưỡng Sếp chốt", () => {
    expect(verdict(s("a", 120_000, 3), C)).toBe("good"); // CPA 40k
    expect(verdict(s("a", 39_000, 1), C)).toBe("wait"); // 1 kết quả chưa đủ tin
    expect(verdict(s("a", 150_000, 0), C)).toBe("bad"); // tiêu 150k chưa ra KQ
    expect(verdict(s("a", 160_000, 2), C)).toBe("bad"); // CPA 80k > 75k
    expect(verdict(s("a", 140_000, 1), C)).toBe("wait"); // chưa tiêu đủ 150k thì chưa xử
    expect(verdict(s("a", 150_000, 2), C)).toBe("wait"); // CPA 75k: không ngon, chưa tệ
  });
  it("tắt nhóm tệ và nhân nhóm ngon nhất bù vào, rồi nhân nhóm ngon — tối đa 2 nhóm mới/ngày", () => {
    const plan = planAdsetScale([s("bad", 200_000, 0), s("good", 90_000, 3), s("ok", 100_000, 2)], C, 0);
    expect(plan).toEqual([
      expect.objectContaining({ type: "pause_adset", adsetId: "bad" }),
      expect.objectContaining({ type: "copy_adset", sourceId: "good", kind: "replace", replaces: "bad" }),
    ]); // "good" vừa được nhân để bù → không nhân thêm lần nữa trong 24h
    const p2 = planAdsetScale([s("g1", 60_000, 2), s("g2", 70_000, 2), s("g3", 30_000, 1)], C, 1);
    expect(p2.filter((x) => x.type === "copy_adset")).toHaveLength(1); // đã nhân 1 hôm nay → còn 1 lượt
    expect(p2[0]).toMatchObject({ sourceId: "g1", kind: "scale" }); // CPA rẻ nhất trước
  });
  it("không có nhóm ngon để bù → nhân lại chính nhóm tệ; vẫn tắt dù hết lượt nhân", () => {
    expect(planAdsetScale([s("bad", 200_000, 0)], C, 0)).toEqual([
      expect.objectContaining({ type: "pause_adset", adsetId: "bad" }),
      expect.objectContaining({ type: "copy_adset", sourceId: "bad", kind: "replace" }),
    ]);
    expect(planAdsetScale([s("bad", 200_000, 0)], C, 2)).toEqual([expect.objectContaining({ type: "pause_adset" })]);
  });
  it("tôn trọng trần 8 nhóm đang chạy, bỏ nhóm đã tắt, không nhân lại nhóm vừa nhân trong 24h", () => {
    const eight = Array.from({ length: 8 }, (_, i) => s(`g${i}`, 60_000, 2));
    expect(planAdsetScale(eight, C, 0)).toEqual([]);
    expect(planAdsetScale([s("off", 60_000, 2, { active: false })], C, 0)).toEqual([]);
    expect(planAdsetScale([s("g", 60_000, 2, { lastCopiedAt: new Date(Date.now() - 3600_000).toISOString() })], C, 0)).toEqual([]);
    expect(planAdsetScale([s("g", 60_000, 2, { lastCopiedAt: new Date(Date.now() - 25 * 3600_000).toISOString() })], C, 0)).toHaveLength(1);
  });
  it("luật riêng camp AIScaleUp: mục tiêu 50k — 0 KQ khi tiêu ≥100k, CPA >75k khi tiêu ≥150k, nhóm <72h không tắt, không nhân", () => {
    const R = AdsetScaleConfig.parse({ goodCpa: 50_000, goodMinResults: 3, badSpend: 100_000, badCpa: 75_000, badCpaSpend: 150_000, minAgeHours: 72, scaleUp: false, replaceBad: false });
    const now = Date.parse("2026-11-16T08:00:00Z");
    const old = { createdAt: "2026-11-12T07:00:00Z" }, young = { createdAt: "2026-11-15T01:00:00Z" };
    expect(verdict(s("a", 100_000, 0, old), R, now)).toBe("bad"); // 2× mục tiêu, 0 KQ
    expect(verdict(s("a", 99_000, 0, old), R, now)).toBe("wait");
    expect(verdict(s("a", 154_000, 1, old), R, now)).toBe("bad"); // ≥3× mục tiêu, CPA 154k
    expect(verdict(s("a", 140_000, 1, old), R, now)).toBe("wait"); // CPA 140k nhưng chưa tiêu đủ 150k
    expect(verdict(s("a", 400_000, 0, young), R, now)).toBe("wait"); // chưa đủ 72h
    expect(verdict(s("a", 504_000, 18, young), R, now)).toBe("good"); // nhóm ngon luôn được giữ
    const plan = planAdsetScale([s("best", 504_000, 18, old), s("bad", 170_000, 0, old), s("new", 71_000, 0, young)], R, 0, now);
    expect(plan).toEqual([expect.objectContaining({ type: "pause_adset", adsetId: "bad" })]); // chỉ tắt, không nhân / nhân bù
  });
  it("chỉ nhân khi nhóm đạt ≥ 50 chuyển đổi, tối đa 6 nhóm / chiến dịch", () => {
    const R = AdsetScaleConfig.parse({ goodCpa: 50_000, goodMinResults: 3, scaleMinResults: 50, maxAdsets: 6, maxNewPerDay: 1, scaleUp: true, replaceBad: false });
    expect(planAdsetScale([s("a", 504_000, 18)], R, 0)).toEqual([]); // CPA 28k nhưng mới 18 chuyển đổi → giữ, không nhân
    expect(planAdsetScale([s("a", 2_000_000, 50)], R, 0)).toEqual([expect.objectContaining({ type: "copy_adset", sourceId: "a", kind: "scale" })]);
    expect(planAdsetScale([s("a", 2_000_000, 50), ...Array.from({ length: 5 }, (_, i) => s(`w${i}`, 10_000, 0))], R, 0)).toEqual([]); // đã đủ 6 nhóm
    expect(planAdsetScale([s("a", 3_000_000, 50)], R, 0)).toEqual([]); // 50 KQ nhưng CPA 60k > 50k
  });
});
