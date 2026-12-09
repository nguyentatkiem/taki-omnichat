import { describe, expect, it, vi } from 'vitest';

vi.mock('../../src/shared/database/prisma-client.js', () => ({ prisma: {} }));
vi.mock('../../src/modules/activity/activity-logger.js', () => ({ logActivity: vi.fn() }));
const { LESSON_LIMITS, LessonError, lessonsForPolicy, proposalFromFeedback, reviewLesson, scanProposals, validateLessonInput } =
  await import('../../src/modules/agent-bridge/ai-lessons.js');
const { buildAgentPolicy, DEFAULT_AGENT_SETTINGS } = await import('../../src/modules/agent-bridge/agent-policy.js');

const names = { contact: ['Nguyễn Văn Bình'], staff: ['Mai Anh'] };
const fb = (o: Record<string, unknown>) => ({
  id: 'f1', kind: 'edited', note: null, editRatio: 0.4, intent: 'hoi_gia',
  beforeText: 'Dạ học phí là 5 triệu ạ.', afterText: 'Dạ anh Bình ơi, em gửi anh bảng học phí, anh học cho mình hay cho đội ạ?',
  question: 'Khoá AI bao nhiêu tiền em? sđt anh 0912345678', ...o,
});

describe('proposalFromFeedback', () => {
  it('nháp bị sửa đáng kể → câu mẫu, đã ẩn danh tên khách và SĐT', () => {
    const p = proposalFromFeedback(fb({}), names)!;
    expect(p).toMatchObject({ kind: 'example', source: 'edit', intent: 'hoi_gia', feedbackId: 'f1' });
    expect(p.text).not.toContain('Bình');
    expect(p.text).toContain('[tên]');
    expect(p.question).toContain('[SĐT]');
    expect(p.badAnswer).toBe('Dạ học phí là 5 triệu ạ.');
  });

  it('sửa ít (chính tả), không có câu khách, hoặc nguyên văn → không đề xuất', () => {
    expect(proposalFromFeedback(fb({ editRatio: 0.05 }), names)).toBeNull();
    expect(proposalFromFeedback(fb({ question: null }), names)).toBeNull();
    expect(proposalFromFeedback(fb({ kind: 'verbatim', editRatio: 0 }), names)).toBeNull();
  });

  it('bỏ / báo sai CÓ ghi chú → điều cần nhớ; không ghi chú → không tự bịa bài học', () => {
    expect(proposalFromFeedback(fb({ kind: 'dismissed', note: 'Khách VIP thì chuyển chị Mai Anh gọi luôn' }), names))
      .toMatchObject({ kind: 'rule', source: 'dismiss', text: 'Khách VIP thì chuyển chị [tên NV] gọi luôn' });
    expect(proposalFromFeedback(fb({ kind: 'flagged', note: 'Sai lịch khai giảng rồi' }), names)).toMatchObject({ kind: 'rule', source: 'flag' });
    expect(proposalFromFeedback(fb({ kind: 'dismissed', note: null }), names)).toBeNull();
    expect(proposalFromFeedback(fb({ kind: 'dismissed', note: 'sai' }), names)).toBeNull();
  });

  it('còn sót email / số tài khoản sau khi che → bỏ', () => {
    expect(proposalFromFeedback(fb({ kind: 'flagged', note: 'gửi a@b.com' }), names)).toMatchObject({ text: 'gửi [email]' });
    expect(proposalFromFeedback(fb({ afterText: 'Chuyển khoản STK 1903 4567 8901 23 nhé' }), names)?.text).toContain('[dãy số]');
  });
});

describe('lessonsForPolicy + buildAgentPolicy', () => {
  it('chỉ bài đã duyệt, giới hạn số lượng, câu mẫu phải có câu hỏi', () => {
    const rows = [
      { kind: 'rule', status: 'approved', text: ' Hỏi  khu vực ', question: null, intent: null },
      { kind: 'rule', status: 'proposed', text: 'chưa duyệt', question: null, intent: null },
      { kind: 'example', status: 'approved', text: 'đáp', question: 'hỏi', intent: 'mua' },
      { kind: 'example', status: 'approved', text: 'đáp', question: null, intent: 'mua' },
      ...Array.from({ length: 30 }, (_, i) => ({ kind: 'rule', status: 'approved', text: `r${i}`, question: null, intent: null })),
    ];
    const l = lessonsForPolicy(rows);
    expect(l.rules[0]).toBe('Hỏi khu vực');
    expect(l.rules).toHaveLength(LESSON_LIMITS.rules);
    expect(l.rules).not.toContain('chưa duyệt');
    expect(l.examples).toEqual([{ intent: 'mua', question: 'hỏi', answer: 'đáp' }]);
    const p = buildAgentPolicy(DEFAULT_AGENT_SETTINGS, [], new Date(), l);
    expect(p.lessons.rules).toHaveLength(20);
    expect(buildAgentPolicy(null, [], new Date()).lessons).toEqual({ rules: [], examples: [] });
  });
});

describe('validateLessonInput', () => {
  it('kiểm độ dài, câu mẫu cần câu hỏi, cấm SĐT', () => {
    expect(validateLessonInput('rule', { text: '  Luôn hỏi khu vực  ' })).toEqual({ text: 'Luôn hỏi khu vực', question: null, intent: null });
    expect(() => validateLessonInput('rule', { text: 'ab' })).toThrow(LessonError);
    expect(() => validateLessonInput('rule', { text: 'x'.repeat(301) })).toThrow(/300/);
    expect(() => validateLessonInput('example', { text: 'Dạ em gửi anh ạ' })).toThrow(/câu khách hỏi/);
    expect(() => validateLessonInput('rule', { text: 'gọi 0912345678 nhé' })).toThrow(/số điện thoại/);
  });
});

