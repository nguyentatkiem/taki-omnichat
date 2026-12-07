import { execFile, execFileSync } from "node:child_process";
import { promisify } from "node:util";
import { copyFileSync, cpSync, existsSync, linkSync, mkdirSync, readFileSync, readdirSync, renameSync, rmSync, statSync, writeFileSync } from "node:fs";
import { basename, delimiter, dirname, extname, join } from "node:path";
import { randomUUID } from "node:crypto";
import { z } from "zod";
import { audit, byId, emit, insert, q, update, type Row } from "@dotaka/db";
import { agentAlive, effectiveProvider, followClaudeRun, modelFor, runClaudeInTerminal } from "@dotaka/llm-gateway";
import { UPLOADABLE_AGENTS, VIDEO_EDITOR_AGENT, agentPlaybook, isCustomSkillPath, refreshCustomSkills } from "@dotaka/skills";
import { AppError, logger, nowIso } from "@dotaka/shared";
import { enqueue } from "./queue.ts";
import { CreativeInput, DATA_DIR, FlowResult, assertMediaInputPath, completeVideoJob, logFlusher, newsEnvironment, notifyDesktop, probeVideo, runningVideoJobs, savedClips, startVideoJob } from "./creative.ts";
import { DVT_COMMANDS, REEL_BIN, REMOTION_NEWS, ensureVideoBins, stockKeyEnv, videoAiStatus } from "./video-ai.ts";
import { SKILL_CMD, ensureSkillEngine, isEngineSkillDir, skillEngineStatus } from "./skill-engine.ts";
import { musicLibrary, musicTrack, type MusicTrack } from "./music.ts";

/**
 * EDIT VIDEO AI — tách riêng khỏi Sản xuất video Flow. Edit Video Agent (Claude CLI) viết CODE REMOTION để edit video từ nguồn của Sếp
 * (video tải lên) hoặc từ video Flow đã tạo, theo các SKILL EDIT trong mục Skill (skill có sẵn + skill Sếp tải lên — đọc lại từ DB ở
 * MỖI lượt chạy nên Sếp cập nhật skill là lượt sau dùng ngay bản mới).
 *
 * Một "phiên edit" = 1 creative_job (tool "remotion-edit") + data/creative/<job>/session.json:
 *   - lượt đầu = yêu cầu edit ban đầu → v1;  mỗi LỆNH Sếp gõ ở ô chat = 1 lượt sửa tiếp trên cùng project Remotion → v2, v3…
 *   - Sếp xem từng phiên bản, quay lại bản cũ, khi ưng ý bấm "Gửi duyệt" → completeVideoJob (Review + hộp Duyệt + đăng nháp).
 * Job status của phiên: queued (chờ lượt đầu) → running (đang có lượt chạy) ⇄ editing (chờ lệnh) → done (đã gửi duyệt) | failed | cancelled.
 */
export const EDIT_TOOL = "remotion-edit";
/** Skill dựng video tin tức: chỉ nạp cho phiên kiểu "link bài báo". */
export const NEWS_SKILL = "news-to-video";
/** Skill reel chia sẻ repo GitHub / tool AI / gói câu lệnh: chỉ nạp cho phiên kiểu "repo" (dựng bằng lệnh taki-reel của gói @dotaka/reel). */
export const REEL_SKILL = "video-edit-reel-repo";
/**
 * Công cụ dựng của phiên: Remotion (React, project cài sẵn bằng pnpm video-ai:install) hoặc HyperFrames (HTML → MP4, chỉ cần Node ≥ 22 +
 * FFmpeg, gói tải qua npx lần đầu) hoặc ENGINE CỦA SKILL (skill mang bộ dựng riêng scripts/render.mjs + engine/ — xem skill-engine.ts; phiên dùng
 * đúng 1 skill đó). Skill viết riêng cho 1 công cụ chỉ nạp khi phiên dùng công cụ đó; skill phong cách chung nạp cho Remotion và HyperFrames.
 */
export type EditRenderer = "remotion" | "hyperframes" | "engine" | "reel";
export const HYPERFRAMES = "hyperframes@0.8.168";
const REMOTION_ONLY = new Set(["remotion-best-practices", NEWS_SKILL]);
let ffmpegOk: boolean | null = null;
/** HyperFrames dựng được trên máy này chưa (Node ≥ 22 + FFmpeg; gói HyperFrames tự tải qua npx ở lượt đầu, cần mạng). */
export function hyperframesStatus() {
  if (ffmpegOk === null) { try { execFileSync("ffmpeg", ["-version"], { stdio: "ignore", timeout: 15_000 }); ffmpegOk = true; } catch { ffmpegOk = false; } }
  const node = Number(process.versions.node.split(".")[0]) >= 22;
  return { node, ffmpeg: ffmpegOk, ready: node && ffmpegOk, version: HYPERFRAMES };
}
const RUN_DIR = join(DATA_DIR, "creative");
const MEDIA_RE = /\.(mp4|mov|m4v|webm|mkv|avi|mp3|m4a|wav)$/i;
export const EDIT_ASPECTS = { "9:16": [1080, 1920], "1:1": [1080, 1080], "16:9": [1920, 1080] } as const;
export type EditAspect = keyof typeof EDIT_ASPECTS;

// ---------------------------------------------------------------- trạng thái phiên (session.json)
export type EditMessage = { id: string; role: "user" | "agent" | "system"; text: string; at: string; status?: "queued" | "running" | "done" | "failed"; /** phiên bản lượt này tạo / sẽ tạo */ version?: number };
export type EditSource = { n: number; name: string; path: string; origin: "upload" | "flow"; flowJobId?: string; durationSec: number; width: number | null; height: number | null; hasAudio: boolean; /** staticFile() trong project Remotion */ staticPath: string };
export type EditVersion = {
  n: number; file: string; at: string; command: string; summary: string; changes: string[]; durationSec: number; width: number | null; height: number | null;
  caption: string; script: { canh: number; loi_thoai: string }[]; notes: string; skills: { key: string; version: number; custom: boolean }[];
  /** Bài nhạc nền bản này dùng (null = không nhạc). */ music?: { id: string; name: string; reason?: string } | null;
};
/** Nhạc nền của phiên: AI tự chọn trong thư viện / đúng 1 bài Sếp chọn (tải lên hoặc từ thư viện) / không nhạc. Đổi được giữa phiên. */
export type EditMusic = { mode: "auto" | "none" | "pick"; trackId?: string };
export type EditSession = { slug: string; comp: string; mode: "video" | "news" | "repo"; sources: EditSource[]; messages: EditMessage[]; versions: EditVersion[]; finalized?: { version: number; at: string }; music?: EditMusic;
  /** Công cụ dựng (phiên cũ không có = remotion). */ renderer?: EditRenderer;
  /** Lượt đầu chỉ lập BẢNG CẮT (KE-HOACH.md) gửi Sếp duyệt trong khung chat, Sếp "ok" / sửa rồi mới dựng. */ approvePlan?: boolean;
  /** Phiên Repo có người dẫn @me: dựng xong bản giọng máy thì hệ thống tự tạo clip @me trên Flow (job "nguoi-dan-me") rồi tự dựng lại. */
  presenter?: "me";
  presenterJob?: { jobId: string; status: "running" | "done" | "failed"; at: string; scenes?: number; error?: string };
  plan?: { status: "pending" | "shown" | "approved"; text?: string; at?: string };
};

export const sessionFile = (workdir: string) => join(workdir, "session.json");
export function readSession(workdir: string | null | undefined): EditSession | null {
  if (!workdir) return null;
  try { return JSON.parse(readFileSync(sessionFile(workdir), "utf8")) as EditSession; } catch { return null; }
}
function writeSession(workdir: string, s: EditSession) {
  const f = sessionFile(workdir);
  writeFileSync(`${f}.tmp`, JSON.stringify(s, null, 1));
  renameSync(`${f}.tmp`, f);
}
/** Đọc → sửa → ghi trong một nhịp đồng bộ (máy chủ 1 tiến trình): lệnh chat và lượt chạy nền không ghi đè nhau. */
function mutate<T>(workdir: string, fn: (s: EditSession) => T): T {
  const s = readSession(workdir);
  if (!s) throw new AppError("NO_SESSION", "Phiên edit không còn dữ liệu (session.json)", 404);
  const r = fn(s);
  writeSession(workdir, s);
  return r;
}

const short = (id: string) => String(id).replace(/-/g, "").slice(-8);
const MSG_TEXT = (t: string) => t.replace(/\r/g, "").trim();

// ---------------------------------------------------------------- skill của Edit Video Agent
export type EditorSkill = { key: string; name: string; description: string; version: number; size: number; enabled: boolean; custom: boolean; newsOnly: boolean; repoOnly: boolean; refs: number; group: string | null; /** skill chỉ cho 1 công cụ dựng; null = dùng chung */ renderer: EditRenderer | null };
/** Skill gắn với Edit Video Agent (có sẵn + Sếp tải lên), kể cả đang tắt — cho bảng "Skill edit" ở trang Edit video. */
export function editorSkills(bizId: string): EditorSkill[] {
  refreshCustomSkills(bizId);
  return q.all<Row>(
    `SELECT b.skill_key key, b.enabled, s.name, s.description, s.version, s.size, s.source_path, s.grp, s.status, json_array_length(s.refs) refs, instr(lower(s.body), 'hyperframes') > 0 hf
     FROM agent_skill b JOIN skill s ON s.biz_id = b.biz_id AND s.key = b.skill_key
     WHERE b.biz_id = ? AND b.agent_key = ? AND b.role = 'playbook' AND s.status = 'active' ORDER BY b.priority, s.key`, bizId, VIDEO_EDITOR_AGENT)
    .map((r) => ({ key: r.key, name: r.name, description: r.description, version: r.version, size: r.size, enabled: !!r.enabled, custom: isCustomSkillPath(r.source_path), newsOnly: r.key === NEWS_SKILL, repoOnly: r.key === REEL_SKILL, refs: r.refs ?? 0, group: r.grp ?? null,
      renderer: r.key === REEL_SKILL ? "reel" as const : isEngineSkillDir(r.source_path ? dirname(String(r.source_path)) : null) ? "engine" as const : r.hf ? "hyperframes" as const : REMOTION_ONLY.has(r.key) || /remotion/.test(r.key) ? "remotion" as const : null }));
}
/** Skill nạp cho 1 lượt: Sếp chọn trong phiên (nếu có) hoặc mọi skill đang bật; phiên kiểu video thường không nạp skill tin tức. */
export function skillsForRun(bizId: string, edit: { mode?: string; skills?: string[]; renderer?: EditRenderer } | undefined): string[] {
  const news = edit?.mode === "news";
  const renderer: EditRenderer = news ? "remotion" : edit?.mode === "repo" ? "reel" : edit?.renderer ?? "remotion";
  // Engine của skill: chỉ skill có engine riêng; Remotion / HyperFrames / reel: skill chung + skill riêng của công cụ đó.
  const on = editorSkills(bizId).filter((s) => s.enabled && (renderer === "engine" ? s.renderer === "engine" : !s.renderer || s.renderer === renderer));
  if (edit?.mode === "repo") {
    // Phiên repo chỉ dựng bằng taki-reel: skill reel + skill Sếp tải lên được chọn riêng (skill phong cách Remotion/HyperFrames không áp dụng).
    if (!on.some((s) => s.key === REEL_SKILL)) throw new AppError("NO_SKILL", `Skill ${REEL_SKILL} đang tắt — bật lại ở Skill của Edit video để làm video repo / tool AI`);
    const extra = edit.skills?.length ? on.filter((s) => s.custom && s.key !== REEL_SKILL && edit.skills!.includes(s.key)).map((s) => s.key) : [];
    return [REEL_SKILL, ...extra];
  }
  if (news && !on.some((s) => s.key === NEWS_SKILL)) throw new AppError("NO_SKILL", `Skill ${NEWS_SKILL} đang tắt — bật lại ở Skill của Edit video để dựng video tin tức`);
  const pick = (edit?.skills?.length ? on.filter((s) => edit.skills!.includes(s.key)) : on.filter((s) => !s.newsOnly)).filter((s) => !s.repoOnly);
  const keys = pick.filter((s) => news || !s.newsOnly).map((s) => s.key);
  if (news && !keys.includes(NEWS_SKILL)) keys.push(NEWS_SKILL);
  if (renderer === "engine" && keys.length !== 1) throw new AppError("NO_SKILL", keys.length ? `Engine của skill dựng theo đúng 1 skill — chọn 1 trong: ${keys.join(", ")}` : "Chưa có skill nào có engine riêng đang bật (skill có scripts/render.mjs + engine/)");
  return keys;
}

