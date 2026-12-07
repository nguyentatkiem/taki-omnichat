import { beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { DEFAULT_SETTINGS, insert, openDb, q } from "@dotaka/db";

// Đọc bài trên Page qua Chrome và gọi Claude đều giả lập: chỉ kiểm phần nối — lấy nguồn nào, gửi gì cho AI.
const fb = vi.hoisted(() => ({ scrapePagePostsInBox: vi.fn() }));
vi.mock("./fb-browser.ts", () => fb);
const llm = vi.hoisted(() => ({ generate: vi.fn() }));
vi.mock("@dotaka/llm-gateway", () => llm);

const { fbChromeSource, scanChannelPositioning } = await import("./channel-positioning.ts");

let B = "";
const post = (text: string, reach = 0) => ({ text, date: "9 Tháng 9 15:53", reach, views: reach, engagement: 3, reactions: 1, comments: 2, shares: 0 });

beforeAll(() => { openDb(":memory:"); });
beforeEach(() => {
  for (const t of ["biz", "channel", "post", "audit_log"]) q.run(`DELETE FROM ${t}`);
  B = insert("biz", { name: "TAKI", timezone: "Asia/Ho_Chi_Minh", currency: "VND", settings: { ...DEFAULT_SETTINGS } }).id;
  fb.scrapePagePostsInBox.mockReset();
  llm.generate.mockReset().mockResolvedValue({ output: { positioning: "Tư duy kinh doanh cho chủ doanh nghiệp nhỏ", audience: "Chủ shop", voice: "Thẳng", avoid: "", topics: ["Giữ chữ tín"], rationale: "Bài 'Ngôn từ…' tiếp cận cao nhất" } });
});

const bsPage = () => insert("channel", { biz_id: B, platform: "facebook", kind: "page", name: "Taki Làm Kinh Doanh", external_id: "1251978318006667", enabled: 1,
  meta: { publishVia: "browser", fbChromeBoxId: "fb-1", profileUrl: "https://business.facebook.com/latest/home?asset_id=1251978318006667" } });

describe("quét định vị: Page có sẵn bài trên Facebook nhưng hệ thống chưa đăng bài nào", () => {
  it("nguồn đọc: mã tài sản Business Suite lấy từ link, không đoán link công khai từ mã đó", () => {
    expect(fbChromeSource(bsPage())).toEqual({ boxId: "fb-1", assetId: "1251978318006667", pageUrl: null });
    const pub = insert("channel", { biz_id: B, platform: "facebook", kind: "page", name: "Nhật ký con dâu", external_id: "nhatkycondau", enabled: 1,
      meta: { browser: { fbChromeBoxId: "fb-1", profileUrl: "https://www.facebook.com/nhatkycondau" } } });
    expect(fbChromeSource(pub)).toEqual({ boxId: "fb-1", assetId: null, pageUrl: "https://www.facebook.com/nhatkycondau" });
    expect(fbChromeSource(insert("channel", { biz_id: B, platform: "tiktok", kind: "account", name: "@x", external_id: "x", enabled: 1, meta: {} }))).toBeNull();
  });

  it("đọc bài trên Page qua Chrome rồi đưa cả số liệu cho AI", async () => {
    const ch = bsPage();
    fb.scrapePagePostsInBox.mockResolvedValue(["Ngôn từ mỗi ngày phản ánh tư duy", "Chữ Tín có thể không giúp bạn giàu ngay", "Kiếm được tiền chưa chắc đã giỏi",
      "Quy tắc sinh tồn: trả cho mình trước", "Bản tính con người rất kỳ lạ"].map((t, i) => post(t, i ? 5 : 697)));
    const r = await scanChannelPositioning(B, ch.id);
    expect(fb.scrapePagePostsInBox).toHaveBeenCalledWith("fb-1", { assetId: "1251978318006667", limit: 30 });
    expect(r).toMatchObject({ positioning: "Tư duy kinh doanh cho chủ doanh nghiệp nhỏ", topics: ["Giữ chữ tín"], source: "scan" });
    const user = llm.generate.mock.calls[0][0].user as string;
    expect(user).toContain("5 bài gần nhất");
    expect(user).toContain("Ngôn từ mỗi ngày phản ánh tư duy — tiếp cận 697, lượt xem 697, tương tác 3");
  });

  it("Business Suite không ra bài thì đọc dòng thời gian công khai; vẫn thiếu thì báo rõ đã đọc cả trên Page", async () => {
    const ch = insert("channel", { biz_id: B, platform: "facebook", kind: "page", name: "Nhật ký con dâu", external_id: "nhatkycondau", enabled: 1,
      meta: { fbChromeBoxId: "fb-1", profileUrl: "https://www.facebook.com/nhatkycondau" } });
    fb.scrapePagePostsInBox.mockResolvedValue([post("Vợ là người đồng hành, không phải ô-sin")]);
    await expect(scanChannelPositioning(B, ch.id)).rejects.toThrow(/có 1 bài \(đã đọc cả trên Page qua Chrome Facebook\)/);
    expect(fb.scrapePagePostsInBox).toHaveBeenCalledWith("fb-1", { pageUrl: "https://www.facebook.com/nhatkycondau", limit: 30 });
    expect(llm.generate).not.toHaveBeenCalled();
  });

  it("đã đủ bài do hệ thống đăng thì không mở Chrome", async () => {
    const ch = bsPage();
    for (let i = 0; i < 5; i++) insert("post", { biz_id: B, channel_id: ch.id, external_id: `p${i}`, kind: "post", title: `Bài ${i}`, body: "nội dung", published_at: new Date().toISOString(), simulated: 0 });
    await scanChannelPositioning(B, ch.id);
    expect(fb.scrapePagePostsInBox).not.toHaveBeenCalled();
  });
});

describe("lưu định vị nhập tay", () => {
  it("chữ dài vẫn lưu được; quá trần thì báo đúng ô, không báo chung chung", async () => {
    const { saveChannelPositioning, POS_LIMITS } = await import("./channel-positioning.ts");
    const ch = bsPage();
    const long = "Kênh chia sẻ tư duy kinh doanh thực chiến cho chủ doanh nghiệp nhỏ. ".repeat(12); // ~800 ký tự — trước đây bị chặn ở 600
    expect(saveChannelPositioning(B, ch.id, { positioning: long, topics: ["Giữ chữ tín"] }, "test").positioning).toBe(long);
    expect(() => saveChannelPositioning(B, ch.id, { audience: "x".repeat(POS_LIMITS.audience + 1) }, "test")).toThrow(/Khán giả: dài quá, tối đa 1500 ký tự/);
    expect(() => saveChannelPositioning(B, ch.id, { topics: ["ok", "y".repeat(POS_LIMITS.topic + 1)] }, "test")).toThrow(/Hàng đợi chủ đề \(dòng 2\): dài quá/);
  });
});
