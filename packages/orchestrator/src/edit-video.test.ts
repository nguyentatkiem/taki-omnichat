import { execFileSync } from "node:child_process";
import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { DEFAULT_SETTINGS, byId, closeDb, insert, openDb, q, type Row } from "@dotaka/db";
import type { TerminalRunOptions } from "@dotaka/llm-gateway";

/**
 * Edit video AI (Remotion): phiên edit theo skill, chat lệnh, phiên bản, gửi duyệt. KHÔNG chạy Claude / Remotion thật:
 * runClaudeInTerminal được thay bằng bản giả dựng 1 video thật bằng ffmpeg rồi trả kết quả đúng schema.
 */
// Mỗi test mã hoá video / nhạc thật bằng ffmpeg: khi cả bộ test chạy song song thì 5 giây mặc định không đủ.
vi.setConfig({ testTimeout: 30_000 });
const fake = vi.hoisted(() => {
  const root = `${process.env.TEMP ?? process.env.TMPDIR ?? "/tmp"}/edit-video-test-${Date.now()}`;
  process.env.VIDEO_AI_ROOT = `${root}/video-ai`;
  process.env.CUSTOM_SKILLS_DIR = `${root}/skills-custom`;
  process.env.MUSIC_DIR = `${root}/music`;
  return { root, run: vi.fn() };
});
vi.mock("@dotaka/llm-gateway", async (original) => ({
  ...(await original<Record<string, unknown>>()), effectiveProvider: () => ({ provider: "claude_cli" }), modelFor: () => "test-model", runClaudeInTerminal: fake.run,
}));
vi.mock("./skill-engine.ts", async (original) => ({ // engine của skill: không cài Python / npm thật trong test
  ...(await original<Record<string, unknown>>()), ensureSkillEngine: vi.fn(async () => join(fake.root, "bin")), skillEngineStatus: () => ({ chrome: true, python: true, uv: true, ready: true }),
}));
vi.mock("./video-ai.ts", async (original) => ({
  ...(await original<Record<string, unknown>>()), ensureVideoBins: () => join(fake.root, "bin"),
  videoAiStatus: () => ({ remotion: { installed: true }, whisper: { installed: true }, tts: { installed: true } }),
}));

const { UPLOAD_DIR, DATA_DIR } = await import("./creative.ts");
const ev = await import("./edit-video.ts");
const engine = await import("./skill-engine.ts");
const { saveCustomSkill, syncSkills } = await import("@dotaka/skills");
const music = await import("./music.ts");

let B: string;
let clip: string;
const jobs: string[] = [];
const clips: string[] = [];
const makeVideo = (path: string, secs = 2) => execFileSync("ffmpeg", ["-v", "error", "-y", "-f", "lavfi", "-i", `testsrc=duration=${secs}:size=320x568:rate=30`, "-f", "lavfi", "-i", `sine=frequency=440:duration=${secs}`, "-c:v", "libx264", "-pix_fmt", "yuv420p", "-c:a", "aac", "-shortest", path]);
const skillMd = (extra: string) => `---\nname: phong-cach-linh-mit\ndescription: Phong cách edit Linh Mít: nhịp nhanh, chữ vàng, zoom mạnh ở hook\n---\n\n# Phong cách Linh Mít\n${extra}\n`;

/** Bản giả của agent: dựng v<N>.mp4 thật và trả kết quả đúng schema (giống agent thật ghi result file). */
function fakeAgent(opts: { summary?: string } = {}) {
  fake.run.mockImplementation(async (o: TerminalRunOptions) => {
    const n = Number(/result-v(\d+)\.json$/.exec(o.resultFile)![1]);
    const out = join(o.resultFile, "..", `v${n}.mp4`);
    makeVideo(out, 1 + n);
    const tracks = JSON.parse(readFileSync(join(o.resultFile, "..", "music.json"), "utf8")) as { id: string }[];
    return { status: "done", finalPath: out, durationSec: 1 + n, summary: opts.summary ?? `Em đã dựng v${n} xong.`, changes: [`thay đổi lượt ${n}`], caption: "Caption thử #AI", script: [{ canh: 1, loi_thoai: "Xin chào" }], notes: "ok",
      music: tracks.length ? { id: tracks.at(-1)!.id, reason: "nhịp hợp video" } : null };
  });
}
const lastCall = () => fake.run.mock.calls.at(-1)![0] as TerminalRunOptions;

beforeAll(() => mkdirSync(fake.root, { recursive: true }));
beforeEach(() => {
  vi.clearAllMocks();
  rmSync(process.env.CUSTOM_SKILLS_DIR!, { recursive: true, force: true }); // skill tải lên của test trước không được lọt sang test sau
  rmSync(process.env.MUSIC_DIR!, { recursive: true, force: true });
  openDb(":memory:");
  B = insert("biz", { name: "Shop edit", settings: { ...DEFAULT_SETTINGS, llm: { provider: "sandbox" } } }).id;
  syncSkills(B, "test");
  fakeAgent();
  mkdirSync(UPLOAD_DIR, { recursive: true });
  clip = join(UPLOAD_DIR, `0123456789ab_edit-test-${Math.random().toString(36).slice(2, 8)}.mp4`);
  makeVideo(clip);
  clips.push(clip);
});
afterEach(() => closeDb());
afterAll(() => {
  for (const id of jobs) rmSync(join(DATA_DIR, "creative", id), { recursive: true, force: true });
  rmSync(fake.root, { recursive: true, force: true });
  for (const c of clips) rmSync(c, { force: true });
});

const start = (extra: Record<string, unknown> = {}) => {
  const v = ev.startEditSession(B, { title: "Video test", brief: "Cắt gọn, phụ đề vàng, mở bằng câu hook", materials: [clip], ...extra }, "test");
  jobs.push(v.id);
  return v;
};
const firstMsg = (id: string) => ev.editSessionView(B, id).messages[0].id;