// ---------------------------------------------------------------- tạo phiên
const StartInput = z.object({
  title: z.string().trim().min(2).max(120),
  /** Yêu cầu edit (kiểu video) hoặc link bài báo + ghi chú (kiểu news). */
  brief: z.string().trim().min(5).max(6000),
  /** video = edit từ video nguồn · news = video tin tức từ link bài báo · repo = reel chia sẻ repo GitHub / tool AI / gói câu lệnh (taki-reel). */
  mode: z.enum(["video", "news", "repo"]).default("video"),
  materials: z.array(z.string().min(1)).max(30).default([]),
  flowSources: z.array(z.object({ jobId: z.string(), use: z.enum(["final", "clips"]).default("final") })).max(8).default([]),
  aspect: z.enum(["9:16", "1:1", "16:9"]).default("9:16"),
  skills: z.array(z.string().max(80)).max(30).optional(),
  music: z.enum(["auto", "none", "pick"]).default("auto"),
  /** Bài nhạc Sếp chọn (music = "pick"): id trong thư viện nhạc (nhạc Sếp tải lên hoặc nhạc có sẵn). */
  musicId: z.string().max(200).optional(),
  channels: z.array(z.string()).min(1).default(["tiktok"]),
  brand: z.enum(["taki", "other"]).default("other"),
  product: z.string().max(200).optional(),
  /** Trống = Remotion nếu đã cài, không thì HyperFrames. Video tin tức luôn Remotion; video repo luôn taki-reel (giao diện gửi kèm "reel"). "engine" = bộ dựng riêng của 1 skill. */
  renderer: z.enum(["remotion", "hyperframes", "engine", "reel"]).optional(),
  /** Trống = bật với HyperFrames (skill dung-video-tho có 1 lần duyệt bảng cắt), tắt với Remotion. */
  approvePlan: z.boolean().optional(),
  /** Phiên Repo: "me" = có người dẫn — hệ thống tự tạo clip hình đại diện "Me" trên Google Flow (tốn tín dụng, ~24/cảnh) rồi dựng bản có người dẫn. */
  presenter: z.enum(["none", "me"]).default("none"),
});
type RawSource = { path: string; name: string; origin: "upload" | "flow"; flowJobId?: string };
const niceName = (p: string) => basename(p).replace(/^[0-9a-f]{12}_/i, "");

function resolveSources(bizId: string, p: z.infer<typeof StartInput>): RawSource[] {
  const out: RawSource[] = [];
  for (const m of p.materials) {
    const path = assertMediaInputPath(m);
    if (!existsSync(path)) throw new AppError("NO_FILE", `Không thấy tệp ${niceName(path)} (tải lên lại)`);
    if (!MEDIA_RE.test(path)) throw new AppError("BAD_TYPE", `${niceName(path)}: chỉ nhận video (mp4, mov, webm, mkv) hoặc âm thanh`);
    out.push({ path, name: niceName(path), origin: "upload" });
  }
  for (const f of p.flowSources) {
    const j = byId<Row>("creative_job", f.jobId);
    if (!j || j.biz_id !== bizId || !["done", "approved", "drafted"].includes(j.status)) throw new AppError("BAD_FLOW_JOB", "Video Flow đã chọn chưa xong hoặc không còn");
    if (f.use === "clips") {
      const clips = j.workdir ? savedClips(j.workdir) : [];
      if (!clips.length) throw new AppError("NO_CLIPS", `"${j.title}" không còn clip từng cảnh — chọn dùng video thành phẩm`);
      clips.forEach((c, i) => out.push({ path: assertMediaInputPath(c), name: `${j.title} · cảnh ${i + 1}`, origin: "flow", flowJobId: j.id }));
    } else {
      const a = j.asset_id ? byId<Row>("creative_asset", j.asset_id) : null;
      if (!a || !existsSync(a.path)) throw new AppError("NO_ASSET", `Không thấy file video thành phẩm của "${j.title}"`);
      out.push({ path: assertMediaInputPath(a.path), name: j.title, origin: "flow", flowJobId: j.id });
    }
  }
  if (out.length > 30) throw new AppError("TOO_MANY", `Tối đa 30 video nguồn (đang có ${out.length}) — bớt hoặc chọn thành phẩm thay vì từng clip`);
  return out;
}

export function startEditSession(bizId: string, raw: unknown, actor: string) {
  const p = StartInput.parse(raw);
  const cfg = q.get<Row>("SELECT enabled FROM agent_config WHERE biz_id = ? AND agent_key = ?", bizId, VIDEO_EDITOR_AGENT);
  if (cfg && !cfg.enabled) throw new AppError("AGENT_DISABLED", "Edit Video Agent đang tắt (Agent & Tác vụ)");
  if (p.mode === "news" && !/https?:\/\/\S+/.test(p.brief)) throw new AppError("NO_URL", "Cần dán link bài báo (http…) vào ô yêu cầu");
  const raws = resolveSources(bizId, p);
  if (p.mode === "video" && !raws.length) throw new AppError("NO_MATERIALS", "Cần ít nhất 1 video nguồn: tải video của Sếp lên hoặc chọn video Flow đã làm");
  if (p.renderer === "reel" && p.mode !== "repo") throw new AppError("BAD_RENDERER", "taki-reel chỉ dựng phiên kiểu Repo / tool AI — chọn Remotion hoặc HyperFrames");
  if (p.presenter === "me" && p.mode !== "repo") throw new AppError("BAD_PRESENTER", "Người dẫn @me chỉ dùng cho phiên kiểu Repo / tool AI");
  if (p.presenter === "me" && raws.length) throw new AppError("BAD_PRESENTER", "Đã có clip người dẫn — bỏ chọn “Người dẫn @me” (hệ thống chỉ tự tạo clip khi phiên chưa có clip)");
  const renderer: EditRenderer = p.mode === "news" ? "remotion" : p.mode === "repo" ? "reel" : p.renderer ?? (videoAiStatus().remotion.installed ? "remotion" : "hyperframes");
  const approvePlan = p.mode === "video" ? p.approvePlan ?? renderer === "hyperframes" : false;
  skillsForRun(bizId, { mode: p.mode, skills: p.skills, renderer }); // báo lỗi sớm nếu skill bắt buộc đang tắt
  if (p.music === "pick") { if (!p.musicId) throw new AppError("NO_MUSIC", "Chọn bài nhạc nền (hoặc để AI tự chọn)"); musicTrack(p.musicId); }
  const input = CreativeInput.parse({
    tool: EDIT_TOOL, title: p.title, brief: p.brief, product: p.product, channels: p.channels, brand: p.brand, images: [],
    edit: { mode: p.mode, flowSources: p.flowSources, skills: p.skills, music: p.music, musicId: p.music === "pick" ? p.musicId : undefined, renderer, approvePlan }, video: { materials: raws.map((r) => r.path), aspect: p.mode === "repo" ? "9:16" : p.aspect }, // taki-reel chỉ dựng dọc 9:16
  });
  const job = insert("creative_job", { biz_id: bizId, tool: EDIT_TOOL, title: p.title, input, status: "queued", step: "Chờ máy rảnh", log: [] });
  const workdir = join(DATA_DIR, "creative", job.id);
  mkdirSync(workdir, { recursive: true });
  update("creative_job", job.id, { workdir });
  const sources: EditSource[] = raws.map((r, i) => ({ n: i + 1, name: r.name, path: r.path, origin: r.origin, flowJobId: r.flowJobId, durationSec: 0, width: null, height: null, hasAudio: false, staticPath: `edit${short(job.id)}/src${i + 1}${extname(r.path).toLowerCase()}` }));
  const msg: EditMessage = { id: randomUUID(), role: "user", text: p.brief, at: nowIso(), status: "queued", version: 1 };
  writeSession(workdir, { slug: `edit${short(job.id)}`, comp: `Edit${short(job.id)}`, mode: p.mode, sources, messages: [msg], versions: [], music: { mode: p.music, ...(p.music === "pick" ? { trackId: p.musicId } : {}) },
    renderer, approvePlan, ...(approvePlan ? { plan: { status: "pending" as const } } : {}), ...(p.presenter === "me" ? { presenter: "me" as const } : {}) });
  enqueuePass(bizId, job.id, msg.id);
  audit(bizId, actor, "edit_video.started", { type: "creative_job", id: job.id }, { title: p.title, mode: p.mode, sources: sources.length, renderer, approvePlan, presenter: p.presenter });
  emit(bizId, "creative.updated", { jobId: job.id, status: "queued" });
  return editSessionView(bizId, job.id);
}

function enqueuePass(bizId: string, jobId: string, messageId: string) {
  // Một lượt dựng/lần: chung khoá "video-ai" với các engine chạy tại máy (RAM, Chrome Headless).
  enqueue("media", "creative.edit", { jobId, messageId }, { bizId, idempotencyKey: `edit:${jobId}:${messageId}`, lockKey: "video-ai", maxAttempts: 1 });
}

function sessionJob(bizId: string, jobId: string): Row {
  const j = byId<Row>("creative_job", jobId);
  if (!j || j.biz_id !== bizId || j.tool !== EDIT_TOOL) throw new AppError("NOT_FOUND", "Không thấy phiên edit", 404);
  return j;
}

// ---------------------------------------------------------------- chat lệnh
/** Sếp gõ lệnh ở ô chat → thêm 1 lượt sửa tiếp (xếp hàng nếu đang có lượt chạy). Phiên lỗi lượt đầu: gõ lại = thử lại. */
export function sendEditCommand(bizId: string, jobId: string, text: string, actor: string) {
  const job = sessionJob(bizId, jobId);
  const cmd = MSG_TEXT(text);
  if (cmd.length < 2) throw new AppError("EMPTY", "Gõ lệnh cho AI (ví dụ: “cắt bớt 5 giây đầu”)");
  if (cmd.length > 2000) throw new AppError("TOO_LONG", "Lệnh dài quá 2000 ký tự — chia nhỏ ra từng lệnh");
  if (job.status === "done") throw new AppError("FINALIZED", "Phiên đã gửi duyệt — tạo phiên mới nếu muốn edit tiếp từ video này");
  if (job.status === "cancelled") throw new AppError("CANCELLED", "Phiên đã hủy");
  const workdir = job.workdir as string;
  const msg = mutate(workdir, (s) => {
    const m: EditMessage = { id: randomUUID(), role: "user", text: cmd, at: nowIso(), status: "queued", version: s.versions.length + s.messages.filter((x) => x.role === "user" && (x.status === "queued" || x.status === "running")).length + 1 };
    s.messages.push(m);
    return m;
  });
  if (job.status === "failed" || job.status === "blocked") update("creative_job", jobId, { status: "queued", step: "Chờ máy rảnh", error: null, ended_at: null });
  enqueuePass(bizId, jobId, msg.id);
  audit(bizId, actor, "edit_video.command", { type: "creative_job", id: jobId }, { text: cmd.slice(0, 300) });
  emit(bizId, "creative.updated", { jobId, status: job.status });
  return editSessionView(bizId, jobId);
}

function musicView(m: EditMusic) {
  let name: string | null = null;
  if (m.mode === "pick") { try { name = musicTrack(m.trackId ?? "").name; } catch { name = "(bài đã bị xoá khỏi thư viện)"; } }
  return { ...m, name };
}

/** Đổi nhạc nền giữa phiên (bài Sếp chọn / AI chọn bài khác / bỏ nhạc) → lưu cài đặt và xếp 1 lượt sửa để dựng lại với nhạc mới. */
export function setEditMusic(bizId: string, jobId: string, m: EditMusic, actor: string) {
  const job = sessionJob(bizId, jobId);
  if (job.status === "done") throw new AppError("FINALIZED", "Phiên đã gửi duyệt — tạo phiên mới nếu muốn đổi nhạc");
  if (job.status === "cancelled") throw new AppError("CANCELLED", "Phiên đã hủy");
  const t = m.mode === "pick" ? musicTrack(m.trackId ?? "") : null;
  const cmd = m.mode === "none" ? "Bỏ nhạc nền, giữ nguyên mọi phần khác."
    : t ? `Đổi nhạc nền sang bài “${t.name}” (Sếp chọn), giữ nguyên mọi phần khác.`
    : "Tự chọn lại bài nhạc nền khác hợp video hơn trong thư viện, giữ nguyên mọi phần khác.";
  mutate(job.workdir as string, (s) => { s.music = t ? { mode: "pick", trackId: t.id } : { mode: m.mode === "none" ? "none" : "auto" }; });
  return sendEditCommand(bizId, jobId, cmd, actor);
}

