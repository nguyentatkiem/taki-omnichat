/**
 * claude-api.ts — TAKI OmniChat GĐ3 bước 3. Gọi Claude API (SDK chính thức @anthropic-ai/sdk) cho bộ AI chat khách.
 *
 * Khác hẳn đường CLI của Agentic AI (cli.ts, cố tình xoá ANTHROPIC_API_KEY để dùng gói đăng ký): chat khách 24/7 phải
 * qua API (quyết định 2 của GĐ3). Key riêng TAKI_CLAUDE_API_KEY — KHÔNG dùng ANTHROPIC_API_KEY để Claude CLI không vô
 * tình đổi sang tính tiền API. Module này không được index.ts nạp: chỉ bộ AI import `@dotaka/llm-gateway/claude-api`.
 *
 *   router (phân loại ý định) → claude-haiku-5-5, mức suy nghĩ thấp, trả JSON theo schema
 *   reply  (soạn câu trả lời) → claude-opus-5-5, mức suy nghĩ thấp; model từ chối → server tự chạy lại trên model
 *                               dự phòng (`fallbacks: "default"`)
 *   lỗi / quá tải / mất mạng   → thử lại MỘT lần trên claude-sonnet-5-5; vẫn lỗi → trả lỗi để bộ AI chuyển người
 *
 * Mỗi lời gọi: che SĐT/email/số TK/OTP trong nội dung tin (pii-mask.ts), cache phần cố định (DNA, skill, bảng giá, tri
 * thức), giữ trần chi tiêu ngày, trả token + tiền + thời gian để ghi vào AgentRun. KHÔNG ghi log nội dung tin hay key.
 *
 * GĐ3 bước 9 (ADR 0011): vòng công cụ — có `tools` + `runTool` thì model gọi công cụ (tra khách, tra đơn, tìm tri
 * thức, đề xuất việc ghi…), mỗi vòng một lời gọi API, cộng dồn token/tiền và giữ trần ngày theo từng vòng. Vòng cuối
 * ép `tool_choice: none` để model phải trả lời. Kết quả công cụ có dữ liệu khách thì che như tin khách (`mask`).
 */
import { createHash } from "node:crypto";
import Anthropic from "@anthropic-ai/sdk";
import { costUsd, type UsageEntry } from "./claude-pricing.ts";
import { addPiiCounts, emptyPiiCounts, maskPii, type PiiCounts } from "./pii-mask.ts";

export const CLAUDE_CHAT_MODELS = {
  router: "claude-haiku-5-5",
  reply: "claude-opus-5-5",
  outage: "claude-sonnet-5-5",
} as const;
export type ClaudeRole = "router" | "reply";

export const CLAUDE_API_KEY_ENV = "TAKI_CLAUDE_API_KEY";
const FALLBACK_BETA = "server-side-fallback-2026-07-01";

/** Dự trù tiền cho một lượt đang chạy (để nhiều lượt song song không vượt trần). Tiền thật ghi sau khi xong. */
const RESERVE_USD: Record<ClaudeRole, number> = { router: 0.002, reply: 0.08 };
const TIMEOUT_MS: Record<ClaudeRole, number> = { router: 20_000, reply: 60_000 };

type CreateParams = Anthropic.Beta.Messages.MessageCreateParamsNonStreaming;
type BetaMessage = Anthropic.Beta.Messages.BetaMessage;

/** Phần SDK đang dùng — test thay bằng bản giả. */
export interface MessagesClient {
  beta: { messages: { create(body: CreateParams, options?: { timeout?: number; maxRetries?: number; signal?: AbortSignal }): PromiseLike<BetaMessage> } };
}

export const CLAUDE_BASE_URL_ENV = "TAKI_CLAUDE_BASE_URL";
const DEFAULT_BASE_URL = "https://api.anthropic.com";

/**
 * Tuỳ chọn SDK — chốt TƯỜNG MINH, không để SDK tự đọc biến ANTHROPIC_* của môi trường: máy chạy Claude Code có thể đặt
 * ANTHROPIC_BASE_URL / ANTHROPIC_AUTH_TOKEN, process bộ AI thừa hưởng thì tin khách sẽ đi sai chỗ hoặc sai tài khoản.
 */
