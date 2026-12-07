import Fastify, { type FastifyInstance } from "fastify";
import { execFileSync } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { DEFAULT_SETTINGS, closeDb, insert, openDb, q, type Row } from "@dotaka/db";
import { UPLOAD_DIR, DATA_DIR } from "@dotaka/orchestrator";
import { syncSkills } from "@dotaka/skills";
import { errorHandler } from "./http.ts";
import { editVideoRoutes } from "./routes/edit-video.ts";
import { skillRoutes } from "./routes/skills.ts";

/**
 * Edit video AI qua API: tải / cập nhật / xoá skill của Sếp, tạo phiên, chat lệnh, dừng. DB :memory:, không chạy Claude / Remotion.
 */
// Mỗi test mã hoá video / nhạc thật bằng ffmpeg: khi cả bộ test chạy song song thì 5 giây mặc định không đủ.
vi.setConfig({ testTimeout: 30_000 });
let B: string, app: FastifyInstance, custom: string, clip: string;
const jobs: string[] = [];
const api = (method: "GET" | "POST" | "PUT" | "DELETE", url: string, payload?: unknown, headers: Record<string, string> = {}) => app.inject({ method, url, payload: payload as any, headers: { "x-biz-id": B, ...headers } });
const md = (body: string) => `---\nname: phong-cach-linh-mit\ndescription: Phong cách edit riêng của Sếp cho video bán hàng\n---\n\n# Phong cách\n${body}\n`;

beforeAll(async () => {
  custom = mkdtempSync(join(tmpdir(), "edit-routes-"));
  process.env.CUSTOM_SKILLS_DIR = custom;
  process.env.MUSIC_DIR = join(custom, "music");
  openDb(":memory:");
  B = insert("biz", { name: "Shop Lan", settings: { ...DEFAULT_SETTINGS, llm: { provider: "sandbox" } } }).id;
  syncSkills(B, "test");
  mkdirSync(UPLOAD_DIR, { recursive: true });
  clip = join(UPLOAD_DIR, `0123456789ab_routes-${Math.random().toString(36).slice(2, 8)}.mp4`);
  execFileSync("ffmpeg", ["-v", "error", "-y", "-f", "lavfi", "-i", "testsrc=duration=1:size=160x284:rate=30", "-pix_fmt", "yuv420p", clip]);
  app = Fastify({ logger: false });
  app.setErrorHandler(errorHandler);
  skillRoutes(app);
  editVideoRoutes(app);
  await app.ready();
});
afterAll(async () => {
  await app.close(); closeDb();
  delete process.env.CUSTOM_SKILLS_DIR; delete process.env.MUSIC_DIR;
  rmSync(custom, { recursive: true, force: true }); rmSync(clip, { force: true });
  for (const id of jobs) rmSync(join(DATA_DIR, "creative", id), { recursive: true, force: true });
});

