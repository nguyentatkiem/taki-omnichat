import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { type Brand, loadLexicon, PATHS, pythonFor } from '../config.ts';
import type { Chunk, Word } from '../schema.ts';
import { ensureDir, hash, log, must, normWord, probe, readJson, writeJson } from '../util.ts';
import { chunkWords } from '../voice/index.ts';
import { alignTokens, parseNarration, type TtsWord } from '../voice/narration.ts';

const PY = path.join(PATHS.src, 'captions', 'transcribe.py');
/** Model chép lời: faster-whisper trong venv tools/video của TAKI (hoặc mlx-whisper khi chạy ngoài TAKI trên Mac chip Apple). */
const STT_MODEL = process.env.REEL_STT_MODEL || 'large-v3-turbo';

export function transcribeEngine(): { engine: 'mlx' | 'faster'; model: string } {
  return { engine: pythonFor('stt').engine, model: STT_MODEL };
}

export type Transcript = { text: string; words: TtsWord[] };

/** Chép lời nhiều file (cache cạnh file: <file>.words.json theo hash nội dung + model). */
export async function transcribeFiles(files: string[], _brand?: Brand): Promise<Map<string, Transcript>> {
  const eng = transcribeEngine();
  const py = pythonFor('stt');
  const res = new Map<string, Transcript>();
  const jobs: { in: string; out: string }[] = [];
  const keys = new Map<string, string>();
  for (const f of files) {
    const st = fs.statSync(f);
    const key = hash(`${eng.engine}:${eng.model}:${st.size}:${st.mtimeMs}`);
    const out = `${f}.words.json`;
    keys.set(f, key);
    if (fs.existsSync(out)) {
      const j = readJson<Transcript & { key?: string }>(out);
      if (j.key === key) {
        res.set(f, j);
        continue;
      }
    }
    jobs.push({ in: f, out });
  }
  if (jobs.length) {
    log.info(`Chép lời ${jobs.length} file (${eng.engine}-whisper ${eng.model}; lần đầu tải model ~1,6GB)…`);
    const spec = path.join(os.tmpdir(), `reel-stt-${process.pid}-${Date.now()}.json`);
    writeJson(spec, { engine: eng.engine, model: eng.model, language: 'vi', files: jobs });
    try {
      await must(py.cmd, [...py.pre, '-I', PY, spec], { timeoutMs: 3_600_000 });
    } finally {
      fs.rmSync(spec, { force: true });
    }
    for (const j of jobs) {
      const t = readJson<Transcript>(j.out);
      writeJson(j.out, { ...t, key: keys.get(j.in) });
      res.set(j.in, t);
    }
  }
  return res;
}

/**
 * Gắn mốc thời gian từ bản chép lời vào ĐÚNG chữ của kịch bản (sửa lỗi nghe sai như "Clốt" → "Claude").
 * Không có kịch bản → dùng nguyên chữ chép lời.
 */
export function wordsFromTranscript(t: Transcript, scriptText?: string | null, dir?: string | null): TtsWord[] {
  if (!scriptText) return t.words.map((w) => ({ ...w }));
  const parsed = parseNarration(scriptText, loadLexicon(dir));
  const timed = alignTokens(parsed.tokens, t.words);
  return timed.map((x) => ({ text: x.display, start: x.start, end: x.end }));
}

