import { execFileSync } from 'node:child_process';
import { describe, expect, it } from 'vitest';
import { toAss, toSrt } from './captions/index.ts';
import { loadBrand } from './config.ts';
import { flowHints, flowPrompt, matchClips, presenterLine, similarity, spokenLine } from './flow/clips.ts';
import { emojiImg } from './render/scenes.ts';
import { parseRepoRef, parseTrending } from './research/github.ts';
import { cueCount, layoutFor, lintScript, type Scene, ScriptSchema, type Word } from './schema.ts';
import { run } from './util.ts';
import { beatExpr, sfxEvents } from './render/audio.ts';
import { speechSegments } from './timeline.ts';
import { chunkWords } from './voice/index.ts';
import { alignTokens, parseNarration } from './voice/narration.ts';

describe('lời đọc', () => {
  it('tách mốc [n] và cú pháp {hiển thị|cách đọc}', () => {
    const p = parseNarration('Ba điểm. [1] Chạy {Open Notebook|Âu-pần Nốt-búc} offline. [2] Có podcast.');
    expect(p.tokens.map((t) => t.display)).toEqual(['Ba', 'điểm.', 'Chạy', 'Open Notebook', 'offline.', 'Có', 'podcast.']);
    expect(p.spokenText).toBe('Ba điểm. Chạy Âu-pần Nốt-búc offline. Có podcast.');
    expect(p.cueTokens.get(1)).toBe(2);
    expect(p.cueTokens.get(2)).toBe(5);
  });

  it('dấu câu sau {…|…} hoặc đứng riêng không thành 1 từ trên phụ đề', () => {
    const p = parseNarration('Tên nó là {Browser Use|Brao-xơ Diu}, [1] mã nguồn mở , miễn phí.');
    expect(p.tokens.map((t) => t.display)).toEqual(['Tên', 'nó', 'là', 'Browser Use,', 'mã', 'nguồn', 'mở,', 'miễn', 'phí.']);
    expect(p.spokenText).toBe('Tên nó là Brao-xơ Diu, mã nguồn mở, miễn phí.');
    expect(p.cueTokens.get(1)).toBe(4);
  });

  it('áp từ điển phát âm nhưng giữ chữ hiển thị', () => {
    const p = parseNarration('Repo GitHub, xịn.', { GitHub: 'Gít Háp' });
    expect(p.tokens[1]).toEqual({ display: 'GitHub,', spoken: ['Gít', 'Háp,'] });
  });

  it('căn mốc thời gian khi giọng máy tách/gộp từ khác, nội suy từ không khớp', () => {
    const p = parseNarration('Tăng 2.992 sao, rất nhanh.');
    const t = alignTokens(p.tokens, [
      { text: 'Tăng', start: 0.1, end: 0.3 },
      { text: '2.992', start: 0.3, end: 1.4 },
      { text: 'sao', start: 1.4, end: 1.6 },
      { text: 'rất', start: 1.7, end: 1.9 },
      { text: 'nhanh', start: 1.9, end: 2.2 },
    ]);
    expect(t.map((x) => x.start)).toEqual([0.1, 0.3, 1.4, 1.7, 1.9]);
    const q = alignTokens(parseNarration('một hai ba bốn').tokens, [
      { text: 'một', start: 0, end: 0.2 },
      { text: 'bốn', start: 1.0, end: 1.2 },
    ]);
    expect(q[1].start).toBeGreaterThan(0.2);
    expect(q[2].end).toBeLessThanOrEqual(1.0001);
  });
});

