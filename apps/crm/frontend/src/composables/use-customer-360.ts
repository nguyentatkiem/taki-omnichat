/**
 * use-customer-360 — TAKI OmniChat lô 2c: hồ sơ gọn của khách theo hội thoại (ảnh B1).
 * Dùng chung cho đầu khung chat (dòng "Đã gộp hồ sơ…", chip "… phụ trách") và cột Khách 360.
 * Một hội thoại chỉ tải một lần cùng lúc (gộp yêu cầu trùng), làm mới khi có sự kiện AI của hội thoại đó.
 */
import { computed, onBeforeUnmount, ref, watch, type Ref } from 'vue';
import { api } from '@/api';
import { apiErrorText, onAiEvent } from '@/composables/use-ai-handling';

export interface Customer360 {
  contact: {
    id: string; name: string; avatarUrl: string | null; leadScore: number; temperature: 'hot' | 'warm' | 'cold';
    phoneMasked: string | null; source: string | null; industry: string | null; scale: string | null;
    assignee: { id: string; name: string } | null;
  } | null;
  channels: Array<{ channelType: string; label: string; displayName: string | null; verified: boolean }>;
  timeline: Array<{ at: string; kind: string; text: string }>;
  /** Tài liệu AI đã trích trong hội thoại này (mục "Chính sách liên quan"). */
  docs?: Array<{ id: string; title: string; kind: string }>;
}

const cache = new Map<string, Customer360>();
const inflight = new Map<string, Promise<Customer360>>();
const version = ref(0);

async function fetch360(id: string, force = false): Promise<Customer360> {
  if (!force && cache.has(id)) return cache.get(id)!;
  const running = inflight.get(id);
  if (running) return running;
  const p = api.get<Customer360>(`/conversations/${id}/customer-360`)
    .then((r) => { cache.set(id, r.data); version.value++; return r.data; })
    .finally(() => inflight.delete(id));
  inflight.set(id, p);
  return p;
}

/** Câu "Đã gộp hồ sơ với Zalo và SĐT 09•• ••• 218" — các kênh khác kênh đang chat + SĐT. Không có gì để gộp → ''. Thuần. */
export function mergedText(data: Customer360 | null, currentChannel: string | null | undefined): string {
  if (!data?.contact) return '';
  const norm = (t: string | null | undefined) => (t === 'zalo_personal' || t === 'zalo_oa' ? 'zalo' : t ?? '');
  const cur = norm(currentChannel);
  const others = [...new Set(data.channels.filter((c) => norm(c.channelType) !== cur).map((c) => c.label))];
  const parts = [...others];
  if (data.contact.phoneMasked) parts.push(`SĐT ${data.contact.phoneMasked}`);
  if (!parts.length || !others.length) return '';
  const list = parts.length === 1 ? parts[0] : `${parts.slice(0, -1).join(', ')} và ${parts[parts.length - 1]}`;
  return `Đã gộp hồ sơ với ${list}`;
}

export function useCustomer360(conversationId: Ref<string | null | undefined>) {
  const loading = ref(false);
  const error = ref('');
  const data = computed<Customer360 | null>(() => {
    void version.value; // phụ thuộc để cập nhật khi cache đổi
    const id = conversationId.value;
    return id ? cache.get(id) ?? null : null;
  });

  async function load(force = false) {
    const id = conversationId.value;
    error.value = '';
    if (!id) return;
    loading.value = !cache.has(id);
    try {
      await fetch360(id, force);
    } catch (err) {
      if (id === conversationId.value) error.value = apiErrorText(err, 'Chưa tải được hồ sơ khách.');
    } finally {
      if (id === conversationId.value) loading.value = false;
    }
  }

  watch(conversationId, () => { void load(); }, { immediate: true });
  const off = onAiEvent((_ev, p) => {
    if (!p.conversationId || p.conversationId === conversationId.value) void load(true);
  });
  onBeforeUnmount(off);

  return { data, loading, error, reload: () => load(true) };
}