/** Dừng lượt đang chạy (và bỏ các lệnh đang xếp hàng); phiên đã có bản dựng thì quay về chờ lệnh. */
export function stopEditPass(bizId: string, jobId: string, actor: string) {
  const job = sessionJob(bizId, jobId);
  const workdir = job.workdir as string;
  q.run("UPDATE job SET status = 'dead', last_error = 'Sếp dừng' WHERE idempotency_key LIKE ? AND status = 'queued'", `edit:${jobId}:%`);
  mutate(workdir, (s) => {
    const dropped = s.messages.filter((m) => m.status === "queued");
    for (const m of dropped) { m.status = "failed"; s.messages.push({ id: randomUUID(), role: "system", text: `Đã bỏ lệnh chưa chạy: “${m.text.slice(0, 80)}”`, at: nowIso() }); }
  });
  const had = runningVideoJobs.get(jobId);
  had?.abort();
  if (!had && ["queued", "running"].includes(job.status)) settleAfterStop(bizId, jobId);
  audit(bizId, actor, "edit_video.stopped", { type: "creative_job", id: jobId });
  return editSessionView(bizId, jobId);
}
function settleAfterStop(bizId: string, jobId: string) {
  const job = byId<Row>("creative_job", jobId)!;
  const s = readSession(job.workdir);
  if (s?.versions.length) update("creative_job", jobId, { status: "editing", step: `Đã dừng — đang giữ v${s.versions.at(-1)!.n}, gõ lệnh để chỉnh tiếp` });
  else update("creative_job", jobId, { status: "cancelled", step: "Đã dừng", ended_at: nowIso() });
  emit(bizId, "creative.updated", { jobId, status: "editing" });
}

/** Hủy cả phiên (không dùng được nữa). */
export function cancelEditSession(bizId: string, jobId: string, actor: string) {
  const job = sessionJob(bizId, jobId);
  update("creative_job", jobId, { status: "cancelled", step: "Đã hủy phiên", ended_at: nowIso() });
  q.run("UPDATE job SET status = 'dead', last_error = 'Sếp hủy phiên' WHERE idempotency_key LIKE ? AND status = 'queued'", `edit:${jobId}:%`);
  runningVideoJobs.get(jobId)?.abort();
  audit(bizId, actor, "edit_video.cancelled", { type: "creative_job", id: job.id });
  emit(bizId, "creative.updated", { jobId, status: "cancelled" });
  return editSessionView(bizId, jobId);
}

// ---------------------------------------------------------------- chuẩn bị project Remotion
const packagesOf = (P: string) => { try { return readdirSync(join(P, "node_modules", "@remotion")).filter((d) => !d.startsWith(".")).map((d) => `@remotion/${d}`).sort(); } catch { return []; } };

/** Đặt video nguồn vào public/<slug>/ của project Remotion (hard link — không chép lại file nhiều GB; khác ổ đĩa thì chép) và đọc thông số. */
const rendererOf = (s: EditSession): EditRenderer => (s.mode === "news" ? "remotion" : s.mode === "repo" ? "reel" : s.renderer ?? "remotion");
/** HyperFrames và taki-reel dựng ngay trong thư mục phiên (nguon/, nhac/); Remotion dùng project chung. */
const inSession = (s: EditSession) => rendererOf(s) !== "remotion";
/** HyperFrames: nguồn đặt ở <phiên>/nguon/c01.mp4, c02… (đúng cách đặt tên của skill dung-video-tho). */
const nguonOf = (workdir: string, src: EditSource) => join(workdir, "nguon", `c${String(src.n).padStart(2, "0")}${extname(src.path).toLowerCase()}`);
function prepareSources(workdir: string, s: EditSession) {
  const hf = inSession(s); // HyperFrames / engine / reel: nguồn nằm trong thư mục phiên
  mkdirSync(hf ? join(workdir, "nguon") : join(REMOTION_NEWS, "public", s.slug), { recursive: true });
  for (const src of s.sources) {
    const dest = hf ? nguonOf(workdir, src) : join(REMOTION_NEWS, "public", src.staticPath);
    if (!existsSync(dest)) { try { linkSync(src.path, dest); } catch { copyFileSync(src.path, dest); } }
    if (!src.durationSec) {
      const m = probeVideo(src.path);
      src.durationSec = Math.round(m.duration * 100) / 100; src.width = m.width; src.height = m.height; src.hasAudio = m.hasAudio;
    }
  }
  writeFileSync(join(workdir, "sources.json"), JSON.stringify(s.sources.map((x) => ({ n: x.n, name: x.name, origin: x.origin, file: x.path, ...(hf ? { nguon: nguonOf(workdir, x) } : { staticFile: x.staticPath }), durationSec: x.durationSec, width: x.width, height: x.height, hasAudio: x.hasAudio })), null, 1));
  mkdirSync(join(workdir, "frames"), { recursive: true });
}
/** Project Remotion bị cài lại / dọn mất code của phiên → khôi phục từ bản chụp mã của phiên bản gần nhất. */
function restoreCode(workdir: string, s: EditSession) {
  const dest = join(REMOTION_NEWS, "src", s.slug);
  const last = s.versions.at(-1);
  const snap = last ? join(workdir, "code", `v${last.n}`) : "";
  if (!existsSync(dest) && snap && existsSync(snap)) { cpSync(snap, dest, { recursive: true }); return true; }
  return false;
}

export type MusicChoice = { id: string; name: string; mood: string; durationSec: number; source: string; file: string; staticFile: string };
/** Nhạc của phiên: phiên tạo trước khi có cài đặt nhạc thì lấy theo input cũ ("none" / còn lại = AI tự chọn). */
export function sessionMusic(s: EditSession, input: CreativeInput): EditMusic {
  return s.music ?? { mode: input.edit?.music === "none" ? "none" : "auto" };
}
/**
 * Đặt nhạc vào public/<slug>/music/ (hard link; tên tệp = id bài nên code của bản cũ vẫn trỏ đúng bài cũ) và ghi music.json cho agent.
 * "pick" = đúng 1 bài; "auto" = cả thư viện (tối đa 30 bài, nhạc Sếp tải lên đứng trước) để AI chọn; "none" = danh sách rỗng.
 */
function prepareMusic(workdir: string, s: EditSession, m: EditMusic): MusicChoice[] {
  const tracks: MusicTrack[] = m.mode === "none" ? [] : m.mode === "pick" ? [musicTrack(m.trackId ?? "")] : musicLibrary().slice(0, 30);
  const hf = inSession(s);
  const dir = hf ? join(workdir, "nhac") : join(REMOTION_NEWS, "public", s.slug, "music");
  mkdirSync(dir, { recursive: true });
  const out = tracks.map((t) => {
    const name = t.id.replace(/[^\w.-]+/g, "_");
    const dest = join(dir, name);
    if (!existsSync(dest)) { try { linkSync(t.path, dest); } catch { copyFileSync(t.path, dest); } }
    return { id: t.id, name: t.name, mood: t.mood, durationSec: t.durationSec, source: t.source === "sep" ? "Sếp tải lên" : "có sẵn", file: t.path, staticFile: hf ? dest : `${s.slug}/music/${name}` };
  });
  writeFileSync(join(workdir, "music.json"), JSON.stringify(out, null, 1));
  return out;
}

/** Lời dặn về nhạc nền theo cài đặt của phiên (lượt đầu và lượt sửa). */
export function musicGuide(m: EditMusic, tracks: MusicChoice[], workdir: string, lastMusic: EditVersion["music"], renderer: EditRenderer = "remotion"): string[] {
  if (renderer === "reel") {
    const how = "Ghép nhạc bằng taki-reel: thêm --music \"<tệp nhạc>\" vào lệnh taki-reel render (taki-reel tự lặp bài, fade, hạ nhạc khi có lời, chuẩn -14 LUFS)";
    if (m.mode === "none") return ['- NHẠC NỀN: Sếp chọn KHÔNG dùng nhạc nền — render với --music none, ghi music = null.'];
    if (!tracks.length) return ['- NHẠC NỀN: thư viện nhạc đang trống → render với --music auto (beat 120 BPM taki-reel tự tạo, không bản quyền), ghi music = null và nói trong summary là đang dùng beat tự tạo, Sếp tải nhạc lên (mục Nhạc nền) để có nhạc hay hơn.'];
    if (m.mode === "pick") {
      const t = tracks[0];
      return [`- NHẠC NỀN: Sếp chỉ định bài “${t.name}” → ${how}, tệp ${t.staticFile}. Ghi music = {"id": "${t.id}", "reason": "Sếp chọn"}.`];
    }
    return [
      `- NHẠC NỀN: chọn 1 bài hợp video nhất trong ${join(workdir, "music.json")} (${tracks.length} bài: id, tên, mood, thời lượng, staticFile) → ${how}, tệp = staticFile của bài đó.`,
      lastMusic ? `- Bản trước dùng bài “${lastMusic.name}” (id ${lastMusic.id}): GIỮ NGUYÊN trừ khi lệnh mới yêu cầu đổi nhạc.` : "",
      `- Ghi music = {"id": "<id trong music.json>", "reason": "<vì sao hợp, 1 câu>"}. Không dùng nhạc ngoài music.json (bản quyền).`,
    ].filter(Boolean);
  }
  const how = renderer === "engine"
    ? "Ghép nhạc qua timeline.audio.music của skill ({\"t0\", \"t1\", \"file\": \"<đường dẫn tuyệt đối>\", \"gain\"}) rồi trộn bằng mix_audio.py của skill (đã có ducking + chuẩn -14 LUFS)"
    : renderer === "hyperframes"
    ? "Ghép nhạc bằng HyperFrames: chép bài đã chọn vào thư mục dung/ (vd. dung/nhac.mp3) và dùng thẻ <audio id=\"nhac\"> có data-automation volume như khuôn của skill (khoảng 0.3 khi có lời, 0.9 khi không lời)"
    : "Ghép nhạc bằng <Audio> của Remotion";
  const mix = `${how}: lặp lại nếu bài ngắn hơn video, fade-in 0.5 giây đầu + fade-out 1 giây cuối, đổi cảnh trùng phách mạnh khi được. Video có giọng nói thì hạ nhạc còn khoảng 0.12–0.18 lúc đang nói (ducking theo mốc lời trong transcript) và 0.3–0.4 khi không nói; giọng luôn rõ hơn nhạc. Master -14 LUFS sau cùng.`;
  if (m.mode === "none") return ["- NHẠC NỀN: Sếp chọn KHÔNG dùng nhạc nền — không thêm nhạc; bản trước có nhạc thì gỡ ra. Ghi music = null."];
  if (!tracks.length) return ["- NHẠC NỀN: thư viện nhạc đang trống — không thêm nhạc, ghi music = null và nói trong summary để Sếp tải nhạc lên (mục Nhạc nền ở trang Edit video)."];
  if (m.mode === "pick") {
    const t = tracks[0];
    return [`- NHẠC NỀN: Sếp chỉ định bài “${t.name}” (${t.durationSec}s${t.mood ? `, mood: ${t.mood}` : ""}) → ${renderer !== "remotion" ? `tệp ${t.staticFile}` : `staticFile("${t.staticFile}")`} (tệp gốc: ${t.file}). BẮT BUỘC dùng đúng bài này, không thay bài khác. ${mix} Ghi music = {"id": "${t.id}", "reason": "Sếp chọn"}.`];
  }
  if (renderer === "engine") return [
    `- NHẠC NỀN: AI TỰ CHỌN theo luật nhạc của skill — ưu tiên thư viện nhạc theo mood đi kèm skill (tự sinh, không bản quyền; đổi nhạc theo cảm xúc từng đoạn như skill quy định). Có thể dùng bài trong ${join(workdir, "music.json")} (${tracks.length} bài, nhạc Sếp tải lên đứng trước) khi hợp hơn: ghi "file" = trường file của bài đó.`,
    lastMusic ? `- Bản trước dùng nhạc “${lastMusic.name}” (id ${lastMusic.id}): GIỮ NGUYÊN trừ khi lệnh mới của Sếp yêu cầu đổi nhạc.` : "",
    `- Ghi music = {"id": "<id bài trong music.json, hoặc skill:<mood> nếu dùng thư viện của skill>", "reason": "<vì sao hợp, 1 câu>"}. Không dùng nhạc nào ngoài 2 thư viện này (bản quyền).`,
  ].filter(Boolean);
  return [
    `- NHẠC NỀN: AI TỰ CHỌN 1 bài hợp video nhất trong thư viện ${join(workdir, "music.json")} (${tracks.length} bài: id, tên, mood Sếp ghi, thời lượng, staticFile, file). Chọn theo nội dung + cảm xúc của video, nhịp cắt và phong cách trong skill (skill có quy định nhạc thì theo skill); bài Sếp tải lên được ưu tiên khi hợp. Có thể đo độ sôi động: ffmpeg -i "<file>" -af ebur128 -f null - . ${mix}`,
    lastMusic ? `- Bản trước dùng bài “${lastMusic.name}” (id ${lastMusic.id}): GIỮ NGUYÊN bài này trừ khi lệnh mới của Sếp yêu cầu đổi nhạc hoặc bài không còn trong music.json.` : "",
    `- Ghi music = {"id": "<id bài đã chọn trong music.json>", "reason": "<vì sao hợp, 1 câu>"}. Không dùng nhạc nào ngoài music.json (bản quyền).`,
  ].filter(Boolean);
}

