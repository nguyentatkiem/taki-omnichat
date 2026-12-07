import { copyFileSync, existsSync, mkdirSync, readFileSync, renameSync, rmSync, writeFileSync } from "node:fs";
import { basename, join } from "node:path";
import { audit } from "@dotaka/db";
import { AppError, nowIso } from "@dotaka/shared";
import { DATA_DIR, assertMediaInputPath, probeVideo } from "./creative.ts";
import { bgmFiles } from "./video-ai.ts";

/**
 * THƯ VIỆN NHẠC NỀN cho Edit video AI:
 *  - nhạc Sếp tự tải lên → data/music/ (+ library.json: tên, mô tả mood để AI chọn cho đúng);
 *  - nhạc có sẵn của hệ thống (thư mục songs của MoneyPrinterTurbo, nếu đã cài).
 * Phiên edit dùng 1 bài Sếp chỉ định, hoặc để AI tự chọn bài hợp video từ cả thư viện, hoặc không nhạc.
 */
export const AUDIO_RE = /\.(mp3|m4a|wav)$/i;
export type MusicTrack = { id: string; name: string; mood: string; durationSec: number; source: "sep" | "system"; path: string; addedAt: string | null };
type IndexEntry = { name: string; mood: string; durationSec: number; addedAt: string };

export const musicDir = () => process.env.MUSIC_DIR ?? join(DATA_DIR, "music");
const indexFile = () => join(musicDir(), "library.json");
function readIndex(): Record<string, IndexEntry> {
  try { return JSON.parse(readFileSync(indexFile(), "utf8")); } catch { return {}; }
}
function writeIndex(ix: Record<string, IndexEntry>) {
  mkdirSync(musicDir(), { recursive: true });
  writeFileSync(`${indexFile()}.tmp`, JSON.stringify(ix, null, 1));
  renameSync(`${indexFile()}.tmp`, indexFile());
}
const niceName = (file: string) => basename(file).replace(/^[0-9a-f]{12}_/i, "").replace(/\.[^.]+$/, "").replace(/[_-]+/g, " ").trim();
const SAFE_ID = /^(sys-)?[\w.-]+$/;
/** Thời lượng nhạc có sẵn: đo 1 lần (ffprobe) rồi nhớ trong tiến trình. */
const sysDur = new Map<string, number>();

export function musicLibrary(): MusicTrack[] {
  const ix = readIndex();
  const mine: MusicTrack[] = Object.entries(ix)
    .filter(([file]) => existsSync(join(musicDir(), file)))
    .map(([file, e]) => ({ id: file, name: e.name, mood: e.mood, durationSec: e.durationSec, source: "sep" as const, path: join(musicDir(), file), addedAt: e.addedAt }))
    .sort((a, b) => String(b.addedAt).localeCompare(String(a.addedAt)));
  const sys: MusicTrack[] = bgmFiles().map((p) => {
    if (!sysDur.has(p)) sysDur.set(p, Math.round(probeVideo(p).duration));
    return { id: `sys-${basename(p)}`, name: `Nhạc có sẵn · ${niceName(p)}`, mood: "", durationSec: sysDur.get(p)!, source: "system" as const, path: p, addedAt: null };
  });
  return [...mine, ...sys];
}

export function musicTrack(id: string): MusicTrack {
  const t = SAFE_ID.test(id) ? musicLibrary().find((x) => x.id === id) : undefined;
  if (!t) throw new AppError("NO_MUSIC", "Không thấy bài nhạc này trong thư viện (có thể đã bị xoá) — chọn bài khác", 404);
  return t;
}

/** Nhạc Sếp tải lên (qua /v1/uploads/stream) → chuyển vào thư viện nhạc, kèm tên + mood để AI hiểu bài này hợp video nào. */
export function addMusic(bizId: string, p: { path: string; name?: string; mood?: string }, actor: string): MusicTrack {
  const src = assertMediaInputPath(p.path);
  if (!existsSync(src)) throw new AppError("NO_FILE", "Không thấy tệp nhạc vừa tải lên — tải lại");
  if (!AUDIO_RE.test(src)) throw new AppError("BAD_TYPE", "Nhạc nền chỉ nhận mp3, m4a hoặc wav");
  const meta = probeVideo(src);
  if (!(meta.duration > 1) || !meta.hasAudio) throw new AppError("BAD_AUDIO", "Tệp này không đọc được âm thanh (hỏng hoặc không phải nhạc)");
  mkdirSync(musicDir(), { recursive: true });
  const file = basename(src);
  const dest = join(musicDir(), file);
  copyFileSync(src, dest);
  rmSync(src, { force: true });
  const ix = readIndex();
  ix[file] = { name: (p.name?.trim() || niceName(file)).slice(0, 80), mood: (p.mood ?? "").trim().slice(0, 200), durationSec: Math.round(meta.duration), addedAt: nowIso() };
  writeIndex(ix);
  audit(bizId, actor, "music.added", undefined, { file, name: ix[file].name, durationSec: ix[file].durationSec });
  return musicTrack(file);
}

/** Xoá bài Sếp đã tải lên (nhạc có sẵn của hệ thống không xoá ở đây). Video đã dựng không bị ảnh hưởng. */
export function deleteMusic(bizId: string, id: string, actor: string) {
  const t = musicTrack(id);
  if (t.source !== "sep") throw new AppError("NOT_MINE", "Chỉ xoá được nhạc Sếp tải lên", 400);
  rmSync(t.path, { force: true });
  const ix = readIndex();
  delete ix[id];
  writeIndex(ix);
  audit(bizId, actor, "music.deleted", undefined, { file: id });
}