describe("tạo phiên", () => {
  it("cần nguồn video; kiểu tin tức cần link; tệp ngoài thư mục tải lên bị từ chối", () => {
    expect(() => ev.startEditSession(B, { title: "x1", brief: "yêu cầu edit" }, "t")).toThrowError(/video nguồn/);
    expect(() => ev.startEditSession(B, { title: "x1", brief: "không có link", mode: "news" }, "t")).toThrowError(/link bài báo/);
    expect(() => ev.startEditSession(B, { title: "x1", brief: "yêu cầu edit", materials: [process.platform === "win32" ? "C:\\Windows\\win.ini" : "/etc/passwd"] }, "t")).toThrowError(/ngoài thư mục tải lên/);
  });
  it("Edit Video Agent bị tắt thì không tạo phiên", () => {
    insert("agent_config", { biz_id: B, agent_key: "video_editor", autonomy: "L1", enabled: 0, tools: [], token_budget_run: 1, token_budget_day: 1, limits: {} });
    expect(() => start()).toThrowError(/đang tắt/);
  });
  it("tạo job tool remotion-edit, lệnh đầu xếp hàng ở hàng đợi media với khoá video-ai", () => {
    const v = start();
    expect(v).toMatchObject({ status: "queued", mode: "video", aspect: "9:16", versions: [] });
    expect(v.messages).toHaveLength(1);
    expect(v.messages[0]).toMatchObject({ role: "user", status: "queued", version: 1 });
    const j = q.get<Row>("SELECT queue, name, lock_key, payload FROM job WHERE name = 'creative.edit'")!;
    expect(j).toMatchObject({ queue: "media", lock_key: "video-ai" });
    expect(byId<Row>("creative_job", v.id)).toMatchObject({ tool: "remotion-edit", status: "queued" });
  });
  it("không tạo được từ API tạo video Flow thường", async () => {
    const { startVideoJob } = await import("./creative.ts");
    expect(() => startVideoJob(B, { tool: "remotion-edit", title: "xx", brief: "yêu cầu edit", materials: [] }, "t")).toThrowError(/Edit video AI có trang riêng/);
  });
});

describe("skill nạp cho Edit Video Agent", () => {
  it("mặc định mọi skill đang bật trừ skill tin tức; kiểu tin tức bắt buộc có news-to-video; Sếp chọn thì chỉ nạp skill đã chọn", () => {
    const def = ev.skillsForRun(B, {});
    expect(def).toEqual(expect.arrayContaining(["remotion-best-practices", "viral-video-editor", "tro-ly-edit-video", "video-edit-ai-keynote"]));
    expect(def).not.toContain("news-to-video");
    expect(ev.skillsForRun(B, { mode: "news" })).toContain("news-to-video");
    expect(ev.skillsForRun(B, { skills: ["viral-video-editor"] })).toEqual(["viral-video-editor"]);
    q.run("UPDATE agent_skill SET enabled = 0 WHERE biz_id = ? AND agent_key = 'video_editor' AND skill_key = 'news-to-video'", B);
    expect(() => ev.skillsForRun(B, { mode: "news" })).toThrowError(/news-to-video/);
  });
  it("skill Sếp tải lên hiện trong danh sách, được nạp vào lượt chạy và đánh dấu của Sếp", async () => {
    saveCustomSkill(B, "video_editor", { files: [{ path: "SKILL.md", content: skillMd("Chữ vàng #FFD400, zoom 1.15 ở hook") }] });
    const list = ev.editorSkills(B);
    expect(list.find((s) => s.key === "phong-cach-linh-mit")).toMatchObject({ custom: true, enabled: true, version: 1 });
    const v = start();
    await ev.runEditPass(v.id, firstMsg(v.id));
    const sys = lastCall().system;
    expect(sys).toContain("Chữ vàng #FFD400");
    expect(sys).toContain('source="sếp tải lên"');
    expect(sys).not.toContain("# SKILL · news-to-video");
  });
});

describe("một lượt dựng + chat lệnh", () => {
  it("lượt đầu tạo v1, phiên chuyển sang chờ lệnh, agent trả lời trong khung chat", async () => {
    const v = start();
    await ev.runEditPass(v.id, firstMsg(v.id));
    const after = ev.editSessionView(B, v.id);
    expect(after.status).toBe("editing");
    expect(after.versions).toHaveLength(1);
    expect(after.versions[0]).toMatchObject({ n: 1, summary: "Em đã dựng v1 xong.", url: `/v1/edit-video/sessions/${v.id}/video/1` });
    expect(after.messages.map((m) => [m.role, m.status])).toEqual([["user", "done"], ["agent", "done"]]);
    expect(after.messages[1].text).toContain("Em đã dựng v1 xong.");
    expect(after.messages[1].text).toContain("• thay đổi lượt 1");
    expect(after.canCommand && after.canFinalize).toBe(true);
    expect(existsSync(ev.editVersionFile(B, v.id, 1))).toBe(true);
    expect(lastCall().prompt).toContain("Cắt gọn, phụ đề vàng");
    expect(lastCall().system).toContain(`v1.mp4`);
  });
  it("lệnh chat → v2 trên cùng phiên: prompt có lệnh mới + lịch sử, giữ phần còn lại", async () => {
    const v = start();
    await ev.runEditPass(v.id, firstMsg(v.id));
    const sent = ev.sendEditCommand(B, v.id, "Đổi chữ phụ đề sang màu đỏ và cắt bớt 3 giây đầu", "test");
    const cmd = sent.messages.at(-1)!;
    expect(cmd).toMatchObject({ role: "user", status: "queued", version: 2 });
    await ev.runEditPass(v.id, cmd.id);
    const p = lastCall();
    expect(p.prompt).toContain("LỆNH MỚI CỦA SẾP");
    expect(p.prompt).toContain("Đổi chữ phụ đề sang màu đỏ");
    expect(p.prompt).toContain("Em đã dựng v1 xong.");
    expect(p.system).toContain("SỬA TIẾP");
    expect(p.system).toContain("KHÔNG xoá, KHÔNG ghi đè");
    const after = ev.editSessionView(B, v.id);
    expect(after.versions.map((x) => x.n)).toEqual([1, 2]);
    expect(after.status).toBe("editing");
  });
  it("Sếp cập nhật skill giữa chừng → lượt sau nhận bản mới và được báo trong lời nhắc", async () => {
    saveCustomSkill(B, "video_editor", { files: [{ path: "SKILL.md", content: skillMd("Bản đầu: chữ vàng") }] });
    const v = start();
    await ev.runEditPass(v.id, firstMsg(v.id));
    expect(lastCall().system).toContain("Bản đầu: chữ vàng");
    const r = saveCustomSkill(B, "video_editor", { files: [{ path: "SKILL.md", content: skillMd("Bản hai: chữ trắng viền đen") }] });
    expect(r).toMatchObject({ action: "updated", version: 2 });
    const cmd = ev.sendEditCommand(B, v.id, "Làm lại theo phong cách mới", "test").messages.at(-1)!;
    await ev.runEditPass(v.id, cmd.id);
    const sys = lastCall().system;
    expect(sys).toContain("Bản hai: chữ trắng viền đen");
    expect(sys).not.toContain("Bản đầu: chữ vàng");
    expect(sys).toContain('"phong-cach-linh-mit" vừa được Sếp cập nhật (v1 → v2)');
    expect(ev.editSessionView(B, v.id).versions[1].skills).toContainEqual({ key: "phong-cach-linh-mit", version: 2, custom: true });
  });
  it("nhiều lệnh gõ liên tiếp được xếp hàng theo thứ tự; lệnh quá ngắn / phiên đã hủy bị từ chối", () => {
    const v = start();
    const a = ev.sendEditCommand(B, v.id, "Lệnh một", "t").messages.at(-1)!;
    const b = ev.sendEditCommand(B, v.id, "Lệnh hai", "t").messages.at(-1)!;
    expect([a.version, b.version]).toEqual([2, 3]);
    expect(q.all<Row>("SELECT id FROM job WHERE name = 'creative.edit'")).toHaveLength(3);
    expect(() => ev.sendEditCommand(B, v.id, " ", "t")).toThrowError(/Gõ lệnh/);
    ev.cancelEditSession(B, v.id, "t");
    expect(() => ev.sendEditCommand(B, v.id, "Lệnh ba", "t")).toThrowError(/đã hủy/);
  });
  it("kiểu video tin tức nạp skill news-to-video và môi trường 8 bước, file cuối đặt tên theo phiên bản", async () => {
    const v = start({ mode: "news", materials: [], brief: "https://vnexpress.net/bai-viet-1.html giọng nữ" });
    await ev.runEditPass(v.id, firstMsg(v.id));
    const sys = lastCall().system;
    expect(sys).toContain("# SKILL · news-to-video");
    expect(sys).toContain("taki-news-fetch");
    expect(sys).toContain("thay cho MỌI chỗ ghi final.mp4");
    expect(lastCall().allowedTools).toContain("WebFetch");
    expect(lastCall().allowedTools).toContain("Bash(taki-news-fetch:*)");
  });
  it("lệnh Bash cho phép gồm Remotion / ffmpeg, không có python / node / curl khi là kiểu video thường", async () => {
    const v = start();
    await ev.runEditPass(v.id, firstMsg(v.id));
    const tools = lastCall().allowedTools;
    expect(tools).toContain("Bash(npx remotion:*)");
    expect(tools).toContain("Bash(ffmpeg:*)");
    expect(tools.some((t) => /python|node|curl|rm/.test(t))).toBe(false);
    expect(tools).not.toContain("WebFetch");
  });
});

