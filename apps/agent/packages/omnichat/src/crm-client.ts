/**
 * crm-client.ts — gọi API nội bộ của ZL CRM cho bộ AI (ADR 0004). Chỉ 127.0.0.1 + token nội bộ.
 * Ngữ cảnh được kiểm bằng schema gốc ở channel-sdk: ZL CRM trả sai hợp đồng → lỗi rõ ràng, không đoán.
 * Bước 9: công cụ cho AI — hồ sơ khách, SĐT để tra đơn, tìm tri thức, việc ghi (POST /actions, ADR 0011).
 */
import {
  AGENT_ACTION_STATUSES, AGENT_HANDOFF_STATUSES, AGENT_SEND_STATUSES, agentKnowledgeSchema, parseAgentContext, parseAgentCustomerProfile, parseAgentKnowledge,
  type AgentActionInput, type AgentActionResult, type AgentContext, type AgentCustomerProfile, type AgentHandoffInput, type AgentHandoffResult,
  type AgentKnowledge, type AgentRunInput, type AgentSendResult,
} from "@opc/channel-sdk/agent";

export type KnowledgeChunk = AgentKnowledge["chunks"][number];

export class CrmError extends Error {
  /** Lời báo lỗi của ZL CRM (không kèm đường dẫn) — đưa lại cho model khi công cụ bị từ chối. */
  readonly detail: string;
  constructor(readonly status: number, message: string, readonly retryable: boolean, detail?: string) {
    super(message);
    this.detail = detail ?? message;
    this.name = "CrmError";
  }
}

export interface CrmApi {
  context(conversationId: string): Promise<AgentContext>;
  createRun(input: AgentRunInput): Promise<"created" | "duplicate">;
  spentOnDay(orgId: string, day: string): Promise<number>;
  /** Bước 6: xin ZL CRM tự gửi một lượt (ZL CRM kiểm lại; không đủ điều kiện → tự đưa về thanh nháp). */
  sendRun(runId: string): Promise<AgentSendResult>;
  /** Bước 7: chuyển hội thoại cho người (Handoff + giao người + handledBy=human). Gọi lại cùng lượt → duplicate. */
  handoff(input: AgentHandoffInput): Promise<AgentHandoffResult>;
  /** Bước 8: kho tri thức cho lượt — nguyên kho nếu nhỏ, không thì đoạn tìm thấy theo câu khách. */
  knowledge(orgId: string, q: string): Promise<AgentKnowledge>;
  /** Bước 9 — công cụ "tìm tri thức": tối đa 5 đoạn. */
  knowledgeSearch(orgId: string, q: string): Promise<KnowledgeChunk[]>;
  /** Bước 9 — công cụ "xem hồ sơ khách" (SĐT / email dạng che). */
  profile(conversationId: string): Promise<AgentCustomerProfile>;
  /** Bước 9 — SĐT khách để tra đơn Pancake. KHÔNG đưa cho model, không ghi log. */
  phones(conversationId: string): Promise<string[]>;
  /** Bước 9 — việc ghi của AI: dryRun = chỉ kiểm; thật = làm (hoặc ghi bóng khi chạy bóng). 422 = bị từ chối. */
  action(input: AgentActionInput): Promise<AgentActionResult>;
}

export interface CrmClientOptions {
  baseUrl: string;
  token: string;
  fetch?: typeof fetch;
  timeoutMs?: number;
}

