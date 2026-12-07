import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { byId, closeDb, insert, openDb, update } from "@dotaka/db";
import { publishText, videoRecipeMeta } from "./publishing.ts";

const script = `HOOK: Bạn vừa thuê thêm 3 người | x

[0-3s] Kiểm ngồi bàn làm việc.
  🎙 Bạn vừa thuê thêm 3 người?
[10-20s] (Ghi chú nội bộ sản xuất: cần Steve xác nhận trước khi duyệt đăng bản final.)

CTA: Đăng ký AI Plus
Caption: Bạn vừa thuê thêm 3 người tháng trước.

Đăng ký tại nguyentatkiem.com.vn/aiplusntk

#TAKI #AIPlus`;

describe("publishText — only the caption ever reaches the channel", () => {
  it("never posts a video script without its video", () => {
    expect(publishText({ kind: "video_script", body: script }, false)).toHaveProperty("error");
  });
  it("posts only the Caption section with the video", () => {
    const r = publishText({ kind: "video_script", body: script }, true) as { text: string };
    expect(r.text).toBe("Bạn vừa thuê thêm 3 người tháng trước.\n\nĐăng ký tại nguyentatkiem.com.vn/aiplusntk\n\n#TAKI #AIPlus");
  });
  it("strips the spoken script from finished videos", () => {
    expect(publishText({ kind: "video", body: "Caption hay #ai\n\n---\nLời thoại:\n[Cảnh 1] ..." }, true)).toEqual({ text: "Caption hay #ai" });
  });
  it("refuses text still holding internal notes / unverified markers", () => {
    expect(publishText({ kind: "social_post", body: "Bài hay. (Ghi chú nội bộ: số liệu chưa chốt)" }, false)).toHaveProperty("error");
    expect(publishText({ kind: "social_post", body: "250+ doanh nghiệp ⚠️" }, false)).toHaveProperty("error");
    expect(publishText({ kind: "social_post", body: "Cần CEO xác nhận link trước khi lên lịch ads." }, false)).toHaveProperty("error");
  });
  it("cleans internal references from legacy social posts and video captions while retaining links", () => {
    expect(publishText({ kind: "social_post", body: "Tìm hiểu [tại đây](https://example.com/) [dna:offers]." }, false))
      .toEqual({ text: "Tìm hiểu [tại đây](https://example.com/)." });
    expect(publishText({ kind: "video_script", body: "HOOK: x\nCaption: Tìm hiểu [kb:post-1]." }, true))
      .toEqual({ text: "Tìm hiểu." });
  });
  it("passes a normal post untouched", () => {
    expect(publishText({ kind: "social_post", body: "Bạn thuê thêm 3 nhân sự.\n\n#AIBusinessSystem" }, false)).toEqual({ text: "Bạn thuê thêm 3 nhân sự.\n\n#AIBusinessSystem" });
  });
});

describe("lưu nội dung công khai", () => {
  beforeAll(() => { openDb(":memory:"); });
  afterAll(() => closeDb());

  it("lọc tiêu đề và nội dung khi thêm hoặc sửa bài, giữ mã nguồn trong dữ liệu tác vụ", () => {
    const biz = insert("biz", { name: "Test" });
    const content = insert("content_item", { biz_id: biz.id, agent_key: "content", kind: "social_post",
      title: "Bài mới [dna:taki-dna]", body: "Nội dung [kb:ghi-chu].", channel: "facebook", status: "in_review" });
    expect(content).toMatchObject({ title: "Bài mới", body: "Nội dung." });
    update("content_item", content.id, { body: "Bản sửa [dna:offers]." });
    expect(byId("content_item", content.id)).toMatchObject({ body: "Bản sửa." });

    const output = { facts: [{ statement: "Dữ kiện", sourceRef: "dna:offers" }] };
    const task = insert("task", { biz_id: biz.id, agent_key: "content", title: "Tác vụ", status: "done", output });
    expect(byId("task", task.id)).toMatchObject({ output });
  });
});

describe("Công thức video ghi kèm bài đăng", () => {
  it("bài KHÔNG phải video thì không đụng gì — đường đăng bài thường giữ nguyên", () => {
    for (const kind of ["social_post", "seo_article", "video_script", "image"]) {
      expect(videoRecipeMeta({ kind, body: "abc" } as any)).toEqual({});
    }
  });

  it("là video nhưng thiếu asset thì vẫn dựng được công thức từ thân bài, không ném lỗi", () => {
    const r = videoRecipeMeta({ id: "x", biz_id: "b", kind: "video", asset_id: null, body: "Caption hay #ai\n\n---\nLời thoại:\n[Cảnh 1] Mở đầu" } as any);
    expect(r.recipe?.hook).toBe("Mở đầu");
    expect(r.recipe?.hashtags).toBe(1);
    expect(r.recipe?.frameQaScore).toBeNull();
  });

  it("dữ liệu hỏng cũng không được làm gãy việc đăng bài", () => {
    expect(() => videoRecipeMeta({ kind: "video", body: null } as any)).not.toThrow();
    expect(() => videoRecipeMeta({ kind: "video" } as any)).not.toThrow();
  });
});
