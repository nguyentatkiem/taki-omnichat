import { spawn } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import type { Browser, Page } from 'playwright-core';
import { launchBrowser } from '../browser.ts';
import { VIDEO } from '../config.ts';
import { log, must } from '../util.ts';

export async function openComposition(browser: Browser, htmlPath: string): Promise<{ page: Page; warnings: string[] }> {
  const page = await browser.newPage({ viewport: { width: VIDEO.width, height: VIDEO.height }, deviceScaleFactor: 1 });
  const errors: string[] = [];
  page.on('pageerror', (e) => errors.push(String(e)));
  await page.goto(pathToFileURL(htmlPath).href, { waitUntil: 'load' });
  try {
    await page.waitForFunction(() => (window as unknown as { __ready?: boolean }).__ready === true, null, { timeout: 60_000 });
  } catch {
    throw new Error(`Trang dựng không sẵn sàng sau 60s.${errors.length ? ' Lỗi JS: ' + errors.join(' | ') : ''}`);
  }
  if (errors.length) throw new Error('Lỗi JS trong composition: ' + errors.join(' | '));
  const warnings = await page.evaluate(() => (window as unknown as { __warnings: string[] }).__warnings || []);
  return { page, warnings };
}

/** Một khung (tua + chụp) bình thường mất vài chục ms; quá mức này coi là kẹt (đã gặp 09/11/2026: 4 luồng cùng đứng ở 70%). */
export const FRAME_TIMEOUT_MS = 30_000;
export class FrameStall extends Error {}

function withTimeout<T>(p: Promise<T>, ms: number, msg: string): Promise<T> {
  let timer: NodeJS.Timeout | undefined;
  return Promise.race([p, new Promise<never>((_, rej) => (timer = setTimeout(() => rej(new FrameStall(msg)), ms)))]).finally(() => clearTimeout(timer));
}

async function renderRange(htmlPath: string, from: number, to: number, outFile: string, onFrame: () => void, frameTimeoutMs = FRAME_TIMEOUT_MS) {
  const browser = await launchBrowser();
  let ff: ReturnType<typeof spawn> | null = null;
  try {
    const { page } = await openComposition(browser, htmlPath);
    const cdp = await page.context().newCDPSession(page);
    const enc = spawn(
      'ffmpeg',
      ['-v', 'error', '-y', '-f', 'image2pipe', '-framerate', String(VIDEO.fps), '-c:v', 'mjpeg', '-i', '-',
        '-c:v', 'libx264', '-preset', 'veryfast', '-crf', '17', '-pix_fmt', 'yuv420p', '-r', String(VIDEO.fps), outFile],
      { stdio: ['pipe', 'ignore', 'pipe'] },
    );
    ff = enc;
    let ffErr = '';
    let exited = false;
    enc.stderr!.on('data', (d) => (ffErr += d));
    enc.stdin!.on('error', () => {}); // ffmpeg thoát giữa chừng → EPIPE; lỗi thật báo qua `done`
    const done = new Promise<void>((res, rej) =>
      enc.on('close', (c) => {
        exited = true;
        if (c === 0) res();
        else rej(new Error(`ffmpeg segment lỗi (mã ${c}): ${ffErr.slice(-800)}`));
      }),
    );
    done.catch(() => {}); // lỗi được báo ở `await done` — không để Node coi là lỗi bị bỏ quên
    const closed = done.then(
      () => {},
      () => {},
    ); // 1 promise dùng chung khi chờ 'drain' (không gắn thêm listener 'close' mỗi khung)
    for (let f = from; f < to; f++) {
      const t = f / VIDEO.fps;
      const shot = await withTimeout(
        (async () => {
          const r = await cdp.send('Runtime.evaluate', { expression: `window.__seekAsync(${t})`, awaitPromise: true });
          if (r.exceptionDetails) throw new Error(`Lỗi khi tua tới ${t.toFixed(2)}s: ${r.exceptionDetails.text}`);
          return cdp.send('Page.captureScreenshot', { format: 'jpeg', quality: 92, optimizeForSpeed: true });
        })(),
        frameTimeoutMs,
        `khung ${f} (${t.toFixed(2)}s) quá ${Math.round(frameTimeoutMs / 1000)} giây chưa chụp được`,
      );
      if (exited) {
        await done; // ffmpeg đã thoát → ném lỗi của nó thay vì chờ 'drain' mãi
        throw new Error(`ffmpeg dừng sớm ở khung ${f}: ${ffErr.slice(-400)}`);
      }
      const buf = Buffer.from(shot.data, 'base64');
      if (!enc.stdin!.write(buf) && !exited) {
        let onDrain: () => void = () => {};
        await Promise.race([new Promise<void>((r) => enc.stdin!.once('drain', (onDrain = () => r()))), closed]);
        enc.stdin!.off('drain', onDrain);
      }
      onFrame();
    }
    enc.stdin!.end();
    await done;
  } finally {
    if (ff && ff.exitCode === null && ff.signalCode === null) ff.kill('SIGKILL');
    await withTimeout(browser.close(), 15_000, 'đóng Chrome').catch(() => {}); // Chrome kẹt thì bỏ qua, Playwright dọn khi thoát
  }
}

