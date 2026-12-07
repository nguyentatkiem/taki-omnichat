import { describe, expect, it } from "vitest";
import { QA_ISSUE_LABEL, frameTimes, sceneAtSecond, scenesToRedo, type VideoQa } from "./video-qa.ts";

const qa = (score: number, issues: VideoQa["issues"]): VideoQa =>
  ({ score, hook: "", summary: "", issues, frames: 4, seconds: [] });
const issue = (at: number, kind: VideoQa["issues"][number]["kind"]) => ({ at, kind, detail: "d", fix: "f" });

describe("Soát hình video: chọn mốc giây để chụp khung", () => {
  it("video rỗng / hỏng (duration 0) thì không chụp gì", () => {
    expect(frameTimes(0)).toEqual([]);
    expect(frameTimes(-5)).toEqual([]);
    expect(frameTimes(Number.NaN)).toEqual([]);
  });

  it("luôn mở đầu bằng 0.5s để chấm hook, và mọi mốc đều nằm trong video", () => {
    for (const d of [3, 8, 24, 60, 90]) {
      const t = frameTimes(d);
      expect(t[0]).toBe(0.5);
      expect(Math.max(...t)).toBeLessThan(d);
      expect(t.every((x) => x >= 0)).toBe(true);
    }
  });

  it("mốc tăng dần, không trùng nhau", () => {
    const t = frameTimes(48);
    expect([...t].sort((a, b) => a - b)).toEqual(t);
    expect(new Set(t).size).toBe(t.length);
  });

  it("không bao giờ vượt trần khung hình (chi phí 1 lượt chấm có hạn)", () => {
    for (const d of [90, 300, 3600]) expect(frameTimes(d).length).toBeLessThanOrEqual(9);
    expect(frameTimes(60, 4).length).toBeLessThanOrEqual(4);
  });

  it("video rất ngắn vẫn lấy được ít nhất 2 mốc để so sánh được", () => {
    expect(frameTimes(3).length).toBeGreaterThanOrEqual(2);
    expect(frameTimes(8).length).toBeGreaterThanOrEqual(2);
  });

  it("mọi loại lỗi đều có nhãn tiếng Việt để hiện ở thẻ Duyệt", () => {
    for (const k of ["chu_la", "sai_trang_phuc", "meo_mat", "nguoi_thua", "khung_hinh", "khac"] as const) {
      expect(QA_ISSUE_LABEL[k]).toBeTruthy();
    }
  });
});

describe("Soát hình video: map giây → cảnh", () => {
  const d = [8, 8, 8, 8]; // 4 cảnh 8 giây

  it("mốc trong từng cảnh ra đúng cảnh đó", () => {
    expect(sceneAtSecond(d, 0)).toBe(1);
    expect(sceneAtSecond(d, 7.9)).toBe(1);
    expect(sceneAtSecond(d, 8)).toBe(2);
    expect(sceneAtSecond(d, 23.9)).toBe(3);
    expect(sceneAtSecond(d, 24)).toBe(4);
  });

  it("quá cuối video (làm tròn) vẫn trả cảnh cuối, không trả 0 hay vượt số cảnh", () => {
    expect(sceneAtSecond(d, 32)).toBe(4);
    expect(sceneAtSecond(d, 99)).toBe(4);
  });

  it("cảnh dài ngắn khác nhau vẫn map đúng", () => {
    expect(sceneAtSecond([5, 12, 3], 4)).toBe(1);
    expect(sceneAtSecond([5, 12, 3], 5)).toBe(2);
    expect(sceneAtSecond([5, 12, 3], 16.9)).toBe(2);
    expect(sceneAtSecond([5, 12, 3], 17)).toBe(3);
  });

  it("không có clip nào thì trả 0 (chỗ gọi bỏ qua)", () => {
    expect(sceneAtSecond([], 3)).toBe(0);
  });
});