export function anthropicClientOptions(apiKey: string, env: Record<string, string | undefined> = process.env) {
  return { apiKey, authToken: null, baseURL: env[CLAUDE_BASE_URL_ENV]?.trim() || DEFAULT_BASE_URL };
}

export function claudeApiKeyFromEnv(env: Record<string, string | undefined> = process.env): string | null {
  const k = env[CLAUDE_API_KEY_ENV]?.trim();
  return k ? k : null;
}

// ── Trần chi tiêu ngày ──

/** Ngày theo giờ Việt Nam (UTC+7), "YYYY-MM-DD". */
export function vnDay(ms: number): string {
  return new Date(ms + 7 * 3_600_000).toISOString().slice(0, 10);
}

export interface DailyBudgetOptions {
  /** Trần USD/ngày (đọc lại mỗi lượt — đổi trong cài đặt là có hiệu lực ngay). ≤ 0 = không cho gọi. */
  capUsd: () => number;
  /** Tiền đã tiêu hôm nay theo DB (tổng AgentRun.costUsd) — đọc một lần mỗi ngày khi process khởi động/qua ngày. */
  loadSpentToday?: (day: string) => Promise<number>;
  now?: () => number;
}

export class DailyBudget {
  private day = "";
  private spent = 0;
  private pending = 0;
  private loading: Promise<void> | null = null;
  constructor(private readonly opts: DailyBudgetOptions) {}

  private now() { return this.opts.now?.() ?? Date.now(); }

  private async roll(): Promise<void> {
    const today = vnDay(this.now());
    if (today === this.day) return this.loading ?? undefined;
    this.day = today;
    this.spent = 0;
    const load = this.opts.loadSpentToday;
    if (load) {
      this.loading = load(today).then((v) => { if (this.day === today && Number.isFinite(v) && v > 0) this.spent += v; }, () => undefined)
        .finally(() => { this.loading = null; });
      await this.loading;
    }
  }

  /** Giữ chỗ trước khi gọi. Không đủ → null (bộ AI chuyển người). */
  async reserve(usd: number): Promise<{ release(actualUsd: number): void } | null> {
    await this.roll();
    const cap = this.opts.capUsd();
    if (!(cap > 0) || this.spent + this.pending + usd > cap) return null;
    this.pending += usd;
    const day = this.day;
    let done = false;
    return {
      release: (actualUsd: number) => {
        if (done) return;
        done = true;
        this.pending = Math.max(0, this.pending - usd);
        if (this.day === day && actualUsd > 0) this.spent += actualUsd;
      },
    };
  }

  snapshot() {
    return { day: this.day, spentUsd: Math.round(this.spent * 1e6) / 1e6, pendingUsd: this.pending, capUsd: this.opts.capUsd() };
  }
}

// ── Gọi model ──

/** Định nghĩa công cụ gửi model. Giữ cố định trong một process (đổi là mất cache cả phần hệ thống). */
export interface ClaudeTool {
  name: string;
  description: string;
  input_schema: { type: "object"; properties?: Record<string, unknown>; required?: string[]; [k: string]: unknown };
}

/** Kết quả chạy một công cụ, trả về cho model. */
export interface ClaudeToolOutcome {
  text: string;
  /** Công cụ báo lỗi (dữ liệu vào sai, bị từ chối…) — model đọc và tự sửa / trả lời khác. */
  isError?: boolean;
  /** Dừng vòng ngay sau công cụ này (vd. chuyển người) — không gọi model thêm. */
  stop?: boolean;
  /** Kết quả có dữ liệu của khách → che SĐT/email/số TK/OTP trước khi gửi model. */
  mask?: boolean;
}

export interface ClaudeToolCallLog {
  name: string;
  isError: boolean;
  /** Không chạy vì quá số lần trong một lượt. */
  limited?: boolean;
}

export interface ClaudeTurn {
  role: "user" | "assistant";
  text: string;
}

