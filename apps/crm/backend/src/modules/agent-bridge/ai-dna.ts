/**
 * ai-dna.ts — Lô 11 (09/12/2026): Xưởng DNA doanh nghiệp.
 *
 * Mỗi tổ chức có DNA riêng (thay skill `taki-dna` mặc định của bản cài), chia 8 mục cố định. Vòng đời:
 *   1. Chủ / quản trị mở bản nháp (chép từ bản đang dùng, hoặc rỗng).
 *   2. Dán giới thiệu (website, fanpage, lời tự kể) → bộ AI soạn các mục chưa duyệt (job 'dna' trên hàng agent-assist).
 *   3. Sửa, duyệt TỪNG mục. Sửa chữ một mục → mục đó về "chưa duyệt".
 *   4. CHỦ kích hoạt: mọi mục bắt buộc có chữ, mọi mục có chữ đã duyệt → thành bản đang dùng (phiên bản mới), bản cũ
 *      lưu trữ, và TẮT MỌI Ô TỰ GỬI của tổ chức. Muốn bật lại phải chạy bóng lại đủ ngày / lượt và chạy eval SAU mốc
 *      kích hoạt (ai-settings.ts đọc `activatedAt`).
 *
 * Bộ AI nhận DNA đã ghép qua `policy.dna` (agent-bridge.ts). Chưa có bản đang dùng → null → bộ AI dùng DNA mặc định.
 * Danh sách mục khớp `DNA_SECTIONS` của channel-sdk (test hợp đồng đối chiếu).
 */
import { prisma } from '../../shared/database/prisma-client.js';
import { logActivity } from '../activity/activity-logger.js';
import type { PolicyDna } from './agent-policy.js';
import {
  activationProblems, AI_MAX_PER_HOUR, cleanDnaText, composeDna, DNA_INTRO_MAX, DNA_KEYS, DNA_SECTIONS, DNA_WAIT_MS, DnaError, sectionsOf, specOf, validateDnaResult,
} from './ai-dna-text.js';
import type { StaffUser } from './agent-handoff.js';
import { AssistBusTimeout, defaultAssistBus, type AssistBus } from './assistant.js';

type Db = typeof prisma;
type Emit = (orgId: string, event: string, payload: unknown) => void;

export * from './ai-dna-text.js';
const KEYS = DNA_KEYS;
const clean = cleanDnaText;
const isAdmin = (u: StaffUser) => u.role === 'owner' || u.role === 'admin';

/** DNA đang dùng của tổ chức (cho ngữ cảnh bộ AI). Không có → null. */
export async function loadPolicyDna(orgId: string, db: Db = prisma): Promise<PolicyDna | null> {
  const row = await db.aiDnaVersion.findFirst({ where: { orgId, status: 'active' }, select: { version: true, sections: true } });
  return row ? composeDna(row.version, sectionsOf(row.sections)) : null;
}

/** Mốc kích hoạt DNA đang dùng (cổng tự gửi: chạy bóng và eval phải SAU mốc này). */
export async function dnaActivatedAt(db: Db, orgId: string): Promise<Date | null> {
  const row = await db.aiDnaVersion.findFirst({ where: { orgId, status: 'active' }, select: { activatedAt: true } });
  return row?.activatedAt ?? null;
}

type Row = { id: string; version: number; status: string; sections: unknown; createdBy: string; approvedBy: string | null; activatedAt: Date | null; createdAt: Date; updatedAt: Date };
function view(r: Row) {
  const sections = sectionsOf(r.sections);
  return {
    id: r.id, version: r.version, status: r.status, sections,
    createdBy: r.createdBy, approvedBy: r.approvedBy,
    activatedAt: r.activatedAt?.toISOString() ?? null, createdAt: r.createdAt.toISOString(), updatedAt: r.updatedAt.toISOString(),
    problems: activationProblems(sections),
  };
}

export interface DnaDeps { db?: Db; now?: () => Date; emit?: Emit; bus?: AssistBus | null; waitMs?: number }

