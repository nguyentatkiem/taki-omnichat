/**
 * agent-send.ts — TAKI OmniChat GĐ3 bước 6: nháp AI lên thanh nháp + bộ AI tự gửi (mức 1). ADR 0008.
 * Bước 9: lý do nháp kèm "AI đã làm: …" (công cụ ghi, ADR 0011). Bước 10: gói socket nháp ghi provider.
 *
 * Nháp (mức 0, hoặc không đủ điều kiện tự gửi): ghi AutoReplyDraft với id = id lượt AI → thanh nháp sẵn có của
 * khung chat hiện ngay (socket autoreply:draft), nhân viên bấm Dùng / Bỏ như nháp cũ. Bấm Dùng / Bỏ → lượt AI chuyển
 * approved / rejected (auto-reply/routes.ts).
 *
 * Tự gửi: bộ AI đã qua lớp kiểm tra (ADR 0007) gọi POST /api/internal/agent/runs/:id/send. Ở đây là CHỐT CHẶN THỨ HAI:
 * dựng lại ngữ cảnh từ DB (không tin bộ AI) và kiểm lại mọi điều kiện. Không đủ → đưa về thanh nháp. Zalo cá nhân
 * không bao giờ tự gửi (chốt chặn thứ ba ở Gateway). Gửi bằng đường gửi kênh của GĐ2 (sendToChannel) với
 * origin=ai, agentRunId, id tin = id lượt → gọi lại không gửi đôi.
 */
import { Prisma } from '@prisma/client';
import { prisma } from '../../shared/database/prisma-client.js';
import { logger } from '../../shared/utils/logger.js';
import { ChannelSendRejected, sendToChannel, type SendToChannelInput, type ChannelSendDeps } from '../channels/channel-send.js';
import { AgentBridgeError, loadAgentContext } from './agent-bridge.js';
import type { AgentContext } from './agent-bridge-validate.js';

export type AgentSendStatus = 'sent' | 'unknown' | 'drafted' | 'failed' | 'stale' | 'duplicate';
export interface AgentSendResult {
  runId: string;
  status: AgentSendStatus;
  reason?: string;
  messageId?: string;
}

type Emit = (orgId: string, event: string, payload: unknown) => void;

/** Lý do không tự gửi → câu tiếng Việt cho thanh nháp ("vì sao là nháp"). */
export const REASON_VI: Record<string, string> = {
  zalo_personal_never_auto: 'Zalo cá nhân luôn để người duyệt',
  content_blocked: 'nội dung bị lớp kiểm tra chặn',
  shadow: 'đang chạy bóng',
  ai_off: 'AI đang tắt',
  group: 'tin nhóm',
  autonomy_0: 'kênh ở mức chỉ soạn nháp',
  channel_inactive: 'kênh không hoạt động',
  intent_not_enabled: 'ý định này chưa bật tự gửi',
  below_min_confidence: 'độ tự tin dưới ngưỡng',
  outside_hours: 'ngoài giờ AI tự gửi',
  window_closed: 'quá 24 giờ kể từ tin cuối của khách',
  consent_revoked: 'khách đã từ chối nhận tin',
  rate_limit_account: 'kênh đã tự gửi đủ số tin trong giờ',
  rate_limit_conversation: 'hội thoại vừa có nhiều tin AI',
  human_handling: 'nhân viên đang phụ trách',
  open_handoff: 'đang chờ người xử lý',
  send_failed: 'gửi tự động không thành công',
  tool_rejected: 'có việc AI định làm bị ZL CRM từ chối',
};

export const INTENT_VI: Record<string, string> = {
  chao_hoi: 'chào hỏi', hoi_gia: 'hỏi giá', tu_van: 'cần tư vấn', mua: 'muốn đăng ký', phan_doi: 'do dự / phản đối',
  chot_don: 'chốt đơn', dat_lich: 'đặt lịch', sau_ban: 'hỗ trợ sau mua', khac: 'khác',
};

