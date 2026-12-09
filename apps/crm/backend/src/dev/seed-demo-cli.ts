/**
 * seed-demo-cli.ts — nạp DỮ LIỆU MẪU cho bản demo TAKI OmniChat (giống 12 ảnh thiết kế ở docs/design/ui).
 *
 *   cd apps/crm/backend && npx tsx --env-file=.env src/dev/seed-demo-cli.ts
 *
 * AN TOÀN:
 *   - Chỉ chạy khi tên database trong DATABASE_URL có chữ "demo". DB thật không bao giờ bị đụng.
 *   - XOÁ SẠCH hội thoại / khách / kênh / AI của tổ chức đầu tiên rồi nạp lại (chạy lại bao nhiêu lần cũng ra cùng kết quả).
 *   - Tên khách, số điện thoại đều là dữ liệu bịa để minh hoạ, đã che giống ảnh mẫu. Không dùng cho hệ thống thật.
 */
import { randomUUID } from 'node:crypto';
import bcrypt from 'bcryptjs';
import { prisma } from '../shared/database/prisma-client.js';
import { factKeyOf } from '../modules/agent-bridge/contact-memory.js';

const url = process.env.DATABASE_URL ?? '';
const dbName = url.split('?')[0].split('/').pop() ?? '';
if (!/demo/i.test(dbName)) {
  console.error(`❌ Từ chối: database "${dbName}" không có chữ "demo". Lệnh này chỉ dành cho bản demo.`);
  process.exit(1);
}

/** Giờ hôm nay theo giờ Việt Nam → Date (UTC). */
function today(hhmm: string, dayOffset = 0): Date {
  const [h, m] = hhmm.split(':').map(Number);
  const vnNow = new Date(Date.now() + 7 * 3600_000);
  const d = Date.UTC(vnNow.getUTCFullYear(), vnNow.getUTCMonth(), vnNow.getUTCDate() + dayOffset, h - 7, m);
  return new Date(d);
}
const minutesFromNow = (m: number) => new Date(Date.now() + m * 60_000);

type Ch = 'zalo_personal' | 'messenger' | 'instagram' | 'webchat' | 'shopee' | 'tiktok_shop' | 'telegram';

