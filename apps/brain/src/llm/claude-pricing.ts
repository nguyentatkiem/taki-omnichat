/**
 * claude-pricing.ts — TAKI OmniChat GĐ3 bước 3. Bảng giá Claude API (USD / 1 triệu token) + tính tiền một lượt gọi.
 *
 * Nguồn: tài liệu giá của Anthropic (12/2026). Giá đổi thì sửa ở đây — tiền mỗi lượt ghi vào AgentRun.costUsd và
 * cộng dồn để giữ trần chi tiêu ngày, nên bảng này phải đúng. Model lạ → tính theo giá ĐẮT (không bao giờ tính thiếu).
 */

export interface ModelPrice {
  input: number;
  output: number;
  cacheRead: number;
  cacheWrite5m: number;
  cacheWrite1h: number;
}

/** Ghi cache: 1,25× giá nhập (5 phút) và 2× (1 giờ). */
const p = (input: number, output: number, cacheRead: number): ModelPrice => ({
  input, output, cacheRead, cacheWrite5m: input * 1.25, cacheWrite1h: input * 2,
});

export const CLAUDE_PRICES: Record<string, ModelPrice> = {
  "claude-opus-5-5": p(4, 20, 0.2),
  "claude-sonnet-5-5": p(2, 10, 0.1),
  // Haiku 5.5: giá này cho lời gọi ≤ 100K token đầu vào; trên mức đó xem HAIKU_5_5_LONG. Đọc cache 0,1×.
  "claude-haiku-5-5": p(0.1, 0.5, 0.01),
  // Model dự phòng khi Opus 5.5 từ chối (fallbacks "default" do Anthropic chọn theo loại từ chối).
  "claude-opus-5": p(5, 25, 0.5),
  "claude-opus-4-8": p(5, 25, 0.5),
};
export const HAIKU_5_5_LONG = p(0.5, 2.5, 0.05);
const HAIKU_LONG_FROM = 100_000;
/** Model không có trong bảng: tính theo giá đắt nhất của nhóm Opus đang dùng làm dự phòng. */
export const UNKNOWN_MODEL_PRICE = p(5, 25, 0.5);

export interface UsageEntry {
  model: string;
  inputTokens: number;
  outputTokens: number;
  cacheReadTokens: number;
  cacheWrite5mTokens: number;
  cacheWrite1hTokens: number;
}

export function priceOf(model: string, promptTokens = 0): { price: ModelPrice; known: boolean } {
  // Tên model trả về có thể kèm hậu tố ngày → khớp tiền tố dài nhất.
  const key = Object.keys(CLAUDE_PRICES).filter((k) => model === k || model.startsWith(`${k}-`)).sort((a, b) => b.length - a.length)[0];
  if (!key) return { price: UNKNOWN_MODEL_PRICE, known: false };
  if (key === "claude-haiku-5-5" && promptTokens > HAIKU_LONG_FROM) return { price: HAIKU_5_5_LONG, known: true };
  return { price: CLAUDE_PRICES[key], known: true };
}

/** Tiền (USD) của các lượt model đã chạy trong một lời gọi (gồm cả lượt bị từ chối rồi chuyển model dự phòng). */
export function costUsd(entries: UsageEntry[]): { usd: number; allKnown: boolean } {
  let usd = 0;
  let allKnown = true;
  for (const e of entries) {
    const prompt = e.inputTokens + e.cacheReadTokens + e.cacheWrite5mTokens + e.cacheWrite1hTokens;
    const { price, known } = priceOf(e.model, prompt);
    allKnown &&= known;
    usd += (e.inputTokens * price.input + e.outputTokens * price.output + e.cacheReadTokens * price.cacheRead
      + e.cacheWrite5mTokens * price.cacheWrite5m + e.cacheWrite1hTokens * price.cacheWrite1h) / 1_000_000;
  }
  // Làm tròn 6 chữ số (khớp cột agent_runs.cost_usd Decimal(10,6)).
  return { usd: Math.round(usd * 1e6) / 1e6, allKnown };
}
