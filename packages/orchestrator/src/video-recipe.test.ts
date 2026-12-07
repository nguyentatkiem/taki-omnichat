import { describe, expect, it } from "vitest";
import { buildRecipe, localHourWeekday, parseVideoBody, recipeLine } from "./video-recipe.ts";

const script = [
  { canh: 1, loi_thoai: "Ba điều khiến quán của bạn mất khách" },
  { canh: 2, loi_thoai: "Thứ nhất là menu quá dài" },
  { canh: 3, loi_thoai: "Thứ hai là nhân viên không chào" },
];

describe("Công thức video: dựng từ video đã đăng", () => {
  const base = { tool: "review-nha-hang", script, caption: "Quán bạn có mắc lỗi này không? #quanan #kinhdoanh", durationSec: 24.04, publishedAt: new Date("2026-10-31T13:30:00Z"), timeZone: "Asia/Ho_Chi_Minh" };

  it("hook là câu đầu kịch bản — thứ quyết định 2 giây đầu", () => {
    const r = buildRecipe(base);
    expect(r.hook).toBe("Ba điều khiến quán của bạn mất khách");
    expect(r.hookWords).toBe(8); // Ba điều khiến quán của bạn mất khách
  });

  it("đếm đúng số cảnh, số từ lời thoại và độ dài caption", () => {
    const r = buildRecipe(base);
    expect(r.scenes).toBe(3);
    expect(r.scriptWords).toBe(8 + 6 + 7);
    expect(r.captionChars).toBe(base.caption.length);
  });

  it("đếm hashtag kể cả tiếng Việt có dấu", () => {
    expect(buildRecipe({ ...base, caption: "abc #quánăn #món_ngon #food" }).hashtags).toBe(3);
    expect(buildRecipe({ ...base, caption: "không có gì" }).hashtags).toBe(0);
  });

  it("nhận ra CTA từ ô cta hoặc từ chính caption", () => {
    expect(buildRecipe({ ...base, caption: "abc" }).hasCta).toBe(false);
    expect(buildRecipe({ ...base, caption: "abc", cta: "Inbox ngay" }).hasCta).toBe(true);
    expect(buildRecipe({ ...base, caption: "Để lại bình luận nhé" }).hasCta).toBe(true);
  });

  it("làm tròn thời lượng tới 0,1 giây", () => {
    expect(buildRecipe(base).durationSec).toBe(24);
    expect(buildRecipe({ ...base, durationSec: 24.06 }).durationSec).toBe(24.1);
  });

  it("ghi giờ đăng theo múi giờ doanh nghiệp, không theo giờ máy chủ", () => {
    const r = buildRecipe(base); // 13:30 UTC = 20:30 giờ VN
    expect(r.postHour).toBe(20);
    expect(r.postWeekday).toBe(6); // thứ 7
  });

  it("kịch bản rỗng vẫn dựng được công thức, không ném lỗi", () => {
    const r = buildRecipe({ ...base, script: [], caption: "" });
    expect(r.hook).toBe("");
    expect(r.scriptWords).toBe(0);
    expect(r.scenes).toBe(0);
  });

  it("điểm soát hình không có thì để null, không bịa 0", () => {
    expect(buildRecipe(base).frameQaScore).toBeNull();
    expect(buildRecipe({ ...base, frameQaScore: 0 }).frameQaScore).toBe(0);
    expect(buildRecipe({ ...base, frameQaScore: 82 }).frameQaScore).toBe(82);
  });
});

describe("Công thức video: giờ địa phương", () => {
  it("đổi đúng sang giờ Việt Nam", () => {
    expect(localHourWeekday(new Date("2026-10-31T13:30:00Z"), "Asia/Ho_Chi_Minh")).toEqual({ hour: 20, weekday: 6 });
    expect(localHourWeekday(new Date("2026-10-31T17:30:00Z"), "Asia/Ho_Chi_Minh")).toEqual({ hour: 0, weekday: 0 }); // sang Chủ nhật
  });

  it("múi giờ sai thì rơi về giờ máy chủ chứ không ném lỗi", () => {
    const r = localHourWeekday(new Date("2026-10-31T13:30:00Z"), "Khong/CoThat");
    expect(r.hour).toBeGreaterThanOrEqual(0);
    expect(r.hour).toBeLessThan(24);
    expect(r.weekday).toBeGreaterThanOrEqual(0);
  });
});