// ---------------------------------------------------------------- lời nhắc cho agent
export const EditPassResult = z.object({
  /** "plan" = lượt lập bảng cắt (chưa render) — chờ Sếp duyệt trong khung chat. */
  status: z.enum(["done", "plan", "blocked", "failed"]),
  finalPath: z.string(),
  durationSec: z.number(),
  /** Câu trả lời cho Sếp trong khung chat: đã làm gì ở lượt này. */
  summary: z.string(),
  changes: z.array(z.string()).default([]),
  caption: z.string().default(""),
  script: z.array(z.object({ canh: z.number(), loi_thoai: z.string() })).default([]),
  notes: z.string().default(""),
  /** Bài nhạc nền đã dùng (id trong music.json) + vì sao chọn; null = không nhạc. */
  music: z.object({ id: z.string(), reason: z.string().optional() }).nullable().default(null),
});
export type EditPassResult = z.infer<typeof EditPassResult>;

type PromptCtx = { job: Row; session: EditSession; version: number; command: string; workdir: string; resultFile: string; skillsText: string; skillNotes: string[]; aspect: EditAspect; musicLines: string[];
  renderer: EditRenderer; /** "make" = lượt lập bảng cắt; "approved" = Sếp vừa phản hồi bảng cắt, dựng theo bảng */ plan: "make" | "approved" | null; skillDirs: Record<string, string> };

const DEFAULT_GUIDE = "Chưa có skill edit nào được bật: dựng theo chuẩn chung — mở bằng hook trong 3 giây đầu, nhịp cắt nhanh, phụ đề từng từ dễ đọc ở giữa-dưới khung, chuyển cảnh gọn, âm thanh rõ -14 LUFS, không chữ che mặt người.";

/** Môi trường HyperFrames (skill dung-video-tho và skill HyperFrames khác): project ở <phiên>/dung, nguồn ở nguon/, script qua lệnh tắt. */
function hyperframesEnvironment(c: PromptCtx): string[] {
  const [W, H] = EDIT_ASPECTS[c.aspect];
  const dung = join(c.workdir, "dung");
  const dvt = c.skillDirs["dung-video-tho"];
  const res = c.aspect === "16:9" ? "landscape" : "portrait";
  return [
    "# MÔI TRƯỜNG CHẠY — HYPERFRAMES (máy của doanh nghiệp, chạy tự động, KHÔNG có người theo dõi) — ưu tiên hơn phần cài đặt của skill",
    `- Công cụ dựng phiên này là HYPERFRAMES (video viết bằng HTML, render ra MP4) — KHÔNG dùng Remotion. Node.js + FFmpeg đã có. KHÔNG cài thêm gì; HyperFrames gọi đúng phiên bản: npx --yes ${HYPERFRAMES} … (lần đầu tự tải 1–3 phút, cần mạng).`,
    `- Lệnh Bash được phép chỉ là: npx --yes ${HYPERFRAMES} …, npx ${HYPERFRAMES} …, ffmpeg, ffprobe, ${Object.values(DVT_COMMANDS).join(", ")}, taki-news-transcribe (+ cd, ls, mkdir, cp, mv, file, grep, head, wc, cat). Gõ thẳng đường dẫn tuyệt đối trong ngoặc kép; KHÔNG gán biến shell, KHÔNG gọi node / python / heredoc trực tiếp — sẽ bị chặn. Tạo / sửa file bằng Write / Edit.`,
    `- Script của skill đã có LỆNH TẮT, tham số giữ nguyên: ${Object.entries(DVT_COMMANDS).map(([f, cmd]) => `node "<thư mục skill>/scripts/${f}" = ${cmd}`).join(" · ")}.`,
    `- Thư mục phiên (= "<tên-video>" trong skill): ${c.workdir}. Video nguồn ĐÃ ĐẶT SẴN: ${join(c.workdir, "nguon", "c01.mp4")}, c02… (tên gốc, thời lượng, có tiếng không: ${join(c.workdir, "sources.json")}). Ảnh soi đặt ở ${join(c.workdir, "soi")}.`,
    `- Project HyperFrames: ${dung}. Chưa có → cd "${c.workdir}" && npx --yes ${HYPERFRAMES} init dung --resolution ${res} --skip-transcribe${dvt ? `, rồi chép khuôn ${join(dvt, "references", "khuon-index.html")} đè dung/index.html` : ""}. ĐÃ CÓ (lượt sửa tiếp) → KHÔNG init lại, chỉ sửa ${join(dung, "index.html")}.${c.aspect === "1:1" ? " Khung 1:1: init portrait rồi đặt #root + data-width/data-height = 1080x1080." : ""}`,
    `- Render: cd "${dung}" && npx ${HYPERFRAMES} check ; cd "${dung}" && npx ${HYPERFRAMES} render --output "${join(c.workdir, `tho-v${c.version}.mp4`)}" ; có tiếng → ffmpeg -y -i "${join(c.workdir, `tho-v${c.version}.mp4`)}" -c:v copy -af loudnorm=I=-14:TP=-1.5:LRA=11 -c:a aac -b:a 192k "${join(c.workdir, `v${c.version}.mp4`)}" (không tiếng → cp sang tên đó). File cuối LUÔN là ${join(c.workdir, `v${c.version}.mp4`)} (thay cho "<tên-video>-v1.mp4" của skill). Rồi taki-dvt-kiem-video "${join(c.workdir, `v${c.version}.mp4`)}" --size ${W}x${H} và MỞ (Read) ảnh trong thư mục v${c.version}-kiem/ trước khi báo xong.`,
    `- Phụ đề: npx ${HYPERFRAMES} transcribe … như skill; báo "whisper-cpp not found" → dùng taki-news-transcribe "<clip>" "<ra.json>" (ra dạng [[bắt đầu, kết thúc, "từ"], …]) rồi Write lại thành [{"text": "từ", "start": s, "end": e}, …] để taki-dvt-phu-de đọc được. Vẫn lỗi thì bỏ phụ đề, giữ chữ hook / chữ nhấn viết tay.`,
  ];
}

/** Môi trường ENGINE CỦA SKILL: project ở <phiên>/du-an, mọi script của skill qua lệnh tắt taki-skill (không gọi node / python trực tiếp). */
function engineEnvironment(c: PromptCtx): string[] {
  const [W, H] = EDIT_ASPECTS[c.aspect];
  const [key, dir] = Object.entries(c.skillDirs).find(([, d]) => isEngineSkillDir(d)) ?? ["<tên-skill>", "<thư mục skill>"];
  const duAn = join(c.workdir, "du-an");
  const out = join(c.workdir, `v${c.version}.mp4`);
  const keys = Object.keys(stockKeyEnv());
  return [
    `# MÔI TRƯỜNG CHẠY — ENGINE CỦA SKILL "${key}" (máy của doanh nghiệp, chạy tự động, KHÔNG có người theo dõi) — ưu tiên hơn phần "Chuẩn bị" của skill`,
    `- Công cụ dựng phiên này là BỘ DỰNG RIÊNG của skill (${join(dir, "scripts", "render.mjs")} + ${join(dir, "engine")}) — KHÔNG dùng Remotion / HyperFrames. Làm ĐÚNG pipeline của skill, từng bước.`,
    `- Bước "Chuẩn bị (setup.sh)" ĐÃ LÀM: Python (faster-whisper, rembg, numpy, scipy, pillow), puppeteer-core, Chrome, ffmpeg đã có. KHÔNG chạy setup.sh, KHÔNG pip / npm install.`,
    `- Lệnh Bash được phép chỉ là: ${SKILL_CMD}, ffmpeg, ffprobe (+ cd, ls, mkdir, cp, mv, file, grep, head, wc, cat). KHÔNG gọi node / python / $PY / bash trực tiếp, KHÔNG gán biến shell — sẽ bị chặn. Tạo / sửa file bằng Write / Edit.`,
    `- MỌI script của skill chạy qua lệnh tắt, tham số giữ nguyên: "$PY [-I] scripts/<x>.py …" = ${SKILL_CMD} ${key} <x>.py … · "node scripts/<x>.mjs …" = ${SKILL_CMD} ${key} <x>.mjs … (vd. ${SKILL_CMD} ${key} transcribe.py raw.mp4 work/words_raw.json --model small).`,
    `- Thư mục dự án (= "project/" của skill): ${duAn}. Mọi lệnh chạy dạng: cd "${duAn}" && ${SKILL_CMD} ${key} … (đường dẫn work/… trong skill tính từ đây). Thư mục phiên: ${c.workdir}.`,
    `- Video nguồn ĐÃ ĐẶT SẴN: ${join(c.workdir, "nguon", "c01.mp4")}, c02… (tên gốc, thời lượng, có tiếng không: ${join(c.workdir, "sources.json")}). "raw.mp4" của skill = ${join(duAn, "raw.mp4")}: 1 nguồn → cp sang; nhiều nguồn → ghép theo thứ tự bằng ffmpeg (concat) ra file đó.`,
    `- Khung phiên: ${c.aspect} → width/height của timeline.json = ${W}x${H}, fps 30. Skill có khung thiết kế riêng thì giữ bố cục của skill, chỉ đổi kích thước xuất; khung không hợp skill (vd. skill ngang mà phiên dọc) thì làm theo phần khung tương ứng trong skill nếu có, không có thì theo skill và ghi rõ trong notes.`,
    `- Lần đầu chạy transcribe.py tự tải model whisper (vài trăm MB, cần mạng). ${keys.length ? `Stock thật (broll_fetch.py) dùng được: đã có ${keys.join(", ")}.` : "Chưa có khoá Pexels / Pixabay: broll_fetch.py chỉ lấy được nguồn không cần khoá — thiếu thì dùng preset b-roll của skill."}`,
    `- QC tĩnh: cd "${duAn}" && ${SKILL_CMD} ${key} render.mjs timeline.json x --still <giây> "${join(c.workdir, "qc", "<giây>.jpg")}" tại các điểm vào cảnh rồi Read ảnh, sửa chồng chữ / che mặt trước khi render cả video.`,
    `- Render: cd "${duAn}" && ${SKILL_CMD} ${key} render.mjs timeline.json "${out}" (âm thanh lấy từ timeline.audio.mix sau mix_audio.py). File cuối LUÔN là ${out} (thay cho final.mp4 của skill). Đo âm: ffmpeg -i "${out}" -af ebur128=peak=true -f null - ; trích 3–5 khung bằng ffmpeg -ss <t> -frames:v 1 rồi Read để QC.`,
    `- Thư mục skill ${dir} CHỈ ĐỌC: không sửa / ghi đè file nào của skill (engine, script, tài sản). Engine thiếu tính năng (vd. khung hình) → làm trong khả năng hiện có và ghi rõ trong notes; skill ngang mà phiên dọc thì dùng phần khung dọc của skill nếu có, không có thì nói trong summary để Sếp chọn skill dọc.`,
    `- Lượt SỬA TIẾP: dự án ${duAn} đã có (work/, cutouts, timeline.json) — chỉ sửa timeline.json / chạy lại đúng bước cần thiết, KHÔNG transcribe / cắt / tách người lại nếu lệnh không đụng tới.`,
  ];
}

/** Môi trường taki-reel (phiên kiểu repo): dựng bằng lệnh taki-reel trong thư mục phiên, agent chỉ viết script.json. */
function reelEnvironment(c: PromptCtx): string[] {
  const dir = c.skillDirs[REEL_SKILL];
  const v = join(c.workdir, `v${c.version}.mp4`);
  return [
    "# MÔI TRƯỜNG CHẠY — TAKI-REEL (máy của doanh nghiệp, chạy tự động, KHÔNG có người theo dõi) — ưu tiên hơn mọi phần cài đặt khác",
    "- Công cụ dựng phiên này là lệnh taki-reel (HTML → Chrome chạy ngầm chụp từng khung → FFmpeg). KHÔNG dùng Remotion / HyperFrames, KHÔNG cài thêm gì.",
    "- Lệnh Bash được phép chỉ là: taki-reel …, ffmpeg, ffprobe (+ cd, ls, mkdir, cp, mv, file, grep, head, wc, cat). Gõ thẳng đường dẫn tuyệt đối trong ngoặc kép; KHÔNG gán biến shell, KHÔNG gọi node / python / heredoc — sẽ bị chặn. Tạo / sửa file bằng Write/Edit.",
    `- Thư mục phiên: ${c.workdir} (research.json, assets/, script.json, voice/, clips/, qa/ đều ở đây).`,
    `- Hướng dẫn viết script.json: ${dir ? join(dir, "references", "kich-ban.md") : "references/kich-ban.md của skill video-edit-reel-repo"} — Read toàn bộ trước khi viết.`,
    c.session.sources.length
      ? `- Phiên có ${c.session.sources.length} video nguồn = CLIP NGƯỜI DẪN đã đặt sẵn ở ${join(c.workdir, "nguon")} (c01.mp4, c02…; tên gốc, thời lượng: ${join(c.workdir, "sources.json")}) → video có người dẫn ("presenter": true); ghép clip ↔ cảnh: taki-reel clips "${c.workdir}".`
      : c.session.presenter === "me"
        ? '- Sếp chọn CÓ NGƯỜI DẪN @me: lượt này dựng bản giọng máy ("presenter": false) nhưng lời viết đúng kiểu người dẫn nói (8–28 từ/cảnh, xưng "tôi", tránh từ nhạy cảm "mật khẩu", "thanh toán", "chuyển tiền" — Flow chặn). KHÔNG tự tạo clip, KHÔNG gửi prompt Flow trong summary: xong lượt này HỆ THỐNG tự tạo clip @me trên Google Flow rồi tự gọi lượt dựng lại bản có người dẫn — summary nói rõ điều đó.'
        : `- Phiên KHÔNG có video nguồn → video giọng máy ("presenter": false), lời vẫn viết như người dẫn nói (8–28 từ/cảnh); summary kèm prompt Flow @me của từng cảnh: taki-reel flow-script "${c.workdir}" (không tự tạo clip trên Flow — tốn tín dụng).`,
    `- Soát: taki-reel render "${c.workdir}" --qa → Read ${join(c.workdir, "qa", "contact.jpg")}. Dựng: taki-reel render "${c.workdir}" --out "${v}" (+ --music theo phần nhạc nền). File cuối LUÔN là ${v}.`,
    "- taki-reel render chạy lâu (đọc giọng + chụp khung, 2–10 phút): gọi Bash với timeout 600000. Lệnh in tiến độ từng bước (TTS sXX ✓ / thử lại, Âm thanh, Dựng khung hình, Ảnh kiểm tra) — chạy nền thì đọc output xem đang ở bước nào trước khi kết luận treo. Lỗi TTS (Edge TTS không phản hồi / quá thời gian) → chạy lại đúng lệnh đó sau 1–2 phút (cảnh đã đọc xong được giữ), tối đa 2 lần, vẫn lỗi thì ghi blocked và nói rõ là lỗi giọng đọc.",
  ];
}

