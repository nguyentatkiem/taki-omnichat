/**
 * conversation-ai.ts — TAKI OmniChat GĐ3 bước 10: dữ liệu cho giao diện chat (ADR 0012).
 *
 *   - 3 tab "AI đang xử lý · Cần người · Xong" (lọc theo conversations.handled_by) + số đếm từng tab;
 *   - trạng thái AI trên từng dòng: đang soạn / chờ duyệt / AI đã trả lời / đã chuyển người / người đang lo / xong;
 *   - đổi người lo hội thoại: tắt AI cho hội thoại này (human) · Trả lại cho AI (ai) · Xong (done) — có chuyển người
 *     đang mở thì đóng nó theo đường resolveHandoff (bước 7);
 *   - chi tiết một lượt AI cho ngăn "Vì sao AI trả lời vậy" + "Báo AI trả lời sai".
 *
 * Phân tab (không cần cột mới):
 *   human = handled_by 'human' (AI im, kể cả khi đang chờ người nhận chuyển người);
 *   done  = handled_by 'done' và không còn tin khách chưa trả lời (is_replied);
 *   ai    = còn lại — gồm hội thoại cũ (handled_by rỗng) và hội thoại "Xong" mà khách vừa nhắn lại.
 * Lượt chạy bóng không bao giờ hiện ở đây (không hiện, không gửi — quyết định GĐ3).
 */
import { recordFlag } from './ai-feedback.js';
import type { Prisma } from '@prisma/client';
import { prisma } from '../../shared/database/prisma-client.js';
import { logActivity } from '../activity/activity-logger.js';
import { channelFilter, memberScope, visibleConversations } from '../channels/conversation-scope.js';
import { readableChannelAccountIds } from '../channels/channel-access.js';
import { AgentBridgeError } from './agent-bridge.js';
import { HANDOFF_REASON_VI, resolveHandoff, type StaffUser } from './agent-handoff.js';
import { INTENT_VI, REASON_VI, deliveryReasonsOf, draftRationale } from './agent-send.js';
import type { HandoffReason } from './agent-bridge-validate.js';

type Db = typeof prisma;
type Emit = (orgId: string, event: string, payload: unknown) => void;

export const HANDLING_TABS = ['ai', 'human', 'done'] as const;
export type HandlingTab = (typeof HANDLING_TABS)[number];
export const HANDLING_MODES = HANDLING_TABS;
export type HandlingMode = HandlingTab;

/** Khách nhắn mà chưa có lượt AI nào sau đó trong bấy nhiêu phút → coi như AI đang soạn. Quá thì thôi (AI tắt / lỗi). */
export const COMPOSING_WINDOW_MS = 10 * 60_000;

/** Điều kiện lọc theo tab. Giá trị lạ / rỗng → null (không lọc, như màn chat cũ). Thuần. */
export function handlingFilter(tab: string | undefined | null): Prisma.ConversationWhereInput | null {
  if (tab === 'human') return { handledBy: 'human' };
  if (tab === 'done') return { handledBy: 'done', isReplied: true };
  if (tab === 'ai') {
    return { OR: [{ handledBy: null }, { handledBy: { notIn: ['human', 'done'] } }, { handledBy: 'done', isReplied: false }] };
  }
  return null;
}

/** Tab của một hội thoại. Thuần. */
export function tabOf(c: { handledBy: string | null; isReplied: boolean }): HandlingTab {
  if (c.handledBy === 'human') return 'human';
  if (c.handledBy === 'done' && c.isReplied) return 'done';
  return 'ai';
}

const isMember = (u: StaffUser) => u.role === 'member';

/** Phạm vi hội thoại nhân viên xem được — cùng luật danh sách chat (chat-routes): member chỉ nick / kênh được cấp. */
export async function conversationScope(user: StaffUser): Promise<Prisma.ConversationWhereInput> {
  const and: Prisma.ConversationWhereInput[] = [visibleConversations()];
  if (isMember(user)) {
    const zalo = await prisma.zaloAccountAccess.findMany({ where: { userId: user.id }, select: { zaloAccountId: true } });
    and.push(memberScope(zalo.map((a) => a.zaloAccountId), await readableChannelAccountIds(user.id)));
  }
  return { orgId: user.orgId, AND: and };
}

