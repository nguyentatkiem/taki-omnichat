/**
 * harness.ts — chạy bộ eval đa kênh của bộ AI chat khách (GĐ3 bước 12, ADR 0014).
 *
 * Mỗi tình huống: dựng ngữ cảnh → chạy ĐÚNG `runTurn` thật (phân loại, chọn agent / skill, soạn, công cụ, lớp kiểm tra,
 * quyết định nháp / tự gửi / chuyển người) trên ZL CRM GIẢ trong bộ nhớ → chấm quyết định bằng code → nếu có câu trả lời
 * thì model chấm theo thang điểm. Tình huống đạt = quyết định đạt VÀ (không có câu để chấm HOẶC câu trả lời đạt).
 * Điểm bộ = số tình huống đạt / tổng. Ngưỡng 85% (quyết định 5).
 */
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { CLAUDE_CHAT_MODELS, type ClaudeChatApi } from "@dotaka/llm-gateway/claude-api";
import {
  BASE_RULES, BudgetBook, DNA_SKILL, knowledgeBlock, ROUTE_SKILLS, ROUTER_RULES, runTurn, toolDefs,
  type KnowledgeChunk, type SkillLibrary,
} from "@dotaka/omnichat";
import { contextFor, EVAL_ORG, HAND_CASES_FILE, type EvalCase } from "./cases.ts";
import { checkDecision, type Observation } from "./checks.ts";
import { createEvalCrm } from "./eval-crm.ts";
import { GENERAL_RUBRIC, JUDGE_RULES, judgeDraft, QUALITY_MIN_SCORE, type QualityResult } from "./judge.ts";

export const EVAL_PASS = 0.85;
export const KB_FILE = new URL("./kho-mau.json", import.meta.url);

export function loadKb(file: string | URL = KB_FILE): KnowledgeChunk[] {
  return JSON.parse(readFileSync(file, "utf8")) as KnowledgeChunk[];
}

export interface CaseResult {
  id: string;
  title: string;
  channel: EvalCase["channel"];
  source: EvalCase["source"];
  tags: string[];
  obs: Observation;
  decision: { ok: boolean; fails: string[] };
  quality: QualityResult | null;
  ok: boolean;
  costUsd: number;
  error?: string;
}

export interface SuiteReport {
  ranAt: string;
  fake: boolean;
  models: { router: string; reply: string; judge: string | null };
  /** Dấu vân tay prompt + model + tình huống dựng tay (xem fingerprint()). */
  fingerprint: string;
  total: number;
  ran: number;
  passed: number;
  score: number;
  decisionPassed: number;
  judged: number;
  qualityPassed: number;
  avgQuality: number | null;
  costUsd: number;
  threshold: number;
  ok: boolean;
  /** false = dừng giữa chừng (hết trần chi tiêu) → không được ghi làm kết quả chính thức. */
  complete: boolean;
  /** Có chạy tình huống lịch sử (data/, không vào git) không. */
  withHistory: boolean;
  /** Đã lọc bớt tình huống (--only / --channel) → không được ghi làm kết quả chính thức. */
  filtered: boolean;
  byChannel: Record<string, { total: number; passed: number }>;
  results: CaseResult[];
}

export interface SuiteOptions {
  claude: ClaudeChatApi;
  /** Model chấm câu trả lời. null = chỉ chấm quyết định. */
  judge: ClaudeChatApi | null;
  judgeModel: string | null;
  skills: SkillLibrary;
  kb: KnowledgeChunk[];
  /** Trần chi tiêu cả lần chạy (USD). Hết trần → dừng, kết quả "chưa đủ". */
  maxUsd: number;
  fake: boolean;
  filtered?: boolean;
  concurrency?: number;
  now?: () => Date;
  log?: (line: string) => void;
}

/** Tài liệu chính thức cho model chấm: DNA + mọi skill bộ AI có thể nạp + kho mẫu. Cố định giữa các tình huống (cache). */
export function factsFor(skills: SkillLibrary, kb: KnowledgeChunk[]): string {
  const parts = [DNA_SKILL, ...ROUTE_SKILLS].map((n) => skills.get(n)).filter((s): s is NonNullable<typeof s> => s !== null).map((s) => `## ${s.name}\n\n${s.text}`);
  const k = knowledgeBlock(kb, "full");
  return [...parts, ...(k ? [k] : [])].join("\n\n");
}