/** Chụp toàn bộ khung hình bằng N trình duyệt song song → video không tiếng. */
export async function captureVideo(htmlPath: string, duration: number, outFile: string, workers?: number, frameTimeoutMs = FRAME_TIMEOUT_MS) {
  const total = Math.ceil(duration * VIDEO.fps);
  const n = Math.max(1, Math.min(workers ?? Math.max(2, Math.floor(os.cpus().length / 2)), 6, Math.ceil(total / 60)));
  const segDir = path.join(path.dirname(outFile), '.segments');
  fs.rmSync(segDir, { recursive: true, force: true });
  fs.mkdirSync(segDir, { recursive: true });
  const per = Math.ceil(total / n);
  const doneBySeg = new Array<number>(n).fill(0);
  let lastPct = -1;
  const t0 = Date.now();
  const tick = (k: number) => () => {
    doneBySeg[k]++;
    const doneFrames = doneBySeg.reduce((a, b) => a + b, 0);
    const pct = Math.floor((doneFrames / total) * 10) * 10;
    if (pct !== lastPct) {
      lastPct = pct;
      process.stdout.write(`\r  khung ${doneFrames}/${total} (${pct}%) `);
    }
  };
  const segs: string[] = [];
  const jobs: Promise<void>[] = [];
  for (let k = 0; k < n; k++) {
    const from = k * per;
    const to = Math.min(total, from + per);
    if (from >= to) break;
    const seg = path.join(segDir, `seg${k}.mp4`);
    segs.push(seg);
    // Đoạn bị kẹt → mở Chrome mới dựng lại đoạn đó 1 lần; vẫn kẹt thì báo lỗi rõ ràng (không treo mãi).
    jobs.push(
      renderRange(htmlPath, from, to, seg, tick(k), frameTimeoutMs).catch(async (e) => {
        if (!(e instanceof FrameStall)) throw e;
        log.warn(`Luồng ${k + 1}: ${e.message} — mở Chrome mới, dựng lại đoạn này`);
        doneBySeg[k] = 0;
        try {
          await renderRange(htmlPath, from, to, seg, tick(k), frameTimeoutMs);
        } catch (e2) {
          if (!(e2 instanceof FrameStall)) throw e2;
          throw new Error(
            `Chụp khung bị kẹt 2 lần (${e2.message}). Thường do máy ngủ / gập nắp khi đang dựng, ổ đĩa gần đầy hoặc Chrome lỗi — ` +
              'để máy thức (cắm sạc, không gập nắp), giải phóng ổ đĩa rồi chạy lại lệnh.',
          );
        }
      }),
    );
  }
  await Promise.all(jobs);
  process.stdout.write('\n');
  const list = path.join(segDir, 'list.txt');
  fs.writeFileSync(list, segs.map((s) => `file '${s.replace(/'/g, "'\\''")}'`).join('\n'));
  await must('ffmpeg', ['-v', 'error', '-y', '-f', 'concat', '-safe', '0', '-i', list, '-c', 'copy', outFile]);
  fs.rmSync(segDir, { recursive: true, force: true });
  log.ok(`${total} khung, ${n} luồng, ${((Date.now() - t0) / 1000).toFixed(1)}s`);
}

/** Chụp 1 khung (ảnh bìa / kiểm tra). */
export async function captureStills(htmlPath: string, shots: { t: number; file: string }[]): Promise<string[]> {
  const browser = await launchBrowser();
  try {
    const { page, warnings } = await openComposition(browser, htmlPath);
    for (const s of shots) {
      await page.evaluate((t) => (window as unknown as { __seekAsync: (t: number) => Promise<void> }).__seekAsync(t), s.t);
      await page.screenshot(s.file.endsWith('.png') ? { path: s.file, type: 'png' } : { path: s.file, type: 'jpeg', quality: 90 });
    }
    return warnings;
  } finally {
    await browser.close();
  }
}