export interface CountFilters { channel?: string; accountIds?: string[]; threadType?: string }

/** Số hội thoại từng tab (+ chuyển người quá hạn chưa ai nhận) trong phạm vi nhân viên, theo chip kênh / nick / loại. */
export async function handlingCounts(
  user: StaffUser,
  f: CountFilters = {},
  deps: { db?: Db; now?: () => Date; scope?: Prisma.ConversationWhereInput } = {},
) {
  const db = deps.db ?? prisma;
  const now = (deps.now ?? (() => new Date()))();
  const base = deps.scope ?? (await conversationScope(user));
  const and: Prisma.ConversationWhereInput[] = [base];
  const ch = channelFilter(f.channel);
  if (ch) and.push(ch);
  if (f.accountIds?.length) and.push({ zaloAccountId: f.accountIds.length === 1 ? f.accountIds[0] : { in: f.accountIds } });
  if (f.threadType === 'user' || f.threadType === 'group') and.push({ threadType: f.threadType });
  const where = (tab: HandlingTab): Prisma.ConversationWhereInput => ({ AND: [...and, handlingFilter(tab)!] });
  const [ai, human, done, handoffs, overdue, settings] = await Promise.all([
    db.conversation.count({ where: where('ai') }),
    db.conversation.count({ where: where('human') }),
    db.conversation.count({ where: where('done') }),
    db.handoff.count({ where: { orgId: user.orgId, resolvedAt: null, conversation: { AND: and } } }),
    db.handoff.count({ where: { orgId: user.orgId, resolvedAt: null, acceptedAt: null, slaDueAt: { lt: now }, conversation: { AND: and } } }),
    db.agentSettings.findUnique({ where: { orgId: user.orgId }, select: { enabled: true } }),
  ]);
  // configured: tổ chức đã cài bộ AI (có cài đặt) → giao diện mới hiện 3 tab; chưa cài thì màn chat như cũ.
  return { ai, human, done, handoffs, overdue, configured: !!settings, aiEnabled: !!settings?.enabled };
}

// ── Trạng thái AI trên từng dòng ──

export type AiRowStateName = 'handoff' | 'human' | 'done' | 'awaiting' | 'sent' | 'composing';
export interface AiRowState {
  state: AiRowStateName;
  tab: HandlingTab;
  runId?: string;
  confidence?: number | null;
  handoffId?: string;
  reason?: string;
  reasonText?: string;
  slaDueAt?: string;
  accepted?: boolean;
  overdue?: boolean;
}

export interface RowInput {
  id: string;
  handledBy: string | null;
  isReplied: boolean;
  threadType: string;
  /** Giờ tin cuối của khách (null nếu tin cuối là của mình / không biết). */
  lastInboundAt: Date | null;
}
export interface RowFacts {
  handoff?: { id: string; reason: string; slaDueAt: Date; acceptedAt: Date | null } | null;
  draft?: { id: string } | null;
  run?: { id: string; status: string; confidence: number | null; createdAt: Date } | null;
  /** Bộ AI bật và không chạy bóng. */
  aiLive: boolean;
}

/** Trạng thái AI của một dòng. null = không hiện gì. Thuần. */
export function aiStateOf(row: RowInput, f: RowFacts, now: Date): AiRowState | null {
  const tab = tabOf(row);
  if (tab === 'human') {
    if (f.handoff) {
      return {
        state: 'handoff', tab, handoffId: f.handoff.id, reason: f.handoff.reason,
        reasonText: HANDOFF_REASON_VI[f.handoff.reason as HandoffReason] ?? f.handoff.reason,
        slaDueAt: f.handoff.slaDueAt.toISOString(), accepted: !!f.handoff.acceptedAt,
        overdue: !f.handoff.acceptedAt && f.handoff.slaDueAt.getTime() < now.getTime(),
      };
    }
    return { state: 'human', tab };
  }
  if (tab === 'done') return { state: 'done', tab };
  if (f.draft) {
    return { state: 'awaiting', tab, runId: f.draft.id, confidence: f.run?.id === f.draft.id ? f.run.confidence : null };
  }
  const inbound = row.lastInboundAt?.getTime() ?? null;
  if (f.run && f.run.status === 'sent' && (inbound === null || f.run.createdAt.getTime() >= inbound)) {
    return { state: 'sent', tab, runId: f.run.id, confidence: f.run.confidence };
  }
  if (f.aiLive && row.threadType === 'user' && !row.isReplied && inbound !== null
    && (!f.run || f.run.createdAt.getTime() < inbound) && now.getTime() - inbound < COMPOSING_WINDOW_MS) {
    return { state: 'composing', tab };
  }
  return null;
}

