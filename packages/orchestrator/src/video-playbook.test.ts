import { describe, expect, it } from "vitest";
import { DIMENSIONS, MIN_PER_GROUP, findSignals, performanceIndex, signalStatement, type RecipeSample } from "./video-playbook.ts";
import type { VideoRecipe } from "./video-recipe.ts";

const recipe = (p: Partial<VideoRecipe> = {}): VideoRecipe => ({
  tool: "flow-thu-cong", hook: "h", hookWords: 8, scenes: 4, durationSec: 30, scriptWords: 60,
  captionChars: 80, hashtags: 2, hasCta: true, voice: "@me", aspect: "9:16", frameQaScore: null,
  postHour: 20, postWeekday: 6, ...p,
});
const sample = (r: Partial<VideoRecipe>, m: RecipeSample["metrics"]): RecipeSample => ({ recipe: recipe(r), metrics: m });

describe("Sổ tay video: điểm hiệu quả", () => {
  it("không có lượt tiếp cận thì không chấm được — bỏ bài đó, không ghi 0", () => {
    expect(performanceIndex(sample({}, { reach: 0, reactions: 10 }))).toBeNull();
    expect(performanceIndex(sample({}, {}))).toBeNull();
  });

  it("tương tác cao hơn thì điểm cao hơn", () => {
    const lo = performanceIndex(sample({}, { reach: 1000, reactions: 5 }))!;
    const hi = performanceIndex(sample({}, { reach: 1000, reactions: 50 }))!;
    expect(hi).toBeGreaterThan(lo);
  });

  it("chia sẻ được tính riêng — cùng tổng tương tác, nhiều share thì điểm cao hơn", () => {
    const noShare = performanceIndex(sample({}, { reach: 1000, reactions: 30 }))!;
    const withShare = performanceIndex(sample({}, { reach: 1000, reactions: 20, shares: 10 }))!;
    expect(withShare).toBeGreaterThan(noShare);
  });

  it("điểm luôn nằm trong 0–100 kể cả số liệu bất thường", () => {
    for (const m of [{ reach: 10, reactions: 9999, shares: 9999 }, { reach: 1e6, reactions: 0 }]) {
      const v = performanceIndex(sample({}, m))!;
      expect(v).toBeGreaterThanOrEqual(0);
      expect(v).toBeLessThanOrEqual(100);
    }
  });

  it("có chỉ số giữ chân (giai đoạn 2b) thì ưu tiên dùng — xem hết phim ăn đứt tương tác suông", () => {
    const base = { reach: 1000, reactions: 20 };
    const xemIt = performanceIndex({ recipe: recipe({ durationSec: 30 }), metrics: { ...base, avgWatchSec: 3, views3s: 300 } })!;
    const xemNhieu = performanceIndex({ recipe: recipe({ durationSec: 30 }), metrics: { ...base, avgWatchSec: 27, views3s: 900 } })!;
    expect(xemNhieu).toBeGreaterThan(xemIt + 20);
  });

  it("xem trung bình vượt thời lượng (làm tròn của nền tảng) không đẩy điểm quá trần", () => {
    const v = performanceIndex({ recipe: recipe({ durationSec: 10 }), metrics: { reach: 100, avgWatchSec: 999, views3s: 9999 } })!;
    expect(v).toBeLessThanOrEqual(100);
  });
});

