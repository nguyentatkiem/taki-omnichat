import fs from 'node:fs';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import type { Brand } from '../config.ts';
import { PATHS } from '../config.ts';
import type { Asset, Layout, RepoInfo, Research, Scene, SceneTiming, Script } from '../schema.ts';
import { esc, fmtNum } from '../util.ts';

export type Ctx = {
  scene: Scene;
  idx: number;
  timing: SceneTiming;
  script: Script;
  research: Research | null;
  brand: Brand;
  asset: (id?: string | null) => Asset | undefined;
  repo: (name?: string | null) => RepoInfo | undefined;
  /** Đổi đường dẫn asset (tương đối thư mục video) thành src dùng trong HTML. */
  src: (rel: string) => string;
  logoSrc: string | null;
  highlight: (code: string, lang: string) => Promise<string>;
  /** Bố cục của cảnh: full / split / pip có mặt người dẫn; none = chỉ đồ hoạ. */
  layout: Layout;
  /** Nhãn đỏ trên chữ to (chỉ 2 cảnh đầu), vd "REPO GITHUB MIỄN PHÍ". */
  badge: string | null;
};

/* ---------------------------------------------------------------- icon */
const GITHUB_SVG =
  '<svg viewBox="0 0 24 24" fill="currentColor"><path d="M12 1C5.923 1 1 5.923 1 12c0 4.867 3.149 8.979 7.521 10.436.55.096.756-.233.756-.522 0-.262-.013-1.128-.013-2.049-2.764.509-3.479-.674-3.699-1.292-.124-.317-.66-1.293-1.127-1.554-.385-.207-.936-.715-.014-.729.866-.014 1.485.797 1.691 1.128.99 1.663 2.571 1.196 3.204.907.096-.715.385-1.196.701-1.471-2.448-.275-5.005-1.224-5.005-5.432 0-1.196.426-2.186 1.128-2.956-.111-.275-.496-1.402.11-2.915 0 0 .921-.288 3.024 1.128a10.193 10.193 0 0 1 2.75-.371c.936 0 1.871.123 2.75.371 2.104-1.43 3.025-1.128 3.025-1.128.605 1.513.221 2.64.111 2.915.701.77 1.127 1.747 1.127 2.956 0 4.222-2.571 5.157-5.019 5.432.399.344.743 1.004.743 2.035 0 1.471-.014 2.654-.014 3.025 0 .289.206.632.756.522C19.851 20.979 23 16.854 23 12c0-6.077-4.922-11-11-11Z"/></svg>';
const iconCache = new Map<string, string>();
const ICON_DIR = PATHS.icons;

export function icon(name?: string | null, fallback = 'sparkles'): string {
  const n = (name || fallback).toLowerCase().trim();
  if (n === 'github') return GITHUB_SVG;
  if (iconCache.has(n)) return iconCache.get(n)!;
  const f = path.join(ICON_DIR, `${n}.svg`);
  if (!fs.existsSync(f)) return n === fallback ? '' : icon(fallback, fallback);
  const svg = fs
    .readFileSync(f, 'utf8')
    .replace(/<!--[\s\S]*?-->/g, '')
    .replace(/\sclass="[^"]*"/, '')
    .replace(/\s(width|height)="24"/g, '')
    .replace(/\s+/g, ' ')
    .trim();
  iconCache.set(n, svg);
  return svg;
}

export const iconExists = (name: string) => name === 'github' || fs.existsSync(path.join(ICON_DIR, `${name}.svg`));

/* ---------------------------------------------------------------- text */
/** *chữ* và cụm highlight → tô vàng (chữ to, tag, tiêu đề). */
export function rich(text: string, highlight?: string | null): string {
  let h = esc(text).replace(/\*([^*]+)\*/g, '<span class="y">$1</span>');
  if (highlight) {
    const needle = esc(highlight);
    const i = h.toLowerCase().indexOf(needle.toLowerCase());
    if (i >= 0) h = `${h.slice(0, i)}<span class="y">${h.slice(i, i + needle.length)}</span>${h.slice(i + needle.length)}`;
  }
  return h;
}

