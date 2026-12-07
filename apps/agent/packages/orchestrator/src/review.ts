import type { ReviewResult } from "@dotaka/contracts";
import { insert, q, type Row } from "@dotaka/db";
import { REVIEW_CRITERIA, forbiddenHits, judge, norm, recordDecision, reviewContentHeuristic, reviewContentQuestions, vn } from "@dotaka/jev";
import { isSeoProduct, seoCatalog, systemPrefix, type AgentDefinition, type Dna } from "@dotaka/agents";
import { effectiveProvider, generate, optActive, optComputes, optLog } from "@dotaka/llm-gateway";
import { hardRuleIssues, hardRulesFor, officialContactsBlock } from "./hard-rules.ts";
import { agentPlaybook, isTakiBiz } from "@dotaka/skills";
import { dnaForbidden, logger } from "@dotaka/shared";
import { z } from "zod";

/** Output of the Marketing QA reviewer (persona mkt-kiem-duyet + its scoring skills). */
const MktJudge = z.object({
  score: z.number().min(0).max(100),
  verdict: z.enum(["dat", "sua"]),
  issues: z.array(z.string()).max(5),
  dnaViolations: z.array(z.string()),
  dnaNotes: z.array(z.string()).default([]),
  aiTraces: z.array(z.string()),
  fix: z.string(),
});

/**
 * Review Agent (spec §12): three layers.
 *  1. Deterministic checks (free): schema already passed; length, hashtags, forbidden claims,
 *     prices vs DNA, source refs, duplicates, video timing, SEO meta.
 *  2. Jev judge: one request scoring rubric criteria + two hard-risk Nouls.
 *  3. Escalation: low Jev confidence on a borderline total -> CEO sees it flagged.
 * Rubrics are data (RUBRICS below) with a version; fatal findings block regardless of total.
 */
export const RUBRICS: Record<string, { version: number; pass: number; block: number; jev: boolean }> = {
  content_social: { version: 3, pass: 72, block: 40, jev: true },
  video_script: { version: 2, pass: 70, block: 40, jev: true },
  seo_article: { version: 2, pass: 70, block: 40, jev: true },
  video_final: { version: 1, pass: 70, block: 40, jev: true },
  brief: { version: 1, pass: 60, block: 30, jev: false },
  research: { version: 1, pass: 60, block: 30, jev: false },
  strategy: { version: 1, pass: 60, block: 30, jev: false },
};

export type Check = ReviewResult["deterministic"][number];

/** Mọi số tiền xuất hiện trong 1 đoạn chữ (ưu đãi / chính sách): "50.000đ", "1,2 triệu", "30k" → "50000", "1200000", "30000". */
export function amountsIn(text: string): string[] {
  const out: string[] = [];
  for (const m of String(text ?? "").matchAll(/(\d+(?:[.,]\d+)*)\s*(k|nghìn|ngàn|tr|triệu)?/gi)) {
    const unit = (m[2] ?? "").toLowerCase();
    const raw = m[1];
    // "1,2 triệu" = 1.2 triệu; "50.000" = 50000 (dấu phân cách nghìn).
    const thousands = /^\d{1,3}([.,]\d{3})+$/.test(raw);
    let n = thousands ? Number(raw.replace(/[.,]/g, "")) : Number(raw.replace(",", "."));
    if (unit === "k" || unit === "nghìn" || unit === "ngàn") n *= 1000;
    else if (unit === "tr" || unit === "triệu") n *= 1_000_000;
    if (Number.isFinite(n) && n > 0) out.push(String(Math.round(n)));
  }
  return out;
}

/**
 * Giá trong bài phải có thật: giá niêm yết DNA, HOẶC số tiền nằm trong ưu đãi/chính sách đang công bố
 * (DNA offers, ưu đãi của sản phẩm, chính sách sản phẩm của chiến dịch — vd "giảm 50.000đ", "freeship đơn từ 300k").
 */
