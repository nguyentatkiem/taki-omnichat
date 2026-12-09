/**
 * agent-bridge.ts — TAKI OmniChat GĐ3 bước 1 (+ bước 2: chính sách AI, chuyển người đang mở): phần đọc/ghi DB của cầu nối bộ AI ↔ ZL CRM.
 * Phần thuần (dựng ngữ cảnh, kiểm dữ liệu) ở agent-bridge-validate.ts. Xem docs/adr/0004-agent-runtime-contract.md.
 */
import { Prisma } from '@prisma/client';
import { prisma } from '../../shared/database/prisma-client.js';
import { MAX_TEXT, WINDOW_HOURS } from '../channels/channel-send.js';
import {
  AGENT_CONTEXT_MESSAGES, buildAgentContext, channelOf,
  type AgentContext, type AgentRunInput, type ContactRow, type FamilyRow,
} from './agent-bridge-validate.js';
import { buildAgentPolicy } from './agent-policy.js';
import { loadPolicyLessons } from './ai-lessons.js';
import { loadPolicyDna } from './ai-dna.js';
import { loadMemoryForAi, rememberFacts } from './contact-memory.js';
import { policyForOwner, readZaloDraftFlag, zaloDraftOwner } from './ai-ownership.js';

/** Như channel-send: kênh không khai giới hạn riêng. */
const DEFAULT_MAX_TEXT = 4000;
/** Đọc dư để bù tin đã thu hồi (bị bỏ khỏi ngữ cảnh). */
const FETCH_MESSAGES = AGENT_CONTEXT_MESSAGES * 2;

export class AgentBridgeError extends Error {
  constructor(public readonly status: number, message: string) {
    super(message);
    this.name = 'AgentBridgeError';
  }
}

const CONTACT_SELECT = {
  id: true, fullName: true, crmName: true, status: true, tags: true, leadScore: true,
  assignedUserId: true, consentStatus: true, parentContactId: true, statusRef: { select: { name: true } },
} as const;

async function loadFamily(orgId: string, contactId: string, conversationId: string): Promise<FamilyRow | null> {
  const own = await prisma.contact.findFirst({ where: { id: contactId, orgId }, select: CONTACT_SELECT });
  if (!own) return null;
  const root = own.parentContactId
    ? (await prisma.contact.findFirst({ where: { id: own.parentContactId, orgId }, select: CONTACT_SELECT })) ?? own
    : own;
  // Gia đình hồ sơ = gốc + các hồ sơ con (gộp 2 tầng, xem merge-suggestion-routes). Chỉ gồm gộp do người
  // bấm hoặc danh tính đã xác thực (luật GĐ2) → an toàn để AI dùng lịch sử chung.
  const children = await prisma.contact.findMany({ where: { orgId, parentContactId: root.id }, select: { id: true }, take: 50 });
  const familyIds = [root.id, ...children.map((c) => c.id)];
  const [identities, others, memory] = await Promise.all([
    prisma.contactIdentity.findMany({
      where: { orgId, contactId: { in: familyIds } },
      select: { channelType: true, displayName: true, verified: true },
      orderBy: { createdAt: 'asc' },
      take: 50,
    }),
    prisma.conversation.findMany({
      where: { orgId, contactId: { in: familyIds }, id: { not: conversationId } },
      select: { id: true, channelType: true, lastMessageAt: true, channelAccount: { select: { type: true } } },
      orderBy: { lastMessageAt: { sort: 'desc', nulls: 'last' } },
      take: 20,
    }),
    loadMemoryForAi(orgId, familyIds),
  ]);
  const toRow = (c: typeof own): ContactRow => ({
    id: c.id, fullName: c.fullName, crmName: c.crmName, status: c.status, statusName: c.statusRef?.name ?? null,
    tags: c.tags, leadScore: c.leadScore, assignedUserId: c.assignedUserId, consentStatus: c.consentStatus,
  });
  return {
    root: toRow(root),
    contactId: own.id,
    identities,
    otherConversations: others.map((o) => ({ id: o.id, channelType: o.channelType, accountType: o.channelAccount?.type ?? null, lastMessageAt: o.lastMessageAt })),
    memory,
  };
}

