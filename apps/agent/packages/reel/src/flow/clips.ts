import fs from 'node:fs';
import path from 'node:path';
import { type Brand, loadBrand, loadLexicon, PATHS } from '../config.ts';
import { transcribeFiles } from '../captions/index.ts';
import { layoutFor, type Script } from '../schema.ts';
import { ensureDir, exists, log, must, normWord, pool, probe, readJson, writeJson } from '../util.ts';
import { parseNarration } from '../voice/narration.ts';

/**
 * Người dẫn quay bằng Google Flow: nhân vật "@me" (đã quét mặt + giọng người dẫn trên Flow) — mỗi cảnh 1 prompt "@me … lời thoại".
 *  - prepare: xuất prompt @me (flow/prompts.txt, mỗi dòng 1 clip) + lời thoại trơn (flow/kich-ban.txt)
 *  - collect: lấy clip người dẫn (mặc định <phiên>/nguon/ — Edit video tự đặt clip của job Flow vào đây), chép lời từng clip,
 *    GHÉP ĐÚNG CẢNH theo lời thoại (không cần đúng thứ tự), chuẩn hoá 1080×1920 để dựng
 */

const tidy = (s: string) => {
  let t = s.replace(/\s+/g, ' ').replace(/\s+([,.!?…;:])/g, '$1').trim();
  if (!/[.!?…]$/.test(t)) t += '.';
  return t;
};

/** Lời đọc của cảnh dạng nói cho giọng máy (bỏ [n], lấy cách đọc trong {Hiển thị|cách đọc}), kết thúc bằng dấu câu. */
export function spokenLine(narration: string, dir?: string | null): string {
  return tidy(parseNarration(narration, loadLexicon(dir)).spokenText);
}

/** Lời người dẫn nói trong clip Flow / clip tự quay: chữ hiển thị (người thật đọc "Browser Use", không đọc "Brao-xơ Diu"). */
export function presenterLine(narration: string): string {
  return tidy(parseNarration(narration).tokens.map((t) => t.display).join(' '));
}

/** Cỡ cảnh + cảm xúc cho từng clip: cảnh mặt kín khung luân phiên cận trung / cận mặt (như nhiều góc máy), cảm xúc theo vai trò cảnh. */
export function flowHints(script: Script, i: number): { khung: string; cam_xuc: string } {
  const sc = script.scenes[i];
  const lay = layoutFor(sc, true);
  const fullIdx = script.scenes.slice(0, i).filter((x) => layoutFor(x, true) === 'full').length;
  const khung =
    lay === 'full'
      ? fullIdx % 2 === 0
        ? 'khung dọc 9:16 cận trung (từ ngực trở lên)'
        : 'khung dọc 9:16 cận mặt (từ vai trở lên), máy hơi nghiêng'
      : 'khung dọc 9:16 cận trung (từ ngực trở lên), đầu ở giữa khung';
  let cam_xuc = 'giải thích rõ ràng, tay minh hoạ tự nhiên';
  if (i === 0) cam_xuc = 'mở đầu gấp gáp, nhấn mạnh như vừa phát hiện điều quan trọng, tay ra hiệu mạnh';
  else if (sc.type === 'tasks') cam_xuc = 'than thở, hơi bực bội, đếm từng việc trên ngón tay';
  else if (sc.type === 'hook') cam_xuc = sc.tag_color === 'red' ? 'nghiêm túc, nhấn giọng cảnh báo, giơ một ngón tay' : 'hào hứng, bất ngờ, nhướn mày';
  else if (sc.type === 'repo' || sc.type === 'stat') cam_xuc = 'tự tin, hào hứng giới thiệu';
  else if (sc.type === 'quote' || sc.type === 'contrast') cam_xuc = 'chậm lại một nhịp, chốt ý chắc chắn, gật đầu';
  else if (sc.type === 'cta') cam_xuc = 'thân thiện, cười tươi, chỉ tay xuống phía dưới khung hình';
  if (i === script.scenes.length - 1 && sc.type !== 'cta') cam_xuc = 'thân thiện, cười tươi';
  return { khung, cam_xuc };
}

