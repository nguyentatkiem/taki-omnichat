import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { DEFAULT_SETTINGS, activeDna, insert, openDb, q } from "@dotaka/db";
import { INDUSTRIES, chosenIndustry, dnaForbidden, guessIndustry, industryBrief, industryByKey } from "@dotaka/shared";
import { systemPrefix, type Dna } from "@dotaka/agents";

/** Chọn ngành ở DNA → video, nội dung, quảng cáo, chat tối ưu theo ngành; công cụ video chuyên ngành khác bị khoá. */
const cwd = process.cwd();
const work = mkdtempSync(join(tmpdir(), "taki-industry-test-"));
let o: typeof import("./index.ts");
beforeAll(async () => {
  process.env.DB_PATH = ":memory:"; openDb(":memory:");
  process.chdir(work);
  o = await import("./index.ts");
});
afterAll(() => { process.chdir(cwd); rmSync(work, { recursive: true, force: true }); });

let B = "";
const DNA = { company: { name: "Bếp Xinh", brand: "Bếp Xinh", industry: "Đồ bếp, nồi chiên" }, audience: [{ name: "Mẹ nội trợ", pains: ["Nấu lâu"], goals: [] }], products: [{ key: "noi", name: "Nồi chiên 6L", price: 1_290_000 }], forbiddenClaims: ["cam kết thu nhập"] };
const pick = (industryKey: string) => o.saveDna(B, { company: { industryKey } }, "ceo");
const FOOD_SCRIPT = `HOOK: Món gà giòn không cần dầu | x

[0-4s] Cận cảnh nồi chiên mở nắp, món ăn vàng giòn.
  🎙 Gà giòn rụm mà không một giọt dầu.
[4-9s] Tay chị nội trợ nấu bữa tối nhanh.
  🎙 Mười lăm phút là xong bữa tối.

CTA: Nhắn tin nhận ưu đãi
Caption: Nồi chiên 6L.`;

beforeEach(() => {
  for (const t of ["biz", "content_item", "creative_job", "job", "agent_config", "dna_profile"]) q.run(`DELETE FROM ${t}`);
  B = insert("biz", { name: "Bếp Xinh", timezone: "Asia/Ho_Chi_Minh", currency: "VND", settings: { ...DEFAULT_SETTINGS, llm: { provider: "sandbox" } } }).id;
  insert("agent_config", { biz_id: B, agent_key: "creative", autonomy: "L1", enabled: 1, tools: [], token_budget_run: 100000, token_budget_day: 1000000, limits: {} });
  o.saveDna(B, DNA, "test", { replace: true });
});

describe("danh mục ngành", () => {
  it("đoán ngành từ mô tả tự do (chỉ để gợi ý); 'Khác' / chưa chọn = không có quy tắc riêng", () => {
    expect(guessIndustry("Đào tạo kinh doanh thực chiến, Ứng dụng AI & Hệ thống Agentic AI")).toBe("dao-tao");
    expect(guessIndustry("Đồ bếp, nồi chiên")).toBe("gia-dung");
    expect(guessIndustry("Mỹ phẩm thuần chay")).toBe("lam-dep");
    expect(guessIndustry("Căn hộ chung cư Thủ Đức")).toBe("bat-dong-san");
    expect(guessIndustry("Bán lẻ")).toBeNull();
    expect(chosenIndustry({ company: { industryKey: "khac" } })).toBeNull();
    expect(chosenIndustry({ company: { industry: "Mỹ phẩm" } })).toBeNull(); // đoán không khoá gì
    expect(industryBrief({ company: {} })).toBe("");
  });
  it("công cụ ưu tiên / công cụ review của mọi ngành đều có thật và không bị chính ngành đó khoá", () => {
    for (const i of INDUSTRIES) {
      for (const k of [...i.videoBest, ...(i.reviewTool ? [i.reviewTool] : [])]) {
        expect(o.FLOW_TOOLS[k], `${i.key}: ${k}`).toBeDefined();
        expect(o.toolFit(i, k), `${i.key}: ${k}`).not.toBe("off");
      }
    }
  });
  it("câu cấm của ngành cộng vào câu cấm DNA, không trùng", () => {
    const d = { forbiddenClaims: ["cam kết thu nhập"], company: { industryKey: "dao-tao" } };
    const all = dnaForbidden(d);
    expect(all[0]).toBe("cam kết thu nhập");
    expect(all.filter((x) => x === "cam kết thu nhập")).toHaveLength(1);
    expect(all).toContain("đảm bảo việc làm");
    expect(dnaForbidden({ forbiddenClaims: ["a"] })).toEqual(["a"]);
  });
});

