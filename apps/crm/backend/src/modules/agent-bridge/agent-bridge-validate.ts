/**
 * agent-bridge-validate.ts — TAKI OmniChat GĐ3 bước 1 (+ bước 2: chính sách, chuyển người, cột lượt mới). Phần THUẦN của cầu nối bộ AI ↔ ZL CRM
 * (không I/O, không Prisma): dựng ngữ cảnh từ các dòng DB + kiểm dữ liệu một lượt AI gửi về.
 *
 * Hợp đồng gốc (zod) ở opc/packages/channel-sdk/src/agent.ts; ZL CRM không dùng zod nên kiểm tay.
 * Test hợp đồng opc/packages/channel-sdk/src/crm-agent-contract.test.ts chạy hàm ở đây qua schema gốc.
 * Xem docs/adr/0004-agent-runtime-contract.md.
 */
import type { ChannelType, MessageOrigin, NormalizedContentType } from '../channels/channel-contract.js';
import { buildAgentPolicy, type AgentPolicy } from './agent-policy.js';

export const AGENT_CONTEXT_VERSION = 1;
export const AGENT_CONTEXT_MESSAGES = 30;

const CHANNEL_TYPES: readonly ChannelType[] = [
  'zalo_personal', 'zalo_oa', 'messenger', 'instagram', 'whatsapp',
  'telegram', 'email', 'webchat', 'tiktok_shop', 'shopee', 'lazada',
];
const CONTENT: Record<string, NormalizedContentType> = {
  text: 'text', link: 'text', image: 'image', video: 'video', voice: 'audio', audio: 'audio', file: 'file',
  sticker: 'sticker', gif: 'image', location: 'location', order: 'order', system: 'system',
};
const ORIGINS: readonly MessageOrigin[] = ['contact', 'human', 'ai', 'automation'];
const HANDLED: readonly string[] = ['ai', 'human', 'done'];

const CHANNEL_LABEL: Record<string, string> = {
  zalo_personal: 'Zalo', zalo_oa: 'Zalo OA', webchat: 'Chat web', messenger: 'Messenger', instagram: 'Instagram',
  whatsapp: 'WhatsApp', telegram: 'Telegram', email: 'Email', tiktok_shop: 'TikTok Shop', shopee: 'Shopee', lazada: 'Lazada',
};

/** Kênh của hội thoại. Hội thoại Zalo cũ chưa có channel_type → zalo_personal (giống relay Zalo). */
export function channelOf(convChannelType: string | null, accountType: string | null | undefined): ChannelType {
  const c = convChannelType ?? accountType ?? 'zalo_personal';
  return (CHANNEL_TYPES as readonly string[]).includes(c) ? (c as ChannelType) : 'zalo_personal';
}

// ── Dòng DB đầu vào (chỉ các cột cần) ──

export interface ConvRow {
  id: string;
  orgId: string;
  threadType: string;
  channelType: string | null;
  lastMessageAt: Date | null;
  handledBy?: string | null;
  channelAccount: { id: string; type: string; status: string; autonomyLevel: number } | null;
}

export interface MsgRow {
  id: string;
  senderType: string;
  senderName: string | null;
  content: string | null;
  contentType: string;
  sentAt: Date;
  origin: string | null;
  sentVia: string;
  agentRunId: string | null;
  isDeleted: boolean;
}

export interface ContactRow {
  id: string;
  fullName: string | null;
  crmName: string | null;
  status: string | null;
  statusName: string | null;
  tags: unknown;
  leadScore: number;
  assignedUserId: string | null;
  consentStatus: string;
}

export interface FamilyRow {
  /** Hồ sơ gốc (cha) của khách trong hội thoại — chính nó nếu không có cha. */
  root: ContactRow;
  /** Hồ sơ của hội thoại này (có thể là con). */
  contactId: string;
  identities: Array<{ channelType: string; displayName: string | null; verified: boolean }>;
  otherConversations: Array<{ id: string; channelType: string | null; accountType: string | null; lastMessageAt: Date | null }>;
}

export interface ChannelLimits {
  windowHours: number | null;
  maxTextLength: number;
}

// ── Ngữ cảnh (khớp agentContextSchema) ──

export interface AgentContextMessage {
  id: string;
  direction: 'inbound' | 'outbound';
  origin: MessageOrigin;
  senderName?: string;
  contentType: NormalizedContentType;
  text?: string;
  sentAt: string;
  agentRunId?: string;
}

