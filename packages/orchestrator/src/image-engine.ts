import { existsSync } from "node:fs";
import { join, resolve } from "node:path";
import { bizSettings, type Row } from "@dotaka/db";
import { codexReadiness, effectiveProvider } from "@dotaka/llm-gateway";
import { brandLogoInfo } from "./brand-logo.ts";

/**
 * Công cụ tạo ảnh (Cài đặt → Tạo ảnh bằng), ĐỘC LẬP với model viết bài — dùng chung cho ảnh bài mạng xã hội (post-image.ts)
 * và ảnh trong bài SEO (seo-images.ts):
 *  - "claude": AI viết bài THIẾT KẾ ảnh bằng HTML/SVG có tiêu đề tiếng Việt (Claude, hoặc ChatGPT nếu đội AI chạy ChatGPT);
 *  - "chatgpt": công cụ vẽ ảnh của ChatGPT (Codex CLI, 1 hồ sơ ChatGPT đã đăng nhập) — dùng được khi đội AI viết bằng Claude;
 *  - "gemini_flow": Gemini (Nano Banana) trên Google Flow qua Chrome Flow (flow-image.ts);
 *  - "auto": như trước — đi theo kết nối AI đang chọn (ChatGPT → vẽ ảnh, Claude → thiết kế).
 * fallback (mặc định bật): công cụ đã chọn chưa sẵn sàng / tạo lỗi → AI viết bài thiết kế ảnh thay, ghi rõ lý do.
 * style: phong cách ảnh — "ntk" (mặc định, skill ntk-blog-image: ntk-image.ts) hoặc "plain" (kiểu đơn giản cũ).
 */
export type ImageStyle = "ntk" | "plain";
export type ImageEngine = "claude" | "chatgpt" | "gemini_flow";
export const IMAGE_ENGINE_LABEL: Record<ImageEngine, string> = { claude: "Claude thiết kế", chatgpt: "ChatGPT vẽ ảnh", gemini_flow: "Gemini trên Google Flow" };

export function imageSettings(bizId: string) {
  const c = ((bizSettings(bizId) as Row).content ?? {}) as Row;
  const engine = ["claude", "chatgpt", "gemini_flow"].includes(c.imageEngine) ? (c.imageEngine as ImageEngine) : "auto" as const;
  const style: ImageStyle = c.imageStyle === "plain" ? "plain" : "ntk";
  return { engine, style, fallback: c.imageFallback !== false, codexAccountId: (c.imageCodexAccountId as string | undefined) || null, flowModel: (c.flowImageModel as string | undefined) || null, flowProject: (c.flowImageProject as string | undefined) || null };
}
/** Công cụ này dùng được ngay không (kiểm tra nhanh, không mở trình duyệt, không gọi AI). */
export function imageEngineReady(bizId: string, engine: ImageEngine): { ready: boolean; reason?: string } {
  if (engine === "chatgpt") {
    const quota = imageQuotaReason(bizId, "chatgpt");
    if (quota) return { ready: false, reason: quota };
    const r = codexReadiness(bizId, imageSettings(bizId).codexAccountId); return { ready: r.ready, ...(r.reason ? { reason: r.reason } : {}) };
  }
  if (engine === "gemini_flow") {
    const flow = ((bizSettings(bizId) as Row).flow ?? {}) as Row;
    if (!flow.chromeProfileDir) return { ready: false, reason: "Chưa chọn profile Chrome có tài khoản Google Flow (Sản xuất video → Trình duyệt)" };
    if (!existsSync(join(resolve(process.cwd(), "data"), "flow-chrome", "Default"))) return { ready: false, reason: "Chrome Flow chưa thiết lập — mở Sản xuất video và đăng nhập Chrome Flow 1 lần" };
    return { ready: true };
  }
  const e = effectiveProvider(bizId);
  if (e.provider === "sandbox") return { ready: false, reason: e.reason ?? "Đang ở chế độ sandbox (không gọi AI) nên không tạo ảnh" };
  return e.ready === false ? { ready: false, reason: e.reason ?? "Kết nối AI chưa sẵn sàng" } : { ready: true };
}
/**
 * Công cụ vẽ vừa báo HẾT HẠN MỨC (vd ChatGPT "usage limit") → tạm coi là chưa sẵn sàng QUOTA_PAUSE_MS, để các ảnh sau đi thẳng sang công cụ
 * khác thay vì gọi lại và hỏng từng ảnh (trước đây cả loạt bài SEO 0 ảnh vì thế). Lưu trong bộ nhớ: khởi động lại thì thử lại ngay.
 */
