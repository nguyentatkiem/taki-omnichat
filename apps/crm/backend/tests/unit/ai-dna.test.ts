/**
 * Lô 11: Xưởng DNA doanh nghiệp — vòng đời bản nháp, duyệt từng mục, AI soạn, kích hoạt (tắt tự gửi), cổng tự gửi.
 */
import { beforeEach, describe, expect, it, vi } from 'vitest';
vi.mock('../../src/shared/database/prisma-client.js', () => ({ prisma: {} }));
vi.mock('../../src/modules/activity/activity-logger.js', () => ({ logActivity: vi.fn() }));
import {
  activateDna, activationProblems, aiDraftDna, composeDna, discardDraft, DNA_SECTIONS, DnaError, getDna, resetDnaSlots,
  sectionsOf, startDraft, updateSection, validateDnaResult,
} from '../../src/modules/agent-bridge/ai-dna.js';
import { evalGate } from '../../src/modules/agent-bridge/ai-settings.js';
import { buildAgentPolicy } from '../../src/modules/agent-bridge/agent-policy.js';

const owner = { id: 'u1', orgId: 'o1', role: 'owner' };
const admin = { id: 'u2', orgId: 'o1', role: 'admin' };
const NOW = new Date('2026-12-09T03:00:00.000Z');

function fakeDb() {
  const rows: any[] = [];
  const policies = [
    { orgId: 'o1', channelAccountId: 'c1', intent: 'hoi_gia', autoSend: true },
    { orgId: 'o1', channelAccountId: 'c1', intent: 'tu_van', autoSend: false },
    { orgId: 'o2', channelAccountId: 'c9', intent: 'hoi_gia', autoSend: true },
  ];
  const accounts = [{ id: 'c1', orgId: 'o1', autonomyLevel: 1 }, { id: 'c9', orgId: 'o2', autonomyLevel: 1 }];
  const match = (r: any, w: any) => Object.entries(w ?? {}).every(([k, v]) => r[k] === v);
  const stamp = (r: any) => ({ createdAt: NOW, updatedAt: NOW, approvedBy: null, activatedAt: null, ...r });
  const aiDnaVersion = {
    findFirst: vi.fn(async ({ where, orderBy }: any) => {
      const list = rows.filter((r) => match(r, where));
      if (orderBy?.version === 'desc') list.sort((a, b) => b.version - a.version);
      return list[0] ?? null;
    }),
    findMany: vi.fn(async ({ where }: any) => rows.filter((r) => match(r, where)).sort((a, b) => b.version - a.version)),
    create: vi.fn(async ({ data }: any) => {
      if (rows.some((r) => r.orgId === data.orgId && r.status === 'draft')) throw Object.assign(new Error('dup'), { code: 'P2002' });
      const r = stamp({ id: `d${rows.length + 1}`, ...data }); rows.push(r); return r;
    }),
    update: vi.fn(async ({ where, data }: any) => { const r = rows.find((x) => x.id === where.id); Object.assign(r, data); return r; }),
    updateMany: vi.fn(async ({ where, data }: any) => { const l = rows.filter((r) => match(r, where)); l.forEach((r) => Object.assign(r, data)); return { count: l.length }; }),
    delete: vi.fn(async ({ where }: any) => { rows.splice(rows.findIndex((r) => r.id === where.id), 1); }),
  };
  const db: any = {
    rows, policies, accounts, aiDnaVersion,
    agentSettings: { findUnique: vi.fn(async () => ({ dailyBudgetUsd: 3 })) },
    agentIntentPolicy: { updateMany: vi.fn(async ({ where, data }: any) => { const l = policies.filter((p) => p.orgId === where.orgId && p.autoSend === where.autoSend); l.forEach((p) => Object.assign(p, { autoSend: data.autoSend })); return { count: l.length }; }) },
    channelAccount: { updateMany: vi.fn(async ({ where, data }: any) => { const l = accounts.filter((a) => a.orgId === where.orgId && a.autonomyLevel > 0); l.forEach((a) => Object.assign(a, data)); return { count: l.length }; }) },
  };
  db.$transaction = async (fn: any) => fn(db);
  return db;
}

const fillAll = async (db: any, user = owner) => {
  for (const s of DNA_SECTIONS) if (s.required) await updateSection(user, s.key, { text: `Nội dung ${s.label}`, approved: true }, { db });
};

beforeEach(() => resetDnaSlots());

