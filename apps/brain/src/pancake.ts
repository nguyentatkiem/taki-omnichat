/**
 * pancake.ts — tra đơn Pancake POS theo SĐT khách cho công cụ "tra đơn" của bộ AI (GĐ3 bước 9, ADR 0011). CHỈ ĐỌC.
 *
 * Bản tối giản, không import @dotaka/connectors (gói đó kéo cả kho kết nối + @dotaka/shared vào process bộ AI).
 * Cùng API như connectors/src/live.ts: GET /shops/{SHOP_ID}/orders?search=<SĐT>&api_key=… (Pancake chỉ nhận khoá ở
 * query). Lỗi nghiệp vụ có thể về HTTP 200 kèm { success: false }. SĐT và khoá KHÔNG ghi log.
 * Cấu hình: OMNICHAT_PANCAKE_API_KEY + OMNICHAT_PANCAKE_SHOP_ID (thiếu → không có công cụ tra đơn);
 * OMNICHAT_PANCAKE_URL chỉ để bản thử trỏ vào máy chủ giả.
 */

export const PANCAKE_DEFAULT_URL = "https://pos.pages.fm/api/v1";

/** Mã trạng thái đơn Pancake POS → nhãn tiếng Việt (giống connectors/src/live.ts). */
export const PANCAKE_STATUS: Record<number, string> = {
  0: "Mới", 17: "Chờ xác nhận", 11: "Chờ hàng", 12: "Chờ in", 13: "Đã in", 20: "Đã đặt hàng", 1: "Đã xác nhận",
  8: "Đang đóng hàng", 9: "Chờ lấy hàng", 2: "Đang giao", 3: "Đã nhận hàng", 16: "Đã thu tiền", 4: "Đang hoàn",
  15: "Hoàn một phần", 5: "Đã hoàn", 6: "Đã huỷ", 7: "Đã xoá",
};

export interface OrderBrief {
  id: string;
  /** Mã đơn khách thấy (display_id), không có thì id. */
  code: string;
  status: string;
  totalVnd: number;
  createdAt: string | null;
  items: string[];
}

export interface PancakeApi {
  ordersByPhones(phones: string[]): Promise<OrderBrief[]>;
}

export class PancakeError extends Error {
  constructor(message: string, readonly retryable: boolean) {
    super(message);
    this.name = "PancakeError";
  }
}

export interface PancakeOptions {
  apiKey: string;
  shopId: string;
  baseUrl?: string;
  fetch?: typeof fetch;
  timeoutMs?: number;
  /** Số đơn tối đa trả về (mới nhất trước). */
  limit?: number;
}

/** Đọc cấu hình từ biến môi trường; thiếu khoá / shop → null (không bật công cụ tra đơn). */
export function pancakeFromEnv(env: Record<string, string | undefined> = process.env, f?: typeof fetch): PancakeApi | null {
  const apiKey = env.OMNICHAT_PANCAKE_API_KEY?.trim();
  const shopId = env.OMNICHAT_PANCAKE_SHOP_ID?.trim();
  if (!apiKey || !shopId) return null;
  return createPancake({ apiKey, shopId, ...(env.OMNICHAT_PANCAKE_URL?.trim() ? { baseUrl: env.OMNICHAT_PANCAKE_URL.trim() } : {}), ...(f ? { fetch: f } : {}) });
}

/** Một đơn Pancake → bản tóm tắt (không địa chỉ, không SĐT). Thuần. */
export function orderBriefOf(o: Record<string, unknown>): OrderBrief {
  const raw = o.status;
  const code = typeof raw === "number" ? raw : raw !== null && raw !== "" && Number.isFinite(Number(raw)) ? Number(raw) : null;
  const items = Array.isArray(o.items) ? (o.items as Array<Record<string, unknown>>) : [];
  return {
    id: String(o.id),
    code: o.display_id != null ? String(o.display_id) : String(o.id),
    status: (code != null ? PANCAKE_STATUS[code] : undefined) ?? (typeof o.status_name === "string" ? o.status_name : String(raw ?? "")),
    totalVnd: Math.round(Number(o.total_price ?? o.total ?? 0)) || 0,
    createdAt: typeof o.inserted_at === "string" ? o.inserted_at : typeof o.created_at === "string" ? o.created_at : null,
    items: items.slice(0, 10).map((it) => {
      const v = (it.variation_info ?? {}) as Record<string, unknown>;
      const name = String(v.name ?? it.name ?? "").trim();
      const q = Number(it.quantity ?? 1);
      return name ? `${name}${q > 1 ? ` ×${q}` : ""}` : "";
    }).filter(Boolean),
  };
}

export function createPancake(opts: PancakeOptions): PancakeApi {
  const f = opts.fetch ?? fetch;
  const base = (opts.baseUrl ?? PANCAKE_DEFAULT_URL).replace(/\/+$/, "");
  const limit = opts.limit ?? 5;
  async function search(phone: string): Promise<OrderBrief[]> {
    const qs = new URLSearchParams({ api_key: opts.apiKey, search: phone, page_size: "20", page_number: "1" });
    let res: Response;
    try {
      res = await f(`${base}/shops/${encodeURIComponent(opts.shopId)}/orders?${qs}`, { signal: AbortSignal.timeout(opts.timeoutMs ?? 10_000) });
    } catch (err) {
      throw new PancakeError(`Không gọi được Pancake: ${(err as Error).name}`, true);
    }
    const json = (await res.json().catch(() => null)) as { success?: boolean; data?: unknown } | null;
    if (!res.ok) throw new PancakeError(`Pancake HTTP ${res.status}`, res.status >= 500 || res.status === 429);
    if (!json || json.success === false) throw new PancakeError("Pancake từ chối yêu cầu", false);
    return (Array.isArray(json.data) ? (json.data as Array<Record<string, unknown>>) : []).map(orderBriefOf);
  }
  return {
    async ordersByPhones(phones) {
      const seen = new Map<string, OrderBrief>();
      for (const p of phones.slice(0, 3)) for (const o of await search(p)) if (!seen.has(o.id)) seen.set(o.id, o);
      return [...seen.values()]
        .sort((a, b) => (Date.parse(b.createdAt ?? "") || 0) - (Date.parse(a.createdAt ?? "") || 0))
        .slice(0, limit);
    },
  };
}