export interface AgentContext {
  version: 1;
  generatedAt: string;
  conversation: {
    id: string; orgId: string; channelType: ChannelType; threadType: 'direct' | 'group';
    handledBy: 'ai' | 'human' | 'done' | null; lastMessageAt: string | null;
  };
  channel: {
    accountId: string | null; label: string; status: string | null; autonomyLevel: number; draftOnly: boolean;
    windowHours: number | null; windowOpen: boolean | null; windowExpiresAt: string | null; maxTextLength: number;
  };
  contact: {
    id: string; rootId: string; displayName: string | null; status: string | null; tags: string[]; leadScore: number;
    assignedUserId: string | null; consentRevoked: boolean;
    identities: Array<{ channelType: string; displayName: string | null; verified: boolean }>;
    otherConversations: Array<{ id: string; channelType: ChannelType; lastMessageAt: string | null }>;
  } | null;
  messages: AgentContextMessage[];
  lastInbound: { messageId: string; sentAt: string } | null;
  policy: AgentPolicy;
  openHandoff: { id: string; reason: string; createdAt: string } | null;
}

export interface ContextExtras {
  /** Không truyền → mặc định an toàn (AI tắt, chạy bóng). */
  policy?: AgentPolicy;
  openHandoff?: { id: string; reason: string; createdAt: Date } | null;
}

/** Nguồn gốc tin: cột origin (GĐ1+) hoặc suy ra cho tin Zalo cũ. */
export function originOf(m: Pick<MsgRow, 'origin' | 'senderType' | 'sentVia'>): MessageOrigin {
  if (m.origin && (ORIGINS as readonly string[]).includes(m.origin)) return m.origin as MessageOrigin;
  if (m.senderType === 'contact') return 'contact';
  return m.sentVia === 'automation' ? 'automation' : 'human';
}

/** Chữ của tin: tin chữ nguyên văn; ảnh/tệp lưu JSON { href, title } → lấy title (KHÔNG lộ đường dẫn tệp). */
export function textOf(m: Pick<MsgRow, 'content' | 'contentType'>): string | undefined {
  if (!m.content) return undefined;
  if (m.contentType === 'text' || m.contentType === 'link') return m.content;
  try {
    const parsed = JSON.parse(m.content) as { title?: unknown; description?: unknown };
    for (const v of [parsed.title, parsed.description]) if (typeof v === 'string' && v.trim()) return v;
    return undefined;
  } catch {
    return /^https?:\/\//i.test(m.content) ? undefined : m.content;
  }
}

function tagsOf(v: unknown): string[] {
  if (!Array.isArray(v)) return [];
  // "auto:…" là tag máy tự gắn — vẫn đưa vào (AI dùng được), chỉ bỏ giá trị không phải chuỗi.
  return v.filter((t): t is string => typeof t === 'string' && t.length > 0).slice(0, 50);
}

/**
 * Dựng ngữ cảnh. Thuần — có test.
 *   messages: tin của hội thoại, MỚI → CŨ (như truy vấn orderBy desc), tối đa vài chục dòng; tin đã thu hồi bị bỏ.
 */
