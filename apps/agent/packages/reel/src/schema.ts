import { z } from 'zod';

/**
 * Hợp đồng giữa phần "sáng tạo" (LLM / agent viết script.json) và phần dựng video.
 * Schema chỉ kiểm cấu trúc; giới hạn độ dài/nhịp nằm ở lintScript() để báo lỗi dễ hiểu.
 */
const opt = <T extends z.ZodType>(s: T) => s.nullish();

export const TRANSITIONS = ['rise', 'zoom', 'slide', 'fade', 'none'] as const;
/** Bố cục người dẫn: full = mặt kín khung (chữ to phía trên), split = đồ hoạ nửa trên + mặt nửa dưới,
 *  pip = đồ hoạ kín khung + mặt trong vòng tròn phía dưới, none = chỉ đồ hoạ (vẫn tiếng người dẫn). */
export const LAYOUTS = ['full', 'split', 'pip', 'none'] as const;
export type Layout = (typeof LAYOUTS)[number];

const base = {
  /** Lời đọc tiếng Việt. Hỗ trợ [1] [2]… (mốc hiện từng ý) và {Hiển thị|cách đọc}. */
  narration: z.string().min(1),
  /** Từ/cụm cần tô màu trong phụ đề. */
  emphasis: opt(z.array(z.string())),
  transition: opt(z.enum(TRANSITIONS)),
  /** Giữ cảnh thêm N giây sau khi đọc xong (để người xem kịp đọc chữ trên hình). */
  hold: opt(z.number().min(0).max(4)),
  /** Video có người dẫn: full | split | pip | none (xem LAYOUTS). Bỏ trống = theo loại cảnh. */
  layout: opt(z.enum(LAYOUTS)),
  /** 1–3 emoji 3D trang trí quanh nội dung (vd "📦", "🤖", "⚠️"). */
  emoji: opt(z.array(z.string()).max(3)),
};

const Side = z.object({ label: z.string(), items: z.array(z.string()).min(1) });

