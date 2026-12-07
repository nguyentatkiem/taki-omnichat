import fs from 'node:fs';
import path from 'node:path';
import { launchBrowser } from '../browser.ts';
import type { Asset, RepoInfo } from '../schema.ts';
import { ensureDir, fetchWithTimeout, log, must, probe } from '../util.ts';
import type { ReadmeFile } from './github.ts';

const BADGE = /shields\.io|badgen|badge|travis-ci|codecov|coveralls|star-history|contrib\.rocks|trendshift|producthunt|readme-typing|komarev|visitor|hits\.|sponsor|buymeacoffee|ko-fi|discord|forthebadge|deepwiki|repobeats|skillicons|github-readme-stats|vercel\.com\/button|deploy-button|opencollective|gitter|twitter\.com|x\.com|\.svg(\?|$)/i;

type Found = { url: string; alt: string; near: string };

/** Tìm ảnh/GIF/video trong README (markdown + HTML + link user-attachments). */
export function findMedia(readme: ReadmeFile, full: string): Found[] {
  const base = `https://raw.githubusercontent.com/${full}/${readme.branch}/${path.posix.dirname(readme.path) === '.' ? '' : path.posix.dirname(readme.path) + '/'}`;
  const out: Found[] = [];
  let near = '';
  const add = (raw: string, alt: string) => {
    let u = raw.trim().replace(/^<|>$/g, '');
    if (!u || u.startsWith('data:') || u.startsWith('#')) return;
    try {
      u = new URL(u, base).href;
    } catch {
      return;
    }
    u = u.replace(/^https:\/\/github\.com\/([^/]+\/[^/]+)\/blob\//, 'https://github.com/$1/raw/');
    if (BADGE.test(u) || BADGE.test(alt)) return;
    if (!out.some((f) => f.url === u)) out.push({ url: u, alt: alt.trim(), near });
  };
  // quét cả văn bản (thẻ <img> hay xuống dòng giữa các thuộc tính), giữ thứ tự xuất hiện
  const text = readme.text;
  const heads = [...text.matchAll(/^#{1,4}\s+(.+)$/gm)].map((m) => ({ i: m.index!, h: m[1].replace(/[*_`#]|<[^>]+>/g, '').trim().slice(0, 60) }));
  const hits: { i: number; url: string; alt: string }[] = [];
  for (const m of text.matchAll(/!\[([^\]]*)\]\(\s*(<[^>]+>|[^)\s]+)(?:\s+["'][^"']*["'])?\s*\)/g)) hits.push({ i: m.index!, url: m[2], alt: m[1] });
  for (const m of text.matchAll(/<img\b[^>]*>/gi)) {
    const src = m[0].match(/\bsrc\s*=\s*["']([^"']+)["']/i)?.[1];
    if (src) hits.push({ i: m.index!, url: src, alt: m[0].match(/\balt\s*=\s*["']([^"']*)["']/i)?.[1] ?? '' });
  }
  for (const m of text.matchAll(/<video\b[^>]*\bsrc\s*=\s*["']([^"']+)["']/gi)) hits.push({ i: m.index!, url: m[1], alt: 'video' });
  for (const m of text.matchAll(/^\s*(https:\/\/github\.com\/user-attachments\/assets\/[\w-]+)\s*$/gm)) hits.push({ i: m.index!, url: m[1], alt: 'video/ảnh đính kèm' });
  hits.sort((a, b) => a.i - b.i);
  for (const h of hits) {
    near = heads.filter((x) => x.i < h.i).at(-1)?.h ?? '';
    add(h.url, h.alt);
  }
  return out;
}

const EXT: Record<string, string> = {
  'image/png': 'png', 'image/jpeg': 'jpg', 'image/gif': 'gif', 'image/webp': 'webp',
  'video/mp4': 'mp4', 'video/quicktime': 'mov', 'video/webm': 'webm',
};

/** Tải ảnh/GIF/video README → ảnh tĩnh hoặc chuỗi khung (để dựng đúng từng frame). */
export async function readmeAssets(readme: ReadmeFile, repo: RepoInfo, dir: string, prefix = '', max = 6): Promise<Asset[]> {
  const found = findMedia(readme, repo.full_name).slice(0, 14);
  const rawDir = ensureDir(path.join(dir, 'assets', 'raw'));
  const assets: Asset[] = [];
  let k = 0;
  for (const f of found) {
    if (assets.length >= max) break;
    k++;
    try {
      const res = await fetchWithTimeout(f.url, { headers: { 'User-Agent': 'Mozilla/5.0 taki-reel' }, timeoutMs: 30000 });
      if (!res.ok) continue;
      const type = (res.headers.get('content-type') || '').split(';')[0].trim();
      const ext = EXT[type];
      if (!ext) continue;
      const buf = Buffer.from(await res.arrayBuffer());
      if (buf.length > 40e6 || buf.length < 2000) continue;
      const id = `${prefix}img${assets.length + 1}`;
      const rawFile = path.join(rawDir, `${prefix}${k}.${ext}`);
      fs.writeFileSync(rawFile, buf);
      const p = await probe(rawFile).catch(() => null);
      if (!p?.width || !p.height || p.width < 360 || p.height < 180 || p.width / p.height > 5) continue;
      const animated = type.startsWith('video/') || (ext === 'gif' && (p.frames ?? 2) > 1) || (ext === 'gif' && p.duration > 0.2);
      const desc = `Ảnh trong README${f.alt ? ` (alt: "${f.alt.slice(0, 60)}")` : ''}${f.near ? `, mục "${f.near}"` : ''}`;
      if (animated) {
        const fdir = path.join('assets', `${id}-frames`);
        ensureDir(path.join(dir, fdir));
        await must('ffmpeg', ['-v', 'error', '-y', '-i', rawFile, '-t', '7', '-vf', "fps=10,scale='min(960,iw)':-2:flags=lanczos", '-q:v', '3', path.join(dir, fdir, '%03d.jpg')]);
        const count = fs.readdirSync(path.join(dir, fdir)).filter((x) => x.endsWith('.jpg')).length;
        if (count < 2) continue;
        const first = await probe(path.join(dir, fdir, '001.jpg'));
        const poster = path.join('assets', `${id}.jpg`);
        fs.copyFileSync(path.join(dir, fdir, String(Math.ceil(count / 2)).padStart(3, '0') + '.jpg'), path.join(dir, poster));
        assets.push({ id, kind: 'anim', file: poster, w: first.width!, h: first.height!, desc: `${desc} — ĐỘNG (GIF/video ${(count / 10).toFixed(1)}s)`, repo: repo.full_name, frames: { dir: fdir, count, fps: 10 } });
      } else {
        const file = path.join('assets', `${id}.${ext === 'gif' ? 'png' : ext}`);
        if (ext === 'gif') await must('ffmpeg', ['-v', 'error', '-y', '-i', rawFile, '-frames:v', '1', path.join(dir, file)]);
        else fs.copyFileSync(rawFile, path.join(dir, file));
        const tall = p.height / p.width > 2.2;
        assets.push({ id, kind: tall ? 'tall' : 'image', file, w: p.width, h: p.height, desc, repo: repo.full_name });
      }
    } catch (e) {
      log.dim(`bỏ qua ${f.url.slice(0, 80)}: ${(e as Error).message.slice(0, 80)}`);
    }
  }
  fs.rmSync(rawDir, { recursive: true, force: true });
  return assets;
}

async function download(url: string, file: string): Promise<boolean> {
  try {
    const res = await fetchWithTimeout(url, { headers: { 'User-Agent': 'Mozilla/5.0 taki-reel' } });
    if (!res.ok) return false;
    fs.writeFileSync(file, Buffer.from(await res.arrayBuffer()));
    return true;
  } catch {
    return false;
  }
}

/** Ảnh chụp trang repo (giao diện tối), README dài (để cuộn), trang chủ dự án, ảnh OG, avatar. */
export async function pageAssets(repo: RepoInfo, dir: string, prefix = '', opts: { readme?: boolean; home?: boolean } = {}): Promise<Asset[]> {
  ensureDir(path.join(dir, 'assets'));
  const A = (n: string) => path.join('assets', `${prefix}${n}`);
  const assets: Asset[] = [];
  const push = async (id: string, file: string, kind: Asset['kind'], desc: string) => {
    const p = await probe(path.join(dir, file)).catch(() => null);
    if (p?.width && p.height) assets.push({ id: `${prefix}${id}`, kind, file, w: p.width, h: p.height, desc, repo: repo.full_name });
  };

  if (await download(`https://avatars.githubusercontent.com/${repo.owner}?s=256`, path.join(dir, A('avatar.png')))) {
    await push('avatar', A('avatar.png'), 'image', `Avatar của ${repo.owner}`);
  }

  const browser = await launchBrowser();
  try {
    const ctx = await browser.newContext({ viewport: { width: 1280, height: 1000 }, deviceScaleFactor: 1.5, colorScheme: 'dark', locale: 'en-US' });
    const page = await ctx.newPage();
    await page.goto(repo.url, { waitUntil: 'domcontentloaded', timeout: 45000 });
    await page.waitForTimeout(2500);
    const og = await page.getAttribute('meta[property="og:image"]', 'content').catch(() => null);
    if (og && (await download(og, path.join(dir, A('og.png'))))) await push('og', A('og.png'), 'image', 'Thẻ giới thiệu repo (ảnh OG 2:1: tên, mô tả, số sao)');

    await page.addStyleTag({
      content: 'header.HeaderMktg,.js-header-wrapper,.AppHeader,#cookie-consent-banner,.signup-prompt-bg,.flash-full,[data-testid="sign-up-banner"]{display:none!important}',
    });
    await page.waitForTimeout(300);
    const top = await page.evaluate(() => {
      const el = document.querySelector('#repository-container-header') || document.querySelector('main');
      return el ? Math.max(0, el.getBoundingClientRect().top + window.scrollY - 8) : 0;
    });
    await page.screenshot({ path: path.join(dir, A('page.jpg')), type: 'jpeg', quality: 88, fullPage: true, clip: { x: 0, y: top, width: 1280, height: 920 } });
    await push('page', A('page.jpg'), 'image', `Trang GitHub của repo (giao diện tối): tên repo, danh sách file, mục About`);

    if (opts.readme !== false) {
      const box = await page.evaluate(() => {
        const el = document.querySelector('article.markdown-body');
        if (!el) return null;
        const r = el.getBoundingClientRect();
        return { x: r.left + window.scrollX, y: r.top + window.scrollY, w: r.width, h: r.height };
      });
      if (box && box.h > 600) {
        await page.screenshot({
          path: path.join(dir, A('readme.jpg')), type: 'jpeg', quality: 85, fullPage: true,
          clip: { x: Math.max(0, box.x - 24), y: Math.max(0, box.y - 24), width: Math.min(1280, box.w + 48), height: Math.min(box.h + 48, 4200) },
        });
        await push('readme', A('readme.jpg'), 'tall', 'README chụp dài (dùng cho cảnh "scroll" — cuộn như quay màn hình)');
      }
    }

    if (opts.home !== false && repo.homepage && !/github\.(com|io)\/?$/.test(repo.homepage) && /^https?:/.test(repo.homepage)) {
      try {
        const hp = await ctx.newPage();
        await hp.setViewportSize({ width: 1280, height: 800 });
        await hp.goto(repo.homepage, { waitUntil: 'domcontentloaded', timeout: 30000 });
        await hp.waitForTimeout(3000);
        await hp.screenshot({ path: path.join(dir, A('home.jpg')), type: 'jpeg', quality: 88 });
        await push('home', A('home.jpg'), 'image', `Trang chủ dự án (${repo.homepage})`);
      } catch (e) {
        log.dim(`không chụp được trang chủ: ${(e as Error).message.slice(0, 80)}`);
      }
    }
  } finally {
    await browser.close();
  }
  return assets;
}
