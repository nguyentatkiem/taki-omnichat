import { chmodSync, mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { DEFAULT_SETTINGS, byId, closeDb, insert, openDb, update } from "@dotaka/db";
import { resetAntigravityInfoCache, type Provider } from "@dotaka/llm-gateway";
import { autopilotPrerequisites } from "./routes/autopilot.ts";

const fake = vi.hoisted(() => ({ provider: undefined as Provider | undefined }));
vi.mock("@dotaka/llm-gateway", async (original) => {
  const gateway = await original<typeof import("@dotaka/llm-gateway")>();
  return { ...gateway, effectiveProvider: (bizId?: string) => fake.provider ? { provider: fake.provider, ready: true } : gateway.effectiveProvider(bizId) };
});

/** agy giả: `--version` và `models` như bản thật đã đăng nhập (FAKE_AGY=signedout: chưa đăng nhập). */
const dir = mkdtempSync(join(tmpdir(), "taki-prereq-"));
const fakeAgy = join(dir, "agy");
writeFileSync(fakeAgy, `#!${process.execPath}
const a = process.argv.slice(2);
if (a[0] === "--version") { console.log("1.5.1"); process.exit(0); }
if (a[0] === "models") { if (process.env.FAKE_AGY === "signedout") process.exit(1); console.log("Fetching available models...\\ngemini-4-argon-medium\\tGemini 4 Argon (Medium)"); process.exit(0); }
process.exit(1);
`);
chmodSync(fakeAgy, 0o755);

let biz = "";
const item = async (key: string) => (await autopilotPrerequisites(biz)).find((i) => i.key === key);
beforeAll(() => { process.env.ANTIGRAVITY_CLI_PATH = fakeAgy; openDb(":memory:"); });
beforeEach(() => {
  fake.provider = undefined;
  delete process.env.FAKE_AGY;
  resetAntigravityInfoCache();
  biz = insert("biz", { name: "T", timezone: "Asia/Ho_Chi_Minh", currency: "VND", settings: { ...DEFAULT_SETTINGS, llm: { provider: "antigravity_cli" }, autopilot: { videoMode: "flow_auto", platforms: [{ platform: "facebook", postsPerDay: 1 }] } } }).id as string;
});
afterAll(() => { closeDb(); delete process.env.ANTIGRAVITY_CLI_PATH; });

describe("điều kiện bật lái tự động theo AI chính", () => {
  it("AI chính là Antigravity: ghi đúng tên AI, nhưng video Flow bị chặn vì agent Flow cần Claude hoặc Codex", async () => {
    expect(await item("llm")).toMatchObject({ status: "ok", detail: "Google Antigravity (agy)" });
    const v = await item("video_brain");
    expect(v).toMatchObject({ status: "fail" });
    expect(v!.detail).toContain("Antigravity");
  });

  it("Codex chạy Video Flow với Chrome Flow và chỉ dẫn đổi trình duyệt nếu đã bật tiện ích Claude", async () => {
    fake.provider = "codex_cli";
    expect(await item("llm")).toMatchObject({ status: "ok", detail: "ChatGPT (Codex CLI)" });
    expect(await item("video_brain")).toBeUndefined();

    const row = byId<any>("biz", biz)!;
    update("biz", biz, { settings: { ...row.settings, flow: { engine: "claude-in-chrome" } } });
    expect(await item("video_brain")).toMatchObject({ status: "fail", action: { href: "/video-flow" } });
  });

  it("AI chính đã chọn nhưng chưa đăng nhập / chưa cài → không được bật (trước đây chỉ chặn chế độ mô phỏng)", async () => {
    process.env.FAKE_AGY = "signedout";
    const llm = await item("llm");
    expect(llm).toMatchObject({ status: "fail" });
    expect(llm!.detail).toContain("agy");
  });

  it("không dùng video Flow tự động thì Antigravity không bị chặn vì video", async () => {
    const row = byId<any>("biz", biz)!;
    update("biz", biz, { settings: { ...row.settings, autopilot: { ...row.settings.autopilot, videoMode: "suggest" } } });
    expect(await item("video_brain")).toBeUndefined();
  });
});
