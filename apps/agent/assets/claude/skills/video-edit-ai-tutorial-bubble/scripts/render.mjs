// Render timeline.json through engine/index.html with headless Chrome, pipe JPEG frames into ffmpeg.
// usage: node render.mjs <timeline.json> <out.mp4> [--from 0] [--to 10] [--still 12.5 still.jpg] [--audio mix.wav]
import fs from 'node:fs';
import path from 'node:path';
import { spawn } from 'node:child_process';
import { pathToFileURL, fileURLToPath } from 'node:url';
import puppeteer from 'puppeteer-core';

const args = process.argv.slice(2);
const opt = (k, d) => { const i = args.indexOf(k); return i >= 0 ? args[i + 1] : d; };
const [tlPath, outPath] = args;
const here = path.dirname(fileURLToPath(import.meta.url));
const tlDir = path.dirname(path.resolve(tlPath));
const tl = JSON.parse(fs.readFileSync(tlPath, 'utf8'));
tl.base = pathToFileURL(tlDir).href + '/';
if (typeof tl.captions === 'string') tl.captions = JSON.parse(fs.readFileSync(path.resolve(tlDir, tl.captions), 'utf8'));
const W = tl.width || 1280, H = tl.height || 720, fps = tl.fps || 30;
if (tl.aroll && !tl.aroll.count) tl.aroll.count = fs.readdirSync(path.resolve(tlDir, path.dirname(tl.aroll.frames))).filter(f => f.endsWith('.jpg')).length;

const CHROME = process.env.CHROME_PATH || [
  '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
  '/Applications/Chromium.app/Contents/MacOS/Chromium',
  '/usr/bin/google-chrome', '/usr/bin/chromium',
].find(p => fs.existsSync(p));

const browser = await puppeteer.launch({
  executablePath: CHROME, headless: true,
  args: ['--allow-file-access-from-files', '--disable-web-security', '--force-color-profile=srgb', '--hide-scrollbars'],
});
const page = await browser.newPage();
await page.setViewport({ width: W, height: H, deviceScaleFactor: 1 });
page.on('console', m => { if (m.type() === 'error' || m.type() === 'warn') console.error('[page]', m.text()); });
await page.goto(pathToFileURL(path.join(here, '..', 'engine', 'index.html')).href, { waitUntil: 'networkidle0' });
await page.evaluate(t => window.init(t), tl);

const still = opt('--still');
if (still) {
  await page.evaluate(t => window.renderFrame(t), +still);
  fs.writeFileSync(args[args.indexOf('--still') + 2] || outPath, await page.screenshot({ type: 'jpeg', quality: 92 }));
  await browser.close();
  process.exit(0);
}

const t0 = +opt('--from', 0), t1 = +opt('--to', tl.duration);
const n = Math.round((t1 - t0) * fps);
const audio = opt('--audio', tl.audio?.mix ? path.resolve(tlDir, tl.audio.mix) : null);
const ff = spawn('ffmpeg', [
  '-v', 'error', '-y', '-f', 'image2pipe', '-framerate', String(fps), '-c:v', 'mjpeg', '-i', '-',
  ...(audio ? ['-ss', String(t0), '-t', String(t1 - t0), '-i', audio] : []),
  '-map', '0:v', ...(audio ? ['-map', '1:a', '-c:a', 'aac', '-b:a', '192k', '-ar', '48000'] : []),
  '-c:v', 'libx264', '-preset', 'medium', '-crf', '17', '-pix_fmt', 'yuv420p', '-r', String(fps), '-movflags', '+faststart', '-shortest', outPath,
], { stdio: ['pipe', 'inherit', 'inherit'] });

const started = Date.now();
for (let i = 0; i < n; i++) {
  const t = t0 + i / fps;
  await page.evaluate(x => window.renderFrame(x), t);
  const buf = await page.screenshot({ type: 'jpeg', quality: 93 });
  if (!ff.stdin.write(buf)) await new Promise(r => ff.stdin.once('drain', r));
  if (i % 60 === 0) process.stdout.write(`\r${t.toFixed(1)}s / ${t1}s  (${((Date.now() - started) / 1000).toFixed(0)}s elapsed)`);
}
ff.stdin.end();
await new Promise(r => ff.on('close', r));
await browser.close();
console.log(`\ndone -> ${outPath}`);