function fakeDb(lessons: any[] = [], feedback: any[] = []) {
  return {
    lessons,
    aiLesson: {
      findMany: async ({ where }: any) => lessons.filter((l) => l.orgId === where.orgId
        && (!where.OR || where.OR.some((c: any) => (c.text && c.text.in.includes(l.text)) || (c.originText && c.originText.in.includes(l.originText))))),
      findFirst: async ({ where }: any) => lessons.find((l) => l.id === where.id && l.orgId === where.orgId) ?? null,
      findUnique: async ({ where }: any) => lessons.find((l) => l.id === where.id) ?? null,
      updateMany: async ({ where, data }: any) => {
        const l = lessons.find((x) => x.id === where.id && x.status === where.status);
        if (!l) return { count: 0 };
        Object.assign(l, data);
        return { count: 1 };
      },
      createMany: async ({ data }: any) => { lessons.push(...data); return { count: data.length }; },
    },
    aiFeedback: { findMany: async () => feedback },
    message: { findMany: async () => [{ id: 'm1', content: 'khoá AI giá sao em' }] },
    conversation: { findMany: async () => [{ id: 'c1', contact: { fullName: 'Bình', crmName: null } }] },
    user: { findMany: async () => [{ fullName: 'Mai Anh' }] },
  };
}

describe('scanProposals', () => {
  it('cùng chữ → một đề xuất; chữ đã có trong sổ (đã bỏ trước đó) → không đề xuất lại', async () => {
    const f = (id: string, note: string) => ({ id, kind: 'flagged', note, editRatio: null, beforeText: 'x', afterText: null, conversationId: 'c1', run: { intent: null, messageId: 'm1' } });
    const db = fakeDb([
      { orgId: 'o1', kind: 'rule', status: 'rejected', text: 'Đã bỏ trước rồi nhé', feedbackId: 'old' },
      // đã duyệt kèm sửa chữ: chữ gốc vẫn được nhớ
      { orgId: 'o1', kind: 'rule', status: 'approved', text: 'Bản đã sửa lại', originText: 'Chưa hỏi online hay tại lớp', feedbackId: 'old2' },
    ], [f('a', 'Hỏi khu vực trước đã'), f('b', 'hỏi khu vực trước đã'), f('c', 'Đã bỏ trước rồi nhé'), f('d', 'Chưa hỏi online hay tại lớp')]);
    expect(await scanProposals('o1', { db: db as any })).toBe(1);
    expect(db.lessons.at(-1)).toMatchObject({ text: 'Hỏi khu vực trước đã', originText: 'Hỏi khu vực trước đã' });
  });

  it('mỗi phản hồi một đề xuất; quét lại không tạo trùng', async () => {
    const feedback = [
      { id: 'f1', kind: 'rewritten', note: null, editRatio: 0.8, beforeText: 'a b c', afterText: 'Dạ em gửi anh bảng học phí ạ', conversationId: 'c1', run: { intent: 'hoi_gia', messageId: 'm1' } },
      { id: 'f2', kind: 'dismissed', note: null, editRatio: null, beforeText: 'x', afterText: null, conversationId: 'c1', run: { intent: null, messageId: 'm1' } },
    ];
    const db = fakeDb([], feedback);
    expect(await scanProposals('o1', { db: db as any })).toBe(1);
    expect(db.lessons[0]).toMatchObject({ orgId: 'o1', status: 'proposed', kind: 'example', question: 'khoá AI giá sao em', feedbackId: 'f1' });
    expect(await scanProposals('o1', { db: db as any })).toBe(0);
  });
});

describe('reviewLesson', () => {
  const user = { id: 'u1', orgId: 'o1' };
  const row = (o: Record<string, unknown> = {}) => ({ id: 'l1', orgId: 'o1', kind: 'rule', status: 'proposed', text: 'Hỏi khu vực trước', question: null, intent: null, ...o });

  it('duyệt kèm sửa chữ; báo cho não đọc lại', async () => {
    const db = fakeDb([row()]);
    const emit = vi.fn();
    await reviewLesson(user, 'l1', { action: 'approve', text: 'Luôn hỏi khu vực trước khi báo lịch' }, { db: db as any, emit });
    expect(db.lessons[0]).toMatchObject({ status: 'approved', text: 'Luôn hỏi khu vực trước khi báo lịch', reviewedById: 'u1' });
    expect(emit).toHaveBeenCalledWith('o1', 'agent:settings', { changed: ['lessons'] });
  });

  it('bỏ đề xuất; gỡ bài đang dùng; thao tác sai trạng thái → 409; tổ chức khác → 404', async () => {
    const db = fakeDb([row(), row({ id: 'l2', status: 'approved' }), row({ id: 'l3', orgId: 'o2' })]);
    await reviewLesson(user, 'l1', { action: 'reject' }, { db: db as any });
    expect(db.lessons[0].status).toBe('rejected');
    await reviewLesson(user, 'l2', { action: 'retire' }, { db: db as any });
    expect(db.lessons[1].status).toBe('retired');
    await expect(reviewLesson(user, 'l1', { action: 'approve' }, { db: db as any })).rejects.toMatchObject({ status: 409 });
    await expect(reviewLesson(user, 'l3', { action: 'reject' }, { db: db as any })).rejects.toMatchObject({ status: 404 });
    await expect(reviewLesson(user, 'l2', { action: 'xoa' }, { db: db as any })).rejects.toMatchObject({ status: 400 });
  });
});
