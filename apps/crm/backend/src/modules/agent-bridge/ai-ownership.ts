/**
 * ai-ownership.ts — TAKI OmniChat GĐ3 bước 13 (ADR 0015): gộp AI cũ, MỖI TIN KHÁCH CHỈ MỘT AI LO.
 *
 * Ba AI từng cùng đọc tin khách:
 *   1. Nháp 1-1 Zalo của ZL CRM (ai/auto-reply/draft-service.ts) — "AI cũ".
 *   2. Bộ AI chung GĐ3 (apps/brain) — "AI mới", đọc bus.
 *   3. Agentic AI (hệ thống cũ ~/TAKI-Agentic-AI, orchestrator): `zalo.sync` hỏi ZL CRM 2 phút/lần + bot Messenger riêng (Graph API của Meta).
 *
 * Luật (một nơi duy nhất, cả hai phía dùng chung qua hàm thuần + route nội bộ):
 *   - Zalo 1-1, theo TỪNG NICK: cờ `channel_accounts.config.omnichat.zaloDraft`. Nick có cờ VÀ AI mới đang bật thật (enabled,
 *     không chạy bóng) → AI mới soạn nháp, AI cũ im. Thiếu một trong hai → AI cũ soạn như trước, AI mới chỉ chạy bóng trên
 *     nick đó (ghi lại để đo, không hiện nháp) — không bao giờ có hai thanh nháp. Zalo cá nhân vẫn luôn chỉ nháp.
 *   - Nick do AI mới lo → Agentic AI bỏ qua nick đó trong `zalo.sync` (không đọc tin, không follow-up, không tự trả lời).
 *   - Fanpage đã nối qua Chatwoot (tài khoản kênh messenger còn hoạt động) → Agentic AI không trả lời Messenger trên Trang đó
 *     (bot, chăm khách, follow-up). Không cần bật AI mới: Trang ở Chatwoot thì nhân viên làm ở ZL CRM.
 *   - Tự trả lời nhóm Zalo (group-service) GIỮ NGUYÊN — không thuộc bước này.
 * Không đổi DB: cờ nằm trong cột `config` (JSON) đã có.
 */
import { Prisma } from '@prisma/client';
import { prisma } from '../../shared/database/prisma-client.js';
import { logActivity } from '../activity/activity-logger.js';
import { AgentBridgeError } from './agent-bridge.js';
import type { AgentPolicy } from './agent-policy.js';
import type { StaffUser } from './agent-handoff.js';

type Db = typeof prisma;
export type DraftOwner = 'omnichat' | 'legacy';

type Obj = Record<string, unknown>;
const obj = (v: unknown): Obj => (v && typeof v === 'object' && !Array.isArray(v) ? (v as Obj) : {});

/** Cờ "chuyển nháp Zalo của nick này sang AI mới" trong channel_accounts.config. Thuần. */
export function readZaloDraftFlag(config: unknown): boolean {
  return obj(obj(config).omnichat).zaloDraft === true;
}

/** config mới với cờ đã đặt (giữ nguyên mọi khoá khác). Thuần. */
export function withZaloDraftFlag(config: unknown, on: boolean, by: string, at: Date): Obj {
  const c = obj(config);
  return { ...c, omnichat: { ...obj(c.omnichat), zaloDraft: on, updatedBy: by, updatedAt: at.toISOString() } };
}

/** AI nào soạn nháp Zalo 1-1 cho một nick. AI mới chỉ nhận khi: bật thật (không chạy bóng) + nick có cờ. Thuần. */
export function zaloDraftOwner(settings: { enabled: boolean; shadowMode: boolean } | null, flag: boolean): DraftOwner {
  return settings?.enabled === true && settings.shadowMode === false && flag ? 'omnichat' : 'legacy';
}

/**
 * Chính sách đưa cho AI mới theo chủ nháp: AI cũ đang lo → ép chạy bóng (AI mới vẫn soạn để đo, nhưng không hiện nháp,
 * không gửi, không ghi công cụ). Thuần.
 */
export function policyForOwner(policy: AgentPolicy, owner: DraftOwner): AgentPolicy {
  return owner === 'legacy' && !policy.shadowMode ? { ...policy, shadowMode: true } : policy;
}

const SETTINGS_SELECT = { enabled: true, shadowMode: true } as const;

/** Nháp Zalo 1-1 của nick này do ai soạn (draft-service gọi trước khi gọi AI cũ). Nick chưa có tài khoản kênh → AI cũ. */
export async function zaloDraftOwnerFor(orgId: string, zaloAccountId: string, db: Db = prisma): Promise<DraftOwner> {
  const [settings, account] = await Promise.all([
    db.agentSettings.findUnique({ where: { orgId }, select: SETTINGS_SELECT }),
    db.channelAccount.findFirst({ where: { orgId, zaloAccountId }, select: { config: true } }),
  ]);
  return zaloDraftOwner(settings, readZaloDraftFlag(account?.config));
}

/** Kênh nào AI mới đang lo — Agentic AI hỏi 2 phút/lần để im lặng đúng chỗ (route nội bộ GET /api/internal/agent/ownership). */
export interface AgentOwnership {
  generatedAt: string;
  /** Nick Zalo (zalo_accounts.id — cùng id Agentic AI đọc từ Public API) do AI mới soạn nháp. */
  zaloAccountIds: string[];
  /** Fanpage (page id của Facebook) nối qua Chatwoot, tài khoản kênh còn hoạt động. */
  messengerPageIds: string[];
}

/** Đọc page id Facebook mà lần đồng bộ Chatwoot đã lưu (channel_accounts.config.chatwoot.pageId). Thuần. */
export function pageIdOf(config: unknown): string | null {
  const id = obj(obj(config).chatwoot).pageId;
  return typeof id === 'string' && /^\d{5,30}$/.test(id) ? id : null;
}