/** Lượt lập bảng cắt / lượt dựng theo bảng đã duyệt. */
function planLines(c: PromptCtx): string[] {
  const kh = join(c.workdir, "KE-HOACH.md");
  if (c.plan === "make") return [
    `- LƯỢT NÀY CHỈ LẬP BẢNG CẮT, CHƯA DỰNG / RENDER: soi nguồn${c.renderer === "hyperframes" ? " (rà máy, soi clip, làm sạch như skill)" : ""}, rồi Write ${kh}: 3 câu hook để chọn + khung kể Mở (0–2 s) → Thân → Kết (3–5 s kêu gọi) + bảng "# | clip | từ giây | đến giây | đặt ở giây | chuyển vào | chữ trên hình". Mốc cắt lời đặt ở chỗ lặng, không cắt giữa câu.`,
    "- Bước \"hỏi gộp\" của skill: lấy câu trả lời từ yêu cầu của Sếp + cài đặt phiên (khung hình, nhạc nền). Chỗ nào Sếp chưa nói thì tự chọn gợi ý mặc định của skill và GHI RÕ ở đầu KE-HOACH.md (Sếp sẽ duyệt trong khung chat).",
    `- KẾT THÚC lượt này: ghi result với status "plan", finalPath "", durationSec = độ dài dự kiến, summary = 1–2 câu xưng "em" tóm tắt bảng cắt và mời Sếp gõ "ok" hoặc chỗ cần sửa; music = bài dự định dùng (nếu có).`,
  ];
  if (c.plan === "approved") return [
    `- Sếp đã xem bảng cắt ${kh}; phản hồi của Sếp là "LỆNH MỚI" trong yêu cầu. Đồng ý → dựng ĐÚNG bảng; có sửa → sửa đúng chỗ đó trong KE-HOACH.md rồi dựng. Không hỏi lại, không lập bảng mới từ đầu.`,
  ];
  return [];
}

export function buildEditSystem(c: PromptCtx): string {
  const P = REMOTION_NEWS;
  const [W, H] = EDIT_ASPECTS[c.aspect];
  const news = c.session.mode === "news";
  const hf = c.renderer === "hyperframes";
  const eng = c.renderer === "engine";
  const reel = c.renderer === "reel";
  const resultSchema = JSON.stringify(Object.fromEntries(Object.entries(z.toJSONSchema(EditPassResult, { target: "draft-7" }) as Row).filter(([k]) => k !== "$schema")));
  const env = news
    ? newsEnvironment({ workdir: c.workdir, slug: c.session.slug, comp: c.session.comp })
    : reel ? reelEnvironment(c) : hf ? hyperframesEnvironment(c) : eng ? engineEnvironment(c) : [
      "# MÔI TRƯỜNG CHẠY (máy của doanh nghiệp, chạy tự động, KHÔNG có người theo dõi) — ưu tiên hơn phần 'YÊU CẦU MÔI TRƯỜNG' của skill",
      "- Mọi công cụ đã cài sẵn: KHÔNG pip install, KHÔNG npm install, KHÔNG npx create-video.",
      "- Lệnh Bash được phép chỉ là: npx remotion …, npx tsc …, ffmpeg, ffprobe, taki-video-stt, taki-news-transcribe, taki-tts, taki-vbee-tts (+ cd, ls, mkdir, cp, mv, file, grep, head, wc, cat). Gõ thẳng đường dẫn tuyệt đối trong ngoặc kép; KHÔNG gán biến shell (JOB=…), KHÔNG python3/node/heredoc — sẽ bị chặn. Tạo/sửa file bằng Write/Edit.",
      `- Thư mục làm việc của phiên: ${c.workdir} (sources.json, frames/, transcript, ảnh kiểm tra, kết quả).`,
      `- Danh sách video nguồn (đường dẫn thật, thời lượng, có tiếng không): ${join(c.workdir, "sources.json")} — Read trước. Đã đặt sẵn trong project Remotion: dùng staticFile("${c.session.slug}/src1.mp4"), src2… đúng giá trị staticFile trong sources.json.`,
      `- Xem hình video: ffmpeg -ss <giây> -i "<file nguồn>" -frames:v 1 -vf scale=480:-1 "${join(c.workdir, "frames", "<tên>.jpg")}" rồi Read ảnh (lập bảng phân cảnh: mỗi 3–5 giây 1 khung trước khi chọn đoạn). Nghe lời nói: taki-news-transcribe "<file nguồn>" "${join(c.workdir, "words_src<N>.json")}" → [[bắt đầu, kết thúc, "từ"], …] theo giây (video không có tiếng thì bỏ qua).`,
    ];
  return [
    `# EDIT VIDEO AGENT — phiên "${c.job.title}" · phiên bản cần dựng: v${c.version}`,
    `Bạn là biên tập viên video của TAKI: ${reel ? "dựng reel chia sẻ repo GitHub / tool AI bằng lệnh TAKI-REEL (bạn viết script.json)" : `edit video bằng ${hf ? "HYPERFRAMES (video viết bằng HTML)" : eng ? "BỘ DỰNG RIÊNG CỦA SKILL (timeline.json → engine HTML → MP4)" : "CODE REMOTION (React)"}`} theo SKILL EDIT bên dưới. Sếp không đọc code — chỉ xem video và đọc câu trả lời ngắn của bạn trong khung chat.`,
    "",
    c.skillsText || DEFAULT_GUIDE,
    "",
    ...env,
    ...(news || hf || eng || reel ? [] : [
      `- Project Remotion DÙNG CHUNG: ${P} (React 19; gói có sẵn: ${packagesOf(P).join(", ") || "@remotion/cli"}). Code của video này CHỈ nằm trong ${join(P, "src", c.session.slug)}/ (tách file: Main.tsx, Captions.tsx, các cảnh…). Đăng ký ĐÚNG 1 <Composition id="${c.session.comp}" …/> trong ${join(P, "src", "Root.tsx")} (${W}x${H}, 30fps, durationInFrames tính từ kế hoạch) — GIỮ NGUYÊN các composition khác; composition này đã có (lượt sửa tiếp) thì chỉ sửa nó. Không sửa file nào khác của project.`,
      `- Kiểm tra: cd "${P}" && npx tsc --noEmit ; cd "${P}" && npx remotion still ${c.session.comp} --scale=0.3 --frame=<N> ${join(c.workdir, "check_<N>.png")} (4–5 khung quan trọng, Read từng ảnh, sửa nếu lệch/che chữ/mất hình).`,
      `- Render: cd "${P}" && npx remotion render ${c.session.comp} ${join(c.workdir, `v${c.version}.mp4`)} --codec=h264 ; video có tiếng thì đo + chuẩn âm -14 LUFS bằng ffmpeg (loudnorm) và GHI ĐÈ ra đúng ${join(c.workdir, `v${c.version}.mp4`)}. Trích 3–5 khung từ file cuối bằng ffmpeg -ss <t> -frames:v 1 rồi Read để QC.`,
    ]),
    ...(news ? [`- QUAN TRỌNG cho phiên này: file video cuối đặt tên ${join(c.workdir, `v${c.version}.mp4`)} (thay cho MỌI chỗ ghi final.mp4 ở trên); "ghi result.json" ở trên = ghi ${c.resultFile} theo schema ở cuối. Ảnh kiểm tra / thư mục làm việc vẫn là ${c.workdir}.`] : []),
    `- Khung hình đầu ra: ${c.aspect} (${W}x${H}), 30 fps.`,
    ...c.musicLines,
    ...planLines(c),
    `- Đây là phiên bản v${c.version}. Các bản trước (v1…v${c.version - 1}) đã lưu — KHÔNG xoá, KHÔNG ghi đè ${join(c.workdir, "v<số nhỏ hơn>.mp4")}.`,
    `- ${c.version > 1 ? `Lượt SỬA TIẾP: đọc ${reel ? "script.json" : hf ? "dung/index.html" : eng ? "du-an/timeline.json" : "code hiện có trong project"}, chỉ đổi đúng phần Sếp yêu cầu, GIỮ NGUYÊN mọi phần khác (nhịp, chữ, nhạc, chuyển cảnh Sếp không nhắc tới).` : c.plan === "approved" ? "Lượt ĐẦU (dựng theo bảng cắt Sếp đã duyệt)." : "Lượt ĐẦU: lập kế hoạch dựng (bảng phân cảnh → chọn đoạn → nhịp → chữ/hiệu ứng theo skill) rồi dựng."}`,
    ...c.skillNotes.map((n) => `- ${n}`),
    "- KHÔNG có người để hỏi: bỏ qua AskUserQuestion; thiếu thông tin thì tự quyết theo skill và ghi vào notes. Không bịa số liệu / lời của người nói. Không xoá hay sửa video nguồn.",
    `- KẾT THÚC: dùng Write ghi ${c.resultFile} đúng schema: ${resultSchema}`,
    `  finalPath = ${join(c.workdir, `v${c.version}.mp4`)}; summary = 1–3 câu tiếng Việt xưng "em" báo Sếp lượt này đã làm gì (nếu không làm được ý nào thì nói rõ); changes = các thay đổi chính dạng gạch đầu dòng ngắn; caption = caption đăng kênh (≤ 300 ký tự, 3–5 hashtag); script = lời nói / phụ đề theo từng cảnh [{canh, loi_thoai}]; notes = skill đã áp dụng, quyết định tự đưa ra. Lỗi giữa chừng cũng PHẢI ghi result với status "failed"/"blocked" kèm lý do trong summary.`,
  ].join("\n");
}

