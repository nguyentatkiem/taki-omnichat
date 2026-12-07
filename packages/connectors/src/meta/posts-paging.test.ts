import { afterEach, describe, expect, it, vi } from "vitest";
import { fetchPostsPage } from "./posts.ts";
import { metaPagePostsPage } from "../live.ts";

/** Trình quảng cáo nhanh phải tìm được bài / video đăng từ lâu: có con trỏ "Tải thêm", lọc ngày và lọc chỉ video. */
const reply = (body: unknown) => new Response(JSON.stringify(body), { status: 200 });
const calls: string[] = [];
const post = (id: string, video: boolean) => ({ id, message: id, created_time: "2026-01-01T00:00:00+0000", status_type: video ? "added_video" : "added_photos", attachments: { data: [{ media_type: video ? "video" : "photo" }] } });
function stub(handler: (url: URL) => unknown) {
  vi.stubGlobal("fetch", vi.fn(async (u: string) => { calls.push(String(u)); return reply(handler(new URL(String(u)))); }));
}
afterEach(() => { vi.unstubAllGlobals(); calls.length = 0; });

describe("phân trang bài Fanpage", () => {
  it("trả con trỏ trang kế và gửi lại con trỏ / mốc ngày", async () => {
    stub((u) => u.searchParams.get("after") === "C1"
      ? { data: [post("b", false)] }
      : { data: [post("a", false)], paging: { cursors: { after: "C1" }, next: "https://graph.facebook.com/next" } });
    const p1 = await fetchPostsPage("tok", "PG_A", { limit: 25, until: 1700000000 });
    expect(p1).toMatchObject({ after: "C1", posts: [{ id: "a" }] });
    expect(new URL(calls[0]).searchParams.get("until")).toBe("1700000000");
    const p2 = await fetchPostsPage("tok", "PG_A", { after: "C1", until: 1700000000 });
    expect(p2).toMatchObject({ after: null, posts: [{ id: "b" }] });
    // Facebook bỏ mốc ngày nếu trang kế chỉ có con trỏ → phải gửi lại cả hai.
    expect(new URL(calls[1]).searchParams.get("until")).toBe("1700000000");
  });

  it("chỉ video: quét tiếp các trang sau tới khi đủ video", async () => {
    let i = 0;
    stub(() => {
      i++;
      const data = Array.from({ length: 50 }, (_, k) => post(`p${i}_${k}`, k < 10));
      return i < 4 ? { data, paging: { cursors: { after: `C${i}` }, next: "https://graph.facebook.com/next" } } : { data };
    });
    const r = await metaPagePostsPage("PG_B", "tok", { limit: 25, kind: "video" });
    expect(r.posts.length).toBe(30); // 3 trang × 10 video
    expect(r.posts.every((p) => p.kind === "video")).toBe(true);
    expect(r.after).toBe("C3");
  });
});
