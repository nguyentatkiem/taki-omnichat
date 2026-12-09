import { describe, expect, it, vi } from 'vitest';

vi.mock('../../src/shared/database/prisma-client.js', () => ({ prisma: {} }));
const m = await import('../../src/modules/agent-bridge/ai-feedback.js');
const { editDistance, editRatio, classifyEdit, linkSentToDraft, parseDismissReason, recordDismiss, buildFeedbackSummary, LINK_WINDOW_MS } = m;

describe('đo mức sửa', () => {
  it('khoảng cách sửa Levenshtein', () => {
    expect(editDistance('', 'abc')).toBe(3);
    expect(editDistance('kitten', 'sitting')).toBe(3);
    expect(editDistance('dạ', 'dạ')).toBe(0);
  });
  it('bỏ qua khác biệt khoảng trắng → y nguyên', () => {
    expect(editRatio('Dạ em chào chị ạ', '  Dạ em  chào chị ạ\n')).toBe(0);
    expect(classifyEdit(0)).toBe('verbatim');
  });
  it('sửa ít là edited, viết lại là rewritten', () => {
    const before = 'Dạ khoá học khai giảng thứ 7 tuần này ạ';
    const r1 = editRatio(before, 'Dạ khoá học khai giảng thứ 7 tuần sau ạ');
    expect(r1).toBeGreaterThan(0);
    expect(classifyEdit(r1)).toBe('edited');
    const r2 = editRatio(before, 'Chị cho em xin số điện thoại nhé');
    expect(classifyEdit(r2)).toBe('rewritten');
  });
  it('câu rất dài vẫn tính nhanh (cắt 2000 ký tự)', () => {
    const t0 = Date.now();
    editRatio('a'.repeat(50_000), 'b'.repeat(50_000));
    expect(Date.now() - t0).toBeLessThan(2000);
  });
});

function fakeDb(run: { id: string; draftText: string | null } | null, opts: { claimed?: number } = {}) {
  const created: any[] = [];
  const db: any = {
    agentRun: {
      findFirst: vi.fn().mockResolvedValue(run),
      updateMany: vi.fn().mockResolvedValue({ count: opts.claimed ?? 1 }),
    },
    aiFeedback: { create: vi.fn(async ({ data }) => { created.push(data); return data; }) },
    message: { updateMany: vi.fn().mockResolvedValue({ count: 1 }) },
  };
  return { db, created };
}

describe('linkSentToDraft — gắn tin gửi với nháp AI', () => {
  const now = new Date('2026-12-09T10:00:00Z');
  const input = { orgId: 'o1', conversationId: 'c1', userId: 'u1', content: 'Dạ em chào chị ạ', messageId: 'm1' };

  it('tìm đúng lượt: approved, của chính người gửi, cùng hội thoại, trong 30 phút, chưa có finalText', async () => {
    const { db, created } = fakeDb({ id: 'r1', draftText: 'Dạ em chào chị ạ' });
    const kind = await linkSentToDraft(input, { db, now: () => now });
    expect(kind).toBe('verbatim');
    const where = db.agentRun.findFirst.mock.calls[0][0].where;
    expect(where).toMatchObject({ orgId: 'o1', conversationId: 'c1', status: 'approved', shadow: false, reviewedBy: 'u1', finalText: null });
    expect(where.reviewedAt.gte.getTime()).toBe(now.getTime() - LINK_WINDOW_MS);
    expect(db.agentRun.updateMany).toHaveBeenCalledWith({ where: { id: 'r1', finalText: null }, data: { finalText: 'Dạ em chào chị ạ' } });
    expect(created[0]).toMatchObject({ runId: 'r1', kind: 'verbatim', editRatio: 0, messageId: 'm1', userId: 'u1' });
  });

  it('Lô 10: gửi nguyên văn → gắn tin với lượt AI (não AI không giữ im); sửa thì không gắn', async () => {
    const a = fakeDb({ id: 'r1', draftText: 'Dạ em chào chị ạ' });
    await linkSentToDraft(input, { db: a.db, now: () => now });
    expect(a.db.message.updateMany).toHaveBeenCalledWith({ where: { id: 'm1', agentRunId: null }, data: { agentRunId: 'r1' } });
    const b = fakeDb({ id: 'r1', draftText: 'Dạ em chào anh ạ, anh cần gì ạ' });
    await linkSentToDraft({ ...input, content: 'Dạ em chào chị ạ, chị cần gì ạ' }, { db: b.db, now: () => now });
    expect(b.db.message.updateMany).not.toHaveBeenCalled();
  });

  it('không đổi status lượt AI (status sent = AI tự gửi)', async () => {
    const { db } = fakeDb({ id: 'r1', draftText: 'x' });
    await linkSentToDraft(input, { db, now: () => now });
    expect(db.agentRun.updateMany.mock.calls[0][0].data).not.toHaveProperty('status');
  });

  it('ghi bản sửa', async () => {
    const { db, created } = fakeDb({ id: 'r1', draftText: 'Dạ em chào anh ạ, anh cần gì ạ' });
    const kind = await linkSentToDraft({ ...input, content: 'Dạ em chào chị ạ, chị cần gì ạ' }, { db, now: () => now });
    expect(kind).toBe('edited');
    expect(created[0].beforeText).toBe('Dạ em chào anh ạ, anh cần gì ạ');
    expect(created[0].afterText).toBe('Dạ em chào chị ạ, chị cần gì ạ');
  });

  it('không có lượt phù hợp → không ghi gì', async () => {
    const { db, created } = fakeDb(null);
    expect(await linkSentToDraft(input, { db, now: () => now })).toBeNull();
    expect(created).toHaveLength(0);
  });

  it('tin thứ hai gửi sát nhau không ghi đè (lượt đã có người nhận)', async () => {
    const { db, created } = fakeDb({ id: 'r1', draftText: 'x' }, { claimed: 0 });
    expect(await linkSentToDraft(input, { db, now: () => now })).toBeNull();
    expect(created).toHaveLength(0);
  });

  it('lỗi CSDL không làm hỏng việc gửi tin', async () => {
    const db: any = { agentRun: { findFirst: vi.fn().mockRejectedValue(new Error('db down')) } };
    await expect(linkSentToDraft(input, { db, now: () => now })).resolves.toBeNull();
  });
});

