/**
 * pipeline.ts — MỘT lượt của bộ AI cho một hội thoại (GĐ3 bước 4):
 *   ngữ cảnh ZL CRM → kiểm trước → phân loại (Haiku) → chọn agent + skill → soạn (Opus) → lớp kiểm tra (bước 5) → ghi AgentRun.
 *
 * Bước 6: lượt được tự gửi → xin ZL CRM gửi. Bước 7: chuyển người / lớp kiểm tra chặn → xin ZL CRM tạo Handoff (ADR 0009).
 * Lớp kiểm tra đã quyết định "nháp hay được tự gửi" (ghi ở guardrailHits rule=delivery). Mọi lượt có gọi model đều ghi AgentRun.
 * Bước 9 (ADR 0011): lượt soạn có công cụ (tools.ts). Việc ghi chỉ làm thật sau lớp kiểm tra và khi không có tin mới;
 * AI gọi công cụ chuyển người → làm các việc đã xếp rồi chuyển. Kết quả công cụ ghi ở AgentRun.toolsCalled.
 */
import { createHash } from "node:crypto";
import type { AgentContext, AgentHandoffResult, AgentKnowledge, AgentRunInput, AgentSendStatus, GuardrailHit } from "@opc/channel-sdk/agent";
import { DailyBudget, type ClaudeCallResult, type ClaudeChatApi } from "./llm/claude-api.ts";
import { CLASSIFY_JSON_SCHEMA, parseClassification, routerRules, type Classification } from "./classify.ts";
import { CrmError, type CrmApi } from "./crm-client.ts";
import { amountsIn, guard, type DeliveryMode } from "./guardrails.ts";
import { baseRules, brandOf, brandVoiceBlock, dnaBlock, dynamicContext, examplesBlock, knowledgeBlock, knowledgeQuery, lessonsBlock, precheck, toTurns } from "./prompt.ts";
import { asksForHumanDirectly, handoffSummary, routeFor, type HandoffReason } from "./routes.ts";
import { DNA_SKILL, type SkillLibrary } from "./skills.ts";
import type { PancakeApi } from "./pancake.ts";
import { RetryableTurnError, TurnTools } from "./tools.ts";

export { RetryableTurnError };

export interface TurnJob {
  conversationId: string;
  /** Tin khách đã kích hoạt lượt (tin mới nhất khi gom). */
  messageId: string;
  orgId: string;
}

export type TurnStatus = "off" | "drafted" | "blocked" | "handoff" | "skipped";
export interface TurnOutcome {
  status: TurnStatus;
  reason?: string;
  runId?: string;
  recorded: "created" | "duplicate" | "no";
  costUsd: number;
  /** Lớp kiểm tra cho phép tự gửi hay chỉ nháp (chỉ có khi đã soạn). */
  delivery?: DeliveryMode;
  /** Bước 6: kết quả xin ZL CRM tự gửi (chỉ khi delivery = auto_send). "error" = ZL CRM từ chối yêu cầu. */
  send?: AgentSendStatus | "error";
  /** Bước 7: kết quả xin ZL CRM chuyển người (lượt handoff, hoặc blocked). "error" = ZL CRM từ chối yêu cầu. */
  handoff?: AgentHandoffResult["status"] | "error";
}

/** Số nguồn trích dẫn tối đa ghi vào lượt. */
export const MAX_SOURCES = 5;

/**
 * Nguồn trích dẫn của nháp (bước 8): đoạn khớp câu khách nhất (hits) + đoạn chứa đúng số tiền nháp nêu. Thuần.
 * Ưu tiên đoạn có số tiền (chắc chắn đã dùng), rồi tới hits; không trùng; tối đa MAX_SOURCES.
 */
export function citeSources(kb: AgentKnowledge | null, draft: string): NonNullable<AgentRunInput["sources"]> {
  if (!kb || !kb.chunks.length) return [];
  const byId = new Map(kb.chunks.map((c) => [c.chunkId, c]));
  const amounts = new Set(amountsIn(draft).map((a) => a.vnd));
  const priced = amounts.size ? kb.chunks.filter((c) => amountsIn(c.content).some((a) => amounts.has(a.vnd))).map((c) => c.chunkId) : [];
  const ids = [...new Set([...priced, ...kb.hits])].filter((id) => byId.has(id)).slice(0, MAX_SOURCES);
  return ids.map((id) => {
    const c = byId.get(id)!;
    return { docId: c.docId.slice(0, 64), chunkId: c.chunkId.slice(0, 64), title: c.title.slice(0, 200) };
  });
}

