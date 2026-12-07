// Seekable frame renderer: window.init(timeline) once, then await window.renderFrame(t) per frame.
// Every frame is rebuilt from scratch from t alone, so any frame can be rendered in any order.

const clamp = (v, a = 0, b = 1) => Math.min(b, Math.max(a, v));
const lerp = (a, b, k) => a + (b - a) * k;
const E = {
  linear: k => k,
  inQuad: k => k * k,
  outCubic: k => 1 - Math.pow(1 - k, 3),
  inCubic: k => k * k * k,
  outExpo: k => (k >= 1 ? 1 : 1 - Math.pow(2, -10 * k)),
  inOutSine: k => -(Math.cos(Math.PI * k) - 1) / 2,
  outBack: (k, s = 1.70158) => 1 + (s + 1) * Math.pow(k - 1, 3) + s * Math.pow(k - 1, 2),
};
const prog = (t, t0, dur) => clamp((t - t0) / dur);

// Entrance/exit presets from references/style-bible.md §5.
const PRESET = {
  label: { dur: .18, ease: E.outCubic, y: 8, s: 1, b: 0 },
  hero: { dur: .28, ease: k => E.outBack(k, 1.6), y: 14, s: 1.06, b: 12 },
  mega: { dur: .35, ease: E.outExpo, y: 0, s: 1.25, b: 18 },
  pop: { dur: .30, ease: k => E.outBack(k, 2.2), y: 0, s: .4, b: 0 },
  stamp: { dur: .22, ease: k => E.outBack(k, 2.5), y: 0, s: 1.6, b: 0 },
  fade: { dur: .25, ease: E.outCubic, y: 0, s: 1, b: 0 },
};
function anim(t, tin, tout, kind = 'label', extra = '') {
  const P = PRESET[kind] || PRESET.label;
  if (t < tin) return 'opacity:0;';
  const k = P.ease(prog(t, tin, P.dur));
  const kl = clamp(k, 0, 1);
  let o = kind === 'pop' || kind === 'stamp' ? clamp(prog(t, tin, P.dur * .5)) : kl;
  if (tout != null) o *= 1 - E.inCubic(prog(t, tout - .15, .15));
  const y = lerp(P.y, 0, k), s = lerp(P.s, 1, k), b = lerp(P.b, 0, kl);
  return `opacity:${o.toFixed(3)};transform:translateY(${y.toFixed(1)}px) scale(${s.toFixed(3)}) ${extra};` +
    (b > .3 ? `filter:blur(${b.toFixed(1)}px);` : '');
}
const bob = (t, phase = 0, amp = 6) => `translateY(${(Math.sin((t + phase) * 2.6) * amp).toFixed(1)}px) rotate(${(Math.sin((t + phase) * 1.9) * 4).toFixed(1)}deg)`;

let TL = null;
const url = p => (!p ? '' : /^(https?:|file:|data:)/.test(p) ? p : TL.base + p);
const pad = (n, w) => String(n).padStart(w, '0');
const fmtSeq = (pattern, n) => pattern.replace(/%0(\d)d/, (_, w) => pad(n, +w));
const frameAt = t => Math.min(TL.aroll?.count || 1e9, Math.max(1, Math.floor(t * TL.fps + 1e-6) + 1));

// Media item: "x.jpg" | {src} | {seq:"dir/%05d.jpg", fps, count, t0}
function media(item, t) {
  if (!item) return '';
  if (typeof item === 'string') return url(item);
  if (item.src) return url(item.src);
  const n = Math.floor((t - (item.t0 || 0)) * (item.fps || TL.fps)) % (item.count || 1) + 1;
  return url(fmtSeq(item.seq, Math.max(1, n)));
}

// Fluent 3D emoji (1,500+, index in fluent_index.js) via jsDelivr; system emoji fallback via onerror.
const FLUENT_CDN = 'https://cdn.jsdelivr.net/gh/microsoft/fluentui-emoji@main/assets/';
const fluentPath = ch => (typeof FLUENT_INDEX === 'undefined' ? null
  : FLUENT_INDEX[ch] || FLUENT_INDEX[ch.replace(/\uFE0F/g, '')] || FLUENT_INDEX[ch + '\uFE0F']);
function emoji(ch, x, y, size, style = '') {
  const p = TL.fluent !== false && fluentPath(ch);
  const fb = `<span style="font-size:${Math.round(size * .9)}px">${ch}</span>`;
  const inner = p
    ? `<img src="${TL.emoji_dir ? url(TL.emoji_dir + '/' + p) : FLUENT_CDN + encodeURI(p)}" onerror="this.outerHTML='${fb.replace(/"/g, '&quot;')}'">`
    : fb;
  return `<div class="emoji" style="left:${x}px;top:${y}px;width:${size}px;height:${size}px;${style}">${inner}</div>`;
}

