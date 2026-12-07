import { execFileSync, spawn, spawnSync } from 'node:child_process';
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';

export type RunResult = { code: number; stdout: string; stderr: string; timedOut?: boolean };

/**
 * Giết cả cây tiến trình. `uv run … python` sinh python làm tiến trình cháu: chỉ giết uv thì python vẫn sống,
 * vẫn giữ ống stdout → lệnh không bao giờ kết thúc và để lại tiến trình mồ côi.
 */
export function killTree(pid: number) {
  if (process.platform === 'win32') {
    spawnSync('taskkill', ['/pid', String(pid), '/T', '/F'], { stdio: 'ignore' });
    return;
  }
  const kids = new Map<number, number[]>();
  try {
    for (const line of execFileSync('ps', ['-A', '-o', 'pid=,ppid='], { encoding: 'utf8' }).split('\n')) {
      const [c, p] = line.trim().split(/\s+/).map(Number);
      if (c && p) kids.set(p, [...(kids.get(p) ?? []), c]);
    }
  } catch {
    /* không chạy được ps: chỉ giết tiến trình con trực tiếp */
  }
  const all: number[] = [];
  const walk = (x: number) => {
    all.push(x);
    for (const k of kids.get(x) ?? []) walk(k);
  };
  walk(pid); // lấy đủ danh sách TRƯỚC khi giết (con mồ côi sẽ đổi tiến trình cha)
  for (const x of all) {
    try {
      process.kill(x, 'SIGKILL');
    } catch {
      /* đã thoát */
    }
  }
}

/** Chạy lệnh ngoài, không qua shell (tham số an toàn với khoảng trắng). Hết giờ → giết cả cây tiến trình, trả code -1 + timedOut. */
export function run(
  cmd: string,
  args: string[],
  opts: { cwd?: string; input?: string | Buffer; env?: NodeJS.ProcessEnv; timeoutMs?: number; onStdout?: (chunk: string) => void } = {},
): Promise<RunResult> {
  return new Promise((resolve, reject) => {
    const p = spawn(cmd, args, { cwd: opts.cwd, env: opts.env ?? process.env, stdio: ['pipe', 'pipe', 'pipe'] });
    let stdout = '';
    let stderr = '';
    let timedOut = false;
    const timer = opts.timeoutMs
      ? setTimeout(() => {
          timedOut = true;
          if (p.pid) killTree(p.pid);
          else p.kill('SIGKILL');
          // tiến trình cháu lọt lưới vẫn có thể giữ ống → đóng phía mình để 'close' chắc chắn tới
          p.stdout.destroy();
          p.stderr.destroy();
        }, opts.timeoutMs)
      : null;
    p.stdout.on('data', (d) => {
      stdout += d;
      opts.onStdout?.(String(d));
    });
    p.stderr.on('data', (d) => (stderr += d));
    p.on('error', (e) => {
      if (timer) clearTimeout(timer);
      reject(e);
    });
    p.on('close', (code) => {
      if (timer) clearTimeout(timer);
      if (timedOut) stderr += `\n[quá ${Math.round(opts.timeoutMs! / 1000)} giây — đã dừng lệnh]`;
      resolve({ code: timedOut ? -1 : (code ?? -1), stdout, stderr, timedOut });
    });
    if (opts.input != null) p.stdin.end(opts.input);
    else p.stdin.end();
  });
}

export async function must(cmd: string, args: string[], opts: Parameters<typeof run>[2] = {}): Promise<RunResult> {
  const r = await run(cmd, args, opts);
  if (r.code !== 0) {
    throw new Error(`${cmd} ${args.slice(0, 6).join(' ')} … → exit ${r.code}\n${r.stderr.slice(-2000)}`);
  }
  return r;
}

export type Probe = { duration: number; width?: number; height?: number; codec?: string; frames?: number };

export async function probe(file: string): Promise<Probe> {
  const r = await must('ffprobe', [
    '-v', 'error',
    '-show_entries', 'format=duration:stream=codec_type,codec_name,width,height,nb_frames',
    '-of', 'json', file,
  ]);
  const j = JSON.parse(r.stdout);
  const v = (j.streams || []).find((s: { codec_type: string }) => s.codec_type === 'video') || {};
  return {
    duration: parseFloat(j.format?.duration) || 0,
    width: v.width,
    height: v.height,
    codec: v.codec_name,
    frames: v.nb_frames ? parseInt(v.nb_frames, 10) : undefined,
  };
}

