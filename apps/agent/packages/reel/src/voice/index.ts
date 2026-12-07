import fs from 'node:fs';
import path from 'node:path';
import { type Brand, loadLexicon, PATHS, pythonFor, VIDEO } from '../config.ts';
import { type Chunk, cueCount, type Scene, type SceneTiming, type Script, type Timeline, type Word } from '../schema.ts';
import { ensureDir, exists, hash, log, must, normWord, probe, readJson, writeJson } from '../util.ts';
import { alignTokens, parseNarration, type TtsWord } from './narration.ts';

const PY = path.join(PATHS.src, 'voice', 'edge_tts_batch.py');
const TTS_PY = () => pythonFor('tts');

/** Thời lượng tối thiểu theo loại cảnh (giây) — cảnh nhiều chữ cần đủ lâu để đọc/pause. */
const MIN_DUR: Partial<Record<Scene['type'], number>> = {
  hook: 1.8,
  prompt: 2.8,
  cta: 2.6,
  scroll: 3.2,
  terminal: 2.6,
  code: 2.8,
  compare: 2.6,
  chat: 3,
  cards: 2.8,
  tasks: 2.6,
  contrast: 2.6,
};
const TAIL = 0.22; // nghỉ sau câu trước khi sang cảnh mới


export async function buildVoice(dir: string, script: Script, brand: Brand): Promise<Timeline> {
  const vdir = ensureDir(path.join(dir, 'voice'));
  const lexicon = loadLexicon(dir);
  const voice = script.voice || brand.voice.name;
  const parsed = script.scenes.map((sc) => parseNarration(sc.narration, lexicon));

  // 1) TTS — chỉ đọc lại cảnh có lời đổi (cache theo hash)
  const jobs: { id: string; text: string; voice: string; rate: string; pitch: string }[] = [];
  parsed.forEach((p, i) => {
    const id = `s${String(i + 1).padStart(2, '0')}`;
    const key = hash(JSON.stringify([p.spokenText, voice, brand.voice.rate, brand.voice.pitch]));
    const metaPath = path.join(vdir, `${id}.meta.json`);
    const ok =
      exists(path.join(vdir, `${id}.mp3`)) &&
      exists(path.join(vdir, `${id}.words.json`)) &&
      exists(metaPath) &&
      readJson<{ key: string }>(metaPath).key === key;
    if (!ok) jobs.push({ id, text: p.spokenText, voice, rate: brand.voice.rate, pitch: brand.voice.pitch });
  });
  if (jobs.length) {
    log.info(`TTS ${jobs.length}/${parsed.length} cảnh (${voice}, ${brand.voice.rate})`);
    const spec = path.join(vdir, 'jobs.json');
    writeJson(spec, { out_dir: vdir, jobs });
    const t0 = Date.now() - 1000;
    let failure: Error | null = null;
    // Python tự giới hạn 180 giây/cảnh; đây là lưới an toàn (+2 phút cho uv tải gói lần đầu).
    const timeoutMs = 120_000 + jobs.length * 200_000;
    let buf = '';
    const progress = (chunk: string) => {
      buf += chunk;
      const lines = buf.split('\n');
      buf = lines.pop() ?? '';
      for (const l of lines) {
        try {
          const m = JSON.parse(l) as { ok?: string; retry?: string; attempt?: number; error?: string; split?: string; parts?: number; fail?: string };
          if (m.ok) {
            log.dim(`TTS ${m.ok} ✓`);
            // ghi cache ngay: lệnh bị dừng giữa chừng thì lần sau không đọc lại cảnh đã xong
            const j = jobs.find((x) => x.id === m.ok);
            if (j) writeJson(path.join(vdir, `${j.id}.meta.json`), { key: hash(JSON.stringify([j.text, j.voice, j.rate, j.pitch])) });
          }
          else if (m.retry) log.dim(`TTS ${m.retry}: thử lại lần ${m.attempt} (${m.error})`);
          else if (m.split) log.dim(`TTS ${m.split}: tách ${m.parts} đoạn để đọc`);
          else if (m.fail) log.warn(`TTS ${m.fail} lỗi: ${m.error}`);
        } catch {
          /* dòng không phải JSON */
        }
      }
    };
    await must(TTS_PY().cmd, [...TTS_PY().pre, '-I', PY, spec], { timeoutMs, onStdout: progress }).catch((e) => (failure = e));
    // ghi cache cho cảnh đã đọc xong (kể cả khi cảnh khác lỗi) để lần chạy lại chỉ đọc phần thiếu
    for (const j of jobs) {
      const mp3 = path.join(vdir, `${j.id}.mp3`);
      if (exists(mp3) && fs.statSync(mp3).mtimeMs >= t0) {
        writeJson(path.join(vdir, `${j.id}.meta.json`), { key: hash(JSON.stringify([j.text, j.voice, j.rate, j.pitch])) });
      }
    }
    if (failure) throw failure;
  } else {
    log.dim('TTS: dùng lại audio đã có');
  }

  // 2) căn thời gian
  const scenes: SceneTiming[] = [];
  const words: Word[] = [];
  let t = 0;
  for (let i = 0; i < script.scenes.length; i++) {
    const sc = script.scenes[i];
    const id = `s${String(i + 1).padStart(2, '0')}`;
    const audio = path.join(vdir, `${id}.mp3`);
    const tts = readJson<TtsWord[]>(path.join(vdir, `${id}.words.json`));
    const timed = alignTokens(parsed[i].tokens, tts);
    const audioDur = (await probe(audio)).duration;
    const speechEnd = Math.min(audioDur, tts.length ? tts.at(-1)!.end : audioDur);
    const last = i === script.scenes.length - 1;
    let dur = speechEnd + (last ? 0.9 : TAIL) + (sc.hold ?? 0);
    dur = Math.max(dur, MIN_DUR[sc.type] ?? 1.4);
    // làm tròn theo khung hình để cảnh bắt đầu đúng frame
    dur = Math.round(dur * VIDEO.fps) / VIDEO.fps;

    const emph = new Set(
      (sc.emphasis ?? []).flatMap((e) => e.split(/\s+/)).map(normWord).filter(Boolean),
    );
    for (const tk of timed) {
      const n = normWord(tk.display);
      words.push({
        text: tk.display,
        start: +(t + tk.start).toFixed(3),
        end: +(t + tk.end).toFixed(3),
        scene: i,
        emph: emph.has(n) || /\d/.test(tk.display),
      });
    }

    // mốc hiện từng ý
    const nCue = cueCount(sc);
    const cues: number[] = [];
    const explicit = parsed[i].cueTokens;
    for (let c = 1; c <= Math.max(nCue, explicit.size ? Math.max(...explicit.keys()) : 0); c++) {
      const ti = explicit.get(c);
      if (ti != null && timed[ti]) cues.push(+(t + timed[ti].start).toFixed(3));
      else {
        // chia đều trong 15%–80% thời gian nói
        const a = 0.15 * speechEnd;
        const b = 0.8 * speechEnd;
        const k = Math.max(nCue, 1);
        cues.push(+(t + a + ((b - a) * (c - 1)) / Math.max(k - 1, 1)).toFixed(3));
      }
    }
    // cue phải tăng dần
    for (let c = 1; c < cues.length; c++) if (cues[c] < cues[c - 1]) cues[c] = cues[c - 1] + 0.3;

    scenes.push({
      index: i,
      type: sc.type,
      start: +t.toFixed(3),
      end: +(t + dur).toFixed(3),
      speechEnd: +(t + speechEnd).toFixed(3),
      audio: path.relative(dir, audio),
      cues,
    });
    t += dur;
  }

  const timeline: Timeline = {
    width: VIDEO.width,
    height: VIDEO.height,
    fps: VIDEO.fps,
    duration: +t.toFixed(3),
    scenes,
    words,
    chunks: chunkWords(words),
  };
  writeJson(path.join(dir, 'timeline.json'), timeline);
  log.ok(`Giọng đọc: ${scenes.length} cảnh, ${timeline.duration.toFixed(1)}s, ${words.length} từ`);
  return timeline;
}