const GRADES = {
  normal: 'contrast(1.06) saturate(1.08)',
  bw: 'grayscale(1) contrast(1.18) brightness(.92)',
  sad: 'saturate(.35) sepia(.1) hue-rotate(185deg) brightness(.82) contrast(1.05)',
  mellow: 'sepia(.25) saturate(1.15) brightness(1.05)',
  blur: 'blur(28px) brightness(.55) saturate(1.1)',
};
const activeIn = (list, t) => (list || []).filter(r => t >= r.t0 && t < r.t1);

function arollFilter(t) {
  const g = activeIn(TL.grade, t).pop();
  return GRADES[g ? g.mode : 'normal'] || g.mode;
}
function arollTransform(t) {
  const z = activeIn(TL.zoom, t).pop();
  if (!z) return '';
  const k = z.ramp ? E.inOutSine(prog(t, z.t0, z.t1 - z.t0)) : 1;
  const s = lerp(z.from ?? z.scale, z.scale, k);
  return `transform:scale(${s.toFixed(4)});transform-origin:${z.ox ?? 62}% ${z.oy ?? 35}%;`;
}
function arollImg(t, extraFilter = '', extraStyle = '') {
  if (!TL.aroll) return '<div class="full" style="background:#000"></div>';
  return `<img class="cover" src="${url(fmtSeq(TL.aroll.frames, frameAt(t)))}" style="filter:${arollFilter(t)} ${extraFilter};${arollTransform(t)}${extraStyle}">`;
}
// Person over a replaced background: real cutout if masks exist, else a soft ellipse around the speaker.
function personLayer(t) {
  const p = TL.person || { x: 62, y: 62, rx: 26, ry: 62 };
  const m = `radial-gradient(ellipse ${p.rx}% ${p.ry}% at ${p.x}% ${p.y}%, #000 62%, transparent 100%)`;
  const soft = `-webkit-mask-image:${m};mask-image:${m};`;
  if (TL.aroll?.cutouts) {
    // Missing cutout for this frame -> fall back to the soft ellipse on the plain frame.
    const fb = url(fmtSeq(TL.aroll.frames, frameAt(t)));
    return `<img class="cover" src="${url(fmtSeq(TL.aroll.cutouts, frameAt(t)))}" style="filter:${arollFilter(t)};${arollTransform(t)}"
      onerror="this.onerror=null;this.src='${fb}';this.style.cssText+='${soft}'">`;
  }
  return arollImg(t, '', soft);
}

function captionHTML(t) {
  if (activeIn(TL.captionsHide, t).length) return '';
  const c = (TL.captions || []).find(c => t >= c.t0 && t < c.t1);
  if (!c) return '';
  let cur = -1;
  c.words.forEach((w, i) => { if (t >= w.s) cur = i; });
  return `<div id="cap" class="${TL.caption_style || ''}">${c.words.map((w, i) => `<span class="${i === cur ? 'on' : ''}">${w.w}</span>`).join(' ')}</div>`;
}

const DEFAULT_HIDE_CAPS = new Set(['slam_bg', 'mega', 'orbit', 'mosaic', 'mosaic_wall', 'end_card', 'flash_ring']);

function compose(t) {
  // Full-frame b-rolls linger 0.25 s under whatever follows so back-to-back b-rolls crossfade instead of dipping to black.
  const scenes = (TL.scenes || []).filter(s => t >= s.t0 && (t < s.t1 || (s.type === 'broll' && (s.layout || 'full') === 'full' && t < s.t1 + .25)));
  let cover = false, person = false, hideCaps = false;
  const back = [], front = [];
  for (const s of scenes) {
    const fn = MODULES[s.type];
    if (!fn) { console.warn('unknown module', s.type); continue; }
    const r = fn(s, t, t - s.t0) || {};
    if (r.cover) cover = true;
    if (r.person) person = true;
    if (r.back) back.push(r.back);
    if (r.front) front.push(r.front);
    if (s.hideCaptions ?? (r.hideCaptions || DEFAULT_HIDE_CAPS.has(s.type))) hideCaps = true;
  }
  return fxWrap(t, (cover ? '' : arollImg(t)) + back.join('') + (person ? personLayer(t) : '') + front.join('')) + (hideCaps ? '' : captionHTML(t));
}