export const QUOTA_PAUSE_MS = 60 * 60_000;
const quotaUntil = new Map<string, number>();
export function markImageQuota(bizId: string, engine: ImageEngine, now = Date.now()) { quotaUntil.set(`${bizId}:${engine}`, now + QUOTA_PAUSE_MS); }
export function clearImageQuota(bizId?: string) { if (!bizId) quotaUntil.clear(); else for (const k of [...quotaUntil.keys()]) if (k.startsWith(`${bizId}:`)) quotaUntil.delete(k); }
export function imageQuotaReason(bizId: string, engine: ImageEngine, now = Date.now()): string | null {
  const until = quotaUntil.get(`${bizId}:${engine}`);
  if (!until || until <= now) return null;
  const hm = new Date(until).toLocaleTimeString("vi-VN", { hour: "2-digit", minute: "2-digit", timeZone: "Asia/Ho_Chi_Minh" });
  return `${IMAGE_ENGINE_LABEL[engine]} đã đạt hạn mức — tạm dùng công cụ khác, thử lại sau ${hm}`;
}
/** Lỗi hết hạn mức của công cụ vẽ ảnh (Codex CLI: CODEX_QUOTA). */
export const isQuotaError = (e: unknown) => (e as { code?: string })?.code === "CODEX_QUOTA" || /đạt hạn mức|usage limit|quota/i.test(e instanceof Error ? e.message : String(e ?? ""));

/** Công cụ sẽ tạo ảnh — để giao diện nói rõ ảnh do ai tạo, và lý do khi phải dùng dự phòng. */
export function postImageEngine(bizId: string): { engine: ImageEngine | null; chosen: ImageEngine; reason?: string } {
  const s = imageSettings(bizId);
  const chosen: ImageEngine = s.engine === "auto" ? (effectiveProvider(bizId).provider === "codex_cli" ? "chatgpt" : "claude") : s.engine;
  const r = imageEngineReady(bizId, chosen);
  if (r.ready) return { engine: chosen, chosen };
  // ChatGPT hết hạn mức → vẽ bằng Gemini trên Flow (cũng là công cụ VẼ, cùng phong cách) nếu Chrome Flow sẵn sàng — không phụ thuộc công tắc
  // dự phòng (công tắc đó là cho "AI viết bài thiết kế ảnh thay").
  if (chosen === "chatgpt" && imageQuotaReason(bizId, "chatgpt") && imageEngineReady(bizId, "gemini_flow").ready) {
    return { engine: "gemini_flow", chosen, reason: r.reason };
  }
  if (s.fallback && chosen !== "claude" && imageEngineReady(bizId, "claude").ready) {
    return { engine: "claude", chosen, reason: `${IMAGE_ENGINE_LABEL[chosen]} chưa sẵn sàng (${r.reason}) — tạm dùng ${IMAGE_ENGINE_LABEL.claude}` };
  }
  return { engine: null, chosen, ...(r.reason ? { reason: r.reason } : {}) };
}
/** Trạng thái cho trang Cài đặt: lựa chọn, công cụ thực dùng, độ sẵn sàng của từng công cụ. */
export function imageEngineStatus(bizId: string) {
  const s = imageSettings(bizId);
  const pick = postImageEngine(bizId);
  return {
    setting: s.engine, style: s.style, logo: brandLogoInfo(bizId), fallback: s.fallback, codexAccountId: s.codexAccountId, flowModel: s.flowModel, flowProject: s.flowProject,
    engine: pick.engine, chosen: pick.chosen, reason: pick.reason ?? null,
    engines: Object.fromEntries((["claude", "chatgpt", "gemini_flow"] as ImageEngine[]).map((e) => [e, imageEngineReady(bizId, e)])),
  };
}

