#!/usr/bin/env node
/**
 * taki-reel — lệnh của Edit Video Agent (chế độ "Repo GitHub / tool AI") và của skill video-edit-reel-repo.
 * Mọi lệnh làm việc trong THƯ MỤC PHIÊN được truyền vào (data/creative/<job>/).
 */
import fs from 'node:fs';
import path from 'node:path';
import { parseArgs } from 'node:util';
import { renderCards } from './cards.ts';
import { captionsFromTimeline, captionVideo, transcribeEngine } from './captions/index.ts';
import { loadBrand, PATHS, pythonFor } from './config.ts';
import { addHistory, discover } from './discover.ts';
import { collectClips, prepareFlow } from './flow/clips.ts';
import { renderVideo } from './render/index.ts';
import { parseRepoRef } from './research/github.ts';
import { researchRepo } from './research/index.ts';
import { lintScript, type Research, type Script, ScriptSchema } from './schema.ts';
import { buildTimeline } from './timeline.ts';
import { ensureDir, exists, log, readJson, run, today } from './util.ts';
import { clearVoice } from './voice/index.ts';

const HELP = `taki-reel — dựng reel 9:16 chia sẻ tool AI / repo GitHub / gói câu lệnh

  taki-reel discover [--since daily|weekly|monthly] [--limit 15]      repo đang hot (GitHub Trending)
  taki-reel repo <link | owner/repo> <thư mục phiên>                   → research.json + assets/ (ảnh trang, GIF demo…)
  taki-reel lint <thư mục phiên>                                       kiểm script.json
  taki-reel cards <thư mục phiên>                                      → cards/*.png (ảnh thẻ 1080×1920)
  taki-reel flow-script <thư mục phiên>                                → flow/prompts.txt (mỗi dòng 1 prompt "@me … lời thoại" dán vào Flow)
  taki-reel clips <thư mục phiên> [--from <thư mục>] [--files a.mp4]   ghép clip người dẫn ↔ cảnh → clips.json
  taki-reel render <thư mục phiên> [--out v1.mp4] [--music <file>|auto|none] [--qa] [--revoice]   (auto = beat tự tạo, không bản quyền)
  taki-reel phude <video> [--script-file kich-ban.txt] [--burn]        phụ đề karaoke cho video bất kỳ
  taki-reel guide                                                      đường dẫn hướng dẫn viết script.json
  taki-reel doctor`;

const { values: o, positionals: pos } = parseArgs({
  allowPositionals: true,
  options: {
    since: { type: 'string' },
    limit: { type: 'string' },
    out: { type: 'string' },
    'out-dir': { type: 'string' },
    music: { type: 'string' },
    qa: { type: 'boolean' },
    revoice: { type: 'boolean' },
    workers: { type: 'string' },
    from: { type: 'string' },
    files: { type: 'string', multiple: true },
    script: { type: 'string' },
    'script-file': { type: 'string' },
    burn: { type: 'boolean' },
    json: { type: 'boolean' },
    help: { type: 'boolean', short: 'h' },
  },
});

function sessionDir(d: string | undefined, must = true): string {
  if (!d) throw new Error('Thiếu <thư mục phiên>.');
  const abs = path.resolve(d);
  if (must && !exists(path.join(abs, 'script.json')) && !exists(path.join(abs, 'research.json'))) throw new Error(`Không thấy research.json / script.json trong ${abs}`);
  return abs;
}

function loadResearch(dir: string): Research {
  const p = path.join(dir, 'research.json');
  return exists(p) ? readJson<Research>(p) : { kind: 'topic', created: today(), topic: path.basename(dir), repos: [], assets: [] };
}

/** script.json → kiểm cấu trúc + ngữ nghĩa; in lỗi/cảnh báo dễ hiểu để agent tự sửa. */
function checkScript(dir: string, research: Research): { script: Script | null; errors: string[]; warnings: string[] } {
  const p = path.join(dir, 'script.json');
  if (!exists(p)) return { script: null, errors: ['Chưa có script.json'], warnings: [] };
  let raw: unknown;
  try {
    raw = JSON.parse(fs.readFileSync(p, 'utf8'));
  } catch (e) {
    return { script: null, errors: [`script.json không phải JSON hợp lệ: ${(e as Error).message}`], warnings: [] };
  }
  const parsed = ScriptSchema.safeParse(raw);
  if (!parsed.success) return { script: null, errors: parsed.error.issues.slice(0, 12).map((i) => `${i.path.join('.')}: ${i.message}`), warnings: [] };
  const lint = lintScript(parsed.data, new Set(research.assets.map((a) => a.id)), new Set(research.repos.map((r) => r.full_name)));
  const fmt = (l: { scene?: number; msg: string }) => (l.scene != null ? `Cảnh ${l.scene + 1}: ${l.msg}` : l.msg);
  return { script: parsed.data, errors: lint.filter((l) => l.level === 'error').map(fmt), warnings: lint.filter((l) => l.level === 'warn').map(fmt) };
}

function loadScript(dir: string): Script {
  const { script, errors, warnings } = checkScript(dir, loadResearch(dir));
  for (const w of warnings) log.warn(w);
  if (!script || errors.length) throw new Error(`script.json chưa hợp lệ:\n- ${errors.join('\n- ')}`);
  return script;
}