describe("Soát hình video: chọn cảnh cần tạo lại", () => {
  const d = [8, 8, 8, 8, 8, 8]; // 6 cảnh

  it("video đạt ngưỡng thì không tạo lại gì — không đốt tín dụng Flow", () => {
    expect(scenesToRedo(qa(70, [issue(3, "chu_la")]), d, 70)).toEqual([]);
    expect(scenesToRedo(qa(95, []), d, 70)).toEqual([]);
  });

  it("gom nhiều lỗi cùng một cảnh thành một chỉ dẫn sửa", () => {
    const r = scenesToRedo(qa(50, [issue(2, "chu_la"), issue(5, "meo_mat")]), d, 70);
    expect(r).toHaveLength(1);
    expect(r[0].scene).toBe(1);
    expect(r[0].fix).toContain("Chữ lạ");
    expect(r[0].fix).toContain("Méo mặt");
  });

  it("bỏ qua lỗi 'khac' vì quá mơ hồ để tạo lại cảnh", () => {
    expect(scenesToRedo(qa(40, [issue(3, "khac"), issue(10, "khac")]), d, 70)).toEqual([]);
  });

  it("hỏng diện rộng (≥ 2/3 số cảnh) thì KHÔNG vá từng cảnh — đó là lỗi kịch bản", () => {
    const wide = [issue(1, "chu_la"), issue(9, "chu_la"), issue(17, "nguoi_thua"), issue(25, "chu_la")];
    expect(scenesToRedo(qa(30, wide), d, 70)).toEqual([]);
  });

  it("lệch áo giữa các cảnh: tạo lại cảnh lệch DÙ điểm tổng đạt (video thử 82/100 mà mỗi cảnh một áo)", () => {
    const r = scenesToRedo(qa(82, [issue(13.75, "sai_trang_phuc"), issue(20.6, "sai_trang_phuc")]), [8, 8, 8], 70);
    expect(r.map((x) => x.scene)).toEqual([2, 3]);
    expect(r.every((x) => x.look)).toBe(true); // làm lại cả ảnh storyboard, không chỉ video
    expect(r[0].fix).toContain("Sai trang phục");
  });

  it("sai cỡ cảnh / méo mặt cũng là lỗi đồng nhất; lỗi thường thì không bắt làm lại ảnh", () => {
    expect(scenesToRedo(qa(90, [issue(4, "khung_hinh")]), [8, 8, 8], 70)).toEqual([{ scene: 1, fix: "Lỗi khung hình: f", look: true }]);
    expect(scenesToRedo(qa(50, [issue(4, "chu_la")]), [8, 8, 8], 70)).toEqual([{ scene: 1, fix: "Chữ lạ trên màn hình: f", look: false }]);
    expect(scenesToRedo(qa(90, [issue(4, "chu_la")]), [8, 8, 8], 70)).toEqual([]); // đạt + không lệch đồng nhất → giữ nguyên
  });

  it("đổi bối cảnh giữa các cảnh (sảnh khách sạn → phòng tủ sách) là lỗi đồng nhất: làm lại cả ảnh + video dù điểm đạt", () => {
    const r = scenesToRedo(qa(85, [issue(17.25, "sai_boi_canh")]), [8, 8, 8], 70);
    expect(r).toEqual([{ scene: 3, fix: "Sai bối cảnh: f", look: true }]);
    expect(QA_ISSUE_LABEL.sai_boi_canh).toBe("Sai bối cảnh");
  });

  it("trả danh sách cảnh theo thứ tự tăng dần", () => {
    const r = scenesToRedo(qa(50, [issue(33, "chu_la"), issue(2, "meo_mat")]), d, 70);
    expect(r.map((x) => x.scene)).toEqual([1, 5]);
  });

  it("không có clip thì không tạo lại gì", () => {
    expect(scenesToRedo(qa(10, [issue(1, "chu_la")]), [], 70)).toEqual([]);
  });
});