/* ---------------------------------------------------------------- emoji 3D */
/** Emoji 3D (Fluent Emoji, MIT) theo mã unicode đầu tiên; không có trong bộ thì dùng emoji của hệ máy. */
export function emojiImg(e: string | null | undefined, cls = 'emo'): string {
  const g = (e ?? '').trim();
  if (!g) return '';
  const cp = g.codePointAt(0)!.toString(16);
  const f = path.join(PATHS.emoji, `${cp}.webp`);
  if (fs.existsSync(f)) return `<img class="${cls}" src="${pathToFileURL(f).href}" alt="">`;
  return `<span class="${cls} emo-txt">${esc(g)}</span>`;
}
export const emojiExists = (e: string) => fs.existsSync(path.join(PATHS.emoji, `${e.trim().codePointAt(0)!.toString(16)}.webp`));

const LANG_COLOR: Record<string, string> = {
  TypeScript: '#3178c6', JavaScript: '#f1e05a', Python: '#3572A5', Go: '#00ADD8', Rust: '#dea584', Java: '#b07219',
  'C++': '#f34b7d', C: '#555555', 'C#': '#178600', Shell: '#89e051', 'Jupyter Notebook': '#DA5B0B', HTML: '#e34c26',
  CSS: '#563d7c', Swift: '#F05138', Kotlin: '#A97BFF', Ruby: '#701516', PHP: '#4F5D95', Dart: '#00B4AB', Vue: '#41b883',
  Svelte: '#ff3e00', Zig: '#ec915c', Lua: '#000080', MDX: '#fcb32c', Elixir: '#6e4a7e', Scala: '#c22d40',
};

/* ---------------------------------------------------------------- media */
type MediaOpts = { width: number; maxH: number; motion?: string | null; frame?: string | null; t0?: number };

function frameKind(a: Asset, want?: string | null): string {
  if (want) return want;
  if (/^(r\d+-)?(page|home|readme)/.test(a.id)) return 'browser';
  return a.h / a.w > 1.6 ? 'phone' : 'card';
}

