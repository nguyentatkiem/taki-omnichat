import { describe, expect, it } from 'vitest';
import {
  anonymizeText, casesFromConversation, residualPii, reviewMarkdown, sampleForReview,
  type HistConversation, type HistMessage,
} from '../../src/modules/agent-bridge/eval-export.js';

const names = { contact: ['Nguyễn Văn An', 'An Nguyễn 🌸'], staff: ['Trần Thị Bích', 'TAKI Academy'] };

describe('anonymizeText', () => {
  it('che SĐT các kiểu viết', () => {
    for (const p of ['0912345678', '0912 345 678', '091.234.5678', '+84 912 345 678', '84912345678']) {
      expect(anonymizeText(`gọi em số ${p} nhé`, names), p).toBe('gọi em số [SĐT] nhé');
    }
  });

  it('che email, số tài khoản / CCCD; giữ giá tiền', () => {
    expect(anonymizeText('mail an.nguyen@gmail.com ạ', names)).toBe('mail [email] ạ');
    expect(anonymizeText('STK 1903 5678 9012 Techcombank', names)).toBe('STK [dãy số] Techcombank');
    expect(anonymizeText('CCCD 001203004567', names)).toBe('CCCD [dãy số]');
    expect(anonymizeText('học phí 12.000.000đ, còn 3.950.000 đồng', names)).toBe('học phí 12.000.000đ, còn 3.950.000 đồng');
    expect(anonymizeText('chuyển 12000000 nhé', names)).toBe('chuyển 12000000 nhé');
  });

  it('che link ngoài, giữ link TAKI', () => {
    expect(anonymizeText('xem https://facebook.com/an.nguyen.99 nha', names)).toBe('xem [link] nha');
    expect(anonymizeText('vào zalo.me/0912345678', names)).toBe('vào [link]');
    expect(anonymizeText('đăng ký tại https://aibusinesssystem.taki.vn/dang-ky', names)).toBe('đăng ký tại https://aibusinesssystem.taki.vn/dang-ky');
    expect(anonymizeText('học trên edu.nguyentatkiem.com', names)).toBe('học trên edu.nguyentatkiem.com');
  });

  it('che địa chỉ dạng số nhà / ngõ / đường', () => {
    expect(anonymizeText('ship về số 12 ngõ 34 Nguyễn Trãi, Thanh Xuân', names)).toBe('ship về [địa chỉ], Thanh Xuân');
    expect(anonymizeText('nhà em ở 45 đường Lê Lợi, quận 1', names)).toBe('nhà em ở [địa chỉ], quận 1');
    expect(anonymizeText('ngõ 5 Láng Hạ', names)).toBe('[địa chỉ]');
  });

  it('che tên khách / nhân viên đã biết + tên gọi sau anh/chị/em; không che tên thương hiệu', () => {
    expect(anonymizeText('Chào Nguyễn Văn An, em là Trần Thị Bích', names)).toBe('Chào [tên khách], em là [tên NV]');
    expect(anonymizeText('Dạ anh An ơi, chị Bích gửi anh nhé', names)).toBe('Dạ anh [tên] ơi, chị [tên] gửi anh nhé');
    expect(anonymizeText('An Nguyễn hỏi giá', names)).toBe('[tên khách] hỏi giá');
    expect(anonymizeText('TAKI Academy xin chào', names)).toBe('TAKI Academy xin chào');
    // "An" đứng một mình (không sau anh/chị…) là chữ thường gặp → giữ.
    expect(anonymizeText('An toàn là trên hết', names)).toBe('An toàn là trên hết');
    // Sau "là / tên" → che, kể cả tên ngắn; tên ≥ 3 chữ viết hoa đứng một mình → che; chữ thường trùng tên → giữ.
    expect(anonymizeText('Dạ em là Bích, tên An ạ', names)).toBe('Dạ em là [tên], tên [tên] ạ');
    expect(anonymizeText('Bích gửi anh lịch học nhé', names)).toBe('[tên] gửi anh lịch học nhé');
    const minh = { contact: ['Phạm Quang Minh'], staff: [] };
    expect(anonymizeText('AI thông minh lắm, Minh thấy vậy', minh)).toBe('AI thông minh lắm, [tên] thấy vậy');
  });

  it('residualPii phát hiện chỗ còn sót', () => {
    expect(residualPii('gọi 0912345678')).toContain('sđt');
    expect(residualPii('a@b.vn')).toEqual(['email']);
    expect(residualPii('học phí 12.000.000đ')).toEqual([]);
  });
});

const T0 = new Date('2026-11-01T02:00:00.000Z').getTime();
let seq = 0;
const msg = (from: HistMessage['from'], text: string | null, minute: number, over: Partial<HistMessage> = {}): HistMessage => ({
  id: `m${++seq}`, from, human: from === 'nhan_vien', text, contentType: 'text', sentAt: new Date(T0 + minute * 60_000), ...over,
});
const conv = (messages: HistMessage[], channel: HistConversation['channel'] = 'zalo_personal'): HistConversation => ({ id: 'conv-1', channel, names, messages });

