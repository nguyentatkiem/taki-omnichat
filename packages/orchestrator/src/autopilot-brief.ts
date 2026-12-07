/**
 * Brief bằng code cho goal của Lái tự động (PLAN-TOI-UU-TOKEN.md, mục 2.1).
 *
 * Goal tự động đã có đủ mọi thứ brief cần trong `goal.params.autopilot` + mô tả goal (kênh, sản phẩm, số bài, định dạng, ngân sách 0,
 * chủ đề, định vị kênh). Brief AI chủ yếu chép lại những thông tin này. Goal Sếp tự giao vẫn dùng AI.
 * Cờ autopilotBrief: shadow → vẫn chạy AI, chỉ ghi log so sánh; canary/on → dùng brief này, không gọi AI.
 */
import type { Brief } from "@dotaka/contracts";
import type { Dna } from "@dotaka/agents";
import type { Row } from "@dotaka/db";

const CHANNELS = ["facebook", "instagram", "tiktok", "youtube", "zalo", "website", "messenger", "email"] as const;
type Channel = (typeof CHANNELS)[number];

const FORMAT_UNIT: Record<string, string> = { video: "kịch bản video", seo: "bài SEO", mixed: "bài" };

export function autopilotBrief(goal: Row | undefined, dna: Dna): Brief | null {
  const ap = goal?.params?.autopilot as Row | undefined;
  if (!goal || !ap) return null;
  const platform = String(ap.platform ?? "");
  const channel: Channel = (CHANNELS as readonly string[]).includes(platform) ? (platform as Channel) : platform === "website" || ap.contentFormat === "seo" ? "website" : "facebook";
  const count = Math.max(1, Number(ap.contentCount ?? goal.params?.contentCount ?? 1) || 1);
  const format = String(ap.contentFormat ?? goal.params?.contentKind ?? "mixed");
  const product = (dna.products ?? []).find((p) => p.key === ap.product);
  const productName = product?.name ?? (ap.seoSite ? `Blog ${ap.seoSite}` : String(ap.product ?? dna.company?.brand ?? dna.company?.name ?? "Nội dung thương hiệu"));
  const by = goal.due_date ? String(goal.due_date) : ap.week ? `cuối tuần ${ap.week}` : "cuối tuần";
  return {
    goal: String(goal.title ?? "Nội dung tự động"),
    kpis: [
      { metric: `Số ${FORMAT_UNIT[format] ?? "bài"} hoàn thành, đạt Review`, target: count, unit: FORMAT_UNIT[format] ?? "bài", by },
    ],
    budget: { ads: { amount: 0, currency: "VND" } },
    products: [productName],
    channels: [channel],
    constraints: [
      "Không chạy quảng cáo trong goal này",
      ...((dna.forbiddenClaims ?? []) as string[]).slice(0, 8),
      ...(String(goal.description ?? "").match(/KHÔNG nhắc[^.]*\./) ?? []),
    ],
    feasibility: { verdict: "ok", notes: "Goal của Lái tự động: kênh, sản phẩm, số bài và định dạng đã chốt trong cài đặt; không chi ngân sách quảng cáo." },
    openQuestions: [],
  };
}

/** So brief code với brief AI (chế độ shadow): khác ở trường nào. */
export function compareBriefs(code: Brief, ai: Brief): { agree: boolean; diffs: string[] } {
  const diffs: string[] = [];
  const norm = (a: string[]) => [...a].map((x) => x.toLowerCase().trim()).sort().join("|");
  if (norm(code.channels) !== norm(ai.channels)) diffs.push(`channels: code ${code.channels.join(",")} / AI ${ai.channels.join(",")}`);
  if (code.budget.ads.amount !== ai.budget.ads.amount) diffs.push(`budget: code ${code.budget.ads.amount} / AI ${ai.budget.ads.amount}`);
  const aiProducts = ai.products.map((x) => x.toLowerCase());
  if (!code.products.some((p) => aiProducts.some((a) => a.includes(p.toLowerCase()) || p.toLowerCase().includes(a)))) diffs.push(`products: code ${code.products.join(",")} / AI ${ai.products.join(",")}`);
  const aiCount = ai.kpis.map((k) => k.target);
  if (!aiCount.includes(code.kpis[0].target)) diffs.push(`kpi số bài: code ${code.kpis[0].target} / AI ${aiCount.join(",")}`);
  if (ai.openQuestions.length) diffs.push(`AI có ${ai.openQuestions.length} câu hỏi mở`);
  return { agree: diffs.length === 0, diffs };
}