/** Trang DNA: bản đang dùng, bản nháp, lịch sử, danh sách mục. */
export async function getDna(user: StaffUser, deps: DnaDeps = {}) {
  const db = deps.db ?? prisma;
  const rows = await db.aiDnaVersion.findMany({ where: { orgId: user.orgId }, orderBy: { version: 'desc' }, take: 30 });
  const active = rows.find((r) => r.status === 'active');
  const draft = rows.find((r) => r.status === 'draft');
  return {
    spec: DNA_SECTIONS,
    active: active ? view(active) : null,
    draft: draft ? view(draft) : null,
    history: rows.map((r) => ({ id: r.id, version: r.version, status: r.status, activatedAt: r.activatedAt?.toISOString() ?? null, approvedBy: r.approvedBy, createdAt: r.createdAt.toISOString() })),
    usingDefault: !active,
    canActivate: user.role === 'owner',
  };
}

async function draftOf(db: Db, orgId: string) {
  const d = await db.aiDnaVersion.findFirst({ where: { orgId, status: 'draft' } });
  if (!d) throw new DnaError(404, 'Chưa có bản nháp DNA — bấm "Soạn phiên bản mới" trước');
  return d;
}

/** Mở bản nháp: chép từ bản đang dùng (giữ trạng thái duyệt) hoặc rỗng. Đã có nháp → trả nháp đó. */
export async function startDraft(user: StaffUser, deps: DnaDeps = {}) {
  const db = deps.db ?? prisma;
  const orgId = user.orgId;
  const cur = await db.aiDnaVersion.findFirst({ where: { orgId, status: 'draft' } });
  if (cur) return view(cur);
  const [active, last] = await Promise.all([
    db.aiDnaVersion.findFirst({ where: { orgId, status: 'active' }, select: { sections: true } }),
    db.aiDnaVersion.findFirst({ where: { orgId }, orderBy: { version: 'desc' }, select: { version: true } }),
  ]);
  try {
    const row = await db.aiDnaVersion.create({
      data: { orgId, version: (last?.version ?? 0) + 1, status: 'draft', sections: sectionsOf(active?.sections ?? []) as never, createdBy: user.id },
    });
    logActivity({ orgId, userId: user.id, action: 'ai_dna_update', entityType: 'ai_dna', entityId: row.id, details: { op: 'draft', version: row.version } });
    return view(row);
  } catch (err) {
    // Hai người bấm cùng lúc → index một phần chặn bản nháp thứ hai.
    if ((err as { code?: string }).code === 'P2002') return view(await draftOf(db, orgId));
    throw err;
  }
}

/** Kiểm thân PATCH một mục. Thuần. */
export function validateSectionPatch(key: string, body: unknown): { text?: string; approved?: boolean } {
  const spec = specOf(key);
  if (!spec) throw new DnaError(400, 'Mục DNA không tồn tại');
  const b = (body ?? {}) as Record<string, unknown>;
  const out: { text?: string; approved?: boolean } = {};
  if (b.text !== undefined) {
    if (typeof b.text !== 'string') throw new DnaError(400, 'text phải là chữ');
    if (b.text.length > spec.maxChars * 2) throw new DnaError(400, `Mục "${spec.label}" tối đa ${spec.maxChars} ký tự`);
    const t = clean(b.text, Number.MAX_SAFE_INTEGER);
    if (t.length > spec.maxChars) throw new DnaError(400, `Mục "${spec.label}" tối đa ${spec.maxChars} ký tự (đang ${t.length})`);
    out.text = t;
  }
  if (b.approved !== undefined) {
    if (typeof b.approved !== 'boolean') throw new DnaError(400, 'approved phải là true/false');
    out.approved = b.approved;
  }
  if (out.text === undefined && out.approved === undefined) throw new DnaError(400, 'Cần text hoặc approved');
  return out;
}