describe('casesFromConversation', () => {
  it('tin khách được nhân viên trả lời tay → một tình huống, có câu tham khảo, đã ẩn danh', () => {
    const cs = casesFromConversation(conv([
      msg('khach', 'Chào em, anh An đây', 0),
      msg('nhan_vien', 'Dạ em chào anh An ạ', 1),
      msg('khach', 'Khoá ABS học phí bao nhiêu, gọi anh 0912345678', 10),
      msg('nhan_vien', 'Dạ học phí 12.000.000đ ạ', 12),
      msg('nhan_vien', 'Anh muốn em giữ chỗ không ạ?', 13),
    ]), { maxPerConversation: 1 });
    expect(cs).toHaveLength(1);
    const c = cs[0]!;
    expect(c.id).toMatch(/^ls-[0-9a-f]{10}$/);
    expect(c).toMatchObject({ channel: 'zalo_personal', source: 'lich_su', tags: ['lich_su'] });
    expect(c.messages.at(-1)).toEqual({ from: 'khach', text: 'Khoá ABS học phí bao nhiêu, gọi anh [SĐT]', minutesAgo: 1 });
    expect(c.messages[0]).toEqual({ from: 'khach', text: 'Chào em, anh [tên] đây', minutesAgo: 11 });
    expect(c.reference).toBe('Dạ học phí 12.000.000đ ạ\nAnh muốn em giữ chỗ không ạ?');
    expect(JSON.stringify(c)).not.toMatch(/0912345678|Nguyễn|An đây/);
  });

  it('bỏ: tin khách quá ngắn, trả lời không phải người gõ, trả lời quá muộn, tin khách không phải chữ', () => {
    expect(casesFromConversation(conv([msg('khach', 'ok', 0), msg('nhan_vien', 'Dạ', 1)]))).toEqual([]);
    expect(casesFromConversation(conv([msg('khach', 'giá bao nhiêu', 0), msg('nhan_vien', 'Dạ 12tr', 1, { human: false })]))).toEqual([]);
    expect(casesFromConversation(conv([msg('khach', 'giá bao nhiêu', 0), msg('nhan_vien', 'Dạ 12tr', 7 * 60)]))).toEqual([]);
    expect(casesFromConversation(conv([msg('khach', null, 0, { contentType: 'image' }), msg('nhan_vien', 'Dạ ảnh đẹp', 1)]))).toEqual([]);
  });

  it('tin không phải chữ trong đoạn trước → nhãn', () => {
    const [c] = casesFromConversation(conv([
      msg('khach', null, 0, { contentType: 'image' }),
      msg('khach', 'cái này giá sao em', 1),
      msg('nhan_vien', 'Dạ để em xem ạ', 2),
    ]));
    expect(c!.messages.map((m) => m.text)).toEqual(['[hình ảnh]', 'cái này giá sao em']);
  });

  it('câu tham khảo của nhân viên cũng được che (email nội bộ)', () => {
    const cs = casesFromConversation(conv([msg('khach', 'cho em xin mail', 0), msg('nhan_vien', 'Dạ mail em là a@taki.vn', 1)]));
    expect(cs).toHaveLength(1);
    expect(cs[0]!.reference).toBe('Dạ mail em là [email]');
  });

  it('nhiều chỗ → rải đều, tối đa maxPerConversation; id ổn định', () => {
    const ms: HistMessage[] = [];
    for (let k = 0; k < 10; k++) ms.push(msg('khach', `câu hỏi số ${k}`, k * 30), msg('nhan_vien', `trả lời ${k}`, k * 30 + 1));
    const a = casesFromConversation(conv(ms), { maxPerConversation: 3 });
    expect(a).toHaveLength(3);
    expect(new Set(a.map((c) => c.id)).size).toBe(3);
    expect(casesFromConversation(conv(ms), { maxPerConversation: 3 }).map((c) => c.id)).toEqual(a.map((c) => c.id));
    expect(a.every((c) => c.messages.length <= 8)).toBe(true);
  });
});

describe('review.md', () => {
  it('mẫu ổn định, có ô đánh dấu, không lẫn dữ liệu chưa che', () => {
    const ms: HistMessage[] = [];
    for (let k = 0; k < 6; k++) ms.push(msg('khach', `anh An hỏi lần ${k}`, k * 30), msg('nhan_vien', `Dạ anh An, lần ${k}`, k * 30 + 1));
    const cs = casesFromConversation(conv(ms), { maxPerConversation: 6 });
    const s = sampleForReview(cs, 4);
    expect(s).toHaveLength(4);
    expect(sampleForReview(cs, 4)).toEqual(s);
    const md = reviewMarkdown(s, cs.length, new Date('2026-12-08T00:00:00.000Z'));
    expect(md).toContain('4 mẫu / 6 tình huống');
    expect(md.match(/- \[ \] Không còn thông tin cá nhân/g)).toHaveLength(4);
    expect(md).not.toMatch(/anh An/);
  });
});