/** Ảnh/GIF trong khung trình duyệt / điện thoại / thẻ, kèm chuyển động. */
export function media(ctx: Ctx, a: Asset, o: MediaOpts): string {
  const kind = frameKind(a, o.frame);
  const W = kind === 'phone' ? 438 : o.width;
  const barH = kind === 'browser' ? 62 : 0;
  const ratio = a.h / a.w;
  const natural = W * ratio;
  const maxH = (kind === 'phone' ? Math.min(o.maxH, 860) : o.maxH) - barH;
  const vpH = Math.round(Math.min(natural, maxH));
  const t0 = o.t0 ?? 0;
  let inner: string;
  if (a.kind === 'anim' && a.frames) {
    const imgs = Array.from({ length: a.frames.count }, (_, i) => `<img src="${ctx.src(`${a.frames!.dir}/${String(i + 1).padStart(3, '0')}.jpg`)}">`).join('');
    inner = `<div class="frames" data-a="frames" data-fps="${a.frames.fps}" data-t="${t0}">${imgs}</div>`;
  } else if (natural > maxH * 1.3 && o.motion !== 'none' && o.motion !== 'zoom-in' && o.motion !== 'zoom-out') {
    // ảnh dài → cuộn như quay màn hình (tối đa ~520px/giây để còn đọc được)
    const dur = Math.max(1, ctx.timing.end - ctx.timing.start - t0 - 0.5);
    const dist = Math.round(Math.min(natural - vpH, Math.max(500, 520 * dur)));
    inner = `<div class="scrollw" data-a="scroll" data-t="${t0 + 0.45}" data-e="inout" data-dist="${dist}"><img src="${ctx.src(a.file)}"></div>`;
  } else {
    const kb: Record<string, string> = {
      'zoom-in': '1,1.1,0,0,0,0',
      'zoom-out': '1.12,1,0,0,0,0',
      'pan-down': '1.14,1.14,0,5,0,-5',
      'pan-up': '1.14,1.14,0,-5,0,5',
      none: '1,1,0,0,0,0',
    };
    const m = kb[o.motion || 'zoom-in'] || kb['zoom-in'];
    inner = `<div class="kbw" data-a="kb" data-kb="${m}" data-t="${t0}"><img src="${ctx.src(a.file)}"></div>`;
  }
  const r = ctx.repo(a.repo);
  const url = a.id.includes('home') && r?.homepage ? r.homepage.replace(/^https?:\/\//, '').replace(/\/$/, '') : r ? `github.com/${r.full_name}` : '';
  const bar = kind === 'browser' ? `<div class="bar"><i></i><i></i><i></i><span class="url">${esc(url)}</span></div>` : '';
  const style = kind === 'phone' ? '' : `width:${W}px`;
  return `<div class="frame ${kind}" style="${style}">${bar}<div class="viewport" style="height:${vpH}px">${inner}</div></div>`;
}


/* ---------------------------------------------------------------- scenes */
/** Thời gian gõ chữ (giây) — dùng chung cho hình (data-a="type") và tiếng gõ phím (audio.ts). */
export const TYPE_DUR = {
  terminal: (cmd: string) => +Math.min(1.4, 0.035 * cmd.length + 0.2).toFixed(2),
  cta: (kw: string) => +Math.min(1.2, 0.09 * kw.length + 0.25).toFixed(2),
  contrast: (yes: string) => +Math.min(1.1, 0.06 * yes.length + 0.2).toFixed(2),
};

type Tpl = (ctx: Ctx) => string | Promise<string>;
const STAGE_W = 960;
const CHECK_SVG = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="3.4" stroke-linecap="round" stroke-linejoin="round"><path d="M20 6 9 17l-5-5"/></svg>';
const X_SVG = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="3" stroke-linecap="round"><path d="M18 6 6 18M6 6l12 12"/></svg>';
const SEND_SVG = '<svg viewBox="0 0 24 24" fill="currentColor"><path d="M4 3.5 21 12 4 20.5l2.6-8.5L4 3.5Zm3.9 9.3-1.4 4.6L16.2 12 6.5 6.6l1.4 4.6H13v1.6H7.9Z"/></svg>';

/** Chiều cao vùng đồ hoạ theo bố cục (khớp .stage trong styles.css). */
const STAGE_H: Record<Layout, number> = { full: 560, split: 760, pip: 930, none: 960 };

/** Hiện ngay từ khung 0 ở cảnh đầu (ảnh bìa đủ chữ), các cảnh sau dùng hiệu ứng `a`. */
const enter = (ctx: Ctx, a: string, t: number, d?: number) =>
  ctx.idx === 0 ? 'data-a="fade" data-t="0" data-d="0.01"' : `data-a="${a}" data-t="${t}"${d != null ? ` data-d="${d}"` : ''}`;

const kickerHtml = (ctx: Ctx, text?: string | null) => {
  const k = text || ctx.badge;
  return k ? `<div class="kicker" ${enter(ctx, 'pop', 0, 0.3)}>${esc(k)}</div>` : '';
};

/** Tiêu đề 2 tầng: "TRƯỚC KHI LƯU | dữ liệu khách" → nhãn vàng nhỏ + dòng trắng đậm. */
function ttl(text: string, fit = '60,38'): string {
  const [a, b] = text.split('|').map((x) => x.trim());
  if (b) return `<div class="ttl two"><small>${esc(a)}</small><span data-fit="${fit}" data-lines="2">${rich(b)}</span></div>`;
  return `<div class="ttl" data-fit="${fit}" data-lines="2">${rich(text)}</div>`;
}

const DEFAULT_EMOJI: Partial<Record<Scene['type'], string[]>> = { repo: ['📦'] };
const emojiList = (ctx: Ctx) => ctx.scene.emoji ?? DEFAULT_EMOJI[ctx.scene.type] ?? [];
/** Cảnh có nhãn (hook có tag, repo): emoji đầu tiên gắn ở góc trên-phải nhãn như video mẫu, đi theo chiều dài nhãn. */
const anchorsFirst = (ctx: Ctx) => (ctx.scene.type === 'hook' && !!ctx.scene.tag) || ctx.scene.type === 'repo';
function tagSticker(ctx: Ctx, t: number): string {
  const e = emojiList(ctx)[0];
  if (!e || !anchorsFirst(ctx)) return '';
  return `<div class="tag-stk${ctx.scene.type === 'repo' ? ' lg' : ''}" data-a="pop" data-t="${t}" data-d="0.4"><div data-a="float" data-amp="10">${emojiImg(e, 'stk-img')}</div></div>`;
}

const T: Record<Scene['type'], Tpl> = {
  hook(ctx) {
    const s = ctx.scene as Extract<Scene, { type: 'hook' }>;
    const big = ctx.layout === 'full';
    const img = !big && ctx.layout !== 'split' ? ctx.asset(s.image) : undefined;
    return `<div class="stage hook">
      ${kickerHtml(ctx, s.kicker)}
      <h1 class="mega" data-fit1="${big ? '200,118' : '210,120'}" data-fit="${big ? '150,84' : img ? '150,76' : '170,84'}" data-lines="${big ? 2 : 3}" ${enter(ctx, 'slam', 0.03, 0.34)}>${rich(s.headline, s.highlight)}</h1>
      ${s.tag ? `<div class="tag-wrap" data-a="tilt" data-t="${ctx.idx === 0 ? 0.1 : 0.24}" data-rot="-3"><span class="tag ${s.tag_color ?? 'yellow'}" data-fit="64,40" data-lines="2">${rich(s.tag)}</span>${tagSticker(ctx, 0.45)}</div>` : ''}
      ${img ? `<div class="hook-img" data-a="up" data-t="0.35">${media(ctx, img, { width: STAGE_W - 120, maxH: 420, motion: 'zoom-in', frame: 'card', t0: 0.35 })}</div>` : ''}
    </div>`;
  },

  repo(ctx) {
    const s = ctx.scene as Extract<Scene, { type: 'repo' }>;
    const r = ctx.repo(s.repo);
    if (!r) throw new Error(`Cảnh ${ctx.idx + 1}: không có dữ liệu repo ${s.repo ?? ''}`);
    const chips: string[] = [];
    chips.push(`<span class="mchip" data-a="pop" data-t="0.75">⭐ <b data-a="count" data-to="${r.stars}" data-t="0.75" data-d="1">${fmtNum(r.stars)}</b> sao</span>`);
    if (r.gained) chips.push(`<span class="mchip good" data-a="pop" data-t="0.9">+${fmtNum(r.gained)} ${r.gained_period === 'daily' ? 'hôm nay' : r.gained_period === 'monthly' ? 'tháng này' : 'tuần này'}</span>`);
    else if (r.language) chips.push(`<span class="mchip" data-a="pop" data-t="0.9"><i class="dot" style="background:${LANG_COLOR[r.language] || '#9ca3af'}"></i>${esc(r.language)}</span>`);
    if (r.license && r.license !== 'NOASSERTION') chips.push(`<span class="mchip" data-a="pop" data-t="1.05">${esc(r.license)}</span>`);
    return `<div class="stage repo">
      <div class="url-pill" data-a="up" data-t="0">${GITHUB_SVG}<span>github.com/${esc(r.full_name)}</span></div>
      <div class="t3d-wrap" data-a="swing" data-t="0.08" data-d="0.7"><div class="t3d" data-fit1="230,110" data-fit="150,76" data-lines="2">${esc(r.name)}</div></div>
      <div class="tag-wrap" data-a="tilt" data-t="0.5" data-rot="-2"><span class="tag yellow sm" data-fit="48,30" data-lines="2">${rich(s.tagline)}</span>${tagSticker(ctx, 0.75)}</div>
      <div class="mchips">${chips.join('')}</div>
    </div>`;
  },

  stat(ctx) {
    const s = ctx.scene as Extract<Scene, { type: 'stat' }>;
    const m = s.value.match(/^([^\d]*)([\d.,]+)(.*)$/);
    let valueHtml = esc(s.value);
    let anim = '';
    if (m) {
      const raw = m[2];
      // "2.992" / "2,992" = nghìn; "81,6" / "1.5" = thập phân
      const thousands = /^\d{1,3}([.,]\d{3})+$/.test(raw);
      const num = thousands ? +raw.replace(/[.,]/g, '') : +raw.replace(',', '.');
      const dec = thousands ? 0 : (raw.split(/[.,]/)[1]?.length ?? 0);
      if (Number.isFinite(num)) anim = `data-a="count" data-to="${num}" data-dec="${dec}" data-prefix="${esc(m[1])}" data-suffix="${esc(m[3])}" data-t="0.15" data-d="1.0"`;
    }
    const ic = !s.emoji?.length && s.icon ? `<div class="stat-icon" data-a="pop" data-t="0">${icon(s.icon, 'star')}</div>` : '';
    return `<div class="stage stat">
      ${ic}
      <div data-a="slam" data-t="0.05" data-d="0.35"><div class="t3d gold" ${anim}>${valueHtml}</div></div>
      <div class="tag-wrap" data-a="tilt" data-t="0.35" data-rot="-2"><span class="tag white" data-fit="56,34" data-lines="2">${rich(s.label)}</span></div>
      ${s.sub ? `<div class="sub" data-a="fade" data-t="0.7">${rich(s.sub)}</div>` : ''}
    </div>`;
  },

  image(ctx) {
    const s = ctx.scene as Extract<Scene, { type: 'image' }>;
    const a = ctx.asset(s.asset)!;
    const H = STAGE_H[ctx.layout] - (s.title ? 150 : 20);
    return `<div class="stage image">
      ${s.title ? `<div data-a="up" data-t="0" style="width:100%">${ttl(s.title)}</div>` : ''}
      <div class="glowbox" data-a="zoom" data-t="0.05">${media(ctx, a, { width: STAGE_W, maxH: H, motion: s.motion, frame: s.frame, t0: 0.1 })}</div>
    </div>`;
  },

  scroll(ctx) {
    const s = ctx.scene as Extract<Scene, { type: 'scroll' }>;
    const a = ctx.asset(s.asset)!;
    const H = STAGE_H[ctx.layout] - (s.title ? 150 : 20);
    return `<div class="stage scroll">
      ${s.title ? `<div data-a="up" data-t="0" style="width:100%">${ttl(s.title)}</div>` : ''}
      <div class="glowbox" data-a="up" data-t="0.05">${media(ctx, a, { width: STAGE_W, maxH: H, motion: 'pan-down', frame: 'browser', t0: 0.1 })}</div>
    </div>`;
  },

  bullets(ctx) {
    const s = ctx.scene as Extract<Scene, { type: 'bullets' }>;
    const n = s.items.length;
    const fs = n >= 5 ? '38,28' : n === 4 ? '42,30' : '46,32';
    const rows = s.items
      .map(
        (it, i) => `<div class="cl-row" data-a="left" data-t="c${i + 1}-0.05" data-d="0.34">
          <span class="cl-num">${i + 1}</span><span class="cl-txt" data-fit="${fs}" data-lines="2">${rich(it.text)}</span>
          <span class="cl-chk" data-a="pop" data-t="c${i + 1}+0.3">${CHECK_SVG}</span></div>`,
      )
      .join('');
    return `<div class="stage bullets">
      <div data-a="up" data-t="0" style="width:100%">${ttl(s.title)}</div>
      <div class="cl">${rows}</div>
    </div>`;
  },

  terminal(ctx) {
    const s = ctx.scene as Extract<Scene, { type: 'terminal' }>;
    const lines = s.lines
      .map((l, i) => {
        const c = `c${i + 1}`;
        if (l.cmd) {
          const typeDur = TYPE_DUR.terminal(l.cmd).toFixed(2);
          return `<div class="ln" data-a="show" data-t="${c}"><span class="ps">$</span> <span data-a="type" data-t="${c}" data-d="${typeDur}" data-e="linear" data-text="${esc(l.cmd)}">${esc(l.cmd)}</span><span class="caret" data-a="show" data-t="${c}" ${i < s.lines.length - 1 ? `data-until="c${i + 2}"` : ''}><span data-a="caret" style="display:block;width:100%;height:100%;background:inherit"></span></span></div>${l.out ? `<div class="ln out" data-a="fade" data-t="${c}+${typeDur}" data-d="0.15">${esc(l.out)}</div>` : ''}`;
        }
        return `<div class="ln out" data-a="fade" data-t="${c}" data-d="0.15">${esc(l.out || '')}</div>`;
      })
      .join('');
    return `<div class="stage terminal">
      ${s.title ? `<div data-a="up" data-t="0" style="width:100%">${ttl(s.title)}</div>` : ''}
      <div class="term" data-a="zoom" data-t="0"><div class="term-bar"><i></i><i></i><i></i><span>Terminal</span></div>
        <div class="term-body" data-fit="38,24">${lines}</div></div>
    </div>`;
  },

  async code(ctx) {
    const s = ctx.scene as Extract<Scene, { type: 'code' }>;
    const html = await ctx.highlight(s.code, s.lang);
    // hiện từng dòng trong 60% đầu thời lượng
    const n = (html.match(/class="line"/g) || []).length || 1;
    const dur = Math.max(1, (ctx.timing.speechEnd - ctx.timing.start) * 0.6);
    let k = 0;
    const lined = html.replace(/<span class="line">/g, () => `<span class="line" data-a="fade" data-t="${(0.25 + (dur * k++) / n).toFixed(2)}" data-d="0.18">`);
    return `<div class="stage code">
      ${s.title ? `<div data-a="up" data-t="0" style="width:100%">${ttl(s.title)}</div>` : ''}
      <div class="term" data-a="zoom" data-t="0"><div class="term-bar"><i></i><i></i><i></i><span>${esc(s.lang)}</span></div>
        <div class="code-body" data-fit="32,20">${lined}</div></div>
    </div>`;
  },

  prompt(ctx) {
    const s = ctx.scene as Extract<Scene, { type: 'prompt' }>;
    const total = ctx.script.scenes.filter((x) => x.type === 'prompt').length;
    const text = esc(s.prompt).replace(/\[[^\]\n]{1,48}\]/g, (m) => `<span class="ph">${m}</span>`);
    const foot = ctx.brand.handle || ctx.brand.channel;
    return `<div class="stage prompt">
      <div class="paper" data-a="left" data-t="0" data-d="0.42">
        <div class="paper-top"><span class="pnum">#${String(s.index).padStart(2, '0')}</span><span class="ptag">${esc(s.tag || `câu lệnh ${s.index}/${total}`)}</span></div>
        <div class="ptitle" data-fit="58,36" data-lines="2">${esc(s.title)}</div>
        <div class="ptext" data-fit="38,21">${text}</div>
        <div class="pfoot"><span>${esc(foot)}</span><span class="save">${icon('bookmark')} Lưu lại dùng dần</span></div>
      </div>
    </div>`;
  },

  quote(ctx) {
    const s = ctx.scene as Extract<Scene, { type: 'quote' }>;
    return `<div class="stage quote">
      ${s.sub ? `<div class="q-sub" data-a="fade" data-t="0" data-d="0.3">${rich(s.sub)}</div>` : ''}
      <div class="bigword-wrap"><div class="orb" data-a="pop" data-t="0.1" data-d="0.5"></div>
        <div class="bigword" data-a="slam" data-t="0.12" data-d="0.34" data-fit1="210,120" data-fit="160,72" data-lines="3">${rich(s.text, s.highlight)}</div></div>
      ${s.source ? `<div class="q-src" data-a="fade" data-t="0.5">— ${esc(s.source)}</div>` : ''}
    </div>`;
  },

  compare(ctx) {
    const s = ctx.scene as Extract<Scene, { type: 'compare' }>;
    const side = (cls: string, sd: { label: string; items: string[] }, svg: string, t: string) =>
      `<div class="side ${cls}" data-a="up" data-t="${t}"><h3>${esc(sd.label)}</h3><ul>${sd.items
        .map((x) => `<li><i>${svg}</i><span data-fit="42,28" data-lines="2" style="flex:1">${rich(x)}</span></li>`)
        .join('')}</ul></div>`;
    return `<div class="stage compare">
      ${s.title ? `<div data-a="up" data-t="0" style="width:100%">${ttl(s.title)}</div>` : ''}
      <div class="cmp">${side('bad', s.left, X_SVG, 'c1')}${side('good', s.right, CHECK_SVG, 'c2')}</div>
    </div>`;
  },

  rank(ctx) {
    const s = ctx.scene as Extract<Scene, { type: 'rank' }>;
    const r = ctx.repo(s.repo);
    const prefix = r && ctx.research && ctx.research.repos.length > 1 ? `r${ctx.research.repos.indexOf(r) + 1}-` : '';
    const img = ctx.asset(s.image) ?? (prefix ? ctx.asset(`${prefix}og`) : undefined);
    return `<div class="stage rank">
      <div data-a="slam" data-t="0" data-d="0.34"><div class="t3d gold rank-num">#${s.rank}</div></div>
      <div class="t3d-wrap" data-a="swing" data-t="0.12" data-d="0.6"><div class="t3d" data-fit="150,64" data-lines="2">${esc(s.name)}</div></div>
      ${s.value ? `<div class="tag-wrap" data-a="tilt" data-t="0.4" data-rot="-2"><span class="tag yellow sm">⭐ ${esc(s.value)}</span></div>` : ''}
      ${s.sub ? `<div class="sub" data-a="fade" data-t="0.6">${rich(s.sub)}</div>` : ''}
      ${img ? `<div class="glowbox" data-a="up" data-t="0.7">${media(ctx, img, { width: STAGE_W - 120, maxH: 300, motion: 'zoom-in', frame: 'card', t0: 0.7 })}</div>` : ''}
    </div>`;
  },

  cta(ctx) {
    const s = ctx.scene as Extract<Scene, { type: 'cta' }>;
    const kw = (s.keyword || ctx.brand.cta.keyword || '').trim();
    const typeDur = TYPE_DUR.cta(kw).toFixed(2);
    const giftT = (0.5 + +typeDur + 0.15).toFixed(2);
    const extra =
      ctx.layout === 'none'
        ? `<div class="btns" data-a="up" data-t="${(+giftT + 0.25).toFixed(2)}"><span class="btn">${icon('user-plus')} Follow</span><span class="btn ghost">${icon('bookmark')} Lưu</span></div>
           <div class="cta-follow" data-a="fade" data-t="${(+giftT + 0.4).toFixed(2)}">${esc(ctx.brand.cta.follow)}</div>`
        : '';
    return `<div class="stage cta">
      <div class="cta-title" data-a="up" data-t="0">${rich(s.headline || 'Bình luận từ khoá')}</div>
      <div class="cbx" data-a="pop" data-t="0.15" data-d="0.35">
        <span class="cbx-ic">${emojiImg('💬', 'cbx-emo')}</span>
        <span class="cbx-txt"><span data-a="type" data-t="0.5" data-d="${typeDur}" data-e="linear" data-text="${esc(kw)}">${esc(kw)}</span><i class="cbx-caret" data-a="caret"></i></span>
        <span class="cbx-send">${SEND_SVG}</span>
      </div>
      ${s.sub ? `<div class="tag-wrap" data-a="tilt" data-t="${giftT}" data-rot="-2"><span class="tag yellow xs">${emojiImg('🎁', 'tag-emo')}${rich(s.sub)}</span></div>` : ''}
      ${extra}
    </div>`;
  },

  chat(ctx) {
    const s = ctx.scene as Extract<Scene, { type: 'chat' }>;
    const n = s.messages.length;
    const msgs = s.messages
      .map((m, i) => `<div class="msg ${m.from}" data-a="msg" data-t="c${i + 1}">${m.from === 'note' ? `<i>${CHECK_SVG}</i>` : ''}${esc(m.text)}</div>`)
      .join('');
    return `<div class="stage chat">
      <div class="phone-wrap" data-a="up" data-t="0" data-d="0.45"><div class="phone">
        <div class="ph-head"><i></i>${esc(s.title || 'Chatbot')}</div>
        ${s.label ? `<div class="ph-label">${esc(s.label)}</div>` : ''}
        <div class="ph-msgs">${msgs}</div>
      </div></div>
      ${s.stamp ? `<div class="stamp-wrap"><div class="stamp" data-a="stamp" data-t="c${n + 1}" data-rot="-7">${esc(s.stamp)}</div></div>` : ''}
    </div>`;
  },

  chips(ctx) {
    const s = ctx.scene as Extract<Scene, { type: 'chips' }>;
    const chip = (it: { text: string; emoji?: string | null }, i: number, style = '') =>
      `<div class="fchip" style="${style}" data-a="pop" data-t="c${i + 1}" data-d="0.32"><div data-a="float" data-amp="7" data-phase="${i * 1.7}"><span class="fchip-in">${it.emoji ? emojiImg(it.emoji, 'fchip-emo') : `<i class="fchip-ok">${CHECK_SVG}</i>`}${esc(it.text)}</span></div></div>`;
    if (ctx.layout === 'full') {
      // quanh đầu người dẫn (mặt ở khoảng x 300–780, y 450–1050): trên-trái, phải, trái-giữa, phải-dưới, giữa-trên
      const SLOTS = ['left:60px;top:330px', 'right:56px;top:470px', 'left:40px;top:650px', 'right:70px;top:800px', 'left:330px;top:200px'];
      return `<div class="stage chips">${s.title ? `<div class="ttl" data-a="up" data-t="0">${rich(s.title)}</div>` : ''}</div>${s.items.map((it, i) => chip(it, i, `position:absolute;${SLOTS[i % SLOTS.length]}`)).join('')}`;
    }
    return `<div class="stage chips">${s.title ? `<div data-a="up" data-t="0" style="width:100%">${ttl(s.title)}</div>` : ''}<div class="fchips">${s.items.map((it, i) => chip(it, i)).join('')}</div></div>`;
  },

  tasks(ctx) {
    const s = ctx.scene as Extract<Scene, { type: 'tasks' }>;
    const DEF = ['🔍', '📊', '📝', '✅', '⏰'];
    const n = s.items.length;
    const cues = s.items.map((_, i) => `c${i + 1}`).join(',');
    const cards = s.items
      .map(
        (it, i) => `<div class="tk-card">${emojiImg(it.emoji || DEF[i % DEF.length], 'tk-emo')}<div class="tk-t"><b>${esc(it.text)}</b><small>${esc(it.sub || `Việc #${i + 1} · cần làm ngay`)}</small></div><span class="tk-dot">!</span></div>`,
      )
      .join('');
    return `<div class="stage tasks">
      ${kickerHtml(ctx)}
      <div class="tk-title" ${enter(ctx, 'up', 0)}>${esc(s.title)}<span class="tk-badge" data-a="cuecount" data-cues="${cues}">0</span></div>
      <div class="tk-stack" data-a="stack" data-cues="${cues}">${cards}</div>
      ${s.stamp ? `<div class="stamp-wrap"><div class="stamp" data-a="stamp" data-t="c${n + 1}" data-rot="-8">${esc(s.stamp)}</div></div>` : ''}
    </div>`;
  },

  cards(ctx) {
    const s = ctx.scene as Extract<Scene, { type: 'cards' }>;
    const cues = s.items.map((_, i) => `c${i + 1}`).join(',');
    const cards = s.items
      .map(
        (it, i) => `<div class="cd"><div class="cd-emo">${emojiImg(it.emoji || '🤖', 'cd-img')}</div><b>${esc(it.name)}</b>${it.role ? `<span>${esc(it.role)}</span>` : ''}<i class="cd-ok" data-a="pop" data-t="${i < s.items.length - 1 ? `c${i + 2}` : `c${i + 1}+1.2`}">${CHECK_SVG}</i></div>`,
      )
      .join('');
    return `<div class="stage cards">
      <div data-a="up" data-t="0" style="width:100%">${ttl(s.title, '54,36')}</div>
      <div class="cd-track" data-a="carousel" data-cues="${cues}">${cards}</div>
    </div>`;
  },

  contrast(ctx) {
    const s = ctx.scene as Extract<Scene, { type: 'contrast' }>;
    const typeDur = TYPE_DUR.contrast(s.yes).toFixed(2);
    return `<div class="stage contrast">
      <div class="c-no" data-a="up" data-t="0.05"><i class="c-x">${X_SVG}</i><span>${rich(s.no)}<i class="c-strike" data-a="wipe" data-t="c1-0.15" data-d="0.3"></i></span></div>
      <div class="c-yes-row"><div class="c-yes" data-fit="150,70" data-lines="2"><span data-a="type" data-t="c1" data-d="${typeDur}" data-e="linear" data-text="${esc(s.yes)}">${esc(s.yes)}</span></div>
        <div class="c-ok" data-a="pop" data-t="c1+${(+typeDur + 0.1).toFixed(2)}">${emojiImg('✅', 'c-ok-img')}</div></div>
    </div>`;
  },
};