// Whole-frame transition accents: timeline.fx = [{ t, type, dur?, amp? }] — captions stay steady on top.
const FX_DUR = { shake: .35, punch: .25, zoom_in: .6, whip: .3, blur_in: .35, glitch: .3, flash: .25, rgb: .3 };
function fxWrap(t, html) {
  const list = (TL.fx || []).filter(f => t >= f.t && t < f.t + (f.dur ?? FX_DUR[f.type] ?? .3));
  if (!list.length) return html;
  let tr = '', fl = '', over = '';
  for (const f of list) {
    const d = f.dur ?? FX_DUR[f.type] ?? .3, k = (t - f.t) / d, j = Math.floor(t * 30);
    if (f.type === 'shake') { const m = (f.amp ?? 14) * (1 - k); tr += ` translate(${(Math.sin(j * 2.1) * m).toFixed(1)}px,${(Math.cos(j * 1.7) * m).toFixed(1)}px) scale(${(1 + m / 300).toFixed(4)})`; }
    if (f.type === 'punch') tr += ` scale(${(1 + (f.amp ?? .12) * (1 - E.outCubic(k))).toFixed(4)})`;
    if (f.type === 'zoom_in') tr += ` scale(${(1 + (f.amp ?? .15) * E.inOutSine(k)).toFixed(4)})`;
    if (f.type === 'whip') {
      const x = k < .5 ? -E.inCubic(k * 2) * 420 : (1 - E.outCubic((k - .5) * 2)) * 420;
      tr += ` translateX(${x.toFixed(1)}px) scale(${(1 + Math.abs(x) / 620).toFixed(4)})`; fl += ` blur(${(Math.sin(Math.PI * k) * 22).toFixed(1)}px)`;
    }
    if (f.type === 'blur_in') fl += ` blur(${((1 - E.outCubic(k)) * 24).toFixed(1)}px) brightness(${(1 + (1 - k) * .4).toFixed(2)})`;
    if (f.type === 'glitch' || f.type === 'rgb') {
      const on = rnd(j) > .35;
      if (on) { tr += ` translateX(${((rnd(j + 1) - .5) * 36).toFixed(1)}px) scale(1.03)`; fl += ` hue-rotate(${Math.round(rnd(j + 2) * 90)}deg) saturate(1.8)`; }
      over += `<div class="full" style="background:repeating-linear-gradient(transparent 0 ${2 + Math.round(rnd(j + 3) * 4)}px, rgba(255,255,255,.07) 0 ${4 + Math.round(rnd(j + 3) * 4)}px);mix-blend-mode:screen"></div>`;
      if (on) over += `<div class="abs" style="left:0;right:0;top:${Math.round(rnd(j + 4) * 640)}px;height:${20 + Math.round(rnd(j + 5) * 60)}px;background:rgba(255,40,90,.35);mix-blend-mode:screen;transform:translateX(${Math.round((rnd(j + 6) - .5) * 80)}px)"></div>`;
    }
    if (f.type === 'flash') over += `<div class="full" style="background:#fff;opacity:${(1 - E.outCubic(k)).toFixed(3)}"></div>`;
  }
  return `<div class="full" style="transform:${tr || 'none'};filter:${fl || 'none'};transform-origin:50% 45%">${html}</div>${over}`;
}

window.init = async (timeline) => {
  TL = timeline;
  TL.fps = TL.fps || 30;
  const stage = document.getElementById('stage');
  // Design space: 1280x720 landscape, 720x1280 vertical (TL.design overrides); output size = TL.width x TL.height.
  const vert = (TL.height || 720) > (TL.width || 1280);
  const [DW, DH] = TL.design || (vert ? [720, 1280] : [1280, 720]);
  stage.style.width = `${DW}px`;
  stage.style.height = `${DH}px`;
  stage.style.transform = `scale(${(TL.width || DW) / DW})`;
  if (vert) document.body.classList.add('vertical');
  document.body.style.width = `${TL.width || DW}px`;
  document.body.style.height = `${TL.height || DH}px`;
  await document.fonts.ready;
  return true;
};

window.renderFrame = async (t) => {
  const stage = document.getElementById('stage');
  stage.innerHTML = compose(t);
  // Chat panes and other .autoscroll boxes always show their newest content (deterministic per frame).
  for (const el of stage.querySelectorAll('.autoscroll')) el.scrollTop = el.scrollHeight;
  const imgs = [...stage.querySelectorAll('img')];
  await Promise.all(imgs.map(i => (i.complete ? Promise.resolve() : i.decode().catch(() => {}))));
  for (const el of stage.querySelectorAll('.autoscroll')) el.scrollTop = el.scrollHeight;
  await document.fonts.ready;
  return imgs.length;
};
