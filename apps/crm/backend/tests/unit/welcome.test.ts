import { describe, expect, it, vi } from 'vitest';

vi.mock('../../src/shared/database/prisma-client.js', () => ({ prisma: {} }));
const { welcomeEnabled, welcomeView, welcomeFor, setWelcomeEnabled, WELCOME_TEXT, WELCOME_BUTTONS } = await import('../../src/modules/channels/welcome.js');

const fakeDb = (acc: Record<string, unknown> | null) => ({
  channelAccount: { findFirst: vi.fn().mockResolvedValue(acc), update: vi.fn().mockResolvedValue({}) },
}) as any;

describe('Lô 10b: tin chào kèm nút', () => {
  it('nội dung đúng bản Sếp duyệt 09/12/2026', () => {
    expect(WELCOME_TEXT).toBe('Chào anh chị 👋 TAKI có thể giúp gì ạ?');
    expect(WELCOME_BUTTONS.map((b) => b.title)).toEqual(['Xem học phí', 'Lịch khai giảng', 'Nói chuyện với tư vấn viên']);
  });

  it('công tắc: chỉ Chat web; chưa đặt = bật; tắt khi enabled=false', () => {
    expect(welcomeEnabled('webchat', {})).toBe(true);
    expect(welcomeEnabled('webchat', { welcome: { enabled: false } })).toBe(false);
    expect(welcomeEnabled('messenger', {})).toBe(false);
    expect(welcomeView('messenger', {})).toBeNull();
    expect(welcomeView('webchat', {})).toMatchObject({ enabled: true, buttons: ['Xem học phí', 'Lịch khai giảng', 'Nói chuyện với tư vấn viên'] });
  });

  it('Gateway hỏi: kênh bật + đang chạy → gửi; chưa đồng bộ / tạm dừng / tắt → không', async () => {
    const db = fakeDb({ status: 'active', type: 'webchat', config: {} });
    expect(await welcomeFor('chatwoot:2:inbox:1', { db })).toMatchObject({ send: true, text: WELCOME_TEXT, items: [{ value: 'hoc_phi' }, { value: 'lich' }, { value: 'tu_van' }] });
    expect(db.channelAccount.findFirst.mock.calls[0][0].where).toEqual({ externalAccountId: 'chatwoot:2:inbox:1', type: 'webchat' });
    expect((await welcomeFor('x', { db: fakeDb(null) })).send).toBe(false);
    expect((await welcomeFor('x', { db: fakeDb({ status: 'paused', type: 'webchat', config: {} }) })).send).toBe(false);
    expect((await welcomeFor('x', { db: fakeDb({ status: 'active', type: 'webchat', config: { welcome: { enabled: false } } }) })).send).toBe(false);
  });

  it('bật/tắt: giữ phần cấu hình khác; kênh khác tổ chức → 404; không phải Chat web → 400', async () => {
    const db = fakeDb({ id: 'ca-1', type: 'webchat', config: { chatwoot: { inboxId: 1 } } });
    expect(await setWelcomeEnabled('org-1', 'ca-1', false, { db })).toMatchObject({ enabled: false });
    expect(db.channelAccount.findFirst.mock.calls[0][0].where).toEqual({ id: 'ca-1', orgId: 'org-1' });
    expect(db.channelAccount.update.mock.calls[0][0].data.config).toEqual({ chatwoot: { inboxId: 1 }, welcome: { enabled: false } });
    await expect(setWelcomeEnabled('org-1', 'x', true, { db: fakeDb(null) })).rejects.toMatchObject({ status: 404 });
    await expect(setWelcomeEnabled('org-1', 'x', true, { db: fakeDb({ id: 'x', type: 'messenger', config: {} }) })).rejects.toMatchObject({ status: 400 });
  });
});