describe("chọn ngành ở DNA", () => {
  it("lưu riêng ô ngành, không đụng các mục khác; mã ngành lạ bị từ chối", () => {
    pick("gia-dung");
    const d = activeDna(B)!.data;
    expect(d.company).toMatchObject({ industryKey: "gia-dung", name: "Bếp Xinh", industry: "Đồ bếp, nồi chiên" });
    expect(d.products).toHaveLength(1);
    expect(() => pick("ngành-lạ")).toThrow();
    // Nạp DNA trọn gói: bản mới không ghi ngành → giữ ngành đã chọn; bản mới có ngành → theo bản mới.
    o.saveDna(B, { ...DNA, company: { ...DNA.company, industryKey: "" } }, "import", { replace: true });
    expect(activeDna(B)!.data.company.industryKey).toBe("gia-dung");
    o.saveDna(B, { ...DNA, company: { ...DNA.company, industryKey: "tmdt" } }, "import", { replace: true });
    expect(activeDna(B)!.data.company.industryKey).toBe("tmdt");
  });
  it("trang DNA thấy: danh sách ngành, gợi ý khi chưa chọn, và hệ thống tối ưu gì theo ngành", () => {
    const before = o.industryView(B);
    expect(before.options.map((x) => x.key)).toContain("logistics");
    expect(before).toMatchObject({ key: "", plan: null, guess: { key: "gia-dung", label: "Gia dụng" } });
    pick("gia-dung");
    const v = o.industryView(B);
    expect(v).toMatchObject({ key: "gia-dung", label: "Gia dụng", guess: null });
    expect(v.plan!.videoBest[0]).toBe("Review đồ gia dụng");
    expect(v.plan!.videoHidden).toEqual(expect.arrayContaining(["Review Đồ Ăn Vặt AI V6", "KOC FASHION – AI VIDEO STUDIO"]));
    expect(v.plan!.videoHidden).not.toContain("Flow Cooking Director v2"); // demo nấu bằng đồ bếp vẫn hợp
    expect(v.plan!.ads).toMatchObject({ objective: "messages", objectiveLabel: "Tin nhắn" });
  });
});