/** Sửa / duyệt một mục của bản nháp. Đổi chữ mà không kèm approved → về "chưa duyệt". */
export async function updateSection(user: StaffUser, key: string, body: unknown, deps: DnaDeps = {}) {
  const db = deps.db ?? prisma;
  const patch = validateSectionPatch(key, body);
  const d = await draftOf(db, user.orgId);
  const sections = sectionsOf(d.sections).map((s) => {
    if (s.key !== key) return s;
    const changed = patch.text !== undefined && patch.text !== s.text;
    const text = patch.text ?? s.text;
    const approved = (patch.approved ?? (changed ? false : s.approved)) && Boolean(text);
    return { ...s, text, approved, source: changed ? 'manual' as const : s.source };
  });
  if (patch.approved && !sections.find((s) => s.key === key)!.text) throw new DnaError(422, 'Mục trống thì không duyệt được');
  const row = await db.aiDnaVersion.update({ where: { id: d.id }, data: { sections: sections as never } });
  return view(row);
}

const aiCalls = new Map<string, number[]>();
export function resetDnaSlots() { aiCalls.clear(); }
function takeAiSlot(orgId: string, now: number): boolean {
  const list = (aiCalls.get(orgId) ?? []).filter((t) => now - t < 3_600_000);
  if (list.length >= AI_MAX_PER_HOUR) { aiCalls.set(orgId, list); return false; }
  list.push(now);
  aiCalls.set(orgId, list);
  return true;
}

/**
 * AI soạn các mục CHƯA DUYỆT của bản nháp từ phần giới thiệu + kho tri thức. Mục AI trả rỗng → giữ chữ cũ.
 * Mục AI viết → "chưa duyệt", nguồn ai.
 */
export async function aiDraftDna(user: StaffUser, body: unknown, deps: DnaDeps = {}) {
  const db = deps.db ?? prisma;
  const now = deps.now ?? (() => new Date());
  const b = (body ?? {}) as Record<string, unknown>;
  const intro = typeof b.intro === 'string' ? b.intro.trim() : '';
  if (b.intro !== undefined && typeof b.intro !== 'string') throw new DnaError(400, 'intro phải là chữ');
  if (intro.length > DNA_INTRO_MAX) throw new DnaError(400, `Phần giới thiệu tối đa ${DNA_INTRO_MAX} ký tự`);
  const d = await draftOf(db, user.orgId);
  const sections = sectionsOf(d.sections);
  const approved = Object.fromEntries(sections.filter((s) => s.approved).map((s) => [s.key, s.text]));
  if (Object.keys(approved).length === KEYS.length) throw new DnaError(422, 'Mọi mục đã duyệt, không còn mục nào để AI soạn');

  const settings = await db.agentSettings.findUnique({ where: { orgId: user.orgId }, select: { dailyBudgetUsd: true } });
  const bus = deps.bus !== undefined ? deps.bus : await defaultAssistBus();
  if (!bus) throw new DnaError(503, 'Bộ AI chưa được nối (chưa cấu hình bus)');
  if ((await bus.workers().catch(() => 0)) === 0) throw new DnaError(503, 'Bộ AI đang tắt — thử lại sau');
  if (!takeAiSlot(user.orgId, now().getTime())) throw new DnaError(429, `AI soạn DNA tối đa ${AI_MAX_PER_HOUR} lần mỗi giờ — đợi một lúc rồi thử lại`);

  const budget = Number(String(settings?.dailyBudgetUsd ?? 0));
  const job = { orgId: user.orgId, intro, approved, dailyBudgetUsd: Number.isFinite(budget) && budget >= 0 ? budget : 0, requestedBy: user.id };
  let raw: unknown;
  try {
    raw = await bus.run(job, deps.waitMs ?? DNA_WAIT_MS, 'dna');
  } catch (err) {
    if (err instanceof AssistBusTimeout) throw new DnaError(504, 'Bộ AI không soạn kịp — thử lại sau');
    throw new DnaError(502, 'Bộ AI gặp lỗi khi soạn DNA — thử lại sau');
  }
  const res = validateDnaResult(raw);
  if (!res) throw new DnaError(502, 'Bộ AI trả kết quả sai định dạng');
  logActivity({
    orgId: user.orgId, userId: user.id, action: 'ai_dna_update', entityType: 'ai_dna', entityId: d.id,
    details: { op: 'ai', ok: res.ok, filled: res.ok ? Object.keys(res.sections).filter((k) => res.sections[k]?.trim()) : [], costUsd: res.costUsd, introChars: intro.length },
  });
  if (!res.ok) throw new DnaError(422, res.message);

  // Đọc lại bản nháp (có thể đã bị sửa trong lúc chờ AI) rồi chỉ ghi vào mục vẫn chưa duyệt.
  const fresh = await draftOf(db, user.orgId);
  let filled = 0;
  const merged = sectionsOf(fresh.sections).map((s) => {
    const t = clean(res.sections[s.key] ?? '', specOf(s.key)!.maxChars);
    if (s.approved || !t) return s;
    filled++;
    return { ...s, text: t, approved: false, source: 'ai' as const };
  });
  const row = await db.aiDnaVersion.update({ where: { id: fresh.id }, data: { sections: merged as never } });
  return { ...view(row), filled, costUsd: res.costUsd };
}