async function main() {
  const cmd = pos[0];
  if (!cmd || o.help) return console.log(HELP);

  switch (cmd) {
    case 'discover': {
      const c = await discover({ since: (o.since as 'weekly') ?? 'weekly', limit: o.limit ? +o.limit : 15 });
      if (o.json) return console.log(JSON.stringify(c, null, 1));
      console.log('  #  điểm    +sao   ★tổng  repo');
      c.forEach((x, i) => console.log(`${String(i + 1).padStart(3)} ${String(x.score).padStart(6)} ${String(x.gained).padStart(7)} ${String(x.stars).padStart(7)}  ${x.full_name} — ${x.description.slice(0, 80)}${x.why ? `  [${x.why}]` : ''}`));
      return;
    }
    case 'repo': {
      if (!pos[1] || !pos[2]) throw new Error('Dùng: taki-reel repo <link | owner/repo> <thư mục phiên>');
      const dir = ensureDir(path.resolve(pos[2]));
      await researchRepo(parseRepoRef(pos[1]), dir);
      console.log(`→ ${path.join(dir, 'research.json')}`);
      return;
    }
    case 'lint': {
      const dir = sessionDir(pos[1]);
      const { errors, warnings } = checkScript(dir, loadResearch(dir));
      errors.forEach((e) => log.err(e));
      warnings.forEach((w) => log.warn(w));
      if (!errors.length) log.ok(`script.json hợp lệ${warnings.length ? ` (${warnings.length} cảnh báo)` : ''}`);
      process.exitCode = errors.length ? 1 : 0;
      return;
    }
    case 'cards': {
      const dir = sessionDir(pos[1]);
      await renderCards(dir, loadResearch(dir), loadBrand(dir), exists(path.join(dir, 'script.json')) ? loadScript(dir) : null);
      return;
    }
    case 'flow-script': {
      const dir = sessionDir(pos[1]);
      const r = prepareFlow(dir, loadScript(dir), loadBrand(dir));
      r.prompts.forEach((p, i) => console.log(`Cảnh ${i + 1}: ${p}`));
      for (const w of r.warn) log.warn(w);
      log.ok(`→ ${r.promptsFile} (prompt @me, mỗi dòng 1 clip) · ${r.file} (lời thoại trơn)`);
      return;
    }
    case 'clips': {
      const dir = sessionDir(pos[1]);
      const r = await collectClips(dir, loadScript(dir), loadBrand(dir), { from: o.from, since: o.since, files: o.files });
      if (r.missing.length) process.exitCode = 2;
      return;
    }
    case 'render': {
      const dir = sessionDir(pos[1]);
      const brand = loadBrand(dir);
      const research = loadResearch(dir);
      const script = loadScript(dir);
      if (o.revoice) clearVoice(dir);
      log.step(script.presenter ? 'Dòng thời gian từ clip người dẫn' : 'Giọng đọc');
      const tl = await buildTimeline(dir, script, brand);
      const music = o.music === undefined ? undefined : o.music === 'none' ? null : o.music === 'auto' ? 'auto' : path.resolve(o.music);
      const r = await renderVideo(dir, script, research, tl, brand, { workers: o.workers ? +o.workers : undefined, music, qaOnly: o.qa, out: o.out });
      if (!o.qa) {
        captionsFromTimeline(dir, brand);
        if (research.repos.length) addHistory({ id: research.repos.map((x) => x.full_name).join('+'), date: today(), dir, format: script.format, title: script.title });
        console.log(`\n✅ ${r.video}\n   ảnh bìa: ${r.cover}\n   kiểm tra: ${path.join(dir, 'qa', 'contact.jpg')} (+ qa/s01.jpg…)\n   caption: ${path.join(dir, 'caption.txt')} · phụ đề: ${path.join(dir, 'captions.srt')}`);
      }
      return;
    }
    case 'phude': {
      if (!pos[1] || !fs.existsSync(pos[1])) throw new Error('Dùng: taki-reel phude <video> [--script-file f] [--burn]');
      const scriptText = o['script-file'] ? fs.readFileSync(o['script-file'], 'utf8') : o.script;
      await captionVideo(pos[1], loadBrand(o['out-dir'] ?? path.dirname(path.resolve(pos[1]))), { script: scriptText, burn: o.burn, outDir: o['out-dir'] });
      return;
    }
    case 'guide':
      console.log(PATHS.guide);
      return;
    case 'doctor': {
      const tts = pythonFor('tts');
      const stt = pythonFor('stt');
      const checks: [string, () => Promise<string>][] = [
        ['ffmpeg', async () => (await run('ffmpeg', ['-version'])).stdout.split('\n')[0]],
        ['Giọng máy (edge-tts)', async () => (await run(tts.cmd, [...tts.pre, '-I', '-c', 'import edge_tts;print(edge_tts.__version__)'])).stdout.trim() || 'lỗi'],
        ['Chép lời', async () => `${transcribeEngine().engine}-whisper ${transcribeEngine().model} (${stt.cmd === 'uv' ? 'uv' : 'venv tools/video'})`],
        ['Chrome dựng hình', async () => {
          const { launchBrowser } = await import('./browser.ts');
          const b = await launchBrowser();
          const v = b.version();
          await b.close();
          return v;
        }],
        ['Font', async () => `${fs.readdirSync(PATHS.fonts).filter((f) => f.endsWith('.ttf')).length} file`],
        ['Hướng dẫn kịch bản', async () => (exists(PATHS.guide) ? PATHS.guide : Promise.reject(new Error(`thiếu ${PATHS.guide}`)))],
      ];
      for (const [name, fn] of checks) {
        try {
          log.ok(`${name}: ${await fn()}`);
        } catch (e) {
          log.err(`${name}: ${(e as Error).message.split('\n')[0]}`);
        }
      }
      return;
    }
    default:
      console.log(HELP);
      process.exitCode = 1;
  }
}

main().catch((e) => {
  log.err((e as Error).message);
  if (process.env.DEBUG) console.error(e);
  process.exit(1);
});
