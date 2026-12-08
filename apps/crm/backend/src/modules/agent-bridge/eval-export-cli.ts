/**
 * eval-export-cli.ts — GĐ3 bước 12 (ADR 0014): xuất tình huống eval từ lịch sử chat thật, ĐÃ ẨN DANH.
 *
 *   npx tsx --env-file=.env src/modules/agent-bridge/eval-export-cli.ts --org <orgId> --confirm [--days 90] [--conversations 300] [--per-conv 2] [--sample 20] [--out <thư mục>]
 *
 * CHỈ ĐỌC (findMany), không ghi gì vào DB, không gửi gì cho ai. Bỏ qua: hội thoại nhóm, nick để chế độ Riêng tư (main),
 * nick đã xoá, tin đã thu hồi. Chỉ in số đếm — không in nội dung chat ra màn hình.
 * Ghi:  <out>/cases/lich-su-<ngày>.json   (bộ eval apps/agent tự đọc)   +   <out>/review.md (~20 mẫu cho chủ duyệt).
 * Mặc định <out> = apps/agent/data/omnichat-eval (data/ không vào git — quyết định 6 GĐ3).
 */
import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  buildDirectory, casesFromConversation, EVAL_CHANNELS, reviewMarkdown, sampleForReview,
  type EvalChannel, type HistConversation, type HistMessage,
} from './eval-export.js';

const DEFAULT_OUT = fileURLToPath(new URL('../../../../../agent/data/omnichat-eval/', import.meta.url));

function arg(name: string): string | undefined {
  const i = process.argv.indexOf(name);
  return i >= 0 ? process.argv[i + 1] : undefined;
}
function num(name: string, def: number, max: number): number {
  const v = Number(arg(name) ?? def);
  if (!Number.isInteger(v) || v <= 0 || v > max) fail(`${name} phải là số nguyên 1–${max}`);
  return v;
}
function fail(msg: string): never {
  console.error(`❌ ${msg}`);
  process.exit(2);
}

const orgId = arg('--org') ?? fail('cần --org <orgId>');
const days = num('--days', 90, 730);
const maxConversations = num('--conversations', 300, 5000);
const perConv = num('--per-conv', 2, 10);
const sampleN = num('--sample', 20, 200);
const out = arg('--out') ?? DEFAULT_OUT;

const dbUrl = process.env.DATABASE_URL ?? fail('chưa có DATABASE_URL');
let target = '(không đọc được)';
try {
  const u = new URL(dbUrl);
  target = `${u.hostname}:${u.port || 5432}/${u.pathname.replace(/^\//, '')}`; // không in mật khẩu
} catch { /* giữ mặc định */ }
console.log(`Nguồn: ${target} · tổ chức ${orgId} · ${days} ngày gần nhất · tối đa ${maxConversations} hội thoại · ${perConv} tình huống / hội thoại`);
console.log(`Ghi vào: ${out}`);
if (!process.argv.includes('--confirm')) fail('chỉ đọc DB, nhưng vẫn cần --confirm để chắc chắn đúng nguồn ở trên');

const { prisma } = await import('../../shared/database/prisma-client.js');
const since = new Date(Date.now() - days * 24 * 3600_000);

const convs = await prisma.conversation.findMany({
  where: {
    orgId,
    threadType: 'user',
    lastMessageAt: { gte: since },
    OR: [
      { zaloAccount: { is: { privacyMode: { not: 'main' }, purged: false, archivedAt: null } } },
      { zaloAccountId: null, channelType: { in: EVAL_CHANNELS.filter((c) => c !== 'zalo_personal') } },
    ],
  },
  orderBy: { lastMessageAt: 'desc' },
  take: maxConversations,
  select: {
    id: true, zaloAccountId: true, channelType: true,
    contact: { select: { fullName: true, crmName: true, zaloUsername: true } },
    zaloAccount: { select: { displayName: true } },
    messages: {
      where: { isDeleted: false, sentAt: { gte: since } },
      orderBy: { sentAt: 'desc' },
      take: 300,
      select: { id: true, senderType: true, senderName: true, content: true, contentType: true, sentAt: true, sentVia: true, origin: true },
    },
  },
});
const staff = await prisma.user.findMany({ where: { orgId }, select: { fullName: true } });
const nicks = await prisma.zaloAccount.findMany({ where: { orgId }, select: { displayName: true } });
const staffNames = [...staff.map((u) => u.fullName), ...nicks.map((n) => n.displayName ?? '')].filter(Boolean);
// Danh bạ cả tổ chức: che cả tên người khác được nhắc trong tin (không chỉ tên khách của hội thoại).
const book = await prisma.contact.findMany({ where: { orgId }, select: { fullName: true, crmName: true, zaloUsername: true } });
const senders = await prisma.message.findMany({
  where: { conversation: { orgId }, senderName: { not: null } }, distinct: ['senderName'], select: { senderName: true }, take: 20_000,
});
const directory = buildDirectory([
  ...book.flatMap((c) => [c.fullName, c.crmName, c.zaloUsername]), ...staffNames, ...senders.map((m) => m.senderName),
].filter((x): x is string => !!x));

let skippedPrivacy = 0;
const all = convs.flatMap((c) => {
  const channel: EvalChannel | null = c.zaloAccountId ? 'zalo_personal' : (EVAL_CHANNELS as readonly string[]).includes(c.channelType ?? '') ? (c.channelType as EvalChannel) : null;
  if (!channel) { skippedPrivacy++; return []; }
  const messages: HistMessage[] = c.messages.map((m) => {
    const fromContact = m.senderType === 'contact' || m.origin === 'contact';
    const ai = m.origin === 'ai';
    return {
      id: m.id,
      from: fromContact ? 'khach' : ai ? 'ai' : 'nhan_vien',
      human: !fromContact && !ai && m.origin !== 'automation' && m.sentVia === 'user',
      text: m.content,
      contentType: m.contentType,
      sentAt: m.sentAt,
    };
  });
  const conv: HistConversation = {
    id: c.id, channel, messages, directory,
    names: {
      contact: [c.contact?.fullName, c.contact?.crmName, c.contact?.zaloUsername, ...c.messages.filter((m) => m.senderType === 'contact').map((m) => m.senderName)]
        .filter((x): x is string => !!x),
      staff: [...staffNames, c.zaloAccount?.displayName ?? '', ...c.messages.filter((m) => m.senderType !== 'contact').map((m) => m.senderName ?? '')].filter(Boolean),
    },
  };
  return casesFromConversation(conv, { maxPerConversation: perConv });
});
await prisma.$disconnect();

const now = new Date();
mkdirSync(join(out, 'cases'), { recursive: true });
const file = join(out, 'cases', `lich-su-${now.toISOString().slice(0, 10)}.json`);
writeFileSync(file, `${JSON.stringify(all, null, 2)}\n`);
const sample = sampleForReview(all, sampleN);
writeFileSync(join(out, 'review.md'), reviewMarkdown(sample, all.length, now));

const byChannel = all.reduce<Record<string, number>>((m, c) => ({ ...m, [c.channel]: (m[c.channel] ?? 0) + 1 }), {});
console.log(`Đọc ${convs.length} hội thoại (bỏ ${skippedPrivacy} không thuộc kênh eval) → ${all.length} tình huống: ${Object.entries(byChannel).map(([k, v]) => `${k} ${v}`).join(' · ') || '—'}`);
console.log(`Đã ghi ${file}`);
console.log(`Mẫu để duyệt: ${join(out, 'review.md')} (${sample.length} mẫu) — đọc + đánh dấu trước khi chạy eval chính thức.`);
