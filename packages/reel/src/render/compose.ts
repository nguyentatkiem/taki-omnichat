import fs from 'node:fs';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { type Brand, PATHS } from '../config.ts';
import { layoutFor, type Research, type Scene, type Script, type Timeline } from '../schema.ts';
import { esc } from '../util.ts';
import { type Ctx, renderScene } from './scenes.ts';

const DEFAULT_TIN: Record<Scene['type'], string> = {
  hook: 'zoom',
  repo: 'rise',
  stat: 'zoom',
  image: 'rise',
  scroll: 'rise',
  bullets: 'slide',
  terminal: 'zoom',
  code: 'zoom',
  prompt: 'slide',
  quote: 'fade',
  compare: 'rise',
  rank: 'zoom',
  cta: 'rise',
  chat: 'rise',
  chips: 'fade',
  tasks: 'zoom',
  cards: 'rise',
  contrast: 'fade',
};
const OUT_FOR: Record<string, string> = { slide: 'slide', zoom: 'zoom', rise: 'fade', fade: 'fade', none: 'none' };

/** Nhãn đỏ phía trên chữ to ở 2 cảnh đầu (kiểu "REPO GITHUB MIỄN PHÍ"). */
const BADGE: Record<Script['format'], string> = { repo: 'REPO GITHUB MIỄN PHÍ', top: 'TOP GITHUB TUẦN NÀY', prompts: 'CÂU LỆNH AI MIỄN PHÍ', tips: 'MẸO AI' };