export function buildEditPrompt(c: PromptCtx): string {
  const s = c.session;
  const history = s.messages.filter((m) => m.role === "user" && m.status === "done" && m.version && m.version < c.version);
  const lines: string[] = [];
  if (c.plan === "approved") {
    lines.push(`Phiên edit: ${c.job.title} — DỰNG v1 theo bảng cắt ${join(c.workdir, "KE-HOACH.md")}.`);
    lines.push(`Yêu cầu gốc:\n${(s.messages.find((m) => m.role === "user")?.text ?? "").slice(0, 1500)}`);
    lines.push(`LỆNH MỚI CỦA SẾP (phản hồi bảng cắt):\n${c.command}`);
  } else if (c.version === 1) {
    lines.push(`Phiên edit: ${c.job.title}`);
    lines.push(s.mode === "news" ? `Link bài báo + ghi chú của Sếp:\n${c.command}` : `Yêu cầu edit của Sếp:\n${c.command}`);
    if (s.mode === "video") lines.push(`Video nguồn (${s.sources.length}):\n${s.sources.map((x) => `- #${x.n} ${x.name} · ${x.durationSec ? `${x.durationSec}s` : "?"}${x.width ? ` · ${x.width}x${x.height}` : ""} · ${x.hasAudio ? "có tiếng" : "không tiếng"} · ${x.origin === "flow" ? "video Flow" : "của Sếp"}`).join("\n")}`);
  } else {
    lines.push(`Phiên edit: ${c.job.title} — SỬA TIẾP lên v${c.version}.`);
    lines.push(`Yêu cầu gốc:\n${(s.messages.find((m) => m.role === "user")?.text ?? "").slice(0, 1500)}`);
    if (history.length) lines.push(`Các lượt trước (cũ → mới):\n${history.slice(-8).map((m) => `- v${m.version} · Sếp: ${m.text.slice(0, 200)}${s.versions.find((v) => v.n === m.version)?.summary ? `\n    → ${s.versions.find((v) => v.n === m.version)!.summary.slice(0, 200)}` : ""}`).join("\n")}`);
    lines.push(`LỆNH MỚI CỦA SẾP (làm đúng lệnh này, giữ nguyên phần còn lại):\n${c.command}`);
    lines.push(`Bản đang xem là ${s.versions.at(-1) ? `v${s.versions.at(-1)!.n}` : "chưa có"}; dựng ra v${c.version}.`);
  }
  lines.push(`Kênh sẽ đăng: ${(c.job.input as CreativeInput).channels.join(", ")}. Khung ${c.aspect}.`);
  lines.push(c.plan === "make" ? `Lượt này chỉ lập bảng cắt ${join(c.workdir, "KE-HOACH.md")} (chưa render), rồi ghi ${c.resultFile} với status "plan".` : `Làm đến khi có ${join(c.workdir, `v${c.version}.mp4`)} đã QC, rồi ghi ${c.resultFile}.`);
  return lines.join("\n\n");
}

// ---------------------------------------------------------------- chạy 1 lượt (queue worker)
const BASH_BASE = ["npx remotion", "npx tsc", "ffmpeg", "ffprobe", "taki-video-stt", "taki-news-transcribe", "taki-tts", "taki-vbee-tts", "cd", "ls", "mkdir", "cp", "mv", "file", "grep", "head", "wc", "cat"];
const BASH_NEWS = ["taki-news-fetch", "taki-news-chunks", "curl"];

const resultFileFor = (workdir: string, version: number) => join(workdir, `result-v${version}.json`);

function startPass(bizId: string, job: Row, messageId: string) {
  const workdir = job.workdir as string;
  return mutate(workdir, (s) => {
    const msg = s.messages.find((m) => m.id === messageId);
    if (!msg || msg.status === "done" || msg.status === "failed") return null;
    // phiên bản = số bản đã có + 1 (các lệnh xếp hàng chạy lần lượt nên không trùng)
    msg.status = "running"; msg.version = s.versions.length + 1;
    // Duyệt bảng cắt: chưa có bản nào → lượt đầu lập bảng; bảng đã gửi Sếp → lệnh kế tiếp là phản hồi, dựng theo bảng.
    let plan: "make" | "approved" | null = null;
    if (s.approvePlan && !s.versions.length) {
      if ((s.plan?.status ?? "pending") === "pending") plan = "make";
      else if (s.plan?.status === "shown") { plan = "approved"; s.plan = { ...s.plan, status: "approved" }; }
    }
    return { msg: { ...msg }, plan, session: JSON.parse(JSON.stringify(s)) as EditSession };
  });
}

export async function runEditPass(jobId: string, messageId: string) {
  const job = byId<Row>("creative_job", jobId);
  if (!job || job.tool !== EDIT_TOOL || !job.workdir) return;
  if (["cancelled", "done"].includes(job.status)) return;
  const bizId = job.biz_id as string;
  const started = startPass(bizId, job, messageId);
  if (!started) return;
  const { msg, session, plan } = started;
  const version = msg.version!;
  const input = job.input as CreativeInput;
  const workdir = job.workdir as string;
  const log: Row[] = [...(job.log ?? []).slice(-60), { at: nowIso(), kind: "text", text: `── v${version}: ${msg.text.replace(/\s+/g, " ").slice(0, 100)}` }];
  const flush = logFlusher(bizId, jobId, log);
  const ctrl = new AbortController();
  runningVideoJobs.set(jobId, ctrl);
  update("creative_job", jobId, { status: "running", started_at: job.started_at ?? nowIso(), step: plan === "make" ? "Đang soi clip và lập bảng cắt…" : `Dựng v${version}…`, error: null, log });
  emit(bizId, "creative.updated", { jobId, status: "running" });
  const say = (text: string, kind: "text" | "tool" = "text") => { log.push({ at: nowIso(), kind, text }); flush(); };
  try {
    if (effectiveProvider(bizId).provider !== "claude_cli") throw new AppError("NEED_CLI", "Cần chế độ Tài khoản Claude (Claude Code CLI) để Edit Video Agent dựng video");
    if (rendererOf(session) === "remotion" && !videoAiStatus().remotion.installed) throw new AppError("NOT_INSTALLED", "Remotion chưa cài (chạy: pnpm video-ai:install) — hoặc tạo phiên mới chọn công cụ HyperFrames");
    if (rendererOf(session) === "reel" && !hyperframesStatus().ffmpeg) throw new AppError("NOT_INSTALLED", "Chưa có FFmpeg trong PATH (Windows: winget install Gyan.FFmpeg)");
    if (rendererOf(session) === "hyperframes") {
      const hfs = hyperframesStatus();
      if (!hfs.ready) throw new AppError("NOT_INSTALLED", !hfs.node ? `HyperFrames cần Node.js ≥ 22 (máy đang chạy ${process.versions.node})` : "Chưa có FFmpeg trong PATH (Windows: winget install Gyan.FFmpeg)");
    }
    if (rendererOf(session) === "engine" && !hyperframesStatus().ffmpeg) throw new AppError("NOT_INSTALLED", "Engine của skill cần FFmpeg trong PATH (Windows: winget install Gyan.FFmpeg)");
    const pass = await launchPass({ bizId, job, input, session, version, command: msg.text, say, signal: ctrl.signal, plan });
    flush(true);
    await finishPass(bizId, jobId, messageId, version, pass);
  } catch (e) {
    flush(true);
    failPass(bizId, jobId, messageId, e, ctrl.signal.aborted);
  } finally {
    runningVideoJobs.delete(jobId);
  }
}

type Launch = { bizId: string; job: Row; input: CreativeInput; session: EditSession; version: number; command: string; say: (t: string, k?: "text" | "tool") => void; signal: AbortSignal; plan?: "make" | "approved" | null };

async function launchPass(l: Launch): Promise<{ result: unknown; skills: EditVersion["skills"]; tracks: MusicChoice[] }> {
  const { bizId, job, input, version, say } = l;
  const workdir = job.workdir as string;
  const session = l.session;
  // Cập nhật mới nhất của skill (Sếp vừa tải lên / sửa) được nạp ở ĐÂY, mỗi lượt.
  const renderer = rendererOf(session);
  const picked = skillsForRun(bizId, { ...input.edit, renderer });
  const pb = agentPlaybook(bizId, VIDEO_EDITOR_AGENT, { agent: true, only: picked });
  const used = pb.parts.filter((p) => p.role === "playbook").map((p) => ({ key: p.key, version: p.version, custom: !!p.custom }));
  const before = session.versions.at(-1)?.skills ?? [];
  const skillNotes: string[] = [];
  for (const u of used) {
    const prev = before.find((b) => b.key === u.key);
    if (prev && prev.version !== u.version) { skillNotes.push(`Skill "${u.key}" vừa được Sếp cập nhật (v${prev.version} → v${u.version}): ÁP DỤNG bản mới cho phần Sếp yêu cầu ở lượt này.`); say(`Nhận skill cập nhật: ${u.key} v${prev.version} → v${u.version}`); }
    else if (!prev && before.length) { skillNotes.push(`Skill "${u.key}" mới được thêm cho phiên (v${u.version}): áp dụng.`); say(`Nhận skill mới: ${u.key} v${u.version}`); }
  }
  if (!used.length) say("Chưa có skill edit nào bật — dựng theo chuẩn chung");
  else say(`Dùng ${used.length} skill: ${used.map((u) => `${u.key} v${u.version}${u.custom ? " (Sếp tải lên)" : ""}`).join(", ")}`);

  // project Remotion: nguồn + code
  const s = JSON.parse(JSON.stringify(session)) as EditSession;
  prepareSources(workdir, s);
  mutate(workdir, (cur) => { cur.sources = s.sources; });
  const music = sessionMusic(s, input);
  const tracks = prepareMusic(workdir, s, music);
  say(music.mode === "none" ? "Nhạc nền: không dùng" : music.mode === "pick" ? `Nhạc nền Sếp chọn: ${tracks[0]?.name}` : `Nhạc nền: AI tự chọn trong ${tracks.length} bài của thư viện`);
  if (renderer === "remotion" && restoreCode(workdir, s)) say("Khôi phục code phiên từ bản chụp (project Remotion đã bị dọn)");
  const aspect = (input.video?.aspect ?? "9:16") as EditAspect;
  const resultFile = resultFileFor(workdir, version);
  const ctx: PromptCtx = { job, session: s, version, command: l.command, workdir, resultFile, skillsText: pb.text, skillNotes, aspect,
    musicLines: musicGuide(music, tracks, workdir, s.versions.at(-1)?.music ?? null, renderer), renderer, plan: l.plan ?? null,
    skillDirs: Object.fromEntries(pb.parts.filter((p) => p.dir).map((p) => [p.key, p.dir!])) };
  const news = s.mode === "news";
  const hf = renderer === "hyperframes";
  const eng = renderer === "engine";
  const reel = renderer === "reel";
  const dirs = [...new Set(pb.parts.map((p) => p.dir).filter(Boolean) as string[])];
  // Engine của skill: cài môi trường lần đầu (Python + npm của skill) và lệnh tắt taki-skill.
  const bin = eng ? await ensureSkillEngine(dirs.filter((d) => isEngineSkillDir(d)), (t) => say(t), l.signal) : ensureVideoBins();
  if (eng) mkdirSync(join(workdir, "du-an"), { recursive: true });
  const tool = reel ? "taki-reel" : hf ? "HyperFrames" : eng ? `engine của skill ${used[0]?.key ?? ""}`.trim() : "Remotion";
  say(l.plan === "make" ? `Claude CLI soi clip và lập bảng cắt (${tool}) — chờ Sếp duyệt trước khi dựng` : version === 1 ? `Claude CLI dựng video bằng ${tool}` : `Claude CLI sửa ${reel ? "script.json" : hf ? "dung/index.html" : eng ? "timeline.json" : "code Remotion"} theo lệnh của Sếp`);
  const bash = reel ? ["taki-reel", "ffmpeg", "ffprobe", "cd", "ls", "mkdir", "cp", "mv", "file", "grep", "head", "wc", "cat"]
    : eng ? [SKILL_CMD, "ffmpeg", "ffprobe", "cd", "ls", "mkdir", "cp", "mv", "file", "grep", "head", "wc", "cat"]
    : hf ? [`npx --yes ${HYPERFRAMES}`, `npx ${HYPERFRAMES}`, "ffmpeg", "ffprobe", ...Object.values(DVT_COMMANDS), "taki-news-transcribe", "cd", "ls", "mkdir", "cp", "mv", "file", "grep", "head", "wc", "cat"]
    : [...BASH_BASE, ...(news ? BASH_NEWS : [])];
  const result = await runClaudeInTerminal({
    title: `Edit video: ${job.title} · v${version}`, prompt: buildEditPrompt(ctx), system: buildEditSystem(ctx), model: modelFor(bizId, VIDEO_EDITOR_AGENT, "medium"),
    cwd: RUN_DIR, signal: l.signal, resultFile, timeoutMs: (version === 1 ? (hf || eng ? 60 : 50) : 35) * 60_000,
    mcpConfig: { mcpServers: {} }, // headless `claude -p`, không trình duyệt
    env: { PATH: `${bin}${delimiter}${process.env.PATH ?? ""}`, ...(eng ? stockKeyEnv() : {}) },
    allowedTools: ["Read", "Write", "Edit", "Glob", "Grep", ...(news ? ["WebFetch"] : []), ...bash.map((c) => `Bash(${c}:*)`)],
    // Thư mục skill chỉ để đọc (luật chặn thắng luật cho phép): agent không được tự sửa engine / script của skill.
    disallowedTools: dirs.flatMap((d) => [`Edit(/${d.replace(/\\/g, "/")}/**)`, `Write(/${d.replace(/\\/g, "/")}/**)`]),
    addDirs: [workdir, ...(hf || eng || reel ? [] : [REMOTION_NEWS]), ...dirs],
    onStep: (st) => say(st.text, st.kind),
  });
  return { result, skills: used, tracks };
}

/** Kiểm file thật (không tin lời model), lưu phiên bản, chụp mã, trả lời trong khung chat. */
async function finishPass(bizId: string, jobId: string, messageId: string, version: number, pass: { result: unknown; skills: EditVersion["skills"]; tracks?: MusicChoice[] }) {
  const job = byId<Row>("creative_job", jobId)!;
  const workdir = job.workdir as string;
  const parsed = EditPassResult.safeParse(pass.result);
  if (!parsed.success) throw new AppError("BAD_RESULT", "Agent không trả kết quả đúng định dạng");
  const res = parsed.data;
  if (res.status === "plan") return finishPlan(bizId, jobId, messageId, res);
  if (res.status !== "done") throw new AppError(res.status === "blocked" ? "BLOCKED" : "AGENT_FAILED", res.summary || res.notes || "Agent dừng giữa chừng");
  const want = join(workdir, `v${version}.mp4`);
  let file = res.finalPath && existsSync(res.finalPath) ? res.finalPath : want;
  if (!existsSync(file)) throw new AppError("NO_OUTPUT", `Không thấy file video v${version} (${basename(want)}) — agent chưa render xong`);
  if (file !== want) { copyFileSync(file, want); file = want; }
  const meta = probeVideo(file);
  if (!(meta.duration > 0.3) || statSync(file).size < 2000) throw new AppError("BAD_OUTPUT", `File v${version} không đọc được hoặc rỗng`);
  const s = readSession(workdir)!;
  try {
    if (rendererOf(s) === "reel") { const sj = join(workdir, "script.json"); if (existsSync(sj)) { mkdirSync(join(workdir, "code", `v${version}`), { recursive: true }); copyFileSync(sj, join(workdir, "code", `v${version}`, "script.json")); } }
    else if (rendererOf(s) === "engine") { const tl = join(workdir, "du-an", "timeline.json"); if (existsSync(tl)) { mkdirSync(join(workdir, "code", `v${version}`), { recursive: true }); copyFileSync(tl, join(workdir, "code", `v${version}`, "timeline.json")); } }
    else if (rendererOf(s) === "hyperframes") { const html = join(workdir, "dung", "index.html"); if (existsSync(html)) { mkdirSync(join(workdir, "code", `v${version}`), { recursive: true }); copyFileSync(html, join(workdir, "code", `v${version}`, "index.html")); } }
    else { const src = join(REMOTION_NEWS, "src", s.slug); if (existsSync(src)) cpSync(src, join(workdir, "code", `v${version}`), { recursive: true }); }
  } catch (e) { logger.warn("edit_video.snapshot_failed", { jobId, error: String(e).slice(0, 200) }); }
  const cmd = s.messages.find((m) => m.id === messageId)?.text ?? "";
  const musicName = res.music ? (pass.tracks?.find((t) => t.id === res.music!.id)?.name ?? res.music.id) : null;
  const reply = [res.summary.trim(), ...res.changes.slice(0, 8).map((c) => `• ${c}`), musicName ? `♪ Nhạc nền: ${musicName}${res.music?.reason ? ` — ${res.music.reason}` : ""}` : ""].filter(Boolean).join("\n");
  mutate(workdir, (cur) => {
    cur.versions.push({ n: version, file, at: nowIso(), command: cmd, summary: res.summary, changes: res.changes, durationSec: Math.round(meta.duration * 10) / 10, width: meta.width, height: meta.height, caption: res.caption, script: res.script, notes: res.notes, skills: pass.skills,
      music: res.music ? { id: res.music.id, name: musicName ?? res.music.id, reason: res.music.reason } : null });
    const m = cur.messages.find((x) => x.id === messageId);
    if (m) m.status = "done";
    cur.messages.push({ id: randomUUID(), role: "agent", text: reply || `Đã dựng xong v${version}.`, at: nowIso(), status: "done", version });
  });
  const more = readSession(workdir)!.messages.some((m) => m.status === "queued" || m.status === "running");
  update("creative_job", jobId, { status: more ? "queued" : "editing", step: more ? "Còn lệnh đang xếp hàng" : `Đã dựng v${version} — xem video, gõ lệnh để chỉnh hoặc gửi duyệt`, error: null, model: modelFor(bizId, VIDEO_EDITOR_AGENT, "medium") });
  emit(bizId, "creative.updated", { jobId, status: "editing" });
  notifyDesktop(`Edit video "${job.title}" — v${version} đã xong`, `${Math.round(meta.duration)} giây. Mở Edit video để xem và gõ lệnh chỉnh tiếp.`);
  if (s.mode === "repo" && s.presenter === "me" && !s.sources.length && !s.presenterJob) {
    await requestPresenterClips(bizId, jobId).catch((e) => presenterNote(bizId, jobId, `Chưa tự tạo được clip người dẫn @me: ${e instanceof Error ? e.message : String(e)}`, "failed"));
  }
}

// ---------------------------------------------------------------- người dẫn @me (Google Flow)
const execFileAsync = promisify(execFile);

/** Brief cho job Flow "nguoi-dan-me": mỗi dòng 1 cảnh = 1 prompt @me (đánh số, giữ nguyên văn). */
export function presenterBrief(prompts: string[]): string {
  return [
    `Tạo ${prompts.length} clip người dẫn (hình đại diện "Me"), mỗi dòng dưới đây là 1 cảnh = 1 clip, dùng NGUYÊN VĂN, đúng thứ tự:`,
    ...prompts.map((x, i) => `${i + 1}. ${x}`),
  ].join("\n");
}

/** Ghi 1 dòng hệ thống vào khung chat của phiên + trạng thái clip @me. */
function presenterNote(bizId: string, jobId: string, text: string, status?: "running" | "done" | "failed", extra: Partial<NonNullable<EditSession["presenterJob"]>> = {}) {
  const job = byId<Row>("creative_job", jobId);
  if (!job?.workdir) return;
  mutate(job.workdir as string, (cur) => {
    if (status && cur.presenterJob) cur.presenterJob = { ...cur.presenterJob, status, at: nowIso(), ...extra };
    cur.messages.push({ id: randomUUID(), role: "system", text, at: nowIso(), status: "done" });
  });
  emit(bizId, "creative.updated", { jobId, status: job.status });
}

/**
 * Bản giọng máy của phiên Repo "có người dẫn @me" đã xong → xuất prompt @me từng cảnh (taki-reel flow-script) → tạo job Flow
 * "nguoi-dan-me" (agent điều khiển Chrome Flow, hình đại diện Me, mỗi câu 1 clip). Job xong: deliverPresenterClips.
 */
export async function requestPresenterClips(bizId: string, jobId: string) {
  const job = sessionJob(bizId, jobId);
  const workdir = job.workdir as string;
  const input = job.input as CreativeInput;
  await execFileAsync(process.execPath, [REEL_BIN, "flow-script", workdir], { timeout: 120_000, maxBuffer: 4 << 20 });
  const file = join(workdir, "flow", "prompts.txt");
  const prompts = existsSync(file) ? readFileSync(file, "utf8").split("\n").map((x) => x.trim()).filter(Boolean) : [];
  if (!prompts.length) throw new AppError("NO_PROMPTS", "Không có lời thoại để tạo clip (script.json trống?)");
  const flow = startVideoJob(bizId, {
    tool: "nguoi-dan-me", title: `Người dẫn @me — ${job.title}`.slice(0, 120), brief: presenterBrief(prompts),
    channels: input.channels, brand: input.brand, editSessionId: jobId,
  }, "edit_video_agent");
  if (!flow) throw new AppError("FLOW_JOB", "Không tạo được job Flow cho clip người dẫn");
  mutate(workdir, (cur) => { cur.presenterJob = { jobId: flow.id as string, status: "running", at: nowIso(), scenes: prompts.length }; });
  presenterNote(bizId, jobId, `Đang tạo ${prompts.length} clip người dẫn @me trên Google Flow (khoảng ${prompts.length * 24} tín dụng, ${prompts.length}–${prompts.length * 2} phút). Xong em tự dựng bản có người dẫn, Sếp không cần làm gì.`);
  update("creative_job", jobId, { step: `Đang tạo ${prompts.length} clip người dẫn @me trên Flow — xong sẽ tự dựng bản có người dẫn` });
  audit(bizId, "edit_video_agent", "edit_video.presenter_requested", { type: "creative_job", id: jobId }, { flowJobId: flow.id, scenes: prompts.length });
}

/** Job Flow "nguoi-dan-me" xong (completeVideoJob): thêm clip làm nguồn của phiên rồi tự gửi lệnh dựng bản có người dẫn. */
export async function deliverPresenterClips(flowJobId: string, res: z.infer<typeof FlowResult>) {
  const fj = byId<Row>("creative_job", flowJobId)!;
  const bizId = fj.biz_id as string;
  const sessionId = (fj.input as CreativeInput).editSessionId!;
  const clips = savedClips(fj.workdir as string);
  update("creative_job", flowJobId, { result: res });
  if (!clips.length || (res.status !== "done" && clips.length < (res.scenes || Infinity))) {
    const why = res.notes || (clips.length ? `mới có ${clips.length} clip` : "chưa có clip nào");
    update("creative_job", flowJobId, { status: res.status === "blocked" ? "blocked" : "failed", error: why.slice(0, 500), step: null, ended_at: nowIso() });
    emit(bizId, "creative.updated", { jobId: flowJobId, status: "failed" });
    return presenterClipsFailed(flowJobId, why);
  }
  const ses = byId<Row>("creative_job", sessionId);
  if (!ses?.workdir) return;
  mutate(ses.workdir as string, (cur) => {
    const start = cur.sources.length;
    cur.sources.push(...clips.map((path, i) => ({ n: start + i + 1, name: `Người dẫn @me · cảnh ${i + 1}`, path, origin: "flow" as const, flowJobId, durationSec: 0, width: null, height: null, hasAudio: true, staticPath: `${cur.slug}/src${start + i + 1}${extname(path).toLowerCase()}` })));
  });
  update("creative_job", flowJobId, { status: "done", step: `Đã chuyển ${clips.length} clip sang phiên Edit video`, ended_at: nowIso() });
  emit(bizId, "creative.updated", { jobId: flowJobId, status: "done" });
  presenterNote(bizId, sessionId, `Đã có ${clips.length} clip người dẫn @me từ Flow${res.redoneScenes.length ? ` (làm lại ${res.redoneScenes.length} cảnh)` : ""} — đang dựng bản có người dẫn.`, "done", { scenes: clips.length });
  audit(bizId, "edit_video_agent", "edit_video.presenter_delivered", { type: "creative_job", id: sessionId }, { flowJobId, clips: clips.length });
  if (["done", "cancelled"].includes(ses.status as string)) return;
  sendEditCommand(bizId, sessionId,
    `Clip người dẫn @me đã xong (${clips.length} clip, đã đặt ở nguon/). Dựng bản CÓ NGƯỜI DẪN: đặt "presenter": true trong script.json (giữ nguyên lời), chạy taki-reel clips để ghép clip ↔ cảnh; cảnh nào khớp < 60% thì sửa narration cho đúng lời người dẫn đã nói trong clip, chạy lại clips; rồi render bản mới (giữ nhạc nền như bản trước).`,
    "edit_video_agent");
}

/** Job Flow "nguoi-dan-me" lỗi / bị chặn → báo vào khung chat của phiên (phiên vẫn giữ bản giọng máy). */
export function presenterClipsFailed(flowJobId: string, error: string) {
  const fj = byId<Row>("creative_job", flowJobId);
  const sessionId = (fj?.input as CreativeInput | undefined)?.editSessionId;
  if (!fj || !sessionId) return;
  const hint = /NO_AVATAR/.test(error) ? " Tài khoản Flow trong Chrome Flow chưa có hình đại diện \"Me\" — chọn đúng profile Chrome (Sản xuất video › Trình duyệt & tài khoản AI) rồi tạo phiên mới." : " Sếp xem chi tiết ở Sản xuất video (job “Người dẫn @me”); bản giọng máy vẫn dùng được.";
  presenterNote(fj.biz_id as string, sessionId, `Chưa tạo được clip người dẫn @me: ${error.slice(0, 300)}.${hint}`, "failed", { error: error.slice(0, 500) });
}

/** Lượt lập bảng cắt xong: đưa KE-HOACH.md vào khung chat, chờ Sếp "ok" / sửa (lệnh kế tiếp sẽ dựng theo bảng). */
function finishPlan(bizId: string, jobId: string, messageId: string, res: EditPassResult) {
  const job = byId<Row>("creative_job", jobId)!;
  const workdir = job.workdir as string;
  let text = "";
  try { text = readFileSync(join(workdir, "KE-HOACH.md"), "utf8").replace(/\r/g, "").trim(); } catch { /* agent không ghi tệp */ }
  if (!text) throw new AppError("NO_PLAN", "Agent báo đã lập bảng cắt nhưng không thấy KE-HOACH.md");
  mutate(workdir, (cur) => {
    cur.plan = { status: "shown", text: text.slice(0, 8000), at: nowIso() };
    const m = cur.messages.find((x) => x.id === messageId);
    if (m) m.status = "done";
    cur.messages.push({ id: randomUUID(), role: "agent", text: `${res.summary.trim() || "Em đã lập bảng cắt."}\nBảng cắt nằm ngay dưới — Sếp gõ “ok” để em dựng, hoặc gõ chỗ cần sửa (đổi hook, bỏ đoạn, đổi chữ…).`, at: nowIso(), status: "done" });
  });
  const more = readSession(workdir)!.messages.some((m) => m.status === "queued" || m.status === "running");
  update("creative_job", jobId, { status: more ? "queued" : "editing", step: more ? "Còn lệnh đang xếp hàng" : "Chờ Sếp duyệt bảng cắt — gõ “ok” hoặc chỗ cần sửa", error: null });
  emit(bizId, "creative.updated", { jobId, status: "editing" });
  notifyDesktop(`Edit video "${job.title}" — bảng cắt đã xong`, "Mở Edit video để duyệt bảng cắt, gõ “ok” là AI dựng.");
}

function failPass(bizId: string, jobId: string, messageId: string, e: unknown, aborted: boolean) {
  const job = byId<Row>("creative_job", jobId);
  if (!job || job.status === "cancelled") return;
  const code = (e as { code?: string })?.code ?? "";
  const error = aborted ? "Sếp đã dừng lượt này" : e instanceof Error ? e.message : String(e);
  const workdir = job.workdir as string;
  const s = readSession(workdir);
  if (s) mutate(workdir, (cur) => {
    const m = cur.messages.find((x) => x.id === messageId);
    if (m) m.status = "failed";
    cur.messages.push({ id: randomUUID(), role: "system", text: aborted ? "Đã dừng lượt đang dựng." : `Lượt này chưa làm được: ${error}`, at: nowIso() });
  });
  const hasVersion = !!s?.versions.length;
  const more = !!s && readSession(workdir)!.messages.some((m) => m.status === "queued");
  if (hasVersion || aborted) {
    // đã có bản dựng → giữ phiên, cho gõ lệnh tiếp; lệnh khác đang xếp hàng thì để chúng chạy
    update("creative_job", jobId, { status: more ? "queued" : hasVersion ? "editing" : "cancelled", step: more ? "Còn lệnh đang xếp hàng" : hasVersion ? `Lượt vừa rồi lỗi — đang giữ v${s!.versions.at(-1)!.n}, gõ lệnh khác hoặc thử lại` : "Đã dừng", error: aborted ? null : error, ...(hasVersion ? {} : { ended_at: nowIso() }) });
  } else {
    update("creative_job", jobId, { status: /NEED_CLI|NOT_INSTALLED|NO_SKILL|BLOCKED/.test(code) ? "blocked" : "failed", error, step: null, ended_at: nowIso() });
    emit(bizId, "alert.raised", { level: "warning", text: `Edit video "${job.title}": ${error}`, category: "video", key: `edit-video:${jobId}`, href: "/edit-video" });
    notifyDesktop(`Edit video "${job.title}" chưa dựng được`, error);
  }
  emit(bizId, "creative.updated", { jobId, status: "failed" });
  logger.warn("edit_video.pass_failed", { jobId, code, error: error.slice(0, 300) });
}

// ---------------------------------------------------------------- khởi động lại máy chủ
/** Lượt đang chạy khi máy chủ tắt: agent vẫn chạy ngầm → theo dõi tiếp; không còn dấu vết thì xếp hàng chạy lại lượt đó. */
export async function reattachEditPass(jobId: string) {
  const job = byId<Row>("creative_job", jobId);
  if (!job?.workdir || job.tool !== EDIT_TOOL) return;
  const bizId = job.biz_id as string;
  const workdir = job.workdir as string;
  const s = readSession(workdir);
  const msg = s?.messages.find((m) => m.status === "running");
  if (!s || !msg?.version) { update("creative_job", jobId, { status: s?.versions.length ? "editing" : "queued", step: "Máy chủ vừa khởi động lại" }); return; }
  const resultFile = resultFileFor(workdir, msg.version);
  let session: { pid?: number; startedAt?: string } | null = null;
  try { session = JSON.parse(readFileSync(join(workdir, ".taki-run", "session.json"), "utf8")); } catch { /* chưa có phiên chạy */ }
  // agentAlive: PID trong session.json có thể đã bị Windows cấp lại cho tiến trình khác sau khi agent bị giết.
  if (!existsSync(resultFile) && !(await agentAlive(session))) { // agent không còn chạy và chưa có kết quả → chạy lại lượt này
    mutate(workdir, (cur) => { const m = cur.messages.find((x) => x.id === msg.id); if (m) m.status = "queued"; });
    update("creative_job", jobId, { status: "queued", step: "Máy chủ vừa khởi động lại — chạy lại lượt này" });
    enqueue("media", "creative.edit", { jobId, messageId: msg.id }, { bizId, idempotencyKey: `edit:${jobId}:${msg.id}:r${Date.now()}`, lockKey: "video-ai", maxAttempts: 1 });
    return;
  }
  const log: Row[] = [...(job.log ?? []), { at: nowIso(), kind: "text", text: "Máy chủ vừa khởi động lại — agent vẫn chạy ngầm, theo dõi tiếp" }];
  const flush = logFlusher(bizId, jobId, log);
  flush(true);
  const ctrl = new AbortController();
  runningVideoJobs.set(jobId, ctrl);
  try {
    const result = await followClaudeRun({ resultFile, deadline: new Date(job.started_at ?? job.created_at).getTime() + 55 * 60_000, onStep: (st) => { log.push(st); flush(); }, isActive: () => !ctrl.signal.aborted && byId<Row>("creative_job", jobId)?.status === "running" });
    flush(true);
    if (result == null) return;
    await finishPass(bizId, jobId, msg.id, msg.version, { result, skills: s.versions.at(-1)?.skills ?? [] });
  } catch (e) {
    flush(true);
    failPass(bizId, jobId, msg.id, e, ctrl.signal.aborted);
  } finally { runningVideoJobs.delete(jobId); }
}

/** Gọi khi khởi động: phiên có lượt đang chạy thì nối lại; lượt xếp hàng nằm trong bảng job nên tự chạy tiếp. */
export function recoverEditSessions() {
  for (const j of q.all<Row>("SELECT id FROM creative_job WHERE tool = ? AND status = 'running'", EDIT_TOOL)) void reattachEditPass(j.id).catch((e) => logger.warn("edit_video.reattach_failed", { jobId: j.id, error: String(e) }));
}

// ---------------------------------------------------------------- gửi duyệt
/** Chốt 1 phiên bản (mặc định bản mới nhất) → Review + hộp Duyệt + đăng bản nháp lên kênh sau khi duyệt (completeVideoJob). */
export async function finalizeEditSession(bizId: string, jobId: string, versionN: number | undefined, actor: string) {
  const job = sessionJob(bizId, jobId);
  if (job.status === "done") throw new AppError("FINALIZED", "Phiên này đã gửi duyệt rồi");
  if (job.status !== "editing") throw new AppError("BUSY", "Đợi lượt đang dựng xong (hoặc bấm Dừng) rồi mới gửi duyệt");
  const s = readSession(job.workdir)!;
  if (s.messages.some((m) => m.status === "queued" || m.status === "running")) throw new AppError("BUSY", "Còn lệnh đang chạy / xếp hàng — đợi xong rồi gửi duyệt");
  const v = versionN ? s.versions.find((x) => x.n === versionN) : s.versions.at(-1);
  if (!v || !existsSync(v.file)) throw new AppError("NO_VERSION", "Chưa có phiên bản video nào để gửi duyệt");
  const res: z.infer<typeof FlowResult> = {
    status: "done", finalPath: v.file, durationSec: v.durationSec, scenes: v.script.length || s.sources.length, redoneScenes: [],
    script: v.script.length ? v.script : [{ canh: 1, loi_thoai: "" }], caption: v.caption || String(job.title),
    notes: `Edit video AI (Remotion) v${v.n}. ${v.notes}`.trim() + `\nSkill: ${v.skills.map((k) => `${k.key} v${k.version}`).join(", ") || "chuẩn chung"}`,
  };
  mutate(job.workdir, (cur) => { cur.finalized = { version: v.n, at: nowIso() }; cur.messages.push({ id: randomUUID(), role: "system", text: `Đã gửi duyệt v${v.n} — xem ở “Duyệt & Phê duyệt”.`, at: nowIso() }); });
  update("creative_job", jobId, { step: "Đang chấm Review và gửi duyệt" });
  audit(bizId, actor, "edit_video.finalized", { type: "creative_job", id: jobId }, { version: v.n });
  try { await completeVideoJob(jobId, res); } catch (e) {
    mutate(job.workdir, (cur) => { delete cur.finalized; });
    update("creative_job", jobId, { status: "editing", step: "Gửi duyệt lỗi — thử lại" });
    throw e;
  }
  return editSessionView(bizId, jobId);
}

// ---------------------------------------------------------------- xem (API)
/** Đường dẫn file phiên bản (cho API phát video). */
export function editVersionFile(bizId: string, jobId: string, n: number): string {
  const job = sessionJob(bizId, jobId);
  const v = readSession(job.workdir)?.versions.find((x) => x.n === n);
  if (!v || !existsSync(v.file)) throw new AppError("NOT_FOUND", "Không thấy phiên bản này", 404);
  return v.file;
}

export function editSessionView(bizId: string, jobId: string) {
  const job = sessionJob(bizId, jobId);
  const s = readSession(job.workdir);
  const input = job.input as CreativeInput;
  const busy = !!s && s.messages.some((m) => m.status === "queued" || m.status === "running");
  return {
    id: job.id, title: job.title, status: job.status as string, step: job.step as string | null, error: job.error as string | null,
    createdAt: job.created_at, startedAt: job.started_at ?? null, endedAt: job.ended_at ?? null,
    mode: s?.mode ?? input.edit?.mode ?? "video", aspect: input.video?.aspect ?? "9:16", channels: input.channels, brand: input.brand,
    sources: (s?.sources ?? []).map((x) => ({ n: x.n, name: x.name, origin: x.origin, durationSec: x.durationSec, width: x.width, height: x.height, hasAudio: x.hasAudio })),
    messages: s?.messages ?? [],
    versions: (s?.versions ?? []).map((v) => ({ n: v.n, at: v.at, command: v.command, summary: v.summary, changes: v.changes, durationSec: v.durationSec, width: v.width, height: v.height, skills: v.skills, music: v.music ?? null, url: `/v1/edit-video/sessions/${job.id}/video/${v.n}` })),
    music: s ? musicView(sessionMusic(s, input)) : null,
    renderer: s ? rendererOf(s) : "remotion" as EditRenderer, approvePlan: !!s?.approvePlan, plan: s?.plan ?? null,
    presenter: s?.presenter ?? null, presenterJob: s?.presenterJob ?? null,
    awaitingPlan: s?.plan?.status === "shown" && !s.versions.length,
    finalized: s?.finalized ?? null,
    running: runningVideoJobs.has(job.id), busy,
    canCommand: ["queued", "running", "editing", "failed", "blocked"].includes(job.status),
    canFinalize: job.status === "editing" && !busy && !!s?.versions.length,
    log: ((job.log ?? []) as Row[]).slice(-40),
    approval: q.get<Row>("SELECT id, status FROM approval WHERE subject_type = 'creative_job' AND subject_id = ? ORDER BY created_at DESC LIMIT 1", job.id) ?? null,
  };
}

export function listEditSessions(bizId: string) {
  return q.all<Row>("SELECT id, title, status, step, error, created_at, workdir FROM creative_job WHERE biz_id = ? AND tool = ? ORDER BY created_at DESC LIMIT 30", bizId, EDIT_TOOL)
    .map((j) => { const s = readSession(j.workdir); return { id: j.id, title: j.title, status: j.status as string, step: j.step as string | null, error: j.error as string | null, createdAt: j.created_at, versions: s?.versions.length ?? 0, mode: s?.mode ?? "video" }; });
}

/** Video Flow đã làm xong — chọn làm nguồn edit (thành phẩm hoặc từng clip cảnh). */
export function flowVideosForEdit(bizId: string) {
  return q.all<Row>(`SELECT j.id, j.title, j.tool, j.workdir, j.created_at, a.duration, a.width, a.height FROM creative_job j JOIN creative_asset a ON a.id = j.asset_id
    WHERE j.biz_id = ? AND j.status IN ('done','approved','drafted') AND a.kind = 'video' ORDER BY j.created_at DESC LIMIT 40`, bizId)
    .map((j) => ({ jobId: j.id, title: j.title, tool: j.tool, durationSec: Math.round((j.duration ?? 0) * 10) / 10, width: j.width, height: j.height, clips: j.workdir ? savedClips(j.workdir).length : 0, createdAt: j.created_at }));
}

export function editVideoStatus(bizId: string) {
  const st = videoAiStatus();
  const hf = hyperframesStatus();
  const cfg = q.get<Row>("SELECT enabled FROM agent_config WHERE biz_id = ? AND agent_key = ?", bizId, VIDEO_EDITOR_AGENT);
  return {
    remotion: st.remotion.installed, packages: packagesOf(REMOTION_NEWS), hyperframes: hf, engine: skillEngineStatus(), whisper: st.whisper.installed, tts: st.tts.installed,
    /** Video repo / tool AI (taki-reel): cần FFmpeg + Google Chrome (đã có vì Chrome Flow / Facebook). */ reel: { ready: hf.ffmpeg, ffmpeg: hf.ffmpeg },
    agentEnabled: cfg ? !!cfg.enabled : true, cliReady: effectiveProvider(bizId).provider === "claude_cli",
    uploadable: UPLOADABLE_AGENTS[VIDEO_EDITOR_AGENT],
  };
}