type LatestRun = { id: string; conversationId: string; status: string; confidence: number | null; createdAt: Date };

/** Lượt AI mới nhất (không chạy bóng, không phải lượt Trợ lý AI cho nhân viên — bước 11) của từng hội thoại — DISTINCT ON, một lần quét chỉ mục (conversation_id, created_at). */
async function latestRunsSql(ids: string[]): Promise<LatestRun[]> {
  if (!ids.length) return [];
  return prisma.$queryRaw<LatestRun[]>`
    SELECT DISTINCT ON (conversation_id) id, conversation_id AS "conversationId", status, confidence, created_at AS "createdAt"
    FROM agent_runs
    WHERE conversation_id = ANY(${ids}::text[]) AND shadow = false AND agent <> 'assistant'
    ORDER BY conversation_id, created_at DESC`;
}

export interface RowStateDeps {
  db?: Db;
  now?: () => Date;
  latestRuns?: (ids: string[]) => Promise<LatestRun[]>;
}

/**
 * Trạng thái AI cho các dòng danh sách chat (≤ 200). Bộ AI chưa từng bật cho tổ chức và không dòng nào có handled_by
 * → không truy vấn gì thêm (màn chat Zalo cũ không chậm đi).
 */
export async function aiRowStates(orgId: string, rows: RowInput[], deps: RowStateDeps = {}): Promise<Map<string, AiRowState>> {
  const out = new Map<string, AiRowState>();
  if (!rows.length) return out;
  const db = deps.db ?? prisma;
  const now = (deps.now ?? (() => new Date()))();
  const settings = await db.agentSettings.findUnique({ where: { orgId }, select: { enabled: true, shadowMode: true } });
  if (!settings && !rows.some((r) => r.handledBy)) return out;
  const ids = rows.map((r) => r.id);
  const [handoffs, drafts, runs] = await Promise.all([
    db.handoff.findMany({
      where: { conversationId: { in: ids }, resolvedAt: null },
      select: { id: true, conversationId: true, reason: true, slaDueAt: true, acceptedAt: true },
      orderBy: { createdAt: 'desc' },
    }),
    db.autoReplyDraft.findMany({
      where: { conversationId: { in: ids }, state: 'pending', provider: 'omnichat' },
      select: { id: true, conversationId: true },
      orderBy: { createdAt: 'desc' },
    }),
    (deps.latestRuns ?? latestRunsSql)(ids),
  ]);
  const first = <T extends { conversationId: string }>(list: T[]) => {
    const m = new Map<string, T>();
    for (const x of list) if (!m.has(x.conversationId)) m.set(x.conversationId, x);
    return m;
  };
  const hMap = first(handoffs);
  const dMap = first(drafts);
  const rMap = first(runs);
  const aiLive = !!settings?.enabled && !settings.shadowMode;
  for (const r of rows) {
    const s = aiStateOf(r, { handoff: hMap.get(r.id) ?? null, draft: dMap.get(r.id) ?? null, run: rMap.get(r.id) ?? null, aiLive }, now);
    if (s) out.set(r.id, s);
  }
  return out;
}

/** Dòng danh sách chat (kèm messages[0] là tin cuối) → RowInput. Thuần. */
export function rowInputOf(c: {
  id: string; handledBy?: string | null; isReplied: boolean; threadType: string;
  messages?: Array<{ senderType: string; sentAt: Date }>;
}): RowInput {
  const last = c.messages?.[0];
  return {
    id: c.id, handledBy: c.handledBy ?? null, isReplied: c.isReplied, threadType: c.threadType,
    lastInboundAt: last && last.senderType === 'contact' ? last.sentAt : null,
  };
}