/** Prompt Flow cho 1 câu: thay {line} (và {khung}, {cam_xuc} nếu có) trong mẫu của kênh (brand.flow.prompt). */
export function flowPrompt(template: string, line: string, hints: { khung?: string; cam_xuc?: string } = {}): string {
  const safe = line.replace(/"/g, "'");
  const t = template
    .replace('{khung}', hints.khung ?? 'khung dọc 9:16 cận trung (từ ngực trở lên)')
    .replace('{cam_xuc}', hints.cam_xuc ?? 'hào hứng như đang chia sẻ cho bạn bè');
  return t.includes('{line}') ? t.replace('{line}', safe) : `${t} "${safe}"`;
}

export function prepareFlow(dir: string, script: Script, brand?: Brand) {
  const fdir = ensureDir(path.join(dir, 'flow'));
  const lines = script.scenes.map((s) => presenterLine(s.narration));
  const text = lines.join('\n');
  fs.writeFileSync(path.join(fdir, 'kich-ban.txt'), text + '\n');
  const template = (brand ?? loadBrand(dir)).flow.prompt;
  const prompts = lines.map((l, i) => flowPrompt(template, l, flowHints(script, i)));
  fs.writeFileSync(path.join(fdir, 'prompts.txt'), prompts.join('\n') + '\n');
  const warn: string[] = [];
  lines.forEach((l, i) => {
    const n = l.split(/\s+/).length;
    if (n > 28) warn.push(`Cảnh ${i + 1}: ${n} từ (> 28) — clip Flow khoảng 8 giây không nói hết, tách cảnh.`);
  });
  writeJson(path.join(fdir, 'started.json'), { at: new Date().toISOString(), scenes: lines.length });
  return { text, lines, prompts, warn, file: path.join(fdir, 'kich-ban.txt'), promptsFile: path.join(fdir, 'prompts.txt') };
}

/* ---------------------------------------------------------------- ghép clip ↔ cảnh */
const syl = (s: string) => s.split(/\s+/).map(normWord).filter(Boolean);

/** Độ giống nhau 0–1 giữa lời kịch bản và lời chép được (F1 theo âm tiết). */
export function similarity(a: string, b: string): number {
  const A = syl(a);
  const B = syl(b);
  if (!A.length || !B.length) return 0;
  const bag = new Map<string, number>();
  for (const x of B) bag.set(x, (bag.get(x) ?? 0) + 1);
  let common = 0;
  for (const x of A) {
    const n = bag.get(x) ?? 0;
    if (n > 0) {
      common++;
      bag.set(x, n - 1);
    }
  }
  return (2 * common) / (A.length + B.length);
}

/** Gán clip cho cảnh: cặp giống nhất trước, mỗi clip/cảnh dùng 1 lần. */
export function matchClips(lines: string[], texts: string[], min = 0.35): (number | null)[] {
  const pairs: { s: number; c: number; v: number }[] = [];
  lines.forEach((l, s) => texts.forEach((t, c) => pairs.push({ s, c, v: similarity(l, t) })));
  pairs.sort((x, y) => y.v - x.v);
  const out: (number | null)[] = lines.map(() => null);
  const used = new Set<number>();
  for (const p of pairs) {
    if (p.v < min) break;
    if (out[p.s] != null || used.has(p.c)) continue;
    out[p.s] = p.c;
    used.add(p.c);
  }
  return out;
}

export type ClipInfo = { scene: number; file: string; src: string; duration: number; text: string; score: number };

/** Tìm clip mới trong thư mục (mặc định Downloads) từ lúc bắt đầu làm Flow; giải nén .zip nếu có. */
function findCandidates(from: string, since: number): string[] {
  const list: { f: string; t: number }[] = [];
  for (const name of fs.readdirSync(from)) {
    const f = path.join(from, name);
    let st: fs.Stats;
    try {
      st = fs.statSync(f);
    } catch {
      continue;
    }
    if (!st.isFile() || st.mtimeMs < since) continue;
    if (/\.(mp4|mov|webm)$/i.test(name)) list.push({ f, t: st.mtimeMs });
  }
  return list.sort((a, b) => a.t - b.t).map((x) => x.f);
}

export async function collectClips(dir: string, script: Script, brand: Brand, opts: { from?: string; since?: string; files?: string[] } = {}) {
  const lines = script.scenes.map((s) => presenterLine(s.narration));
  // mặc định: clip Edit video đã đặt sẵn ở <phiên>/nguon/ (lấy hết, không lọc theo giờ); --from = thư mục khác (vd Downloads)
  const nguon = path.join(dir, 'nguon');
  const useNguon = !opts.from && !opts.files?.length && fs.existsSync(nguon);
  const started = exists(path.join(dir, 'flow', 'started.json')) ? readJson<{ at: string }>(path.join(dir, 'flow', 'started.json')).at : null;
  const since = useNguon ? 0 : opts.since ? Date.parse(opts.since) : started ? Date.parse(started) : Date.now() - 6 * 3600_000;
  const from = opts.from ? path.resolve(opts.from) : useNguon ? nguon : PATHS.downloads;

  // .zip (Flow đôi khi tải gói) → giải nén vào flow/unzip
  const zips = fs.existsSync(from) ? fs.readdirSync(from).filter((n) => /\.zip$/i.test(n) && fs.statSync(path.join(from, n)).mtimeMs >= since) : [];
  const unz = ensureDir(path.join(dir, 'flow', 'unzip'));
  for (const z of zips) await must(process.platform === 'win32' ? 'tar' : 'unzip', process.platform === 'win32' ? ['-xf', path.join(from, z), '-C', unz] : ['-o', '-q', path.join(from, z), '-d', unz]).catch(() => null);

  const cands = opts.files?.length ? opts.files.map((f) => path.resolve(f)) : [...findCandidates(from, since), ...findCandidates(unz, 0)];
  if (!cands.length) throw new Error(`Không thấy clip người dẫn trong ${from}${since ? ` từ ${new Date(since).toLocaleString('vi-VN')}` : ''}. Tạo clip trên Flow bằng prompt @me (flow/prompts.txt) rồi chọn các clip đó làm nguồn của phiên edit.`);
  log.info(`${cands.length} clip ứng viên → chép lời để ghép đúng cảnh`);

  // chép lời trên bản sao audio (nhanh, không đụng file gốc)
  const tdir = ensureDir(path.join(dir, 'flow', 'probe'));
  const wavs = await pool(cands, 3, async (f, i) => {
    const w = path.join(tdir, `c${String(i + 1).padStart(2, '0')}.wav`);
    if (!exists(w)) await must('ffmpeg', ['-v', 'error', '-y', '-i', f, '-vn', '-ac', '1', '-ar', '16000', w]);
    return w;
  });
  const tr = await transcribeFiles(wavs, brand);
  const texts = wavs.map((w) => tr.get(w)?.text ?? '');
  const match = matchClips(lines, texts);

  const cdir = ensureDir(path.join(dir, 'clips'));
  const infos: ClipInfo[] = [];
  const missing: number[] = [];
  await pool(
    match.map((c, s) => ({ c, s })),
    2,
    async ({ c, s }) => {
      if (c == null) {
        missing.push(s + 1);
        return;
      }
      const out = path.join(cdir, `s${String(s + 1).padStart(2, '0')}.mp4`);
      // 1080×1920, 30fps, keyframe dày → tua từng khung nhanh và chính xác khi dựng
      await must('ffmpeg', ['-v', 'error', '-y', '-i', cands[c], '-vf', 'fps=30,scale=1080:1920:force_original_aspect_ratio=increase:flags=lanczos,crop=1080:1920,setsar=1',
        '-c:v', 'libx264', '-preset', 'veryfast', '-crf', '17', '-g', '10', '-bf', '0', '-pix_fmt', 'yuv420p', '-c:a', 'aac', '-ar', '48000', '-ac', '2', '-b:a', '192k', out]);
      const p = await probe(out);
      infos.push({ scene: s, file: path.relative(dir, out), src: cands[c], duration: p.duration, text: texts[c], score: +similarity(lines[s], texts[c]).toFixed(2) });
    },
  );
  infos.sort((a, b) => a.scene - b.scene);
  writeJson(path.join(dir, 'clips.json'), { collected: new Date().toISOString(), clips: infos, missing });
  for (const i of infos) (i.score < 0.6 ? log.warn : log.ok)(`Cảnh ${i.scene + 1} ← ${path.basename(i.src)} (khớp ${Math.round(i.score * 100)}%, ${i.duration.toFixed(1)}s)`);
  if (missing.length) log.warn(`Thiếu clip cho cảnh: ${missing.join(', ')} — tạo lại trên Flow rồi chạy collect lần nữa.`);
  const unused = cands.filter((_, k) => !match.includes(k));
  if (unused.length) log.dim(`Không dùng ${unused.length} clip: ${unused.map((f) => path.basename(f)).join(', ')}`);
  return { clips: infos, missing };
}