export async function loadAgentContext(conversationId: string, now = new Date()): Promise<AgentContext> {
  const conv = await prisma.conversation.findUnique({
    where: { id: conversationId },
    select: {
      id: true, orgId: true, threadType: true, channelType: true, lastMessageAt: true, contactId: true, handledBy: true,
      channelAccount: { select: { id: true, type: true, status: true, autonomyLevel: true, config: true } },
    },
  });
  if (!conv) throw new AgentBridgeError(404, 'Không tìm thấy hội thoại');

  const select = {
    id: true, senderType: true, senderName: true, content: true, contentType: true, sentAt: true,
    origin: true, sentVia: true, agentRunId: true, isDeleted: true,
  } as const;
  const messages = await prisma.message.findMany({
    where: { conversationId },
    orderBy: [{ sentAt: 'desc' }, { id: 'desc' }],
    take: FETCH_MESSAGES,
    select,
  });
  // Hội thoại dài mà khách im lâu: tin khách cuối nằm ngoài phần đã đọc → đọc riêng (để tính cửa sổ 24h).
  // Thêm vào CUỐI mảng (cũ nhất) nên không lọt vào 30 tin ngữ cảnh.
  if (messages.length === FETCH_MESSAGES && !messages.some((m) => !m.isDeleted && m.senderType === 'contact')) {
    const lastIn = await prisma.message.findFirst({
      where: { conversationId, senderType: 'contact', isDeleted: false },
      orderBy: [{ sentAt: 'desc' }, { id: 'desc' }],
      select,
    });
    if (lastIn) messages.push(lastIn);
  }

  const accountId = conv.channelAccount?.id ?? null;
  const [family, settings, intents, openHandoff, lessons, dna] = await Promise.all([
    conv.contactId ? loadFamily(conv.orgId, conv.contactId, conv.id) : Promise.resolve(null),
    prisma.agentSettings.findUnique({
      where: { orgId: conv.orgId },
      select: {
        enabled: true, shadowMode: true, activeFrom: true, activeTo: true, humanHoldMinutes: true,
        handoffSlaMinutes: true, handoffOrderVnd: true, dailyBudgetUsd: true, bannedPhrases: true, brandVoice: true,
      },
    }),
    // Zalo cũ chưa có tài khoản kênh → không có chính sách ý định → mọi ý định chỉ nháp.
    accountId
      ? prisma.agentIntentPolicy.findMany({ where: { channelAccountId: accountId }, select: { intent: true, autoSend: true, minConfidence: true } })
      : Promise.resolve([]),
    prisma.handoff.findFirst({
      where: { conversationId: conv.id, resolvedAt: null },
      orderBy: { createdAt: 'desc' },
      select: { id: true, reason: true, createdAt: true },
    }),
    loadPolicyLessons(conv.orgId),
    loadPolicyDna(conv.orgId),
  ]);
  const ch = channelOf(conv.channelType, conv.channelAccount?.type);
  // Bước 13 (ADR 0015): Zalo cá nhân 1-1 mà nick chưa chuyển nháp sang AI mới → AI cũ soạn; AI mới chỉ chạy bóng.
  const policy = buildAgentPolicy(settings, intents, now, lessons, dna);
  const owned = ch === 'zalo_personal' ? policyForOwner(policy, zaloDraftOwner(settings, readZaloDraftFlag(conv.channelAccount?.config))) : policy;
  return buildAgentContext(
    conv,
    messages,
    family,
    { windowHours: WINDOW_HOURS[ch] ?? null, maxTextLength: MAX_TEXT[ch] ?? DEFAULT_MAX_TEXT },
    now,
    { policy: owned, openHandoff },
  );
}

