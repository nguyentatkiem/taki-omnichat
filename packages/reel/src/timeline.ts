import path from 'node:path';
import { type Brand, loadLexicon, VIDEO } from './config.ts';
import { transcribeFiles, wordsFromTranscript } from './captions/index.ts';
import type { ClipInfo } from './flow/clips.ts';
import { cueCount, layoutFor, type Scene, type SceneTiming, type Script, type Timeline, type Word } from './schema.ts';
import { ensureDir, exists, log, must, normWord, readJson, writeJson } from './util.ts';
import { buildVoice, chunkWords } from './voice/index.ts';
import { parseNarration } from './voice/narration.ts';

const MIN_DUR: Partial<Record<Scene['type'], number>> = { hook: 1.6, prompt: 2.6, cta: 2.6, scroll: 3, terminal: 2.4, code: 2.6, compare: 2.4, chat: 2.8, cards: 2.6, tasks: 2.4, contrast: 2.4 };


/** Dòng thời gian: giọng máy (Edge TTS) hoặc clip người dẫn quay bằng Google Flow. */
export async function buildTimeline(dir: string, script: Script, brand: Brand): Promise<Timeline> {
  return script.presenter ? buildPresenterTimeline(dir, script, brand) : buildVoice(dir, script, brand);
}

/** Đoạn có tiếng nói trong clip [từ, tới] (giây): bỏ lặng đầu/cuối, cắt khoảng ngập ngừng > gap giữa hai từ. */
export function speechSegments(asr: { start: number; end: number }[], clipDur: number, gap = 0.32): [number, number][] {
  if (!asr.length) return [[0, clipDur]];
  const PRE = 0.08;
  const POST = 0.07;
  const segs: [number, number][] = [[Math.max(0, asr[0].start - PRE), 0]];
  for (let k = 1; k < asr.length; k++) {
    if (asr[k].start - asr[k - 1].end > gap) {
      segs[segs.length - 1][1] = asr[k - 1].end + POST;
      segs.push([asr[k].start - PRE, 0]);
    }
  }
  segs[segs.length - 1][1] = Math.min(clipDur, asr.at(-1)!.end + 0.18);
  return segs.filter(([a, b]) => b - a > 0.05);
}

