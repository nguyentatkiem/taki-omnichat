import { describe, expect, it } from "vitest";
import { forbiddenHits } from "./heuristics.ts";
import { REVIEW_CRITERIA, audienceHits, reviewContentHeuristic } from "./questions.ts";

const CLAIMS = ["cam kết kết quả", "làm giàu nhanh", "đảm bảo thu nhập"];
describe("forbiddenHits", () => {
  it("flags an affirmative forbidden claim", () => {
    expect(forbiddenHits("Khóa học cam kết kết quả sau 30 ngày", CLAIMS)).toEqual(["cam kết kết quả"]);
    expect(forbiddenHits("Bí quyết làm giàu nhanh cho CEO", CLAIMS)).toEqual(["làm giàu nhanh"]);
  });
  it("allows the DNA-approved negated wording", () => {
    expect(forbiddenHits("TAKI không cam kết kết quả, chỉ cam kết hỗ trợ hết mình", CLAIMS)).toEqual([]);
    expect(forbiddenHits("Chúng tôi tuyệt đối không hứa làm giàu nhanh", CLAIMS)).toEqual(["làm giàu nhanh"]);
    expect(forbiddenHits("Không có khóa nào làm giàu nhanh. Không làm giàu nhanh.", CLAIMS)).toEqual(["làm giàu nhanh"]);
  });
});

describe("đúng khán giả: chấm theo mô tả khán giả của kênh, không theo bộ từ CEO cố định", () => {
  const chiEm = "Chị em đã có gia đình, 25 đến 50 tuổi, đang hoặc từng chịu thiệt trong hôn nhân (chồng vô tâm, nghe mẹ hơn nghe vợ).";
  const ceo = "Chủ doanh nghiệp, CEO, founder SME: Làm việc như trâu mà doanh nghiệp đứng im, phải nhắc việc từng nhân sự.";
  const daoLy = "Mẹ chê vợ trước cả họ, chồng im như hến. Chị em bị chê trước ba mâm cỗ vẫn cười. Nhà chị em, chồng đứng về ai?";
  const ceoPost = "CEO làm 14 tiếng mà doanh nghiệp vẫn đứng im, nhân sự phải nhắc từng việc.";
  it("video đạo lý gia đình trúng khán giả chị em, không trúng khán giả CEO — và ngược lại", () => {
    expect(audienceHits(daoLy, chiEm)).toBeGreaterThanOrEqual(2);
    expect(audienceHits(daoLy, ceo)).toBeLessThan(1.5);
    expect(audienceHits(ceoPost, ceo)).toBeGreaterThanOrEqual(4);
    expect(audienceHits(ceoPost, chiEm)).toBeLessThan(1);
  });
  it("bài chung chung không tự đạt nhờ chữ đơn; không có mô tả khán giả thì dùng bộ từ CEO cũ", () => {
    expect(audienceHits("Hôm nay trời đẹp, mình đi dạo công viên và uống cà phê.", ceo)).toBeLessThan(1);
    expect(audienceHits(ceoPost, "")).toBeGreaterThan(0);
  });
  it("điểm đúng khán giả của video đạo lý cao hẳn khi chấm theo khán giả kênh", () => {
    const view = { title: "x", hook: "Mẹ chê vợ trước cả họ, chồng im như hến.", body: daoLy, cta: "Theo dõi mình kể tiếp nhá!" };
    const level = (audience: string) => (reviewContentHeuristic({ brand: { audience }, content: view }) as any).audience_fit.score;
    expect(level(chiEm)).toBeGreaterThan(level(ceo) + 0.75);
    expect(REVIEW_CRITERIA.find((c) => c.key === "audience_fit")!.label).not.toContain("CEO");
  });
});
