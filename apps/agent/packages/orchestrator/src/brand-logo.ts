import { closeSync, copyFileSync, existsSync, mkdirSync, openSync, readFileSync, readSync, readdirSync, realpathSync, rmSync, statSync } from "node:fs";
import { extname, join, resolve, sep } from "node:path";
import { audit, bizSettings, update, type Row } from "@dotaka/db";
import { AppError } from "@dotaka/shared";

/**
 * Logo thật của doanh nghiệp, chèn ở góc trên trái mọi ảnh phong cách NTK (ntk-image.ts). Skill: "chèn logo thật ở hậu kỳ, không để AI tự vẽ logo".
 * Sếp tải logo ở Cài đặt → Tạo ảnh bằng; tệp được chép sang data/brand/<biz>/logo.<đuôi> (không phụ thuộc thư mục tải lên) và chỉ tên tệp được
 * lưu trong cài đặt (content.imageLogo). Chưa có logo thì ảnh để trống góc trên trái.
 */
const MIME: Record<string, string> = { ".png": "image/png", ".jpg": "image/jpeg", ".jpeg": "image/jpeg", ".webp": "image/webp" };
const MAX_BYTES = 3 * 1024 * 1024;

const dataDir = () => resolve(process.cwd(), "data");
const logoDir = (bizId: string) => join(dataDir(), "brand", bizId.replace(/[^a-z0-9_-]/gi, "_"));
const savedName = (bizId: string): string | null => {
  const n = ((bizSettings(bizId) as Row).content ?? {}).imageLogo;
  return typeof n === "string" && /^logo\.(png|jpg|webp)$/.test(n) ? n : null;
};
const setSetting = (bizId: string, imageLogo: string | null) => {
  const cur = bizSettings(bizId) as Row;
  update("biz", bizId, { settings: { ...cur, content: { ...(cur.content ?? {}), imageLogo } } });
};
/** Đúng là ảnh PNG / JPEG / WebP (đọc phần đầu tệp, không tin đuôi tệp). */
function sniff(file: string): string | null {
  const fd = openSync(file, "r");
  try {
    const b = Buffer.alloc(16);
    readSync(fd, b, 0, 16, 0);
    if (b.readUInt32BE(0) === 0x89504e47) return ".png";
    if (b[0] === 0xff && b[1] === 0xd8) return ".jpg";
    if (b.toString("ascii", 0, 4) === "RIFF" && b.toString("ascii", 8, 12) === "WEBP") return ".webp";
    return null;
  } finally { closeSync(fd); }
}

/** Đường dẫn tệp logo đang dùng (còn trên máy) hoặc null. */
export function brandLogoFile(bizId: string): string | null {
  const name = savedName(bizId);
  const file = name ? join(logoDir(bizId), name) : null;
  return file && existsSync(file) ? file : null;
}
/** Logo dạng data URI để nhúng vào trang dựng ảnh (trang bị khoá mạng + tệp nên chỉ nhận data:). */
export function brandLogoDataUri(bizId: string): string | null {
  const file = brandLogoFile(bizId);
  if (!file) return null;
  try {
    if (statSync(file).size > MAX_BYTES) return null;
    return `data:${MIME[extname(file).toLowerCase()] ?? "image/png"};base64,${readFileSync(file).toString("base64")}`;
  } catch { return null; }
}
export const brandLogoInfo = (bizId: string) => { const f = brandLogoFile(bizId); return f ? { name: savedName(bizId)!, size: statSync(f).size } : null; };

/** Sếp dùng logo đã tải lên qua /v1/uploads (chỉ nhận ảnh trong data/uploads). */
export function setBrandLogo(bizId: string, uploadPath: string, actor: string) {
  const real = (p: string) => { try { return realpathSync(p); } catch { return resolve(p); } };
  const norm = (p: string) => (process.platform === "win32" ? p.toLowerCase() : p);
  const root = norm(real(join(dataDir(), "uploads")));
  const src = real(resolve(uploadPath));
  if (!norm(src).startsWith(root + sep) || !existsSync(src)) throw new AppError("PATH_NOT_ALLOWED", "Logo phải được tải lên qua nút Tải logo (data/uploads)", 400);
  if (!MIME[extname(src).toLowerCase()]) throw new AppError("BAD_IMAGE", "Logo chỉ nhận ảnh PNG, JPG hoặc WebP", 400);
  const ext = sniff(src);
  if (!ext) throw new AppError("BAD_IMAGE", "Tệp này không phải ảnh PNG, JPG hoặc WebP", 400);
  const size = statSync(src).size;
  if (size > MAX_BYTES) throw new AppError("BAD_IMAGE", "Logo quá lớn (tối đa 3 MB)", 400);
  const dir = logoDir(bizId);
  mkdirSync(dir, { recursive: true });
  for (const f of readdirSync(dir)) if (/^logo\./.test(f)) rmSync(join(dir, f), { force: true });
  copyFileSync(src, join(dir, `logo${ext}`));
  setSetting(bizId, `logo${ext}`);
  audit(bizId, actor, "settings.image_logo_set", { type: "biz", id: bizId }, { name: `logo${ext}`, size });
  return { name: `logo${ext}`, size };
}
export function clearBrandLogo(bizId: string, actor: string) {
  const dir = logoDir(bizId);
  if (existsSync(dir)) for (const f of readdirSync(dir)) if (/^logo\./.test(f)) rmSync(join(dir, f), { force: true });
  if (savedName(bizId)) {
    setSetting(bizId, null);
    audit(bizId, actor, "settings.image_logo_removed", { type: "biz", id: bizId });
  }
  return { ok: true };
}
