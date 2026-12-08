/**
 * channels.ts — TAKI OmniChat GĐ2 (12/2026).
 * Nhận diện kênh trên giao diện: tên tiếng Việt, màu (theo prompts/02 — MÀU NHẬN DIỆN KÊNH), ký hiệu huy hiệu.
 * Hội thoại có nick Zalo = 'zalo'; hội thoại kênh ngoài Zalo dùng conversation.channelType.
 */
export type ChannelKey = 'zalo' | 'webchat' | 'messenger' | 'instagram' | 'whatsapp' | 'telegram' | 'email' | 'tiktok_shop' | 'shopee' | 'lazada';

export interface ChannelMeta {
  key: ChannelKey;
  label: string;
  /** Nền huy hiệu / chấm chip (CSS background — có thể là gradient). */
  background: string;
  /** Màu đơn để tô chữ / viền. */
  color: string;
  /** Ký hiệu trong huy hiệu tròn nhỏ. */
  glyph: string;
  /** Có cửa sổ trả lời 24 giờ (Meta). */
  windowHours?: number;
  /** Độ dài tối đa tin văn bản nền tảng nhận (khớp backend channel-send MAX_TEXT). */
  maxText?: number;
}

export const CHANNELS: Record<ChannelKey, ChannelMeta> = {
  zalo:      { key: 'zalo',      label: 'Zalo',      background: '#0068FF', color: '#0068FF', glyph: 'Z' },
  webchat:   { key: 'webchat',   label: 'Chat web',  background: '#4F46E5', color: '#4F46E5', glyph: 'W' },
  messenger: { key: 'messenger', label: 'Messenger', background: 'linear-gradient(135deg, #0099FF, #A033FF)', color: '#7B4BFF', glyph: 'M', windowHours: 24, maxText: 2000 },
  instagram: { key: 'instagram', label: 'Instagram', background: 'linear-gradient(135deg, #F58529, #DD2A7B, #8134AF)', color: '#DD2A7B', glyph: 'IG', windowHours: 24, maxText: 1000 },
  whatsapp:  { key: 'whatsapp',  label: 'WhatsApp',  background: '#25D366', color: '#1FA855', glyph: 'W', windowHours: 24 },
  telegram:  { key: 'telegram',  label: 'Telegram',  background: '#229ED9', color: '#229ED9', glyph: 'T' },
  email:     { key: 'email',     label: 'Email',     background: '#64748B', color: '#64748B', glyph: '@' },
  tiktok_shop: { key: 'tiktok_shop', label: 'TikTok Shop', background: '#000000', color: '#111827', glyph: 'TT' },
  shopee:    { key: 'shopee',    label: 'Shopee',    background: '#EE4D2D', color: '#EE4D2D', glyph: 'S' },
  lazada:    { key: 'lazada',    label: 'Lazada',    background: 'linear-gradient(135deg, #0F146D, #F57224)', color: '#0F146D', glyph: 'L' },
};

/** Chip lọc trên danh sách hội thoại (thứ tự hiển thị). */
export const CHANNEL_FILTER_CHIPS: Array<{ key: 'all' | ChannelKey; label: string }> = [
  { key: 'all', label: 'Tất cả' },
  { key: 'zalo', label: 'Zalo' },
  { key: 'messenger', label: 'Messenger' },
  { key: 'instagram', label: 'Instagram' },
  { key: 'tiktok_shop', label: 'TikTok Shop' },
  { key: 'shopee', label: 'Shopee' },
  { key: 'webchat', label: 'Web' },
];

/** Kênh của một hội thoại. Dữ liệu cũ (chưa có channelType) có nick Zalo → 'zalo'. */
export function channelOf(conv: { zaloAccount?: unknown; channelType?: string | null } | null | undefined): ChannelKey | null {
  if (!conv) return null;
  if (conv.zaloAccount) return 'zalo';
  const t = conv.channelType;
  if (!t || t === 'zalo_personal' || t === 'zalo_oa') return 'zalo';
  return t in CHANNELS ? (t as ChannelKey) : null;
}

export function isZaloConversation(conv: { zaloAccount?: unknown; channelType?: string | null } | null | undefined): boolean {
  return channelOf(conv) === 'zalo';
}

export function channelMeta(key: string | null | undefined): ChannelMeta | null {
  return key && key in CHANNELS ? CHANNELS[key as ChannelKey] : null;
}

/**
 * Cửa sổ 24h của Meta: tính từ tin KHÁCH gửi gần nhất. Trả null nếu kênh không có cửa sổ
 * hoặc khách chưa từng nhắn. hoursLeft <= 0 = đã đóng (Meta không cho gửi tin thường).
 */
export function messagingWindow(
  channel: ChannelKey | null,
  lastInboundAt: string | Date | null | undefined,
  now: Date = new Date(),
): { hoursLeft: number; closed: boolean; windowHours: number } | null {
  const meta = channel ? CHANNELS[channel] : null;
  if (!meta?.windowHours || !lastInboundAt) return null;
  const last = new Date(lastInboundAt).getTime();
  if (Number.isNaN(last)) return null;
  const leftMs = last + meta.windowHours * 3_600_000 - now.getTime();
  return { hoursLeft: Math.max(0, Math.floor(leftMs / 3_600_000)), closed: leftMs <= 0, windowHours: meta.windowHours };
}