interface RunRow {
  id: string;
  orgId: string;
  conversationId: string;
  messageId: string | null;
  agent: string;
  intent: string | null;
  confidence: number | null;
  model: string | null;
  draftText: string | null;
  status: string;
  shadow: boolean;
  guardrailHits: unknown;
  latencyMs: number | null;
  sources?: unknown;
  toolsCalled?: unknown;
}
const RUN_SELECT = {
  id: true, orgId: true, conversationId: true, messageId: true, agent: true, intent: true, confidence: true, model: true,
  draftText: true, status: true, shadow: true, guardrailHits: true, latencyMs: true, sources: true, toolsCalled: true,
} as const;

/** Lý do "nháp" bộ AI đã ghi (guardrailHits rule=delivery, detail "draft:a,b"). */
export function deliveryReasonsOf(hits: unknown): string[] {
  if (!Array.isArray(hits)) return [];
  const d = hits.find((h) => h && typeof h === 'object' && (h as { rule?: unknown }).rule === 'delivery') as { detail?: unknown } | undefined;
  const detail = typeof d?.detail === 'string' ? d.detail : '';
  return detail.startsWith('draft:') ? detail.slice(6).split(',').filter(Boolean) : [];
}

/** Dòng "vì sao" hiện dưới nháp. Thuần. */
/** Tiêu đề các nguồn tri thức của lượt (bước 8), không trùng, giữ thứ tự. */
export function sourceTitlesOf(sources: unknown): string[] {
  if (!Array.isArray(sources)) return [];
  const t = sources.map((s) => (s && typeof s === 'object' ? (s as { title?: unknown }).title : null)).filter((x): x is string => typeof x === 'string' && x.trim().length > 0);
  return [...new Set(t)].slice(0, 5);
}

/** "Việc AI đã làm" (bước 9): công cụ ghi đã chạy (done) / đề xuất (proposed), từ AgentRun.toolsCalled. Thuần. */
export function actionNotesOf(toolsCalled: unknown): string[] {
  if (!Array.isArray(toolsCalled)) return [];
  return toolsCalled
    .filter((t): t is { status: string; detail: string } => !!t && typeof t === 'object'
      && ((t as { status?: unknown }).status === 'done' || (t as { status?: unknown }).status === 'proposed')
      && typeof (t as { detail?: unknown }).detail === 'string' && (t as { detail: string }).detail.trim().length > 0)
    .map((t) => t.detail.trim())
    .slice(0, 5);
}

export function draftRationale(run: Pick<RunRow, 'intent' | 'confidence' | 'agent'> & { sources?: unknown; toolsCalled?: unknown }, reasons: string[]): string {
  const parts = ['Trợ lý AI (OmniChat)'];
  if (run.intent) parts.push(`ý định: ${INTENT_VI[run.intent] ?? run.intent}`);
  if (typeof run.confidence === 'number') parts.push(`tự tin ${Math.round(run.confidence * 100)}%`);
  const src = sourceTitlesOf(run.sources);
  if (src.length) parts.push(`nguồn: ${src.join(', ')}`);
  const acts = actionNotesOf(run.toolsCalled);
  if (acts.length) parts.push(`AI đã làm: ${acts.join('; ')}`);
  const why = [...new Set(reasons)].map((r) => REASON_VI[r] ?? r);
  if (why.length) parts.push(`để nháp vì: ${why.join(', ')}`);
  return parts.join(' · ');
}
const skillsOf = (agent: string) => agent.split(':').slice(1).filter(Boolean);

/**
 * Đưa nháp của một lượt AI lên thanh nháp (AutoReplyDraft, id = id lượt). Nháp đang chờ khác của hội thoại → superseded.
 * Gọi lại → không tạo thêm. Lượt chạy bóng / không có nháp → bỏ qua.
 */