// ── Một hội thoại: đầu khung chat + nút ──

async function loadScoped(db: Db, id: string, user: StaffUser) {
  const scope = await conversationScope(user);
  const conv = await db.conversation.findFirst({
    where: { AND: [scope, { id }] },
    select: {
      id: true, orgId: true, handledBy: true, isReplied: true, threadType: true, channelType: true,
      messages: { take: 1, orderBy: [{ zaloMsgIdNum: { sort: 'desc', nulls: 'last' } }, { sentAt: 'desc' }], select: { senderType: true, sentAt: true } },
    },
  });
  if (!conv) throw new AgentBridgeError(404, 'Không tìm thấy hội thoại');
  return conv;
}

/** Trạng thái AI của hội thoại đang mở: tab, AI bật?, chuyển người đang mở (tóm tắt, người nhận), trạng thái dòng. */
export async function conversationAi(id: string, user: StaffUser, deps: RowStateDeps = {}) {
  const db = deps.db ?? prisma;
  const conv = await loadScoped(db, id, user);
  const [settings, handoff, states] = await Promise.all([
    db.agentSettings.findUnique({ where: { orgId: user.orgId }, select: { enabled: true, shadowMode: true } }),
    db.handoff.findFirst({
      where: { conversationId: id, resolvedAt: null },
      orderBy: { createdAt: 'desc' },
      select: { id: true, reason: true, summary: true, slaDueAt: true, acceptedAt: true, toUserId: true, agentRunId: true, createdAt: true },
    }),
    aiRowStates(user.orgId, [rowInputOf(conv)], deps),
  ]);
  const toUser = handoff?.toUserId
    ? await db.user.findFirst({ where: { id: handoff.toUserId, orgId: user.orgId }, select: { fullName: true } })
    : null;
  const now = (deps.now ?? (() => new Date()))();
  return {
    conversationId: id,
    handledBy: conv.handledBy,
    tab: tabOf(conv),
    ai: { enabled: !!settings?.enabled, shadow: settings?.shadowMode ?? true },
    state: states.get(id) ?? null,
    handoff: handoff
      ? {
        id: handoff.id, reason: handoff.reason, reasonText: HANDOFF_REASON_VI[handoff.reason as HandoffReason] ?? handoff.reason,
        summary: handoff.summary, slaDueAt: handoff.slaDueAt.toISOString(), createdAt: handoff.createdAt.toISOString(),
        acceptedAt: handoff.acceptedAt?.toISOString() ?? null, toUserId: handoff.toUserId, toUserName: toUser?.fullName ?? null,
        agentRunId: handoff.agentRunId, mine: handoff.toUserId === user.id,
        overdue: !handoff.acceptedAt && handoff.slaDueAt.getTime() < now.getTime(),
      }
      : null,
  };
}

/**
 * Đổi người lo hội thoại. human = tắt AI cho hội thoại này · ai = Trả lại cho AI · done = Xong.
 * Có chuyển người đang mở: ai / done đóng nó qua resolveHandoff (đúng luật quyền bước 7); human giữ nguyên nó.
 */
export async function setHandling(
  id: string,
  mode: HandlingMode,
  user: StaffUser,
  deps: { db?: Db; now?: () => Date; emit?: Emit } = {},
) {
  const db = deps.db ?? prisma;
  const conv = await loadScoped(db, id, user);
  const open = await db.handoff.findFirst({ where: { conversationId: id, resolvedAt: null }, orderBy: { createdAt: 'desc' }, select: { id: true } });
  let handoffResolved = false;
  if (open && mode !== 'human') {
    await resolveHandoff(open.id, mode, user, deps);
    handoffResolved = true;
  } else if (conv.handledBy !== mode) {
    await db.conversation.update({ where: { id }, data: { handledBy: mode } });
  }
  if (conv.handledBy !== mode || handoffResolved) {
    logActivity({
      orgId: user.orgId, userId: user.id, action: 'ai_handling_change', category: 'automation',
      entityType: 'conversation', entityId: id, details: { from: conv.handledBy, to: mode, handoffResolved },
    });
    deps.emit?.(user.orgId, 'conversation:handling', { conversationId: id, handledBy: mode, by: user.id });
  }
  return { conversationId: id, handledBy: mode, handoffResolved };
}