function productPriceFails(text: string, dna: Dna, allowedFacts: string[] = []): string[] {
  const fails: string[] = [];
  const known = new Set(dna.products.filter((p) => p.price != null).map((p) => String(p.price)));
  const factTexts = [...(dna.offers ?? []), ...dna.products.map((p) => String((p as { offer?: unknown }).offer ?? "")), ...allowedFacts];
  for (const t of factTexts) for (const a of amountsIn(t)) known.add(a);
  for (const m of text.matchAll(/(\d{1,3}(?:[.,]\d{3})+)\s*(đ|vnđ|vnd)/gi)) {
    const v = m[1].replace(/[.,]/g, "");
    if (!known.has(v)) fails.push(`Giá ${m[0]} không có trong DNA`);
  }
  return fails;
}

/**
 * Only the copy a customer actually sees. Internal fields (facts, openQuestions, scene directions…) often
 * restate DNA rules — "không hứa làm giàu nhanh" — and must not trip the forbidden-claim/price checks.
 */
export function customerText(rubricKey: string, output: any): string {
  const o = output ?? {};
  const parts: unknown[] = (() => {
    switch (rubricKey) {
      case "content_social": return [o.title, ...(o.variants ?? []).flatMap((v: any) => [v.hook, v.body, v.cta, ...(v.hashtags ?? [])])];
      case "video_script": return [o.title, ...(o.hooks ?? []), ...(o.scenes ?? []).flatMap((s: any) => [s.voiceover, s.onScreenText]), o.cta, o.caption];
      case "seo_article": return [o.title, o.metaDescription, ...(o.outline ?? []), o.bodyMarkdown];
      case "video_final": return [o.caption, ...(o.script ?? []).map((s: any) => s.loi_thoai)];
      default: return [JSON.stringify(o)];
    }
  })();
  return parts.filter((x) => typeof x === "string" && x).join("\n");
}

/** Bản CEO tự sửa (trước khi duyệt): câu cấm, giá không có trong DNA, ký tự cấm — trả danh sách lỗi còn lại. */
export function editedTextIssues(text: string, dna: Dna): string[] {
  const out: string[] = [];
  const forbidden = forbiddenHits(text, dnaForbidden(dna));
  if (forbidden.length) out.push(`Còn tuyên bố cấm: ${forbidden.join(", ")}`);
  out.push(...productPriceFails(text, dna));
  const left = (dna.bannedChars ?? []).filter((c) => text.includes(c));
  if (left.length) out.push(`Còn ký tự cấm: ${left.join(" ")}`);
  return out;
}

export const SEO_MIN_WORDS = 600;
const seoWordCount = (md: string) => (md.replace(/\]\([^)]*\)/g, "]").match(/[\p{L}\p{N}]+/gu) ?? []).length;
/** Cụm từ khoá có trong đoạn chữ (không phân biệt hoa thường / dấu, theo ranh giới chữ). */
export function hasPhrase(text: string, phrase: string): boolean {
  const t = ` ${vn(text).replace(/[^a-z0-9]+/g, " ").trim()} `;
  const p = vn(phrase).replace(/[^a-z0-9]+/g, " ").trim();
  return p !== "" && t.includes(` ${p} `);
}
/** Nội dung gần như trùng 1 bài đã có (> 92% từ trùng với bài ngắn hơn). */
function duplicatesExisting(body: string, existingTexts: string[]): boolean {
  const tokens = new Set(vn(body).split(/\s+/));
  return existingTexts.some((t) => {
    const o = new Set(vn(t).split(/\s+/));
    const inter = [...tokens].filter((x) => o.has(x)).length;
    return inter / Math.max(1, Math.min(tokens.size, o.size)) > 0.92;
  });
}
/** Từ khoá chính của bài SEO đã lưu ("Meta: …\nTừ khóa: …\n\n…"). */
const seoKeywordOf = (body: string) => /^Meta:[^\n]*\nTừ khóa:\s*(.+)$/m.exec(body)?.[1]?.trim() ?? "";
const shingles = (s: string, n = 8): Set<string> => {
  const w = vn(s).replace(/[^a-z0-9]+/g, " ").trim().split(" ").filter(Boolean);
  const out = new Set<string>();
  for (let i = 0; i + n <= w.length; i++) out.add(w.slice(i, i + n).join(" "));
  return out;
};
/**
 * Bài SEO chép lại / xào lại 1 bài SEO đã có: ≥ 50% cụm 8 chữ liền nhau của bài ngắn hơn nằm trong bài kia → trả từ khoá bài đó.
 * So theo CỤM chữ, không theo từ đơn: bài tiếng Việt dài cùng chủ đề dùng chung gần hết vốn từ đơn dù viết khác hẳn nhau.
 */