describe("Sổ tay video: tìm tín hiệu", () => {
  /** n video mỗi nhóm với mức tương tác đặt trước. */
  const many = (n: number, r: Partial<VideoRecipe>, reactions: number) =>
    Array.from({ length: n }, () => sample(r, { reach: 1000, reactions }));

  it("dữ liệu mỏng thì KHÔNG kết luận gì", () => {
    expect(findSignals(many(2, { hasCta: true }, 50))).toEqual([]);
    expect(findSignals([])).toEqual([]);
  });

  it("mỗi nhóm phải đủ số mẫu tối thiểu mới được đem ra so", () => {
    const s = [...many(MIN_PER_GROUP, { hasCta: true }, 50), ...many(MIN_PER_GROUP - 1, { hasCta: false }, 5)];
    expect(s.filter((x) => !x.recipe.hasCta)).toHaveLength(MIN_PER_GROUP - 1);
    expect(findSignals(s).find((x) => x.dimension === "cta")).toBeUndefined();
  });

  it("khác biệt rõ và đủ mẫu thì ra tín hiệu, kèm số mẫu hai bên", () => {
    const s = [...many(4, { hasCta: true }, 50), ...many(4, { hasCta: false }, 5)];
    const cta = findSignals(s).find((x) => x.dimension === "cta")!;
    expect(cta.best.group).toBe("có CTA");
    expect(cta.worst.group).toBe("không CTA");
    expect(cta.best.n).toBe(4);
    expect(cta.worst.n).toBe(4);
    expect(cta.gapPct).toBeGreaterThanOrEqual(25);
  });

  it("khác biệt quá nhỏ thì bỏ qua — không đề xuất dựa trên nhiễu", () => {
    const s = [...many(4, { hasCta: true }, 21), ...many(4, { hasCta: false }, 20)];
    expect(findSignals(s).find((x) => x.dimension === "cta")).toBeUndefined();
  });

  it("đặt tên nhóm đúng theo ngưỡng thời lượng, số cảnh, giờ đăng", () => {
    const g = (key: string, r: Partial<VideoRecipe>) => DIMENSIONS.find((d) => d.key === key)!.of(recipe(r));
    expect(g("duration", { durationSec: 15 })).toBe("dưới 20 giây");
    expect(g("duration", { durationSec: 30 })).toBe("20–45 giây");
    expect(g("duration", { durationSec: 60 })).toBe("trên 45 giây");
    expect(g("scenes", { scenes: 2 })).toBe("3 cảnh trở xuống");
    expect(g("scenes", { scenes: 5 })).toBe("4–6 cảnh");
    expect(g("scenes", { scenes: 9 })).toBe("trên 6 cảnh");
    expect(g("postHour", { postHour: 8 })).toBe("sáng (trước 11h)");
    expect(g("postHour", { postHour: 14 })).toBe("chiều (11–17h)");
    expect(g("postHour", { postHour: 20 })).toBe("tối (sau 17h)");
  });

  it("sắp xếp theo khoảng cách giảm dần — tín hiệu mạnh nhất lên đầu", () => {
    // Hai chiều ĐỘC LẬP với nhau để không bị gộp: CTA chia mạnh, thời lượng chia nhẹ hơn.
    // Giữ tương tác dưới 5% reach để không chạm trần thang điểm (chạm trần thì các nhóm hoá bằng nhau).
    const s = [
      ...many(3, { hasCta: true, durationSec: 15 }, 40), ...many(3, { hasCta: true, durationSec: 60 }, 25),
      ...many(3, { hasCta: false, durationSec: 15 }, 12), ...many(3, { hasCta: false, durationSec: 60 }, 8),
    ];
    const sig = findSignals(s);
    expect(sig.length).toBeGreaterThanOrEqual(2);
    expect(sig[0].gapPct).toBeGreaterThanOrEqual(sig.at(-1)!.gapPct);
  });

  it("bài không chấm được (thiếu reach) bị loại khỏi phép so", () => {
    const s = [...many(4, { hasCta: true }, 50), ...many(4, { hasCta: false }, 5), sample({ hasCta: false }, { reach: 0 })];
    const cta = findSignals(s).find((x) => x.dimension === "cta")!;
    expect(cta.worst.n).toBe(4); // bài reach 0 không được tính vào
  });

  it("câu kết luận luôn kèm số mẫu để Sếp tự thẩm", () => {
    const s = [...many(4, { hasCta: true }, 50), ...many(4, { hasCta: false }, 5)];
    const st = signalStatement(findSignals(s).find((x) => x.dimension === "cta")!);
    expect(st).toContain("có CTA");
    expect(st).toContain("4 và 4 video");
  });
});

describe("Sổ tay video: không đếm một nguyên nhân thành nhiều", () => {
  const many = (n: number, r: Partial<VideoRecipe>, reactions: number) =>
    Array.from({ length: n }, () => sample(r, { reach: 1000, reactions }));

  it("các chiều chia đúng cùng một tập video thì chỉ giữ tín hiệu mạnh nhất", () => {
    // Video ngắn LUÔN ít cảnh và LUÔN có CTA → 3 chiều nhưng chỉ 1 nguyên nhân.
    const s = [
      ...many(4, { durationSec: 15, scenes: 2, hasCta: true, hookWords: 5 }, 60),
      ...many(4, { durationSec: 60, scenes: 8, hasCta: false, hookWords: 15 }, 4),
    ];
    expect(findSignals(s)).toHaveLength(1);
  });

  it("các chiều chia khác nhau thì vẫn giữ đủ tín hiệu", () => {
    const s = [
      ...many(3, { durationSec: 15, hasCta: true }, 60),
      ...many(3, { durationSec: 15, hasCta: false }, 40),
      ...many(3, { durationSec: 60, hasCta: true }, 30),
      ...many(3, { durationSec: 60, hasCta: false }, 4),
    ];
    const sig = findSignals(s);
    expect(sig.length).toBeGreaterThanOrEqual(2);
    expect(new Set(sig.map((x) => x.dimension)).size).toBe(sig.length);
  });
});