// ── Ngăn "Vì sao AI trả lời vậy" ──

export const STATUS_VI: Record<string, string> = {
  drafted: 'Nháp chờ duyệt', approved: 'Nhân viên đã dùng nháp', sent: 'AI đã tự gửi', rejected: 'Nhân viên đã bỏ nháp',
  blocked: 'Bị chặn, không gửi', handoff: 'Đã chuyển người', skipped: 'Bỏ qua', assist: 'Trợ lý AI cho nhân viên',
};

/** Luật của lớp kiểm tra → câu tiếng Việt cho mục "Kiểm duyệt an toàn". */
export const GUARD_VI: Record<string, string> = {
  format: 'Bỏ định dạng thừa', ai_identity: 'Nhận là trợ lý AI khi khách hỏi', empty: 'Câu trả lời rỗng',
  prompt_leak: 'Lộ hướng dẫn nội bộ', masked_echo: 'Lặp lại dữ liệu cá nhân đã che', secret_request: 'Đòi mật khẩu / mã OTP',
  number_not_in_docs: 'Con số không có trong tài liệu', email_not_in_docs: 'Email không có trong tài liệu',
  price_mismatch: 'Giá không khớp bảng giá', discount_not_in_docs: 'Giảm giá không có trong tài liệu',
  link_not_allowed: 'Đường link ngoài danh sách cho phép', banned_phrase: 'Cụm từ bị cấm', repeat: 'Trùng câu AI vừa gửi',
  length: 'Quá dài so với kênh', pii_mask: 'Che dữ liệu cá nhân trước khi gửi model', knowledge: 'Tra kho tri thức',
  tools: 'Công cụ', handoff: 'Chuyển người', model: 'Gọi model', skip: 'Bỏ qua', delivery: 'Cách gửi', truncated: 'Rút gọn',
};

/**
 * Danh sách kiểm duyệt cho người đọc (ảnh B4): mỗi mục gom các luật lớp kiểm tra của não AI (apps/brain guardrails.ts)
 * luôn chạy trên mọi bản soạn. Lượt có mục "delivery" là lượt đã qua lớp kiểm tra → mục nào không có luật bị chặn = đạt.
 */
export const GUARD_CHECKLIST: Array<{ key: string; label: string; rules: string[] }> = [
  { key: 'price', label: 'Giá và khuyến mãi khớp tài liệu', rules: ['price_mismatch', 'discount_not_in_docs'] },
  { key: 'facts', label: 'Số liệu, email có trong tài liệu', rules: ['number_not_in_docs', 'email_not_in_docs'] },
  { key: 'privacy', label: 'Không lộ dữ liệu cá nhân hay hướng dẫn nội bộ', rules: ['masked_echo', 'secret_request', 'prompt_leak'] },
  { key: 'links', label: 'Chỉ dùng link được phép', rules: ['link_not_allowed'] },
  { key: 'phrases', label: 'Không dùng cụm từ bị cấm', rules: ['banned_phrase'] },
  { key: 'honest', label: 'Trung thực là trợ lý AI', rules: ['ai_identity'] },
  { key: 'shape', label: 'Không trùng câu cũ, độ dài hợp kênh', rules: ['repeat', 'length', 'empty'] },
];

/** Lượt AI → danh sách kiểm duyệt có trạng thái từng mục; lượt chưa qua lớp kiểm tra → []. Thuần. */
export function guardChecklistOf(hits: Array<Record<string, unknown>>) {
  const s = (v: unknown) => (typeof v === 'string' ? v : '');
  const ran = hits.some((h) => s(h.rule) === 'delivery') || hits.some((h) => GUARD_CHECKLIST.some((c) => c.rules.includes(s(h.rule))));
  if (!ran) return [];
  return GUARD_CHECKLIST.map((c) => {
    const mine = hits.filter((h) => c.rules.includes(s(h.rule)));
    const blocked = mine.find((h) => s(h.action) === 'block');
    const fixed = mine.find((h) => s(h.action) === 'rewrite');
    return {
      key: c.key,
      label: c.label,
      state: blocked ? ('fail' as const) : fixed ? ('fixed' as const) : ('ok' as const),
      detail: blocked ? s(blocked.detail) : fixed ? s(fixed.detail) : '',
    };
  });
}

