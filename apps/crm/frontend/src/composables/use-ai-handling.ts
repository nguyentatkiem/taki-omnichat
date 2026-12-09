/**
 * use-ai-handling.ts — TAKI OmniChat GĐ3 bước 10 (ADR 0012): giao diện chat AI.
 *
 * - Số đếm 3 tab "AI đang xử lý · Cần người · Xong" (GET /conversations/handling-counts).
 * - Trạng thái AI của hội thoại đang mở + đổi người lo: tắt AI · Trả lại cho AI · Xong (POST /conversations/:id/handling).
 * - Chi tiết lượt AI cho ngăn "Vì sao AI trả lời vậy" + "Báo AI trả lời sai".
 * - Một socket dùng chung nghe sự kiện AI (chuyển người, lượt AI, nháp, đổi người lo) để làm mới danh sách / đầu khung.
 */
import { ref } from 'vue';
import { io, type Socket } from 'socket.io-client';
import { api } from '@/api';
import { useAuthStore } from '@/stores/auth';
import type { AiRowState } from '@/composables/use-chat';

export type HandlingMode = 'ai' | 'human' | 'done';

export interface HandlingCounts {
  ai: number; human: number; done: number; handoffs: number; overdue: number;
  /** Tổ chức đã cài bộ AI — chưa cài thì không hiện 3 tab (màn chat như cũ). */
  configured: boolean;
  aiEnabled: boolean;
}

export interface OpenHandoff {
  id: string;
  reason: string;
  reasonText: string;
  summary: string;
  slaDueAt: string;
  createdAt: string;
  acceptedAt: string | null;
  toUserId: string | null;
  toUserName: string | null;
  agentRunId: string | null;
  mine: boolean;
  overdue: boolean;
}

export interface ConversationAi {
  conversationId: string;
  handledBy: string | null;
  tab: HandlingMode;
  ai: { enabled: boolean; shadow: boolean };
  state: AiRowState | null;
  handoff: OpenHandoff | null;
}

export interface AgentRunDetail {
  id: string;
  conversationId: string;
  createdAt: string;
  agent: string;
  skills: string[];
  intent: string | null;
  intentText: string | null;
  confidence: number | null;
  status: string;
  statusText: string;
  model: string | null;
  tokens: number | null;
  latencyMs: number | null;
  costUsd: number | null;
  text: string | null;
  steps: Record<'classify' | 'knowledge' | 'compose' | 'guard', { done: boolean; text: string }>;
  sources: Array<{ docId: string; title: string }>;
  checks: Array<{ rule: string; action: string; label: string; detail: string }>;
  /** Danh sách kiểm duyệt (ảnh B4); [] nếu lượt chưa qua lớp kiểm tra. */
  checklist?: Array<{ key: string; label: string; state: 'ok' | 'fixed' | 'fail'; detail: string }>;
  deliveryReasons: string[];
  tools: Array<{ name: string; label: string; status: string; statusText: string; detail: string; ok: boolean }>;
  rationale: string;
  reviewedBy: string | null;
  reviewedAt: string | null;
}

/** Sự kiện socket liên quan AI — có cái nào là danh sách / số đếm / đầu khung cần làm mới. */
export const AI_EVENTS = ['conversation:handling', 'handoff:new', 'handoff:updated', 'handoff:overdue', 'agent:run', 'autoreply:draft', 'agent:action', 'agent:settings'] as const;
export type AiEvent = (typeof AI_EVENTS)[number];
type Listener = (event: AiEvent, payload: { conversationId?: string } & Record<string, unknown>) => void;

let socket: Socket | null = null;
const listeners = new Set<Listener>();

function ensureSocket(orgId: string | undefined) {
  if (socket) return;
  socket = io({ transports: ['websocket', 'polling'] });
  const join = () => { if (orgId) socket?.emit('org:join', { orgId }); };
  socket.on('connect', join);
  if (socket.connected) join();
  for (const ev of AI_EVENTS) socket.on(ev, (p: Record<string, unknown>) => listeners.forEach((fn) => fn(ev, p ?? {})));
}

