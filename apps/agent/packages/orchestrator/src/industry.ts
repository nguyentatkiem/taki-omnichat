import { activeDna, type Row } from "@dotaka/db";
import { INDUSTRIES, chosenIndustry, guessIndustry, industryByKey } from "@dotaka/shared";
import { FLOW_TOOLS, engineOf, toolFit } from "./creative.ts";

const OBJECTIVE_LABEL = { messages: "Tin nhắn", engagement: "Tương tác", sales: "Chuyển đổi", traffic: "Truy cập" } as const;

/**
 * Ngành cho giao diện (DNA, Sản xuất video, Tạo chiến dịch): danh sách để chọn, ngành đang chọn (hoặc ngành đoán từ mô tả khi
 * chưa chọn) và cụ thể hệ thống đang tối ưu gì theo ngành đó.
 */
export function industryView(bizId: string) {
  const d = (activeDna(bizId)?.data ?? {}) as Row;
  const key = String(d.company?.industryKey ?? "");
  const ind = chosenIndustry(d);
  const guess = key ? null : industryByKey(guessIndustry(d.company?.industry));
  // Cùng danh sách công cụ với trang Sản xuất video (Edit video / video tin tức nằm ở trang riêng).
  const tools = Object.keys(FLOW_TOOLS).filter((k) => !["edit", "news", "remotion"].includes(engineOf(k)));
  return {
    options: INDUSTRIES.map((i) => ({ key: i.key, label: i.label, hint: i.hint })),
    key,
    label: industryByKey(key)?.label ?? null,
    guess: guess ? { key: guess.key, label: guess.label } : null,
    plan: ind ? {
      videoBest: ind.videoBest.filter((k) => FLOW_TOOLS[k]).map((k) => FLOW_TOOLS[k].label),
      videoHidden: tools.filter((k) => toolFit(ind, k) === "off").map((k) => FLOW_TOOLS[k].label),
      reviewTool: ind.reviewTool ? FLOW_TOOLS[ind.reviewTool]?.label ?? null : null,
      pillars: ind.pillars, content: ind.content, claims: ind.claims, visual: ind.visual, sales: ind.sales, negatives: ind.negatives,
      ads: { ...ind.ads, objectiveLabel: OBJECTIVE_LABEL[ind.ads.objective] },
    } : null,
  };
}