export async function draftToBar(run: RunRow, reasons: string[], emit?: Emit, db = prisma): Promise<boolean> {
  if (run.shadow || !run.draftText?.trim()) return false;
  const exists = await db.autoReplyDraft.findUnique({ where: { id: run.id }, select: { id: true } });
  if (exists) return false;
  const conv = await db.conversation.findUnique({ where: { id: run.conversationId }, select: { contactId: true } });
  const rationale = draftRationale(run, reasons);
  const playbookUsed = skillsOf(run.agent);
  let draft: { id: string; content: string; createdAt: Date };
  try {
    [, draft] = await db.$transaction([
      db.autoReplyDraft.updateMany({ where: { conversationId: run.conversationId, state: 'pending' }, data: { state: 'superseded' } }),
      db.autoReplyDraft.create({
        data: {
          id: run.id,
          orgId: run.orgId,
          conversationId: run.conversationId,
          contactId: conv?.contactId ?? null,
          sourceMessageId: run.messageId ?? '',
          content: run.draftText,
          rationale,
          playbookUsed,
          provider: 'omnichat',
          model: run.model,
          latencyMs: run.latencyMs,
        },
        select: { id: true, content: true, createdAt: true },
      }),
    ]);
  } catch (err) {
    if (err instanceof Prisma.PrismaClientKnownRequestError && err.code === 'P2002') return false; // hai lần gọi song song
    throw err;
  }
  emit?.(run.orgId, 'autoreply:draft', {
    draftId: draft.id, conversationId: run.conversationId, content: draft.content, rationale, playbookUsed, createdAt: draft.createdAt.toISOString(),
    provider: 'omnichat', // bước 10: thanh nháp AI mới (độ tự tin, nguồn, Gửi / Sửa / Bỏ)
  });
  return true;
}

/** Lượt vừa ghi (route POST /runs): drafted, không chạy bóng, không xin tự gửi → lên thanh nháp. */
export async function draftRunToBar(runId: string, emit?: Emit, db = prisma): Promise<boolean> {
  const run = await db.agentRun.findUnique({ where: { id: runId }, select: RUN_SELECT }) as RunRow | null;
  if (!run || run.status !== 'drafted' || run.shadow) return false;
  return draftToBar(run, deliveryReasonsOf(run.guardrailHits), emit, db);
}

/**
 * Chốt chặn thứ hai — điều kiện tự gửi đọc lại từ DB. Trả mọi lý do KHÔNG được gửi (rỗng = được). Thuần.
 * Không xét nội dung (đã ở lớp kiểm tra của bộ AI) và bộ đếm tốc độ theo tài khoản (Redis của bộ AI);
 * xét lại trần theo hội thoại vì đọc được từ tin.
 */
export function sendBlockers(ctx: AgentContext, run: Pick<RunRow, 'intent' | 'confidence'>, now: Date): string[] {
  const reasons: string[] = [];
  if (ctx.conversation.channelType === 'zalo_personal' || ctx.channel.draftOnly) reasons.push('zalo_personal_never_auto');
  if (!ctx.policy.enabled) reasons.push('ai_off');
  if (ctx.policy.shadowMode) reasons.push('shadow');
  if (ctx.conversation.threadType !== 'direct') reasons.push('group');
  if (ctx.channel.autonomyLevel < 1) reasons.push('autonomy_0');
  if (ctx.channel.status !== 'active') reasons.push('channel_inactive');
  const ip = ctx.policy.intents.find((i) => i.intent === run.intent);
  if (!ip || !ip.autoSend) reasons.push('intent_not_enabled');
  else if ((run.confidence ?? 0) < ip.minConfidence) reasons.push('below_min_confidence');
  if (!ctx.policy.withinActiveHours) reasons.push('outside_hours');
  if (ctx.channel.windowOpen === false) reasons.push('window_closed');
  if (ctx.contact?.consentRevoked) reasons.push('consent_revoked');
  if (ctx.conversation.handledBy === 'human') reasons.push('human_handling');
  if (ctx.openHandoff) reasons.push('open_handoff');
  const tenMinAgo = now.getTime() - 10 * 60_000;
  if (ctx.messages.filter((m) => m.direction === 'outbound' && m.origin === 'ai' && Date.parse(m.sentAt) >= tenMinAgo).length >= 3) {
    reasons.push('rate_limit_conversation');
  }
  return reasons;
}

export interface SendRunDeps {
  emit?: Emit;
  send?: (input: SendToChannelInput, deps: ChannelSendDeps) => ReturnType<typeof sendToChannel>;
  loadContext?: (conversationId: string, now: Date) => Promise<AgentContext>;
  now?: () => Date;
  db?: typeof prisma;
}