/** Nghe sự kiện AI. Trả hàm huỷ. */
export function onAiEvent(fn: Listener): () => void {
  ensureSocket(useAuthStore().user?.orgId);
  listeners.add(fn);
  return () => { listeners.delete(fn); };
}

const counts = ref<HandlingCounts | null>(null);

/** Giờ hiện tại dùng chung, nhảy mỗi 30 giây — đếm ngược "còn X phút" trên các dòng. */
const now = ref(Date.now());
let ticker: ReturnType<typeof setInterval> | null = null;
function ensureTicker() {
  if (ticker || typeof window === 'undefined') return;
  ticker = setInterval(() => { now.value = Date.now(); }, 30_000);
}

/** "còn 12 phút" / "quá hạn 5 phút" / "còn 1 giờ 5 phút". */
export function slaText(slaDueAt: string | undefined | null, at: number): { text: string; overdue: boolean } | null {
  if (!slaDueAt) return null;
  const diff = Date.parse(slaDueAt) - at;
  if (!Number.isFinite(diff)) return null;
  const min = Math.max(0, Math.round(Math.abs(diff) / 60_000));
  const span = min >= 60 ? `${Math.floor(min / 60)} giờ${min % 60 ? ` ${min % 60} phút` : ''}` : `${min || 1} phút`;
  return diff >= 0 ? { text: `còn ${span}`, overdue: false } : { text: `quá hạn ${span}`, overdue: true };
}

export function useAiHandling() {
  ensureTicker();

  async function fetchCounts(params: Record<string, string | undefined>) {
    try {
      const { data } = await api.get('/conversations/handling-counts', { params });
      counts.value = data as HandlingCounts;
    } catch {
      /* số đếm là phụ — lỗi thì giữ số cũ */
    }
  }

  async function fetchConversationAi(id: string): Promise<ConversationAi | null> {
    try {
      const { data } = await api.get(`/conversations/${id}/ai`);
      return data as ConversationAi;
    } catch {
      return null;
    }
  }

  async function setHandling(id: string, mode: HandlingMode) {
    const { data } = await api.post(`/conversations/${id}/handling`, { mode });
    return data as { conversationId: string; handledBy: HandlingMode; handoffResolved: boolean };
  }

  async function acceptHandoff(id: string) {
    const { data } = await api.post(`/handoffs/${id}/accept`, {});
    return data;
  }

  async function fetchRun(id: string): Promise<AgentRunDetail> {
    const { data } = await api.get(`/agent-runs/${id}`);
    return data as AgentRunDetail;
  }

  async function flagRun(id: string, note: string) {
    const { data } = await api.post(`/agent-runs/${id}/flag`, { note });
    return data;
  }

  async function assignHandoff(id: string, userId: string) {
    const { data } = await api.post(`/handoffs/${id}/assign`, { userId });
    return data;
  }

  return { counts, now, fetchCounts, fetchConversationAi, setHandling, acceptHandoff, assignHandoff, fetchRun, flagRun };
}

/** Tóm tắt chuyển người → { summary, tip }: các dòng bắt đầu bằng "Gợi ý" (có hoặc không dấu hai chấm) là gợi ý xử lý. Thuần. */
export function splitHandoffSummary(text: string): { summary: string; tip: string } {
  const sum: string[] = [];
  const tip: string[] = [];
  for (const line of text.split(/\r?\n/)) {
    const m = /^\s*(?:[-•*]\s*)?gợi ý(?:\s+xử lý)?\s*[:：-]?\s*(.*)$/iu.exec(line);
    if (m) { if (m[1].trim()) tip.push(m[1].trim()); } else sum.push(line);
  }
  return { summary: sum.join('\n').trim(), tip: tip.join('\n').trim() };
}

/** Lỗi API → câu tiếng Việt. */
export function apiErrorText(err: unknown, fallback: string): string {
  return (err as { response?: { data?: { error?: string } } })?.response?.data?.error || fallback;
}