export const SceneSchema = z.discriminatedUnion('type', [
  z.object({
    type: z.literal('hook'),
    ...base,
    kicker: opt(z.string()),
    headline: z.string().min(1),
    highlight: opt(z.string()),
    /** Nhãn nghiêng dưới chữ to (vd "QUÊN KHÁCH?", "BỘ NHỚ CHO AI"). */
    tag: opt(z.string()),
    tag_color: opt(z.enum(['yellow', 'white', 'red'])),
    image: opt(z.string()),
  }),
  z.object({
    type: z.literal('repo'),
    ...base,
    repo: opt(z.string()),
    tagline: z.string().min(1),
    image: opt(z.string()),
  }),
  z.object({
    type: z.literal('stat'),
    ...base,
    value: z.union([z.string(), z.number()]).transform(String),
    label: z.string(),
    sub: opt(z.string()),
    icon: opt(z.string()),
  }),
  z.object({
    type: z.literal('image'),
    ...base,
    asset: z.string(),
    title: opt(z.string()),
    motion: opt(z.enum(['zoom-in', 'zoom-out', 'pan-down', 'pan-up', 'none'])),
    frame: opt(z.enum(['browser', 'phone', 'card', 'none'])),
  }),
  z.object({ type: z.literal('scroll'), ...base, asset: z.string(), title: opt(z.string()) }),
  z.object({
    type: z.literal('bullets'),
    ...base,
    title: z.string(),
    items: z.array(z.object({ text: z.string(), icon: opt(z.string()) })).min(1),
  }),
  z.object({
    type: z.literal('terminal'),
    ...base,
    title: opt(z.string()),
    lines: z.array(z.object({ cmd: opt(z.string()), out: opt(z.string()) })).min(1),
  }),
  z.object({
    type: z.literal('code'),
    ...base,
    title: opt(z.string()),
    lang: z.string().default('bash'),
    code: z.string(),
  }),
  z.object({
    type: z.literal('prompt'),
    ...base,
    index: z.number().int(),
    title: z.string(),
    prompt: z.string(),
    tag: opt(z.string()),
  }),
  z.object({
    type: z.literal('quote'),
    ...base,
    text: z.string(),
    highlight: opt(z.string()),
    /** Dòng nhỏ phía trên chữ to. */
    sub: opt(z.string()),
    source: opt(z.string()),
  }),
  z.object({ type: z.literal('compare'), ...base, title: opt(z.string()), left: Side, right: Side }),
  z.object({
    type: z.literal('rank'),
    ...base,
    rank: z.number().int(),
    repo: opt(z.string()),
    name: z.string(),
    value: opt(z.string()),
    sub: opt(z.string()),
    image: opt(z.string()),
  }),
  z.object({
    type: z.literal('cta'),
    ...base,
    /** Mặc định "Bình luận từ khoá". */
    headline: opt(z.string()),
    /** Quà khi bình luận, vd "Nhận repo + sơ đồ bộ nhớ". */
    sub: opt(z.string()),
    keyword: opt(z.string()),
  }),
  /** Điện thoại mô phỏng cuộc chat; tin nhắn hiện theo mốc [1] [2]…, `stamp` đóng dấu ở cuối (vd "AI QUÊN SẠCH"). */
  z.object({
    type: z.literal('chat'),
    ...base,
    title: opt(z.string()),
    label: opt(z.string()),
    messages: z.array(z.object({ from: z.enum(['user', 'bot', 'note']).default('user'), text: z.string() })).min(1),
    stamp: opt(z.string()),
  }),
  /** Nhãn nhỏ bay quanh mặt người dẫn (vd "lưu sở thích", "được phép"), hiện theo mốc. */
  z.object({
    type: z.literal('chips'),
    ...base,
    title: opt(z.string()),
    items: z.array(z.object({ text: z.string(), emoji: opt(z.string()) })).min(1),
  }),
  /** Chồng việc dồn lên (thông báo) + dấu "QUÁ TẢI!" — mở bài bằng nỗi đau. */
  z.object({
    type: z.literal('tasks'),
    ...base,
    title: z.string(),
    items: z.array(z.object({ text: z.string(), sub: opt(z.string()), emoji: opt(z.string()) })).min(1),
    stamp: opt(z.string()),
  }),
  /** Thẻ trượt ngang (vd đội agent), thẻ đang nói nổi lên theo mốc. */
  z.object({
    type: z.literal('cards'),
    ...base,
    title: z.string(),
    items: z.array(z.object({ name: z.string(), role: opt(z.string()), emoji: opt(z.string()) })).min(2),
  }),
  /** "✗ không phải A" → "B ✓" (B gõ ra ở mốc [1]). */
  z.object({
    type: z.literal('contrast'),
    ...base,
    no: z.string(),
    yes: z.string(),
  }),
]);

export const FORMATS = ['repo', 'top', 'prompts', 'tips'] as const;
export type Format = (typeof FORMATS)[number];

export const ScriptSchema = z.object({
  format: z.enum(FORMATS),
  topic: z.string(),
  title: z.string(),
  badge: opt(z.string()),
  series: opt(z.string()),
  caption: z.string(),
  hashtags: z.array(z.string()).default([]),
  pinned_comment: opt(z.string()),
  voice: opt(z.string()),
  /** true = lời do người dẫn (config/nhan-vat.json) nói, quay bằng Google Flow; false = giọng máy, không mặt người. */
  presenter: z.boolean().default(false),
  scenes: z.array(SceneSchema).min(2),
});

export type Scene = z.infer<typeof SceneSchema>;
export type SceneType = Scene['type'];

/** Số mốc [n] cảnh cần (để chia đều khi lời đọc không đánh mốc). */
export function cueCount(sc: Scene): number {
  switch (sc.type) {
    case 'bullets':
    case 'chips':
    case 'cards':
      return sc.items.length;
    case 'tasks':
      return sc.items.length + (sc.stamp ? 1 : 0);
    case 'chat':
      return sc.messages.length + (sc.stamp ? 1 : 0);
    case 'terminal':
      return sc.lines.length;
    case 'compare':
      return 2;
    case 'contrast':
      return 1;
    default:
      return 0;
  }
}