export function seoDuplicateOf(body: string, texts: string[]): string | null {
  const a = shingles(body);
  if (a.size < 20) return null;
  for (const t of texts) {
    const kw = seoKeywordOf(t);
    if (!kw) continue;
    const b = shingles(t.replace(/^Meta:[^\n]*\nTừ khóa:[^\n]*\n+/, ""));
    if (b.size < 20) continue;
    const [small, big] = a.size <= b.size ? [a, b] : [b, a];
    let inter = 0;
    for (const x of small) if (big.has(x)) inter++;
    if (inter / small.size >= 0.5) return kw;
  }
  return null;
}
const kwKey = (s: string) => vn(s).replace(/[^a-z0-9]+/g, " ").trim();
/** Bài SEO khác (trong `texts`) đã nhắm cùng từ khoá chính (không phân biệt hoa thường / dấu) → trả từ khoá của bài đó, không thì null. */
export function keywordClash(keyword: string, texts: string[]): string | null {
  const k = kwKey(keyword);
  if (!k) return null;
  for (const t of texts) {
    const other = seoKeywordOf(t);
    if (other && kwKey(other) === k) return other;
  }
  return null;
}

const LIVE_SEO = "kind = 'seo_article' AND status NOT IN ('rejected', 'blocked')";
/** Từ khoá chính của các bài SEO đang có (chưa bị từ chối / chặn) — đưa cho agent Chiến lược để không lên kế hoạch trùng từ khoá. */
export function usedSeoKeywords(bizId: string, limit = 200): string[] {
  const seen = new Map<string, string>();
  for (const r of q.all<Row>(`SELECT body FROM content_item WHERE biz_id = ? AND ${LIVE_SEO} ORDER BY created_at DESC LIMIT 1000`, bizId)) {
    const kw = seoKeywordOf(String(r.body ?? ""));
    if (kw && !seen.has(kwKey(kw))) seen.set(kwKey(kw), kw);
  }
  return [...seen.values()].slice(0, limit);
}
/** Cổng tự duyệt: bài SEO trùng từ khoá chính với bài SEO khác → lý do để Sếp tự quyết (có khi Sếp cố ý viết 2 bài), không thì null. */
export function seoKeywordClashReason(ci: Row): string | null {
  if (ci.kind !== "seo_article") return null;
  const others = q.all<Row>(`SELECT body FROM content_item WHERE biz_id = ? AND id != ? AND ${LIVE_SEO}`, ci.biz_id, ci.id).map((r) => String(r.body ?? ""));
  const clash = keywordClash(seoKeywordOf(String(ci.body ?? "")), others);
  return clash ? `Trùng từ khoá chính "${clash}" với bài SEO khác — 2 bài cùng từ khoá sẽ tự giành thứ hạng của nhau` : null;
}

