/**
 * use-ai-assistant.ts — TAKI OmniChat GĐ3 bước 11: gọi API cột "Trợ lý AI" (ADR 0013).
 * Mọi kết quả chỉ nhân viên thấy; đơn / lịch là NHÁP — nhân viên sửa rồi tự bấm lưu.
 */
import { api } from '@/api';

export type AssistTask = 'summary' | 'next_step' | 'translate' | 'draft_order' | 'draft_appointment';
export type AssistLang = 'vi' | 'en' | 'zh' | 'ko' | 'ja' | 'th';
export const ASSIST_LANGS: { id: AssistLang; label: string }[] = [
  { id: 'vi', label: 'Tiếng Việt' }, { id: 'en', label: 'Tiếng Anh' }, { id: 'zh', label: 'Tiếng Trung' },
  { id: 'ko', label: 'Tiếng Hàn' }, { id: 'ja', label: 'Tiếng Nhật' }, { id: 'th', label: 'Tiếng Thái' },
];
export const APPOINTMENT_TYPE_VI: Record<string, string> = { call: 'Gọi điện', meeting: 'Gặp trực tiếp', message: 'Nhắn tin', follow_up: 'Chăm sóc lại' };

export interface OrderItem { name: string; quantity: number; unitPriceVnd: number | null }
export interface AssistOrder { items: OrderItem[]; note: string }
export interface AssistAppointment { date: string | null; time: string | null; type: 'call' | 'meeting' | 'message' | 'follow_up'; title: string; note: string }
interface Cost { model: string | null; inputTokens: number; outputTokens: number; costUsd: number; latencyMs: number }
export type AssistResult = { runId: string | null } & Cost & (
  | { ok: true; task: AssistTask; text: string; reply: string | null; order: AssistOrder | null; appointment: AssistAppointment | null }
  | { ok: false; task: AssistTask; reason: string; message: string }
);

export interface AgentActionRow {
  id: string; conversationId: string; agentRunId: string; tool: string; input: Record<string, unknown>; result: Record<string, unknown>;
  status: 'done' | 'proposed' | 'confirmed' | 'dismissed' | 'shadow'; summary: string; decidedBy: string | null; decidedAt: string | null; createdAt: string;
}
export interface HandoffCandidate { id: string; name: string; role: string; me: boolean }

export function useAiAssistant() {
  return {
    async run(conversationId: string, task: AssistTask, opts: { text?: string; targetLang?: AssistLang } = {}): Promise<AssistResult> {
      const { data } = await api.post(`/conversations/${conversationId}/assist`, { task, ...opts }, { timeout: 90_000 });
      return data as AssistResult;
    },
    async saveOrder(conversationId: string, runId: string, order: AssistOrder) {
      const { data } = await api.post(`/conversations/${conversationId}/assist/order-draft`, { runId, ...order });
      return data as { actionId: string | null; status: string; summary: string };
    },
    async saveAppointment(conversationId: string, runId: string, a: AssistAppointment) {
      const { data } = await api.post(`/conversations/${conversationId}/assist/appointment`, { runId, ...a });
      return data as { actionId: string | null; status: string; summary: string };
    },
    async candidates(conversationId: string): Promise<HandoffCandidate[]> {
      const { data } = await api.get(`/conversations/${conversationId}/handoff-candidates`);
      return (data as { users: HandoffCandidate[] }).users;
    },
    async handoff(conversationId: string, toUserId: string, note: string) {
      const { data } = await api.post(`/conversations/${conversationId}/handoff`, { toUserId, note });
      return data as { handoffId: string; status: 'created' | 'reassigned'; toUserId: string; toUserName: string };
    },
    async actions(conversationId: string): Promise<AgentActionRow[]> {
      const { data } = await api.get('/agent-actions', { params: { conversationId } });
      return (data as { actions: AgentActionRow[] }).actions;
    },
    async decide(actionId: string, decision: 'confirm' | 'dismiss') {
      const { data } = await api.post(`/agent-actions/${actionId}/${decision}`);
      return data;
    },
  };
}
