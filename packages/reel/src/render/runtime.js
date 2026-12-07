/* Runtime trong composition.html. Mọi chuyển động là hàm thuần của thời gian t (giây):
 * window.__seek(t) vẽ đúng khung đó → chụp từng khung → video không giật, không lệch tiếng.
 * Không dùng CSS animation/transition (chạy theo giờ thật, không chụp được chính xác). */
(function () {
  const TL = window.__TL;
  const $$ = (s, r) => Array.from((r || document).querySelectorAll(s));
  const clamp = (x, a = 0, b = 1) => Math.min(b, Math.max(a, x));
  const lerp = (a, b, x) => a + (b - a) * x;
  const E = {
    linear: (x) => x,
    out: (x) => 1 - Math.pow(1 - x, 3),
    in: (x) => x * x * x,
    inout: (x) => (x < 0.5 ? 4 * x * x * x : 1 - Math.pow(-2 * x + 2, 3) / 2),
    back: (x) => {
      const c1 = 1.6, c3 = c1 + 1;
      return 1 + c3 * Math.pow(x - 1, 3) + c1 * Math.pow(x - 1, 2);
    },
    expo: (x) => (x >= 1 ? 1 : 1 - Math.pow(2, -10 * x)),
  };
  const PRE = 0.1; // cảnh hiện sớm hơn lời đọc một chút
  const TIN = 0.36;
  const TOUT = 0.3;
  const warnings = [];

  const scenes = $$('.scene').map((el) => {
    const s = {
      el,
      i: +el.dataset.i,
      start: +el.dataset.start,
      end: +el.dataset.end,
      tin: el.dataset.tin || 'rise',
      tout: el.dataset.tout || 'fade',
      last: el.dataset.last === '1',
      cues: JSON.parse(el.dataset.cues || '[]'),
      nocap: el.dataset.nocap === '1',
    };
    s.dur = s.end - s.start;
    return s;
  });

  function rt(spec, s, fb) {
    if (spec == null || spec === '') return fb;
    const str = String(spec).trim();
    let m = str.match(/^c(\d+)([+-][\d.]+)?$/);
    if (m) {
      const c = s.cues[+m[1] - 1];
      return (c != null ? c - s.start : fb != null ? fb : s.dur) + (m[2] ? +m[2] : 0);
    }
    m = str.match(/^end([+-][\d.]+)?$/);
    if (m) return s.dur + (m[1] ? +m[1] : 0);
    return +str;
  }

  function parseAnims(s) {
    s.anims = $$('[data-a]', s.el).map((n) => {
      const d = n.dataset;
      const a = { n, type: d.a, t: rt(d.t, s, 0), d: d.d != null ? rt(d.d, s, 0.5) : 0.5, e: d.e || 'out' };
      if (d.until) a.until = rt(d.until, s, null);
      if (a.type === 'type') a.text = d.text || n.textContent || '';
      if (a.type === 'count') {
        a.from = +(d.from || 0);
        a.to = +d.to;
        a.dec = +(d.dec || 0);
        a.prefix = d.prefix || '';
        a.suffix = d.suffix || '';
        a.d = d.d != null ? +d.d : 1.1;
      }
      if (a.type === 'kb') {
        a.kb = (d.kb || '1,1.08,0,0,0,0').split(',').map(Number);
        a.d = d.d != null ? rt(d.d, s, s.dur) : s.dur + 0.4;
      }
      if (a.type === 'scroll') {
        a.dist = +d.dist || 0;
        a.d = d.d != null ? rt(d.d, s, s.dur) : Math.max(0.5, s.dur - a.t - 0.25);
      }
      if (a.type === 'frames') {
        a.fps = +d.fps || 10;
        a.frames = $$('img', n);
        a.count = a.frames.length;
      }
      if (a.type === 'float') {
        a.amp = +(d.amp || 10);
        a.phase = +(d.phase || 0);
      }
      if (a.type === 'cuecount' || a.type === 'stack' || a.type === 'carousel') {
        a.cues = String(d.cues || '').split(',').filter(Boolean).map((x, k) => rt(x, s, 0.3 + k * 0.8));
        a.kids = Array.from(n.children);
      }
      if (a.type === 'tilt' || a.type === 'stamp') a.rot = +(d.rot || 0);
      if (a.type === 'punch') {
        a.p = String(d.p || '').split(',').filter(Boolean).map(Number);
        a.z = String(d.z || '1').split(',').map(Number);
      }
      if (a.type === 'spin') a.speed = +(d.speed || 30);
      if (a.type === 'drift') a.k = +(d.k || 1);
      return a;
    });
  }

  function fmt(v, dec) {
    return v.toLocaleString('vi-VN', { minimumFractionDigits: dec, maximumFractionDigits: dec });
  }

  function apply(a, lt, s) {
    const n = a.n;
    const p = clamp((lt - a.t) / (a.d || 0.0001));
    const v = (E[a.e] || E.out)(p);
    switch (a.type) {
      case 'fade':
        n.style.opacity = v;
        break;
      case 'up':
        n.style.opacity = clamp(p * 2.2);
        n.style.transform = `translateY(${(1 - v) * 70}px)`;
        break;
      case 'down':
        n.style.opacity = clamp(p * 2.2);
        n.style.transform = `translateY(${-(1 - v) * 70}px)`;
        break;
      case 'left':
        n.style.opacity = clamp(p * 2.2);
        n.style.transform = `translateX(${(1 - v) * 160}px)`;
        break;
      case 'right':
        n.style.opacity = clamp(p * 2.2);
        n.style.transform = `translateX(${-(1 - v) * 160}px)`;
        break;
      case 'pop':
        n.style.opacity = clamp(p * 3);
        n.style.transform = `scale(${lerp(0.45, 1, E.back(p))})`;
        break;
      case 'zoom':
        n.style.opacity = clamp(p * 2);
        n.style.transform = `scale(${lerp(1.16, 1, v)})`;
        break;
      case 'blur':
        n.style.opacity = v;
        n.style.filter = v >= 1 ? 'none' : `blur(${(1 - v) * 16}px)`;
        break;
      case 'wipe':
        n.style.clipPath = `inset(0 ${(1 - v) * 100}% 0 0)`;
        break;
      case 'mark':
        n.style.backgroundSize = `${v * 100}% 100%`;
        break;
      case 'type': {
        const k = Math.round(clamp((lt - a.t) / (a.d || 0.0001)) * a.text.length);
        if (a._k !== k) {
          n.textContent = a.text.slice(0, k);
          a._k = k;
        }
        break;
      }
      case 'count': {
        const txt = a.prefix + fmt(lerp(a.from, a.to, v), a.dec) + a.suffix;
        if (a._txt !== txt) {
          n.textContent = txt;
          a._txt = txt;
        }
        break;
      }
      case 'kb': {
        const q = E.inout(clamp((lt - a.t) / a.d));
        const k = a.kb;
        n.style.transform = `translate(${lerp(k[2], k[4], q)}%, ${lerp(k[3], k[5], q)}%) scale(${lerp(k[0], k[1], q)})`;
        break;
      }
      case 'scroll': {
        const q = E.inout(clamp((lt - a.t) / a.d));
        n.style.transform = `translateY(${-q * a.dist}px)`;
        break;
      }
      case 'float':
        n.style.transform = `translateY(${Math.sin((lt + a.phase) * 2.1) * a.amp}px)`;
        break;
      case 'pulse':
        n.style.transform = `scale(${1 + Math.sin(lt * 4.5) * 0.035})`;
        break;
      case 'spin':
        n.style.transform = `rotate(${lt * a.speed}deg)`;
        break;
      case 'punch': { // đổi khung tức thì ở mốc (jump cut / punch-in), giữa hai mốc trôi nhẹ cho sống động
        let k = 0;
        while (k < a.p.length && lt >= a.p[k]) k++;
        const z = a.z[k % a.z.length];
        const s0 = k ? a.p[k - 1] : 0;
        const s1 = k < a.p.length ? a.p[k] : s.dur;
        const q = clamp((lt - s0) / Math.max(0.3, s1 - s0));
        const dx = (k % 2 ? 1 : -1) * (z - 1) * 6;
        n.style.transform = `translate(${dx}%, 0) scale(${z * (1 + 0.025 * q)})`;
        break;
      }
      case 'slam': // chữ to đập vào màn hình
        n.style.opacity = clamp(p * 4);
        n.style.transform = `scale(${lerp(1.55, 1, E.out(p))})`;
        break;
      case 'tilt': { // nhãn nghiêng bật ra
        const b = E.back(p);
        n.style.opacity = clamp(p * 3);
        n.style.transform = `rotate(${lerp(a.rot - 12, a.rot, b)}deg) scale(${lerp(0.4, 1, b)})`;
        break;
      }
      case 'swing': // chữ khối 3D xoay vào
        n.style.opacity = clamp(p * 2.5);
        n.style.transform = `perspective(1400px) rotateY(${lerp(-80, 0, E.out(p))}deg) scale(${lerp(0.85, 1, v)})`;
        break;
      case 'stamp': // dấu đỏ đóng xuống
        n.style.opacity = clamp(p * 5);
        n.style.transform = `rotate(${a.rot}deg) scale(${lerp(2.6, 1, E.out(p))})`;
        break;
      case 'msg':
        n.style.opacity = clamp(p * 2.5);
        n.style.transform = `translateY(${(1 - v) * 36}px) scale(${lerp(0.86, 1, E.back(p))})`;
        break;
      case 'drift':
        n.style.transform = `translate(${Math.sin(lt * 0.35 * a.k + a.k) * 90}px, ${Math.cos(lt * 0.28 * a.k + a.k * 2) * 70}px)`;
        break;
      case 'wipe-c':
        n.style.transform = `scaleX(${v})`;
        break;
      case 'cuecount': {
        let c = 0;
        for (const x of a.cues) if (lt >= x) c++;
        if (a._c !== c) {
          n.textContent = String(c);
          a._c = c;
        }
        const since = c ? lt - a.cues[c - 1] : 9;
        n.style.transform = `scale(${1 + 0.4 * clamp(1 - since / 0.25)})`;
        n.style.opacity = c ? 1 : 0;
        break;
      }
      case 'stack': { // thông báo mới chồng lên trên, cái cũ bị đẩy xuống
        const st = a.cues.map((c) => clamp((lt - c) / 0.3));
        a.kids.forEach((el, i) => {
          let depth = 0;
          for (let j = i + 1; j < a.kids.length; j++) depth += E.out(st[j]);
          const sh = st[i];
          el.style.opacity = sh <= 0 ? 0 : clamp(sh * 3) * clamp(1 - Math.max(0, depth - 2.2));
          el.style.transform = `translateY(${depth * 104 - (1 - E.out(sh)) * 70}px) scale(${1 - depth * 0.06})`;
          el.style.zIndex = String(100 - Math.round(depth * 10));
        });
        break;
      }
      case 'carousel': { // thẻ đang nói ở giữa, thẻ khác lùi sang hai bên
        let pos = 0;
        a.cues.forEach((c, k) => {
          if (k > 0) pos += E.inout(clamp((lt - c) / 0.45));
        });
        a.kids.forEach((el, i) => {
          const o = i - pos;
          const ao = Math.abs(o);
          el.style.transform = `translateX(${o * 300}px) perspective(1200px) rotateY(${clamp(o, -1.6, 1.6) * -24}deg) scale(${1 - Math.min(ao, 1.6) * 0.2})`;
          el.style.opacity = ao > 2.3 ? 0 : clamp(1 - Math.max(0, ao - 0.2) * 0.38);
          el.style.zIndex = String(100 - Math.round(ao * 10));
          el.classList.toggle('on', ao < 0.5);
        });
        break;
      }
      case 'frames': {
        if (!a.count) break;
        const idx = Math.min(a.count - 1, Math.max(0, Math.floor((lt - a.t) * a.fps)));
        if (a._i !== idx) {
          if (a._i != null && a.frames[a._i]) a.frames[a._i].style.visibility = 'hidden';
          a.frames[idx].style.visibility = 'visible';
          a._i = idx;
        }
        break;
      }
      case 'active': {
        const on = lt >= a.t && (a.until == null || lt < a.until);
        n.classList.toggle('on', on);
        n.classList.toggle('past', a.until != null && lt >= a.until);
        break;
      }
      case 'caret':
        n.style.opacity = Math.floor(lt * 2.4) % 2 === 0 ? 1 : 0.1;
        break;
      case 'show':
        n.style.visibility = lt >= a.t && (a.until == null || lt < a.until) ? 'visible' : 'hidden';
        break;
    }
  }

  function sceneStyle(s, t) {
    const lt = t - s.start;
    const vin = clamp((lt + PRE) / TIN);
    const vout = s.last ? 0 : clamp((t - s.end) / TOUT);
    const ei = E.out(vin);
    const eo = E.in(vout);
    let op = 1;
    let tf = '';
    switch (s.tin) {
      case 'rise':
        op *= ei;
        tf += `translateY(${(1 - ei) * 90}px) scale(${lerp(0.965, 1, ei)}) `;
        break;
      case 'zoom':
        op *= ei;
        tf += `scale(${lerp(1.14, 1, ei)}) `;
        break;
      case 'slide':
        tf += `translateX(${(1 - ei) * 100}%) `;
        break;
      case 'fade':
        op *= ei;
        break;
    }
    switch (s.tout) {
      case 'fade':
        op *= 1 - eo;
        tf += `scale(${lerp(1, 1.05, eo)}) `;
        break;
      case 'zoom':
        op *= 1 - eo;
        tf += `scale(${lerp(1, 0.88, eo)}) `;
        break;
      case 'slide':
        tf += `translateX(${-eo * 100}%) `;
        break;
      case 'rise':
        op *= 1 - eo;
        tf += `translateY(${-eo * 90}px) `;
        break;
      case 'none':
        if (vout > 0) op = 0;
        break;
    }
    s.el.style.opacity = op;
    s.el.style.transform = tf || 'none';
  }

  /* ---------------- phụ đề */
  const cap = document.getElementById('cap');
  const cbox = cap.querySelector('.cbox') || cap;
  let capIdx = -2;
  let capSpans = [];
  const escH = (x) => String(x).replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c]);
  const clean = (w) => w.replace(/^["“'(]+|[.,;:"”')]+$/g, '');
  // chữ in hoa như video mẫu, trừ tên riêng có số / hoa giữa từ (Mem0, GitHub, CrewAI)
  const isUp = (c) => c !== c.toLocaleLowerCase('vi');
  const isLow = (c) => c !== c.toLocaleUpperCase('vi');
  const brandy = (w) => {
    for (let i = 1; i < w.length; i++) if (isUp(w[i]) && isLow(w[i - 1])) return true;
    return false;
  };
  const upper = (w) => (/\d/.test(w) || brandy(w) ? w : w.toLocaleUpperCase('vi'));
  function captions(t, hide) {
    const ch = TL.chunks;
    let lo = 0, hi = ch.length - 1, idx = -1;
    while (lo <= hi) {
      const mid = (lo + hi) >> 1;
      if (ch[mid].start <= t + 0.03) {
        idx = mid;
        lo = mid + 1;
      } else hi = mid - 1;
    }
    if (idx >= 0 && t >= ch[idx].end) idx = -1;
    if (hide) idx = -1;
    if (idx !== capIdx) {
      capIdx = idx;
      cbox.innerHTML = idx < 0 ? '' : ch[idx].words.map((w) => `<span class="w${w.emph ? ' em' : ''}">${escH(upper(clean(w.text)))}</span>`).join(' ');
      capSpans = $$('.w', cbox);
      cap.style.visibility = idx < 0 ? 'hidden' : 'visible';
    }
    if (idx < 0) return;
    const c = ch[idx];
    const p = clamp((t - c.start + 0.03) / 0.14);
    cap.style.opacity = clamp(p * 2.5);
    cap.style.transform = `translateY(-50%) scale(${lerp(0.82, 1, E.back(p))})`;
    c.words.forEach((w, i) => {
      const nx = c.words[i + 1];
      capSpans[i].classList.toggle('on', t + 0.03 >= w.start && (!nx || t + 0.03 < nx.start));
    });
  }

  /* ---------------- nền */
  const blobs = $$('.blob');
  const prog = document.getElementById('prog');
  function background(t) {
    blobs.forEach((b, i) => {
      const k = i + 1;
      b.style.transform = `translate(${Math.sin(t * 0.32 * k + k) * 110}px, ${Math.cos(t * 0.27 * k + k * 2) * 90}px) scale(${1 + Math.sin(t * 0.4 + k) * 0.08})`;
    });
    if (prog) prog.style.width = `${clamp(t / TL.duration) * 100}%`;
  }

  window.__seek = function (t) {
    background(t);
    let hideCap = false;
    // bố cục của cảnh đang chiếu → vị trí phụ đề (styles.css: body[data-lay])
    let cur = scenes[0];
    for (const s of scenes) if (t >= s.start - PRE) cur = s;
    const lay = (cur && cur.el.dataset.lay) || 'none';
    if (document.body.dataset.lay !== lay) document.body.dataset.lay = lay;
    for (const s of scenes) {
      const vis = t >= s.start - PRE && (s.last ? t <= s.end + 1 : t < s.end + TOUT);
      if (!vis) {
        if (s._vis !== false) {
          s.el.style.display = 'none';
          s._vis = false;
        }
        continue;
      }
      if (s._vis !== true) {
        s.el.style.display = 'block';
        s._vis = true;
      }
      sceneStyle(s, t);
      const lt = t - s.start;
      for (const a of s.anims) apply(a, lt, s);
      if (s.nocap && t >= s.start && t < s.end) hideCap = true;
    }
    captions(t, hideCap);
  };

  /* ---------------- clip người dẫn: tua <video> đúng khung rồi mới chụp */
  const sceneVideos = scenes.map((s) =>
    $$('video.pres', s.el).map((v) => ({ v, inT: +v.dataset.in || 0, map: v.dataset.map ? JSON.parse(v.dataset.map) : null, speed: +v.dataset.speed || 1 })),
  );
  // thời gian trong cảnh → giây của clip (bỏ đoạn đã cắt, tính tốc độ)
  const clipTime = (o, lt) => {
    if (!o.map) return lt + o.inT;
    let k = 0;
    while (k + 1 < o.map.length && lt >= o.map[k + 1][0]) k++;
    const [l0, a, b] = o.map[k];
    return Math.min(b, a + Math.max(0, lt - l0) * o.speed);
  };
  const seekVideo = (v, target) =>
    new Promise((res) => {
      const done = () => res();
      v.addEventListener('seeked', done, { once: true });
      setTimeout(done, 3000); // không treo nếu trình duyệt bỏ sự kiện
      v.currentTime = target;
    });
  window.__seekAsync = async function (t) {
    window.__seek(t);
    const waits = [];
    scenes.forEach((s, i) => {
      if (!s._vis) return;
      for (const o of sceneVideos[i]) {
        const max = (o.v.duration || 1e9) - 0.001;
        const target = Math.max(0, Math.min(max, clipTime(o, t - s.start)));
        if (Math.abs(o.v.currentTime - target) > 0.0005) waits.push(seekVideo(o.v, target));
      }
    });
    if (waits.length) await Promise.all(waits);
  };

  /* ---------------- tự co chữ cho vừa khung + kiểm tra tràn */
  function fits(el) {
    if (el.scrollWidth > el.clientWidth + 2) return false;
    const lines = +el.dataset.lines || 0;
    if (lines) {
      const cs = getComputedStyle(el);
      const lh = parseFloat(cs.lineHeight) || parseFloat(cs.fontSize) * 1.15;
      const pad = (parseFloat(cs.paddingTop) || 0) + (parseFloat(cs.paddingBottom) || 0);
      return el.scrollHeight - pad <= lh * lines + 4;
    }
    return el.scrollHeight <= el.clientHeight + 2;
  }
  function fitAll() {
    for (const s of scenes) {
      s.el.style.display = 'block';
      s.el.style.opacity = '0';
      s.el.style.transform = 'none';
    }
    for (const el of $$('[data-fit]')) {
      // data-fit1="max,min": ưu tiên 1 dòng (chữ to kiểu "CHATBOT", tên repo); không vừa mới cho xuống dòng theo data-fit
      if (el.dataset.fit1) {
        const [m1, n1] = el.dataset.fit1.split(',').map(Number);
        const keep = el.dataset.lines || '';
        el.dataset.lines = '1';
        let lo1 = n1, hi1 = m1, best1 = 0;
        el.style.fontSize = m1 + 'px';
        if (fits(el)) best1 = m1;
        else {
          el.style.fontSize = n1 + 'px';
          if (fits(el)) {
            best1 = n1;
            for (let k = 0; k < 9; k++) {
              const mid = (lo1 + hi1) / 2;
              el.style.fontSize = mid + 'px';
              if (fits(el)) {
                best1 = mid;
                lo1 = mid;
              } else hi1 = mid;
            }
          }
        }
        if (best1) {
          el.style.fontSize = Math.floor(best1) + 'px';
          continue;
        }
        el.dataset.lines = keep;
      }
      const [max, min] = el.dataset.fit.split(',').map(Number);
      let lo = min, hi = max, best = min;
      el.style.fontSize = max + 'px';
      if (fits(el)) best = max;
      else {
        for (let k = 0; k < 10; k++) {
          const mid = (lo + hi) / 2;
          el.style.fontSize = mid + 'px';
          if (fits(el)) {
            best = mid;
            lo = mid;
          } else hi = mid;
        }
      }
      el.style.fontSize = Math.floor(best) + 'px';
      if (!fits(el)) {
        const sc = el.closest('.scene');
        warnings.push(`Cảnh ${sc ? +sc.dataset.i + 1 : '?'}: chữ "${(el.textContent || '').trim().slice(0, 40)}…" vẫn tràn ở cỡ nhỏ nhất ${min}px — rút gọn nội dung.`);
      }
    }
    for (const s of scenes) {
      const st = s.el.querySelector('.stage');
      if (st && st.scrollHeight > st.clientHeight + 6) {
        warnings.push(`Cảnh ${s.i + 1} (${s.el.dataset.type}): nội dung cao ${st.scrollHeight}px > khung ${st.clientHeight}px — bớt chữ/ý.`);
      }
      s.el.style.display = 'none';
      s.el.style.opacity = '';
      s._vis = false;
    }
  }

  async function init() {
    await document.fonts.ready;
    await Promise.all($$('img').map((img) => (img.complete && img.naturalWidth ? img.decode().catch(() => {}) : new Promise((r) => {
      img.onload = () => img.decode().then(r, r);
      img.onerror = () => {
        warnings.push(`Không tải được ảnh ${img.getAttribute('src')}`);
        r();
      };
    }))));
    await Promise.all(
      $$('video.pres').map((v) =>
        v.readyState >= 2
          ? null
          : new Promise((r) => {
              v.addEventListener('loadeddata', r, { once: true });
              v.addEventListener(
                'error',
                () => {
                  warnings.push(`Không mở được clip ${v.getAttribute('src')}`);
                  r();
                },
                { once: true },
              );
              v.load();
            }),
      ),
    );
    fitAll();
    scenes.forEach(parseAnims);
    await window.__seekAsync(0);
    window.__warnings = warnings;
    window.__ready = true;
    if (location.search.includes('preview')) preview();
  }

  /* ---------------- xem trước trong trình duyệt: ?preview */
  function preview() {
    const bar = document.createElement('div');
    bar.id = 'pv';
    bar.innerHTML = '<button id="pvb">▶</button><input id="pvr" type="range" min="0" step="0.01"><span id="pvt"></span>';
    document.body.appendChild(bar);
    const r = document.getElementById('pvr');
    const b = document.getElementById('pvb');
    const tt = document.getElementById('pvt');
    const au = document.getElementById('pvaudio');
    r.max = TL.duration;
    let playing = false, t0 = 0, w0 = 0;
    const show = (t) => {
      window.__seekAsync(t);
      r.value = t;
      tt.textContent = t.toFixed(2) + 's / ' + TL.duration.toFixed(1) + 's';
    };
    const loop = () => {
      if (!playing) return;
      const t = w0 + (performance.now() - t0) / 1000;
      if (t >= TL.duration) {
        playing = false;
        b.textContent = '▶';
        if (au) au.pause();
        return show(TL.duration);
      }
      show(t);
      requestAnimationFrame(loop);
    };
    b.onclick = () => {
      playing = !playing;
      b.textContent = playing ? '❚❚' : '▶';
      if (playing) {
        w0 = +r.value >= TL.duration ? 0 : +r.value;
        t0 = performance.now();
        if (au) {
          au.currentTime = w0;
          au.play().catch(() => {});
        }
        loop();
      } else if (au) au.pause();
    };
    r.oninput = () => {
      playing = false;
      b.textContent = '▶';
      if (au) au.pause();
      show(+r.value);
    };
    const fit = () => {
      const k = Math.min(window.innerWidth / 1080, (window.innerHeight - 60) / 1920);
      document.getElementById('root').style.transform = `scale(${k})`;
    };
    fit();
    window.addEventListener('resize', fit);
    show(0);
  }

  init();
})();