describe("Công thức video: dòng tóm tắt", () => {
  it("gộp các yếu tố chính thành một dòng đọc được", () => {
    const line = recipeLine(buildRecipe({ tool: "t", script, caption: "abc #a", durationSec: 24, voice: "@me", cta: "Inbox", frameQaScore: 82, publishedAt: new Date("2026-10-31T13:30:00Z"), timeZone: "Asia/Ho_Chi_Minh" }));
    expect(line).toContain("3 cảnh");
    expect(line).toContain("24s");
    expect(line).toContain("giọng @me");
    expect(line).toContain("có CTA");
    expect(line).toContain("Thứ 7 20h");
    expect(line).toContain("soát hình 82/100");
  });
});

describe("Công thức video: bóc caption + lời thoại từ thân bài", () => {
  const body = "Quán bạn có mắc lỗi này không? #quanan\n\n---\nLời thoại:\n[Cảnh 1] Ba điều khiến quán mất khách\n[Cảnh 2] Thứ nhất là menu quá dài";

  it("tách đúng caption và từng cảnh", () => {
    const r = parseVideoBody(body);
    expect(r.caption).toBe("Quán bạn có mắc lỗi này không? #quanan");
    expect(r.script).toEqual([
      { canh: 1, loi_thoai: "Ba điều khiến quán mất khách" },
      { canh: 2, loi_thoai: "Thứ nhất là menu quá dài" },
    ]);
  });

  it("thân bài không theo khuôn thì coi cả bài là caption, không ném lỗi", () => {
    expect(parseVideoBody("chỉ là caption thường")).toEqual({ caption: "chỉ là caption thường", script: [] });
    expect(parseVideoBody("")).toEqual({ caption: "", script: [] });
  });

  it("bỏ qua dòng rác, chỉ nhận dòng đúng dạng [Cảnh n]", () => {
    const r = parseVideoBody("cap\n\n---\nLời thoại:\n[Cảnh 1] có nội dung\nrác không theo khuôn\n[Cảnh 2] \n[Cảnh 3] ok");
    expect(r.script.map((s) => s.canh)).toEqual([1, 3]);
  });

  it("ghép được thẳng vào buildRecipe", () => {
    const { caption, script } = parseVideoBody(body);
    const r = buildRecipe({ tool: "t", script, caption, durationSec: 16 });
    expect(r.scenes).toBe(2);
    expect(r.hook).toBe("Ba điều khiến quán mất khách");
    expect(r.hashtags).toBe(1);
  });
});

describe("Công thức video: điểm soát hình null khác 0", () => {
  const base = { tool: "t", script: [{ canh: 1, loi_thoai: "a" }], caption: "c", durationSec: 10 };

  it("chưa chấm (null/undefined) thì để null — KHÔNG được thành 0 điểm", () => {
    expect(buildRecipe({ ...base, frameQaScore: null }).frameQaScore).toBeNull();
    expect(buildRecipe({ ...base, frameQaScore: undefined }).frameQaScore).toBeNull();
    expect(buildRecipe(base).frameQaScore).toBeNull();
  });

  it("chấm thật 0 điểm thì vẫn là 0, không bị nhầm thành chưa chấm", () => {
    expect(buildRecipe({ ...base, frameQaScore: 0 }).frameQaScore).toBe(0);
  });

  it("giá trị rác thì coi như chưa chấm", () => {
    expect(buildRecipe({ ...base, frameQaScore: Number.NaN }).frameQaScore).toBeNull();
  });
});
