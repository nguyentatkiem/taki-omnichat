import fs from 'node:fs';
import path from 'node:path';
import type { Brand } from '../config.ts';
import type { Research, Script, Timeline } from '../schema.ts';
import { ensureDir, log, must, probe, writeJson } from '../util.ts';
import { mixAudio } from './audio.ts';
import { captureStills, captureVideo } from './capture.ts';
import { compose } from './compose.ts';

/** music: file nhạc nền (null = không nhạc; bỏ trống = theo kenh.json). out: file video ra (mặc định <phiên>/video.mp4). */
export type RenderOpts = { workers?: number; music?: string | null; qaOnly?: boolean; out?: string };

export async function renderVideo(dir: string, script: Script, research: Research | null, tl: Timeline, brand: Brand, opts: RenderOpts = {}) {
  const html = path.join(dir, 'composition.html');
  const qa = ensureDir(path.join(dir, 'qa'));

  log.step('Âm thanh');
  await mixAudio(dir, tl, brand, { music: opts.music, script });
  log.ok('mix.m4a');

  log.step('Dựng khung hình');
  fs.writeFileSync(html, await compose(dir, script, research, tl, brand));

  // ảnh kiểm tra: mỗi cảnh 1 khung (lúc mọi thứ đã hiện) + ảnh bìa
  const shots = tl.scenes.map((s) => {
    const t = Math.min(s.end - 0.05, s.start + Math.max(0.9, (s.speechEnd - s.start) * 0.85));
    return { t, file: path.join(qa, `s${String(s.index + 1).padStart(2, '0')}.jpg`) };
  });
  const cover = path.join(dir, 'cover.jpg');
  const warnings = await captureStills(html, [{ t: Math.min(0.75, tl.scenes[0].end - 0.05), file: cover }, ...shots]);
  await contactSheet(shots.map((s) => s.file), path.join(qa, 'contact.jpg'));
  writeJson(path.join(qa, 'warnings.json'), warnings);
  for (const w of warnings) log.warn(w);
  if (opts.qaOnly) {
    log.ok(`Ảnh kiểm tra: ${path.join(qa, 'contact.jpg')}`);
    return { video: null, cover, warnings };
  }

  const silent = path.join(dir, '.video.mp4');
  await captureVideo(html, tl.duration, silent, opts.workers);

  const video = opts.out ? path.resolve(opts.out) : path.join(dir, 'video.mp4');
  await must('ffmpeg', ['-v', 'error', '-y', '-i', silent, '-i', path.join(dir, 'mix.m4a'), '-map', '0:v', '-map', '1:a',
    '-c:v', 'copy', '-c:a', 'copy', '-shortest', '-movflags', '+faststart', video]);
  fs.rmSync(silent, { force: true });
  const p = await probe(video);
  log.ok(`${path.basename(video)} — ${p.width}×${p.height}, ${p.duration.toFixed(1)}s, ${(fs.statSync(video).size / 1e6).toFixed(1)} MB`);

  // caption đăng bài
  const tags = script.hashtags.map((h) => (h.startsWith('#') ? h : `#${h}`)).join(' ');
  fs.writeFileSync(path.join(dir, 'caption.txt'), `${script.caption.trim()}\n\n${tags}\n` + (script.pinned_comment ? `\n--- Bình luận ghim ---\n${script.pinned_comment.trim()}\n` : ''));
  return { video, cover, warnings };
}

async function contactSheet(files: string[], out: string) {
  const cols = Math.min(5, files.length);
  const rows = Math.ceil(files.length / cols);
  const args = ['-v', 'error', '-y'];
  files.forEach((f) => args.push('-i', f));
  const blanks = cols * rows - files.length;
  const layout: string[] = [];
  for (let i = 0; i < cols * rows; i++) layout.push(`${(i % cols) * 274}_${Math.floor(i / cols) * 484}`);
  let inputs = files.map((_, i) => `[s${i}]`).join('');
  const extra: string[] = [];
  for (let b = 0; b < blanks; b++) {
    extra.push(`color=c=white:s=270x480:d=1[b${b}]`);
    inputs += `[b${b}]`;
  }
  const build = (numbered: boolean) => {
    // Đánh số cảnh cần filter drawtext (ffmpeg build có libfreetype); thiếu thì bỏ số, ảnh QA vẫn dùng được.
    const scaled = files.map((_, i) => `[${i}:v]scale=270:-2${numbered ? `,drawtext=text='${i + 1}':x=10:y=10:fontsize=30:fontcolor=yellow:box=1:boxcolor=black@0.6:boxborderw=6` : ''}[s${i}]`);
    return [...scaled, ...extra, `${inputs}xstack=inputs=${cols * rows}:layout=${layout.join('|')}:fill=white[out]`].join(';');
  };
  const run = (numbered: boolean) => must('ffmpeg', [...args, '-filter_complex', build(numbered), '-map', '[out]', '-frames:v', '1', '-q:v', '3', out]);
  try { await run(true); } catch { await run(false); }
}