export interface ClaudeCallInput {
  role: ClaudeRole;
  /**
   * Phần hệ thống CỐ ĐỊNH, được cache: DNA, skill, bảng giá, tri thức. Giữ đúng thứ tự và từng byte giữa các lượt
   * (không chèn giờ, id…) — đổi một ký tự là mất cache. Nội dung của TAKI nên không che dữ liệu.
   */
  cachedSystem: string[];
  /**
   * Số khối ĐẦU của cachedSystem dùng chung cho mọi lượt (luật nền + DNA) → đặt thêm một điểm cache sau khối đó,
   * để lượt khác skill vẫn đọc lại được phần chung. Không đặt = chỉ một điểm cache ở khối cuối.
   */
  sharedCachedBlocks?: number;
  /**
   * Tài liệu CỦA TAKI đổi theo lượt (đoạn kho tri thức tìm được — GĐ3 bước 8): sau điểm cache, KHÔNG che dữ liệu
   * (hotline, số tài khoản công ty phải giữ nguyên). Không đưa dữ liệu của khách vào đây.
   */
  referenceSystem?: string;
  /** Phần hệ thống đổi theo lượt (giờ hiện tại, chính sách, tóm tắt khách) — sau điểm cache, có che dữ liệu. */
  dynamicSystem?: string;
  /** Lịch sử hội thoại, cũ → mới. Tin cuối phải là của khách (model không nhận tin trợ lý đặt sẵn). Có che dữ liệu. */
  messages: ClaudeTurn[];
  maxTokens: number;
  /** Có thì model trả JSON đúng schema (structured outputs) — dùng cho phân loại ý định. */
  jsonSchema?: Record<string, unknown>;
  effort?: "low" | "medium" | "high";
  /** Id ẩn danh để Anthropic phát hiện lạm dụng — truyền id hội thoại, ở đây băm ra, không gửi nguyên. */
  endUserKey?: string;
  /** Công cụ cho model (bước 9). Cần kèm `runTool`. */
  tools?: ClaudeTool[];
  /**
   * Chạy một công cụ model gọi. Ném lỗi = lỗi hạ tầng (CRM sập…): `call()` ném theo để lượt được chạy lại; lỗi do
   * dữ liệu thì trả `isError` để model đọc.
   */
  runTool?: (name: string, input: unknown) => Promise<ClaudeToolOutcome>;
  /** Số vòng gọi công cụ tối đa (mặc định 4); hết vòng thì lời gọi cuối ép model trả lời bằng chữ. */
  maxToolRounds?: number;
  /** Số lần chạy công cụ tối đa trong một lượt (mặc định 6) — quá thì báo lỗi cho model, không chạy. */
  maxToolCalls?: number;
  /** Trần chi tiêu riêng cho lượt này (mỗi tổ chức một trần) — thay `budget` của hàm dựng. */
  budget?: DailyBudget;
  signal?: AbortSignal;
}

export interface ClaudeUsage {
  inputTokens: number;
  outputTokens: number;
  cacheReadTokens: number;
  cacheWriteTokens: number;
}

interface CallBase {
  role: ClaudeRole;
  /** Model đã trả lời (hoặc model cuối cùng đã thử). */
  model: string | null;
  /** Server đã chạy lại trên model dự phòng vì model chính từ chối. */
  refusalFallback: boolean;
  /** Đã đổi sang model dự phòng vì model chính lỗi / quá tải. */
  outageFallback: boolean;
  usage: ClaudeUsage;
  costUsd: number;
  /** false = có model không có trong bảng giá (đã tính theo giá đắt). */
  priceKnown: boolean;
  latencyMs: number;
  masked: PiiCounts;
  /** Công cụ đã gọi, theo thứ tự (không kèm dữ liệu vào/ra). */
  toolCalls: ClaudeToolCallLog[];
  /** Số lời gọi API đã chạy (1 khi không dùng công cụ). */
  requests: number;
}

export type ClaudeCallResult =
  | (CallBase & {
      ok: true;
      text: string;
      json?: unknown;
      /** Vòng dừng vì công cụ này trả `stop` (vd. chuyển người) — `text` có thể rỗng. */
      stoppedBy?: string;
    })
  | (CallBase & {
      ok: false;
      /**
       * no_key: chưa có key · budget: vượt trần ngày · refusal: model (và cả chuỗi dự phòng) từ chối ·
       * max_tokens: bị cắt giữa chừng · bad_output: JSON sai · bad_input: dữ liệu vào sai · error: lỗi API / mạng
       */
      reason: "no_key" | "budget" | "refusal" | "max_tokens" | "bad_output" | "bad_input" | "error";
      /** Không chứa nội dung tin — chỉ mã lỗi / loại từ chối. */
      detail?: string;
      retryable: boolean;
    });