describe("lỗi và dừng", () => {
  it("lượt đầu lỗi → phiên failed; gõ lệnh lại = thử lại", async () => {
    fake.run.mockRejectedValueOnce(new Error("Claude hết hạn mức"));
    const v = start();
    await ev.runEditPass(v.id, firstMsg(v.id));
    expect(byId<Row>("creative_job", v.id)).toMatchObject({ status: "failed", error: "Claude hết hạn mức" });
    const again = ev.sendEditCommand(B, v.id, "Thử lại giúp em", "t");
    expect(again.status).toBe("queued");
    await ev.runEditPass(v.id, again.messages.at(-1)!.id);
    expect(ev.editSessionView(B, v.id)).toMatchObject({ status: "editing", error: null });
  });
  it("lượt sửa lỗi → giữ phiên và các bản cũ, vẫn gõ lệnh được", async () => {
    const v = start();
    await ev.runEditPass(v.id, firstMsg(v.id));
    fake.run.mockRejectedValueOnce(new Error("render lỗi"));
    const cmd = ev.sendEditCommand(B, v.id, "Thêm hiệu ứng lạ", "t").messages.at(-1)!;
    await ev.runEditPass(v.id, cmd.id);
    const after = ev.editSessionView(B, v.id);
    expect(after.status).toBe("editing");
    expect(after.versions.map((x) => x.n)).toEqual([1]);
    expect(after.messages.at(-1)).toMatchObject({ role: "system" });
    expect(after.messages.at(-1)!.text).toContain("render lỗi");
    expect(after.canCommand).toBe(true);
  });
  it("agent báo xong nhưng không có file video → coi là lỗi, không tin lời model", async () => {
    fake.run.mockResolvedValueOnce({ status: "done", finalPath: join(fake.root, "khong-co.mp4"), durationSec: 5, summary: "xong", changes: [], caption: "", script: [], notes: "" });
    const v = start();
    await ev.runEditPass(v.id, firstMsg(v.id));
    expect(byId<Row>("creative_job", v.id)).toMatchObject({ status: "failed" });
    expect(byId<Row>("creative_job", v.id)!.error).toMatch(/Không thấy file video v1/);
  });
  it("Dừng khi đang xếp hàng: lệnh chưa chạy bị bỏ, phiên chưa có bản nào thì hủy", () => {
    const v = start();
    const s = ev.stopEditPass(B, v.id, "t");
    expect(s.status).toBe("cancelled");
    expect(s.messages.some((m) => m.status === "failed")).toBe(true);
    expect(q.get<Row>("SELECT status FROM job WHERE name = 'creative.edit'")!.status).toBe("dead");
  });
});

describe("gửi duyệt", () => {
  it("chỉ gửi được khi đang chờ lệnh; xong thì vào hộp Duyệt với bản đã chọn và chat bị khoá", async () => {
    const v = start();
    await expect(ev.finalizeEditSession(B, v.id, undefined, "t")).rejects.toThrowError(/Đợi lượt/);
    await ev.runEditPass(v.id, firstMsg(v.id));
    const cmd = ev.sendEditCommand(B, v.id, "Bản hai nhé", "t").messages.at(-1)!;
    await expect(ev.finalizeEditSession(B, v.id, undefined, "t")).rejects.toThrowError(/Đợi lượt|đang chạy/);
    await ev.runEditPass(v.id, cmd.id);
    const done = await ev.finalizeEditSession(B, v.id, 1, "t");
    expect(done.status).toBe("done");
    expect(done.finalized).toMatchObject({ version: 1 });
    expect(done.approval).toMatchObject({ status: "pending" });
    const row = byId<Row>("creative_job", v.id)!;
    expect(row.asset_id).toBeTruthy();
    expect(byId<Row>("creative_asset", row.asset_id)!.path).toContain("v1.mp4");
    expect(() => ev.sendEditCommand(B, v.id, "Thêm nữa", "t")).toThrowError(/đã gửi duyệt/);
    await expect(ev.finalizeEditSession(B, v.id, undefined, "t")).rejects.toThrowError(/đã gửi duyệt/);
    const session = JSON.parse(readFileSync(join(row.workdir, "session.json"), "utf8"));
    expect(session.finalized.version).toBe(1);
  });
});

