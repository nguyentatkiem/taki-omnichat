#!/usr/bin/env node
import { execFile } from "node:child_process";
import { realpathSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { promisify } from "node:util";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StdioClientTransport } from "@modelcontextprotocol/sdk/client/stdio.js";
import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { Server } from "@modelcontextprotocol/sdk/server/index.js";
import { InMemoryTransport } from "@modelcontextprotocol/sdk/inMemory.js";
import { StdioServerTransport } from "@modelcontextprotocol/sdk/server/stdio.js";
import { CallToolRequestSchema, ListToolsRequestSchema } from "@modelcontextprotocol/sdk/types.js";
import { z } from "zod";

const [workdir, cdp, playwrightCli, ...images] = process.argv.slice(2);
const clips = join(workdir, "clips");
const uploads = new Set(images.map((image) => realpathSync(image)));
const run = promisify(execFile);
const flowUrl = z.url().refine((value) => {
  const url = new URL(value);
  return url.protocol === "https:" && !url.username && !url.password
    && (url.hostname === "flow.google.com" || (url.hostname === "labs.google" && url.pathname.startsWith("/fx/")));
}, "Chỉ dùng URL Google Flow");
const projectUrl = flowUrl.refine((url) => /\/project\/[^/]+/.test(new URL(url).pathname), "Cần URL dự án Flow");
const scene = z.number().int().min(1).max(100);
const text = (value) => ({ content: [{ type: "text", text: value }] });
const browser = new Client({ name: "taki-flow", version: "1" });
const browserTools = new Set([
  "browser_navigate", "browser_snapshot", "browser_click", "browser_type", "browser_fill_form",
  "browser_select_option", "browser_press_key", "browser_hover", "browser_drag",
  "browser_file_upload", "browser_take_screenshot", "browser_wait_for", "browser_handle_dialog",
]);
await browser.connect(new StdioClientTransport({
  command: process.execPath,
  args: [playwrightCli, "--cdp-endpoint", cdp, "--allow-unrestricted-file-access", "--output-dir", join(workdir, "raw"),
    "--timeout-action", "15000", "--timeout-navigation", "60000"],
}));
const browserList = (await browser.listTools()).tools.filter((tool) => browserTools.has(tool.name));

// Expose the same Playwright tool schemas, with job-scoped uploads and no shell or browser code execution.
const server = new Server({ name: "taki-codex-flow", version: "1" }, { capabilities: { tools: {} } });
const helpers = new McpServer({ name: "taki-flow-helpers", version: "1" });
const script = async (name, args, signal) => {
  const file = fileURLToPath(new URL(`./flow-${name}.mjs`, import.meta.url));
  try {
    const { stdout } = await run(process.execPath, [file, ...args, "--cdp", cdp], {
      signal, timeout: 110_000, windowsHide: true, maxBuffer: 4 * 1024 * 1024,
    });
    return text(stdout);
  } catch (error) {
    return { ...text(String(error.stdout || error.stderr || error.message).slice(0, 3000)), isError: true };
  }
};
helpers.registerTool("wait_for_media", {
  description: "Chờ tối đa 90 giây cho ảnh, video hoặc trạng thái hiển thị trên Flow.",
  inputSchema: { kind: z.enum(["videos", "images", "text", "gone"]), value: z.union([scene, z.string().min(1).max(200)]) },
}, ({ kind, value }, { signal }) => script("wait", [`--${kind}`, String(value), "--max", "1.5"], signal));
helpers.registerTool("save_clips", {
  description: "Lưu video từ Tool theo thứ tự cảnh. Nếu truyền scene, chỉ lưu video đang mở ở trình phát vào đúng cảnh đó.",
  inputSchema: { scene: scene.optional() },
}, ({ scene }, { signal }) => script("save", scene === undefined
  ? ["--out", clips]
  : ["--one", join(clips, `scene_${String(scene).padStart(2, "0")}.mp4`)], signal));
helpers.registerTool("save_progress", {
  description: "Lưu dự án và số cảnh đã hoàn thành cho lượt tiếp theo.",
  inputSchema: { projectUrl, images: z.array(scene).max(100), videos: z.array(scene).max(100) },
}, (progress) => {
  const file = join(workdir, "progress.json");
  writeFileSync(file, JSON.stringify(progress));
  return text("Đã lưu tiến độ.");
});

const [helperClientTransport, helperServerTransport] = InMemoryTransport.createLinkedPair();
await helpers.connect(helperServerTransport);
const helperClient = new Client({ name: "taki-flow", version: "1" });
await helperClient.connect(helperClientTransport);
const helperList = (await helperClient.listTools()).tools;

server.setRequestHandler(ListToolsRequestSchema, () => ({ tools: [...browserList, ...helperList] }));
server.setRequestHandler(CallToolRequestSchema, async ({ params }, { signal }) => {
  const { name } = params;
  const args = { ...params.arguments };
  if (helperList.some((tool) => tool.name === name)) return helperClient.callTool({ name, arguments: args }, undefined, { signal, timeout: 115_000 });
  if (!browserList.some((tool) => tool.name === name)) throw new Error("Công cụ không khả dụng");
  if (name === "browser_navigate") flowUrl.parse(args.url);
  if (name === "browser_file_upload" && args.paths !== undefined) {
    args.paths = z.array(z.string()).parse(args.paths).map((path) => {
      const file = realpathSync(path);
      if (!uploads.has(file)) throw new Error("Chỉ được tải lên ảnh của tác vụ này");
      return file;
    });
  }
  if (name === "browser_snapshot" || name === "browser_take_screenshot") delete args.filename;
  return browser.callTool({ name, arguments: args }, undefined, { signal, timeout: 115_000 });
});
server.onclose = () => { void browser.close(); void helperClient.close(); };
await server.connect(new StdioServerTransport());
process.stdin.once("end", () => { void server.close(); });