export function buildAgentContext(
  conv: ConvRow,
  messages: MsgRow[],
  family: FamilyRow | null,
  limits: ChannelLimits,
  now: Date,
  extras: ContextExtras = {},
): AgentContext {
  const channelType = channelOf(conv.channelType, conv.channelAccount?.type);
  const acc = conv.channelAccount;
  const kept = messages.filter((m) => !m.isDeleted).slice(0, AGENT_CONTEXT_MESSAGES).reverse();
  const ctxMessages: AgentContextMessage[] = kept.map((m) => {
    const text = textOf(m);
    return {
      id: m.id,
      direction: m.senderType === 'contact' ? 'inbound' : 'outbound',
      origin: originOf(m),
      ...(m.senderName ? { senderName: m.senderName } : {}),
      contentType: CONTENT[m.contentType] ?? 'text',
      ...(text !== undefined ? { text } : {}),
      sentAt: m.sentAt.toISOString(),
      ...(m.agentRunId ? { agentRunId: m.agentRunId } : {}),
    };
  });

  // Tin khách cuối — tính trên mọi tin đã đọc (kể cả cũ hơn 30 tin đã giữ), bỏ tin thu hồi.
  const lastIn = messages.find((m) => !m.isDeleted && m.senderType === 'contact') ?? null;
  const windowHours = limits.windowHours;
  let windowOpen: boolean | null = null;
  let windowExpiresAt: string | null = null;
  if (windowHours) {
    if (lastIn) {
      const exp = lastIn.sentAt.getTime() + windowHours * 3_600_000;
      windowExpiresAt = new Date(exp).toISOString();
      windowOpen = now.getTime() < exp;
    } else {
      windowOpen = false;
    }
  }

  const level = Math.min(2, Math.max(0, Math.trunc(acc?.autonomyLevel ?? 0)));
  const handledBy = conv.handledBy && HANDLED.includes(conv.handledBy) ? (conv.handledBy as 'ai' | 'human' | 'done') : null;

  let contact: AgentContext['contact'] = null;
  if (family) {
    const r = family.root;
    contact = {
      id: family.contactId,
      rootId: r.id,
      displayName: r.crmName || r.fullName || null,
      status: r.statusName ?? r.status ?? null,
      tags: tagsOf(r.tags),
      leadScore: r.leadScore,
      assignedUserId: r.assignedUserId,
      consentRevoked: r.consentStatus === 'revoked',
      identities: family.identities.map((i) => ({ channelType: i.channelType, displayName: i.displayName, verified: i.verified })),
      otherConversations: family.otherConversations
        .filter((c) => c.id !== conv.id)
        .map((c) => ({ id: c.id, channelType: channelOf(c.channelType, c.accountType), lastMessageAt: c.lastMessageAt?.toISOString() ?? null })),
    };
  }

  return {
    version: AGENT_CONTEXT_VERSION,
    generatedAt: now.toISOString(),
    conversation: {
      id: conv.id,
      orgId: conv.orgId,
      channelType,
      threadType: conv.threadType === 'group' ? 'group' : 'direct',
      handledBy,
      lastMessageAt: conv.lastMessageAt?.toISOString() ?? null,
    },
    channel: {
      accountId: acc?.id ?? null,
      label: CHANNEL_LABEL[channelType] ?? channelType,
      status: acc?.status ?? null,
      autonomyLevel: level,
      // Luật cứng 1.5: Zalo cá nhân — AI chỉ soạn nháp, không bao giờ tự gửi (nhóm Zalo vẫn do AI nhóm cũ lo).
      draftOnly: channelType === 'zalo_personal',
      windowHours,
      windowOpen,
      windowExpiresAt,
      maxTextLength: limits.maxTextLength,
    },
    contact,
    messages: ctxMessages,
    lastInbound: lastIn ? { messageId: lastIn.id, sentAt: lastIn.sentAt.toISOString() } : null,
    policy: extras.policy ?? buildAgentPolicy(null, [], now),
    openHandoff: extras.openHandoff
      ? { id: extras.openHandoff.id, reason: extras.openHandoff.reason, createdAt: extras.openHandoff.createdAt.toISOString() }
      : null,
  };
}

// ── Kiểm một lượt AI gửi về (khớp agentRunInputSchema) ──

export const AGENT_RUN_CREATE_STATUSES = ['drafted', 'blocked', 'handoff', 'skipped'] as const;
export type AgentRunCreateStatus = (typeof AGENT_RUN_CREATE_STATUSES)[number];

export interface AgentRunInput {
  id: string;
  conversationId: string;
  messageId?: string;
  agent: string;
  intent?: string;
  confidence?: number;
  model?: string;
  promptTokens?: number;
  completionTokens?: number;
  toolsCalled: Array<{ name: string; ok: boolean }>;
  draftText?: string;
  status: AgentRunCreateStatus;
  guardrailHits: Array<{ rule: string; action: 'allow' | 'rewrite' | 'block'; detail?: string }>;
  sources: Array<{ docId: string; chunkId?: string; title?: string }>;
  latencyMs?: number;
  costUsd?: number;
  shadow: boolean;
  /** Bước 6: draft → lên thanh nháp; auto_send → bộ AI sẽ gọi /runs/:id/send. Thiếu = draft. */
  delivery?: 'draft' | 'auto_send';
}

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
const isStr = (v: unknown): v is string => typeof v === 'string';
const isNonNegInt = (v: unknown) => typeof v === 'number' && Number.isInteger(v) && v >= 0;