describe("danh sách phiên + video Flow làm nguồn", () => {
  it("liệt kê phiên mới nhất trước; video Flow đã xong hiện để chọn làm nguồn và dùng được thành phẩm", () => {
    const flow = insert("creative_job", { biz_id: B, tool: "review-do-an-vat", title: "Review bánh tráng", input: {}, status: "done", log: [], workdir: join(DATA_DIR, "creative", "x") });
    const asset = insert("creative_asset", { biz_id: B, job_id: flow.id, kind: "video", path: clip, mime: "video/mp4", duration: 2, width: 320, height: 568, size: 1, meta: {} });
    q.run("UPDATE creative_job SET asset_id = ? WHERE id = ?", asset.id, flow.id);
    expect(ev.flowVideosForEdit(B)).toEqual([expect.objectContaining({ jobId: flow.id, title: "Review bánh tráng", durationSec: 2, clips: 0 })]);
    const v = start({ materials: [], flowSources: [{ jobId: flow.id, use: "final" }] });
    expect(v.sources).toEqual([expect.objectContaining({ n: 1, name: "Review bánh tráng", origin: "flow" })]);
    expect(() => start({ materials: [], flowSources: [{ jobId: flow.id, use: "clips" }] })).toThrowError(/không còn clip/);
    expect(ev.listEditSessions(B)[0]).toMatchObject({ id: v.id, versions: 0 });
    void asset;
  });
});

describe("nhạc nền: nhạc Sếp tải lên hoặc AI tự chọn", () => {
  const makeSong = (name: string, secs = 3) => {
    const p = join(UPLOAD_DIR, `0123456789ab_${name}-${Math.random().toString(36).slice(2, 6)}.mp3`);
    execFileSync("ffmpeg", ["-v", "error", "-y", "-f", "lavfi", "-i", `sine=frequency=330:duration=${secs}`, "-c:a", "libmp3lame", p]);
    clips.push(p);
    return p;
  };
  it("thư viện: tải lên → chuyển vào data/music kèm tên + mood; tệp không phải nhạc / ngoài thư mục tải lên bị từ chối; xoá chỉ nhạc của Sếp", () => {
    const t = music.addMusic(B, { path: makeSong("soi-dong"), name: "Sôi động 1", mood: "sôi động, truyền cảm hứng" }, "t");
    expect(t).toMatchObject({ name: "Sôi động 1", mood: "sôi động, truyền cảm hứng", source: "sep", durationSec: 3 });
    expect(existsSync(t.path)).toBe(true);
    expect(music.musicLibrary().filter((x) => x.source === "sep").map((x) => x.id)).toEqual([t.id]);
    expect(() => music.addMusic(B, { path: clip }, "t")).toThrowError(/mp3, m4a hoặc wav/);
    expect(() => music.addMusic(B, { path: process.platform === "win32" ? "C:\\Windows\\win.ini" : "/etc/passwd" }, "t")).toThrowError(/ngoài thư mục tải lên/);
    expect(() => music.musicTrack("../../.env")).toThrowError(/Không thấy bài nhạc/);
    music.deleteMusic(B, t.id, "t");
    expect(existsSync(t.path)).toBe(false);
    expect(music.musicLibrary().some((x) => x.id === t.id)).toBe(false);
  });
  it("AI tự chọn: agent nhận cả thư viện (music.json + staticFile) và lời dặn ghép nhạc; bài đã chọn được ghi vào phiên bản + trả lời chat", async () => {
    const a = music.addMusic(B, { path: makeSong("nhe-nhang"), name: "Nhẹ nhàng", mood: "nhẹ nhàng" }, "t");
    const b = music.addMusic(B, { path: makeSong("manh"), name: "Mạnh", mood: "mạnh, nhanh" }, "t");
    const v = start();
    expect(v.music).toMatchObject({ mode: "auto" });
    await ev.runEditPass(v.id, firstMsg(v.id));
    const sys = lastCall().system;
    expect(sys).toContain("AI TỰ CHỌN 1 bài hợp video");
    expect(sys).toContain("ducking");
    const listed = JSON.parse(readFileSync(join(DATA_DIR, "creative", v.id, "music.json"), "utf8"));
    expect(listed.map((x: Row) => x.id).sort()).toEqual([a.id, b.id].sort());
    expect(existsSync(join(process.env.VIDEO_AI_ROOT!, "remotion-news", "public", listed[0].staticFile))).toBe(true);
    const after = ev.editSessionView(B, v.id);
    expect(after.versions[0].music).toMatchObject({ id: listed.at(-1).id, reason: "nhịp hợp video" });
    expect(after.messages.at(-1)!.text).toContain("♪ Nhạc nền:");
    // lượt sửa sau giữ bài đã chọn
    const cmd = ev.sendEditCommand(B, v.id, "Phụ đề to hơn", "t").messages.at(-1)!;
    await ev.runEditPass(v.id, cmd.id);
    expect(lastCall().system).toContain("GIỮ NGUYÊN bài này");
  });
  it("Sếp chọn đúng 1 bài: agent chỉ nhận bài đó và bắt buộc dùng; chọn mà thiếu bài / bài lạ bị từ chối", async () => {
    music.addMusic(B, { path: makeSong("khac"), name: "Bài khác" }, "t");
    const mine = music.addMusic(B, { path: makeSong("cua-sep"), name: "Nhạc thương hiệu", mood: "ấm áp" }, "t");
    expect(() => start({ music: "pick" })).toThrowError(/Chọn bài nhạc nền/);
    expect(() => start({ music: "pick", musicId: "khong-co.mp3" })).toThrowError(/Không thấy bài nhạc/);
    const v = start({ music: "pick", musicId: mine.id });
    expect(v.music).toMatchObject({ mode: "pick", trackId: mine.id, name: "Nhạc thương hiệu" });
    await ev.runEditPass(v.id, firstMsg(v.id));
    expect(lastCall().system).toContain("Sếp chỉ định bài “Nhạc thương hiệu”");
    expect(lastCall().system).toContain("BẮT BUỘC dùng đúng bài này");
    const listed = JSON.parse(readFileSync(join(DATA_DIR, "creative", v.id, "music.json"), "utf8"));
    expect(listed.map((x: Row) => x.id)).toEqual([mine.id]);
    expect(ev.editSessionView(B, v.id).versions[0].music).toMatchObject({ id: mine.id, name: "Nhạc thương hiệu" });
  });
  it("không nhạc / thư viện trống: agent được dặn không thêm nhạc", async () => {
    const v = start({ music: "none" });
    await ev.runEditPass(v.id, firstMsg(v.id));
    expect(lastCall().system).toContain("KHÔNG dùng nhạc nền");
    const w = start();
    await ev.runEditPass(w.id, firstMsg(w.id));
    expect(lastCall().system).toContain("thư viện nhạc đang trống");
    expect(ev.editSessionView(B, w.id).versions[0].music).toBeNull();
  });
  it("đổi nhạc giữa phiên: lưu cài đặt mới + tự xếp 1 lượt sửa; lượt đó dựng với bài mới", async () => {
    const t = music.addMusic(B, { path: makeSong("moi"), name: "Bài mới" }, "t");
    const v = start({ music: "none" });
    await ev.runEditPass(v.id, firstMsg(v.id));
    const after = ev.setEditMusic(B, v.id, { mode: "pick", trackId: t.id }, "t");
    expect(after.music).toMatchObject({ mode: "pick", trackId: t.id, name: "Bài mới" });
    const cmd = after.messages.at(-1)!;
    expect(cmd).toMatchObject({ role: "user", status: "queued" });
    expect(cmd.text).toContain("Đổi nhạc nền sang bài “Bài mới”");
    await ev.runEditPass(v.id, cmd.id);
    expect(lastCall().system).toContain("Sếp chỉ định bài “Bài mới”");
    expect(ev.editSessionView(B, v.id).versions[1].music).toMatchObject({ id: t.id });
    expect(ev.setEditMusic(B, v.id, { mode: "none" }, "t").messages.at(-1)!.text).toContain("Bỏ nhạc nền");
  });
});