/** Vị trí emoji trang trí theo bố cục (toạ độ trong khung 1080×1920; tránh mặt người dẫn và dải phụ đề). */
const STICKER_SLOTS: Record<Layout, [number, number, number][]> = {
  full: [[830, 470, 150], [70, 300, 120], [880, 250, 110]],
  split: [[830, 520, 150], [60, 300, 120], [880, 160, 110]],
  pip: [[810, 700, 160], [70, 380, 130], [880, 200, 110]],
  none: [[810, 760, 160], [70, 400, 130], [880, 230, 110]],
};
function stickers(ctx: Ctx): string {
  const list = emojiList(ctx).slice(anchorsFirst(ctx) ? 1 : 0);
  return list
    .slice(0, 3)
    .map((e, k) => {
      const [x, y, sz] = STICKER_SLOTS[ctx.layout][k];
      return `<div class="stk" style="left:${x}px;top:${y}px;width:${sz}px;height:${sz}px" data-a="pop" data-t="${(0.3 + k * 0.2).toFixed(2)}" data-d="0.4"><div data-a="float" data-amp="12" data-phase="${k * 1.3}">${emojiImg(e, 'stk-img')}</div></div>`;
    })
    .join('');
}

export async function renderScene(ctx: Ctx): Promise<string> {
  return (await T[ctx.scene.type](ctx)) + stickers(ctx);
}