/** Gom từ thành cụm phụ đề 1–4 từ (≤ 20 ký tự, chữ in hoa trong hộp), ngắt ở dấu câu / khoảng lặng / đổi cảnh. */
export function chunkWords(words: Word[], maxWords = 4, maxChars = 20, gap = 0.4): Chunk[] {
  const chunks: Chunk[] = [];
  let cur: Chunk | null = null;
  let chars = 0;
  for (const w of words) {
    const prev = cur?.words.at(-1);
    const brk =
      !cur ||
      !prev ||
      cur.words.length >= maxWords ||
      chars + w.text.length + 1 > maxChars ||
      w.scene !== cur.scene ||
      w.start - prev.end > gap ||
      /[.!?,:;…]["')]?$/.test(prev.text);
    if (brk) {
      cur = { start: w.start, end: w.end, scene: w.scene, words: [] };
      chunks.push(cur);
      chars = 0;
    }
    cur!.words.push(w);
    cur!.end = w.end;
    chars += w.text.length + 1;
  }
  for (let i = 0; i < chunks.length; i++) {
    const next = chunks[i + 1];
    const hold = chunks[i].end + 0.45;
    chunks[i].end = +(next ? Math.min(next.start, hold) : hold).toFixed(3);
  }
  return chunks;
}

/** Xoá audio cũ khi người dùng muốn đọc lại toàn bộ (vd đổi giọng). */
export function clearVoice(dir: string) {
  const v = path.join(dir, 'voice');
  if (fs.existsSync(v)) fs.rmSync(v, { recursive: true, force: true });
}