describe("video theo ngành", () => {
  it("ngành Gia dụng: Review đồ ăn bị khoá (cả khi gọi thẳng), công cụ hợp ngành chạy được", () => {
    pick("gia-dung");
    const ind = o.industryOfBiz(B);
    expect(o.toolFit(ind, "review-gia-dung")).toBe("best");
    expect(o.toolFit(ind, "review-do-an-vat")).toBe("off");
    expect(o.toolFit(ind, "nhan-hieu")).toBe("ok");
    expect(() => o.startVideoJob(B, { tool: "review-do-an-vat", title: "Gà giòn", brief: "Review gà chiên giòn", channels: ["tiktok"] }, "ceo"))
      .toThrow(/dành cho ngành F&B.*Gia dụng/);
    // Chưa chọn ngành: không khoá gì (hành vi cũ).
    pick("");
    expect(o.toolFit(o.industryOfBiz(B), "review-do-an-vat")).toBe("ok");
  });
  it("kịch bản có 'nấu, món ăn' + ngành Gia dụng → Review đồ gia dụng (không vào Review đồ ăn), báo thiếu ảnh sản phẩm", () => {
    const ci = insert("content_item", { biz_id: B, agent_key: "video_script", kind: "video_script", channel: "facebook", title: "Nồi chiên 6L", body: FOOD_SCRIPT, status: "approved" });
    expect(o.planVideoFromScript(B, ci.id).tool).toBe("review-do-an-vat"); // chưa chọn ngành: như cũ
    pick("gia-dung");
    const plan = o.planVideoFromScript(B, ci.id);
    expect(plan.tool).toBe("review-gia-dung");
    expect(plan.reason).toContain("ngành Gia dụng");
    expect(plan.missing).toContain("Ảnh: Sản phẩm (ảnh tổng thể)");
    // Ngành không có công cụ review riêng (Đào tạo) → video minh hoạ, không vào Review đồ ăn.
    pick("dao-tao");
    expect(o.planVideoFromScript(B, ci.id).tool).toBe("auto-video");
  });
  it("chọn công cụ review theo nội dung khi công cụ đó hợp ngành", () => {
    const tmdt = industryByKey("tmdt");
    expect(o.reviewToolFor(tmdt, "Cận cảnh váy hoa, phối đồ đi biển")).toBe("review-thoi-trang");
    expect(o.reviewToolFor(tmdt, "Unbox máy hút bụi mini")).toBe("review-gia-dung");
    expect(o.reviewToolFor(industryByKey("fnb"), "Cận cảnh món ăn")).toBe("review-do-an-vat");
    expect(o.reviewToolFor(industryByKey("bat-dong-san"), "Review căn hộ mẫu")).toBeNull();
  });
});

describe("nội dung, quảng cáo, kiểm duyệt theo ngành", () => {
  it("prompt agent nội dung có ngành, trụ cột và câu cấm của ngành", () => {
    pick("lam-dep");
    const p = systemPrefix(activeDna(B)!.data as Dna, { label: "Content Agent", instructions: "Viết bài" } as any);
    expect(p).toContain("Ngành: Làm đẹp · Đồ bếp, nồi chiên");
    expect(p).toContain("TỐI ƯU THEO NGÀNH LÀM ĐẸP");
    expect(p).toMatch(/Tuyên bố bị cấm tuyệt đối: cam kết thu nhập; trị dứt điểm/);
  });
  it("kiểm duyệt chặn câu cấm của ngành dù DNA không ghi", () => {
    const post = { title: "Kem nền", variants: [{ hook: "Da đẹp", body: "Kem này trị dứt điểm mụn chỉ sau 7 ngày", cta: "Nhắn tin", hashtags: [] }] };
    const fail = (dna: unknown) => o.deterministicChecks("content_social", post, dna as Dna, []).find((c) => c.check === "Không có tuyên bố cấm")!;
    expect(fail(DNA).passed).toBe(true);
    pick("lam-dep");
    expect(fail(activeDna(B)!.data)).toMatchObject({ passed: false, detail: "Có: trị dứt điểm" });
  });
  it("nhắm Facebook không có AI: chỗ DNA để trống lấy tuổi / sở thích của ngành; DNA ghi gì vẫn giữ", async () => {
    pick("gia-dung");
    const t = await o.dnaTargeting(B, { refresh: true });
    expect(t.personas[0]).toMatchObject({ ageMin: 25, ageMax: 50 });
    expect(t.personas[0].interests).toEqual(expect.arrayContaining(["Nội trợ", "Nấu ăn"]));
    expect(t.personas[0].rationale).toContain("ngành Gia dụng");
    o.saveDna(B, { audience: [{ name: "Mẹ nội trợ", pains: [], goals: [], ageMin: 30, interests: ["Bếp"] }] }, "ceo");
    const own = await o.dnaTargeting(B, { refresh: true });
    expect(own.personas[0]).toMatchObject({ ageMin: 30, interests: ["Bếp"] });
  });
  it("Google: thêm từ khóa phủ định của ngành", async () => {
    pick("gia-dung");
    const plan = await o.planGoogleCampaign(B, { objective: "leads", productKey: "noi" });
    expect(plan.negativeKeywords).toEqual(expect.arrayContaining(["tuyển dụng", "linh kiện", "thanh lý"]));
  });
});