describe('lý do bỏ nháp', () => {
  it('kiểm dữ liệu vào', () => {
    expect(parseDismissReason(undefined)).toEqual({ reason: null, note: '' });
    expect(parseDismissReason({ reason: 'wrong_tone', note: '  quá cứng ' })).toEqual({ reason: 'wrong_tone', note: 'quá cứng' });
    expect(parseDismissReason({ reason: 'xyz' })).toHaveProperty('error');
    expect(parseDismissReason({ note: 5 })).toHaveProperty('error');
  });
  it('ghi phản hồi cho lượt AI; nháp bộ cũ (không có lượt) thì bỏ qua', async () => {
    const created: any[] = [];
    const db: any = {
      agentRun: { findFirst: vi.fn().mockResolvedValueOnce({ id: 'r1', conversationId: 'c1', draftText: 'nháp' }).mockResolvedValueOnce(null) },
      aiFeedback: { create: vi.fn(async ({ data }) => created.push(data)) },
    };
    await recordDismiss({ orgId: 'o1', runId: 'r1', userId: 'u1', reason: null, note: '' }, { db });
    await recordDismiss({ orgId: 'o1', runId: 'old', userId: 'u1', reason: 'wrong_info', note: '' }, { db });
    expect(created).toHaveLength(1);
    expect(created[0]).toMatchObject({ kind: 'dismissed', reason: 'other', beforeText: 'nháp', note: null });
    expect(db.agentRun.findFirst.mock.calls[0][0].where).toMatchObject({ id: 'r1', orgId: 'o1', shadow: false });
  });
});

describe('buildFeedbackSummary', () => {
  const at = (h: number) => new Date(Date.UTC(2026, 11, 9, h));
  const row = (kind: string, extra: Partial<any> = {}) => ({ kind, reason: null, note: null, editRatio: null, beforeText: 'b', afterText: 'a', createdAt: at(1), userName: 'Lan', ...extra });

  it('tính tỉ lệ trên số nháp người đã xử lý', () => {
    const s = buildFeedbackSummary(
      [row('verbatim'), row('verbatim'), row('edited', { editRatio: 0.2 }), row('rewritten', { editRatio: 0.8 }),
        row('dismissed', { reason: 'wrong_info' }), row('dismissed', { reason: null }), row('flagged', { note: 'sai giá' })],
      [{ status: 'sent', count: 9 }, { status: 'drafted', count: 3 }],
      { from: '2026-12-03', to: '2026-12-09' },
    );
    expect(s.counts).toMatchObject({ verbatim: 2, edited: 1, rewritten: 1, dismissed: 2, flagged: 1, reviewed: 6, autoSent: 9, waiting: 3 });
    expect(s.rates).toEqual({ verbatimPct: 33.3, editedPct: 33.3, dismissedPct: 33.3 });
    expect(s.avgEditPct).toBe(50);
    expect(s.dismissReasons.find((r) => r.reason === 'wrong_info')?.count).toBe(1);
    expect(s.dismissReasons.find((r) => r.reason === 'other')?.count).toBe(1); // không chọn lý do = Khác
    expect(s.examples.every((e) => e.kind !== 'verbatim')).toBe(true);
  });

  it('chưa có dữ liệu → tỉ lệ null, không chia cho 0', () => {
    const s = buildFeedbackSummary([], [], { from: '2026-12-09', to: '2026-12-09' });
    expect(s.rates).toEqual({ verbatimPct: null, editedPct: null, dismissedPct: null });
    expect(s.avgEditPct).toBeNull();
  });

  it('ví dụ mới nhất trước, tối đa 8, cắt chữ dài', () => {
    const rows = Array.from({ length: 12 }, (_, i) => row('flagged', { createdAt: at(i), note: 'x'.repeat(400) }));
    const s = buildFeedbackSummary(rows, [], { from: '2026-12-09', to: '2026-12-09' });
    expect(s.examples).toHaveLength(8);
    expect(s.examples[0].at).toBe(at(11).toISOString());
    expect(s.examples[0].note!.length).toBe(301);
  });
});