function optStrMax(b: Record<string, unknown>, k: string, max: number): string | undefined | Error {
  const v = b[k];
  if (v === undefined || v === null) return undefined;
  if (!isStr(v) || v.length === 0) return new Error(`${k} phải là chuỗi`);
  if (v.length > max) return new Error(`${k} dài quá ${max} ký tự`);
  return v;
}

export function validateRunInput(body: unknown): { ok: true; value: AgentRunInput } | { ok: false; error: string } {
  if (!body || typeof body !== 'object' || Array.isArray(body)) return { ok: false, error: 'Thiếu nội dung yêu cầu' };
  const b = body as Record<string, unknown>;
  if (!isStr(b.id) || !UUID.test(b.id)) return { ok: false, error: 'id phải là uuid (khoá chống trùng do bộ AI sinh)' };
  if (!isStr(b.conversationId) || !b.conversationId) return { ok: false, error: 'Thiếu conversationId' };
  if (!isStr(b.agent) || !b.agent || b.agent.length > 64) return { ok: false, error: 'agent phải là chuỗi 1–64 ký tự' };
  if (!(AGENT_RUN_CREATE_STATUSES as readonly unknown[]).includes(b.status)) {
    return { ok: false, error: `status phải là ${AGENT_RUN_CREATE_STATUSES.join(' | ')}` };
  }
  const messageId = optStrMax(b, 'messageId', 200);
  if (messageId instanceof Error) return { ok: false, error: messageId.message };
  const intent = optStrMax(b, 'intent', 64);
  if (intent instanceof Error) return { ok: false, error: intent.message };
  const model = optStrMax(b, 'model', 100);
  if (model instanceof Error) return { ok: false, error: model.message };
  const draftText = optStrMax(b, 'draftText', 20_000);
  if (draftText instanceof Error) return { ok: false, error: draftText.message };
  if (b.confidence !== undefined && b.confidence !== null
    && (typeof b.confidence !== 'number' || !Number.isFinite(b.confidence) || b.confidence < 0 || b.confidence > 1)) {
    return { ok: false, error: 'confidence phải trong 0–1' };
  }
  for (const k of ['promptTokens', 'completionTokens'] as const) {
    if (b[k] !== undefined && b[k] !== null && !isNonNegInt(b[k])) return { ok: false, error: `${k} phải là số nguyên ≥ 0` };
  }

  const tools = b.toolsCalled ?? [];
  if (!Array.isArray(tools) || tools.length > 50) return { ok: false, error: 'toolsCalled phải là mảng (tối đa 50)' };
  for (const t of tools) {
    const o = t as Record<string, unknown>;
    if (!o || typeof o !== 'object' || !isStr(o.name) || !o.name || o.name.length > 64 || typeof o.ok !== 'boolean') {
      return { ok: false, error: 'toolsCalled: mỗi mục cần { name, ok }' };
    }
  }
  const hits = b.guardrailHits ?? [];
  if (!Array.isArray(hits) || hits.length > 50) return { ok: false, error: 'guardrailHits phải là mảng (tối đa 50)' };
  for (const h of hits) {
    const o = h as Record<string, unknown>;
    if (!o || typeof o !== 'object' || !isStr(o.rule) || !o.rule || o.rule.length > 64
      || !['allow', 'rewrite', 'block'].includes(o.action as string)
      || (o.detail !== undefined && (!isStr(o.detail) || o.detail.length > 500))) {
      return { ok: false, error: 'guardrailHits: mỗi mục cần { rule, action: allow|rewrite|block, detail? }' };
    }
  }
  const sources = b.sources === undefined ? [] : b.sources;
  if (!Array.isArray(sources) || sources.length > 20) return { ok: false, error: 'sources phải là mảng (tối đa 20)' };
  for (const x of sources) {
    const o = x as Record<string, unknown>;
    if (!o || typeof o !== 'object' || !isStr(o.docId) || !o.docId || o.docId.length > 64
      || (o.chunkId !== undefined && (!isStr(o.chunkId) || !o.chunkId || o.chunkId.length > 64))
      || (o.title !== undefined && (!isStr(o.title) || o.title.length > 200))) {
      return { ok: false, error: 'sources: mỗi mục cần { docId, chunkId?, title? }' };
    }
  }
  if (b.latencyMs !== undefined && !isNonNegInt(b.latencyMs)) return { ok: false, error: 'latencyMs phải là số nguyên ≥ 0' };
  if (b.costUsd !== undefined
    && (typeof b.costUsd !== 'number' || !Number.isFinite(b.costUsd) || b.costUsd < 0 || b.costUsd > 1000)) {
    return { ok: false, error: 'costUsd phải trong 0–1000' };
  }
  if (b.shadow !== undefined && typeof b.shadow !== 'boolean') return { ok: false, error: 'shadow phải là true/false' };
  if (b.delivery !== undefined && b.delivery !== 'draft' && b.delivery !== 'auto_send') return { ok: false, error: 'delivery phải là draft | auto_send' };
  if (b.status === 'drafted' && (!isStr(draftText) || !draftText.trim())) return { ok: false, error: 'Lượt "drafted" phải có draftText' };

  return {
    ok: true,
    value: {
      id: b.id.toLowerCase(),
      conversationId: b.conversationId,
      ...(messageId ? { messageId } : {}),
      agent: b.agent,
      ...(intent ? { intent } : {}),
      ...(typeof b.confidence === 'number' ? { confidence: b.confidence } : {}),
      ...(model ? { model } : {}),
      ...(isNonNegInt(b.promptTokens) ? { promptTokens: b.promptTokens as number } : {}),
      ...(isNonNegInt(b.completionTokens) ? { completionTokens: b.completionTokens as number } : {}),
      toolsCalled: (tools as Array<{ name: string; ok: boolean }>).map((t) => ({ name: t.name, ok: t.ok })),
      ...(draftText ? { draftText } : {}),
      status: b.status as AgentRunCreateStatus,
      guardrailHits: (hits as AgentRunInput['guardrailHits']).map((h) => ({ rule: h.rule, action: h.action, ...(h.detail !== undefined ? { detail: h.detail } : {}) })),
      sources: (sources as AgentRunInput['sources']).map((x) => ({
        docId: x.docId, ...(x.chunkId !== undefined ? { chunkId: x.chunkId } : {}), ...(x.title !== undefined ? { title: x.title } : {}),
      })),
      ...(typeof b.latencyMs === 'number' ? { latencyMs: b.latencyMs } : {}),
      ...(typeof b.costUsd === 'number' ? { costUsd: b.costUsd } : {}),
      shadow: b.shadow === true,
      ...(b.delivery !== undefined ? { delivery: b.delivery as 'draft' | 'auto_send' } : {}),
    },
  };
}