export function deterministicChecks(rubricKey: string, output: any, dna: Dna, existingTexts: string[], autoFixed = 0, allowedFacts: string[] = []): Check[] {
  const checks: Check[] = [];
  const add = (check: string, passed: boolean, severity: Check["severity"], detail?: string) => checks.push({ check, passed, severity, detail });
  const text = customerText(rubricKey, output);

  const customerFacing = ["content_social", "video_script", "seo_article", "video_final"].includes(rubricKey);
  // Internal artefacts (brief, strategy) legitimately list forbidden claims as constraints.
  const forbidden = customerFacing ? forbiddenHits(text, dnaForbidden(dna)) : [];
  add("Không có tuyên bố cấm", forbidden.length === 0, "fatal", forbidden.length ? `Có: ${forbidden.join(", ")}` : undefined);
  if (["content_social", "video_script", "seo_article", "video_final"].includes(rubricKey) && dna.bannedChars?.length) {
    const left = dna.bannedChars.filter((c) => text.includes(c));
    add(`Không dùng ký tự cấm (${dna.bannedChars.join(" ")})`, left.length === 0, "major", autoFixed ? `đã tự sửa ${autoFixed} chỗ` : undefined);
  }
  if (["content_social", "video_script", "seo_article"].includes(rubricKey)) {
    // Customer-facing copy only: internal artefacts legitimately contain thresholds (e.g. "CPL > 250.000đ").
    const priceFails = productPriceFails(text, rubricKey === "seo_article" ? seoCatalog(dna) : dna, allowedFacts);
    add("Giá khớp DNA", priceFails.length === 0, "fatal", priceFails.join("; ") || undefined);
  }

  if (rubricKey === "content_social") {
    const v = output.variants?.[0] ?? {};
    const len = `${v.hook} ${v.body} ${v.cta}`.length;
    const max = output.channel === "tiktok" ? 2200 : output.channel === "zalo" ? 2000 : 3000;
    add(`Độ dài phù hợp kênh (${len}/${max})`, len >= 150 && len <= max, "major");
    add("Tối đa 5 hashtag", (output.variants ?? []).every((x: any) => x.hashtags.length <= 5), "minor");
    add("Có ít nhất 2 biến thể A/B", (output.variants ?? []).length >= 2, "minor");
    const refsOk = (output.facts ?? []).every((f: any) => /^(dna:|kb:)/.test(f.sourceRef));
    add("Mọi dữ kiện có sourceRef", refsOk, "major");
    add("Không trùng lặp nội dung đã có", !duplicatesExisting(v.body ?? "", existingTexts), "major");
  }
  if (rubricKey === "video_script") {
    const total = (output.scenes ?? []).reduce((a: number, s: any) => a + (s.to - s.from), 0);
    add(`Tổng thời lượng cảnh khớp ${output.durationSec}s`, Math.abs(total - output.durationSec) <= 2, "major", `Tổng cảnh ${total}s`);
    add("Có ít nhất 2 hook", (output.hooks ?? []).length >= 2, "major");
  }
  if (rubricKey === "seo_article") {
    const excluded = dna.products.filter((p) => !isSeoProduct(p));
    const used = excluded.filter((p) => hasPhrase(text, p.name) || [p.link, p.serviceLink, p.shortLink].some((url) => url && text.includes(url.replace(/[/?]$/, ""))));
    add("Chỉ dùng sản phẩm hiện hành cho SEO", !used.length, "fatal", used.length ? `Gỡ tên và link của ${used.map((p) => p.name).join(", ")} khỏi bài` : undefined);
    add("Tiêu đề ≤ 65 ký tự", (output.title ?? "").length <= 65, "minor", `${(output.title ?? "").length} ký tự`);
    const ml = (output.metaDescription ?? "").length;
    add("Meta 120-160 ký tự", ml >= 120 && ml <= 160, "minor", `${ml} ký tự`);
    add("Liên kết nội bộ hợp lệ", (output.internalLinks ?? []).every((l: string) => l.startsWith("/") || /^https?:\/\//i.test(l)), "minor");
    // Cổng chặn bài mỏng / lệch từ khoá / trùng (Google phạt nội dung AI hàng loạt kém chất lượng — scaled content).
    const body = String(output.bodyMarkdown ?? "");
    const words = seoWordCount(body);
    add(`Bài đủ dài (≥ ${SEO_MIN_WORDS} chữ)`, words >= SEO_MIN_WORDS, "major", `${words} chữ`);
    const kw = String(output.keyword ?? "").trim();
    if (kw) {
      add("Từ khoá chính có trong tiêu đề", hasPhrase(output.title ?? "", kw), "major", `từ khoá "${kw}"`);
      add("Từ khoá chính có trong meta", hasPhrase(output.metaDescription ?? "", kw), "minor");
      add("Từ khoá chính có ở đoạn mở đầu", hasPhrase(body.split(/\s+/).slice(0, 150).join(" "), kw), "minor");
    }
    const copied = seoDuplicateOf(body, existingTexts);
    add("Không chép lại bài SEO đã có", !copied, "major", copied ? `trùng phần lớn bài nhắm từ khoá "${copied}"` : undefined);
    // Trùng từ khoá với bài SEO khác → 2 bài tự giành thứ hạng của nhau. Agent không đổi được từ khoá được giao, nên chỉ trừ điểm
    // (không bắt viết lại); cổng tự duyệt chặn riêng để Sếp quyết (auto-approve.ts → seoKeywordClash).
    const clash = keywordClash(kw, existingTexts);
    add("Từ khoá chưa có bài SEO khác nhắm tới", !clash, "minor", clash ? `đã có bài nhắm từ khoá "${clash}"` : undefined);
  }
  if (rubricKey === "brief") {
    add("KPI có đơn vị và hạn", (output.kpis ?? []).every((k: any) => k.unit && k.by), "major");
  }
  if (rubricKey === "strategy") {
    const opts = (output.options ?? []).length;
    add("Có 2-3 phương án", opts >= 2 && opts <= 3, "major");
    const share = (output.channelPlan ?? []).reduce((a: number, c: any) => a + c.share, 0);
    add("Tỷ trọng kênh ≈ 100%", Math.abs(share - 1) < 0.05 || Math.abs(share - 100) < 5, "minor", `Tổng ${share}`);
  }
  return checks;
}

export async function reviewOutput(opts: {
  bizId: string; subjectType: string; subjectId: string; rubricKey: string; output: any; dna: Dna; autoFixed?: number;
  /** Lỗi luật cứng đã tự sửa trước khi chấm (tối ưu token 1.1). */
  autoFixes?: string[];
  /** Kênh / dòng autopilot của bài — để biết cờ tối ưu đang ở canary có áp cho bài này không. */
  scope?: (string | null | undefined)[];
  /** Checks computed by the caller (e.g. ffprobe results for a finished video). */
  extraChecks?: Check[];
  /** Dữ kiện được phép ngoài DNA (ưu đãi/chính sách sản phẩm của chiến dịch) — số tiền trong đó coi là đúng. */
  allowedFacts?: string[];
  contentView?: { title: string; hook: string; body: string; cta: string; channel: string | null };
  /** Khán giả + giọng của KÊNH đăng (định vị kênh). Có thì chấm "đúng khán giả / đúng giọng" theo kênh, không theo DNA chung. */
  channelAudience?: { audience: string; voice: string; name?: string; skills?: string[] } | null;
}): Promise<ReviewResult & { id: string; judgmentId?: string; fixable: boolean }> {
  const rubric = RUBRICS[opts.rubricKey] ?? { version: 1, pass: 60, block: 30, jev: false };
  const existing = q.all<Row>("SELECT body FROM content_item WHERE biz_id = ? AND id != ? ORDER BY created_at DESC LIMIT 40", opts.bizId, opts.subjectId).map((r) => r.body);
  if (opts.rubricKey === "seo_article") {
    existing.push(...q.all<Row>(`SELECT body FROM content_item WHERE biz_id = ? AND id != ? AND ${LIVE_SEO} ORDER BY created_at DESC LIMIT 500`, opts.bizId, opts.subjectId)
      .map((r) => r.body).filter((b) => !existing.includes(b)));
  }
  const det = [...deterministicChecks(opts.rubricKey, opts.output, opts.dna, existing, opts.autoFixed ?? 0, opts.allowedFacts ?? []), ...(opts.extraChecks ?? [])];

  const criteria: ReviewResult["criteria"] = [];
  const fatal = det.filter((c) => !c.passed && c.severity === "fatal").map((c) => `${c.check}: ${c.detail ?? ""}`);
  let judgmentId: string | undefined;
  let lowConfidence = false;

  if (rubric.jev && opts.contentView) {
    const j = await judge({
      bizId: opts.bizId, purpose: "review.content", subject: { type: opts.subjectType, id: opts.subjectId },
      state: {
        brand: {
          name: opts.dna.company.name,
          voice: opts.channelAudience?.voice || opts.dna.voice.style.join(", "),
          audience: opts.channelAudience?.audience || opts.dna.audience.map((a) => `${a.name}: ${a.pains.join(", ")}`).join(" | "),
        },
        channel: opts.contentView.channel,
        content: { title: opts.contentView.title, hook: opts.contentView.hook, body: opts.contentView.body, cta: opts.contentView.cta },
        facts: (opts.output.facts ?? []).map((f: any) => f.statement),
      },
      questions: reviewContentQuestions,
      heuristic: reviewContentHeuristic,
    });
    judgmentId = j.id;
    const a = j.answers as any;
    for (const c of REVIEW_CRITERIA) {
      const ans = a[c.key];
      const s = norm(ans);
      if (ans.confidence < 0.3) lowConfidence = true;
      criteria.push({ key: c.key, label: c.label, score: s, confidence: ans.confidence, evidence: [`Jev: mức ${ans.score.toFixed(2)} / ${Object.keys(ans.probabilities).length - 1}`], source: j.source, fix: s < 0.6 ? c.fix : undefined });
    }
    if (a.outcome_guarantee.noul > 0.5) fatal.push(`Jev: hứa hẹn kết quả tài chính (p=${a.outcome_guarantee.noul.toFixed(2)})`);
    if (a.ad_policy_risk.noul > 0.6) fatal.push(`Jev: rủi ro chính sách quảng cáo (p=${a.ad_policy_risk.noul.toFixed(2)})`);
    criteria.push({ key: "outcome_guarantee", label: "Không hứa hẹn kết quả", score: 1 - a.outcome_guarantee.noul, confidence: null, evidence: [`p(có hứa hẹn)=${a.outcome_guarantee.noul.toFixed(2)}`], source: j.source });
    criteria.push({ key: "ad_policy_risk", label: "An toàn chính sách QC", score: 1 - a.ad_policy_risk.noul, confidence: null, evidence: [`p(vi phạm)=${a.ad_policy_risk.noul.toFixed(2)}`], source: j.source });
  }

  // Total: 60% rubric criteria (weights) + 40% deterministic pass rate (majors count double).
  const weightSum = REVIEW_CRITERIA.reduce((s, c) => s + c.weight, 0);
  const critScore = criteria.length
    ? REVIEW_CRITERIA.reduce((s, c) => s + (criteria.find((x) => x.key === c.key)?.score ?? 0) * c.weight, 0) / weightSum
    : 1;
  const detW = det.reduce((s, c) => s + (c.severity === "minor" ? 1 : 2), 0) || 1;
  const detScore = det.reduce((s, c) => s + (c.passed ? (c.severity === "minor" ? 1 : 2) : 0), 0) / detW;
  let total = Math.round((criteria.length ? critScore * 60 + detScore * 40 : detScore * 100) * 10) / 10;

  // Layer 3: Marketing QA (Claude + mkt-kiem-duyet persona and scoring skills). Only on customer-facing copy,
  // only when a real model is configured, never blocks on its own failure.
  let mkt: z.infer<typeof MktJudge> | null = null;
  if (rubric.jev && opts.contentView && effectiveProvider(opts.bizId).provider !== "sandbox" && !fatal.length) {
    mkt = await mktReview(opts.bizId, opts.rubricKey, opts.contentView, rubric.pass, opts.channelAudience, opts.dna);
    if (mkt) {
      criteria.push({ key: "mkt_qa", label: "Kiểm duyệt phòng MKT (skill)", score: mkt.score / 100, confidence: null, evidence: [...mkt.issues, ...mkt.aiTraces.map((x) => `Dấu vết AI: ${x}`)], source: "llm", fix: mkt.verdict === "sua" ? mkt.fix : undefined });
      total = Math.round((total * 0.5 + mkt.score * 0.5) * 10) / 10;
    }
  }

  let verdict: ReviewResult["verdict"] = total >= rubric.pass ? "pass" : total < rubric.block ? "block" : "revise";
  // Department rule: DNA guardrail violation => automatic revise; MKT score below the rubric's pass mark => revise
  // (cùng ngưỡng với rubric — trước đây cứng 80 trong khi rubric đạt ở 70-72 → vòng sửa thừa, tốn model).
  verdict = applyMktRule(verdict, mkt, rubric.pass);
  if (mkt?.dnaNotes.length) criteria.find((c) => c.key === "mkt_qa")?.evidence.push(...mkt.dnaNotes.map((x) => `Soát DNA: ${x}`));
  if (mkt?.dnaViolations.length) det.push({ check: "Soát DNA (Kiểm duyệt MKT)", passed: false, severity: "major", detail: mkt.dnaViolations.join("; ") });
  // Tối ưu token 1.1: luật cứng DNA bằng code (SĐT, link, điều cấm theo sản phẩm). Áp dụng thật → thêm 1 kiểm tra trượt (như Review AI
  // báo vi phạm DNA). Shadow → chỉ ghi log so với kết luận của Review AI để biết luật code có khớp không.
  if (opts.contentView && ["content_social", "video_script", "seo_article", "video_final"].includes(opts.rubricKey) && optComputes(opts.bizId, "hardRules")) {
    const issues = hardRuleIssues(customerText(opts.rubricKey, opts.output), opts.rubricKey, hardRulesFor(opts.bizId, opts.dna), opts.dna);
    if (optActive(opts.bizId, "hardRules", opts.scope)) {
      if (issues.length) det.push({ check: "Soát DNA (luật cứng)", passed: false, severity: "major", detail: issues.map((i) => i.detail).join("; ") });
    } else if (mkt) {
      optLog(opts.bizId, "hardRules", { scope: opts.scope?.find(Boolean) ?? null, agree: issues.length > 0 === mkt.dnaViolations.length > 0, detail: { subjectId: opts.subjectId, code: issues.map((i) => i.detail), ai: mkt.dnaViolations } });
    }
  }
  if (fatal.length) verdict = "block";
  else if (det.some((c) => !c.passed && c.severity === "major") && verdict === "pass") verdict = "revise";
  else if (verdict === "pass" && lowConfidence && total < rubric.pass + 8) verdict = "escalate";

  const result: ReviewResult = {
    subjectType: opts.subjectType, subjectId: opts.subjectId, rubricKey: opts.rubricKey, rubricVersion: rubric.version,
    deterministic: det, criteria, total, verdict, fatalFindings: fatal,
  };
  // Lỗi máy đã tự sửa (luật cứng) ghi kèm kết quả chấm — bộ não đếm vào "Lỗi hay gặp" mà không làm đổi điểm.
  const stored = opts.autoFixes?.length ? { ...result, autoFixes: opts.autoFixes } : result;
  const row = insert("review_score", {
    biz_id: opts.bizId, subject_type: opts.subjectType, subject_id: opts.subjectId, rubric_key: opts.rubricKey,
    rubric_version: rubric.version, total, verdict, result: stored,
  });
  if (judgmentId) recordDecision(judgmentId, { total, verdict, fatal });
  // Lỗi nghiêm trọng "sửa được" = chỉ nằm ở CHỮ (giá lệch, câu cấm, hứa hẹn…) → agent viết lại được; lỗi kỹ thuật do
  // người gọi đưa vào (file video hỏng…) thì không.
  const extraFatal = (opts.extraChecks ?? []).some((c) => !c.passed && c.severity === "fatal");
  return { ...result, id: row.id, judgmentId, fixable: fatal.length > 0 && !extraFatal };
}

/** Luật phòng MKT: vi phạm DNA hoặc điểm MKT dưới ngưỡng ĐẠT của rubric → "revise" (chỉ hạ bậc một bản đang "pass"). */
export function applyMktRule(verdict: ReviewResult["verdict"], mkt: { score: number; dnaViolations: string[] } | null, passMark: number): ReviewResult["verdict"] {
  if (mkt && verdict === "pass" && (mkt.dnaViolations.length || mkt.score < passMark)) return "revise";
  return verdict;
}

/** Findings to send back to the producing agent on a revise verdict. */
export function findingsOf(r: ReviewResult): string[] {
  return [
    ...r.deterministic.filter((c) => !c.passed).map((c) => `${c.check}${c.detail ? ` (${c.detail})` : ""}`),
    ...r.criteria.filter((c) => c.fix).map((c) => `${c.label}: ${c.fix}`),
    ...r.fatalFindings,
  ];
}

/**
 * Model hay chép cả checklist DNA vào dnaViolations ("Không có em-dash…: đạt", "Rủi ro Meta thấp", "Lưu ý nhẹ: …") → bài sạch
 * vẫn bị "cần sửa" và không bao giờ tự duyệt. Mục chỉ báo ĐẠT / lưu ý nhẹ, không có dấu hiệu lỗi thật → không tính là vi phạm.
 */
export function isRealDnaViolation(s: string): boolean {
  const t = s.toLowerCase().trim();
  if (/^(lưu ý nhẹ|nhắc nhẹ)|lỗi nhẹ|rủi ro[^.]{0,14}(thấp|nhẹ|gần như không)/.test(t)) return false;
  if (/nhưng|cần |lệch|không khớp|không có trong dna|không nằm trong|mâu thuẫn|sai |tự đặt|chưa (rõ|xác định|gắn|có link|đủ|khớp|được)|rủi ro (trung bình|cao)/.test(t)) return true;
  if (/đạt|sạch|không vi phạm|không có vi phạm|chưa vi phạm|an toàn|không rủi ro|khớp|đúng|chấp nhận được/.test(t)) return false;
  return !/^((không|chưa) (có|dùng|thấy|hứa|cam kết|bịa|nêu)[^,.;]*[,.]?\s*)+$/.test(t);
}

/** Vai trò giả để dựng DNA doanh nghiệp bằng systemPrefix cho Kiểm duyệt MKT (chỉ dùng label + instructions). */
const REVIEW_DNA_DEF = { key: "review", label: "Trưởng nhóm Kiểm duyệt", instructions: "Soát bài theo DNA dưới đây và trả JSON theo schema ở trên." } as unknown as AgentDefinition;

async function mktReview(bizId: string, rubricKey: string, v: { title: string; hook: string; body: string; cta: string; channel: string | null }, passMark: number, ch?: { audience: string; voice: string; name?: string; skills?: string[] } | null, dna?: Dna) {
  const pb = agentPlaybook(bizId, "review");
  const contacts = dna ? officialContactsBlock(hardRulesFor(bizId, dna), dna) : "";
  // Doanh nghiệp ngoài TAKI không nạp skill DNA của TAKI → Kiểm duyệt đối chiếu với DNA riêng của doanh nghiệp (sản phẩm, giá, claim cấm, giọng).
  const ownDna = dna?.company && !isTakiBiz(bizId) ? `DNA CỦA DOANH NGHIỆP ĐANG CHẤM (nguồn sự thật khi soát DNA):\n${systemPrefix(dna, REVIEW_DNA_DEF, rubricKey === "seo_article")}` : "";
  if (!pb.text) return null;
  const kind = rubricKey === "video_script" ? "kịch bản video ngắn" : rubricKey === "seo_article" ? "bài SEO" : "bài đăng mạng xã hội";
  try {
    const r = await generate({
      bizId, agentKey: "review", tier: "medium", purpose: "review.mkt", quality: true, reuse: true, schema: MktJudge,
      allowCrossProvider: true,
      system: `Bạn là Trưởng nhóm Kiểm duyệt của Phòng Marketing AI. Chấm thật, không nể. Trả JSON theo schema: score /100, verdict dat (>=${passMark}) hoặc sua, tối đa 3 lỗi cụ thể nhất, dnaViolations = CHỈ vi phạm DNA nặng buộc sửa trước khi đăng (claim cấm, số liệu không có trong DNA, ký tự cấm, sai lớp brand/xưng hô, rủi ro chính sách Meta rõ ràng), không có thì để []; KHÔNG ghi các mục đã đạt ("không có em-dash", "rủi ro thấp", "khớp DNA") hay lưu ý nhẹ vào đây, những thứ đó ghi vào dnaNotes. Thêm dấu vết văn AI, và 1 đoạn gợi ý sửa.`,
      systemSuffix: ownDna ? `${ownDna}\n\n${pb.text}` : pb.text,
      user: `${contacts ? `${contacts}\n\n` : ""}LOẠI: ${kind} · KÊNH: ${v.channel ?? "?"}${ch ? `\nKÊNH ĐĂNG CỤ THỂ: ${ch.name || "(chưa đặt tên)"}. Khán giả của kênh này: ${ch.audience.slice(0, 400)}. Giọng: ${ch.voice.slice(0, 300)}.${ch.skills?.length ? ` Công thức chuẩn của kênh: ${ch.skills.join(", ")}.` : ""} Chấm theo ĐÚNG kênh này, không so với công thức hay khán giả của kênh khác.` : ""}\nTIÊU ĐỀ: ${v.title}\nHOOK: ${v.hook}\n\nNỘI DUNG:\n${v.body}\n\nCTA: ${v.cta}`,
      sandbox: () => ({ score: 0, verdict: "sua" as const, issues: [], dnaViolations: [], dnaNotes: [], aiTraces: [], fix: "" }),
    });
    const notes = r.output.dnaViolations.filter((x) => !isRealDnaViolation(x));
    return { ...r.output, dnaViolations: r.output.dnaViolations.filter(isRealDnaViolation), dnaNotes: [...(r.output.dnaNotes ?? []), ...notes] };
  } catch (e) {
    logger.warn("review.mkt_failed", { error: String(e).slice(0, 300) });
    return null;
  }
}