export interface ClaudeChatApiOptions {
  /** Mặc định đọc TAKI_CLAUDE_API_KEY. */
  apiKey?: string | null;
  /** Thay SDK thật (test). */
  client?: MessagesClient;
  models?: Partial<Record<keyof typeof CLAUDE_CHAT_MODELS, string>>;
  budget?: DailyBudget;
  /** TTL cache phần cố định. "1h": tin khách rải rác (~80 lượt/ngày) nên 1 giờ rẻ hơn 5 phút. */
  cacheTtl?: "5m" | "1h";
  /** Số lần SDK tự thử lại trên CÙNG model trước khi đổi model. */
  maxRetries?: number;
  now?: () => number;
}

const ZERO_USAGE: ClaudeUsage = { inputTokens: 0, outputTokens: 0, cacheReadTokens: 0, cacheWriteTokens: 0 };

/** Lỗi đáng đổi model: mạng, hết giờ, 408, 429, 5xx, 529. Lỗi cấu hình (400/401/403/404…) thì không. */
export function isOutageError(err: unknown): boolean {
  if (err instanceof Anthropic.APIUserAbortError) return false;
  if (err instanceof Anthropic.APIConnectionError) return true; // gồm APIConnectionTimeoutError
  if (err instanceof Anthropic.APIError) {
    const s = err.status ?? 0;
    return s === 408 || s === 429 || s >= 500;
  }
  return false;
}

function errorCode(err: unknown): string {
  if (err instanceof Anthropic.APIConnectionTimeoutError) return "timeout";
  if (err instanceof Anthropic.APIUserAbortError) return "aborted";
  if (err instanceof Anthropic.APIConnectionError) return "connection";
  if (err instanceof Anthropic.APIError) return `http_${err.status ?? "?"}`;
  return "unknown";
}

/** Usage của mọi lượt model trong một phản hồi. `usage.iterations` là nguồn đúng khi có (gồm lượt bị từ chối). */
export function usageEntries(msg: BetaMessage, requestedModel: string, ttl: "5m" | "1h"): UsageEntry[] {
  const split = (cc: BetaMessage["usage"]["cache_creation"], total: number) => {
    if (cc) return { w5: cc.ephemeral_5m_input_tokens ?? 0, w1: cc.ephemeral_1h_input_tokens ?? 0 };
    return ttl === "1h" ? { w5: 0, w1: total } : { w5: total, w1: 0 };
  };
  const its = (msg.usage.iterations ?? []).filter((i) => i.type === "message" || i.type === "fallback_message");
  if (its.length) {
    return its.map((i) => {
      const w = split(i.cache_creation, i.cache_creation_input_tokens ?? 0);
      return {
        model: (i.model as string | null) ?? (i.type === "fallback_message" ? msg.model : requestedModel),
        inputTokens: i.input_tokens ?? 0, outputTokens: i.output_tokens ?? 0, cacheReadTokens: i.cache_read_input_tokens ?? 0,
        cacheWrite5mTokens: w.w5, cacheWrite1hTokens: w.w1,
      };
    });
  }
  const u = msg.usage;
  const w = split(u.cache_creation, u.cache_creation_input_tokens ?? 0);
  return [{
    model: msg.model ?? requestedModel, inputTokens: u.input_tokens ?? 0, outputTokens: u.output_tokens ?? 0,
    cacheReadTokens: u.cache_read_input_tokens ?? 0, cacheWrite5mTokens: w.w5, cacheWrite1hTokens: w.w1,
  }];
}

type ConvoMessage = Anthropic.Beta.Messages.BetaMessageParam;

