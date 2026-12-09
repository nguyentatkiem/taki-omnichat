/** Dữ liệu giả dùng chung cho test bộ AI (không phải code chạy thật). */
import { vi } from "vitest";
import { agentContextSchema, type AgentActionInput, type AgentContext, type AgentCustomerProfile, type AgentRunInput } from "@opc/channel-sdk/agent";
import type { CrmApi } from "./crm-client.ts";

export const NOW = new Date("2026-12-08T03:00:00.000Z"); // 10:00 giờ VN

export function ctx(over: { policy?: Partial<AgentContext["policy"]>; conversation?: Partial<AgentContext["conversation"]>; messages?: AgentContext["messages"]; openHandoff?: AgentContext["openHandoff"]; contact?: AgentContext["contact"]; channel?: Partial<AgentContext["channel"]> } = {}): AgentContext {
  const messages = over.messages ?? [
    { id: "m1", direction: "outbound", origin: "human", contentType: "text", text: "Chào anh, TAKI xin nghe", sentAt: "2026-12-07T09:00:00.000Z" },
    { id: "m2", direction: "inbound", origin: "contact", contentType: "text", text: "Khoá AI học phí bao nhiêu em? SĐT anh 0912 345 678", sentAt: "2026-12-08T02:59:00.000Z" },
  ];
  const lastIn = [...messages].reverse().find((m) => m.direction === "inbound");
  return agentContextSchema.parse({
    version: 1,
    generatedAt: NOW.toISOString(),
    conversation: { id: "conv-1", orgId: "org-1", channelType: "messenger", threadType: "direct", handledBy: null, lastMessageAt: NOW.toISOString(), ...over.conversation },
    channel: { accountId: "ca-1", label: "Messenger", status: "active", autonomyLevel: 0, draftOnly: false, windowHours: 24, windowOpen: true, windowExpiresAt: null, maxTextLength: 2000, ...over.channel },
    contact: over.contact === undefined
      ? { id: "ct-1", rootId: "ct-1", displayName: "Anh Minh", status: "Quan tâm", tags: ["vip"], leadScore: 10, assignedUserId: null, consentRevoked: false, identities: [], otherConversations: [{ id: "c-z", channelType: "zalo_personal", lastMessageAt: null }] }
      : over.contact,
    messages,
    lastInbound: lastIn ? { messageId: lastIn.id, sentAt: lastIn.sentAt } : null,
    policy: {
      enabled: true, shadowMode: true, activeHours: { from: "08:00", to: "21:00", timezone: "Asia/Ho_Chi_Minh" }, withinActiveHours: true,
      humanHoldMinutes: 30, handoffSlaMinutes: 15, handoffOrderVnd: null, dailyBudgetUsd: 5, bannedPhrases: [], brandVoice: "", intents: [], ...over.policy,
    },
    openHandoff: over.openHandoff ?? null,
  });
}

export const PROFILE: AgentCustomerProfile = {
  name: "Anh Minh", status: "Quan tâm", statusOptions: ["Hẹn tư vấn", "Đã chốt"], tags: ["vip"], tagOptions: ["vip", "khoá AI", "ceo"],
  assignee: "Chị Lan", phoneMasked: "0912***678", emailMasked: null, upcomingAppointments: [], pendingOrderDrafts: 0,
};

export function fakeCrm(c: AgentContext | Error) {
  const runs: AgentRunInput[] = [];
  /** Việc ghi đã làm thật (dryRun=false), theo thứ tự. */
  const actions: AgentActionInput[] = [];
  const crm: CrmApi & { runs: AgentRunInput[]; actions: AgentActionInput[] } = {
    runs,
    actions,
    context: vi.fn(async () => { if (c instanceof Error) throw c; return c; }),
    createRun: vi.fn(async (input: AgentRunInput) => {
      if (runs.some((r) => r.id === input.id)) return "duplicate" as const;
      runs.push(input);
      return "created" as const;
    }),
    spentOnDay: vi.fn(async () => 0),
    sendRun: vi.fn(async (runId: string) => ({ runId, status: "sent" as const, messageId: runId })),
    knowledge: vi.fn(async () => ({ mode: "empty" as const, chunks: [], hits: [], totalChars: 0 })),
    knowledgeSearch: vi.fn(async () => []),
    profile: vi.fn(async () => PROFILE),
    phones: vi.fn(async () => ["0912345678"]),
    action: vi.fn(async (input: AgentActionInput) => {
      const summary = `${input.tool}: ${JSON.stringify(input.input)}`;
      if (actions.some((a) => a.agentRunId === input.agentRunId && a.tool === input.tool)) return { actionId: "a-dup", status: "duplicate" as const, summary };
      if (input.dryRun) return { actionId: null, status: "valid" as const, summary };
      actions.push(input);
      const status = input.shadow ? "shadow" as const : input.tool === "draft_order" ? "proposed" as const : "done" as const;
      return { actionId: `a-${actions.length}`, status, summary };
    }),
    handoff: vi.fn(async () => ({ handoffId: "00000000-0000-4000-8000-0000000000f1", status: "created" as const, toUserId: "u-1", slaDueAt: "2026-12-08T03:15:00.000Z" })),
  };
  return crm;
}