export const TOOL_VI: Record<string, string> = {
  customer_profile: 'Xem hồ sơ khách', search_knowledge: 'Tra kho tri thức', lookup_orders: 'Tra đơn Pancake',
  set_status: 'Đổi trạng thái khách', add_tags: 'Gắn tag', create_appointment: 'Đặt lịch hẹn', draft_order: 'Soạn đơn nháp',
  handoff: 'Chuyển người',
};

const TOOL_STATUS_VI: Record<string, string> = {
  read: 'đã đọc', done: 'đã làm', proposed: 'đề xuất, chờ xác nhận', rejected: 'bị từ chối', skipped: 'không làm', shadow: 'chạy bóng',
};

/** Dòng "Tra tri thức": detail bộ AI ghi "<mode>:<số đoạn>:hits=<n>" (bước 8). Thuần. */
export function kbText(detail: string | null, sourceCount: number): string {
  if (detail === null) return 'Không tra';
  if (detail === 'error') return 'Kho tri thức lỗi';
  const chunks = Number(detail.split(':')[1]);
  const found = !Number.isFinite(chunks) ? 'Đã tra' : chunks === 0 ? 'Không có đoạn liên quan' : `${chunks} đoạn liên quan`;
  return sourceCount ? `${found} · dùng ${sourceCount} tài liệu` : found;
}

const arr = (v: unknown): Array<Record<string, unknown>> => (Array.isArray(v) ? v.filter((x) => x && typeof x === 'object') as Array<Record<string, unknown>> : []);
const str = (v: unknown) => (typeof v === 'string' ? v : '');

/** Lượt AI → nội dung ngăn "Vì sao AI trả lời vậy". Thuần (trừ giờ). Tiền chỉ trả cho owner / admin. */
export function runDetailOf(run: {
  id: string; conversationId: string; agent: string; intent: string | null; confidence: number | null; model: string | null;
  promptTokens: number | null; completionTokens: number | null; latencyMs: number | null; costUsd: unknown;
  draftText: string | null; finalText: string | null; status: string; guardrailHits: unknown; toolsCalled: unknown; sources: unknown;
  reviewedBy: string | null; reviewedAt: Date | null; createdAt: Date;
}, opts: { showCost: boolean; reviewerName?: string | null }) {
  const hits = arr(run.guardrailHits);
  const reasons = deliveryReasonsOf(run.guardrailHits);
  const checks = hits
    .filter((h) => !['knowledge', 'delivery', 'truncated'].includes(str(h.rule)))
    .map((h) => ({ rule: str(h.rule), action: str(h.action), label: GUARD_VI[str(h.rule)] ?? str(h.rule), detail: str(h.detail) }));
  const kb = hits.find((h) => h.rule === 'knowledge');
  const skills = run.agent.split(':').slice(1).filter(Boolean);
  const blocked = checks.filter((c) => c.action === 'block' && !['skip', 'handoff', 'model', 'tools'].includes(c.rule));
  const tokens = (run.promptTokens ?? 0) + (run.completionTokens ?? 0);
  // Nguồn bộ AI ghi: { docId, chunkId, title } (bước 8) — gộp theo tài liệu, giữ thứ tự.
  const sources = [...new Map(arr(run.sources).filter((x) => str(x.title))
    .map((x) => [str(x.docId) || str(x.title), { docId: str(x.docId), title: str(x.title) }])).values()];
  return {
    id: run.id,
    conversationId: run.conversationId,
    createdAt: run.createdAt.toISOString(),
    agent: run.agent.split(':')[0] || run.agent,
    skills,
    intent: run.intent,
    intentText: run.intent ? INTENT_VI[run.intent] ?? run.intent : null,
    confidence: run.confidence,
    status: run.status,
    statusText: STATUS_VI[run.status] ?? run.status,
    model: run.model,
    tokens: tokens || null,
    latencyMs: run.latencyMs,
    costUsd: opts.showCost && run.costUsd != null ? Number(run.costUsd) : null,
    text: run.finalText ?? run.draftText,
    steps: {
      classify: { done: !!run.intent, text: run.intent ? `Ý định: ${INTENT_VI[run.intent] ?? run.intent}` : 'Chưa phân loại' },
      knowledge: { done: !!kb && str(kb.detail) !== 'error', text: kbText(kb ? str(kb.detail) : null, sources.length) },
      compose: run.draftText ?? run.finalText
        ? { done: true, text: run.model ?? '—' }
        : { done: false, text: `Không soạn — ${(STATUS_VI[run.status] ?? run.status).toLowerCase()}` },
      guard: { done: blocked.length === 0, text: blocked.length ? `${blocked.length} điểm bị chặn` : 'Đạt' },
    },
    sources,
    checks,
    checklist: guardChecklistOf(hits),
    deliveryReasons: reasons.map((r) => REASON_VI[r] ?? r),
    tools: arr(run.toolsCalled).map((t) => ({
      name: str(t.name), label: TOOL_VI[str(t.name)] ?? str(t.name), status: str(t.status),
      statusText: TOOL_STATUS_VI[str(t.status)] ?? str(t.status), detail: str(t.detail), ok: t.ok !== false,
    })),
    rationale: draftRationale(run, reasons),
    reviewedBy: run.reviewedBy === 'ai:auto' ? 'AI tự gửi' : opts.reviewerName ?? null,
    reviewedAt: run.reviewedAt?.toISOString() ?? null,
  };
}

