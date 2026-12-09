/**
 * routes.ts — từ kết quả phân loại → soạn (agent + skill) | chuyển người | bỏ qua.
 * Skill là thư mục trong assets/claude/skills. DNA (taki-dna) luôn có, không liệt kê ở đây.
 * Lý do chuyển người = HANDOFF_REASONS của hợp đồng (bước 7: ZL CRM tạo Handoff từ đây, ADR 0009).
 */
import type { HandoffReason } from "@opc/channel-sdk/agent";
import type { Classification, Intent } from "./classify.ts";

export type { HandoffReason };

export type Route =
  | { action: "compose"; agent: string; skills: string[] }
  | { action: "handoff"; agent: string; reason: HandoffReason }
  | { action: "skip"; agent: string; reason: string };

const COMPOSE: Partial<Record<Intent, { agent: string; skills: string[] }>> = {
  chao_hoi: { agent: "sales", skills: ["lead-qualifier-taki"] },
  khac: { agent: "sales", skills: ["lead-qualifier-taki"] },
  hoi_gia: { agent: "sales", skills: ["abs-sales-agent"] },
  tu_van: { agent: "sales", skills: ["abs-sales-agent"] },
  mua: { agent: "sales", skills: ["abs-sales-agent"] },
  dat_lich: { agent: "sales", skills: ["abs-sales-agent"] },
  chot_don: { agent: "sales", skills: ["abs-sales-agent"] },
  phan_doi: { agent: "sales", skills: ["objection-handler-ai-sales", "abs-sales-agent"] },
  sau_ban: { agent: "support", skills: [] },
};

/** Mọi skill bộ AI có thể nạp khi soạn (bước 12: dấu vân tay prompt của bộ eval). */
export const ROUTE_SKILLS: readonly string[] = [...new Set(Object.values(COMPOSE).flatMap((r) => r?.skills ?? []))].sort();

/** Dưới ngưỡng này thì không đoán ý — chuyển người. */
export const MIN_ROUTE_CONFIDENCE = 0.4;

export interface RouteFacts {
  /** Hội thoại đã có tin AI tự gửi (để xét "hỏi lại": AI trả lời rồi mà khách vẫn hỏi lại cùng ý). */
  aiAnsweredBefore?: boolean;
  /** Giá trị đơn ước tính (VND) — từ bộ phân loại + số tiền khách nêu khi muốn mua / chốt. */
  orderVnd?: number;
  /** agent_settings.handoff_order_vnd — rỗng = không xét theo giá trị đơn. */
  orderVndLimit?: number | null;
}

/**
 * Lô 10b: khách bấm nút "Nói chuyện với tư vấn viên" (hoặc gõ đúng câu đó) → chuyển người ngay, không gọi model. Thuần.
 * Chỉ khớp NGUYÊN câu ngắn kiểu nút bấm; câu dài để bộ phân loại hiểu (wantsHuman).
 */
export function asksForHumanDirectly(text: string | undefined): boolean {
  if (!text) return false;
  const t = text.normalize("NFC").toLowerCase().replace(/[.!?\s]+$/u, "").replace(/\s+/g, " ").trim();
  return /^(cho (em|mình|tôi|tui) )?(nói chuyện|gặp|chat) (với )?(tư vấn viên|nhân viên|người thật)( ạ)?$/u.test(t);
}

export function routeFor(c: Classification, f: RouteFacts = {}): Route {
  if (c.intent === "spam") return { action: "skip", agent: "router", reason: "spam" };
  if (c.intent === "noi_bo") return { action: "skip", agent: "router", reason: "internal" };
  if (c.wantsHuman) return { action: "handoff", agent: "router", reason: "customer_request" };
  if (c.intent === "khieu_nai") return { action: "handoff", agent: "router", reason: "complaint" };
  if (c.sentiment === "tieu_cuc" && c.urgency === "gap") return { action: "handoff", agent: "router", reason: "negative_sentiment" };
  if (f.orderVndLimit && f.orderVndLimit > 0 && (f.orderVnd ?? 0) >= f.orderVndLimit) {
    return { action: "handoff", agent: "router", reason: "high_value_order" };
  }
  if (c.repeatedQuestion && f.aiAnsweredBefore) return { action: "handoff", agent: "router", reason: "repeated_question" };
  if (c.confidence < MIN_ROUTE_CONFIDENCE) return { action: "handoff", agent: "router", reason: "low_confidence" };
  const r = COMPOSE[c.intent] ?? COMPOSE.khac!;
  return { action: "compose", agent: r.agent, skills: r.skills };
}

const REASON_VI: Record<HandoffReason, string> = {
  customer_request: "Khách muốn gặp người",
  negative_sentiment: "Khách bức xúc, cần gấp",
  low_confidence: "AI không chắc khách muốn gì",
  repeated_question: "Khách hỏi lại điều AI đã trả lời",
  high_value_order: "Đơn giá trị lớn",
  complaint: "Khiếu nại",
  guardrail: "Câu trả lời của AI bị lớp kiểm tra chặn",
  budget: "AI hết ngân sách hôm nay",
  ai_error: "AI gặp lỗi khi soạn",
  manual: "Chuyển tay",
};

const vnd = (n: number) => `${n.toLocaleString("vi-VN")}đ`;

/**
 * Tóm tắt cho người nhận (≤ 1000 ký tự). Thuần. Lấy tóm tắt của bộ phân loại (không chép SĐT/email); không có thì
 * trích tin khách cuối.
 */
export function handoffSummary(reason: HandoffReason, cls: Classification | null, lastInboundText: string | undefined, f: { orderVnd?: number; blockedBy?: string; note?: string } = {}): string {
  const parts = [`${REASON_VI[reason]}.`];
  const said = cls?.summary?.trim().replace(/^khách\s*:\s*/i, "");
  if (said) parts.push(`Khách: ${said}`);
  else if (lastInboundText) parts.push(`Tin cuối: "${lastInboundText.replace(/\s+/g, " ").trim().slice(0, 300)}"`);
  if (cls) parts.push(`(ý định ${cls.intent}, tự tin ${Math.round(cls.confidence * 100)}%${cls.sentiment === "tieu_cuc" ? ", tiêu cực" : ""})`);
  if (f.orderVnd && f.orderVnd > 0) parts.push(`Đơn khoảng ${vnd(f.orderVnd)}.`);
  if (f.blockedBy) parts.push(`Luật chặn: ${f.blockedBy}.`);
  // Bước 9: AI tự chuyển người bằng công cụ → ghi chú của AI cho người nhận.
  if (f.note?.trim()) parts.push(`Ghi chú của AI: ${f.note.replace(/\s+/g, " ").trim().slice(0, 300)}`);
  return parts.join(" ").slice(0, 1000);
}