const DEFAULT_LAYOUT: Record<SceneType, Layout> = {
  hook: 'full', chips: 'full', tasks: 'full', cta: 'full',
  repo: 'pip', stat: 'pip', quote: 'pip', contrast: 'pip', rank: 'pip', prompt: 'pip',
  image: 'split', scroll: 'split', bullets: 'split', terminal: 'split', code: 'split', compare: 'split', chat: 'split', cards: 'split',
};
/** Loại cảnh vẽ được ở dải trên khi mặt người dẫn kín khung. */
export const FULL_OK = new Set<SceneType>(['hook', 'chips', 'tasks', 'cta', 'quote', 'stat']);

/** Bố cục thật của cảnh: không người dẫn → none; "full" cho cảnh cần cả khung → split; chips/tasks luôn trên mặt. */
export function layoutFor(sc: Scene, presenter: boolean): Layout {
  if (!presenter) return 'none';
  const want = sc.layout ?? DEFAULT_LAYOUT[sc.type];
  if (want === 'full' && !FULL_OK.has(sc.type)) return 'split';
  if ((sc.type === 'chips' || sc.type === 'tasks') && (want === 'split' || want === 'pip')) return 'full';
  return want;
}
export type Script = z.infer<typeof ScriptSchema>;

/* ------------------------------------------------------------------ research */

export type Asset = {
  id: string;
  kind: 'image' | 'tall' | 'anim';
  /** Đường dẫn tương đối so với thư mục video. */
  file: string;
  w: number;
  h: number;
  desc: string;
  repo?: string;
  frames?: { dir: string; count: number; fps: number };
};

export type RepoInfo = {
  full_name: string;
  owner: string;
  name: string;
  url: string;
  description: string;
  homepage: string | null;
  stars: number;
  forks: number;
  language: string | null;
  license: string | null;
  topics: string[];
  created_at: string;
  pushed_at: string;
  gained?: number;
  gained_period?: 'daily' | 'weekly' | 'monthly';
  readme: string;
};

export type Research = {
  kind: 'repo' | 'top' | 'topic';
  created: string;
  topic: string;
  repos: RepoInfo[];
  assets: Asset[];
  notes?: string;
};

/* ------------------------------------------------------------------ timeline */

export type Word = { text: string; start: number; end: number; scene: number; emph?: boolean };
export type Chunk = { start: number; end: number; scene: number; words: Word[] };
export type SceneTiming = {
  index: number;
  type: SceneType;
  start: number;
  end: number;
  speechEnd: number;
  audio: string;
  cues: number[];
  /** Clip người dẫn (tương đối thư mục video) + giây bắt đầu dùng trong clip. */
  clip?: string;
  clipIn?: number;
  /** Đoạn clip được dùng (jump cut): [giây bắt đầu trong cảnh, từ giây clip, tới giây clip]. */
  clipMap?: [number, number, number][];
  /** Tốc độ phát clip (1.1 = nhanh 10%, tiếng + hình cùng tốc độ). */
  clipSpeed?: number;
  /** Mốc đổi khung (zoom in/out) tính từ đầu cảnh. */
  punches?: number[];
  layout?: Layout;
};
export type Timeline = {
  width: number;
  height: number;
  fps: number;
  duration: number;
  scenes: SceneTiming[];
  words: Word[];
  chunks: Chunk[];
};

/* ------------------------------------------------------------------ lint */

export type Lint = { level: 'error' | 'warn'; scene?: number; msg: string };

const words = (s: string) =>
  s
    .replace(/\[\d+\]/g, ' ')
    .replace(/\{([^|{}]+)\|[^{}]+\}/g, '$1')
    .split(/\s+/)
    .filter(Boolean).length;

const TARGET: Record<Format, [number, number]> = {
  repo: [110, 210],
  top: [170, 330],
  prompts: [60, 170],
  tips: [120, 260],
};