describe('Lô 11: Xưởng DNA', () => {
  it('mở bản nháp (phiên bản 1), mở lần nữa trả cùng bản nháp; chưa có DNA → dùng DNA mặc định', async () => {
    const db = fakeDb();
    expect(await getDna(owner, { db })).toMatchObject({ active: null, draft: null, usingDefault: true, canActivate: true });
    const d = await startDraft(owner, { db });
    expect(d).toMatchObject({ version: 1, status: 'draft' });
    expect(d.sections.map((s: any) => s.key)).toEqual(DNA_SECTIONS.map((s) => s.key));
    expect((await startDraft(admin, { db })).id).toBe(d.id);
    expect((await getDna(admin, { db })).canActivate).toBe(false);
  });

  it('sửa chữ một mục đã duyệt → về chưa duyệt; mục trống không duyệt được; mục lạ / quá dài bị chặn', async () => {
    const db = fakeDb();
    await startDraft(owner, { db });
    let v = await updateSection(owner, 'ten', { text: 'Spa Hoa Mai', approved: true }, { db });
    expect(v.sections[0]).toMatchObject({ text: 'Spa Hoa Mai', approved: true, source: 'manual' });
    v = await updateSection(owner, 'ten', { text: 'Spa Hoa Mai Hà Nội' }, { db });
    expect(v.sections[0]).toMatchObject({ approved: false });
    await expect(updateSection(owner, 'chinh_sach', { approved: true }, { db })).rejects.toMatchObject({ status: 422 });
    await expect(updateSection(owner, 'gia', { text: 'x' }, { db })).rejects.toBeInstanceOf(DnaError);
    await expect(updateSection(owner, 'ten', { text: 'x'.repeat(81) }, { db })).rejects.toMatchObject({ status: 400 });
  });

  it('kích hoạt: chỉ chủ; thiếu mục bắt buộc hay mục chưa duyệt thì chặn; xong thì bản cũ lưu trữ và TẮT MỌI Ô TỰ GỬI của tổ chức', async () => {
    const db = fakeDb();
    await startDraft(owner, { db });
    await expect(activateDna(owner, { db, now: () => NOW })).rejects.toThrow(/còn trống/);
    await fillAll(db);
    await updateSection(owner, 'chinh_sach', { text: 'Đổi trả 7 ngày' }, { db });
    await expect(activateDna(owner, { db, now: () => NOW })).rejects.toThrow(/Chính sách" chưa duyệt/);
    await updateSection(owner, 'chinh_sach', { approved: true }, { db });
    await expect(activateDna(admin, { db, now: () => NOW })).rejects.toMatchObject({ status: 403 });
    const emit = vi.fn();
    const r = await activateDna(owner, { db, now: () => NOW, emit });
    expect(r).toMatchObject({ autoSendOff: 1, draft: null, active: { version: 1, status: 'active', approvedBy: 'u1', activatedAt: NOW.toISOString() } });
    expect(db.policies.filter((p: any) => p.orgId === 'o1' && p.autoSend)).toHaveLength(0);
    expect(db.policies.find((p: any) => p.orgId === 'o2').autoSend).toBe(true); // tổ chức khác không bị đụng
    expect(db.accounts.find((a: any) => a.id === 'c1').autonomyLevel).toBe(0);
    expect(emit).toHaveBeenCalledWith('o1', 'agent:settings', { changed: ['dna', 'autonomy'] });

    // Phiên bản 2 chép từ bản đang dùng (giữ trạng thái duyệt), kích hoạt → v1 lưu trữ
    const d2 = await startDraft(owner, { db });
    expect(d2.version).toBe(2);
    expect(d2.sections.find((s: any) => s.key === 'ten').approved).toBe(true);
    await activateDna(owner, { db, now: () => NOW });
    expect(db.rows.map((r: any) => [r.version, r.status])).toEqual([[1, 'archived'], [2, 'active']]);
    // Bỏ nháp
    await startDraft(owner, { db });
    await discardDraft(owner, { db });
    expect(db.rows).toHaveLength(2);
  });

  it('AI soạn: chỉ điền mục chưa duyệt, mục AI để rỗng thì giữ chữ cũ; gửi mục đã duyệt làm bối cảnh; job tên dna', async () => {
    const db = fakeDb();
    await startDraft(owner, { db });
    await updateSection(owner, 'ten', { text: 'Spa Hoa Mai', approved: true }, { db });
    await updateSection(owner, 'chinh_sach', { text: 'Đổi trả 7 ngày' }, { db });
    const run = vi.fn(async () => ({ ok: true, sections: { ten: 'Tên khác', gioi_thieu: 'Spa chăm sóc da', chinh_sach: '', la: 'x' }, model: 'm', inputTokens: 1, outputTokens: 1, costUsd: 0.02, latencyMs: 5 }));
    const bus = { workers: async () => 1, run };
    const v = await aiDraftDna(owner, { intro: 'Spa Hoa Mai ở Hà Nội' }, { db, bus, now: () => NOW });
    expect(run).toHaveBeenCalledWith({ orgId: 'o1', intro: 'Spa Hoa Mai ở Hà Nội', approved: { ten: 'Spa Hoa Mai' }, dailyBudgetUsd: 3, requestedBy: 'u1' }, expect.any(Number), 'dna');
    const by = (k: string) => v.sections.find((s: any) => s.key === k);
    expect(by('ten')).toMatchObject({ text: 'Spa Hoa Mai', approved: true });
    expect(by('gioi_thieu')).toMatchObject({ text: 'Spa chăm sóc da', approved: false, source: 'ai' });
    expect(by('chinh_sach')).toMatchObject({ text: 'Đổi trả 7 ngày', source: 'manual' });
    expect(v).toMatchObject({ filled: 1, costUsd: 0.02 });
  });

  it('AI soạn: bộ AI tắt / chưa nối / báo lỗi / quá 5 lần một giờ', async () => {
    const db = fakeDb();
    await startDraft(owner, { db });
    await expect(aiDraftDna(owner, { intro: 'x' }, { db, bus: null })).rejects.toMatchObject({ status: 503 });
    await expect(aiDraftDna(owner, { intro: 'x' }, { db, bus: { workers: async () => 0, run: vi.fn() } })).rejects.toMatchObject({ status: 503 });
    const bad = { workers: async () => 1, run: vi.fn(async () => ({ ok: false, reason: 'empty', message: 'Chưa có gì để AI đọc', costUsd: 0 })) };
    await expect(aiDraftDna(owner, { intro: '' }, { db, bus: bad, now: () => NOW })).rejects.toThrow('Chưa có gì để AI đọc');
    for (let i = 0; i < 4; i++) await aiDraftDna(owner, { intro: '' }, { db, bus: bad, now: () => NOW }).catch(() => {});
    await expect(aiDraftDna(owner, { intro: '' }, { db, bus: bad, now: () => NOW })).rejects.toMatchObject({ status: 429 });
  });

  it('ghép DNA cho bộ AI: chỉ mục đã duyệt, tên thương hiệu tách riêng; đưa vào policy', () => {
    const s = sectionsOf([
      { key: 'ten', text: 'Spa <Hoa> Mai', approved: true },
      { key: 'mo_ta_ngan', text: 'spa da mặt', approved: true },
      { key: 'gioi_thieu', text: 'Spa ở Hà Nội', approved: true },
      { key: 'khach_hang', text: 'chưa duyệt', approved: false },
    ]);
    const dna = composeDna(4, s)!;
    expect(dna).toEqual({ version: 4, brandName: 'Spa Hoa Mai', brief: 'spa da mặt', text: '## Một câu: bán gì, cho ai\nspa da mặt\n\n## Giới thiệu doanh nghiệp\nSpa ở Hà Nội' });
    expect(composeDna(1, sectionsOf([]))).toBeNull();
    expect(activationProblems(s)).toEqual(expect.arrayContaining(['Mục "Khách hàng mục tiêu" chưa duyệt', 'Mục "Sản phẩm, dịch vụ chính" còn trống']));
    expect(buildAgentPolicy(null, [], NOW, undefined, dna).dna).toEqual(dna);
    expect(buildAgentPolicy(null, [], NOW).dna).toBeNull();
  });

  it('kết quả bộ AI sai dạng → null; bỏ khoá lạ', () => {
    expect(validateDnaResult(null)).toBeNull();
    expect(validateDnaResult({ ok: true, sections: [] })).toBeNull();
    expect(validateDnaResult({ ok: true, sections: { ten: 'A', la: 'x', gioi_thieu: 3 }, costUsd: 0.1 })).toEqual({ ok: true, sections: { ten: 'A' }, costUsd: 0.1 });
  });

  it('cổng tự gửi: eval chạy TRƯỚC lần kích hoạt DNA gần nhất thì hết giá trị', () => {
    const ev = { score: 0.9, total: 30, passed: 27, suite: null, model: null, ranAt: '2026-12-08T00:00:00.000Z', note: null };
    expect(evalGate(ev, NOW).ok).toBe(true);
    expect(evalGate(ev, NOW, new Date('2026-12-08T12:00:00.000Z'))).toEqual({ ok: false, reason: 'DNA doanh nghiệp vừa đổi sau lần eval gần nhất — chạy lại eval' });
    expect(evalGate(ev, NOW, new Date('2026-12-07T12:00:00.000Z')).ok).toBe(true);
  });
});
