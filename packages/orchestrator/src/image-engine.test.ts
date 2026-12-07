import { existsSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { DEFAULT_SETTINGS, byId, insert, openDb, update, type Row } from "@dotaka/db";

/** Công cụ tạo ảnh độc lập với model viết bài: Claude thiết kế / ChatGPT vẽ / Gemini trên Flow, có dự phòng. Không gọi AI / trình duyệt thật. */
const fake = vi.hoisted(() => ({
  codexReady: true, provider: "claude_cli", flowFail: false, generate: vi.fn(), image: vi.fn(), flow: vi.fn(),
  renders: [] as string[], // mọi trang HTML đã gửi đi dựng ảnh
  qa: [] as ({ score: number; issues: string[] } | Error)[], // kết quả chấm QA lần lượt (trống = 10 điểm)
}));
vi.mock("@dotaka/llm-gateway", async (orig) => ({
  ...(await orig<typeof import("@dotaka/llm-gateway")>()),
  effectiveProvider: () => ({ provider: fake.provider, ready: true }),
  codexReadiness: (_b: string, accountId?: string | null) => (fake.codexReady ? { ready: true, account: { id: accountId ?? "acc" } } : { ready: false, reason: "Hồ sơ ChatGPT chưa đăng nhập", account: null }),
  generate: fake.generate,
  generateImageFile: fake.image,
}));
vi.mock("./flow-image.ts", async (orig) => ({ ...(await orig<typeof import("./flow-image.ts")>()), flowImageFile: fake.flow }));
vi.mock("./post-image.ts", async (orig) => ({
  ...(await orig<typeof import("./post-image.ts")>()),
  renderDesign: async (h: string, out: string) => { fake.renders.push(h); writeFileSync(out, Buffer.alloc(4000, 1)); },
  reviewDesign: async () => null,
  measureLayout: async () => null, // đo bố cục cần Chrome thật — test không chạy
}));

const cwd = process.cwd();
const work = mkdtempSync(join(tmpdir(), "taki-imgengine-"));
let eng: typeof import("./image-engine.ts");
let ai: typeof import("./ai-image.ts");
let fl: typeof import("./flow-image.ts");
let B = "";
beforeAll(async () => {
  openDb(":memory:");
  process.chdir(work);
  eng = await import("./image-engine.ts");
  ai = await import("./ai-image.ts");
  fl = await import("./flow-image.ts");
});
afterAll(() => { process.chdir(cwd); rmSync(work, { recursive: true, force: true }); });
beforeEach(() => {
  vi.clearAllMocks();
  fake.codexReady = true; fake.provider = "claude_cli"; fake.flowFail = false; fake.renders.length = 0; fake.qa.length = 0;
  delete process.env.NTK_IMAGE_QA;
  fake.generate.mockImplementation(async (req: { system: string }) => {
    if (req.system.includes("LÊN HƯỚNG ẢNH")) { // lượt lên hướng ảnh theo skill ntk-blog-image
      return { output: { variant: "none", images: [{ shape: "cover", layout: "center", title: "ai cho doanh nghiệp", subtitle: "hướng dẫn thực chiến 2026", highlight: "2026", hero: "a glowing brain made of circuit lines", icons: ["ChatGPT"], panels: [], labels: [], alt: "Bộ não AI phát sáng" }] }, model: "claude-test" };
    }
    if (req.system.includes("chấm QA")) {
      const next = fake.qa.shift() ?? { score: 10, issues: [] };
      if (next instanceof Error) throw next;
      return { output: next, model: "claude-test" };
    }
    return { output: { headline: "Tiêu đề", alt: "Ảnh minh hoạ", html: "<!doctype html><html><body>x</body></html>" }, model: "claude-test" };
  });
  fake.image.mockImplementation(async (r: { outFile: string }) => { writeFileSync(r.outFile, Buffer.alloc(4000, 2)); return { path: r.outFile, model: "gpt-image", provider: "codex_cli" }; });
  fake.flow.mockImplementation(async (r: { outFile: string }) => { if (fake.flowFail) throw new Error("Quá 5 phút Flow chưa tạo xong ảnh"); writeFileSync(r.outFile, Buffer.alloc(4000, 3)); return { path: r.outFile, model: "gemini-flow:Nano Banana 2.1" }; });
  B = insert("biz", { name: "Shop", settings: { ...DEFAULT_SETTINGS, flow: { chromeProfileDir: "Profile 1" } } }).id;
});
const setEngine = (content: Row) => { const s = byId<Row>("biz", B)!.settings; update("biz", B, { settings: { ...s, content: { ...(s.content ?? {}), ...content } } }); };
const ci = { id: "c1", biz_id: "", title: "TOFU · AI cho doanh nghiệp", body: "Nội dung bài về AI.", channel: "facebook" } as Row;
const png = () => join(work, `img-${Math.random().toString(36).slice(2)}.png`);

describe("chọn công cụ tạo ảnh", () => {
  it("tự động: đi theo kết nối AI (Claude → thiết kế, ChatGPT → vẽ)", () => {
    expect(eng.postImageEngine(B)).toMatchObject({ engine: "claude", chosen: "claude" });
    fake.provider = "codex_cli";
    expect(eng.postImageEngine(B)).toMatchObject({ engine: "chatgpt" });
  });

  it("kiểu Đơn giản — ChatGPT vẽ ảnh khi đội AI viết bằng Claude, dùng đúng hồ sơ ChatGPT của ảnh", async () => {
    setEngine({ imageEngine: "chatgpt", imageCodexAccountId: "acc-img", imageStyle: "plain" });
    const r = await ai.makeAiImage({ bizId: B, ci, dna: undefined, png: png() });
    expect(r).toMatchObject({ engine: "chatgpt", model: "gpt-image", textInImage: false });
    expect(fake.image.mock.calls[0][0]).toMatchObject({ accountId: "acc-img" });
    expect(fake.generate).not.toHaveBeenCalled();
  });

  it("kiểu Đơn giản — Gemini trên Flow: prompt 1 ô (không thẻ untrusted), đúng khung; Flow lỗi → Claude thiết kế thay và ghi lý do", async () => {
    mkdirSync(join(work, "data", "flow-chrome", "Default"), { recursive: true });
    setEngine({ imageEngine: "gemini_flow", imageStyle: "plain" });
    const ok = await ai.makeAiImage({ bizId: B, ci, dna: undefined, png: png(), frame: { width: 1200, height: 675 } });
    expect(ok).toMatchObject({ engine: "gemini_flow", model: "gemini-flow:Nano Banana 2.1" });
    const call = fake.flow.mock.calls[0][0];
    expect(call.frame).toEqual({ width: 1200, height: 675 });
    expect(call.prompt).not.toMatch(/untrusted/);
    expect(call.prompt).toContain("KHÔNG có bất kỳ chữ");
    fake.flowFail = true;
    const fb = await ai.makeAiImage({ bizId: B, ci, dna: undefined, png: png() });
    expect(fb).toMatchObject({ engine: "claude", fallbackFrom: "gemini_flow", fallbackError: expect.stringContaining("Quá 5 phút") });
  });

  it("công cụ chưa sẵn sàng: dự phòng bật → Claude kèm lý do; tắt → không tạo ảnh", () => {
    setEngine({ imageEngine: "chatgpt" });
    fake.codexReady = false;
    expect(eng.postImageEngine(B)).toMatchObject({ engine: "claude", chosen: "chatgpt", reason: expect.stringContaining("chưa đăng nhập") });
    setEngine({ imageFallback: false });
    expect(eng.postImageEngine(B)).toMatchObject({ engine: null, reason: "Hồ sơ ChatGPT chưa đăng nhập" });
    expect(eng.imageEngineStatus(B).engines).toMatchObject({ claude: { ready: true }, chatgpt: { ready: false } });
  });

  it("ChatGPT hết hạn mức → vẽ bằng Gemini trên Flow (kể cả khi tắt dự phòng), các ảnh sau đi thẳng Flow trong 1 giờ", async () => {
    mkdirSync(join(work, "data", "flow-chrome", "Default"), { recursive: true });
    eng.clearImageQuota();
    setEngine({ imageEngine: "chatgpt", imageStyle: "plain", imageFallback: false });
    fake.image.mockImplementationOnce(async () => { throw Object.assign(new Error("Tài khoản ChatGPT đã đạt hạn mức. Chờ hạn mức khôi phục"), { code: "CODEX_QUOTA" }); });
    const r = await ai.makeAiImage({ bizId: B, ci, dna: undefined, png: png() });
    expect(r).toMatchObject({ engine: "gemini_flow", fallbackFrom: "chatgpt", fallbackError: expect.stringContaining("hạn mức") });
    expect(eng.postImageEngine(B)).toMatchObject({ engine: "gemini_flow", chosen: "chatgpt", reason: expect.stringContaining("hạn mức") });
    const r2 = await ai.makeAiImage({ bizId: B, ci, dna: undefined, png: png() });
    expect(r2).toMatchObject({ engine: "gemini_flow", fallbackFrom: "chatgpt" });
    expect(fake.image).toHaveBeenCalledTimes(1); // không gọi lại ChatGPT đang hết hạn mức
    expect(eng.imageQuotaReason(B, "chatgpt", Date.now() + eng.QUOTA_PAUSE_MS + 1)).toBeNull();
    eng.clearImageQuota();
  });

  it("tỉ lệ Flow gần nhất với khung ảnh", () => {
    expect(fl.flowAspect({ width: 1080, height: 1350 })).toBe("3:4");
    expect(fl.flowAspect({ width: 1200, height: 675 })).toBe("16:9");
    expect(fl.flowAspect({ width: 1000, height: 1000 })).toBe("1:1");
  });
});

/** Phong cách ảnh chuẩn Nguyễn Tất Kiểm (mặc định): ChatGPT / Gemini vẽ ảnh KHÔNG CHỮ rồi hệ thống ghép tiêu đề, phụ đề, logo; chấm QA 10 tiêu chí. */
describe("phong cách NTK (mặc định)", () => {
  const PNG_1x1 = Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==", "base64");
  const WIDE = { width: 1200, height: 675 };
  const briefCalls = () => fake.generate.mock.calls.filter((c: any) => c[0].system.includes("LÊN HƯỚNG ẢNH")).length;
  const qaCalls = () => fake.generate.mock.calls.filter((c: any) => c[0].system.includes("chấm QA")).length;

  it("ChatGPT: vẽ ảnh không chữ (-art.png) → ghép tiêu đề IN HOA + phụ đề → QA đạt thì giữ, ảnh nháp bị xoá", async () => {
    setEngine({ imageEngine: "chatgpt", imageCodexAccountId: "acc-img" });
    const out = png();
    const r = await ai.makeAiImage({ bizId: B, ci, dna: undefined, png: out, frame: WIDE });
    expect(r).toMatchObject({ engine: "chatgpt", model: "gpt-image", textInImage: true, headline: "AI CHO DOANH NGHIỆP", alt: "Bộ não AI phát sáng" });
    expect(r.qa).toMatchObject({ style: "ntk", mode: "dark", shape: "cover", score: 10, retried: false });
    expect(briefCalls()).toBe(1);
    expect(qaCalls()).toBe(1);
    expect(fake.image).toHaveBeenCalledTimes(1);
    const call = fake.image.mock.calls[0][0];
    expect(call).toMatchObject({ accountId: "acc-img" });
    expect(call.outFile).toMatch(/-art\.png$/);
    expect(call.system).toContain("Chỉ icon nền tảng đúng chủ đề");
    expect(call.prompt).toContain("16:9 landscape futuristic tech blog cover illustration");
    expect(call.prompt).toContain("ABSOLUTELY NO TEXT");
    expect(call.prompt).toContain("app icons of ChatGPT");
    expect(fake.renders).toHaveLength(1);
    expect(fake.renders[0]).toContain("<h1>AI CHO DOANH NGHIỆP</h1>");
    expect(fake.renders[0]).toContain('<div class="pill">Hướng Dẫn Thực Chiến <span class="hl">2026</span></div>');
    expect(fake.renders[0]).toContain("data:image/png;base64,"); // ảnh vẽ được nhúng làm nền
    expect(existsSync(out)).toBe(true);
    expect(existsSync(call.outFile)).toBe(false);
  });

  it("QA dưới 9/10 → vẽ lại 1 lần theo lỗi đã nêu và giữ bản điểm cao hơn", async () => {
    setEngine({ imageEngine: "chatgpt" });
    fake.qa.push({ score: 6, issues: ["xoá chữ lạ trong panel bên phải"] }, { score: 9, issues: [] });
    const out = png();
    const r = await ai.makeAiImage({ bizId: B, ci, dna: undefined, png: out, frame: WIDE });
    expect(fake.image).toHaveBeenCalledTimes(2);
    expect(fake.image.mock.calls[0][0].prompt).not.toContain("FIX THESE PROBLEMS");
    expect(fake.image.mock.calls[1][0].prompt).toContain("FIX THESE PROBLEMS FROM THE PREVIOUS ATTEMPT: xoá chữ lạ trong panel bên phải");
    expect(r.qa).toMatchObject({ score: 9, retried: true });
    expect(existsSync(out)).toBe(true);
    expect(existsSync(out.replace(/\.png$/, "-v2.png"))).toBe(false);
  });

  it("lần vẽ lại không tốt hơn → giữ bản đầu; vẽ lại lỗi → vẫn giữ bản đầu, không làm hỏng ảnh", async () => {
    setEngine({ imageEngine: "chatgpt" });
    fake.qa.push({ score: 7, issues: ["a"] }, { score: 5, issues: ["b"] });
    const r1 = await ai.makeAiImage({ bizId: B, ci, dna: undefined, png: png(), frame: WIDE });
    expect(r1.qa).toMatchObject({ score: 7, retried: true, issues: ["a"] });
    fake.image.mockClear();
    fake.qa.push({ score: 4, issues: ["c"] });
    fake.image.mockImplementationOnce(async (r: { outFile: string }) => { writeFileSync(r.outFile, Buffer.alloc(4000, 2)); return { path: r.outFile, model: "gpt-image" }; });
    fake.image.mockRejectedValueOnce(new Error("hết lượt vẽ ảnh"));
    const out = png();
    const r2 = await ai.makeAiImage({ bizId: B, ci, dna: undefined, png: out, frame: WIDE });
    expect(r2).toMatchObject({ engine: "chatgpt", qa: { score: 4, retried: true } });
    expect(existsSync(out)).toBe(true);
  });

  it("chấm QA hỏng hoặc bị tắt (NTK_IMAGE_QA=0) → giữ ảnh, không vẽ lại", async () => {
    setEngine({ imageEngine: "chatgpt" });
    fake.qa.push(new Error("hết hạn mức"));
    const r = await ai.makeAiImage({ bizId: B, ci, dna: undefined, png: png(), frame: WIDE });
    expect(fake.image).toHaveBeenCalledTimes(1);
    expect(r.qa).toMatchObject({ style: "ntk", retried: false });
    expect((r.qa as any).score).toBeUndefined();
    process.env.NTK_IMAGE_QA = "0";
    fake.image.mockClear(); fake.generate.mockClear();
    await ai.makeAiImage({ bizId: B, ci, dna: undefined, png: png(), frame: WIDE });
    expect(qaCalls()).toBe(0);
    expect(fake.image).toHaveBeenCalledTimes(1);
  });

  it("brief lên sẵn cho cả bài SEO được dùng lại: không lên hướng thêm lượt nào", async () => {
    setEngine({ imageEngine: "chatgpt" });
    const { normalizeBrief } = await import("./ntk-image.ts");
    const brief = normalizeBrief({ title: "quy trình 5 bước", shape: "process", hero: "a glowing path" }, { mode: "light", variant: "none", frame: WIDE, role: "section", title: "t", keyword: "k", heading: "Quy trình" });
    const r = await ai.makeAiImage({ bizId: B, ci, dna: undefined, png: png(), frame: WIDE, brief });
    expect(briefCalls()).toBe(0);
    expect(r).toMatchObject({ headline: "QUY TRÌNH 5 BƯỚC", qa: { mode: "light", shape: "process" } });
    expect(fake.image.mock.calls[0][0].prompt).toContain("#FFFFFF to #EAF4FF");
    expect(fake.renders[0]).not.toContain('class="pill"');
  });

  it("khung dọc 4:5 (bài Facebook) và logo thật ghép ở góc trên trái", async () => {
    setEngine({ imageEngine: "chatgpt" });
    const up = join(work, "data", "uploads");
    mkdirSync(up, { recursive: true });
    writeFileSync(join(up, "logo.png"), PNG_1x1);
    const { setBrandLogo } = await import("./brand-logo.ts");
    setBrandLogo(B, join(up, "logo.png"), "ceo");
    await ai.makeAiImage({ bizId: B, ci, dna: undefined, png: png() }); // khung mặc định của bài mạng xã hội
    expect(fake.image.mock.calls[0][0].prompt).toContain("4:5 portrait (vertical)");
    expect(fake.renders[0]).toContain('class="logo" alt="" src="data:image/png;base64,');
  });

  it("Gemini trên Flow: 1 ô prompt NTK không chữ, đúng khung; ghép chữ như ChatGPT", async () => {
    mkdirSync(join(work, "data", "flow-chrome", "Default"), { recursive: true });
    setEngine({ imageEngine: "gemini_flow" });
    const r = await ai.makeAiImage({ bizId: B, ci, dna: undefined, png: png(), frame: WIDE });
    expect(r).toMatchObject({ engine: "gemini_flow", model: "gemini-flow:Nano Banana 2.1", textInImage: true, headline: "AI CHO DOANH NGHIỆP" });
    const call = fake.flow.mock.calls[0][0];
    expect(call.frame).toEqual(WIDE);
    expect(call.prompt).not.toMatch(/untrusted/);
    expect(call.prompt).toContain("ABSOLUTELY NO TEXT");
    expect(fake.renders[0]).toContain("<h1>AI CHO DOANH NGHIỆP</h1>");
  });

  it("công cụ vẽ lỗi → Claude thiết kế theo đúng nội dung đã chốt (tiêu đề, logo), ghi rõ lý do chuyển", async () => {
    mkdirSync(join(work, "data", "flow-chrome", "Default"), { recursive: true });
    setEngine({ imageEngine: "gemini_flow" });
    fake.flowFail = true;
    const r = await ai.makeAiImage({ bizId: B, ci, dna: undefined, png: png(), frame: WIDE });
    expect(r).toMatchObject({ engine: "claude", fallbackFrom: "gemini_flow", fallbackError: expect.stringContaining("Quá 5 phút"), headline: "AI CHO DOANH NGHIỆP", textInImage: true });
    const design = fake.generate.mock.calls.map((c: any) => c[0]).find((q: any) => q.system.includes("art director thiết kế ảnh"));
    expect(design.system).toContain('PHONG CÁCH BẮT BUỘC "NTK"');
    expect(design.user).toContain('tiêu đề "AI CHO DOANH NGHIỆP"');
    expect(briefCalls()).toBe(1); // brief lên 1 lần, dùng lại cho lần Claude thiết kế
  });

  it("Claude thiết kế (công cụ mặc định): đề bài NTK, tiêu đề / alt từ brief, trang thiết kế có logo thật chèn bằng mã", async () => {
    const { brandLogoDataUri } = await import("./brand-logo.ts");
    const up = join(work, "data", "uploads");
    mkdirSync(up, { recursive: true });
    writeFileSync(join(up, "logo2.png"), PNG_1x1);
    (await import("./brand-logo.ts")).setBrandLogo(B, join(up, "logo2.png"), "ceo");
    expect(brandLogoDataUri(B)).toMatch(/^data:image\/png;base64,/);
    const r = await ai.makeAiImage({ bizId: B, ci, dna: undefined, png: png(), frame: WIDE });
    expect(r).toMatchObject({ engine: "claude", headline: "AI CHO DOANH NGHIỆP", alt: "Bộ não AI phát sáng", qa: { style: "ntk", mode: "dark", fixed: false } });
    expect(fake.renders[0]).toMatch(/<img class="logo"[^>]*src="data:image\/png;base64,[^"]+"[^>]*><\/body>/);
    expect(fake.image).not.toHaveBeenCalled();
  });
});