export const exists = (p: string) => fs.existsSync(p);
export const readJson = <T>(p: string): T => JSON.parse(fs.readFileSync(p, 'utf8')) as T;
export function writeJson(p: string, v: unknown) {
  fs.mkdirSync(path.dirname(p), { recursive: true });
  fs.writeFileSync(p, JSON.stringify(v, null, 2) + '\n');
}
export function ensureDir(p: string) {
  fs.mkdirSync(p, { recursive: true });
  return p;
}

export const hash = (s: string) => crypto.createHash('sha1').update(s).digest('hex').slice(0, 12);

/** "Top 5 Repo Hay!" → "top-5-repo-hay" (bỏ dấu tiếng Việt). */
export function slugify(s: string): string {
  return (
    s
      .normalize('NFD')
      .replace(/[̀-ͯ]/g, '')
      .replace(/đ/g, 'd')
      .replace(/Đ/g, 'D')
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, '-')
      .replace(/^-+|-+$/g, '')
      .slice(0, 48) || 'reel'
  );
}

const ESC: Record<string, string> = { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' };
export const esc = (s: unknown) => String(s ?? '').replace(/[&<>"']/g, (c) => ESC[c]);

/** Chuẩn hoá một từ để so khớp: thường, bỏ dấu câu, giữ chữ có dấu và số. */
export const normWord = (s: string) => s.normalize('NFC').toLowerCase().replace(/[^\p{L}\p{N}]+/gu, '');

export function isoWeek(d = new Date()): number {
  const t = new Date(Date.UTC(d.getFullYear(), d.getMonth(), d.getDate()));
  const day = t.getUTCDay() || 7;
  t.setUTCDate(t.getUTCDate() + 4 - day);
  const y0 = new Date(Date.UTC(t.getUTCFullYear(), 0, 1));
  return Math.ceil(((t.getTime() - y0.getTime()) / 86400000 + 1) / 7);
}

export function today(d = new Date()): string {
  const p = (n: number) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}`;
}

/** 12345 → "12,3K" ; 2992 → "2.992" (kiểu Việt). */
export function fmtNum(n: number, compact = false): string {
  if (compact && n >= 10000) {
    const k = n / 1000;
    return `${k >= 100 ? Math.round(k) : k.toFixed(1).replace('.', ',')}K`;
  }
  return Math.round(n).toLocaleString('vi-VN');
}

const C = { cyan: '\x1b[36m', green: '\x1b[32m', yellow: '\x1b[33m', red: '\x1b[31m', dim: '\x1b[2m', bold: '\x1b[1m', off: '\x1b[0m' };
export const log = {
  step: (s: string) => console.log(`\n${C.bold}${C.cyan}▶ ${s}${C.off}`),
  info: (s: string) => console.log(`  ${s}`),
  dim: (s: string) => console.log(`  ${C.dim}${s}${C.off}`),
  ok: (s: string) => console.log(`  ${C.green}✓ ${s}${C.off}`),
  warn: (s: string) => console.log(`  ${C.yellow}⚠ ${s}${C.off}`),
  err: (s: string) => console.error(`  ${C.red}✗ ${s}${C.off}`),
};

export async function pool<T, R>(items: T[], n: number, fn: (x: T, i: number) => Promise<R>): Promise<R[]> {
  const out: R[] = new Array(items.length);
  let next = 0;
  const workers = Array.from({ length: Math.min(n, items.length) }, async () => {
    while (next < items.length) {
      const i = next++;
      out[i] = await fn(items[i], i);
    }
  });
  await Promise.all(workers);
  return out;
}

export async function fetchWithTimeout(url: string, init: RequestInit & { timeoutMs?: number } = {}): Promise<Response> {
  const { timeoutMs = 20000, ...rest } = init;
  return fetch(url, { ...rest, signal: AbortSignal.timeout(timeoutMs) });
}
