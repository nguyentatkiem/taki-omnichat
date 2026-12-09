<!-- TAKI OmniChat · Lô 7b (09/12/2026, Sếp chốt "Bật nhớ"): "AI nhớ về khách" trong Hồ sơ khách.
     Điều khách tự kể trong chat (AI rút ra), mới nhất trước. Nhân viên xoá từng điều hoặc xoá hết (xoá thật).
     API: GET / DELETE /api/v1/contacts/:id/memory[/:memoryId]. Backend: agent-bridge/contact-memory.ts. -->
<template>
  <section class="cm" aria-labelledby="cm-h">
    <div class="cm-head">
      <h4 id="cm-h"><span class="spark" aria-hidden="true">✦</span> AI nhớ về khách</h4>
      <button v-if="items.length > 1" type="button" class="cm-link" :disabled="busy" @click="forget(null)">Xoá hết</button>
    </div>
    <p v-if="loading && !loaded" class="cm-empty">Đang tải…</p>
    <p v-else-if="error" class="cm-empty" role="alert">{{ error }}</p>
    <template v-else-if="loaded">
      <p v-if="!enabled" class="cm-note">Đang tắt nhớ khách (Cài đặt AI). AI không ghi thêm và không dùng các điều dưới đây.</p>
      <ul v-if="items.length" class="cm-list">
        <li v-for="(m, i) in items" :key="m.id" :class="{ off: i >= toAi }">
          <span class="cm-fact">{{ m.fact }}</span>
          <span class="cm-meta">{{ channelMeta(m.channelType) ? `${channelMeta(m.channelType)!.label} · ` : '' }}{{ when(m.lastSeenAt) }}{{ m.timesSeen > 1 ? ` · ${m.timesSeen} lần` : '' }}</span>
          <button type="button" class="cm-x" :disabled="busy" :aria-label="`Xoá: ${m.fact}`" title="Xoá điều này" @click="forget(m.id)">×</button>
        </li>
      </ul>
      <p v-else class="cm-empty">Chưa nhớ gì. Khi khách kể về mình (ngành, quy mô, nhu cầu…), AI sẽ ghi lại ở đây.</p>
      <p v-if="items.length > toAi" class="cm-note">AI chỉ dùng {{ toAi }} điều mới nhất.</p>
    </template>
  </section>
</template>

<script setup lang="ts">
import { ref, watch } from 'vue';
import { api } from '@/api';
import { channelMeta } from '@/constants/channels';
import { apiErrorText } from '@/composables/use-ai-handling';
import { useToast } from '@/composables/use-toast';

interface MemoryItem { id: string; fact: string; channelType: string | null; timesSeen: number; createdAt: string; lastSeenAt: string }

const props = defineProps<{ contactId: string }>();
const toast = useToast();
const items = ref<MemoryItem[]>([]);
const enabled = ref(true);
const toAi = ref(10);
const loading = ref(false);
const loaded = ref(false);
const error = ref('');
const busy = ref(false);

async function load() {
  const id = props.contactId;
  loading.value = true;
  error.value = '';
  try {
    const { data } = await api.get(`/contacts/${id}/memory`);
    if (id !== props.contactId) return; // đã đổi khách
    items.value = data.items;
    enabled.value = data.enabled;
    toAi.value = data.toAi;
    loaded.value = true;
  } catch (err) {
    error.value = apiErrorText(err, 'Chưa tải được trí nhớ của AI.');
  } finally {
    loading.value = false;
  }
}
watch(() => props.contactId, () => { loaded.value = false; items.value = []; void load(); }, { immediate: true });

async function forget(memoryId: string | null) {
  if (!memoryId && !window.confirm('Xoá hết những gì AI nhớ về khách này? Không khôi phục được.')) return;
  busy.value = true;
  try {
    await api.delete(memoryId ? `/contacts/${props.contactId}/memory/${memoryId}` : `/contacts/${props.contactId}/memory`);
    items.value = memoryId ? items.value.filter((m) => m.id !== memoryId) : [];
    toast.success(memoryId ? 'Đã xoá, AI không dùng điều này nữa' : 'Đã xoá hết trí nhớ về khách');
  } catch (err) {
    toast.error(apiErrorText(err, 'Không xoá được'));
  } finally {
    busy.value = false;
  }
}

function when(iso: string) {
  return new Date(iso).toLocaleDateString('vi-VN', { timeZone: 'Asia/Ho_Chi_Minh', day: '2-digit', month: '2-digit' });
}
</script>

<style scoped>
.cm { padding-top: 14px; margin-top: 14px; border-top: 1px solid var(--omni-border); }
.cm-head { display: flex; align-items: baseline; justify-content: space-between; gap: 8px; margin-bottom: 8px; }
h4 { margin: 0; font-size: 14.5px; font-weight: 700; color: var(--omni-text); }
.spark { background: var(--omni-ai-gradient); -webkit-background-clip: text; background-clip: text; color: transparent; }
.cm-link { background: none; border: 0; padding: 0; font: inherit; font-size: 12.5px; font-weight: 600; color: var(--omni-danger); cursor: pointer; }
.cm-list { list-style: none; margin: 0; padding: 0; display: flex; flex-direction: column; gap: 6px; }
.cm-list li { display: grid; grid-template-columns: 1fr auto; column-gap: 6px; align-items: start; padding: 7px 8px 7px 10px; border-radius: 10px; background: var(--omni-ai-soft, var(--omni-surface-2)); }
.cm-list li.off { opacity: .6; }
.cm-fact { font-size: 13px; line-height: 1.45; color: var(--omni-text); word-break: break-word; }
.cm-meta { grid-column: 1; font-size: 11.5px; color: var(--omni-text-3); margin-top: 2px; }
.cm-x { grid-column: 2; grid-row: 1 / span 2; width: 24px; height: 24px; border: 0; border-radius: 6px; background: transparent; color: var(--omni-text-2); font-size: 17px; line-height: 1; cursor: pointer; }
.cm-x:hover:not(:disabled) { background: var(--omni-surface); color: var(--omni-danger); }
.cm-x:focus-visible, .cm-link:focus-visible { outline: 2px solid var(--omni-primary); outline-offset: 2px; }
.cm-empty, .cm-note { margin: 0; font-size: 12.5px; line-height: 1.5; color: var(--omni-text-2); }
.cm-note { margin-top: 6px; }
</style>
