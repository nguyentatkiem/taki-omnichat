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
}

export type ClaudeCallResult =
  | (CallBase & { ok: true; text: string; json?: unknown })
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
      ...(input.endUserKey ? { metadata: { user_id: createHash("sha256").update(`taki-omnichat:${input.endUserKey}`).digest("hex").slice(0, 32) } } : {}),
      ...(withRefusalFallback ? { betas: [FALLBACK_BETA], fallbacks: "default" as const } : {}),
    };
    return { body, masked };
  }

  async call(input: ClaudeCallInput): Promise<ClaudeCallResult> {
    const started = this.now();
    const base = (over: Partial<CallBase> = {}): CallBase => ({
      role: input.role, model: null, refusalFallback: false, outageFallback: false, usage: { ...ZERO_USAGE },
      costUsd: 0, priceKnown: true, latencyMs: this.now() - started, masked: emptyPiiCounts(), ...over,
    });
    if (!this.client) return { ...base(), ok: false, reason: "no_key", detail: `chưa đặt ${CLAUDE_API_KEY_ENV}`, retryable: false };

    const primary = this.models[input.role];
    // Haiku không có model dự phòng phía server khi từ chối → chỉ bật cho lượt soạn trả lời.
    const req = this.buildRequest(input, primary, input.role === "reply");
    if ("error" in req) return { ...base(), ok: false, reason: "bad_input", detail: req.error, retryable: false };

    const budget = input.budget ?? this.opts.budget;
    const hold = budget ? await budget.reserve(RESERVE_USD[input.role]) : null;
    if (budget && !hold) {
      return { ...base({ masked: req.masked }), ok: false, reason: "budget", detail: "vượt trần chi tiêu ngày", retryable: false };
    }

    const options = { timeout: TIMEOUT_MS[input.role], maxRetries: this.maxRetries, ...(input.signal ? { signal: input.signal } : {}) };
    let msg: BetaMessage | null = null;
    let outageFallback = false;
    let lastModel = primary;
    try {
      try {
        msg = await this.client.beta.messages.create(req.body, options);
      } catch (err) {
        if (!isOutageError(err) || this.models.outage === primary) throw err;
        // Model chính lỗi / quá tải → thử một lần trên model dự phòng (không kèm fallbacks: chuỗi dự phòng phía server
        // khác nhau theo model; Sonnet từ chối thì trả "refusal" như thường).
        const alt = this.buildRequest(input, this.models.outage, false);
        if ("error" in alt) throw err;
        outageFallback = true;
        lastModel = this.models.outage;
        msg = await this.client.beta.messages.create(alt.body, options);
      }
    } catch (err) {
      hold?.release(0);
      return {
        ...base({ model: lastModel, outageFallback, masked: req.masked }),
        ok: false, reason: "error", detail: errorCode(err), retryable: isOutageError(err),
      };
    }

    const entries = usageEntries(msg, lastModel, this.ttl);
    const cost = costUsd(entries);
    hold?.release(cost.usd);
    const refusalFallback = (msg.usage.iterations ?? []).some((i) => i.type === "fallback_message");
    const done = base({
      model: msg.model ?? lastModel, refusalFallback, outageFallback, usage: sumUsage(entries),
      costUsd: cost.usd, priceKnown: cost.allKnown, masked: req.masked,
    });

    // Kiểm stop_reason TRƯỚC khi đọc nội dung.
    if (msg.stop_reason === "refusal") {
      return { ...done, ok: false, reason: "refusal", detail: msg.stop_details?.category ?? "unknown", retryable: false };
    }
    if (msg.stop_reason === "max_tokens") return { ...done, ok: false, reason: "max_tokens", retryable: false };
    if (msg.stop_reason !== "end_turn" && msg.stop_reason !== "stop_sequence") {
      return { ...done, ok: false, reason: "bad_output", detail: `stop_reason=${msg.stop_reason}`, retryable: false };
    }

    const text = msg.content.filter((b) => b.type === "text").map((b) => (b as { text: string }).text).join("").trim();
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