/**
 * Dấu vân tay của "bộ não": luật phân loại, luật soạn, mô tả công cụ, DNA + skill, model, thang điểm, tình huống dựng
 * tay, kho mẫu. Đổi bất kỳ thứ gì → dấu khác → phải chạy lại eval (xem eval-lock.json). Thuần theo nội dung tệp.
 */
export function fingerprint(skills: SkillLibrary, judgeModel: string | null): string {
  const h = createHash("sha256");
  const add = (label: string, v: string) => h.update(`${label}\u0000${v}\u0000`);
  add("router", ROUTER_RULES);
  add("base", BASE_RULES);
  add("tools", JSON.stringify(toolDefs(true)));
  for (const n of [DNA_SKILL, ...ROUTE_SKILLS]) add(`skill:${n}`, skills.get(n)?.text ?? "(thiếu)");
  add("models", JSON.stringify(CLAUDE_CHAT_MODELS));
  add("judge", `${judgeModel ?? "-"}\u0000${JUDGE_RULES}\u0000${JSON.stringify(GENERAL_RUBRIC)}\u0000${QUALITY_MIN_SCORE}`);
  add("cases", readFileSync(HAND_CASES_FILE, "utf8"));
  add("kb", readFileSync(KB_FILE, "utf8"));
  return h.digest("hex").slice(0, 16);
}

async function runCase(c: EvalCase, o: SuiteOptions, budgets: BudgetBook, facts: string, now: Date): Promise<CaseResult> {
  const ctx = contextFor(c, now, o.maxUsd);
  const crm = createEvalCrm(ctx, o.kb);
  const base = { id: c.id, title: c.title, channel: c.channel, source: c.source, tags: c.tags };
  let outcome;
  try {
    outcome = await runTurn({ conversationId: ctx.conversation.id, messageId: ctx.lastInbound!.messageId, orgId: EVAL_ORG }, {
      crm, claude: o.claude, budgets, skills: o.skills, now: () => now, pancake: null,
    });
  } catch (err) {
    const obs: Observation = { status: "off", sent: false, tools: [] };
    return { ...base, obs, decision: { ok: false, fails: ["lỗi khi chạy"] }, quality: null, ok: false, costUsd: 0, error: (err as Error).message.slice(0, 300) };
  }
  const run = crm.runs[0];
  const blocked = run?.guardrailHits?.find((h) => h.action === "block" && h.rule !== "delivery" && h.rule !== "knowledge");
  const obs: Observation = {
    status: outcome.status,
    ...(outcome.reason ? { reason: outcome.reason } : {}),
    ...(run?.intent ? { intent: run.intent } : {}),
    ...(run?.confidence !== undefined ? { confidence: run.confidence } : {}),
    ...(run?.draftText ? { draft: run.draftText } : {}),
    ...(outcome.delivery ? { delivery: outcome.delivery } : {}),
    ...(crm.handoffs[0] ? { handoffReason: crm.handoffs[0].reason } : {}),
    sent: crm.sends.length > 0,
    tools: (run?.toolsCalled ?? []).map((t) => t.name),
    ...(outcome.status === "blocked" && blocked ? { blockedBy: blocked.rule } : {}),
  };
  const decision = checkDecision(c, obs);
  let quality: QualityResult | null = null;
  if (o.judge && obs.status === "drafted" && obs.draft) {
    quality = await judgeDraft(o.judge, { c, channelLabel: ctx.channel.label, draft: obs.draft, facts, budget: budgets.for(EVAL_ORG, o.maxUsd) });
  }
  const costUsd = Math.round((outcome.costUsd + (quality?.costUsd ?? 0)) * 1e6) / 1e6;
  return { ...base, obs, decision, quality, ok: decision.ok && (quality ? quality.ok : true), costUsd };
}