describe('phụ đề', () => {
  const words: Word[] = [
    { text: 'Mỗi', start: 0, end: 0.2, scene: 0 },
    { text: 'lần', start: 0.2, end: 0.4, scene: 0 },
    { text: 'mở', start: 0.4, end: 0.6, scene: 0 },
    { text: 'phiên,', start: 0.6, end: 0.9, scene: 0 },
    { text: 'AI', start: 1.0, end: 1.2, scene: 0, emph: true },
    { text: 'quên.', start: 1.2, end: 1.5, scene: 1 },
  ];
  it('gom cụm ≤ 4 từ (hộp phụ đề in hoa), ngắt ở dấu phẩy và khi đổi cảnh', () => {
    expect(chunkWords(words).map((x) => x.words.map((w) => w.text).join(' '))).toEqual(['Mỗi lần mở phiên,', 'AI', 'quên.']);
    expect(chunkWords(words, 3).map((x) => x.words.length)).toEqual([3, 1, 1, 1]);
  });
  it('xuất SRT và ASS karaoke (từ đang nói tô màu, đúng font tiếng Việt)', () => {
    const c = chunkWords(words);
    expect(toSrt(c)).toContain('00:00:00,000 --> 00:00:01,000'); // cụm 4 từ giữ tới lúc cụm sau bắt đầu
    const ass = toAss(c, loadBrand());
    expect(ass).toContain('PlayResY: 1920');
    expect(ass).toContain('Be Vietnam Pro Black');
    expect(ass).toMatch(/\{\\c&H00[0-9A-F]{6}\}Mỗi\{\\c&H00FFFFFF&\} lần mở/);
  });
});

