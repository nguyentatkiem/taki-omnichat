/**
 * routes.ts — từ kết quả phân loại → soạn (agent + skill) | chuyển người | bỏ qua.
 * Skill là thư mục trong assets/claude/skills. DNA (taki-dna) luôn có, không liệt kê ở đây.
 * Lý do chuyển người khớp cột handoffs.reason (bước 7 tạo dòng Handoff từ đây).
 */
import type { Classification, Intent } from "./classify.ts";

export type HandoffReason = "customer_request" | "negative_sentiment" | "low_confidence" | "complaint" | "guardrail" | "budget" | "ai_error";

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

/** Dưới ngưỡng này thì không đoán ý — chuyển người. */
export const MIN_ROUTE_CONFIDENCE = 0.4;

export function routeFor(c: Classification): Route {
  if (c.intent === "spam") return { action: "skip", agent: "router", reason: "spam" };
  if (c.intent === "noi_bo") return { action: "skip", agent: "router", reason: "internal" };
  if (c.wantsHuman) return { action: "handoff", agent: "router", reason: "customer_request" };
  if (c.intent === "khieu_nai") return { action: "handoff", agent: "router", reason: "complaint" };
  if (c.sentiment === "tieu_cuc" && c.urgency === "gap") return { action: "handoff", agent: "router", reason: "negative_sentiment" };
  if (c.confidence < MIN_ROUTE_CONFIDENCE) return { action: "handoff", agent: "router", reason: "low_confidence" };
  const r = COMPOSE[c.intent] ?? COMPOSE.khac!;
  return { action: "compose", agent: r.agent, skills: r.skills };
}