describe("skill dung-video-tho + HyperFrames + duyệt bảng cắt", () => {
  it("skill lọc theo công cụ dựng: HyperFrames nạp dung-video-tho, bỏ skill chỉ dành cho Remotion; skill phong cách chung nạp cho cả hai", () => {
    const hf = ev.skillsForRun(B, { renderer: "hyperframes" });
    expect(hf).toContain("dung-video-tho");
    expect(hf).not.toContain("remotion-best-practices");
    expect(hf).not.toContain("news-to-video");
    expect(hf).toContain("viral-video-editor");
    const rm = ev.skillsForRun(B, { renderer: "remotion" });
    expect(rm).toContain("remotion-best-practices");
    expect(rm).not.toContain("dung-video-tho");
    expect(ev.editorSkills(B).find((x) => x.key === "dung-video-tho")).toMatchObject({ renderer: "hyperframes", enabled: true });
  });

  it("phiên HyperFrames: lượt đầu chỉ lập bảng cắt → vào khung chat chờ duyệt; Sếp “ok” → dựng v1 theo bảng", async () => {
    const v = start({ renderer: "hyperframes" });
    expect(v).toMatchObject({ renderer: "hyperframes", approvePlan: true, plan: { status: "pending" } });
    const workdir = join(DATA_DIR, "creative", v.id);
    fake.run.mockImplementationOnce(async (o: TerminalRunOptions) => {
      writeFileSync(join(workdir, "KE-HOACH.md"), "# Bảng cắt\nHook: Váy không cần là\n| 1 | c01 | 0 | 2 | 0 | cắt | Váy không cần là |");
      return { status: "plan", finalPath: "", durationSec: 25, summary: "Em đã lập bảng cắt 25 giây, hook “Váy không cần là”.", changes: [], caption: "", script: [], notes: "", music: null };
    });
    await ev.runEditPass(v.id, firstMsg(v.id));
    const c = lastCall();
    expect(c.system).toContain("HYPERFRAMES");
    expect(c.system).toContain("# SKILL · dung-video-tho");
    expect(c.system).toContain("LƯỢT NÀY CHỈ LẬP BẢNG CẮT");
    expect(c.system).toContain("node \"<thư mục skill>/scripts/soi-nguon.mjs\" = taki-dvt-soi");
    expect(c.system).not.toContain("# SKILL · remotion-best-practices");
    expect(c.allowedTools).toContain("Bash(npx --yes hyperframes@0.8.168:*)");
    expect(c.allowedTools).toContain("Bash(taki-dvt-kiem-video:*)");
    expect(c.allowedTools.some((t) => /remotion|node:|python/.test(t))).toBe(false);
    expect(c.addDirs.some((d) => /remotion-news/.test(d))).toBe(false);
    expect(existsSync(join(workdir, "nguon", "c01.mp4"))).toBe(true);
    let s = ev.editSessionView(B, v.id);
    expect(s).toMatchObject({ status: "editing", awaitingPlan: true, canFinalize: false, versions: [] });
    expect(s.plan).toMatchObject({ status: "shown" });
    expect(s.plan!.text).toContain("Váy không cần là");
    expect(s.messages.at(-1)!.text).toContain("gõ “ok”");

    // Sếp duyệt bảng cắt bằng ô chat → lượt dựng theo bảng, ra v1
    fake.run.mockImplementationOnce(async (o: TerminalRunOptions) => {
      mkdirSync(join(workdir, "dung"), { recursive: true });
      writeFileSync(join(workdir, "dung", "index.html"), "<html>v1</html>");
      const out = join(workdir, "v1.mp4");
      makeVideo(out, 2);
      return { status: "done", finalPath: out, durationSec: 2, summary: "Em đã dựng v1 theo bảng cắt.", changes: [], caption: "", script: [], notes: "", music: null };
    });
    const ok = ev.sendEditCommand(B, v.id, "ok, dựng theo bảng cắt", "t").messages.at(-1)!;
    expect(ok.version).toBe(1);
    await ev.runEditPass(v.id, ok.id);
    expect(lastCall().system).toContain("Sếp đã xem bảng cắt");
    expect(lastCall().prompt).toContain("phản hồi bảng cắt");
    expect(lastCall().prompt).toContain("ok, dựng theo bảng cắt");
    s = ev.editSessionView(B, v.id);
    expect(s).toMatchObject({ status: "editing", awaitingPlan: false, canFinalize: true });
    expect(s.plan).toMatchObject({ status: "approved" });
    expect(s.versions.map((x) => x.n)).toEqual([1]);
    expect(existsSync(join(workdir, "code", "v1", "index.html"))).toBe(true); // bản chụp HTML để quay lại được

    // lệnh sửa tiếp: không lập bảng nữa, sửa dung/index.html
    const fix = ev.sendEditCommand(B, v.id, "Chữ hook to hơn", "t").messages.at(-1)!;
    await ev.runEditPass(v.id, fix.id);
    expect(lastCall().system).not.toContain("LƯỢT NÀY CHỈ LẬP BẢNG CẮT");
    expect(lastCall().system).toContain("chỉ sửa");
    expect(ev.editSessionView(B, v.id).versions.map((x) => x.n)).toEqual([1, 2]);
  });

  it("tắt duyệt bảng cắt: HyperFrames dựng thẳng v1; nhạc nền đặt trong thư mục phiên (không qua project Remotion)", async () => {
    const t = music.addMusic(B, { path: (() => { const p = join(UPLOAD_DIR, `0123456789ab_hf-${Math.random().toString(36).slice(2, 6)}.mp3`); execFileSync("ffmpeg", ["-v", "error", "-y", "-f", "lavfi", "-i", "sine=frequency=330:duration=2", "-c:a", "libmp3lame", p]); clips.push(p); return p; })(), name: "Nhạc HF" }, "t");
    const v = start({ renderer: "hyperframes", approvePlan: false, music: "pick", musicId: t.id });
    expect(v).toMatchObject({ approvePlan: false, plan: null });
    await ev.runEditPass(v.id, firstMsg(v.id));
    expect(lastCall().system).not.toContain("LƯỢT NÀY CHỈ LẬP BẢNG CẮT");
    expect(lastCall().system).toContain("<audio id=\"nhac\">");
    const listed = JSON.parse(readFileSync(join(DATA_DIR, "creative", v.id, "music.json"), "utf8"));
    expect(listed[0].staticFile).toBe(join(DATA_DIR, "creative", v.id, "nhac", t.id));
    expect(existsSync(listed[0].staticFile)).toBe(true);
    expect(ev.editSessionView(B, v.id).versions).toHaveLength(1);
  });

  it("video tin tức luôn dùng Remotion và không có bước duyệt bảng cắt", () => {
    const v = start({ mode: "news", materials: [], brief: "https://vnexpress.net/bai-viet-2.html", renderer: "hyperframes", approvePlan: true });
    expect(v).toMatchObject({ renderer: "remotion", approvePlan: false, plan: null });
  });
});

