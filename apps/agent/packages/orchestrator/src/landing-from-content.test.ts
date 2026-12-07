import { beforeAll, beforeEach, describe, expect, it } from "vitest";
import { DEFAULT_SETTINGS, insert, openDb, q, type Row } from "@dotaka/db";
import { attachLandings, isOutsideFacebook, landingForPost, urlsInText } from "./link-product.ts";

/**
 * "Trong content đã có trang đích nhưng trình quảng cáo báo chưa có": link nằm ngay trong CHỮ bài (hoặc là link sản phẩm / link bình luận của nội dung),
 * không phải "bản xem trước link" đính kèm. Trang đích phải lấy 100% từ content — không đoán.
 */
let B = "";
let ch: Row;
const LANDING = "https://nguyentatkiem.com.vn/aiplus/";
const text = (url: string) => `25 TRIỆU TIỀN AFFILIATE + 12 VIDEO TRIỆU VIEW.\n\nĐăng ký học thử tại 👇\n${url}\n\n#affiliate`;

beforeAll(() => { openDb(":memory:"); });
beforeEach(() => {
  for (const t of ["biz", "dna_profile", "channel", "post", "goal", "content_item"]) q.run(`DELETE FROM ${t}`);
  B = insert("biz", { name: "DOTAKA", settings: { ...DEFAULT_SETTINGS } }).id;
  insert("dna_profile", { biz_id: B, version: 1, status: "active", created_by: "t", data: { products: [
    { key: "ai-super-power", name: "AI Super Power", link: "https://aisuperpower.taki.vn", shortLink: "" },
    { key: "ai-solo-business", name: "AI Solo Business", link: "aisolobusiness.taki.vn", shortLink: "https://s.taki.vn/solo" },
  ] } });
  ch = insert("channel", { biz_id: B, platform: "facebook", kind: "page", name: "AI Scale Up", external_id: "873", enabled: 1, whitelisted: 1, meta: {} });
});

const storedPost = (externalId: string, over: Row = {}, product?: string) => {
  let ci: Row | null = null;
  if (product) {
    const goal = insert("goal", { biz_id: B, title: "Tự động", description: "", template: "weekly_content", status: "active", params: { autopilot: { product } } });
    ci = insert("content_item", { biz_id: B, goal_id: goal.id, agent_key: "content", kind: "video", title: "t", body: "b", status: "approved" });
  }
  return insert("post", { biz_id: B, channel_id: ch.id, external_id: externalId, content_item_id: ci?.id ?? null, kind: "reel", title: "Video", body: "", published_at: new Date().toISOString(), meta: {}, ...over });
};

describe("đọc link trong chữ bài", () => {
  it("lấy đúng link, bỏ dấu câu / emoji dính cuối, không nhận link Facebook", () => {
    expect(urlsInText(text(LANDING))).toEqual([LANDING]);
    expect(urlsInText(`Xem tại ${LANDING}.`)).toEqual([LANDING]);
    expect(urlsInText(`Link: (${LANDING}) nhé`)).toEqual([LANDING]);
    expect(urlsInText(`${LANDING}👇 và https://www.facebook.com/abc/posts/1 và https://instagram.com/p/x`)).toEqual([LANDING]);
    expect(urlsInText("https://a.com/x?utm=1&b=2, https://b.com")).toEqual(["https://a.com/x?utm=1&b=2", "https://b.com"]);
    expect(urlsInText("không có link")).toEqual([]);
  });
  it("isOutsideFacebook", () => {
    expect(isOutsideFacebook("https://nguyentatkiem.com.vn/aiplus/")).toBe(true);
    for (const u of ["https://facebook.com/x", "https://www.fb.com/x", "https://fb.watch/x", "https://instagram.com/x", "https://m.me/page"]) expect(isOutsideFacebook(u)).toBe(false);
    expect(isOutsideFacebook("không phải url")).toBe(false);
  });
});