export interface CreateRunDeps {
  emit?: (orgId: string, event: string, payload: unknown) => void;
}

/** Ghi một lượt AI. Gửi lại cùng id → 'duplicate', không ghi lần hai. */
export async function createAgentRun(input: AgentRunInput, deps: CreateRunDeps = {}): Promise<{ id: string; status: 'created' | 'duplicate' }> {
  const conv = await prisma.conversation.findUnique({ where: { id: input.conversationId }, select: { id: true, orgId: true } });
  if (!conv) throw new AgentBridgeError(404, 'Không tìm thấy hội thoại');
  if (input.messageId) {
    const msg = await prisma.message.findFirst({ where: { id: input.messageId, conversationId: conv.id }, select: { id: true } });
    if (!msg) throw new AgentBridgeError(422, 'messageId không thuộc hội thoại này');
  }

  const existing = await prisma.agentRun.findUnique({ where: { id: input.id }, select: { conversationId: true } });
  if (existing) {
    if (existing.conversationId !== conv.id) throw new AgentBridgeError(409, 'id lượt AI đã dùng cho hội thoại khác');
    return { id: input.id, status: 'duplicate' };
  }

  try {
    await prisma.agentRun.create({
      data: {
        id: input.id,
        orgId: conv.orgId,
        conversationId: conv.id,
        messageId: input.messageId ?? null,
        agent: input.agent,
        intent: input.intent ?? null,
        confidence: input.confidence ?? null,
        model: input.model ?? null,
        promptTokens: input.promptTokens ?? null,
        completionTokens: input.completionTokens ?? null,
        toolsCalled: input.toolsCalled as Prisma.InputJsonValue,
        draftText: input.draftText ?? null,
        status: input.status,
        guardrailHits: input.guardrailHits as Prisma.InputJsonValue,
        sources: input.sources as Prisma.InputJsonValue,
        latencyMs: input.latencyMs ?? null,
        costUsd: input.costUsd ?? null,
        shadow: input.shadow,
      },
    });
  } catch (err) {
    // Hai yêu cầu cùng id chạy song song: bên sau đụng khoá chính → coi là trùng.
    if (err instanceof Prisma.PrismaClientKnownRequestError && err.code === 'P2002') return { id: input.id, status: 'duplicate' };
    throw err;
  }

  // Lô 7b: điều khách tự kể → trí nhớ theo khách (không ném lỗi; tổ chức tắt thì bỏ qua).
  if (input.customerFacts?.length) {
    await rememberFacts({ orgId: conv.orgId, conversationId: conv.id, runId: input.id, facts: input.customerFacts });
  }

  // Lượt chạy bóng chỉ để đo — không báo màn chat.
  if (!input.shadow) deps.emit?.(conv.orgId, 'agent:run', { conversationId: conv.id, runId: input.id, status: input.status });
  return { id: input.id, status: 'created' };
}

const VN_DAY = /^\d{4}-(0[1-9]|1[0-2])-(0[1-9]|[12]\d|3[01])$/;

/**
 * Tiền Claude API bộ AI đã tiêu trong một ngày (giờ VN) của một tổ chức — tổng agent_runs.cost_usd (bước 4).
 * Bộ AI đọc khi khởi động / qua ngày để giữ trần chi tiêu ngày kể cả sau khi khởi động lại.
 */
export async function spentOnDay(orgId: string, day: string): Promise<number> {
  if (!VN_DAY.test(day)) throw new AgentBridgeError(400, 'day phải là YYYY-MM-DD');
  const start = new Date(`${day}T00:00:00+07:00`);
  if (Number.isNaN(start.getTime())) throw new AgentBridgeError(400, 'day không hợp lệ');
  const end = new Date(start.getTime() + 86_400_000);
  const r = await prisma.agentRun.aggregate({ where: { orgId, createdAt: { gte: start, lt: end } }, _sum: { costUsd: true } });
  return Number(r._sum.costUsd ?? 0);
}