/** Ý định có đơn: số tiền khách tự nêu cũng tính vào giá trị đơn. */
const ORDER_INTENTS = new Set(["mua", "chot_don"]);

/** Giá trị đơn: lớn nhất giữa ước tính của bộ phân loại và số tiền trong tin khách từ sau tin AI/người cuối (khi đang mua/chốt). Thuần. */
export function orderValueOf(ctx: AgentContext, cls: Classification): number {
  let v = cls.orderValueVnd;
  if (ORDER_INTENTS.has(cls.intent)) {
    for (let i = ctx.messages.length - 1; i >= 0 && ctx.messages[i].direction === "inbound"; i--) {
      for (const a of amountsIn(ctx.messages[i].text ?? "")) v = Math.max(v, a.vnd);
    }
  }
  return v;
}

/** Một trần chi tiêu cho mỗi tổ chức; trần đọc lại từ ngữ cảnh mỗi lượt. */
export class BudgetBook {
  private readonly books = new Map<string, { cap: number; budget: DailyBudget }>();
  constructor(private readonly spentOnDay: (orgId: string, day: string) => Promise<number>, private readonly now?: () => number) {}
  for(orgId: string, capUsd: number): DailyBudget {
    let e = this.books.get(orgId);
    if (!e) {
      const entry = { cap: capUsd, budget: null as unknown as DailyBudget };
      entry.budget = new DailyBudget({ capUsd: () => entry.cap, loadSpentToday: (day) => this.spentOnDay(orgId, day), ...(this.now ? { now: this.now } : {}) });
      e = entry;
      this.books.set(orgId, e);
    }
    e.cap = capUsd;
    return e.budget;
  }
}

export interface TurnDeps {
  crm: CrmApi;
  claude: ClaudeChatApi;
  budgets: BudgetBook;
  skills: SkillLibrary;
  /**
   * Tin khách mới nhất đã vào hàng đợi cho hội thoại (Redis). MỚI HƠN tin của lượt → có tin mới trong lúc soạn, bỏ
   * bản này. So theo giờ gửi, không so id: ngữ cảnh có thể đã chứa tin mà hàng đợi chưa kịp nhận.
   */
  latestInbound?: (conversationId: string) => Promise<{ messageId: string; sentAt: string } | null>;
  /** Số tin AI đã tự gửi qua tài khoản kênh trong giờ này (giới hạn tốc độ). Không có → 0. */
  autoSendsThisHour?: (channelAccountId: string) => Promise<number>;
  /** Đếm một tin AI đã tự gửi (bộ đếm tốc độ Redis). */
  noteAutoSend?: (channelAccountId: string) => Promise<unknown>;
  /** Bước 9: tra đơn Pancake (không có → không có công cụ tra đơn). */
  pancake?: PancakeApi | null;
  /** Bước 9: tắt công cụ cho lượt soạn (mặc định bật). */
  tools?: boolean;
  /** Số vòng gọi công cụ tối đa mỗi lượt (mặc định 4). */
  maxToolRounds?: number;
  now?: () => Date;
  log?: (line: string) => void;
}

/** Gộp đoạn tri thức do công cụ "tìm tri thức" đưa về vào kho của lượt (để trích nguồn). Thuần. */
export function withFound(kb: AgentKnowledge | null, found: AgentKnowledge["chunks"]): AgentKnowledge | null {
  if (!found.length) return kb;
  const base: AgentKnowledge = kb ?? { mode: "search", chunks: [], hits: [], totalChars: 0 };
  const have = new Set(base.chunks.map((c) => c.chunkId));
  return {
    ...base,
    chunks: [...base.chunks, ...found.filter((c) => !have.has(c.chunkId))],
    hits: [...new Set([...base.hits, ...found.map((c) => c.chunkId)])],
  };
}

/** id lượt cố định theo (hội thoại, tin kích hoạt): job chạy lại sau lỗi → CRM trả "duplicate", không ghi hai lần. */
export function runIdFor(conversationId: string, messageId: string): string {
  const h = createHash("sha256").update(`omnichat-run\u0000${conversationId}\u0000${messageId}`).digest("hex");
  const variant = ((parseInt(h[16], 16) & 0x3) | 0x8).toString(16);
  return `${h.slice(0, 8)}-${h.slice(8, 12)}-8${h.slice(13, 16)}-${variant}${h.slice(17, 20)}-${h.slice(20, 32)}`;
}