describe("landingForPost: 100% từ content, theo thứ tự", () => {
  it("1) link trong chữ bài đang có trên Facebook (bài chưa có trong hệ thống)", () => {
    expect(landingForPost(null, text(LANDING))).toEqual({ url: LANDING, source: "text" });
  });
  it("1) hoặc trong chữ đã lưu của bài", () => {
    expect(landingForPost(storedPost("p1", { body: text(LANDING) }))).toEqual({ url: LANDING, source: "text" });
  });
  it("2) không có link trong chữ → link sản phẩm của content (shortLink ưu tiên, tự thêm https://)", () => {
    expect(landingForPost(storedPost("p2", {}, "ai-super-power"))).toEqual({ url: "https://aisuperpower.taki.vn", source: "content" });
    expect(landingForPost(storedPost("p3", {}, "ai-solo-business"))).toEqual({ url: "https://s.taki.vn/solo", source: "content" });
  });
  it("chữ bài thắng link sản phẩm", () => {
    expect(landingForPost(storedPost("p4", { body: text(LANDING) }, "ai-super-power"))?.url).toBe(LANDING);
  });
  it("3) link hệ thống đã gắn dưới bình luận", () => {
    const p = storedPost("p5", { meta: { linkComment: { state: "done", text: "Tìm hiểu thêm tại👇 https://aisolobusiness.taki.vn/dang-ky?utm=a" } } });
    expect(landingForPost(p)).toEqual({ url: "https://aisolobusiness.taki.vn/dang-ky?utm=a", source: "comment" });
  });
  it("không có tín hiệu nào → null (không đoán, không lấy link chính)", () => {
    expect(landingForPost(storedPost("p6"))).toBeNull();
    expect(landingForPost(null, "chỉ có chữ, không link")).toBeNull();
  });
});

describe("danh sách bài của Trang (attachLandings)", () => {
  const post = (externalId: string, t: string, over: Row = {}) => ({ externalId, text: t, permalink: null as string | null, externalLink: null as string | null, best: null as unknown,
    fitness: { sales: { verdict: "blocked", label: "Không chạy được", reason: "chưa có link" }, messages: { verdict: "ok", label: "Chạy được", reason: "" } }, ...over });

  it("bài có link trong chữ: gắn trang đích và hết bị chặn Chuyển đổi", () => {
    const [p] = attachLandings(ch.id as string, [post("873_1", text(LANDING))]);
    expect(p.landing).toEqual({ url: LANDING, source: "text" });
    expect(p.externalLink).toBe(LANDING);
    expect(p.fitness?.sales).toMatchObject({ verdict: "good", label: "Phù hợp" });
    expect(p.fitness?.sales.reason).toContain(LANDING);
    expect(p.fitness?.messages.verdict).toBe("ok");
    expect(p.best).toBe("sales");
  });
  it("bài không có link ở đâu cả: vẫn bị chặn Chuyển đổi", () => {
    const [p] = attachLandings(ch.id as string, [post("873_2", "chỉ chữ")]);
    expect(p.landing).toBeNull();
    expect(p.fitness?.sales.verdict).toBe("blocked");
  });
  it("bài đã có link đính kèm: giữ nguyên, ghi nguồn 'attachment'", () => {
    const [p] = attachLandings(ch.id as string, [post("873_3", "x", { externalLink: "https://x.vn" })]);
    expect(p.landing).toEqual({ url: "https://x.vn", source: "attachment" });
    expect(p.fitness?.sales.verdict).toBe("blocked"); // đã tính từ trước, không đổi
  });
  it("ghép bài Facebook với bài của hệ thống theo id đầy đủ, phần sau '_', hoặc mã trong đường dẫn", () => {
    storedPost("111", {}, "ai-super-power");
    storedPost("873_222", {}, "ai-super-power");
    storedPost("333", {}, "ai-super-power");
    const r = attachLandings(ch.id as string, [
      post("873_111", "chỉ chữ"),
      post("873_222", "chỉ chữ"),
      post("873_999", "chỉ chữ", { permalink: "https://www.facebook.com/873/videos/333" }),
      post("873_888", "chỉ chữ", { permalink: "https://www.facebook.com/reel/777/" }),
    ]);
    expect(r.map((p) => p.landing?.source ?? null)).toEqual(["content", "content", "content", null]);
    expect(r[0].landing?.url).toBe("https://aisuperpower.taki.vn");
  });
  it("chỉ ghép bài của đúng Trang", () => {
    const other = insert("channel", { biz_id: B, platform: "facebook", kind: "page", name: "Khác", external_id: "999", enabled: 1, whitelisted: 1, meta: {} });
    insert("post", { biz_id: B, channel_id: other.id, external_id: "555", content_item_id: null, kind: "reel", title: "v", body: text(LANDING), published_at: new Date().toISOString(), meta: {} });
    expect(attachLandings(ch.id as string, [post("873_555", "chỉ chữ")])[0].landing).toBeNull();
  });
});
