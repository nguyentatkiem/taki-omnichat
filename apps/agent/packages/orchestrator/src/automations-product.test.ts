import { beforeAll, beforeEach, describe, expect, it } from "vitest";
import { DEFAULT_SETTINGS, insert, openDb, q, type Row } from "@dotaka/db";
import { AutomationConfig, automationProductOptions, productTag, runAutomation, saveAutomation } from "./automations.ts";

let B = "";
let channel: Row;

beforeAll(() => { openDb(":memory:"); });
beforeEach(() => {
  for (const t of ["biz", "dna_profile", "goal", "content_item", "post", "post_score", "channel", "automation", "ad_candidate", "approval", "job", "audit_log"]) q.run(`DELETE FROM ${t}`);
  B = insert("biz", { name: "DOTAKA", timezone: "Asia/Ho_Chi_Minh", currency: "VND", settings: { ...DEFAULT_SETTINGS } }).id;
  insert("dna_profile", { biz_id: B, version: 1, status: "active", created_by: "test", data: { products: [{ key: "ai-solo-business", name: "AI Solo Business" }] } });
  channel = insert("channel", { biz_id: B, platform: "facebook", kind: "page", name: "Taki Life", external_id: "page1", enabled: 1, whitelisted: 1 });
});

/** Bài đã đăng thuộc chiến dịch của `product` (null = bài tay, không có chiến dịch), có điểm `score`. */
function postOf(product: string | null, score: number, n: number) {
  let contentItemId: string | null = null;
  if (product) {
    const goal = insert("goal", { biz_id: B, title: `Tự động · ${product}`, description: "", template: "weekly_content", status: "active", params: { autopilot: { product, key: `k${n}` } } });
    contentItemId = insert("content_item", { biz_id: B, goal_id: goal.id, agent_key: "content", kind: "video", title: `Nội dung ${n}`, body: "x", status: "approved" }).id;
  }
  const post = insert("post", { biz_id: B, channel_id: channel.id, external_id: `ext-${n}-0123456`, content_item_id: contentItemId, kind: "video", title: `Bài ${n}`, body: "x", published_at: new Date(Date.now() - 3600_000).toISOString(), ad_status: "none" });
  insert("post_score", { biz_id: B, post_id: post.id, formula_version: 1, score, components: {}, reasons: [], computed_at: new Date().toISOString() });
  return post;
}
const cfg = (extra: Row = {}) => ({ mode: "post_to_ad", channelIds: [], minScore: 70, templateId: null, targeting: "dna", adAccountId: null, dailyBudget: 1_000_000, requireApproval: true, startPaused: false, maxPerDay: 5, ...extra });
const save = (extra: Row = {}) => saveAutomation(B, { type: "auto_run", name: "Chạy thêm", config: cfg(extra) }, "test");

describe("nhãn sản phẩm", () => {
  it("đổi khóa sản phẩm thành nhãn không dấu cách", () => {
    expect(productTag("ai-super-power")).toBe("AiSuperPower");
    expect(productTag("brandup")).toBe("Brandup");
    expect(productTag("ai_scale up")).toBe("AiScaleUp");
  });
});

describe("tự tạo ads từ bài điểm cao — lọc theo sản phẩm", () => {
  it("cấu hình cũ chưa có trường products vẫn hợp lệ (mặc định = mọi sản phẩm)", () => {
    const parsed: any = AutomationConfig.auto_run.parse({ mode: "post_to_ad" });
    expect(parsed.products).toEqual([]);
  });

  it("chỉ lấy bài của sản phẩm đã chọn, bỏ bài sản phẩm khác và bài không thuộc chiến dịch nào", async () => {
    postOf("ai-super-power", 80, 1);
    postOf("ai-solo-business", 90, 2);
    postOf(null, 95, 3);
    const a: any = await save({ products: ["ai-super-power"] });
    const r: any = await runAutomation(B, a.id, { dryRun: true });
    expect(r.lines).toHaveLength(1);
    expect(r.lines[0]).toContain("Bài 1");
  });

  it("bài đúng sản phẩm nhưng dưới điểm tối thiểu thì không tạo", async () => {
    postOf("ai-super-power", 31, 1);
    const a: any = await save({ products: ["ai-super-power"] });
    expect((await runAutomation(B, a.id, { dryRun: true }) as any).lines).toHaveLength(0);
  });

  it("để trống products = mọi sản phẩm như trước", async () => {
    postOf("ai-super-power", 80, 1);
    postOf("ai-solo-business", 90, 2);
    postOf(null, 95, 3);
    const a: any = await save({ products: [] });
    expect((await runAutomation(B, a.id, { dryRun: true }) as any).lines).toHaveLength(3);
  });

  it("ads tạo ra mang nhãn sản phẩm để rule cắt lỗ khoanh đúng camp mới", async () => {
    postOf("ai-super-power", 80, 1);
    const a: any = await save({ products: ["ai-super-power"] });
    await runAutomation(B, a.id);
    const cand = q.get<Row>("SELECT options FROM ad_candidate WHERE biz_id = ?", B)!;
    expect(cand.options.nameTag).toBe("AiSuperPower");
    expect(cand.options.source).toBe("automation");
  });

  it("không lọc sản phẩm thì không gắn nhãn", async () => {
    postOf("ai-super-power", 80, 1);
    const a: any = await save({ products: [] });
    await runAutomation(B, a.id);
    expect(q.get<Row>("SELECT options FROM ad_candidate WHERE biz_id = ?", B)!.options.nameTag).toBeUndefined();
  });
});

describe("danh sách sản phẩm để chọn", () => {
  it("gồm sản phẩm trong DNA và sản phẩm cũ đã rời DNA nhưng từng có chiến dịch", () => {
    postOf("ai-super-power", 80, 1);
    const opts = automationProductOptions(B);
    expect(opts.find((o) => o.key === "ai-solo-business")).toMatchObject({ name: "AI Solo Business", inDna: true, tag: "AiSoloBusiness" });
    expect(opts.find((o) => o.key === "ai-super-power")).toMatchObject({ inDna: false, tag: "AiSuperPower" });
  });
});