/** Tô màu code gọn nhẹ (chuỗi, chú thích, từ khoá, số) — đủ cho đoạn code ≤ 14 dòng trên video, không cần thư viện tô màu. */
const KEYWORDS = /\b(import|from|export|const|let|var|function|return|async|await|if|else|for|while|class|new|def|pip|npm|npx|pnpm|uv|docker|git|curl|true|false|null|None)\b/g;
async function highlight(code: string, _lang: string): Promise<string> {
  const line = (l: string) => {
    let h = esc(l);
    const cm = h.match(/(^|\s)(#|\/\/).*$/);
    let comment = '';
    if (cm) {
      comment = `<span style="color:#8b949e">${h.slice(cm.index! + cm[1].length)}</span>`;
      h = h.slice(0, cm.index! + cm[1].length);
    }
    h = h
      .replace(/(&quot;.*?&quot;|&#39;.*?&#39;|`.*?`)/g, '<span style="color:#a5d6ff">$1</span>')
      .replace(KEYWORDS, '<span style="color:#ff7b72">$1</span>')
      .replace(/\b(\d+(\.\d+)?)\b/g, '<span style="color:#79c0ff">$1</span>');
    return `<span class="line">${h}${comment}</span>`;
  };
  return `<pre style="color:#e6edf3">${code.replace(/\s+$/, '').split('\n').map(line).join('\n')}</pre>`;
}

function fontFace(family: string, file: string, weight: string, style = 'normal') {
  const url = pathToFileURL(path.join(PATHS.fonts, file)).href;
  return `@font-face{font-family:'${family}';src:url('${url}') format('truetype');font-weight:${weight};font-style:${style};font-display:block}`;
}

export async function compose(dir: string, script: Script, research: Research | null, timeline: Timeline, brand: Brand, opts: { stills?: boolean } = {}): Promise<string> {
  const assets = new Map((research?.assets ?? []).map((a) => [a.id, a]));
  const repos = research?.repos ?? [];
  const logoAbs = brand.logo ? path.resolve(dir, brand.logo) : null;
  const logoSrc = logoAbs && fs.existsSync(logoAbs) ? pathToFileURL(logoAbs).href : null;

  const badge = script.badge || BADGE[script.format];
  const sceneHtml: string[] = [];
  for (let i = 0; i < script.scenes.length; i++) {
    const sc = script.scenes[i];
    const tm = timeline.scenes[i];
    const layout = script.presenter && tm.clip ? (tm.layout ?? layoutFor(sc, true)) : 'none';
    const ctx: Ctx = {
      scene: sc,
      idx: i,
      timing: tm,
      script,
      research,
      brand,
      asset: (id) => (id ? assets.get(id) : undefined),
      repo: (name) => (name ? repos.find((r) => r.full_name.toLowerCase() === name.toLowerCase() || r.name.toLowerCase() === name.toLowerCase()) : undefined) ?? repos[0],
      src: (rel) => rel.split(path.sep).map(encodeURIComponent).join('/'),
      logoSrc,
      highlight,
      layout,
      badge: i < 2 ? badge : null,
    };
    // có người dẫn: cắt thẳng giữa các cảnh như video mẫu (mặt liền mạch, chỉ đổi bố cục); không người dẫn: chuyển cảnh mềm
    const soft = (x: Scene) => (script.presenter ? 'none' : (x.transition ?? DEFAULT_TIN[x.type]));
    const tin = i === 0 ? 'none' : soft(sc);
    const next = script.scenes[i + 1];
    const tout = next ? OUT_FOR[soft(next)] ?? 'fade' : 'none';
    const inner = await renderScene(ctx);
    let pres = '';
    if (layout !== 'none' && tm.clip) {
      const map = tm.clipMap ? ` data-map="${esc(JSON.stringify(tm.clipMap))}" data-speed="${tm.clipSpeed ?? 1}"` : '';
      const v = (cls: string) => `<video class="pres ${cls}" src="${ctx.src(tm.clip!)}" data-in="${tm.clipIn ?? 0}"${map} muted playsinline preload="auto"></video>`;
      // đổi khung ở mỗi chỗ cắt / mỗi ~2 giây: luân phiên rộng ↔ cận (như nhiều góc máy), cảnh đầu bắt đầu cận cho nhanh vào
      const p = (tm.punches ?? []).join(',');
      const punch = (z: string) => `data-a="punch" data-p="${p}" data-z="${z}"`;
      if (layout === 'full') pres = `<div class="pres-full-wrap" ${punch(i === 0 ? '1.12,1,1.2,1.06' : '1,1.16,1.05,1.24')}>${v('pres-full')}</div><div class="pres-scrim"></div>`;
      else if (layout === 'split') pres = `<div class="pres-split-wrap"><div class="pres-split-in" ${punch('1.1,1.26,1.16,1.32')}>${v('pres-split')}</div></div><div class="split-line" data-a="wipe-c" data-t="0" data-d="0.3"></div>`;
      else pres = `<div class="ring" data-a="pop" data-t="0" data-d="0.35"><div class="ring-glow"></div><div class="ring-bg" data-a="spin" data-speed="40"></div><div class="ring-in"><div class="pres-pip-in" ${punch('1.16,1.32')}>${v('pres-pip')}</div></div></div>`;
    }
    const bg = layout === 'full' ? '' : `<div class="sbg"><div class="g1" data-a="drift" data-k="1"></div><div class="g2" data-a="drift" data-k="2"></div>${layout === 'pip' || layout === 'none' ? '<div class="floor"></div>' : ''}</div>`;
    const nocap = sc.type === 'cta' && layout === 'none' ? ' data-nocap="1"' : '';
    sceneHtml.push(
      `<section class="scene lay-${layout}" data-i="${i}" data-type="${sc.type}" data-lay="${layout}" data-start="${tm.start}" data-end="${tm.end}" data-tin="${tin}" data-tout="${tout}" data-cues="${esc(JSON.stringify(tm.cues))}"${i === script.scenes.length - 1 ? ' data-last="1"' : ''}${nocap}>${bg}${pres}${inner}</section>`,
    );
  }

  const c = brand.colors;
  const css = fs.readFileSync(path.join(PATHS.src, 'render', 'styles.css'), 'utf8');
  const runtime = fs.readFileSync(path.join(PATHS.src, 'render', 'runtime.js'), 'utf8');
  const fonts = [
    fontFace('BVP', 'BeVietnamPro-Medium.ttf', '500'),
    fontFace('BVP', 'BeVietnamPro-SemiBold.ttf', '600'),
    fontFace('BVP', 'BeVietnamPro-Bold.ttf', '700'),
    fontFace('BVP', 'BeVietnamPro-ExtraBold.ttf', '800'),
    fontFace('BVP', 'BeVietnamPro-Black.ttf', '900'),
    fontFace('PFD', 'PlayfairDisplay-Italic.ttf', '400 900', 'italic'),
    fontFace('JBM', 'JetBrainsMono.ttf', '100 800'),
  ].join('\n');
  const audio = fs.existsSync(path.join(dir, 'mix.m4a')) ? '<audio id="pvaudio" src="mix.m4a" preload="auto"></audio>' : '';

  return `<!doctype html>
<html lang="vi"><head><meta charset="utf-8"><title>${esc(script.title)}</title>
<style>
${fonts}
:root{--bg:${c.bg};--accent:${c.accent};--accent2:${c.accent2};--hl:${c.highlight};--good:${c.good};--text:${c.text};--muted:${c.muted};--emoji:'Apple Color Emoji','Segoe UI Emoji','Noto Color Emoji',sans-serif;
--line:rgba(255,255,255,.13);--sans:'BVP',system-ui,sans-serif;--serif:'PFD',Georgia,serif;--mono:'JBM',ui-monospace,monospace}
${css}
</style></head>
<body class="${script.presenter ? 'presenter' : ''}${opts.stills ? ' stills' : ''}">
<div id="root">
  ${sceneHtml.join('\n')}
  <div id="cap"><div class="cbox"></div></div>
</div>
${audio}
<script>window.__TL=${JSON.stringify({ fps: timeline.fps, duration: timeline.duration, chunks: timeline.chunks })};</script>
<script>
${runtime}
</script>
</body></html>`;
}
