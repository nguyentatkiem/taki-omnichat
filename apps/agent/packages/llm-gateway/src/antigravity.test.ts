import { chmodSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { DEFAULT_SETTINGS, closeDb, insert, openDb } from "@dotaka/db";

const work = mkdtempSync(join(tmpdir(), "taki-agy-test-"));
const fakeAgy = join(work, "agy");
/** agy giả: `--version`, `models`, và `-p` in đúng định dạng JSON đã đo trên bản thật 1.5.1. Đổi hành vi bằng biến FAKE_AGY. */
writeFileSync(fakeAgy, `#!${process.execPath}
const a = process.argv.slice(2);
const mode = process.env.FAKE_AGY || "ok";
if (a[0] === "--version") { console.log("1.5.1"); process.exit(0); }
if (a[0] === "models") {
  if (mode === "signedout") { console.log("Fetching available models..."); console.error("Error: Please sign in to view available models."); process.exit(1); }
  console.log("Fetching available models...\\ngemini-4-argon-medium\\tGemini 4 Argon (Medium)\\nclaude-sonnet-4-6\\tClaude Sonnet 4.6 (Thinking)"); process.exit(0);
}
const p = a[a.indexOf("-p") + 1];
if (mode === "signedout") { console.log(JSON.stringify({ status: "ERROR", response: "", error: "authentication failed or timed out", finished_reason: "error", usage: {} })); process.exit(1); }
const rest = a.filter((x) => x !== p);
console.log(JSON.stringify({ status: "SUCCESS", response: JSON.stringify({ rest, schema: /JSON Schema/.test(p), empty: require("fs").readdirSync(".").length === 0 }), usage: { input_tokens: 100, output_tokens: 7, thinking_tokens: 3, cache_read_tokens: 40 }, finished_reason: "stop" }));
`);
chmodSync(fakeAgy, 0o755);

const ag = await import("./antigravity.ts");
const gw = await import("./index.ts");
beforeAll(() => { vi.stubEnv("ANTIGRAVITY_CLI_PATH", fakeAgy); openDb(":memory:"); });
beforeEach(() => { ag.resetAntigravityInfoCache(); vi.stubEnv("FAKE_AGY", "ok"); vi.stubEnv("ANTIGRAVITY_API_KEY", ""); });
afterAll(() => { closeDb(); rmSync(work, { recursive: true, force: true }); vi.unstubAllEnvs(); });

describe("Antigravity CLI (agy)", () => {
  it("đọc đầu ra JSON thật: lỗi đăng nhập, thành công, và chữ thường nếu CLI đổi định dạng", () => {
    // chép từ lần chạy thật chưa đăng nhập
    const bad = ag.parseAntigravityOutput('{"conversation_id":"","status":"ERROR","response":"","error":"authentication failed or timed out","duration_seconds":0,"num_turns":0,"usage":{"input_tokens":0,"output_tokens":0,"thinking_tokens":0,"cache_read_tokens":0,"total_tokens":0},"finished_reason":"error"}');
    expect(bad.error).toBe("authentication failed or timed out");
    const ok = ag.parseAntigravityOutput('{"status":"SUCCESS","response":" OK ","usage":{"input_tokens":7823,"output_tokens":5,"thinking_tokens":2,"cache_read_tokens":10}}');
    expect(ok).toMatchObject({ text: "OK", usage: { input: 7823, output: 7, cached: 10 } });
    expect(ok.error).toBeUndefined();
    expect(ag.parseAntigravityOutput("OK thường")).toMatchObject({ text: "OK thường" });
  });

  it("đọc danh sách model của `agy models` (bỏ dòng Fetching, bỏ dòng lỗi)", () => {
    expect(ag.parseAntigravityModels("Fetching available models...\ngemini-4-argon-medium\tGemini 4 Argon (Medium)\nclaude-sonnet-4-6\tClaude Sonnet 4.6 (Thinking)\n")).toEqual([
      { id: "gemini-4-argon-medium", label: "Gemini 4 Argon (Medium)" }, { id: "claude-sonnet-4-6", label: "Claude Sonnet 4.6 (Thinking)" },
    ]);
    expect(ag.parseAntigravityModels("Fetching available models...\nError: Please sign in to view available models.\n")).toEqual([]);
  });

  it("đã đăng nhập → sẵn sàng + danh sách model thật; chưa đăng nhập → báo cách đăng nhập; có ANTIGRAVITY_API_KEY thì coi là đã đăng nhập", () => {
    expect(ag.antigravityInfo()).toMatchObject({ available: true, version: "1.5.1", loggedIn: true, authMode: "oauth" });
    expect(gw.providerReadiness(undefined, "antigravity_cli")).toEqual({ ready: true });
    expect(ag.antigravityModelCatalog().map((m) => m.id)).toEqual(["default", "gemini-4-argon-medium", "claude-sonnet-4-6"]);
    ag.resetAntigravityInfoCache(); vi.stubEnv("FAKE_AGY", "signedout");
    const out = gw.providerReadiness(undefined, "antigravity_cli");
    expect(out.ready).toBe(false);
    expect(out.reason).toContain("agy");
    vi.stubEnv("ANTIGRAVITY_API_KEY", "AIzaSyTEST-key");
    expect(ag.antigravityInfo()).toMatchObject({ loggedIn: true, authMode: "api_key" });
  });

  it("chạy 1 lượt: chế độ plan trong thư mục rỗng, không truyền --model khi chọn default, có truyền khi chọn model cụ thể, trích JSON theo schema, cộng token", async () => {
    const r = await ag.runAntigravityAgent({ prompt: "hỏi", system: "hệ thống", model: "default", jsonSchema: { type: "object" } });
    expect(r.structured).toEqual({ rest: ["-p", "--output-format", "json", "--mode", "plan"], schema: true, empty: true });
    expect(r.usage).toEqual({ input: 100, output: 10, cached: 40 });
    expect(r.model).toBe("antigravity-default");
    const r2 = await ag.runAntigravityAgent({ prompt: "hỏi", system: "", model: "gemini-4-argon-high" });
    expect(r2.model).toBe("gemini-4-argon-high");
    expect(JSON.parse(r2.text).rest).toEqual(["-p", "--output-format", "json", "--mode", "plan", "--model", "gemini-4-argon-high"]);
  });

  it("chưa đăng nhập giữa chừng → lỗi ANTIGRAVITY_AUTH có hướng dẫn, trạng thái đã nhớ chuyển sang chưa đăng nhập", async () => {
    ag.antigravityInfo();
    vi.stubEnv("FAKE_AGY", "signedout");
    await expect(ag.runAntigravityAgent({ prompt: "x", system: "", model: "default" })).rejects.toMatchObject({ code: "ANTIGRAVITY_AUTH" });
    expect(ag.antigravityInfo().loggedIn).toBe(false);
  });

  it("tên model Claude mặc định của hệ thống KHÔNG hợp lệ trên agy (lỗi thật gặp khi chạy thử); default và model của tài khoản thì hợp lệ", () => {
    ag.antigravityInfo();
    expect(gw.modelMatchesProvider("claude-haiku-5-5", "antigravity_cli")).toBe(false);
    expect(gw.modelMatchesProvider("default", "antigravity_cli")).toBe(true);
    expect(gw.modelMatchesProvider("gemini-4-argon-medium", "antigravity_cli")).toBe(true);
    expect(gw.defaultModelsForProvider("antigravity_cli")).toEqual({ small: "default", medium: "default", large: "default" });
  });

  it("qua generate(): provider antigravity_cli trả đầu ra đúng schema và ghi lượng token", async () => {
    const { z } = await import("zod");
    const B = insert("biz", { name: "T", settings: { ...DEFAULT_SETTINGS, llm: { provider: "antigravity_cli" } } }).id as string;
    ag.antigravityInfo();
    // agy giả trả JSON của { rest, schema, empty }: dùng schema khớp để kiểm cả đường sửa schema
    const res = await gw.generate({ bizId: B, agentKey: "brief", tier: "small", system: "s", user: "u", schema: z.object({ rest: z.array(z.string()), schema: z.boolean(), empty: z.boolean() }), sandbox: () => ({ rest: [], schema: false, empty: false }) });
    expect(res).toMatchObject({ provider: "antigravity_cli", source: "antigravity", model: "antigravity-default" });
    expect(res.output.schema).toBe(true);
  });
});