/** Kiểm tra ngữ nghĩa + nhịp. error = phải sửa trước khi dựng; warn = nên sửa. */
export function lintScript(s: Script, assetIds: Set<string>, repoNames: Set<string> = new Set()): Lint[] {
  const out: Lint[] = [];
  const e = (msg: string, scene?: number) => out.push({ level: 'error', msg, scene });
  const w = (msg: string, scene?: number) => out.push({ level: 'warn', msg, scene });

  const opener = s.scenes[0]?.type;
  if (opener === 'cta') e('Cảnh đầu tiên không được là "cta".', 0);
  else if (opener && !['hook', 'tasks', 'chat', 'stat', 'quote'].includes(opener)) w('Cảnh đầu nên là "hook" (hoặc "tasks"/"chat" nêu nỗi đau) để giữ người xem trong 2 giây đầu.', 0);
  if (s.scenes.at(-1)?.type !== 'cta') e('Cảnh cuối phải là "cta".', s.scenes.length - 1);

  const total = s.scenes.reduce((n, sc) => n + words(sc.narration), 0);
  const [lo, hi] = TARGET[s.format];
  if (total < lo) w(`Lời đọc tổng ${total} từ — ngắn so với định dạng ${s.format} (${lo}–${hi}).`);
  if (total > hi) w(`Lời đọc tổng ${total} từ — dài so với định dạng ${s.format} (${lo}–${hi}); reel dễ bị lướt qua.`);

  if (s.presenter) {
    s.scenes.forEach((sc, i) => {
      if (sc.layout === 'full' && !FULL_OK.has(sc.type)) w(`layout "full" không hợp cảnh ${sc.type} (cần cả khung) — sẽ dựng kiểu "split".`, i);
      const n = words(sc.narration);
      if (n > 28) e(`Người dẫn: cảnh ${n} từ — mỗi cảnh là 1 clip Flow (@me) khoảng 8 giây, tối đa ~28 từ; tách cảnh.`, i);
      if (n < 5) w('Người dẫn: cảnh quá ngắn (< 5 từ) — clip Flow tối thiểu ~4 giây, gộp với cảnh bên cạnh.', i);
    });
  }

  s.scenes.forEach((sc, i) => {
    const n = words(sc.narration);
    if (/https?:\/\/|www\./i.test(sc.narration)) e('Lời đọc có URL — TTS sẽ đọc nguyên đường link.', i);
    if (/@\w/.test(sc.narration)) w('Lời đọc có @handle — TTS đọc rất khó nghe.', i);
    if (/\p{Extended_Pictographic}/u.test(sc.narration)) e('Lời đọc có emoji.', i);
    if (/\d{1,3}([.,]\d{3})+|\d{4,}/.test(sc.narration.replace(/\{[^}]*\}/g, '')))
      w('Số dài trong lời đọc — nên làm tròn kiểu "gần 3 nghìn" cho tự nhiên.', i);
    if (n > 48) w(`Cảnh dài ${n} từ — nên tách thành 2 cảnh để hình thay đổi thường hơn.`, i);

    const needAsset = (id: string | null | undefined, field: string) => {
      if (id && !assetIds.has(id)) e(`${field}="${id}" không có trong danh sách asset (${[...assetIds].join(', ') || 'trống'}).`, i);
    };
    (sc.emoji ?? []).forEach((em) => {
      if (!/^\p{Extended_Pictographic}/u.test(em.trim())) e(`emoji "${em}" không phải emoji.`, i);
    });
    switch (sc.type) {
      case 'hook':
        if (i === 0 && n > 18) w(`Hook ${n} từ — nên ≤ 16 từ (≈ 3 giây) để giữ người xem.`, i);
        if (sc.headline.length > 40) w(`Headline ${sc.headline.length} ký tự — chữ to nên ≤ 14 ký tự (1 dòng, vd "CHATBOT", "1 REPO"), ý phụ đưa vào "tag".`, i);
        if (sc.tag && sc.tag.length > 28) w(`tag ${sc.tag.length} ký tự — nên ≤ 24.`, i);
        if (sc.highlight && !sc.headline.toLowerCase().includes(sc.highlight.toLowerCase()))
          w('highlight không nằm trong headline nên sẽ không được tô.', i);
        needAsset(sc.image, 'image');
        break;
      case 'repo':
      case 'rank':
        needAsset(sc.image, 'image');
        if (sc.repo && repoNames.size && !repoNames.has(sc.repo)) e(`repo="${sc.repo}" không có trong research.`, i);
        break;
      case 'image':
      case 'scroll':
        needAsset(sc.asset, 'asset');
        break;
      case 'bullets':
        if (sc.items.length > 5) w(`${sc.items.length} ý — nên ≤ 5.`, i);
        sc.items.forEach((it, k) => it.text.length > 52 && w(`Ý ${k + 1} dài ${it.text.length} ký tự — nên ≤ 48.`, i));
        if (!/\[\d+\]/.test(sc.narration)) w('bullets nên có mốc [1] [2]… trong lời đọc để từng ý hiện đúng lúc.', i);
        break;
      case 'terminal':
        if (sc.lines.some((l) => !l.cmd && !l.out)) e('Dòng terminal phải có cmd hoặc out.', i);
        if (sc.lines.length > 7) w('Terminal quá 7 dòng.', i);
        break;
      case 'code':
        if (sc.code.split('\n').length > 16) w('Code quá 16 dòng — chữ sẽ nhỏ.', i);
        break;
      case 'prompt':
        if (sc.prompt.length > 700) w(`Câu lệnh ${sc.prompt.length} ký tự — chữ sẽ nhỏ, nên ≤ 600.`, i);
        if (sc.prompt.length < 60) w('Câu lệnh quá ngắn — người xem lưu về sẽ thấy ít giá trị.', i);
        break;
      case 'stat':
        if (sc.value.length > 9) w(`value "${sc.value}" dài — nên ≤ 8 ký tự.`, i);
        break;
      case 'cta':
        if (i !== s.scenes.length - 1) w('cta nên là cảnh cuối.', i);
        if (!sc.keyword) w('cta nên có "keyword" (từ khoá bình luận, vd tên repo) — trống thì dùng từ khoá của kênh.', i);
        if (sc.sub && sc.sub.length > 40) w(`sub (quà) ${sc.sub.length} ký tự — nên ≤ 36.`, i);
        break;
      case 'chat':
        if (sc.messages.length > 6) w(`${sc.messages.length} tin nhắn — nên ≤ 5.`, i);
        sc.messages.forEach((m, k) => m.text.length > 60 && w(`Tin nhắn ${k + 1} dài ${m.text.length} ký tự — nên ≤ 50.`, i));
        if (sc.stamp && sc.stamp.length > 18) w(`stamp ${sc.stamp.length} ký tự — nên ≤ 16.`, i);
        if (!/\[\d+\]/.test(sc.narration)) w('chat nên có mốc [1] [2]… để tin nhắn hiện đúng lúc nói.', i);
        break;
      case 'chips':
        if (sc.items.length > 5) w(`${sc.items.length} nhãn — nên ≤ 4.`, i);
        sc.items.forEach((it, k) => it.text.length > 22 && w(`Nhãn ${k + 1} dài ${it.text.length} ký tự — nên ≤ 18.`, i));
        break;
      case 'tasks':
        if (sc.items.length > 5) w(`${sc.items.length} việc — nên ≤ 4.`, i);
        sc.items.forEach((it, k) => it.text.length > 28 && w(`Việc ${k + 1} dài ${it.text.length} ký tự — nên ≤ 24.`, i));
        if (sc.title.length > 30) w(`title ${sc.title.length} ký tự — nên ≤ 26.`, i);
        break;
      case 'cards':
        if (sc.items.length > 5) w(`${sc.items.length} thẻ — nên ≤ 5.`, i);
        sc.items.forEach((it, k) => (it.name.length > 16 || (it.role?.length ?? 0) > 22) && w(`Thẻ ${k + 1}: name ≤ 14, role ≤ 20 ký tự.`, i));
        if (!/\[\d+\]/.test(sc.narration)) w('cards nên có mốc [1] [2]… để thẻ nổi lên đúng lúc nói.', i);
        break;
      case 'contrast':
        if (sc.no.length > 40) w(`no ${sc.no.length} ký tự — nên ≤ 34.`, i);
        if (sc.yes.length > 26) w(`yes ${sc.yes.length} ký tự — nên ≤ 22 (chữ to).`, i);
        if (!/\[1\]/.test(sc.narration)) w('contrast nên có mốc [1] trước vế "mà là…" để chữ xanh hiện đúng lúc.', i);
        break;
      case 'quote':
        if (sc.text.length > 40) w(`Chữ to ${sc.text.length} ký tự — kiểu "NHỚ LÂU" nên ≤ 16 ký tự; câu dài để ở "sub".`, i);
        break;
    }
  });
  if (!s.hashtags.length) w('Chưa có hashtag.');
  return out;
}