/**
 * CHỦ kích hoạt bản nháp → bản đang dùng. Bản cũ lưu trữ. Tắt mọi ô tự gửi của tổ chức (DNA đổi → câu trả lời đổi →
 * phải chạy bóng + eval lại rồi mới bật).
 */
export async function activateDna(user: StaffUser, deps: DnaDeps = {}) {
  const db = deps.db ?? prisma;
  const now = (deps.now ?? (() => new Date()))();
  if (user.role !== 'owner') throw new DnaError(403, 'Chỉ chủ doanh nghiệp được kích hoạt DNA');
  const d = await draftOf(db, user.orgId);
  const sections = sectionsOf(d.sections);
  const problems = activationProblems(sections);
  if (problems.length) throw new DnaError(422, `Chưa kích hoạt được: ${problems.join('; ')}`);
  if (!composeDna(d.version, sections)) throw new DnaError(422, 'DNA trống');

  const autoOff = await db.$transaction(async (tx) => {
    await tx.aiDnaVersion.updateMany({ where: { orgId: user.orgId, status: 'active' }, data: { status: 'archived' } });
    await tx.aiDnaVersion.update({ where: { id: d.id }, data: { status: 'active', approvedBy: user.id, activatedAt: now, sections: sections as never } });
    const off = await tx.agentIntentPolicy.updateMany({ where: { orgId: user.orgId, autoSend: true }, data: { autoSend: false, updatedBy: user.id } });
    await tx.channelAccount.updateMany({ where: { orgId: user.orgId, autonomyLevel: { gt: 0 } }, data: { autonomyLevel: 0 } });
    return off.count;
  });
  logActivity({ orgId: user.orgId, userId: user.id, action: 'ai_dna_update', entityType: 'ai_dna', entityId: d.id, details: { op: 'activate', version: d.version, autoSendOff: autoOff } });
  deps.emit?.(user.orgId, 'agent:settings', { changed: ['dna', ...(autoOff ? ['autonomy'] : [])] });
  return { ...(await getDna(user, { db })), autoSendOff: autoOff };
}

/** Bỏ bản nháp. */
export async function discardDraft(user: StaffUser, deps: DnaDeps = {}) {
  const db = deps.db ?? prisma;
  const d = await draftOf(db, user.orgId);
  await db.aiDnaVersion.delete({ where: { id: d.id } });
  logActivity({ orgId: user.orgId, userId: user.id, action: 'ai_dna_update', entityType: 'ai_dna', entityId: d.id, details: { op: 'discard', version: d.version } });
  return { ok: true };
}

export function assertDnaAdmin(user: StaffUser) {
  if (!isAdmin(user)) throw new DnaError(403, 'Chỉ chủ và quản trị được sửa DNA');
}
