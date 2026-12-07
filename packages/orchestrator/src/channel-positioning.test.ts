import { describe, expect, it } from "vitest";
import { POS_LIMITS, Positioning, parsePositioningPatch, positioningBrief, withChannelHashtags } from "./channel-positioning.ts";

describe("Định vị kênh: dòng brief cho agent", () => {
  const full = Positioning.parse({
    positioning: "Kênh cho chủ doanh nghiệp nhỏ muốn dùng AI vào vận hành",
    audience: "Chủ shop, chủ quán 30–50 tuổi",
    voice: "Thẳng, không hoa mỹ, nói bằng con số",
    avoid: "Không hứa doanh thu cụ thể, không chê đối thủ",
    topics: ["AI trả lời tin nhắn khách", "Cắt chi phí quảng cáo"],
  });

  it("kênh CHƯA đặt định vị thì không thêm dòng nào — brief giữ nguyên như trước", () => {
    expect(positioningBrief(Positioning.parse({}))).toEqual([]);
    expect(positioningBrief(Positioning.parse({}), null)).toEqual([]);
  });

  it("đặt rồi thì đủ bốn phần định vị, khán giả, giọng, điều tránh", () => {
    const b = positioningBrief(full);
    expect(b).toHaveLength(4);
    expect(b[0]).toContain("ĐỊNH VỊ KÊNH NÀY");
    expect(b.join(" ")).toContain("Chủ shop");
    expect(b.join(" ")).toContain("Thẳng, không hoa mỹ");
    expect(b.join(" ")).toContain("TRÁNH");
  });

  it("có chủ đề từ hàng đợi thì thêm một dòng nữa", () => {
    const b = positioningBrief(full, "AI trả lời tin nhắn khách");
    expect(b).toHaveLength(5);
    expect(b.at(-1)).toContain("AI trả lời tin nhắn khách");
  });

  it("chỉ điền một phần thì chỉ ra đúng phần đó, không chèn dòng rỗng", () => {
    const b = positioningBrief(Positioning.parse({ voice: "Vui, gần gũi" }));
    expect(b).toEqual(["Giọng của kênh: Vui, gần gũi."]);
  });
});

describe("Định vị kênh: kiểm dữ liệu", () => {
  it("thiếu trường nào thì về mặc định rỗng, không ném lỗi", () => {
    const p = Positioning.parse({});
    expect(p).toMatchObject({ positioning: "", audience: "", voice: "", avoid: "", topics: [] });
  });

  it("chặn hàng đợi chủ đề phình quá mức", () => {
    expect(() => Positioning.parse({ topics: Array.from({ length: POS_LIMITS.topics + 1 }, (_, i) => `t${i}`) })).toThrow();
    expect(Positioning.parse({ topics: Array.from({ length: POS_LIMITS.topics }, (_, i) => `t${i}`) }).topics).toHaveLength(POS_LIMITS.topics);
  });

  it("chặn văn bản quá dài lọt vào prompt", () => {
    expect(() => Positioning.parse({ positioning: "x".repeat(POS_LIMITS.positioning + 1) })).toThrow();
    expect(() => Positioning.parse({ audience: "x".repeat(POS_LIMITS.audience + 1) })).toThrow();
  });

  it("nguồn chỉ nhận manual hoặc scan", () => {
    expect(Positioning.parse({ source: "scan" }).source).toBe("scan");
    expect(() => Positioning.parse({ source: "bịa" })).toThrow();
  });
});

describe("videoSkills — skill kịch bản riêng của kênh", () => {
  it("mặc định rỗng, có thì brief nêu đúng skill", () => {
    expect(Positioning.parse({}).videoSkills).toEqual([]);
    const b = positioningBrief(Positioning.parse({ positioning: "Đạo lý gia đình", videoSkills: ["hon-nhan-dao-ly-script"] }));
    expect(b.at(-1)).toContain("hon-nhan-dao-ly-script");
  });
});

describe("parsePositioningPatch — chỉ lưu ô được gửi", () => {
  it("gửi riêng videoSkills không xoá trắng định vị / chủ đề", () => {
    expect(parsePositioningPatch({ videoSkills: ["a"] })).toEqual({ videoSkills: ["a"] });
  });
});

describe("hashtags — bộ hashtag cố định của kênh", () => {
  const LIFE = ["#TamLyDanOng", "#HonNhanGiaDinh", "#NguoiChongTot", "#VoChong", "#HanhPhucGiaDinh", "#DanOngKhiYeu"];
  it("kịch bản video: thay hashtag agent tự viết bằng đúng bộ của kênh, không đụng lời thoại", () => {
    const body = "HOOK: a\n\n[0-8s] Đi bộ\n  🎙 Đàn ông #1 trong nhà phải nói.\n  🅣 x\n\nCTA: Theo dõi\nCaption: Mẹ chê vợ, chồng im.\n#TamLyDanOng #HonNhan #VoChong";
    const out = withChannelHashtags(body, LIFE);
    expect(out).toContain("🎙 Đàn ông #1 trong nhà phải nói."); // phần trước Caption giữ nguyên
    expect(out.endsWith(`Caption: Mẹ chê vợ, chồng im.\n${LIFE.join(" ")}`)).toBe(true);
    expect(out).not.toContain("#HonNhan ");
  });
  it("caption thường (không có dòng Caption:) và chạy lại nhiều lần vẫn ra một kết quả", () => {
    const once = withChannelHashtags("Không phải A, mà là B. Nhà chị em sao? #giadinh #meochong", ["#phunu", "#giadinh", "#tinhcam"]);
    expect(once).toBe("Không phải A, mà là B. Nhà chị em sao?\n#phunu #giadinh #tinhcam");
    expect(withChannelHashtags(once, ["#phunu", "#giadinh", "#tinhcam"])).toBe(once);
  });
  it("kênh chưa đặt bộ hashtag → giữ nguyên; hashtag sai dạng bị chặn khi lưu", () => {
    expect(withChannelHashtags("Caption: x #a", [])).toBe("Caption: x #a");
    expect(Positioning.parse({}).hashtags).toEqual([]);
    expect(() => parsePositioningPatch({ hashtags: ["#Hôn nhân"] })).toThrow(/Hashtag cố định/);
    expect(positioningBrief(Positioning.parse({ hashtags: LIFE })).at(-1)).toContain(LIFE.join(" "));
  });
});