/* ---------------------------------------------------------------- SRT / ASS */
const ts = (s: number, sep = ',') => {
  const ms = Math.max(0, Math.round(s * 1000));
  const h = Math.floor(ms / 3600000);
  const m = Math.floor((ms % 3600000) / 60000);
  const sec = Math.floor((ms % 60000) / 1000);
  const r = ms % 1000;
  const p = (n: number, l = 2) => String(n).padStart(l, '0');
  return `${p(h)}:${p(m)}:${p(sec)}${sep}${p(r, 3)}`;
};
const clean = (w: string) => w.replace(/^["“'(]+|[.,;:"”')]+$/g, '');

export function toSrt(chunks: Chunk[]): string {
  return chunks.map((c, i) => `${i + 1}\n${ts(c.start)} --> ${ts(c.end)}\n${c.words.map((w) => clean(w.text)).join(' ')}\n`).join('\n');
}

/** "#FFD84D" → "&H004DD8FF" (ASS là BGR). */
const assColor = (hex: string) => {
  const h = hex.replace('#', '');
  return `&H00${h.slice(4, 6)}${h.slice(2, 4)}${h.slice(0, 2)}`.toUpperCase();
};
const assTime = (s: number) => {
  const cs = Math.max(0, Math.round(s * 100));
  const h = Math.floor(cs / 360000);
  const m = Math.floor((cs % 360000) / 6000);
  const sec = Math.floor((cs % 6000) / 100);
  return `${h}:${String(m).padStart(2, '0')}:${String(sec).padStart(2, '0')}.${String(cs % 100).padStart(2, '0')}`;
};

/**
 * Phụ đề karaoke kiểu reel: cụm 1–3 từ, từ đang nói tô màu nổi bật, từ khoá màu nhấn, bật nhẹ khi cụm mới hiện.
 * Dọc 9:16 → chữ nằm cuối dải an toàn (~y 1330); ngang 16:9 → sát đáy.
 */
export function toAss(chunks: Chunk[], brand: Brand, w = 1080, h = 1920): string {
  const portrait = h >= w;
  const size = Math.round((portrait ? 76 : 66) * (w / (portrait ? 1080 : 1920)));
  const marginV = portrait ? Math.round(h * (590 / 1920)) : Math.round(h * 0.08);
  const HL = assColor(brand.colors.highlight);
  const EM = assColor(brand.colors.accent);
  const head = `[Script Info]
ScriptType: v4.00+
PlayResX: ${w}
PlayResY: ${h}
WrapStyle: 0
ScaledBorderAndShadow: yes

[V4+ Styles]
Format: Name, Fontname, Fontsize, PrimaryColour, SecondaryColour, OutlineColour, BackColour, Bold, Italic, Underline, StrikeOut, ScaleX, ScaleY, Spacing, Angle, BorderStyle, Outline, Shadow, Alignment, MarginL, MarginR, MarginV, Encoding
Style: Reel,Be Vietnam Pro Black,${size},&H00FFFFFF,&H00FFFFFF,&H00000000,&H78000000,0,0,0,0,100,100,0,0,1,${Math.round(size * 0.09)},${Math.round(size * 0.05)},2,${Math.round(w * 0.06)},${Math.round(w * 0.06)},${marginV},1

[Events]
Format: Layer, Start, End, Style, Name, MarginL, MarginR, MarginV, Effect, Text
`;
  const lines: string[] = [];
  for (const c of chunks) {
    c.words.forEach((_, i) => {
      const start = i === 0 ? c.start : c.words[i].start;
      const end = i < c.words.length - 1 ? c.words[i + 1].start : c.end;
      if (end - start < 0.02) return;
      const text = c.words
        .map((w, k) => {
          const t = clean(w.text).replace(/[{}\\]/g, '');
          if (k === i) return `{\\c${HL}}${t}{\\c&H00FFFFFF&}`;
          if (w.emph) return `{\\c${EM}}${t}{\\c&H00FFFFFF&}`;
          return t;
        })
        .join(' ');
      const pop = i === 0 ? '{\\fscx82\\fscy82\\t(0,140,\\fscx100\\fscy100)}' : '';
      lines.push(`Dialogue: 0,${assTime(start)},${assTime(end)},Reel,,0,0,0,,${pop}${text}`);
    });
  }
  return head + lines.join('\n') + '\n';
}

/** Phụ đề cho 1 video bất kỳ: chép lời → (khớp kịch bản) → .srt + .ass (+ bản gắn chữ nếu burn). */
export async function captionVideo(video: string, brand: Brand, opts: { script?: string | null; burn?: boolean; outDir?: string } = {}) {
  const abs = path.resolve(video);
  const outDir = ensureDir(opts.outDir ? path.resolve(opts.outDir) : path.dirname(abs));
  const base = path.join(outDir, path.basename(abs, path.extname(abs)));
  const t = (await transcribeFiles([abs], brand)).get(abs)!;
  const words = wordsFromTranscript(t, opts.script);
  const all: Word[] = words.map((w) => ({ ...w, scene: 0, emph: /\d/.test(w.text) }));
  const chunks = chunkWords(all);
  const p = await probe(abs);
  fs.writeFileSync(`${base}.srt`, toSrt(chunks));
  fs.writeFileSync(`${base}.ass`, toAss(chunks, brand, p.width ?? 1080, p.height ?? 1920));
  writeJson(`${base}.words.timed.json`, all);
  log.ok(`${path.basename(base)}.srt / .ass — ${chunks.length} cụm, ${all.length} từ`);
  let burned: string | null = null;
  if (opts.burn) {
    burned = `${base}.phude.mp4`;
    // chạy trong thư mục ra để đường dẫn trong filter không có dấu ":" (Windows)
    await must(
      'ffmpeg',
      ['-v', 'error', '-y', '-i', abs, '-vf', `subtitles=${path.basename(base)}.ass:fontsdir=${path.relative(outDir, PATHS.fonts).split(path.sep).join('/')}`,
        '-c:v', 'libx264', '-crf', '18', '-preset', 'medium', '-pix_fmt', 'yuv420p', '-c:a', 'copy', '-movflags', '+faststart', path.basename(burned)],
      { cwd: outDir, timeoutMs: 3_600_000 },
    );
    log.ok(`Video có phụ đề: ${burned}`);
  }
  return { srt: `${base}.srt`, ass: `${base}.ass`, burned, words: all.length, text: t.text };
}

/** Phụ đề cho video đã dựng trong thư mục việc: dùng sẵn mốc từ timeline (không cần chép lời). */
export function captionsFromTimeline(dir: string, brand: Brand) {
  const tl = readJson<{ chunks: Chunk[] }>(path.join(dir, 'timeline.json'));
  fs.writeFileSync(path.join(dir, 'captions.srt'), toSrt(tl.chunks));
  fs.writeFileSync(path.join(dir, 'captions.ass'), toAss(tl.chunks, brand));
  return { srt: path.join(dir, 'captions.srt'), ass: path.join(dir, 'captions.ass') };
}

export const _test = { ts, assColor, normWord };