/** Bỏ khối suy nghĩ khỏi các lượt trợ lý — khi đổi model giữa vòng (model khác không đọc được khối của model trước). */
export function stripThinking(convo: ConvoMessage[]): ConvoMessage[] {
  return convo.map((m) => (m.role !== "assistant" || typeof m.content === "string"
    ? m
    : { ...m, content: m.content.filter((b) => b.type !== "thinking" && b.type !== "redacted_thinking") }));
}

function textOf(msg: BetaMessage): string {
  return msg.content.filter((b) => b.type === "text").map((b) => (b as { text: string }).text).join("").trim();
}

function sumUsage(entries: UsageEntry[]): ClaudeUsage {
  return entries.reduce((a, e) => ({
    inputTokens: a.inputTokens + e.inputTokens,
    outputTokens: a.outputTokens + e.outputTokens,
    cacheReadTokens: a.cacheReadTokens + e.cacheReadTokens,
    cacheWriteTokens: a.cacheWriteTokens + e.cacheWrite5mTokens + e.cacheWrite1hTokens,
  }), { ...ZERO_USAGE });
}

export class ClaudeChatApi {
  private readonly client: MessagesClient | null;
  private readonly models: Record<keyof typeof CLAUDE_CHAT_MODELS, string>;
  private readonly ttl: "5m" | "1h";
  private readonly maxRetries: number;
  private readonly now: () => number;

  constructor(private readonly opts: ClaudeChatApiOptions = {}) {
    const key = opts.apiKey === undefined ? claudeApiKeyFromEnv() : opts.apiKey;
    this.client = opts.client ?? (key ? new Anthropic(anthropicClientOptions(key)) : null);
    this.models = { ...CLAUDE_CHAT_MODELS, ...opts.models };
    this.ttl = opts.cacheTtl ?? "1h";
    this.maxRetries = opts.maxRetries ?? 1;
    this.now = opts.now ?? Date.now;
  }

  /** Có key (hoặc client giả) chưa. */
  ready(): boolean {
    return this.client !== null;
  }

  modelFor(role: ClaudeRole): string {
    return this.models[role];
  }

  /** Dựng yêu cầu gửi Claude (thuần, để test). Đã che dữ liệu trong tin + phần hệ thống động. */
  buildRequest(input: ClaudeCallInput, model: string, withRefusalFallback: boolean): { body: CreateParams; masked: PiiCounts } | { error: string } {
    if (!input.messages.length) return { error: "messages rỗng" };
    if (input.messages.at(-1)!.role !== "user") return { error: "tin cuối phải là của khách" };
    if (!(input.maxTokens > 0)) return { error: "maxTokens phải > 0" };

    let masked = emptyPiiCounts();
    const turns = input.messages
      .filter((m) => m.text.trim().length > 0)
      .map((m) => {
        const r = maskPii(m.text);
        masked = addPiiCounts(masked, r.counts);
        return { role: m.role, content: r.text };
      });
    if (!turns.length || turns.at(-1)!.role !== "user") return { error: "tin cuối của khách rỗng" };
    // API cần tin đầu là của người dùng; lịch sử có thể mở đầu bằng tin của shop.
    if (turns[0].role === "assistant") turns.unshift({ role: "user", content: "(Đầu đoạn hội thoại đã lưu)" });

    const cached = input.cachedSystem.filter((s) => s.length > 0);
    const shared = Math.trunc(input.sharedCachedBlocks ?? 0);
    const breakAt = new Set([cached.length - 1, ...(shared > 0 && shared < cached.length ? [shared - 1] : [])]);
    const system: Anthropic.Beta.Messages.BetaTextBlockParam[] = cached.map((text, i) => ({
      type: "text",
      text,
      ...(breakAt.has(i) ? { cache_control: { type: "ephemeral", ttl: this.ttl } } : {}),
    }));
    if (input.referenceSystem?.trim()) system.push({ type: "text", text: input.referenceSystem });
    if (input.dynamicSystem?.trim()) {
      const r = maskPii(input.dynamicSystem);
      masked = addPiiCounts(masked, r.counts);
      system.push({ type: "text", text: r.text });
    }

    const body: CreateParams = {
      model,
      max_tokens: input.maxTokens,
      ...(system.length ? { system } : {}),
      messages: turns,
      output_config: {
        effort: input.effort ?? "low",
        ...(input.jsonSchema ? { format: { type: "json_schema", schema: input.jsonSchema } } : {}),
      },
      ...(input.tools?.length ? { tools: input.tools.map((t) => ({ name: t.name, description: t.description, input_schema: t.input_schema })) } : {}),
      ...(input.endUserKey ? { metadata: { user_id: createHash("sha256").update(`taki-omnichat:${input.endUserKey}`).digest("hex").slice(0, 32) } } : {}),
      ...(withRefusalFallback ? { betas: [FALLBACK_BETA], fallbacks: "default" as const } : {}),
    };
    return { body, masked };
  }