// ── Bước 7: chuyển người (POST /api/internal/agent/handoff) — khớp agentHandoffInputSchema (test hợp đồng) ──

export const HANDOFF_REASONS = [
  'customer_request', 'negative_sentiment', 'low_confidence', 'repeated_question', 'high_value_order',
  'complaint', 'guardrail', 'budget', 'ai_error', 'manual',
] as const;
export type HandoffReason = (typeof HANDOFF_REASONS)[number];

export interface AgentHandoffInput {
  conversationId: string;
  agentRunId?: string;
  reason: HandoffReason;
  summary: string;
  fromAgent: string;
}

export function validateHandoffInput(body: unknown): { ok: true; value: AgentHandoffInput } | { ok: false; error: string } {
  if (!body || typeof body !== 'object' || Array.isArray(body)) return { ok: false, error: 'Thiếu nội dung yêu cầu' };
  const b = body as Record<string, unknown>;
  if (!isStr(b.conversationId) || !b.conversationId) return { ok: false, error: 'Thiếu conversationId' };
  if (b.agentRunId !== undefined && (!isStr(b.agentRunId) || !UUID.test(b.agentRunId))) return { ok: false, error: 'agentRunId phải là uuid' };
  if (!(HANDOFF_REASONS as readonly unknown[]).includes(b.reason)) return { ok: false, error: `reason phải là ${HANDOFF_REASONS.join(' | ')}` };
  const summary = isStr(b.summary) ? b.summary.trim() : '';
  if (!summary || summary.length > 1000) return { ok: false, error: 'summary phải là chuỗi 1–1000 ký tự' };
  if (!isStr(b.fromAgent) || !b.fromAgent || b.fromAgent.length > 64) return { ok: false, error: 'fromAgent phải là chuỗi 1–64 ký tự' };
  return {
    ok: true,
    value: {
      conversationId: b.conversationId,
      ...(isStr(b.agentRunId) ? { agentRunId: b.agentRunId } : {}),
      reason: b.reason as HandoffReason,
      summary,
      fromAgent: b.fromAgent,
    },
  };
}