describe("engine riêng của skill (render.mjs + engine/)", () => {
  /** Skill có bộ dựng riêng, như video-edit-ai-hype-cam: SKILL.md + scripts/render.mjs + engine/index.html (+ thư viện npm đã cài). */
  const engineSkill = (slug: string) => {
    const d = join(process.env.CUSTOM_SKILLS_DIR!, "video_editor", slug);
    for (const [f, body] of [["SKILL.md", `---\nname: ${slug}\ndescription: Dựng video kiểu ${slug} bằng engine HTML riêng\n---\n\n# ${slug}\nnode scripts/render.mjs timeline.json final.mp4`],
      ["scripts/render.mjs", "// render"], ["engine/index.html", "<html></html>"], ["references/style.md", "chữ cam"], ["scripts/node_modules/puppeteer-core/README.md", "không phải tài liệu skill"]] as const) {
      mkdirSync(join(d, f, ".."), { recursive: true });
      writeFileSync(join(d, f), body);
    }
    return d;
  };

  it("skill có engine riêng chỉ nạp cho phiên engine, đúng 1 skill; skill phong cách chung không lẫn vào", () => {
    engineSkill("hype-cam");
    engineSkill("tutorial-bubble");
    const list = ev.editorSkills(B);
    expect(list.find((x) => x.key === "hype-cam")).toMatchObject({ renderer: "engine", custom: true, refs: 1 }); // node_modules không tính là tài liệu
    expect(ev.skillsForRun(B, { renderer: "remotion" })).not.toContain("hype-cam");
    expect(ev.skillsForRun(B, { renderer: "hyperframes" })).not.toContain("hype-cam");
    expect(ev.skillsForRun(B, { renderer: "engine", skills: ["hype-cam", "viral-video-editor"] })).toEqual(["hype-cam"]);
    expect(() => ev.skillsForRun(B, { renderer: "engine" })).toThrowError(/đúng 1 skill/);
    // tắt hết skill engine khác (kể cả bản đóng gói sẵn trong assets/claude/skills), chỉ còn hype-cam
    q.run("UPDATE agent_skill SET enabled = 0 WHERE biz_id = ? AND skill_key <> 'hype-cam'", B);
    expect(ev.skillsForRun(B, { renderer: "engine" })).toEqual(["hype-cam"]);
    q.run("UPDATE agent_skill SET enabled = 0 WHERE biz_id = ? AND skill_key = 'hype-cam'", B);
    expect(() => start({ renderer: "engine" })).toThrowError(/Chưa có skill nào có engine riêng/);
  });

  it("phiên engine: cài engine, chỉ cho lệnh tắt taki-skill + ffmpeg, nguồn ở thư mục phiên, chụp timeline.json theo phiên bản", async () => {
    const dir = engineSkill("hype-cam");
    engineSkill("tutorial-bubble");
    const v = start({ renderer: "engine", skills: ["hype-cam"], aspect: "16:9" });
    expect(v).toMatchObject({ renderer: "engine", approvePlan: false });
    const workdir = join(DATA_DIR, "creative", v.id);
    fake.run.mockImplementationOnce(async () => {
      writeFileSync(join(workdir, "du-an", "timeline.json"), JSON.stringify({ width: 1920, height: 1080 }));
      const out = join(workdir, "v1.mp4");
      makeVideo(out, 2);
      return { status: "done", finalPath: out, durationSec: 2, summary: "Em đã dựng v1 bằng engine của skill.", changes: [], caption: "", script: [], notes: "", music: null };
    });
    await ev.runEditPass(v.id, firstMsg(v.id));
    expect(engine.ensureSkillEngine).toHaveBeenCalledWith([dir], expect.any(Function), expect.anything());
    const c = lastCall();
    expect(c.system).toContain('ENGINE CỦA SKILL "hype-cam"');
    expect(c.system).toContain("# SKILL · hype-cam");
    expect(c.system).not.toContain("# SKILL · tutorial-bubble");
    expect(c.system).not.toContain("# SKILL · viral-video-editor");
    expect(c.system).toContain(`taki-skill hype-cam render.mjs timeline.json "${join(workdir, "v1.mp4")}"`);
    expect(c.system).toContain("1920x1080");
    expect(c.allowedTools).toContain("Bash(taki-skill:*)");
    expect(c.allowedTools.some((t) => /remotion|hyperframes|node:|python|curl/.test(t))).toBe(false);
    expect(c.addDirs).toContain(dir);
    expect(c.disallowedTools).toEqual(expect.arrayContaining([`Edit(/${dir}/**)`, `Write(/${dir}/**)`])); // skill chỉ đọc
    expect(c.system).toContain("CHỈ ĐỌC");
    expect(c.addDirs.some((d) => /remotion-news/.test(d))).toBe(false);
    expect(existsSync(join(workdir, "nguon", "c01.mp4"))).toBe(true);
    expect(existsSync(join(workdir, "code", "v1", "timeline.json"))).toBe(true);
    expect(ev.editSessionView(B, v.id).versions.map((x) => x.n)).toEqual([1]);

    const fix = ev.sendEditCommand(B, v.id, "Chữ hero to hơn", "t").messages.at(-1)!;
    await ev.runEditPass(v.id, fix.id);
    expect(lastCall().system).toContain("du-an/timeline.json");
    expect(ev.editSessionView(B, v.id).versions.map((x) => x.n)).toEqual([1, 2]);
  });
});