  async call(input: ClaudeCallInput): Promise<ClaudeCallResult> {
    const started = this.now();
    const base = (over: Partial<CallBase> = {}): CallBase => ({
      role: input.role, model: null, refusalFallback: false, outageFallback: false, usage: { ...ZERO_USAGE },
      costUsd: 0, priceKnown: true, latencyMs: this.now() - started, masked: emptyPiiCounts(), toolCalls: [], requests: 0, ...over,
    });
    if (!this.client) return { ...base(), ok: false, reason: "no_key", detail: `chưa đặt ${CLAUDE_API_KEY_ENV}`, retryable: false };
    const client = this.client;

    const primary = this.models[input.role];
    // Haiku không có model dự phòng phía server khi từ chối → chỉ bật cho lượt soạn trả lời.
    const req = this.buildRequest(input, primary, input.role === "reply");
    if ("error" in req) return { ...base(), ok: false, reason: "bad_input", detail: req.error, retryable: false };

    const budget = input.budget ?? this.opts.budget;
    const runTool = input.tools?.length ? input.runTool : undefined;
    const maxRounds = Math.max(0, Math.trunc(input.maxToolRounds ?? 4));
    const maxCalls = Math.max(0, Math.trunc(input.maxToolCalls ?? 6));
    const options = { timeout: TIMEOUT_MS[input.role], maxRetries: this.maxRetries, ...(input.signal ? { signal: input.signal } : {}) };

    let convo: ConvoMessage[] = [...req.body.messages];
    let masked = req.masked;
    let model = primary;
    let withFallback = input.role === "reply";
    let outageFallback = false;
    let refusalFallback = false;
    let rounds = 0;
    let requests = 0;
    const entries: UsageEntry[] = [];
    const calls: ClaudeToolCallLog[] = [];
    const sofar = (over: Partial<CallBase> = {}): CallBase => {
      const cost = entries.length ? costUsd(entries) : { usd: 0, allKnown: true };
      return base({
        model, refusalFallback, outageFallback, usage: sumUsage(entries), costUsd: cost.usd, priceKnown: cost.allKnown,
        masked, toolCalls: [...calls], requests, ...over,
      });
    };
    // Cùng thân yêu cầu cho mọi vòng — chỉ đổi model / dự phòng / lịch sử; phần hệ thống + công cụ giữ nguyên để cache.
    const bodyFor = (m: string, fb: boolean, finalRound: boolean): CreateParams => {
      const { betas: _b, fallbacks: _f, ...rest } = req.body as CreateParams & { fallbacks?: unknown };
      return {
        ...rest, model: m, messages: convo,
        ...(fb ? { betas: [FALLBACK_BETA], fallbacks: "default" as const } : {}),
        ...(runTool && finalRound ? { tool_choice: { type: "none" as const } } : {}),
      } as CreateParams;
    };

    for (;;) {
      const finalRound = !!runTool && rounds >= maxRounds;
      const hold = budget ? await budget.reserve(RESERVE_USD[input.role]) : null;
      if (budget && !hold) return { ...sofar(), ok: false, reason: "budget", detail: "vượt trần chi tiêu ngày", retryable: false };

      let msg: BetaMessage;
      try {
        try {
          requests++;
          msg = await client.beta.messages.create(bodyFor(model, withFallback, finalRound), options);
        } catch (err) {
          if (!isOutageError(err) || outageFallback || this.models.outage === model) throw err;
          // Model chính lỗi / quá tải → đổi hẳn sang model dự phòng cho phần còn lại của lượt (không kèm fallbacks:
          // chuỗi dự phòng phía server khác nhau theo model; Sonnet từ chối thì trả "refusal" như thường).
          outageFallback = true;
          model = this.models.outage;
          withFallback = false;
          if (rounds > 0) convo = stripThinking(convo);
          requests++;
          msg = await client.beta.messages.create(bodyFor(model, false, finalRound), options);
        }
      } catch (err) {
        hold?.release(0);
        return { ...sofar(), ok: false, reason: "error", detail: errorCode(err), retryable: isOutageError(err) };
      }

      const its = usageEntries(msg, model, this.ttl);
      entries.push(...its);
      hold?.release(costUsd(its).usd);
      if ((msg.usage.iterations ?? []).some((i) => i.type === "fallback_message")) {
        // Server đã chạy lại trên model dự phòng: các vòng sau gọi thẳng model đó (khối suy nghĩ là của nó).
        refusalFallback = true;
        withFallback = false;
      }
      if (msg.model) model = msg.model;

      // Kiểm stop_reason TRƯỚC khi đọc nội dung.
      if (msg.stop_reason === "refusal") {
        return { ...sofar(), ok: false, reason: "refusal", detail: msg.stop_details?.category ?? "unknown", retryable: false };
      }
      if (msg.stop_reason === "max_tokens") return { ...sofar(), ok: false, reason: "max_tokens", retryable: false };

      if (msg.stop_reason === "tool_use" && runTool && !finalRound) {
        const uses = msg.content.filter((b): b is Anthropic.Beta.Messages.BetaToolUseBlock => b.type === "tool_use");
        if (!uses.length) return { ...sofar(), ok: false, reason: "bad_output", detail: "tool_use rỗng", retryable: false };
        // Gửi lại NGUYÊN nội dung model (gồm khối suy nghĩ) — sửa là hỏng chuỗi.
        convo = [...convo, { role: "assistant", content: msg.content as unknown as Anthropic.Beta.Messages.BetaContentBlockParam[] }];
        const results: Anthropic.Beta.Messages.BetaToolResultBlockParam[] = [];
        let stoppedBy: string | undefined;
        for (const u of uses) {
          if (stoppedBy) {
            results.push({ type: "tool_result", tool_use_id: u.id, content: "Không chạy: lượt đã dừng.", is_error: true });
            continue;
          }
          if (calls.length >= maxCalls) {
            calls.push({ name: u.name, isError: true, limited: true });
            results.push({ type: "tool_result", tool_use_id: u.id, content: "Đã dùng đủ số lần công cụ trong lượt này — hãy trả lời bằng thông tin đã có.", is_error: true });
            continue;
          }
          const out = await runTool(u.name, u.input); // ném lỗi = lỗi hạ tầng → để lượt chạy lại
          let text = out.text.trim() || "(không có dữ liệu)";
          if (out.mask) {
            const r = maskPii(text);
            masked = addPiiCounts(masked, r.counts);
            text = r.text;
          }
          calls.push({ name: u.name, isError: !!out.isError });
          results.push({ type: "tool_result", tool_use_id: u.id, content: text, ...(out.isError ? { is_error: true } : {}) });
          if (out.stop) stoppedBy = u.name;
        }
        if (stoppedBy) return { ...sofar(), ok: true, text: textOf(msg), stoppedBy };
        convo = [...convo, { role: "user", content: results }];
        rounds++;
        continue;
      }
      if (msg.stop_reason !== "end_turn" && msg.stop_reason !== "stop_sequence") {
        return { ...sofar(), ok: false, reason: "bad_output", detail: `stop_reason=${msg.stop_reason}`, retryable: false };
      }

      const text = textOf(msg);
      const done = sofar();
      if (!input.jsonSchema) {
        if (!text) return { ...done, ok: false, reason: "bad_output", detail: "trả lời rỗng", retryable: false };
        return { ...done, ok: true, text };
      }
      try {
        return { ...done, ok: true, text, json: JSON.parse(text) };
      } catch {
        return { ...done, ok: false, reason: "bad_output", detail: "JSON không hợp lệ", retryable: false };
      }
    }
  }
}