describe('ghép clip người dẫn ↔ cảnh', () => {
  const lines = ['Mỗi lần mở phiên mới AI quên sạch dự án.', 'Tuần này nó tăng hơn chín nghìn sao.', 'Comment chữ tool mình gửi link.'];
  it('gán đúng dù thứ tự clip bị xáo, bỏ clip lạ', () => {
    expect(similarity(lines[0], 'mỗi lần mở phiên mới, AI quên sạch dự án')).toBeGreaterThan(0.9);
    const texts = ['Comment chữ tool, mình gửi link.', 'một clip không liên quan gì cả', 'Mỗi lần mở phiên mới AI quên sạch dự án', 'Tuần này nó tăng hơn 9.000 sao'];
    expect(matchClips(lines, texts)).toEqual([2, 3, 0]);
  });
  it('lời gửi Flow: bỏ mốc, dùng cách đọc, có dấu kết câu', () => {
    expect(spokenLine('[1] Cài {npx|en pê ích} nhanh')).toBe('Cài en pê ích nhanh.');
    // người dẫn thật đọc chữ gốc, không đọc phiên âm dành cho giọng máy
    expect(presenterLine('Tên nó là {Browser Use|Brao-xơ Diu} , [1] mã nguồn mở')).toBe('Tên nó là Browser Use, mã nguồn mở.');
  });
  it('prompt Flow @me: chèn lời thoại vào mẫu của kênh, đổi ngoặc kép trong lời', () => {
    const tpl = loadBrand().flow.prompt;
    expect(tpl).toContain('@me');
    expect(flowPrompt(tpl, 'Repo này "xịn" lắm.')).toMatch(/^@me .*"Repo này 'xịn' lắm\."$/);
    expect(flowPrompt('@me nói', 'Chào.')).toBe('@me nói "Chào."');
  });
  it('prompt Flow mặc định: giữ giọng miền Bắc, áo trơn không logo; cảm xúc + cỡ cảnh theo từng cảnh', () => {
    const s = ScriptSchema.parse({
      format: 'repo', topic: 't', title: 't', caption: 'c', presenter: true,
      scenes: [
        { type: 'hook', headline: '1 REPO', narration: 'Có một repo hay.' },
        { type: 'hook', headline: 'CẨN THẬN', tag: 'tự kiểm tra', tag_color: 'red', narration: 'Nhưng nhớ kiểm tra lại.' },
        { type: 'cta', keyword: 'X', narration: 'Bình luận X nhé.' },
      ],
    });
    const p = (i: number) => flowPrompt(loadBrand().flow.prompt, 'Câu.', flowHints(s, i));
    expect(p(0)).toMatch(/giọng Hà Nội \(miền Bắc\)/);
    expect(p(0)).toMatch(/áo sơ mi trắng trơn \(không logo/);
    expect(p(0)).toContain('cận trung');
    expect(p(1)).toContain('cận mặt'); // cảnh mặt kín khung thứ 2 → đổi cỡ cảnh
    expect(p(1)).toContain('cảnh báo');
    expect(p(2)).toContain('cười tươi');
    expect(p(2)).not.toMatch(/\{(khung|cam_xuc|line)\}/);
  });
});

describe('GitHub', () => {
  it('hiểu link / owner/repo', () => {
    expect(parseRepoRef('https://github.com/thedotmack/claude-mem/tree/main')).toBe('thedotmack/claude-mem');
    expect(parseRepoRef('a-b/c.d')).toBe('a-b/c.d');
    expect(() => parseRepoRef('khong-phai-link')).toThrowError(/owner\/repo/);
  });
  it('đọc bảng Trending từ HTML', () => {
    const html = `<article class="Box-row"><h2 class="h3"><a href="/thedotmack/claude-mem" class="Link">thedotmack / claude-mem</a></h2>
      <p class="col-9 color-fg-muted">Persistent Context &amp; memory</p><span itemprop="programmingLanguage">TypeScript</span>
      <a href="/thedotmack/claude-mem/stargazers" class="Link">\n 113,739 </a><span class="d-inline-block float-sm-right">9,318 stars this week</span></article>`;
    expect(parseTrending(html, 'weekly')).toEqual([
      { full_name: 'thedotmack/claude-mem', description: 'Persistent Context & memory', language: 'TypeScript', stars: 113739, gained: 9318, period: 'weekly' },
    ]);
  });
});

describe('kịch bản', () => {
  const base = {
    format: 'repo', topic: 't', title: 't', caption: 'c', hashtags: ['#AI'],
    scenes: [
      { type: 'hook', headline: 'Xin chào', narration: 'Mở đầu ngắn gọn.' },
      { type: 'image', asset: 'img9', narration: 'Ảnh.' },
      { type: 'cta', headline: 'Follow', narration: 'Follow nhé.' },
    ],
  };
  it('báo asset không tồn tại; cảnh cuối phải là cta', () => {
    expect(lintScript(ScriptSchema.parse(base), new Set(['img1'])).some((e) => e.level === 'error' && e.msg.includes('img9'))).toBe(true);
    expect(lintScript(ScriptSchema.parse({ ...base, scenes: base.scenes.slice(0, 2) }), new Set(['img9'])).some((l) => l.msg.includes('cta'))).toBe(true);
  });
  it('người dẫn: cảnh quá 28 từ là lỗi', () => {
    const long = Array.from({ length: 30 }, () => 'từ').join(' ');
    const s = ScriptSchema.parse({ ...base, presenter: true, scenes: [{ ...base.scenes[0], narration: long }, base.scenes[2]] });
    expect(lintScript(s, new Set()).some((l) => l.level === 'error' && l.msg.includes('28'))).toBe(true);
  });
});

describe('bố cục người dẫn (kiểu video mẫu Mem0/CrewAI)', () => {
  const sc = (x: Record<string, unknown>) => ({ narration: 'x', ...x }) as Scene;
  it('mặc định theo loại cảnh; cảnh cần cả khung không đặt "full" được; không người dẫn → none', () => {
    expect(layoutFor(sc({ type: 'hook', headline: 'A' }), true)).toBe('full');
    expect(layoutFor(sc({ type: 'repo', tagline: 'a' }), true)).toBe('pip');
    expect(layoutFor(sc({ type: 'chat', messages: [{ from: 'user', text: 'a' }] }), true)).toBe('split');
    expect(layoutFor(sc({ type: 'terminal', lines: [{ cmd: 'a' }], layout: 'full' }), true)).toBe('split');
    expect(layoutFor(sc({ type: 'chips', items: [{ text: 'a' }], layout: 'pip' }), true)).toBe('full');
    expect(layoutFor(sc({ type: 'hook', headline: 'A' }), false)).toBe('none');
  });
  it('số mốc: tin nhắn + dấu đóng, thẻ, vế "mà là"', () => {
    expect(cueCount(sc({ type: 'chat', messages: [{ text: 'a' }, { text: 'b' }], stamp: 'X' }))).toBe(3);
    expect(cueCount(sc({ type: 'tasks', title: 't', items: [{ text: 'a' }, { text: 'b' }] }))).toBe(2);
    expect(cueCount(sc({ type: 'cards', title: 't', items: [{ name: 'a' }, { name: 'b' }] }))).toBe(2);
    expect(cueCount(sc({ type: 'contrast', no: 'a', yes: 'b' }))).toBe(1);
  });
  it('kịch bản kiểu mẫu qua lint không lỗi; emoji sai bị báo', () => {
    const s = ScriptSchema.parse({
      format: 'repo', topic: 't', title: 't', caption: 'c', hashtags: ['#AI'], presenter: true,
      scenes: [
        { type: 'tasks', title: '1 người làm marketing', items: [{ text: 'Nghiên cứu đối thủ' }, { text: 'Viết content' }], stamp: 'QUÁ TẢI!', narration: 'Một người phải [1] nghiên cứu đối thủ, [2] viết content, [3] quá tải.' },
        { type: 'hook', headline: '4 AI', highlight: '4', tag: 'làm thay bạn', emoji: ['🤖'], narration: 'Có một repo giúp bạn dựng đội bốn AI làm thay.' },
        { type: 'repo', tagline: 'đội AI agent', narration: 'Tên nó là CrewAI, bạn chia việc cho từng agent.' },
        { type: 'cards', title: 'Đội 4 AI agent', items: [{ name: 'Agent 1', role: 'Tìm thông tin' }, { name: 'Agent 2', role: 'Phân tích' }], narration: '[1] Agent một tìm thông tin, [2] agent hai phân tích.' },
        { type: 'chat', title: 'Shop A · Chatbot', messages: [{ from: 'user', text: 'Mình cần tư vấn' }, { from: 'bot', text: 'Xin chào!' }], stamp: 'AI QUÊN SẠCH', narration: '[1] Khách nhắn, [2] bot chào lại, [3] quên sạch.' },
        { type: 'chips', items: [{ text: 'mô hình' }, { text: 'công cụ', emoji: '🛠️' }], narration: 'Cần cấu hình [1] mô hình, [2] công cụ phù hợp.' },
        { type: 'contrast', no: 'nhiều AI là xong', yes: 'Chia việc cho đúng', narration: 'Không phải nhiều AI là xong, [1] mà là chia việc cho đúng.' },
        { type: 'cta', keyword: 'CrewAI', sub: 'Nhận repo + mẫu đội 4 agent', narration: 'Bình luận CrewAI, tôi gửi repo và mẫu đội bốn agent.' },
      ],
    });
    expect(lintScript(s, new Set()).filter((l) => l.level === 'error')).toEqual([]);
    const bad = ScriptSchema.parse({ ...s, scenes: [{ ...s.scenes[1], emoji: ['hi'] }, s.scenes.at(-1)] });
    expect(lintScript(bad, new Set()).some((l) => l.level === 'error' && l.msg.includes('emoji'))).toBe(true);
  });
  it('emoji 3D có sẵn thì dùng ảnh, không có thì dùng emoji của máy', () => {
    expect(emojiImg('🤖')).toMatch(/<img class="emo" src="file:.*\/1f916\.webp"/);
    expect(emojiImg('⚠️')).toContain('26a0.webp');
    expect(emojiImg('🦩')).toContain('emo-txt');
  });
});

describe('dựng clip người dẫn nhanh hơn', () => {
  it('cắt lặng đầu/cuối và khoảng ngập ngừng giữa câu (jump cut), giữ đệm quanh từ', () => {
    const w = [
      { start: 0.6, end: 1.0 }, { start: 1.05, end: 1.5 }, // liền mạch
      { start: 2.3, end: 2.8 }, // ngập ngừng 0,8 s → cắt
      { start: 2.9, end: 3.4 },
    ];
    const segs = speechSegments(w, 8);
    expect(segs).toHaveLength(2);
    expect(segs[0][0]).toBeCloseTo(0.52, 2);
    expect(segs[0][1]).toBeCloseTo(1.57, 2);
    expect(segs[1][0]).toBeCloseTo(2.22, 2);
    expect(segs[1][1]).toBeCloseTo(3.58, 2);
    expect(speechSegments(w, 8, Infinity)).toHaveLength(1); // tắt cắt khoảng ngập ngừng
    expect(speechSegments([], 8)).toEqual([[0, 8]]);
  });
  it('nhạc beat tự tạo: biểu thức ffmpeg có kick + bass + hợp âm, 2 kênh lệch nhẹ, không ký tự làm vỡ lệnh', () => {
    const e = beatExpr(0);
    expect(e).toContain('mod(t,0.5)');
    expect(e).not.toMatch(/['"|]/);
    expect(beatExpr(1)).not.toBe(e);
    expect(loadBrand().presenter).toMatchObject({ speed: 1.1, cut_gaps: true });
    expect(loadBrand().music.bed_db).toBe(-8); // nhạc 8 LU dưới giọng (trước đây ~20 LU → gần như không nghe thấy)
  });
  it('hiệu ứng theo hình: bùm khi chữ to / dấu đỏ, riser dồn tới "1 REPO" và CTA, gõ phím ở ô bình luận, gộp âm sát nhau', () => {
    const s = ScriptSchema.parse({
      format: 'repo', topic: 't', title: 't', caption: 'c',
      scenes: [
        { type: 'tasks', title: 'T', items: [{ text: 'a' }, { text: 'b' }], stamp: 'QUÁ TẢI!', narration: '[1] a [2] b [3] quá tải.' },
        { type: 'hook', headline: '1 REPO', tag: 'x', narration: 'Có một repo.' },
        { type: 'cta', keyword: 'CrewAI', sub: 'Nhận repo', narration: 'Bình luận nhé.' },
      ],
    });
    const sc = (i: number, start: number, end: number, cues: number[] = []) => ({ index: i, type: s.scenes[i].type, start, end, speechEnd: end, audio: '', cues });
    const tl = { width: 1080, height: 1920, fps: 30, duration: 12, words: [], chunks: [], scenes: [sc(0, 0, 4, [0.5, 1.5, 3]), sc(1, 4, 8), sc(2, 8, 12)] };
    const ev = sfxEvents(s, tl);
    const kinds = (k: string) => ev.filter((e) => e.kind === k).map((e) => e.t);
    expect(kinds('hit')).toEqual([3, 4.05]); // dấu "QUÁ TẢI!" + chữ to "1 REPO" (whoosh đổi cảnh ở 4,00 bị gộp vào cú bùm 4,05)
    expect(kinds('riser')).toEqual([4, 8]); // kết thúc đúng lúc bung ý
    expect(ev.find((e) => e.kind === 'type')).toMatchObject({ t: 8.5 });
    expect(kinds('whoosh')).toEqual([8]);
    for (let k = 1; k < ev.length; k++) if (ev[k].kind !== 'riser' && ev[k - 1].kind !== 'riser') expect(ev[k].t - ev[k - 1].t).toBeGreaterThanOrEqual(0.08);
  });
});

describe('chạy lệnh ngoài', () => {
  // uv run … python: python là tiến trình CHÁU — chỉ giết tiến trình con thì cháu giữ ống stdout, lệnh treo mãi.
  it.skipIf(process.platform === 'win32')('hết giờ thì giết cả cây tiến trình và luôn trả kết quả', async () => {
    const mark = `taki-reel-test-${process.pid}-${Date.now()}`;
    const t0 = Date.now();
    const r = await run('sh', ['-c', `sleep 30; echo ${mark}`], { timeoutMs: 300 });
    expect(Date.now() - t0).toBeLessThan(5000);
    expect(r).toMatchObject({ code: -1, timedOut: true });
    expect(r.stderr).toContain('đã dừng lệnh');
    const left = execFileSync('ps', ['-A', '-o', 'ppid=,command='], { encoding: 'utf8' }).split('\n').filter((l) => l.includes('sleep 30') && !l.includes('sh -c'));
    expect(left.filter((l) => l.trim().startsWith('1 '))).toEqual([]); // không còn sleep mồ côi
  });
});