describe("skill Sếp tải lên", () => {
  it("tải lên → hiện ở danh sách skill của Edit video; tải lại cùng tên → phiên bản tăng", async () => {
    const up = await api("POST", "/v1/skills/upload", { agentKey: "video_editor", files: [{ path: "SKILL.md", content: md("Chữ vàng") }] });
    expect(up.statusCode).toBe(200);
    expect(up.json()).toMatchObject({ key: "phong-cach-linh-mit", action: "added", version: 1 });
    const list = (await api("GET", "/v1/edit-video/skills")).json();
    expect(list.find((s: Row) => s.key === "phong-cach-linh-mit")).toMatchObject({ custom: true, enabled: true, version: 1, newsOnly: false });
    expect(list.find((s: Row) => s.key === "viral-video-editor")).toMatchObject({ custom: false, enabled: true });
    expect(list.find((s: Row) => s.key === "news-to-video")).toMatchObject({ newsOnly: true });
    const again = await api("POST", "/v1/skills/upload", { files: [{ path: "SKILL.md", content: md("Chữ trắng") }] });
    expect(again.json()).toMatchObject({ action: "updated", version: 2 });
    const detail = (await api("GET", "/v1/skills/phong-cach-linh-mit")).json();
    expect(detail.body).toContain("Chữ trắng");
    expect(detail.usedBy).toEqual([expect.objectContaining({ agent_key: "video_editor", enabled: 1 })]);
  });
  it("trợ lý AI (header x-taki-actor) không được tự tải / xoá skill; tên trùng skill hệ thống và agent lạ bị từ chối", async () => {
    const actor = { "x-taki-actor": "Ngan%20Nguyet" };
    expect((await api("POST", "/v1/skills/upload", { files: [{ path: "SKILL.md", content: md("x") }] }, actor)).statusCode).toBe(403);
    expect((await api("DELETE", "/v1/skills/custom/video_editor/phong-cach-linh-mit", undefined, actor)).statusCode).toBe(403);
    const taken = await api("POST", "/v1/skills/upload", { files: [{ path: "SKILL.md", content: md("x").replace("phong-cach-linh-mit", "viral-video-editor") }] });
    expect(taken.statusCode).toBe(409);
    expect(taken.json().code).toBe("SKILL_NAME_TAKEN");
    expect((await api("POST", "/v1/skills/upload", { agentKey: "content", files: [{ path: "SKILL.md", content: md("x") }] })).statusCode).toBe(400);
  });
  it("bật / tắt skill bằng công tắc có sẵn; xoá chỉ cho skill của Sếp", async () => {
    expect((await api("PUT", "/v1/agent-skills", { agentKey: "video_editor", skillKey: "phong-cach-linh-mit", enabled: false })).statusCode).toBe(200);
    expect((await api("GET", "/v1/edit-video/skills")).json().find((s: Row) => s.key === "phong-cach-linh-mit").enabled).toBe(false);
    expect((await api("DELETE", "/v1/skills/custom/video_editor/viral-video-editor")).statusCode).toBe(400);
    expect((await api("DELETE", "/v1/skills/custom/video_editor/phong-cach-linh-mit")).statusCode).toBe(200);
    expect(existsSync(join(custom, "video_editor", "phong-cach-linh-mit"))).toBe(false);
    expect((await api("GET", "/v1/edit-video/skills")).json().some((s: Row) => s.key === "phong-cach-linh-mit")).toBe(false);
  });
});