/** Tự gửi một lượt AI (bộ AI gọi khi lớp kiểm tra trả auto_send). */
export async function sendAgentRun(runId: string, deps: SendRunDeps = {}): Promise<AgentSendResult> {
  const db = deps.db ?? prisma;
  const now = deps.now ?? (() => new Date());
  const run = await db.agentRun.findUnique({ where: { id: runId }, select: RUN_SELECT }) as RunRow | null;
  if (!run) throw new AgentBridgeError(404, 'Không tìm thấy lượt AI');
  if (['approved', 'sent', 'rejected'].includes(run.status)) return { runId, status: 'duplicate', reason: run.status };
  if (run.status !== 'drafted' || !run.draftText?.trim()) throw new AgentBridgeError(409, 'Lượt AI này không có nháp để gửi');
  if (run.shadow) throw new AgentBridgeError(409, 'Lượt chạy bóng không bao giờ được gửi');
  if (!run.messageId) throw new AgentBridgeError(409, 'Lượt AI thiếu tin khách kích hoạt');

  const ctx = await (deps.loadContext ?? loadAgentContext)(run.conversationId, now());
  // Hội thoại đã đi tiếp (khách nhắn thêm → lượt sau lo; người / AI đã trả lời) → bỏ, không nháp.
  const last = ctx.messages.at(-1);
  if (ctx.lastInbound?.messageId !== run.messageId || (last && last.direction === 'outbound')) {
    return { runId, status: 'stale', reason: last?.direction === 'outbound' ? 'answered' : 'newer_message' };
  }

  const blockers = sendBlockers(ctx, run, now());
  if (blockers.length) {
    await draftToBar(run, blockers, deps.emit, db);
    logger.info(`[agent-send] lượt ${runId} không tự gửi: ${blockers.join(',')} → thanh nháp`);
    return { runId, status: 'drafted', reason: blockers.join(',') };
  }

  // Giành quyền gửi: chỉ một yêu cầu đổi được drafted → approved.
  const claimed = await db.agentRun.updateMany({ where: { id: runId, status: 'drafted' }, data: { status: 'approved', reviewedBy: 'ai:auto', reviewedAt: now() } });
  if (claimed.count === 0) return { runId, status: 'duplicate' };

  const fallback = async (reason: string) => {
    await db.agentRun.updateMany({ where: { id: runId, status: 'approved' }, data: { status: 'drafted', reviewedBy: null, reviewedAt: null } });
    await draftToBar({ ...run, status: 'drafted' }, [reason], deps.emit, db);
  };

  let msg: Awaited<ReturnType<typeof sendToChannel>>;
  try {
    msg = await (deps.send ?? sendToChannel)(
      { conversationId: run.conversationId, orgId: run.orgId, content: run.draftText, origin: 'ai', agentRunId: run.id, messageId: run.id },
      { ...(deps.emit ? { emit: deps.emit } : {}), db, now },
    );
  } catch (err) {
    if (err instanceof ChannelSendRejected) {
      // Chưa tạo tin, chưa gửi (cửa sổ đóng, quá dài, kênh ngừng…) → người xử lý.
      await fallback(err.code === 'WINDOW_CLOSED' ? 'window_closed' : 'send_failed');
      return { runId, status: 'drafted', reason: err.code };
    }
    if (err instanceof Prisma.PrismaClientKnownRequestError && err.code === 'P2002') return { runId, status: 'duplicate' }; // tin id lượt đã có
    throw err;
  }

  if (msg.sendStatus === 'failed') {
    await fallback('send_failed');
    deps.emit?.(run.orgId, 'agent:run', { conversationId: run.conversationId, runId, status: 'drafted' });
    return { runId, status: 'failed', reason: msg.sendError ?? 'send_failed', messageId: msg.id };
  }
  const sent = msg.sendStatus !== 'sending';
  await db.agentRun.update({ where: { id: runId }, data: { finalText: run.draftText, ...(sent ? { status: 'sent' } : {}) } });
  deps.emit?.(run.orgId, 'agent:run', { conversationId: run.conversationId, runId, status: sent ? 'sent' : 'approved' });
  logger.info(`[agent-send] lượt ${runId} đã tự gửi (${msg.sendStatus}) tin ${msg.id}`);
  return { runId, status: sent ? 'sent' : 'unknown', messageId: msg.id };
}

