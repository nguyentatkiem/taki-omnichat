<!-- TAKI OmniChat GĐ2 (12/2026): thẻ "Có thể là cùng người" — gợi ý gộp hồ sơ khách qua nhiều kênh.
     Không tự gộp: khách mới trùng SĐT/email CHƯA xác thực → nhân viên bấm Gộp / Không phải.
     Gộp = gắn hồ sơ mới làm con của hồ sơ có sẵn (cơ chế KH cha–con) → tách lại được. -->
<template>
  <section v-if="items.length" class="msc" aria-label="Gợi ý gộp hồ sơ khách">
    <div v-for="s in items" :key="s.id" class="msc-card">
      <div class="msc-head">
        <span class="msc-icon" aria-hidden="true">⇄</span>
        Có thể là cùng người
      </div>
      <div class="msc-body">
        <Avatar :src="s.other.avatarUrl" :name="s.other.name" :size="34" :gradient-seed="s.other.id" :platform="primaryChannel(s.other.channels)" />
        <div class="msc-info">
          <div class="msc-name" :title="s.other.name">{{ s.other.name }}</div>
          <div class="msc-meta">
            <span v-for="c in s.other.channels" :key="c" class="msc-ch">
              <span class="msc-dot" :style="{ background: channelMeta(normalizeKey(c))?.background || '#94A3B8' }"></span>
              {{ channelMeta(normalizeKey(c))?.label || c }}
            </span>
          </div>
          <div class="msc-why">Trùng {{ s.reason === 'phone' ? `số điện thoại${s.other.phone ? ' ' + s.other.phone : ''}` : 'email' }} — khách tự nhập, chưa xác thực</div>
        </div>
      </div>
      <div class="msc-actions">
        <button class="msc-btn primary" :disabled="busy === s.id" @click="decide(s, 'accept')">Gộp</button>
        <button class="msc-btn" :disabled="busy === s.id" @click="decide(s, 'reject')">Không phải</button>
      </div>
    </div>
  </section>
</template>

<script setup lang="ts">
import { ref, watch } from 'vue';
import { api } from '@/api';
import Avatar from '@/components/ui/Avatar.vue';
import { channelMeta } from '@/constants/channels';
import { useToast } from '@/composables/use-toast';

interface Suggestion {
  id: string;
  reason: 'phone' | 'email' | string;
  other: { id: string; name: string; avatarUrl: string | null; phone: string | null; hasEmail: boolean; channels: string[] };
}

const props = defineProps<{ contactId: string | null }>();
const emit = defineEmits<{ merged: [parentContactId: string] }>();
const toast = useToast();
const items = ref<Suggestion[]>([]);
const busy = ref<string | null>(null);

function normalizeKey(c: string): string {
  return c === 'zalo_personal' || c === 'zalo_oa' ? 'zalo' : c;
}
function primaryChannel(chs: string[]): string | null {
  return chs.length ? normalizeKey(chs[0]!) : null;
}

async function load(id: string | null) {
  items.value = [];
  if (!id) return;
  try {
    const { data } = await api.get(`/contacts/${id}/merge-suggestions`);
    if (props.contactId === id) items.value = data.suggestions ?? [];
  } catch {
    // Không có gợi ý / lỗi mạng → không hiện thẻ (không chặn cột phải)
  }
}

async function decide(s: Suggestion, action: 'accept' | 'reject') {
  busy.value = s.id;
  try {
    const { data } = await api.post(`/merge-suggestions/${s.id}/${action}`);
    items.value = items.value.filter((x) => x.id !== s.id);
    if (action === 'accept') {
      toast.push(`Đã gộp với ${s.other.name}. Tách lại được ở hồ sơ khách.`, 'success', 3500);
      emit('merged', data.parentContactId);
    } else {
      toast.push('Đã ghi nhận: không phải cùng người', 'default');
    }
  } catch (err) {
    const msg = (err as { response?: { data?: { error?: string } } }).response?.data?.error;
    toast.push(msg || 'Không thực hiện được, thử lại', 'error');
  } finally {
    busy.value = null;
  }
}

watch(() => props.contactId, (id) => void load(id), { immediate: true });
</script>

<style scoped>
.msc { padding: 8px 12px 0; }
.msc-card {
  border: 1px solid #E6E8EC;
  border-left: 3px solid #4F46E5;
  border-radius: 10px;
  background: #FFFFFF;
  padding: 10px 12px;
  margin-bottom: 8px;
}
.msc-head { display: flex; align-items: center; gap: 6px; font-size: 12px; font-weight: 700; color: #4F46E5; text-transform: none; }
.msc-icon { font-size: 13px; }
.msc-body { display: flex; gap: 10px; margin-top: 8px; align-items: flex-start; }
.msc-info { min-width: 0; flex: 1; }
.msc-name { font-size: 13.5px; font-weight: 600; color: #0F172A; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.msc-meta { display: flex; flex-wrap: wrap; gap: 8px; margin-top: 2px; }
.msc-ch { display: inline-flex; align-items: center; gap: 4px; font-size: 11.5px; color: #64748B; }
.msc-dot { width: 7px; height: 7px; border-radius: 50%; }
.msc-why { font-size: 11.5px; color: #94A3B8; margin-top: 4px; }
.msc-actions { display: flex; gap: 6px; margin-top: 10px; }
.msc-btn {
  height: 28px; padding: 0 12px; border-radius: 7px;
  border: 1px solid #E6E8EC; background: #FFFFFF; color: #0F172A;
  font-size: 12.5px; font-weight: 600; cursor: pointer;
}
.msc-btn.primary { background: #4F46E5; border-color: #4F46E5; color: #FFFFFF; }
.msc-btn:disabled { opacity: .6; cursor: default; }
</style>