/**
 * Mọi tổ chức (máy chủ một khách hàng — route nội bộ chỉ loopback). Fanpage: tính cả khi AI mới đang tắt, vì Trang đã ở
 * Chatwoot thì người làm ở ZL CRM; Zalo: chỉ nick AI mới đang thật sự soạn nháp.
 */
export async function loadOwnership(db: Db = prisma, now = new Date()): Promise<AgentOwnership> {
  const [settings, zalo, pages] = await Promise.all([
    db.agentSettings.findMany({ select: { orgId: true, ...SETTINGS_SELECT } }),
    db.channelAccount.findMany({
      where: { type: 'zalo_personal', zaloAccountId: { not: null }, status: { not: 'archived' } },
      select: { orgId: true, zaloAccountId: true, config: true },
    }),
    db.channelAccount.findMany({
      where: { type: 'messenger', status: 'active', externalAccountId: { startsWith: 'chatwoot:' } },
      select: { config: true },
    }),
  ]);
  const byOrg = new Map(settings.map((s) => [s.orgId, s]));
  return {
    generatedAt: now.toISOString(),
    zaloAccountIds: zalo
      .filter((z) => zaloDraftOwner(byOrg.get(z.orgId) ?? null, readZaloDraftFlag(z.config)) === 'omnichat')
      .map((z) => z.zaloAccountId!)
      .sort(),
    messengerPageIds: [...new Set(pages.map((p) => pageIdOf(p.config)).filter((x): x is string => !!x))].sort(),
  };
}

/** Body bật / tắt cờ cho một nick → { channelAccountId, omnichat }. Sai → 400. Thuần. */
export function validateZaloDraftPatch(body: unknown): { channelAccountId: string; omnichat: boolean } {
  const b = obj(body);
  if (typeof b.channelAccountId !== 'string' || !b.channelAccountId || b.channelAccountId.length > 64) {
    throw new AgentBridgeError(400, 'Thiếu channelAccountId');
  }
  if (typeof b.omnichat !== 'boolean') throw new AgentBridgeError(400, 'omnichat phải là true/false');
  return { channelAccountId: b.channelAccountId, omnichat: b.omnichat };
}

/**
 * Chuyển nháp Zalo 1-1 của một nick sang AI mới (hoặc trả về AI cũ). Owner / admin (route kiểm). Chỉ đổi người soạn NHÁP —
 * Zalo cá nhân vẫn không bao giờ tự gửi. Ghi nhật ký `ai_zalo_draft_owner`.
 */
export async function setZaloDraftOwner(user: StaffUser, body: unknown, deps: { db?: Db; now?: () => Date; emit?: (orgId: string, event: string, payload: unknown) => void } = {}) {
  if (user.role !== 'owner' && user.role !== 'admin') throw new AgentBridgeError(403, 'Chỉ chủ tài khoản hoặc quản trị được đổi');
  const db = deps.db ?? prisma;
  const now = (deps.now ?? (() => new Date()))();
  const { channelAccountId, omnichat } = validateZaloDraftPatch(body);
  const acc = await db.channelAccount.findFirst({
    where: { id: channelAccountId, orgId: user.orgId },
    select: { id: true, type: true, config: true, displayName: true },
  });
  if (!acc) throw new AgentBridgeError(404, 'Không tìm thấy nick Zalo');
  if (acc.type !== 'zalo_personal') throw new AgentBridgeError(422, 'Chỉ áp dụng cho nick Zalo cá nhân');
  const before = readZaloDraftFlag(acc.config);
  if (before !== omnichat) {
    await db.channelAccount.update({
      where: { id: acc.id },
      data: { config: withZaloDraftFlag(acc.config, omnichat, user.id, now) as Prisma.InputJsonValue },
    });
    logActivity({
      orgId: user.orgId, userId: user.id, action: 'ai_zalo_draft_owner', entityType: 'channel_account', entityId: acc.id,
      details: { from: before ? 'omnichat' : 'legacy', to: omnichat ? 'omnichat' : 'legacy' },
    });
    deps.emit?.(user.orgId, 'agent:settings', { changed: ['zaloDraftOwner'] });
  }
  return { channelAccountId: acc.id, omnichat };
}

/**
 * Đối soát "mỗi tin khách đúng một AI": số nháp AI cũ trong khoảng [since, now) mà cùng hội thoại có lượt AI mới HIỆN RA
 * (không chạy bóng, không phải Trợ lý) trong vòng 15 phút. Phải luôn bằng 0; khác 0 = có chỗ hai AI cùng soạn.
 * Nháp của AI mới cũng nằm ở auto_reply_drafts (thanh nháp chung, bước 6: provider = 'omnichat') → loại ra.
 */
export async function countDoubleDrafts(orgId: string, since: Date, db: Db = prisma): Promise<number> {
  const rows = await db.$queryRaw<{ n: bigint | number }[]>`
    SELECT COUNT(DISTINCT d.id) AS n
    FROM auto_reply_drafts d
    JOIN agent_runs r ON r.conversation_id = d.conversation_id
      AND r.shadow = false AND r.agent <> 'assistant'
      AND r.status IN ('drafted', 'sent', 'approved', 'rejected')
      AND r.created_at BETWEEN d.created_at - INTERVAL '15 minutes' AND d.created_at + INTERVAL '15 minutes'
    WHERE d.org_id = ${orgId} AND d.created_at >= ${since} AND d.provider IS DISTINCT FROM 'omnichat'`;
  return Number(rows[0]?.n ?? 0);
}
