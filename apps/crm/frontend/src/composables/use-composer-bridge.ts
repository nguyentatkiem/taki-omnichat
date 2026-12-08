/**
 * use-composer-bridge.ts — TAKI OmniChat GĐ3 bước 11: nối cột "Trợ lý AI" với ô soạn tin của khung chat.
 * MessageThread đẩy chữ đang soạn vào `text` (để "Dịch câu đang soạn") và nghe `requests` (để "Đưa vào ô soạn").
 * Không gửi gì: chữ chỉ được đặt vào ô soạn, nhân viên tự bấm gửi.
 */
import { ref } from 'vue';

const text = ref('');
const conversationId = ref<string | null>(null);
/** Mỗi lần "Đưa vào ô soạn" tăng seq để MessageThread nhận cả khi chữ giống lần trước. */
const request = ref<{ seq: number; conversationId: string; text: string } | null>(null);
let seq = 0;

export function useComposerBridge() {
  return {
    text,
    conversationId,
    request,
    /** Đặt chữ vào ô soạn của hội thoại đang mở (thay chữ đang có). */
    insert(convId: string, t: string) {
      request.value = { seq: ++seq, conversationId: convId, text: t };
    },
  };
}