async function buildPresenterTimeline(dir: string, script: Script, brand: Brand): Promise<Timeline> {
  const cj = path.join(dir, 'clips.json');
  if (!exists(cj)) throw new Error('Chưa có clips.json — làm bước Google Flow rồi chạy `reel flow collect <thư mục>` trước khi dựng.');
  const { clips } = readJson<{ clips: ClipInfo[] }>(cj);
  const byScene = new Map(clips.map((c) => [c.scene, c]));
  const missing = script.scenes.map((_, i) => i).filter((i) => !byScene.has(i) || !exists(path.join(dir, byScene.get(i)!.file)));
  if (missing.length) throw new Error(`Thiếu clip người dẫn cho cảnh ${missing.map((i) => i + 1).join(', ')} — tạo lại trên Flow rồi \`reel flow collect\`.`);

  const files = script.scenes.map((_, i) => path.join(dir, byScene.get(i)!.file));
  const tr = await transcribeFiles(files, brand);
  const vdir = ensureDir(path.join(dir, 'voice'));
  const lex = loadLexicon(dir);

  const scenes: SceneTiming[] = [];
  const words: Word[] = [];
  let t = 0;
  const spd = brand.presenter.speed;
  for (let i = 0; i < script.scenes.length; i++) {
    const sc = script.scenes[i];
    const clip = byScene.get(i)!;
    const file = files[i];
    const tk = wordsFromTranscript(tr.get(file)!, sc.narration, dir);
    const asr = tr.get(file)!.words;
    // đoạn giữ lại trong clip: bỏ khoảng lặng đầu/cuối + khoảng ngập ngừng giữa câu (jump cut)
    const segs = speechSegments(asr, clip.duration, brand.presenter.cut_gaps ? brand.presenter.gap : Infinity);
    // cảnh quá ngắn / có hold → kéo dài đoạn cuối (nếu clip còn hình)
    const want = Math.max(MIN_DUR[sc.type] ?? 1.4, 0) * spd;
    let kept = segs.reduce((n, s) => n + (s[1] - s[0]), 0);
    const extra = Math.max(want - kept, (sc.hold ?? 0) * spd);
    if (extra > 0) {
      const last = segs[segs.length - 1];
      const room = clip.duration - last[1];
      last[1] += Math.min(extra, room);
      kept = segs.reduce((n, s) => n + (s[1] - s[0]), 0);
    }
    // bản đồ thời gian clip → thời gian cảnh (giây, đã tính tốc độ)
    const map: [number, number, number][] = []; // [bắt đầu trong cảnh, từ giây clip, tới giây clip]
    let acc = 0;
    for (const [a, b] of segs) {
      map.push([+(acc / spd).toFixed(3), +a.toFixed(3), +b.toFixed(3)]);
      acc += b - a;
    }
    const local = (x: number) => {
      for (let k = map.length - 1; k >= 0; k--) {
        const [l0, a, b] = map[k];
        if (x >= a - 0.12) return l0 + (Math.min(x, b) - a) / spd;
      }
      return 0;
    };
    let dur = Math.round((kept / spd) * VIDEO.fps) / VIDEO.fps;

    const wav = path.join(vdir, `s${String(i + 1).padStart(2, '0')}.wav`);
    const parts = segs.map(([a, b], k) => `[0:a]atrim=${a.toFixed(3)}:${b.toFixed(3)},asetpts=PTS-STARTPTS,afade=t=in:d=0.012,afade=t=out:st=${Math.max(0, b - a - 0.02).toFixed(3)}:d=0.02[p${k}]`);
    const graph = `${parts.join(';')};${segs.map((_, k) => `[p${k}]`).join('')}concat=n=${segs.length}:v=0:a=1${spd !== 1 ? `,atempo=${spd}` : ''}[a]`;
    await must('ffmpeg', ['-v', 'error', '-y', '-i', file, '-filter_complex', graph, '-map', '[a]', '-ac', '2', '-ar', '48000', wav]);

    const emph = new Set((sc.emphasis ?? []).flatMap((e) => e.split(/\s+/)).map(normWord).filter(Boolean));
    tk.forEach((w) =>
      words.push({
        text: w.text,
        start: +(t + local(w.start)).toFixed(3),
        end: +(t + Math.max(local(w.start) + 0.05, local(w.end))).toFixed(3),
        scene: i,
        emph: emph.has(normWord(w.text)) || /\d/.test(w.text),
      }),
    );
    const speechEnd = asr.length ? local(asr.at(-1)!.end) : dur;
    // mốc [n] theo vị trí từ trong lời thoại
    const parsed = parseNarration(sc.narration, lex);
    const nCue = cueCount(sc);
    const cues: number[] = [];
    for (let c = 1; c <= Math.max(nCue, parsed.cueTokens.size ? Math.max(...parsed.cueTokens.keys()) : 0); c++) {
      const ti = parsed.cueTokens.get(c);
      const at = ti != null && tk[ti] ? local(tk[ti].start) : 0.15 * speechEnd + ((0.65 * speechEnd) * (c - 1)) / Math.max(nCue - 1, 1);
      cues.push(+(t + Math.max(0, at)).toFixed(3));
    }
    for (let c = 1; c < cues.length; c++) if (cues[c] < cues[c - 1]) cues[c] = cues[c - 1] + 0.3;

    // đổi khung (zoom in/out như đổi góc máy): ở mỗi chỗ cắt, và cứ ~2,2 giây ở đầu một từ
    const punches: number[] = map.slice(1).map((m) => m[0]);
    const starts = tk.map((w) => local(w.start)).filter((x) => x > 0.6 && x < dur - 0.5);
    let last = 0;
    for (const x of [...punches, ...starts].sort((a, b) => a - b)) {
      if (punches.includes(x)) last = x;
      else if (x - last >= 2.2 && !punches.some((p) => Math.abs(p - x) < 1)) {
        punches.push(x);
        last = x;
      }
    }
    punches.sort((a, b) => a - b);

    dur = Math.max(dur, Math.round((speechEnd + 0.12) * VIDEO.fps) / VIDEO.fps);
    scenes.push({
      index: i,
      type: sc.type,
      start: +t.toFixed(3),
      end: +(t + dur).toFixed(3),
      speechEnd: +(t + Math.min(dur, speechEnd)).toFixed(3),
      audio: path.relative(dir, wav),
      cues,
      clip: clip.file,
      clipIn: map[0][1],
      clipMap: map,
      clipSpeed: spd,
      punches: punches.map((p) => +p.toFixed(3)),
      layout: layoutFor(sc, true),
    });
    t += dur;
  }
  const timeline: Timeline = { width: VIDEO.width, height: VIDEO.height, fps: VIDEO.fps, duration: +t.toFixed(3), scenes, words, chunks: chunkWords(words) };
  writeJson(path.join(dir, 'timeline.json'), timeline);
  log.ok(`Người dẫn: ${scenes.length} clip, ${timeline.duration.toFixed(1)}s, ${words.length} từ`);
  return timeline;
}