interface Acc {
  costUsd: number;
  promptTokens: number;
  completionTokens: number;
  model?: string;
  hits: GuardrailHit[];
}

function addCall(acc: Acc, r: ClaudeCallResult) {
  acc.costUsd = Math.round((acc.costUsd + r.costUsd) * 1e6) / 1e6;
  acc.promptTokens += r.usage.inputTokens + r.usage.cacheReadTokens + r.usage.cacheWriteTokens;
  acc.completionTokens += r.usage.outputTokens;
  if (r.model) acc.model = r.model;
  const m = r.masked;
  if (m.phone + m.email + m.bank + m.otp > 0 && !acc.hits.some((h) => h.rule === "pii_mask")) {
    acc.hits.push({ rule: "pii_mask", action: "rewrite", detail: `phone=${m.phone} email=${m.email} bank=${m.bank} otp=${m.otp}` });
  }
}

/** Lỗi model → lý do chuyển người. */
function failReason(r: Extract<ClaudeCallResult, { ok: false }>): HandoffReason {
  if (r.reason === "budget") return "budget";
  if (r.reason === "refusal") return "guardrail";
  return "ai_error";
}

export async function runTurn(job: TurnJob, deps: TurnDeps): Promise<TurnOutcome> {
  const now = deps.now ?? (() => new Date());
  const log = deps.log ?? (() => {});
  const started = Date.now();

  let ctx: AgentContext;
  try {
    ctx = await deps.crm.context(job.conversationId);
  } catch (err) {
    if (err instanceof CrmError && err.status === 404) return { status: "off", reason: "not_found", recorded: "no", costUsd: 0 };
    if (err instanceof CrmError && !err.retryable) throw err;
    throw new RetryableTurnError((err as Error).message);
  }

  const pre = precheck(ctx, now());
  const brand = brandOf(ctx.policy);
  const lastIn = ctx.lastInbound;
  if (!pre.go && (!pre.record || !lastIn)) return { status: "off", reason: pre.reason, recorded: "no", costUsd: 0 };

  const runId = runIdFor(ctx.conversation.id, lastIn!.messageId);
  const acc: Acc = { costUsd: 0, promptTokens: 0, completionTokens: 0, hits: [] };
  let cls: Classification | null = null;
  const tools = deps.tools === false ? null : new TurnTools({
    crm: deps.crm, pancake: deps.pancake ?? null, conversationId: ctx.conversation.id, orgId: ctx.conversation.orgId, runId, log,
  });

  const record = async (status: Exclude<TurnStatus, "off">, agent: string, extra: Partial<AgentRunInput> = {}, reason?: string, delivery?: DeliveryMode): Promise<TurnOutcome> => {
    const input: AgentRunInput = {
      id: runId,
      conversationId: ctx.conversation.id,
      messageId: lastIn!.messageId,
      agent: agent.slice(0, 64),
      ...(cls ? { intent: cls.intent, confidence: cls.confidence } : {}),
      ...(cls?.customerFacts.length ? { customerFacts: cls.customerFacts } : {}),
      ...(acc.model ? { model: acc.model } : {}),
      ...(acc.promptTokens || acc.completionTokens ? { promptTokens: acc.promptTokens, completionTokens: acc.completionTokens } : {}),
      toolsCalled: (tools?.calls ?? []).slice(0, 50),
      status,
      guardrailHits: acc.hits,
      latencyMs: Date.now() - started,
      ...(acc.costUsd > 0 ? { costUsd: acc.costUsd } : {}),
      shadow: ctx.policy.shadowMode,
      ...(status === "drafted" && delivery && !ctx.policy.shadowMode ? { delivery } : {}),
      ...extra,
    };
    let recorded: "created" | "duplicate";
    try {
      recorded = await deps.crm.createRun(input);
    } catch (err) {
      if (err instanceof CrmError && err.retryable) throw new RetryableTurnError(err.message);
      // Dữ liệu sai / hội thoại đã xoá: ghi log, không thử lại (đã tốn tiền model — tiền vẫn tính trong trần ngày).
      log(`[omnichat] không ghi được lượt ${runId}: ${(err as Error).message}`);
      return { status, ...(reason ? { reason } : {}), runId, recorded: "no", costUsd: acc.costUsd, ...(delivery ? { delivery } : {}) };
    }
    log(`[omnichat] ${ctx.conversation.channelType} ${ctx.conversation.id.slice(0, 8)} → ${status}${reason ? ` (${reason})` : ""} · ${acc.costUsd.toFixed(4)} USD${ctx.policy.shadowMode ? " · bóng" : ""}`);
    return { status, ...(reason ? { reason } : {}), runId, recorded, costUsd: acc.costUsd, ...(delivery ? { delivery } : {}) };
  };

  if (!pre.go) {
    acc.hits.push({ rule: "skip", action: "block", detail: pre.reason });
    return record("skipped", "router", {}, pre.reason);
  }

  const budget = deps.budgets.for(ctx.conversation.orgId, ctx.policy.dailyBudgetUsd);
  const lastInText = ctx.messages.find((m) => m.id === lastIn!.messageId)?.text;
  // Bước 7: xin ZL CRM tạo Handoff (giao người, handledBy=human, thông báo). Chạy bóng / chưa ghi được lượt → không chuyển.
  const escalate = async (out: TurnOutcome, agent: string, reason: HandoffReason, f: { orderVnd?: number; blockedBy?: string; note?: string } = {}): Promise<TurnOutcome> => {
    if (ctx.policy.shadowMode || out.recorded === "no") return out;
    try {
      const h = await deps.crm.handoff({
        conversationId: ctx.conversation.id,
        agentRunId: runId,
        reason,
        summary: handoffSummary(reason, cls, lastInText, f),
        fromAgent: agent.slice(0, 64),
      });
      log(`[omnichat] ${ctx.conversation.id.slice(0, 8)} chuyển người (${reason}) → ${h.status}`);
      return { ...out, handoff: h.status };
    } catch (err) {
      // ZL CRM tạm lỗi → chạy lại cả lượt (lượt trùng id → duplicate; Handoff trùng lượt → duplicate).
      if (err instanceof CrmError && err.retryable) throw new RetryableTurnError(err.message);
      log(`[omnichat] chuyển người lượt ${runId} bị từ chối: ${(err as Error).message}`);
      return { ...out, handoff: "error" };
    }
  };
  const handoff = async (agent: string, reason: HandoffReason, extra: Partial<AgentRunInput> = {}, f: { orderVnd?: number; note?: string } = {}) => {
    acc.hits.push({ rule: "handoff", action: "block", detail: reason });
    return escalate(await record("handoff", agent, extra, reason), agent, reason, f);
  };

  // Lô 10b: khách bấm nút "Nói chuyện với tư vấn viên" → chuyển người ngay (không tốn lượt model).
  if (asksForHumanDirectly(lastInText)) return handoff("router", "customer_request");

  // 1. Phân loại
  const routerCall = await deps.claude.call({
    role: "router",
    cachedSystem: [ctx.policy.dna ? routerRules(brand.name, ctx.policy.dna.brief) : routerRules()],
    dynamicSystem: `Kênh: ${ctx.channel.label}`,
    messages: toTurns(ctx.messages, 8),
    maxTokens: 1024,
    jsonSchema: CLASSIFY_JSON_SCHEMA as unknown as Record<string, unknown>,
    effort: "low",
    endUserKey: ctx.conversation.id,
    budget,
  });
  addCall(acc, routerCall);
  if (!routerCall.ok) {
    acc.hits.push({ rule: "model", action: "block", detail: `router:${routerCall.reason}${routerCall.detail ? `:${routerCall.detail}` : ""}` });
    return handoff("router", failReason(routerCall));
  }
  cls = parseClassification(routerCall.json);
  if (!cls) {
    acc.hits.push({ rule: "model", action: "block", detail: "router:bad_json" });
    return handoff("router", "ai_error");
  }

  // 2. Chọn agent + skill
  const orderVnd = orderValueOf(ctx, cls);
  const route = routeFor(cls, {
    aiAnsweredBefore: ctx.messages.some((m) => m.direction === "outbound" && m.origin === "ai"),
    orderVnd,
    orderVndLimit: ctx.policy.handoffOrderVnd,
  });
  if (route.action === "skip") {
    acc.hits.push({ rule: "skip", action: "block", detail: route.reason });
    return record("skipped", route.agent, {}, route.reason);
  }
  if (route.action === "handoff") return handoff(route.agent, route.reason, {}, route.reason === "high_value_order" ? { orderVnd } : {});

  // Lô 11: DNA của chính tổ chức (chủ đã duyệt); chưa có → DNA mặc định của bản cài.
  const dna = ctx.policy.dna ? { name: "dna-doanh-nghiep", text: dnaBlock(ctx.policy.dna) } : deps.skills.get(DNA_SKILL);
  // Skill bán hàng đi kèm bản cài là kịch bản riêng của TAKI → tổ chức có DNA riêng thì KHÔNG nạp (Lô 12: skill theo ngành).
  const routeSkills = ctx.policy.dna ? [] : route.skills;
  const skillTexts = routeSkills.map((s) => deps.skills.get(s)).filter((s): s is NonNullable<typeof s> => s !== null);
  if (!dna) log(`[omnichat] thiếu skill ${DNA_SKILL}`);
  for (const s of routeSkills) if (!skillTexts.some((t) => t.name === s)) log(`[omnichat] thiếu skill ${s}`);
  const agent = [route.agent, ...skillTexts.map((s) => s.name)].join(":");

  // 3. Kho tri thức (bước 8): kho nhỏ → nguyên kho trong phần prompt được cache (dùng chung mọi lượt); kho lớn → đoạn
  // tìm thấy trong phần đổi theo lượt. Lỗi → soạn không có kho (giá sẽ bị lớp kiểm tra chặn → chuyển người).
  let kb: AgentKnowledge | null = null;
  try {
    kb = await deps.crm.knowledge(ctx.conversation.orgId, knowledgeQuery(ctx.messages, cls.summary));
    acc.hits.push({ rule: "knowledge", action: "allow", detail: `${kb.mode}:${kb.chunks.length}:hits=${kb.hits.length}` });
  } catch (err) {
    log(`[omnichat] không đọc được kho tri thức: ${(err as Error).message}`);
    acc.hits.push({ rule: "knowledge", action: "allow", detail: "error" });
  }
  const kbText = kb ? knowledgeBlock(kb.chunks, kb.mode, brand.short) : "";

  // 4. Soạn
  const voice = brandVoiceBlock(ctx.policy.brandVoice);
  const lessons = lessonsBlock(ctx.policy.lessons?.rules);
  const shared = [baseRules(brand), ...(dna ? [dna.text] : []), ...(voice ? [voice] : []), ...(lessons ? [lessons] : []), ...(kb?.mode === "full" && kbText ? [kbText] : [])];
  const examples = examplesBlock(ctx.policy.lessons?.examples, cls.intent);
  if (lessons || examples) acc.hits.push({ rule: "lessons", action: "allow", detail: `rules=${ctx.policy.lessons?.rules.length ?? 0}:examples=${examples ? (examples.match(/<cau_mau /g)?.length ?? 0) : 0}` });
  const dynamic = [dynamicContext(ctx, cls, now()), ...(examples ? [examples] : [])].join("\n\n");
  const replyCall = await deps.claude.call({
    role: "reply",
    cachedSystem: [...shared, ...skillTexts.map((s) => s.text)],
    sharedCachedBlocks: shared.length,
    ...(kb?.mode === "search" && kbText ? { referenceSystem: kbText } : {}),
    dynamicSystem: dynamic,
    messages: toTurns(ctx.messages, 20),
    maxTokens: 4096,
    effort: "low",
    endUserKey: ctx.conversation.id,
    budget,
    // Bước 9: công cụ. Lỗi hạ tầng trong công cụ (ZL CRM tạm lỗi) → call() ném RetryableTurnError → chạy lại cả lượt.
    ...(tools ? { tools: tools.defs(), runTool: (name: string, input: unknown) => tools.run(name, input), maxToolRounds: deps.maxToolRounds ?? 4 } : {}),
  });
  addCall(acc, replyCall);
  if (replyCall.toolCalls.some((c) => c.limited)) acc.hits.push({ rule: "tools", action: "allow", detail: "quá số lần công cụ" });
  if (!replyCall.ok) {
    tools?.skip("model lỗi");
    acc.hits.push({ rule: "model", action: "block", detail: `reply:${replyCall.reason}${replyCall.detail ? `:${replyCall.detail}` : ""}` });
    return handoff(agent, failReason(replyCall));
  }
  if (replyCall.stoppedBy === "handoff" && tools?.handoff) {
    // AI tự chuyển người: làm các việc đã xếp (vd. hẹn gọi lại) — không có câu trả lời nào gửi khách.
    const h = tools.handoff;
    const c = await tools.commit(ctx.policy.shadowMode);
    if (c.failed.length) acc.hits.push({ rule: "tools", action: "block", detail: `bị từ chối:${c.failed.join(",")}` });
    acc.hits.push({ rule: "tools", action: "allow", detail: `handoff:${h.reason}` });
    return handoff(agent, h.reason, {}, h.note ? { note: h.note } : {});
  }
  const draft = replyCall.text.trim();

  // 5. Lớp kiểm tra bằng code (guardrails.ts): nội dung (qua / viết lại / chặn) + nháp hay tự gửi.
  const accountId = ctx.channel.accountId;
  const sentThisHour = accountId && deps.autoSendsThisHour ? await deps.autoSendsThisHour(accountId).catch(() => Number.POSITIVE_INFINITY) : 0;
  const g = guard({
    draft,
    ctx,
    cls,
    facts: [dna?.text ?? "", kbText, ...skillTexts.map((s) => s.text), ...(tools?.facts ?? [])].join("\n\n"),
    autoSendsThisHour: sentThisHour,
    now: now(),
  });
  acc.hits.push(...g.hits);
  if (acc.hits.length > 50) acc.hits.splice(49, acc.hits.length - 49, { rule: "truncated", action: "allow", detail: "quá 50 mục" });
  const kbAll = withFound(kb, tools?.found ?? []);
  if (g.verdict === "block") {
    // Khách vẫn chờ câu trả lời → người lo (nháp bị chặn vẫn lưu ở lượt cho người xem). Việc ghi đang chờ → bỏ.
    tools?.skip("câu trả lời bị chặn");
    const out = await record("blocked", agent, { draftText: g.text.slice(0, 20_000), sources: citeSources(kbAll, g.text) }, g.blockedBy, "draft");
    return escalate(out, agent, "guardrail", g.blockedBy ? { blockedBy: g.blockedBy } : {});
  }

  // 6. Có tin khách mới trong lúc soạn → bỏ bản này; lượt sau (đã xếp hàng) soạn lại với đủ tin.
  const latest = await deps.latestInbound?.(ctx.conversation.id).catch(() => null);
  if (latest && latest.messageId !== lastIn!.messageId && Date.parse(latest.sentAt) > Date.parse(lastIn!.sentAt)) {
    acc.hits.push({ rule: "skip", action: "block", detail: "superseded" });
    tools?.skip("có tin mới");
    return record("skipped", agent, { draftText: g.text }, "superseded");
  }

  // 7. Làm thật các việc ghi đã xếp (chạy bóng → ZL CRM chỉ ghi lại). Có việc bị từ chối → chỉ để nháp cho người xem.
  let delivery = g.delivery.mode;
  if (tools?.pendingCount) {
    const c = await tools.commit(ctx.policy.shadowMode);
    if (c.failed.length) {
      acc.hits.push({ rule: "tools", action: "block", detail: `bị từ chối:${c.failed.join(",")}` });
      if (delivery === "auto_send") {
        delivery = "draft";
        const i = acc.hits.findIndex((h) => h.rule === "delivery");
        const hit = { rule: "delivery", action: "block" as const, detail: "draft:tool_rejected" };
        if (i >= 0) acc.hits[i] = hit; else acc.hits.push(hit);
      }
    }
  }

  // 8. Ghi nháp. delivery = draft → ZL CRM đưa lên thanh nháp. auto_send → xin ZL CRM tự gửi (kiểm lại lần nữa).
  const out = await record("drafted", agent, { draftText: g.text, sources: citeSources(kbAll, g.text) }, g.verdict === "rewrite" ? "rewritten" : undefined, delivery);
  if (delivery !== "auto_send" || out.recorded === "no") return out;
  try {
    const sent = await deps.crm.sendRun(runId);
    if ((sent.status === "sent" || sent.status === "unknown") && accountId) await deps.noteAutoSend?.(accountId).catch(() => {});
    log(`[omnichat] ${ctx.conversation.id.slice(0, 8)} tự gửi → ${sent.status}${sent.reason ? ` (${sent.reason})` : ""}`);
    return { ...out, send: sent.status };
  } catch (err) {
    // ZL CRM tạm lỗi → chạy lại cả lượt (ghi lượt trùng id, gửi lại an toàn vì ZL CRM giành quyền theo trạng thái).
    if (err instanceof CrmError && err.retryable) throw new RetryableTurnError(err.message);
    log(`[omnichat] tự gửi lượt ${runId} bị từ chối: ${(err as Error).message}`);
    return { ...out, send: "error" };
  }
}