describe("video repo / tool AI (taki-reel)", () => {
  it("không cần video nguồn; dựng bằng taki-reel với skill reel, không duyệt bảng cắt, không nạp skill phong cách Remotion/HyperFrames", async () => {
    const v = start({ mode: "repo", materials: [], brief: "https://github.com/thedotmack/claude-mem nhấn mạnh cài 1 lệnh", renderer: "hyperframes", approvePlan: true, aspect: "16:9" });
    expect(v).toMatchObject({ mode: "repo", renderer: "reel", approvePlan: false, plan: null, sources: [], aspect: "9:16" });
    await ev.runEditPass(v.id, firstMsg(v.id));
    const c = lastCall();
    expect(c.system).toContain("TAKI-REEL");
    expect(c.system).toContain("# SKILL · video-edit-reel-repo");
    expect(c.system).not.toContain("# SKILL · viral-video-editor");
    expect(c.system).not.toContain("# SKILL · dung-video-tho");
    expect(c.system).toContain("KHÔNG có video nguồn");
    expect(c.system).toContain(join("references", "kich-ban.md"));
    expect(c.system).toContain("--music");
    expect(c.system).toContain("timeout 600000");
    expect(c.allowedTools).toContain("Bash(taki-reel:*)");
    expect(c.allowedTools).toContain("Bash(ffmpeg:*)");
    expect(c.allowedTools.some((t) => /remotion|hyperframes|node:|python|curl/.test(t))).toBe(false);
    expect(c.addDirs.some((d) => /remotion-news/.test(d))).toBe(false);
    expect(ev.editSessionView(B, v.id)).toMatchObject({ status: "editing", renderer: "reel", versions: [{ n: 1 }] });
  });

  it("nhận đúng payload trang Edit video gửi (renderer \"reel\"); \"reel\" cho phiên không phải repo thì báo lỗi", () => {
    expect(start({ mode: "repo", materials: [], brief: "https://github.com/a/b", renderer: "reel", approvePlan: false })).toMatchObject({ mode: "repo", renderer: "reel" });
    expect(() => start({ mode: "video", renderer: "reel" })).toThrowError(/taki-reel chỉ dựng phiên kiểu Repo/);
  });

  describe("người dẫn @me tự tạo trên Google Flow", () => {
    const script = { format: "repo", topic: "t", title: "t", caption: "c", hashtags: ["#AI"], presenter: false, scenes: [
      { type: "hook", headline: "1 REPO", narration: "Có một repo GitHub cho AI tự mở trình duyệt thay bạn." },
      { type: "cta", keyword: "BROWSER", narration: "Bình luận chữ browser, tôi gửi link repo nhé." },
    ] };
    /** Agent giả ghi script.json (bản giọng máy) cạnh v<N>.mp4 như agent thật. */
    const agentWithScript = () => fake.run.mockImplementation(async (o: TerminalRunOptions) => {
      const dir = join(o.resultFile, "..");
      const n = Number(/result-v(\d+)\.json$/.exec(o.resultFile)![1]);
      writeFileSync(join(dir, "script.json"), JSON.stringify(script));
      makeVideo(join(dir, `v${n}.mp4`), 2);
      return { status: "done", finalPath: join(dir, `v${n}.mp4`), durationSec: 2, summary: `v${n}`, changes: [], caption: "c", script: [{ canh: 1, loi_thoai: "x" }], notes: "", music: null };
    });
    const creativeOn = () => insert("agent_config", { biz_id: B, agent_key: "creative", autonomy: "L1", enabled: 1, tools: [], token_budget_run: 1, token_budget_day: 1, limits: {} });

    it("chỉ cho phiên Repo chưa có clip; agent được dặn KHÔNG tự tạo clip, hệ thống sẽ tạo", async () => {
      expect(() => start({ mode: "video", presenter: "me" })).toThrowError(/Người dẫn @me chỉ dùng cho phiên kiểu Repo/);
      expect(() => start({ mode: "repo", presenter: "me" })).toThrowError(/Đã có clip người dẫn/);
      const v = start({ mode: "repo", materials: [], brief: "https://github.com/browser-use/browser-use", presenter: "me" });
      expect(v).toMatchObject({ presenter: "me", presenterJob: null });
      agentWithScript();
      creativeOn();
      await ev.runEditPass(v.id, firstMsg(v.id));
      expect(lastCall().system).toContain("HỆ THỐNG tự tạo clip @me");
      expect(lastCall().system).not.toContain("summary kèm prompt Flow @me");
    });

    it("bản giọng máy xong → tự xuất prompt @me + tạo job Flow \"nguoi-dan-me\"; job xong → clip vào phiên + tự gửi lệnh dựng bản có người dẫn", async () => {
      creativeOn();
      agentWithScript();
      const v = start({ mode: "repo", materials: [], brief: "https://github.com/browser-use/browser-use", presenter: "me" });
      await ev.runEditPass(v.id, firstMsg(v.id));
      const view = ev.editSessionView(B, v.id);
      expect(view.presenterJob).toMatchObject({ status: "running", scenes: 2 });
      expect(view.messages.at(-1)).toMatchObject({ role: "system" });
      expect(view.messages.at(-1)!.text).toMatch(/Đang tạo 2 clip người dẫn @me/);
      const flow = byId<Row>("creative_job", view.presenterJob!.jobId)!;
      jobs.push(flow.id as string);
      expect(flow).toMatchObject({ tool: "nguoi-dan-me", status: "queued" });
      expect((flow.input as Row).editSessionId).toBe(v.id);
      expect((flow.input as Row).brief).toMatch(/^Tạo 2 clip người dẫn[\s\S]*\n1\. @me [^\n]*giọng Hà Nội[^\n]*"Có một repo GitHub cho AI tự mở trình duyệt thay bạn\."\n2\. @me /);
      expect(q.get<Row>("SELECT COUNT(*) AS n FROM job WHERE name = 'creative.flow'")!.n).toBe(1);

      // Agent Flow lưu 2 clip → hệ thống giao cho phiên, không ghép, không tạo thẻ duyệt
      const fdir = flow.workdir as string;
      makeVideo(join(fdir, "clips", "scene_01.mp4"), 2);
      makeVideo(join(fdir, "clips", "scene_02.mp4"), 2);
      const { completeVideoJob } = await import("./creative.ts");
      await completeVideoJob(flow.id as string, { status: "done", finalPath: "", durationSec: 0, scenes: 2, redoneScenes: [], script: [{ canh: 1, loi_thoai: "a" }, { canh: 2, loi_thoai: "b" }], caption: "", notes: "" });
      expect(byId<Row>("creative_job", flow.id as string)).toMatchObject({ status: "done" });
      expect(existsSync(join(fdir, "final.mp4"))).toBe(false);
      expect(q.get<Row>("SELECT COUNT(*) AS n FROM approval WHERE subject_id = ?", flow.id)!.n).toBe(0);
      const after = ev.editSessionView(B, v.id);
      expect(after.sources.map((x) => x.name)).toEqual(["Người dẫn @me · cảnh 1", "Người dẫn @me · cảnh 2"]);
      expect(after.presenterJob).toMatchObject({ status: "done", scenes: 2 });
      const cmd = after.messages.filter((m) => m.role === "user").at(-1)!;
      expect(cmd).toMatchObject({ status: "queued", version: 2 });
      expect(cmd.text).toContain('"presenter": true');
      expect(cmd.text).toContain("taki-reel clips");

      // lượt dựng tiếp: clip nằm ở nguon/, agent được dặn làm video người dẫn
      await ev.runEditPass(v.id, cmd.id);
      expect(existsSync(join(DATA_DIR, "creative", v.id, "nguon", "c02.mp4"))).toBe(true);
      expect(lastCall().system).toContain("CLIP NGƯỜI DẪN");
    });

    it("job Flow bị chặn (tài khoản chưa có hình đại diện Me) → báo trong khung chat, phiên giữ bản giọng máy", async () => {
      creativeOn();
      agentWithScript();
      const v = start({ mode: "repo", materials: [], brief: "https://github.com/a/b", presenter: "me" });
      await ev.runEditPass(v.id, firstMsg(v.id));
      const flowId = ev.editSessionView(B, v.id).presenterJob!.jobId;
      jobs.push(flowId);
      const { completeVideoJob } = await import("./creative.ts");
      await completeVideoJob(flowId, { status: "blocked", finalPath: "", durationSec: 0, scenes: 2, redoneScenes: [], script: [], caption: "", notes: "NO_AVATAR: tài khoản x@y chưa có hình đại diện" });
      const view = ev.editSessionView(B, v.id);
      expect(view.presenterJob).toMatchObject({ status: "failed" });
      expect(view.messages.at(-1)!.text).toMatch(/Chưa tạo được clip người dẫn @me[\s\S]*hình đại diện \"Me\"/);
      expect(view).toMatchObject({ status: "editing", versions: [{ n: 1 }] });
      expect(byId<Row>("creative_job", flowId)).toMatchObject({ status: "blocked" });
    });

    it("không xuất được prompt (agent chưa viết script.json) → báo trong khung chat, không tạo job Flow", async () => {
      creativeOn();
      const v = start({ mode: "repo", materials: [], brief: "https://github.com/a/b", presenter: "me" });
      await ev.runEditPass(v.id, firstMsg(v.id)); // agent giả mặc định không ghi script.json
      const view = ev.editSessionView(B, v.id);
      expect(view.presenterJob).toBeNull();
      expect(view.messages.at(-1)!.text).toMatch(/Chưa tự tạo được clip người dẫn @me/);
      expect(q.get<Row>("SELECT COUNT(*) AS n FROM creative_job WHERE tool = 'nguoi-dan-me'")!.n).toBe(0);
    });

    it("brief cho agent Flow: đánh số, giữ nguyên văn từng prompt", () => {
      expect(ev.presenterBrief(['@me nói: "A."', '@me nói: "B."'])).toBe('Tạo 2 clip người dẫn (hình đại diện "Me"), mỗi dòng dưới đây là 1 cảnh = 1 clip, dùng NGUYÊN VĂN, đúng thứ tự:\n1. @me nói: "A."\n2. @me nói: "B."');
    });
  });

  it("có clip người dẫn: clip đặt sẵn ở nguon/, agent được dặn làm video người dẫn + taki-reel clips", async () => {
    const v = start({ mode: "repo", brief: "https://github.com/a/b có anh Kiểm dẫn" });
    await ev.runEditPass(v.id, firstMsg(v.id));
    const workdir = join(DATA_DIR, "creative", v.id);
    expect(existsSync(join(workdir, "nguon", "c01.mp4"))).toBe(true);
    expect(lastCall().system).toContain("CLIP NGƯỜI DẪN");
    expect(lastCall().system).toContain(`taki-reel clips "${workdir}"`);
  });

  it("trang web gửi renderer \"reel\" cho phiên repo: API nhận, không báo Dữ liệu không hợp lệ", () => {
    expect(start({ mode: "repo", materials: [], brief: "https://github.com/a/b giới thiệu", renderer: "reel" })).toMatchObject({ mode: "repo", renderer: "reel" });
  });

  it("skill reel chỉ cho phiên repo và đánh dấu công cụ dựng taki-reel; tắt skill thì không tạo được phiên repo", () => {
    expect(ev.skillsForRun(B, { mode: "repo" })).toEqual(["video-edit-reel-repo"]);
    expect(ev.skillsForRun(B, {})).not.toContain("video-edit-reel-repo");
    expect(ev.skillsForRun(B, { renderer: "hyperframes" })).not.toContain("video-edit-reel-repo");
    expect(ev.skillsForRun(B, { skills: ["video-edit-reel-repo", "viral-video-editor"] })).toEqual(["viral-video-editor"]);
    expect(ev.editorSkills(B).find((x) => x.key === "video-edit-reel-repo")).toMatchObject({ renderer: "reel", repoOnly: true, newsOnly: false, enabled: true });
    q.run("UPDATE agent_skill SET enabled = 0 WHERE biz_id = ? AND skill_key = 'video-edit-reel-repo'", B);
    expect(() => start({ mode: "repo", materials: [], brief: "https://github.com/a/b" })).toThrowError(/video-edit-reel-repo/);
  });
});
