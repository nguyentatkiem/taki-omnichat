import { afterEach, describe, expect, it, vi } from "vitest";
import { assessPost, assessPosts, fetchPostsDetailed, userContentDenied, type PostDetail } from "./posts.ts";

/**
 * Token người dùng hệ thống chỉ có pages_read_engagement (thiếu pages_read_user_content): Facebook trả lỗi (#10) khi hỏi comments / reactions của bài,
 * dù đọc bài vẫn được → trang "Tạo chiến dịch nhanh" báo "Không tải được bài viết từ Fanpage". Phải tự lấy tương tác qua insights.
 */
const reply = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status });
const DENIED = { error: { message: "(#10) This endpoint requires the 'pages_read_user_content' permission or the 'Page Public Content Access' feature.", code: 10 } };
const calls: string[] = [];
let n = 0;
const page = () => `PAGE_${++n}`; // mỗi test 1 mã Trang riêng: bộ nhớ "đã bị từ chối" theo Trang không lẫn giữa các test

function post(id: string, extra: Record<string, unknown> = {}) {
  return { id, message: `Bài ${id}`, created_time: "2026-11-09T01:00:00+0000", permalink_url: `https://facebook.com/${id}`, status_type: "added_video", shares: { count: 1 }, ...extra };
}
const insights = (act: Record<string, number>, byType: Record<string, number> = {}) => ({ data: [
  { name: "post_activity_by_action_type", values: [{ value: act }] },
  { name: "post_reactions_by_type_total", values: [{ value: byType }] },
] });

function stub(handler: (url: string) => Response) {
  vi.stubGlobal("fetch", vi.fn(async (u: string) => { calls.push(String(u)); return handler(String(u)); }));
}
afterEach(() => { vi.unstubAllGlobals(); calls.length = 0; });

describe("nhận ra lỗi thiếu quyền đọc nội dung người dùng", () => {
  it.each([
    ["Meta: (#10) This endpoint requires the 'pages_read_user_content' permission", true],
    ["requires Page Public Content Access feature", true],
    ["Meta: (#190) Invalid OAuth 2.0 Access Token", false],
    ["Meta: (#100) The value must be a valid insights metric", false],
  ])("%s → %s", (msg, want) => { expect(userContentDenied(new Error(msg))).toBe(want); });
});

describe("tải danh sách bài của Trang", () => {
  it("đủ quyền: giữ nguyên, tương tác từ comments / reactions", async () => {
    stub(() => reply({ data: [post("a", { comments: { summary: { total_count: 7 } }, reactions: { summary: { total_count: 20 } } })] }));
    const r = await fetchPostsDetailed("tok", page());
    expect(r[0]).toMatchObject({ comments: 7, reactions: 20, shares: 1 });
    expect(r[0].social).toBeUndefined();
    expect(calls).toHaveLength(1);
    expect(decodeURIComponent(calls[0])).toContain("comments.summary(true)");
  });

  it("bị lỗi #10 khi hỏi comments/reactions → tự lấy tương tác qua insights, danh sách vẫn tải được", async () => {
    stub((u) => (decodeURIComponent(u).includes("comments.summary") ? reply(DENIED, 400) : reply({ data: [
      post("a", { insights: insights({ comment: 7, like: 12 }) }),
      post("b", { insights: insights({ comment: 1 }, { like: 3, love: 2 }) }),
      post("c", { insights: { data: [] } }),
    ] })));
    const r = await fetchPostsDetailed("tok", page());
    expect(r.map((p) => [p.comments, p.reactions, p.shares])).toEqual([[7, 12, 1], [1, 5, 1], [0, 0, 1]]);
    expect(r.every((p) => p.social === "insights")).toBe(true);
    expect(calls).toHaveLength(2);
    expect(decodeURIComponent(calls[1])).toContain("insights.metric(");
    expect(decodeURIComponent(calls[1])).not.toContain("comments.summary");
  });

  it("đã biết Trang bị từ chối → lần sau đi thẳng đường insights (không gọi lần hỏng nữa)", async () => {
    const id = page();
    stub((u) => (decodeURIComponent(u).includes("comments.summary") ? reply(DENIED, 400) : reply({ data: [post("a", { insights: insights({ comment: 2 }) })] })));
    await fetchPostsDetailed("tok", id);
    calls.length = 0;
    const r = await fetchPostsDetailed("tok", id);
    expect(calls).toHaveLength(1);
    expect(decodeURIComponent(calls[0])).toContain("insights.metric(");
    expect(r[0].comments).toBe(2);
  });

  it("insights cũng không đọc được → vẫn hiện danh sách bài, tương tác 0 và ghi chú rõ", async () => {
    stub((u) => { const d = decodeURIComponent(u); return d.includes("comments.summary") || d.includes("insights.metric") ? reply(DENIED, 400) : reply({ data: [post("a"), post("b")] }); });
    const r = await fetchPostsDetailed("tok", page());
    expect(r).toHaveLength(2);
    expect(r.every((p) => p.reactions === 0 && p.comments === 0 && p.social === "none")).toBe(true);
    expect(assessPosts(r).note).toContain("tương tác hiện 0");
  });

  it("lỗi khác (token hết hạn…) vẫn báo lỗi, không nuốt", async () => {
    stub(() => reply({ error: { message: "Invalid OAuth 2.0 Access Token", code: 190 } }, 401));
    await expect(fetchPostsDetailed("tok", page())).rejects.toThrow(/Invalid OAuth|190/);
  });

  it("ghi chú nói rõ số tương tác lấy từ insights và vì sao", async () => {
    stub((u) => (decodeURIComponent(u).includes("comments.summary") ? reply(DENIED, 400) : reply({ data: [post("a", { insights: insights({ comment: 4, like: 9 }) })] })));
    const { note, posts } = assessPosts(await fetchPostsDetailed("tok", page()));
    expect(note).toContain("pages_read_user_content");
    expect(note).toContain("insights");
    expect(posts[0].fitness.engagement).toBe(4 + 9 + 1);
  });
});

describe("lý do chặn mục tiêu Chuyển đổi", () => {
  const plain: PostDetail = { id: "1", message: "m", createdTime: "2026-11-09T01:00:00+0000", permalink: null, image: null, statusType: "added_video", mediaType: "video", attachmentUrl: null, reactions: 0, comments: 0, shares: 0 };
  it("bài không có link ngoài Facebook: chặn Chuyển đổi và nói rõ KHÔNG phải lỗi pixel, kèm cách xử lý", () => {
    const fit = assessPost(plain).byObjective.sales;
    expect(fit.verdict).toBe("blocked");
    expect(fit.reason).toContain("không phải lỗi pixel");
    expect(fit.reason).toContain("bài có link");
    expect(fit.reason).toContain("Tin nhắn");
  });
  it("bài có link tới trang web: Chuyển đổi chạy được", () => {
    const fit = assessPost({ ...plain, statusType: "shared_story", mediaType: "link", attachmentUrl: "https://aisuperpower.taki.vn" }).byObjective.sales;
    expect(fit.verdict).toBe("good");
  });
  it("bài link của Facebook / Instagram không tính là trang đích", () => {
    expect(assessPost({ ...plain, attachmentUrl: "https://www.facebook.com/reel/123" }).byObjective.sales.verdict).toBe("blocked");
    expect(assessPost({ ...plain, attachmentUrl: "https://instagram.com/p/abc" }).byObjective.sales.verdict).toBe("blocked");
  });
});