const RUN_DETAIL_SELECT = {
  id: true, orgId: true, conversationId: true, agent: true, intent: true, confidence: true, model: true, promptTokens: true,
  completionTokens: true, latencyMs: true, costUsd: true, draftText: true, finalText: true, status: true, guardrailHits: true,
  toolsCalled: true, sources: true, reviewedBy: true, reviewedAt: true, createdAt: true, shadow: true,
} as const;

const isAdmin = (u: StaffUser) => u.role === 'owner' || u.role === 'admin';

async function loadRun(db: Db, id: string, user: StaffUser) {
  const run = await db.agentRun.findFirst({ where: { id, orgId: user.orgId }, select: RUN_DETAIL_SELECT });
  // Lượt chạy bóng: chỉ ghi để đo, không hiện ở giao diện chat.
  if (!run || run.shadow) throw new AgentBridgeError(404, 'Không tìm thấy lượt AI');
  await loadScoped(db, run.conversationId, user);
  return run;
}

export async function agentRunDetail(id: string, user: StaffUser, deps: { db?: Db } = {}) {
  const db = deps.db ?? prisma;
  const run = await loadRun(db, id, user);
  const reviewer = run.reviewedBy && run.reviewedBy !== 'ai:auto'
    ? await db.user.findFirst({ where: { id: run.reviewedBy, orgId: user.orgId }, select: { fullName: true } })
    : null;
  return runDetailOf(run, { showCost: isAdmin(user), reviewerName: reviewer?.fullName ?? null });
}

/** "Báo AI trả lời sai": ghi nhật ký hoạt động (bộ eval bước 12 lấy từ đây). Không đổi lượt AI. */
export async function flagAgentRun(id: string, note: string, user: StaffUser, deps: { db?: Db } = {}) {
  const db = deps.db ?? prisma;
  const run = await loadRun(db, id, user);
  logActivity({
    orgId: user.orgId, userId: user.id, action: 'ai_reply_flagged', category: 'automation',
    entityType: 'conversation', entityId: run.conversationId,
    details: { runId: run.id, intent: run.intent, status: run.status, note: note.slice(0, 1000) },
  });
  // Lô 6: "Báo sai" vào vòng học (trước chỉ nằm trong nhật ký hoạt động).
  await recordFlag({ orgId: user.orgId, runId: run.id, conversationId: run.conversationId, userId: user.id, note, draftText: run.draftText }, { db });
  return { runId: run.id, flagged: true };
}
