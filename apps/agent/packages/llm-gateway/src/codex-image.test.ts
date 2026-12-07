import { EventEmitter } from "node:events";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, utimesSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, beforeEach, describe, expect, it, vi } from "vitest";

/** Tạo ảnh bằng ChatGPT (Codex CLI): bật đúng tính năng image_generation cho lượt đó, lấy ảnh của đúng lượt chạy, dọn thư mục. */
const fake = vi.hoisted(() => ({ spawn: vi.fn(), thread: "01a12b11-7a23-7893-972a-c56348dc3314", makeImage: true, reply: "Đã tạo ảnh." as string | null, exitCode: 0, configs: [] as string[] }));
vi.mock("node:child_process", async (original) => ({ ...(await original<Record<string, unknown>>()), spawn: fake.spawn }));
const { codexImageDir, codexRunConfig, runCodexAgent, runCodexImage } = await import("./codex.ts");
const home = mkdtempSync(join(tmpdir(), "taki-codex-img-"));
afterAll(() => rmSync(home, { recursive: true, force: true }));
beforeEach(() => {
  fake.makeImage = true; fake.reply = "Đã tạo ảnh."; fake.exitCode = 0; fake.configs = []; fake.spawn.mockReset();
  fake.spawn.mockImplementation((_bin: string, args: string[]) => {
    const child: any = new EventEmitter(); child.stdout = new EventEmitter(); child.stderr = new EventEmitter(); child.kill = vi.fn();
    fake.configs.push(readFileSync(join(home, `${args[args.indexOf("--profile") + 1]}.config.toml`), "utf8"));
    child.stdin = Object.assign(new EventEmitter(), { end: () => setImmediate(() => {
      if (fake.makeImage) {
        const dir = join(home, "generated_images", fake.thread);
        mkdirSync(dir, { recursive: true });
        writeFileSync(join(dir, "exec-1.png"), Buffer.from("PNG-BYTES"));
      }
      child.stdout.emit("data", [
        JSON.stringify({ type: "thread.started", thread_id: fake.thread }),
        ...(fake.reply === null ? [] : [JSON.stringify({ type: "item.completed", item: { type: "agent_message", text: fake.reply } })]),
        ...(fake.exitCode === 0 ? [JSON.stringify({ type: "turn.completed", usage: { input_tokens: 100, output_tokens: 9, cached_input_tokens: 40 } })] : []),
      ].join("\n"));
      child.emit("close", fake.exitCode);
    }) });
    return child;
  });
});

describe("ChatGPT image generation through Codex CLI", () => {
  it("keeps image generation off for every normal run", () => {
    expect(codexRunConfig({ home, prompt: "p", system: "s", model: "default" })).toContain("image_generation = false");
    expect(codexRunConfig({ home, prompt: "p", system: "s", model: "default", imageGeneration: true })).toContain("image_generation = true");
  });
  it("copies the image of this run to the requested file and cleans the Codex folder", async () => {
    const out = join(home, "out", "post.png");
    const r = await runCodexImage({ home, system: "s", prompt: "vẽ ảnh", model: "default", outFile: out });
    expect(readFileSync(out, "utf8")).toBe("PNG-BYTES");
    expect(r.usage).toEqual({ input: 100, output: 9, cached: 40 });
    expect(fake.configs[0]).toContain("image_generation = true");
    expect(fake.configs[0]).toContain("shell_tool = false"); // vẫn không có shell / trình duyệt / plugin
    expect(existsSync(join(home, "generated_images", fake.thread))).toBe(false);
  });
  it("keeps the image when ChatGPT finishes drawing without writing any reply (was reported as \"không trả nội dung\" and the drawn image thrown away)", async () => {
    fake.reply = null;
    const out = join(home, "out", "silent.png");
    const r = await runCodexImage({ home, system: "s", prompt: "vẽ ảnh", model: "default", outFile: out });
    expect(readFileSync(out, "utf8")).toBe("PNG-BYTES");
    expect(r.usage).toEqual({ input: 100, output: 9, cached: 40 });
    expect(existsSync(join(home, "generated_images", fake.thread))).toBe(false);
  });
  it("silent run with no image is still a clear failure (not a blank success)", async () => {
    fake.reply = null; fake.makeImage = false;
    await expect(runCodexImage({ home, system: "s", prompt: "p", model: "default", outFile: join(home, "out", "none2.png") })).rejects.toMatchObject({ code: "CODEX_NO_IMAGE" });
  });
  it("a failed run still cleans the image folder of that run, and old leftovers are pruned", async () => {
    fake.exitCode = 1;
    const old = join(home, "generated_images", "01a00000-0000-7000-8000-000000000000");
    mkdirSync(old, { recursive: true }); writeFileSync(join(old, "exec-old.png"), "x");
    const past = new Date(Date.now() - 48 * 3600_000);
    utimesSync(old, past, past);
    await expect(runCodexImage({ home, system: "s", prompt: "p", model: "default", outFile: join(home, "out", "fail.png") })).rejects.toBeTruthy();
    expect(existsSync(join(home, "generated_images", fake.thread))).toBe(false);
    expect(existsSync(old)).toBe(false);
  });
  it("normal (non-image) runs still treat an empty reply as an error", async () => {
    fake.reply = null; fake.makeImage = false;
    await expect(runCodexAgent({ home, system: "s", prompt: "p", model: "default" })).rejects.toMatchObject({ code: "CODEX_EMPTY" });
  });
  it("fails clearly when ChatGPT answered but produced no image", async () => {
    fake.makeImage = false;
    await expect(runCodexImage({ home, system: "s", prompt: "p", model: "default", outFile: join(home, "out", "none.png") })).rejects.toMatchObject({ code: "CODEX_NO_IMAGE" });
  });
  it("never resolves an image folder outside the profile", () => {
    expect(codexImageDir(home, "../../etc")).toBeNull();
    expect(codexImageDir(home, fake.thread)).toBe(join(home, "generated_images", fake.thread));
  });
});