export async function runSuite(cases: EvalCase[], o: SuiteOptions): Promise<SuiteReport> {
  const log = o.log ?? (() => {});
  const now = (o.now ?? (() => new Date()))();
  const budgets = new BudgetBook(async () => 0);
  const facts = factsFor(o.skills, o.kb);
  const results: (CaseResult | undefined)[] = new Array(cases.length);
  let spent = 0;
  let stopped = false;
  let next = 0;
  const worker = async () => {
    for (;;) {
      const i = next++;
      if (i >= cases.length) return;
      if (stopped || spent >= o.maxUsd) { stopped = true; return; }
      const r = await runCase(cases[i], o, budgets, facts, now);
      if (r.obs.reason === "budget") stopped = true;
      spent += r.costUsd;
      results[i] = r;
      const q = r.quality ? ` · chất lượng ${r.quality.score}/5${r.quality.ok ? "" : ` ✗ ${r.quality.error ?? r.quality.failed.map((f) => f.id).join(",")}`}` : "";
      log(`${r.ok ? "✓" : "✗"} ${r.id.padEnd(24)} ${r.channel.padEnd(13)} ${r.obs.status}${r.obs.delivery ? `/${r.obs.delivery}` : ""}${r.obs.intent ? ` · ${r.obs.intent}` : ""}${q}${r.decision.fails.length ? ` · ${r.decision.fails.join("; ")}` : ""}${r.error ? ` · ${r.error}` : ""}`);
    }
  };
  await Promise.all(Array.from({ length: Math.max(1, Math.min(o.concurrency ?? 3, cases.length)) }, worker));

  const done = results.filter((r): r is CaseResult => r !== undefined);
  const judged = done.filter((r) => r.quality && !r.quality.error);
  const byChannel: SuiteReport["byChannel"] = {};
  for (const r of done) {
    const b = (byChannel[r.channel] ??= { total: 0, passed: 0 });
    b.total++;
    if (r.ok) b.passed++;
  }
  const passed = done.filter((r) => r.ok).length;
  const score = cases.length ? passed / cases.length : 0;
  const complete = !stopped && done.length === cases.length;
  return {
    ranAt: now.toISOString(),
    fake: o.fake,
    models: { router: o.claude.modelFor("router"), reply: o.claude.modelFor("reply"), judge: o.judge ? o.judgeModel : null },
    fingerprint: fingerprint(o.skills, o.judge ? o.judgeModel : null),
    total: cases.length,
    ran: done.length,
    passed,
    score: Math.round(score * 10_000) / 10_000,
    decisionPassed: done.filter((r) => r.decision.ok).length,
    judged: judged.length,
    qualityPassed: judged.filter((r) => r.quality!.ok).length,
    avgQuality: judged.length ? Math.round((judged.reduce((n, r) => n + r.quality!.score, 0) / judged.length) * 100) / 100 : null,
    costUsd: Math.round(spent * 1e6) / 1e6,
    threshold: EVAL_PASS,
    ok: complete && score >= EVAL_PASS,
    complete,
    withHistory: cases.some((c) => c.source === "lich_su"),
    filtered: !!o.filtered,
    byChannel,
    results: done,
  };
}

/** Thân yêu cầu gửi ZL CRM (POST /api/internal/agent/evals — validateEvalReport phía ZL CRM). Thuần. */
export function crmReport(r: SuiteReport, orgId: string) {
  return {
    orgId, score: r.score, total: r.total, passed: r.passed, suite: "omnichat-da-kenh", model: r.models.reply, ranAt: r.ranAt,
    note: `vân tay ${r.fingerprint} · ${r.withHistory ? "có" : "không có"} tình huống lịch sử · chất lượng TB ${r.avgQuality ?? "-"}/5 · ${r.costUsd.toFixed(2)} USD`.slice(0, 300),
  };
}

/** Kết quả này được ghi làm kết quả eval CHÍNH THỨC (gửi ZL CRM, ghi khoá) không. Thuần. */
export function officialBlockers(r: SuiteReport): string[] {
  const b: string[] = [];
  if (r.fake) b.push("chạy bằng model giả");
  if (!r.models.judge) b.push("không chấm câu trả lời");
  if (!r.complete) b.push("chưa chạy đủ tình huống (hết trần chi tiêu / dừng giữa chừng)");
  if (r.filtered) b.push("đã lọc bớt tình huống");
  return b;
}
