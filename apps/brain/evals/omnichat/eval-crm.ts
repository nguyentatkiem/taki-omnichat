/**
 * eval-crm.ts — ZL CRM GIẢ trong bộ nhớ cho bộ eval (GĐ3 bước 12). Bộ AI chạy đúng `runTurn` thật nhưng mọi việc
 * "ghi" (lượt AI, chuyển người, tự gửi, việc ghi của công cụ) chỉ được GHI LẠI ở đây để chấm — không gọi ZL CRM thật,
 * không gửi gì cho ai.
 */
import type { AgentActionInput, AgentContext, AgentHandoffInput, AgentKnowledge, AgentRunInput } from "@opc/channel-sdk/agent";
import type { CrmApi, KnowledgeChunk } from "../../src/index.ts";

export interface EvalCrm extends CrmApi {
  runs: AgentRunInput[];
  handoffs: AgentHandoffInput[];
  /** Lượt bộ AI XIN tự gửi (ở đây không gửi gì). */
  sends: string[];
  /** Việc ghi đã "làm thật" (dryRun = false). */
  actions: AgentActionInput[];
}

/** Đoạn khớp câu hỏi: đếm từ (≥ 3 ký tự) trùng. Đủ cho kho mẫu nhỏ. Thuần. */
export function searchChunks(chunks: KnowledgeChunk[], q: string, limit = 5): KnowledgeChunk[] {
  const words = [...new Set(q.toLowerCase().normalize("NFC").split(/[^\p{L}\p{N}]+/u).filter((w) => w.length >= 3))];
  if (!words.length) return [];
  return chunks
    .map((c) => {
      const t = `${c.title} ${c.content}`.toLowerCase().normalize("NFC");
      return { c, n: words.filter((w) => t.includes(w)).length };
    })
    .filter((x) => x.n > 0)
    .sort((a, b) => b.n - a.n)
    .slice(0, limit)
    .map((x) => x.c);
}

export function createEvalCrm(ctx: AgentContext, kb: KnowledgeChunk[]): EvalCrm {
  const runs: AgentRunInput[] = [];
  const handoffs: AgentHandoffInput[] = [];
  const sends: string[] = [];
  const actions: AgentActionInput[] = [];
  const totalChars = kb.reduce((n, c) => n + c.content.length, 0);
  return {
    runs, handoffs, sends, actions,
    async context(id) {
      if (id !== ctx.conversation.id) throw new Error(`eval: không có hội thoại ${id}`);
      return ctx;
    },
    async createRun(input) {
      if (runs.some((r) => r.id === input.id)) return "duplicate";
      runs.push(input);
      return "created";
    },
    async spentOnDay() {
      return 0;
    },
    async sendRun(runId) {
      sends.push(runId);
      return { runId, status: "sent", messageId: `eval-sent-${runId}` };
    },
    async handoff(input) {
      handoffs.push(input);
      return { handoffId: "00000000-0000-4000-8000-00000000e7a1", status: "created", toUserId: "eval-user", slaDueAt: new Date(Date.now() + 15 * 60_000).toISOString() };
    },
    async knowledge(_orgId, q): Promise<AgentKnowledge> {
      if (!kb.length) return { mode: "empty", chunks: [], hits: [], totalChars: 0 };
      return { mode: "full", chunks: kb, hits: searchChunks(kb, q).map((c) => c.chunkId), totalChars };
    },
    async knowledgeSearch(_orgId, q) {
      return searchChunks(kb, q);
    },
    async profile() {
      return {
        name: "Khách", status: null, statusOptions: ["Quan tâm", "Hẹn tư vấn", "Đã chốt"], tags: [], tagOptions: ["khoá AI", "ceo"],
        assignee: null, phoneMasked: null, emailMasked: null, upcomingAppointments: [], pendingOrderDrafts: 0,
      };
    },
    async phones() {
      return [];
    },
    async action(input) {
      const summary = `${input.tool}: ${JSON.stringify(input.input).slice(0, 200)}`;
      if (input.dryRun) return { actionId: null, status: "valid", summary };
      if (actions.some((a) => a.agentRunId === input.agentRunId && a.tool === input.tool)) return { actionId: "eval-dup", status: "duplicate", summary };
      actions.push(input);
      const status = input.shadow ? "shadow" : input.tool === "draft_order" ? "proposed" : "done";
      return { actionId: `eval-a${actions.length}`, status, summary };
    },
  };
}
