import { getAppSetting, q, setAppSetting, type Row } from "@dotaka/db";
import { logger } from "@dotaka/shared";

/**
 * TAKI OmniChat GĐ3 bước 13 (docs/adr/0015-gop-ai-cu.md): MỖI TIN KHÁCH CHỈ MỘT AI LO.
 *
 * ZL CRM biết kênh nào bộ AI mới (OmniChat) đang lo và trả qua route nội bộ GET /api/internal/agent/ownership:
 *   - zaloAccountIds: nick Zalo mà nháp 1-1 do bộ AI mới soạn  → `zalo.sync` bỏ qua nick đó (không đọc tin, không
 *     follow-up, không tự trả lời); follow-up Zalo đang chờ của nick đó dừng.
 *   - messengerPageIds: Fanpage đã nối qua Chatwoot           → Agentic AI không nhắn khách Messenger trên Trang đó
 *     (bot trả lời, chăm khách, follow-up). Tin vẫn được lưu + chấm lead như khi tắt bot Messenger.
 * Job `omnichat.ownership` hỏi 2 phút/lần, lưu bản mới nhất vào app_setting (giữ qua khởi động lại). ZL CRM không trả lời
 * → GIỮ bản cũ (im lặng đúng chỗ cũ an toàn hơn là nói chen). Chưa cấu hình OPC_INTERNAL_TOKEN → tính năng tắt, như trước.
 * Nhân viên trả lời tay từ app Agentic AI vẫn được (chỉ chặn tin do bot tự gửi).
 */
export const OWNERSHIP_KEY = "omnichatOwnership";
const FETCH_TIMEOUT_MS = 5_000;

export interface OmnichatOwnership {
  zaloAccountIds: string[];
  messengerPageIds: string[];
  generatedAt: string;
  fetchedAt: string;
}

const ID = /^[\w:-]{1,100}$/;
const PAGE = /^\d{5,30}$/;

/** Kiểm dữ liệu ZL CRM trả. Sai dạng → null (giữ bản cũ). Thuần. */
export function parseOwnership(body: unknown, fetchedAt: string): OmnichatOwnership | null {
  if (!body || typeof body !== "object") return null;
  const b = body as Row;
  if (!Array.isArray(b.zaloAccountIds) || !Array.isArray(b.messengerPageIds) || typeof b.generatedAt !== "string") return null;
  if (b.zaloAccountIds.length > 5000 || b.messengerPageIds.length > 5000) return null;
  const zalo = b.zaloAccountIds.filter((x: unknown): x is string => typeof x === "string" && ID.test(x));
  const pages = b.messengerPageIds.filter((x: unknown): x is string => typeof x === "string" && PAGE.test(x));
  if (zalo.length !== b.zaloAccountIds.length || pages.length !== b.messengerPageIds.length) return null;
  return { zaloAccountIds: [...new Set(zalo)].sort(), messengerPageIds: [...new Set(pages)].sort(), generatedAt: b.generatedAt, fetchedAt };
}

export type RefreshResult =
  | { ok: true; zalo: number; pages: number; changed: boolean }
  | { ok: false; skipped?: string; error?: string; kept: boolean };

/** Hỏi ZL CRM một lần. Không ném lỗi: lỗi mạng / dữ liệu sai → giữ bản cũ, báo trong kết quả. */
export async function refreshOwnership(opts: { fetch?: typeof fetch; env?: NodeJS.ProcessEnv; now?: Date } = {}): Promise<RefreshResult> {
  const env = opts.env ?? process.env;
  const token = env.OPC_INTERNAL_TOKEN?.trim();
  const kept = Boolean(getAppSetting<OmnichatOwnership>(OWNERSHIP_KEY));
  if (!token) return { ok: false, skipped: "Chưa nối ZL CRM (thiếu OPC_INTERNAL_TOKEN) — Agentic AI chạy như trước", kept };
  const base = (env.CRM_INTERNAL_URL?.trim() || "http://127.0.0.1:3000").replace(/\/+$/, "");
  const f = opts.fetch ?? fetch;
  try {
    const res = await f(`${base}/api/internal/agent/ownership`, { headers: { "x-opc-internal-token": token }, signal: AbortSignal.timeout(FETCH_TIMEOUT_MS) });
    if (!res.ok) return fail(`ZL CRM trả mã ${res.status}`, kept);
    const parsed = parseOwnership(await res.json().catch(() => null), (opts.now ?? new Date()).toISOString());
    if (!parsed) return fail("ZL CRM trả dữ liệu sai dạng", kept);
    const prev = getAppSetting<OmnichatOwnership>(OWNERSHIP_KEY);
    const changed = !prev || prev.zaloAccountIds.join() !== parsed.zaloAccountIds.join() || prev.messengerPageIds.join() !== parsed.messengerPageIds.join();
    setAppSetting(OWNERSHIP_KEY, parsed);
    if (changed) logger.info("omnichat.ownership_changed", { zalo: parsed.zaloAccountIds.length, pages: parsed.messengerPageIds.length });
    return { ok: true, zalo: parsed.zaloAccountIds.length, pages: parsed.messengerPageIds.length, changed };
  } catch (e) {
    return fail(e instanceof Error ? e.message.slice(0, 200) : String(e), kept);
  }
}

function fail(error: string, kept: boolean): RefreshResult {
  logger.warn("omnichat.ownership_failed", { error, kept });
  return { ok: false, error, kept };
}

/** Bản đang dùng (rỗng khi chưa từng hỏi được). */
export function currentOwnership(): OmnichatOwnership {
  return getAppSetting<OmnichatOwnership>(OWNERSHIP_KEY) ?? { zaloAccountIds: [], messengerPageIds: [], generatedAt: "", fetchedAt: "" };
}

export function zaloOwnedByOmnichat(zaloAccountId: string | null | undefined): boolean {
  return Boolean(zaloAccountId) && currentOwnership().zaloAccountIds.includes(String(zaloAccountId));
}

export function pageOwnedByOmnichat(pageId: string | null | undefined): boolean {
  return Boolean(pageId) && currentOwnership().messengerPageIds.includes(String(pageId));
}

/**
 * Hội thoại này do bộ AI OmniChat lo? (chat-engine hỏi trước khi bot nhắn khách). Messenger chưa ghi Trang (hội thoại cũ
 * tạo từ webhook) → như đường gửi live: doanh nghiệp chỉ có đúng một Fanpage thì là Trang đó.
 */
export function ownedByOmnichat(conv: Row): boolean {
  const own = currentOwnership();
  if (!own.zaloAccountIds.length && !own.messengerPageIds.length) return false;
  if (conv.channel === "zalo") return zaloOwnedByOmnichat(conv.ext?.zaloAccountId);
  if (conv.channel !== "messenger") return false;
  const pageId = conv.ext?.pageId;
  if (pageId) return pageOwnedByOmnichat(String(pageId));
  const pages = q.all<Row>("SELECT external_id FROM channel WHERE biz_id = ? AND platform = 'facebook' AND enabled = 1 AND json_extract(meta, '$.removedAt') IS NULL", conv.biz_id);
  return pages.length === 1 && pageOwnedByOmnichat(String(pages[0].external_id));
}