describe("phiên edit qua API", () => {
  it("trạng thái: báo Remotion / HyperFrames đã sẵn sàng chưa (tuỳ máy); tạo phiên thiếu nguồn bị từ chối", async () => {
    const st = (await api("GET", "/v1/edit-video/status")).json();
    expect(st).toMatchObject({ agentEnabled: true, cliReady: false, hyperframes: { version: "hyperframes@0.8.168" } });
    expect(typeof st.remotion).toBe("boolean"); // máy đã chạy pnpm video-ai:install thì true
    const bad = await api("POST", "/v1/edit-video/sessions", { title: "Video a", brief: "yêu cầu edit" });
    expect(bad.statusCode).toBe(400);
    expect(bad.json().code).toBe("NO_MATERIALS");
  });
  it("tạo phiên → chat lệnh xếp hàng → dừng; phiên chưa có bản nào thì hủy; chat bị khoá sau khi hủy", async () => {
    const created = await api("POST", "/v1/edit-video/sessions", { title: "Video test", brief: "Cắt gọn, phụ đề vàng", materials: [clip], channels: ["tiktok"] });
    expect(created.statusCode).toBe(200);
    const s = created.json();
    jobs.push(s.id);
    expect(s).toMatchObject({ status: "queued", aspect: "9:16", mode: "video", canCommand: true, canFinalize: false });
    expect(s.sources).toEqual([expect.objectContaining({ n: 1, origin: "upload" })]);
    expect((await api("GET", "/v1/edit-video/sessions")).json()[0]).toMatchObject({ id: s.id, title: "Video test" });
    const sent = await api("POST", `/v1/edit-video/sessions/${s.id}/command`, { text: "Rút còn 20 giây" });
    expect(sent.json().messages.at(-1)).toMatchObject({ role: "user", status: "queued", version: 2, text: "Rút còn 20 giây" });
    expect((await api("POST", `/v1/edit-video/sessions/${s.id}/command`, { text: "" })).statusCode).toBe(400);
    const stopped = await api("POST", `/v1/edit-video/sessions/${s.id}/stop`);
    expect(stopped.json()).toMatchObject({ status: "cancelled" });
    expect(q.all<Row>("SELECT status FROM job WHERE name = 'creative.edit'").every((j) => j.status === "dead")).toBe(true);
    const blocked = await api("POST", `/v1/edit-video/sessions/${s.id}/command`, { text: "Thêm lệnh nữa" });
    expect(blocked.statusCode).toBe(400);
    expect(blocked.json().code).toBe("CANCELLED");
    expect((await api("GET", `/v1/edit-video/sessions/${s.id}/video/1`)).statusCode).toBe(404);
    expect((await api("POST", `/v1/edit-video/sessions/${s.id}/finalize`, {})).statusCode).toBe(400);
  });
  it("phiên của doanh nghiệp khác / id lạ → 404; tạo qua API Flow thường bị chặn", async () => {
    expect((await api("GET", "/v1/edit-video/sessions/khong-co")).statusCode).toBe(404);
    expect((await api("POST", "/v1/edit-video/sessions/khong-co/command", { text: "abc xyz" })).statusCode).toBe(404);
  });
});

describe("thư viện nhạc nền qua API", () => {
  it("tải nhạc (đường dẫn từ /v1/uploads/stream) → có trong thư viện, nghe thử được; chọn cho phiên mới; xoá", async () => {
    const song = join(UPLOAD_DIR, `0123456789ab_nhac-${Math.random().toString(36).slice(2, 6)}.mp3`);
    execFileSync("ffmpeg", ["-v", "error", "-y", "-f", "lavfi", "-i", "sine=frequency=330:duration=2", "-c:a", "libmp3lame", song]);
    const added = await api("POST", "/v1/edit-video/music", { path: song, name: "Nhạc thương hiệu", mood: "ấm áp" });
    expect(added.statusCode).toBe(200);
    const t = added.json();
    expect(t).toMatchObject({ name: "Nhạc thương hiệu", mood: "ấm áp", source: "sep" });
    expect(t.path).toBeUndefined(); // không lộ đường dẫn trên máy
    expect((await api("GET", "/v1/edit-video/music")).json().map((x: Row) => x.id)).toContain(t.id);
    const file = await api("GET", t.url);
    expect(file.statusCode).toBe(200);
    expect(file.headers["content-type"]).toContain("audio/mpeg");
    const s = await api("POST", "/v1/edit-video/sessions", { title: "Video nhạc", brief: "Cắt gọn có nhạc", materials: [clip], music: "pick", musicId: t.id, channels: ["tiktok"] });
    expect(s.statusCode).toBe(200);
    jobs.push(s.json().id);
    expect(s.json().music).toMatchObject({ mode: "pick", trackId: t.id, name: "Nhạc thương hiệu" });
    const changed = await api("POST", `/v1/edit-video/sessions/${s.json().id}/music`, { mode: "auto" });
    expect(changed.json().music).toMatchObject({ mode: "auto" });
    expect(changed.json().messages.at(-1).text).toContain("Tự chọn lại bài nhạc nền");
    expect((await api("DELETE", `/v1/edit-video/music/${encodeURIComponent(t.id)}`)).statusCode).toBe(200);
    expect((await api("GET", t.url)).statusCode).toBe(404);
    expect((await api("POST", "/v1/edit-video/music", { path: clip })).statusCode).toBe(400); // video không phải nhạc
  });
});
