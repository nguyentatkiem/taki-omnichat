import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { z } from 'zod';

/**
 * @dotaka/reel — bộ máy dựng reel 9:16 chia sẻ tool AI / repo GitHub / gói câu lệnh (dùng trong Edit video AI, chế độ "repo").
 * Mọi thứ của một video nằm trong THƯ MỤC PHIÊN (data/creative/<job>/): research.json, assets/, script.json, voice/, timeline.json…
 * Cấu hình kênh của phiên: <phiên>/kenh.json (orchestrator ghi từ DNA; thiếu thì dùng mặc định).
 */
export const PKG = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');

export const PATHS = {
  pkg: PKG,
  src: path.join(PKG, 'src'),
  fonts: path.join(PKG, 'assets', 'fonts'),
  icons: path.join(PKG, 'assets', 'icons'),
  /** Emoji 3D (Microsoft Fluent Emoji, MIT) — <mã unicode>.webp, danh sách trong index.json. */
  emoji: path.join(PKG, 'assets', 'emoji'),
  sfx: path.join(PKG, 'assets', 'sfx'),
  /** Hướng dẫn viết script.json (nằm trong skill video-edit-reel-repo để agent và Sếp cùng đọc một bản). */
  guide: path.resolve(PKG, '..', '..', 'assets', 'claude', 'skills', 'video-edit-reel-repo', 'references', 'kich-ban.md'),
  downloads: process.env.REEL_DOWNLOADS || path.join(os.homedir(), 'Downloads'),
};

export const VIDEO = { width: 1080, height: 1920, fps: 30 } as const;

const BrandSchema = z.object({
  channel: z.string().default(''),
  handle: z.string().default(''),
  /** Nhãn góc phải trên video theo định dạng; {week} = số tuần ISO. */
  series: z
    .object({
      repo: z.string().default('GITHUB · TUẦN {week}'),
      top: z.string().default('TOP GITHUB · TUẦN {week}'),
      prompts: z.string().default('CÂU LỆNH AI'),
      tips: z.string().default('MẸO AI'),
    })
    .prefault({}),
  logo: z.string().nullable().default(null),
  colors: z
    .object({
      bg: z.string().default('#05060B'),
      accent: z.string().default('#FF2D55'),
      accent2: z.string().default('#8B5CF6'),
      highlight: z.string().default('#FFD60A'),
      good: z.string().default('#2EE57A'),
      text: z.string().default('#FFFFFF'),
      muted: z.string().default('#A1A1AA'),
    })
    .prefault({}),
  /** Giọng máy (Edge TTS) khi video không có người dẫn. */
  voice: z
    .object({
      name: z.string().default('vi-VN-HoaiMyNeural'),
      rate: z.string().default('+10%'),
      pitch: z.string().default('+0Hz'),
    })
    .prefault({}),
  cta: z
    .object({
      keyword: z.string().default('TOOL'),
      follow: z.string().default('Follow để mỗi ngày có thêm 1 tool AI xịn'),
    })
    .prefault({}),
  /**
   * Prompt Google Flow cho từng câu của người dẫn. Trên Flow đã quét sẵn mặt + giọng người dẫn thành nhân vật "@me":
   * prompt có @me kèm lời thoại → ra clip người đó nói đúng câu. {line} = lời thoại của cảnh; {khung} = cỡ cảnh, {cam_xuc} = cảm xúc
   * (tự điền theo loại cảnh — flow/clips.ts → flowHints). Ghi rõ giọng miền Bắc + áo trơn: Flow hay đổi giọng sang miền Nam và in logo hãng khác lên áo.
   */
  flow: z
    .object({
      prompt: z
        .string()
        .default(
          '@me {khung}, mặc áo sơ mi trắng trơn (không logo, không chữ in trên áo), ngồi trong phòng làm việc sáng sủa, nhìn thẳng ống kính, ' +
            'nói tiếng Việt bằng đúng giọng Hà Nội (miền Bắc) của nhân vật, nhịp nhanh, nhiều năng lượng, {cam_xuc}: "{line}"',
        ),
    })
    .prefault({}),
  /** Clip người dẫn: tốc độ phát (tiếng + hình cùng nhanh, khẩu hình vẫn khớp) và cắt khoảng ngập ngừng > gap giây giữa câu. */
  presenter: z
    .object({ speed: z.number().min(0.8).max(1.3).default(1.1), cut_gaps: z.boolean().default(true), gap: z.number().default(0.32) })
    .prefault({}),
  /** Nhạc nền: đường dẫn 1 file (agent chọn trong music.json của phiên) hoặc null = không nhạc. */
  /** bed_db: độ to nhạc nền so với giọng (LU, cả hai chuẩn −16 LUFS trước khi trộn); khi đang nói nhạc tự hạ thêm ~3–4 dB. */
  music: z.object({ file: z.string().nullable().default(null), bed_db: z.number().min(-24).max(0).default(-8) }).prefault({}),
  sfx: z.boolean().default(true),
  /** Cả bus hiệu ứng so với mức đỉnh theo vai trò (impact −6, whoosh −12, pop −16 dBFS…): −6 = nằm dưới giọng nói. */
  sfx_db: z.number().min(-20).max(0).default(-6),
});
export type Brand = z.infer<typeof BrandSchema>;

const readJsonIf = (p: string) => (fs.existsSync(p) ? JSON.parse(fs.readFileSync(p, 'utf8')) : null);

/** Cấu hình kênh của phiên (<phiên>/kenh.json), thiếu trường nào lấy mặc định. */
export function loadBrand(dir?: string | null): Brand {
  return BrandSchema.parse((dir && readJsonIf(path.join(dir, 'kenh.json'))) ?? {});
}

/** Từ điển phát âm cho giọng máy: { "từ hiển thị": "cách đọc" } — <phiên>/lexicon.json. */
export function loadLexicon(dir?: string | null): Record<string, string> {
  const j = (dir && readJsonIf(path.join(dir, 'lexicon.json'))) as Record<string, string> | null;
  return j ? Object.fromEntries(Object.entries(j).filter(([k]) => !k.startsWith('_'))) : {};
}

/**
 * Python cho giọng máy / chép lời. Trong TAKI: lệnh taki-reel đặt sẵn REEL_TTS_PY (venv MoneyPrinterTurbo có edge-tts) và
 * REEL_STT_PY (venv tools/video có faster-whisper). Ngoài TAKI: dùng uv tự tạo môi trường tạm.
 */
export function pythonFor(kind: 'tts' | 'stt'): { cmd: string; pre: string[]; engine: 'faster' | 'mlx' } {
  const env = kind === 'tts' ? process.env.REEL_TTS_PY : process.env.REEL_STT_PY;
  if (env && fs.existsSync(env)) return { cmd: env, pre: [], engine: 'faster' };
  if (kind === 'tts') return { cmd: 'uv', pre: ['run', '--quiet', '--with', 'edge-tts>=7,<8', 'python'], engine: 'faster' };
  const mlx = process.platform === 'darwin' && os.arch() === 'arm64';
  return { cmd: 'uv', pre: ['run', '--quiet', '--with', mlx ? 'mlx-whisper' : 'faster-whisper', 'python'], engine: mlx ? 'mlx' : 'faster' };
}