export function createCrmClient(opts: CrmClientOptions): CrmApi {
  const f = opts.fetch ?? fetch;
  const base = opts.baseUrl.replace(/\/+$/, "");
  async function call(method: "GET" | "POST", path: string, body?: unknown, timeoutMs?: number): Promise<{ status: number; json: unknown }> {
    let res: Response;
    try {
      res = await f(`${base}${path}`, {
        method,
        headers: { "x-opc-internal-token": opts.token, ...(body !== undefined ? { "content-type": "application/json" } : {}) },
        ...(body !== undefined ? { body: JSON.stringify(body) } : {}),
        signal: AbortSignal.timeout(timeoutMs ?? opts.timeoutMs ?? 15_000),
      });
    } catch (err) {
      throw new CrmError(0, `Không gọi được ZL CRM: ${(err as Error).name}`, true);
    }
    const json = await res.json().catch(() => null);
    if (res.ok) return { status: res.status, json };
    const msg = (json as { error?: string } | null)?.error ?? `HTTP ${res.status}`;
    // 400/409/422 = dữ liệu sai (không thử lại) · 401/403 = cấu hình sai · 404 = không có · 503/5xx = thử lại
    throw new CrmError(res.status, `ZL CRM ${method} ${path.split("?")[0]}: ${msg}`, res.status >= 500 || res.status === 429, String(msg).slice(0, 300));
  }
  return {
    async context(conversationId) {
      const { json } = await call("GET", `/api/internal/agent/context/${encodeURIComponent(conversationId)}`);
      const r = parseAgentContext(json);
      if (!r.ok) throw new CrmError(502, `Ngữ cảnh sai hợp đồng: ${r.error}`, false);
      return r.value;
    },
    async createRun(input) {
      const { json } = await call("POST", "/api/internal/agent/runs", input);
      return (json as { status?: string } | null)?.status === "duplicate" ? "duplicate" : "created";
    },
    async spentOnDay(orgId, day) {
      const { json } = await call("GET", `/api/internal/agent/spend?orgId=${encodeURIComponent(orgId)}&day=${encodeURIComponent(day)}`);
      const v = Number((json as { costUsd?: unknown } | null)?.costUsd);
      return Number.isFinite(v) ? v : 0;
    },
    async sendRun(runId) {
      // Gửi qua Gateway mất tới 20 giây → chờ lâu hơn. Hết giờ thì thử lại an toàn: ZL CRM giành quyền gửi theo trạng thái lượt.
      const { json } = await call("POST", `/api/internal/agent/runs/${encodeURIComponent(runId)}/send`, {}, 45_000);
      const r = json as Partial<AgentSendResult> | null;
      if (!r || !(AGENT_SEND_STATUSES as readonly unknown[]).includes(r.status)) throw new CrmError(502, "Kết quả tự gửi sai hợp đồng", false);
      return { runId, status: r.status!, ...(r.reason ? { reason: r.reason } : {}), ...(r.messageId ? { messageId: r.messageId } : {}) };
    },
    async handoff(input) {
      const { json } = await call("POST", "/api/internal/agent/handoff", input);
      const r = json as Partial<AgentHandoffResult> | null;
      if (!r || typeof r.handoffId !== "string" || !(AGENT_HANDOFF_STATUSES as readonly unknown[]).includes(r.status)) {
        throw new CrmError(502, "Kết quả chuyển người sai hợp đồng", false);
      }
      return { handoffId: r.handoffId, status: r.status!, toUserId: r.toUserId ?? null, slaDueAt: String(r.slaDueAt ?? "") };
    },
    async knowledge(orgId, q) {
      const { json } = await call("GET", `/api/internal/agent/knowledge?orgId=${encodeURIComponent(orgId)}&q=${encodeURIComponent(q.slice(0, 1000))}`);
      const r = parseAgentKnowledge(json);
      if (!r.ok) throw new CrmError(502, `Kho tri thức sai hợp đồng: ${r.error}`, false);
      return r.value;
    },
    async knowledgeSearch(orgId, q) {
      const { json } = await call("GET", `/api/internal/agent/knowledge/search?orgId=${encodeURIComponent(orgId)}&q=${encodeURIComponent(q.slice(0, 500))}`);
      const r = agentKnowledgeSchema.shape.chunks.safeParse((json as { results?: unknown } | null)?.results);
      if (!r.success) throw new CrmError(502, "Kết quả tìm tri thức sai hợp đồng", false);
      return r.data.slice(0, 5);
    },
    async profile(conversationId) {
      const { json } = await call("GET", `/api/internal/agent/tools/profile/${encodeURIComponent(conversationId)}`);
      const r = parseAgentCustomerProfile(json);
      if (!r.ok) throw new CrmError(502, `Hồ sơ khách sai hợp đồng: ${r.error}`, false);
      return r.value;
    },
    async phones(conversationId) {
      const { json } = await call("GET", `/api/internal/agent/tools/phones/${encodeURIComponent(conversationId)}`);
      const list = (json as { phones?: unknown } | null)?.phones;
      if (!Array.isArray(list)) throw new CrmError(502, "Danh sách SĐT sai hợp đồng", false);
      return list.filter((p): p is string => typeof p === "string" && /^\d{9,15}$/.test(p)).slice(0, 5);
    },
    async action(input) {
      const { json } = await call("POST", "/api/internal/agent/actions", input);
      const r = json as Partial<AgentActionResult> | null;
      if (!r || !(AGENT_ACTION_STATUSES as readonly unknown[]).includes(r.status) || typeof r.summary !== "string") {
        throw new CrmError(502, "Kết quả việc của AI sai hợp đồng", false);
      }
      return { actionId: typeof r.actionId === "string" ? r.actionId : null, status: r.status!, summary: r.summary };
    },
  };
}