async function main() {
  const org = await prisma.organization.findFirst({ orderBy: { createdAt: 'asc' } });
  if (!org) throw new Error('Chưa có tổ chức — chạy ensure-admin trước.');
  const orgId = org.id;
  const owner = await prisma.user.findFirst({ where: { orgId, role: 'owner' }, orderBy: { createdAt: 'asc' } });
  if (!owner) throw new Error('Chưa có tài khoản owner.');

  console.log(`▶︎ Nạp dữ liệu mẫu vào "${dbName}", tổ chức ${org.name} → TAKI Academy`);

  // ── Dọn dữ liệu cũ của tổ chức (thứ tự theo khoá ngoại) ─────────────────
  const convIds = (await prisma.conversation.findMany({ where: { orgId }, select: { id: true } })).map((c) => c.id);
  await prisma.handoff.deleteMany({ where: { orgId } });
  await prisma.autoReplyDraft.deleteMany({ where: { orgId } });
  await prisma.aiLesson.deleteMany({ where: { orgId } });
  await prisma.contactMemory.deleteMany({ where: { orgId } });
  await prisma.agentRun.deleteMany({ where: { orgId } });
  await prisma.message.deleteMany({ where: { conversationId: { in: convIds } } });
  await prisma.conversation.deleteMany({ where: { orgId } });
  await prisma.contactIdentity.deleteMany({ where: { orgId } });
  await prisma.friend.deleteMany({ where: { orgId } });
  await prisma.contact.deleteMany({ where: { orgId } });
  await prisma.agentIntentPolicy.deleteMany({ where: { orgId } });
  await prisma.channelAccount.deleteMany({ where: { orgId } });
  await prisma.zaloAccount.deleteMany({ where: { orgId } });
  await prisma.knowledgeChunk.deleteMany({ where: { orgId } });
  await prisma.knowledgeDoc.deleteMany({ where: { orgId } });

  await prisma.organization.update({ where: { id: orgId }, data: { name: 'TAKI Academy' } });
  await prisma.user.update({ where: { id: owner.id }, data: { fullName: 'Mai Anh' } });
  const hungEmail = 'hung.cskh@demo.local';
  const hung = await prisma.user.upsert({
    where: { email: hungEmail },
    update: { fullName: 'Hùng (CSKH)' },
    create: { orgId, email: hungEmail, fullName: 'Hùng (CSKH)', role: 'member', passwordHash: await bcrypt.hash(randomUUID(), 10) },
  });

  // ── Bộ AI: bật thật (không chạy bóng) để màn chat hiện trạng thái AI ─────
  await prisma.agentSettings.upsert({
    where: { orgId },
    update: { enabled: true, shadowMode: false, activeFrom: '00:00', activeTo: '23:59' },
    create: { orgId, enabled: true, shadowMode: false, activeFrom: '00:00', activeTo: '23:59' },
  });

  // ── Kho tri thức ─────────────────────────────────────────────────────────
  const docs: Record<string, string> = {};
  for (const [key, title, kind, content] of [
    ['price', 'Bảng học phí 2026', 'price_list', 'Khoá AI Business System: học phí ưu đãi tháng 12. Lớp online và trực tiếp.'],
    ['schedule', 'Lịch khai giảng Q1', 'document', 'Lớp online học qua Zoom tối thứ 3 và thứ 5. Lớp trực tiếp tại Hà Nội.'],
    ['refund', 'Chính sách hoàn tiền', 'faq', 'Hoàn tiền trong 7 ngày nếu chưa học buổi nào.'],
  ] as const) {
    const doc = await prisma.knowledgeDoc.create({ data: { orgId, title, kind, chunkCount: 1, createdBy: owner.id } });
    await prisma.knowledgeChunk.create({ data: { orgId, docId: doc.id, position: 0, content, searchText: content.toLowerCase() } });
    docs[key] = doc.id;
  }

  // ── Kênh ─────────────────────────────────────────────────────────────────
  const zalo = await prisma.zaloAccount.create({
    data: { orgId, ownerUserId: owner.id, displayName: 'Lan Mỹ Phẩm', status: 'connected', zaloUid: `demo-${randomUUID().slice(0, 8)}` },
  });
  const accounts: Partial<Record<Ch, string>> = {};
  const acc = async (type: Ch, displayName: string, extra: Record<string, unknown> = {}) => {
    const a = await prisma.channelAccount.create({ data: { orgId, type, displayName, status: 'active', autonomyLevel: type === 'zalo_personal' ? 0 : 1, ...extra } });
    accounts[type] = a.id;
    return a.id;
  };
  await acc('zalo_personal', 'Lan Mỹ Phẩm', { zaloAccountId: zalo.id });
  await acc('messenger', 'TAKI Academy');
  await acc('instagram', '@taki.academy');
  // Chat web: cấu hình widget mẫu (bản thật lấy từ hộp thư Chatwoot khi bấm Đồng bộ) để trang Kênh có mã nhúng + xem trước (ảnh B6).
  await acc('webchat', 'taki.vn', {
    config: {
      chatwoot: {
        inboxId: 1, chatwootChannel: 'Channel::WebWidget', reauthorizationRequired: false, syncedAt: new Date().toISOString(),
        widget: {
          websiteToken: 'demoWebsiteToken', websiteUrl: 'https://taki.vn', widgetColor: '#4F46E5',
          welcomeTitle: 'Chào anh chị 👋', welcomeTagline: 'TAKI có thể giúp gì ạ?', hmacMandatory: true,
        },
      },
    },
  });
  await acc('shopee', 'TAKI Official');
  await acc('tiktok_shop', 'TAKI Store', { status: 'paused' });
  await acc('telegram', 'TAKI Bot');

  // ── Khách + hội thoại ────────────────────────────────────────────────────
  interface Msg { at: Date; from: 'contact' | 'ai' | 'human'; text: string }
  interface Spec {
    name: string; ch: Ch; phone?: string; source?: string; score?: number; meta?: Record<string, unknown>;
    firstContactAt?: Date; zaloFriendAt?: Date;
    identities?: Array<{ ch: Ch | 'phone'; name: string }>; assignee?: string | null;
    handledBy?: 'ai' | 'human' | 'done' | null; isReplied: boolean; unread?: number;
    msgs: Msg[];
    draft?: { text: string; confidence: number; intent: string; sources: string[] };
    handoff?: { reason: string; summary: string; slaMin: number };
    /** Lô 7b: điều khách đã tự kể (trí nhớ theo khách), cũ → mới. */
    memory?: string[];
  }
  const specs: Spec[] = [
    {
      name: 'Chị Lan', ch: 'messenger', phone: '0900000218', source: 'Quảng cáo Facebook', score: 82, assignee: owner.id,
      firstContactAt: today('08:50'), zaloFriendAt: today('15:30', -1),
      meta: { industry: 'Mỹ phẩm online', scale: '5 nhân viên', temperature: 'hot' },
      identities: [{ ch: 'messenger', name: 'Lan Nguyễn' }, { ch: 'zalo_personal', name: 'Lan Mỹ Phẩm' }],
      handledBy: 'ai', isReplied: false,
      memory: ['Thấy quảng cáo khoá AI cho chủ doanh nghiệp trên Facebook', 'Bán mỹ phẩm online, 5 nhân viên'],
      msgs: [
        { at: today('09:12'), from: 'contact', text: 'Chào em, chị thấy quảng cáo khoá AI cho chủ doanh nghiệp' },
        { at: today('09:12'), from: 'ai', text: 'Dạ em chào chị Lan! Chị đang kinh doanh lĩnh vực gì để em tư vấn lộ trình phù hợp ạ?' },
        { at: today('09:15'), from: 'contact', text: 'Chị bán mỹ phẩm online, 5 nhân viên' },
        { at: today('09:16'), from: 'contact', text: 'Giá khoá học bao nhiêu ạ?' },
      ],
      draft: {
        text: 'Dạ khoá AI Business System dành cho chủ doanh nghiệp có học phí ưu đãi tháng này. Em gửi chị bảng học phí và lịch khai giảng gần nhất nhé, chị muốn học online hay trực tiếp ạ?',
        confidence: 0.92, intent: 'hoi_gia', sources: ['price', 'schedule'],
      },
    },
    {
      name: 'Anh Minh', ch: 'zalo_personal', score: 64, handledBy: 'ai', isReplied: false,
      msgs: [{ at: today('09:14'), from: 'contact', text: 'Thứ 7 này có lớp không em?' }],
      draft: { text: 'Dạ thứ 7 này bên em có lớp trực tiếp tại Hà Nội anh ạ. Anh muốn em giữ chỗ không ạ?', confidence: 0.81, intent: 'dat_lich', sources: ['schedule'] },
    },
    {
      name: 'Chị Hoa', ch: 'instagram', score: 71, handledBy: 'ai', isReplied: true,
      msgs: [
        { at: today('09:05'), from: 'contact', text: 'Chị chuyển khoản học phí rồi nhé em' },
        { at: today('09:06'), from: 'ai', text: 'Dạ em cảm ơn chị Hoa, em sẽ kiểm tra và gửi xác nhận cho chị ngay ạ.' },
        { at: today('09:09'), from: 'contact', text: 'Ok em, chị chuyển khoản rồi nhé' },
        { at: today('09:09'), from: 'ai', text: 'Dạ em đã ghi nhận, bạn kế toán sẽ xác nhận trong hôm nay ạ.' },
      ],
    },
    {
      name: 'Anh Tuấn', ch: 'shopee', score: 40, handledBy: 'ai', isReplied: true,
      msgs: [
        { at: today('08:56'), from: 'contact', text: 'Đơn #SP2841 bao giờ giao?' },
        { at: today('08:56'), from: 'ai', text: 'Dạ đơn #SP2841 đang được giao, dự kiến tới anh trong ngày mai ạ.' },
      ],
    },
    {
      name: 'Khách mới', ch: 'webchat', score: 20, handledBy: 'ai', isReplied: false,
      msgs: [{ at: minutesFromNow(-2), from: 'contact', text: 'Cho mình hỏi học online được không' }],
    },
    {
      name: 'Chị Ngọc', ch: 'tiktok_shop', score: 35, handledBy: null, isReplied: false, unread: 2,
      msgs: [
        { at: today('08:41'), from: 'contact', text: 'Shop ơi' },
        { at: today('08:42'), from: 'contact', text: 'Shop còn mã giảm giá không' },
      ],
    },
    {
      name: 'Anh Dũng', ch: 'telegram', score: 55, handledBy: 'done', isReplied: true,
      msgs: [
        { at: today('08:30'), from: 'contact', text: 'Em gửi anh link nhóm học nhé' },
        { at: today('08:30'), from: 'human', text: 'Dạ em gửi anh: nhóm học viên khoá AI tháng 12 ạ.' },
        { at: today('08:31'), from: 'contact', text: 'Cảm ơn em nhiều' },
      ],
    },
    // Tab "Cần người" (ảnh B3)
    {
      name: 'Chị Thu', ch: 'webchat', score: 30, handledBy: 'human', isReplied: false,
      msgs: [
        { at: today('09:12'), from: 'contact', text: 'Mình muốn hoàn tiền' },
        { at: today('09:13'), from: 'ai', text: 'Dạ em đã ghi nhận yêu cầu và đang chuyển anh chị đến nhân viên hỗ trợ.' },
      ],
      handoff: {
        reason: 'complaint', slaMin: 12,
        summary: 'Khách yêu cầu hoàn tiền, ngoài quyền tự xử lý của AI.\n• Khách đăng ký khoá online ngày 02/12\n• Chưa vào học buổi nào\n• Muốn hoàn 100% học phí\nGợi ý: kiểm tra chính sách hoàn tiền 7 ngày, xin số tài khoản qua cuộc gọi, không qua chat.',
      },
    },
    {
      name: 'Anh Bảo', ch: 'shopee', score: 25, handledBy: 'human', isReplied: false,
      msgs: [{ at: today('09:14'), from: 'contact', text: 'Giao sai màu rồi shop ơi' }],
      handoff: { reason: 'negative_sentiment', slaMin: 25, summary: 'Khách bức xúc vì giao sai màu sản phẩm. Cần đổi hàng hoặc hoàn tiền.' },
    },
    {
      name: 'Chị Hạnh', ch: 'tiktok_shop', score: 45, handledBy: 'human', isReplied: false,
      msgs: [{ at: today('09:09'), from: 'contact', text: 'Cho chị gặp người thật' }],
      handoff: { reason: 'customer_request', slaMin: 40, summary: 'Khách muốn nói chuyện với nhân viên.' },
    },
  ];

  for (const s of specs) {
    const contact = await prisma.contact.create({
      data: {
        orgId, fullName: s.name, crmName: s.name, phone: s.phone ?? null, phoneNormalized: s.phone ? `84${s.phone.slice(1)}` : null,
        source: s.source ?? null, leadScore: s.score ?? 0, assignedUserId: s.assignee ?? null,
        metadata: (s.meta ?? {}) as object, firstContactDate: s.firstContactAt ?? s.msgs[0].at, lastActivity: s.msgs[s.msgs.length - 1].at,
      },
    });
    for (const [i, fact] of (s.memory ?? []).entries()) {
      const at = new Date(s.msgs[0].at.getTime() + i * 60_000);
      await prisma.contactMemory.create({
        data: { orgId, contactId: contact.id, fact, factKey: factKeyOf(fact), channelType: s.ch, createdAt: at, lastSeenAt: at },
      });
    }
    for (const id of s.identities ?? [{ ch: s.ch, name: s.name }]) {
      await prisma.contactIdentity.create({ data: { orgId, contactId: contact.id, channelType: id.ch, externalId: `demo-${randomUUID().slice(0, 12)}`, displayName: id.name, verified: true } });
    }
    if (s.zaloFriendAt) {
      await prisma.friend.create({
        data: { orgId, contactId: contact.id, zaloAccountId: zalo.id, zaloUidInNick: `demo-${randomUUID().slice(0, 12)}`, becameFriendAt: s.zaloFriendAt },
      });
    }
    const last = s.msgs[s.msgs.length - 1];
    const isZalo = s.ch === 'zalo_personal';
    const conv = await prisma.conversation.create({
      data: {
        orgId, contactId: contact.id, threadType: 'user', externalThreadId: `demo-${randomUUID().slice(0, 12)}`,
        zaloAccountId: isZalo ? zalo.id : null, channelAccountId: accounts[s.ch]!, channelType: s.ch,
        lastMessageAt: last.at, unreadCount: s.unread ?? (s.isReplied ? 0 : 1), isReplied: s.isReplied,
        handledBy: s.handledBy === undefined ? null : s.handledBy,
      },
    });

    let lastInboundId: string | null = null;
    for (const [i, m] of s.msgs.entries()) {
      let runId: string | null = null;
      if (m.from === 'ai') {
        runId = randomUUID();
        await prisma.agentRun.create({
          data: {
            id: runId, orgId, conversationId: conv.id, messageId: lastInboundId, agent: 'sales:lead-qualifier-taki', intent: 'chao_hoi',
            confidence: 0.9, model: 'claude-sonnet-5-5', promptTokens: 980, completionTokens: 60, latencyMs: 1500,
            draftText: m.text, finalText: m.text, status: 'sent', reviewedBy: 'ai:auto', reviewedAt: m.at, createdAt: m.at,
            guardrailHits: [{ rule: 'knowledge', action: 'allow', detail: 'auto:0:hits=0' }, { rule: 'delivery', action: 'allow', detail: 'auto_send' }],
          },
        });
      }
      const msg = await prisma.message.create({
        data: {
          conversationId: conv.id, senderType: m.from === 'contact' ? 'contact' : 'self',
          senderName: m.from === 'contact' ? s.name : m.from === 'ai' ? 'Trợ lý AI' : 'Mai Anh',
          content: m.text, contentType: 'text', sentAt: new Date(m.at.getTime() + i * 1000), channelType: s.ch,
          origin: m.from, agentRunId: runId, sentVia: m.from === 'ai' ? 'ai' : 'user', repliedByUserId: m.from === 'human' ? owner.id : null,
          externalId: `demo-${randomUUID().slice(0, 12)}`, sendStatus: m.from === 'contact' ? null : 'sent',
        },
      });
      if (m.from === 'contact') lastInboundId = msg.id;
    }

    if (s.draft) {
      const runId = randomUUID();
      const sources = s.draft.sources.map((k) => ({
        docId: docs[k], chunkId: null,
        title: k === 'price' ? 'Bảng học phí 2026.pdf · trang 2' : k === 'schedule' ? 'Lịch khai giảng Q1' : 'Chính sách hoàn tiền',
      }));
      await prisma.agentRun.create({
        data: {
          id: runId, orgId, conversationId: conv.id, messageId: lastInboundId, agent: 'sales:abs-sales-agent', intent: s.draft.intent,
          confidence: s.draft.confidence, model: 'claude-sonnet-5-5', promptTokens: 1120, completionTokens: 120, latencyMs: 1800,
          costUsd: 0.0042, draftText: s.draft.text, status: 'drafted', sources,
          toolsCalled: [
            { name: 'customer_profile', status: 'read', ok: true },
            { name: 'search_knowledge', status: 'read', ok: true, detail: 'lịch khai giảng' },
          ],
          guardrailHits: [
            { rule: 'knowledge', action: 'allow', detail: `auto:${sources.length}:hits=${sources.length}` },
            { rule: 'delivery', action: 'block', detail: 'draft:autonomy_0' },
          ],
        },
      });
      await prisma.autoReplyDraft.create({
        data: {
          id: runId, orgId, conversationId: conv.id, contactId: contact.id, sourceMessageId: lastInboundId!, content: s.draft.text,
          rationale: `Dựa trên: ${sources.map((x) => x.title.split(' · ')[0].replace('.pdf', '')).join(', ')}`,
          provider: 'omnichat', model: 'claude-sonnet-5-5', latencyMs: 1800, state: 'pending',
        },
      });
    }

    if (s.handoff) {
      await prisma.handoff.create({
        data: {
          orgId, conversationId: conv.id, reason: s.handoff.reason, fromAgent: 'sales', toUserId: owner.id,
          summary: s.handoff.summary, slaDueAt: minutesFromNow(s.handoff.slaMin),
        },
      });
    }
  }

  // ── Lịch sử 6 ngày trước (cho trang Báo cáo). Số giả lập, cố định theo hạt giống → chạy lại ra cùng kết quả. ──
  let seed = 20261209;
  const rnd = () => { seed = (seed * 1103515245 + 12345) % 2147483648; return seed / 2147483648; };
  const pick = <T,>(xs: readonly T[]) => xs[Math.floor(rnd() * xs.length)];
  const HIST_CH: Ch[] = ['zalo_personal', 'zalo_personal', 'messenger', 'messenger', 'instagram', 'webchat', 'shopee', 'tiktok_shop', 'telegram'];
  const HIST_NAMES = ['Anh Bình', 'Chị Thu', 'Anh Khoa', 'Chị Mai', 'Anh Dũng', 'Chị Hằng', 'Anh Phúc', 'Chị Vy', 'Anh Long', 'Chị Trang', 'Anh Sơn', 'Chị Yến'];
  const HIST_ASK = ['Khoá AI học bao lâu ạ?', 'Có lớp online không em?', 'Cho chị xin lịch khai giảng', 'Học phí có trả góp không?', 'Em tư vấn giúp anh lộ trình', 'Shop còn suất không em?'];
  const HIST_REASON = ['complaint', 'complaint', 'customer_request', 'low_confidence', 'negative_sentiment', 'high_value_order'];
  /** Lô 7: ghi chú mẫu khi nhân viên bỏ nháp (chung chung, không nêu giá hay số liệu khoá học). */
  const DISMISS_NOTES = [
    'Khách đã hỏi lần 2 rồi, nên mời khách để lại số để tư vấn viên gọi',
    'Khách nhắn tối muộn thì hẹn sáng mai gọi lại, đừng gửi lịch dài',
    'Khách cũ đã học rồi, chào lại theo tên khoá đã học trước khi tư vấn',
  ] as const;
  const staffIds = [owner.id, hung.id];
  for (let back = 6; back >= 1; back--) {
    const n = 5 + Math.floor(rnd() * 4) + (6 - back);
    const aiShare = 0.35 + (6 - back) * 0.05;
    for (let k = 0; k < n; k++) {
      const ch = pick(HIST_CH);
      const name = pick(HIST_NAMES);
      const inAt = today(`${String(8 + Math.floor(rnd() * 12)).padStart(2, '0')}:${String(Math.floor(rnd() * 60)).padStart(2, '0')}`, -back);
      const byAi = rnd() < aiShare;
      const staff = pick(staffIds);
      const replyAt = new Date(inAt.getTime() + (byAi ? 6 + Math.floor(rnd() * 20) : 30 + Math.floor(rnd() * 150)) * 1000);
      const contact = await prisma.contact.create({ data: { orgId, fullName: name, crmName: name, firstContactDate: inAt, lastActivity: replyAt } });
      const conv = await prisma.conversation.create({
        data: {
          orgId, contactId: contact.id, threadType: 'user', externalThreadId: `demo-${randomUUID().slice(0, 12)}`,
          zaloAccountId: ch === 'zalo_personal' ? zalo.id : null, channelAccountId: accounts[ch]!, channelType: ch,
          lastMessageAt: replyAt, unreadCount: 0, isReplied: true, handledBy: 'done',
        },
      });
      const inMsg = await prisma.message.create({
        data: { conversationId: conv.id, senderType: 'contact', senderName: name, content: pick(HIST_ASK), contentType: 'text', sentAt: inAt, channelType: ch, origin: 'contact', externalId: `demo-${randomUUID().slice(0, 12)}` },
      });
      const runId = randomUUID();
      if (byAi) {
        await prisma.agentRun.create({
          data: {
            id: runId, orgId, conversationId: conv.id, messageId: inMsg.id, agent: 'sales:abs-sales-agent', intent: 'tu_van', confidence: 0.9,
            model: 'claude-sonnet-5-5', draftText: 'Dạ em gửi anh/chị thông tin ạ.', finalText: 'Dạ em gửi anh/chị thông tin ạ.', status: 'sent',
            reviewedBy: 'ai:auto', reviewedAt: replyAt, createdAt: replyAt, costUsd: 0.003,
          },
        });
      } else if (rnd() < 0.6) {
        // Lô 9: một phần lượt chuyển người là do chốt chặn nội dung của AI (để bảng quản trị có số).
        if (rnd() < 0.45) {
          const rule = pick(['price_mismatch', 'price_mismatch', 'number_not_in_docs', 'link_not_allowed', 'banned_phrase'] as const);
          await prisma.agentRun.create({
            data: {
              orgId, conversationId: conv.id, messageId: inMsg.id, agent: 'sales:abs-sales-agent', intent: 'hoi_gia', confidence: 0.6,
              model: 'claude-sonnet-5-5', draftText: null, status: 'blocked', createdAt: new Date(inAt.getTime() + 7000), costUsd: 0.003,
              guardrailHits: [{ rule, action: 'block', detail: 'lịch sử mẫu' }, { rule: 'delivery', action: 'block', detail: 'draft:guard' }],
            },
          });
        }
        await prisma.handoff.create({
          data: {
            orgId, conversationId: conv.id, reason: pick(HIST_REASON), fromAgent: 'sales', toUserId: staff, summary: 'Lịch sử mẫu',
            slaDueAt: new Date(inAt.getTime() + 15 * 60_000), acceptedAt: replyAt, resolvedAt: new Date(replyAt.getTime() + 600_000), resolvedBy: staff, createdAt: inAt,
          },
        });
      }
      // Lô 6: phần lớn hội thoại người trả lời có nháp AI trước đó → nhân viên gửi nguyên văn / sửa / viết lại / bỏ.
      // Tỉ lệ gửi nguyên văn tăng dần theo ngày (minh hoạ vòng học). Câu mẫu chung chung, không nêu số liệu khoá học.
      let staffText = 'Dạ em chào anh/chị, em hỗ trợ ngay ạ.';
      if (!byAi && rnd() < 0.75) {
        const t = 6 - back;
        const x = rnd();
        const kind = x < 0.3 + 0.06 * t ? 'verbatim' : x < 0.55 + 0.06 * t ? 'edited' : x < 0.7 + 0.04 * t ? 'rewritten' : 'dismissed';
        const draft = 'Dạ em chào anh/chị, em gửi lịch khai giảng gần nhất để anh/chị chọn nhé ạ.';
        const after = kind === 'verbatim' ? draft
          : kind === 'edited' ? 'Dạ em chào chị, em gửi lịch khai giảng gần nhất để chị chọn nhé ạ.'
          : kind === 'rewritten' ? 'Chị để lại số điện thoại, bạn tư vấn bên em gọi lại ngay ạ.' : null;
        const dRunId = randomUUID();
        const draftAt = new Date(inAt.getTime() + 8000);
        await prisma.agentRun.create({
          data: {
            id: dRunId, orgId, conversationId: conv.id, messageId: inMsg.id, agent: 'sales:abs-sales-agent', intent: 'tu_van', confidence: 0.7,
            model: 'claude-sonnet-5-5', draftText: draft, finalText: after, status: after ? 'approved' : 'rejected',
            reviewedBy: staff, reviewedAt: new Date(replyAt.getTime() - 5000), createdAt: draftAt, costUsd: 0.003,
          },
        });
        const editRatio = kind === 'verbatim' ? 0 : kind === 'edited' ? 0.08 : kind === 'rewritten' ? 0.82 : null;
        await prisma.aiFeedback.create({
          data: {
            orgId, runId: dRunId, conversationId: conv.id, kind, editRatio, beforeText: draft, afterText: after, userId: staff, createdAt: replyAt,
            reason: kind === 'dismissed' ? pick(['wrong_info', 'wrong_info', 'wrong_tone', 'no_reply_needed', 'other'] as const) : null,
            // Lô 7: vài lần bỏ có ghi chú → thành đề xuất bài học.
            note: kind === 'dismissed' && rnd() < 0.6 ? pick(DISMISS_NOTES) : null,
          },
        });
        if (rnd() < 0.1) {
          await prisma.aiFeedback.create({
            data: { orgId, runId: dRunId, conversationId: conv.id, kind: 'flagged', note: 'AI chưa hỏi khách học online hay tại lớp', beforeText: draft, userId: staff, createdAt: new Date(replyAt.getTime() + 60_000) },
          });
        }
        if (after) staffText = after;
      }
      await prisma.message.create({
        data: {
          conversationId: conv.id, senderType: 'self', senderName: byAi ? 'Trợ lý AI' : staff === owner.id ? 'Mai Anh' : 'Hùng (CSKH)',
          content: byAi ? 'Dạ em gửi anh/chị thông tin ạ.' : staffText, contentType: 'text', sentAt: replyAt, channelType: ch,
          origin: byAi ? 'ai' : 'human', agentRunId: byAi ? runId : null, sentVia: byAi ? 'ai' : 'user', repliedByUserId: byAi ? null : staff,
          externalId: `demo-${randomUUID().slice(0, 12)}`, sendStatus: 'sent',
        },
      });
      if (rnd() < 0.2) {
        await prisma.agentAction.create({
          data: {
            orgId, conversationId: conv.id, contactId: contact.id, agentRunId: runId, tool: 'draft_order', input: {}, result: {},
            status: 'confirmed', summary: 'Đơn nháp mẫu', decidedBy: staff, decidedAt: new Date(replyAt.getTime() + 1800_000), createdAt: replyAt,
          },
        });
      }
    }
  }

  const counts = {
    kenh: await prisma.channelAccount.count({ where: { orgId } }),
    khach: await prisma.contact.count({ where: { orgId } }),
    hoiThoai: await prisma.conversation.count({ where: { orgId } }),
    tin: await prisma.message.count({ where: { conversationId: { in: (await prisma.conversation.findMany({ where: { orgId }, select: { id: true } })).map((c) => c.id) } } }),
    luotAi: await prisma.agentRun.count({ where: { orgId } }),
    chuyenNguoi: await prisma.handoff.count({ where: { orgId } }),
    phanHoiAi: await prisma.aiFeedback.count({ where: { orgId } }),
  };
  // Lô 7: một bài học chủ đã tự thêm, để mục "Đang dùng" có ví dụ.
  await prisma.aiLesson.create({
    data: { orgId, kind: 'rule', source: 'manual', status: 'approved', text: 'Khách hỏi lịch khai giảng thì hỏi khách muốn học online hay tại lớp trước khi gửi lịch',
      createdById: owner.id, reviewedById: owner.id, reviewedAt: new Date() },
  });
  console.log('✅ Xong:', JSON.stringify(counts), `· nhân viên phụ: ${hung.fullName}`);
}

main()
  .catch((err) => { console.error('❌', err); process.exitCode = 1; })
  .finally(() => prisma.$disconnect());
