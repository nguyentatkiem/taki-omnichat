<!--
  Customer360Panel.vue — TAKI OmniChat lô 2c (ảnh B1, cột 3 "Khách 360 & Trợ lý AI").
  Hồ sơ gọn: tên + nhiệt độ lead + điểm, kênh liên hệ đã gộp, thông tin, Trợ lý AI (6 nút), dòng thời gian.
  Toàn bộ CRM cũ (sửa hồ sơ, tag, ghi chú, lịch hẹn…) vẫn còn ở nút "Hồ sơ đầy đủ".
  Dữ liệu: GET /api/v1/conversations/:id/customer-360 (SĐT đã che ở máy chủ).
-->
<template>
  <aside class="c360" aria-label="Khách 360">
    <div class="c360-scroll">
      <h2 v-if="isMobile" class="c360-sheet-title">Hồ sơ khách</h2>
      <div v-else class="c360-eyebrow">KHÁCH 360</div>

      <div v-if="loading && !data" class="c360-skeleton" aria-busy="true">
        <div class="sk sk-av" /><div class="sk sk-line" /><div class="sk sk-line short" />
      </div>

      <template v-else-if="c">
        <header class="c360-head">
          <Avatar :src="c.avatarUrl" :name="c.name" :size="56" :platform="platform" :gradient-seed="c.id" />
          <div class="c360-head-text">
            <h3 class="c360-name">{{ c.name }}</h3>
            <span class="c360-temp" :class="c.temperature">{{ TEMP_VI[c.temperature] }}</span>
          </div>
        </header>

        <div class="c360-score">
          <div class="c360-score-top">
            <span>Điểm khách tiềm năng</span>
            <span class="c360-score-num"><b>{{ c.leadScore }}</b>/100</span>
          </div>
          <div class="c360-bar" role="progressbar" :aria-valuenow="c.leadScore" aria-valuemin="0" aria-valuemax="100">
            <span :style="{ width: `${Math.max(0, Math.min(100, c.leadScore))}%` }" />
          </div>
        </div>

        <section class="c360-sec">
          <h4>Kênh liên hệ</h4>
          <div v-for="(ch, i) in data!.channels" :key="i" class="c360-row">
            <span class="c360-k"><span class="c360-dot" :style="{ background: dotOf(ch.channelType) }" />{{ ch.label }}</span>
            <span class="c360-v">{{ ch.displayName || '—' }}</span>
          </div>
          <div v-if="c.phoneMasked" class="c360-row">
            <span class="c360-k"><PhoneIcon :size="13" class="c360-ic" />Điện thoại</span>
            <span class="c360-v">{{ c.phoneMasked }}</span>
          </div>
          <p v-if="!data!.channels.length && !c.phoneMasked" class="c360-empty">Chưa có kênh nào khác.</p>
        </section>

        <section class="c360-sec">
          <h4>Thông tin</h4>
          <div class="c360-row"><span class="c360-k">Nguồn</span><span class="c360-v">{{ c.source || '—' }}</span></div>
          <div class="c360-row"><span class="c360-k">Ngành</span><span class="c360-v">{{ c.industry || '—' }}</span></div>
          <div class="c360-row"><span class="c360-k">Quy mô</span><span class="c360-v">{{ c.scale || '—' }}</span></div>
          <div class="c360-row"><span class="c360-k">Phụ trách</span><span class="c360-v">{{ c.assignee?.name || 'Chưa giao' }}</span></div>
        </section>

        <!-- Lô 7b: điều khách tự kể mà AI nhớ (xem / xoá) -->
        <ContactMemoryCard :contact-id="c.id" />

        <!-- Ảnh B3: tài liệu AI đã dựa vào trong hội thoại này -->
        <section v-if="data!.docs?.length" class="c360-sec">
          <h4>Chính sách liên quan</h4>
          <router-link
            v-for="d in data!.docs"
            :key="d.id"
            class="c360-doc"
            :to="{ name: 'Settings.Knowledge' }"
            :title="`Mở Kho tri thức: ${d.title}`"
          >
            <FileTextIcon :size="15" class="c360-doc-ic" />
            <span class="c360-doc-t">{{ d.title }}</span>
          </router-link>
        </section>

        <slot name="extra" />
      </template>

      <p v-else-if="error" class="c360-empty" role="alert">{{ error }}</p>
      <p v-else class="c360-empty">Hội thoại nhóm — không có hồ sơ khách riêng.</p>

      <section v-if="aiAssistant && conversationId" class="c360-sec">
        <h4 class="c360-ai-h"><span class="spark" aria-hidden="true">✦</span> Trợ lý AI</h4>
        <AiAssistantPanel :conversation-id="conversationId" compact />
      </section>

      <section v-if="data?.timeline?.length" class="c360-sec">
        <h4>Dòng thời gian</h4>
        <ol class="c360-tl">
          <li v-for="(t, i) in data.timeline" :key="i">{{ t.text }} · {{ when(t.at) }}</li>
        </ol>
      </section>

      <button v-if="c" class="c360-full" @click="$emit('open-full')">
        <UserRoundCog :size="15" /> Hồ sơ đầy đủ (sửa, tag, ghi chú, lịch hẹn)
      </button>
    </div>
  </aside>
</template>

<script setup lang="ts">
import { computed, toRef } from 'vue';
import { FileText as FileTextIcon, Phone as PhoneIcon, UserRoundCog } from 'lucide-vue-next';
import Avatar from '@/components/ui/Avatar.vue';
import AiAssistantPanel from '@/components/chat/ai/AiAssistantPanel.vue';
import ContactMemoryCard from '@/components/chat/ContactMemoryCard.vue';
import { channelMeta } from '@/constants/channels';
import { useCustomer360 } from '@/composables/use-customer-360';
import { useMobile } from '@/composables/use-mobile';

const props = defineProps<{ conversationId: string | null; platform?: string | null; aiAssistant?: boolean }>();
defineEmits<{ 'open-full': [] }>();

const TEMP_VI = { hot: 'Lead nóng', warm: 'Lead ấm', cold: 'Lead lạnh' } as const;

const { data, loading, error } = useCustomer360(toRef(props, 'conversationId'));
const { isMobile } = useMobile();
const c = computed(() => data.value?.contact ?? null);

function dotOf(t: string): string {
  const key = t === 'zalo_personal' || t === 'zalo_oa' ? 'zalo' : t;
  return channelMeta(key)?.background ?? 'var(--omni-text-3)';
}

function when(iso: string): string {
  const d = new Date(iso);
  const now = new Date();
  const day = (x: Date) => new Date(x.getFullYear(), x.getMonth(), x.getDate()).getTime();
  const diff = Math.round((day(now) - day(d)) / 86_400_000);
  const hm = d.toLocaleTimeString('vi-VN', { hour: '2-digit', minute: '2-digit' });
  if (diff === 0) return hm;
  if (diff === 1) return 'hôm qua';
  if (diff > 1 && diff < 7) return `${diff} ngày trước`;
  return d.toLocaleDateString('vi-VN', { day: '2-digit', month: '2-digit' });
}
</script>

<style scoped>
.c360 { height: 100%; background: var(--omni-surface); display: flex; flex-direction: column; min-width: 0; }
.c360-scroll { flex: 1; overflow-y: auto; padding: 18px 18px 24px; display: flex; flex-direction: column; gap: 18px; }
.c360-sheet-title { font-size: 24px; font-weight: 700; margin: 4px 0 -4px; color: var(--omni-text); }
.c360-eyebrow { font-size: 11px; font-weight: 700; letter-spacing: 0.12em; color: var(--omni-text-3); margin-bottom: -6px; }

.c360-head { display: flex; align-items: center; gap: 12px; }
.c360-head-text { min-width: 0; display: flex; flex-direction: column; align-items: flex-start; gap: 5px; }
.c360-name { margin: 0; font-size: 19px; font-weight: 700; color: var(--omni-text); line-height: 1.2; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; max-width: 100%; }
.c360-temp { font-size: 11.5px; font-weight: 600; padding: 3px 9px; border-radius: 8px; }
.c360-temp.hot { background: #FFEDD5; color: #C2410C; }
.c360-temp.warm { background: var(--omni-warning-soft); color: #92400E; }
.c360-temp.cold { background: var(--omni-info-soft); color: var(--omni-info); }
html[data-theme="dark"] .c360-temp.hot { background: rgba(234, 88, 12, 0.2); color: #FDBA74; }
html[data-theme="dark"] .c360-temp.warm { color: #FCD34D; }

.c360-score { border: 1px solid var(--omni-border); border-radius: var(--omni-radius-card); padding: 12px 14px; background: var(--omni-surface-2); }
.c360-score-top { display: flex; justify-content: space-between; align-items: baseline; font-size: 12.5px; font-weight: 600; color: var(--omni-text); }
.c360-score-num { font-size: 12px; color: var(--omni-ai-text); }
.c360-score-num b { font-size: 20px; font-weight: 700; }
.c360-bar { height: 6px; background: var(--omni-border); border-radius: 3px; overflow: hidden; margin-top: 8px; }
.c360-bar span { display: block; height: 100%; background: var(--omni-primary); border-radius: 3px; transition: width 0.3s; }

.c360-sec h4 { margin: 0 0 8px; font-size: 14.5px; font-weight: 700; color: var(--omni-text); }
.c360-row { display: flex; justify-content: space-between; align-items: center; gap: 10px; font-size: 13px; padding: 5px 0; }
.c360-k { display: inline-flex; align-items: center; gap: 7px; color: var(--omni-text-2); flex-shrink: 0; }
.c360-v { color: var(--omni-text); font-weight: 500; text-align: right; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; min-width: 0; }
.c360-dot { width: 9px; height: 9px; border-radius: 50%; flex-shrink: 0; }
.c360-ic { color: var(--omni-text-3); }
.c360-empty { margin: 0; font-size: 12.5px; color: var(--omni-text-3); }

.c360-doc {
  display: flex; align-items: center; gap: 8px;
  padding: 8px 10px; margin-bottom: 6px;
  border: 1px solid var(--omni-border); border-radius: 10px;
  color: var(--omni-text); text-decoration: none; font-size: 13px;
}
.c360-doc:hover { border-color: var(--omni-primary); color: var(--omni-primary); }
.c360-doc-ic { color: var(--omni-primary); flex-shrink: 0; }
.c360-doc-t { overflow: hidden; text-overflow: ellipsis; white-space: nowrap; min-width: 0; }

.c360-ai-h { display: flex; align-items: center; gap: 6px; color: var(--omni-ai-text) !important; }
.c360-ai-h .spark { background: var(--omni-ai-gradient); -webkit-background-clip: text; background-clip: text; color: transparent; }

.c360-tl { list-style: none; margin: 0; padding: 0 0 0 14px; border-left: 2px solid var(--omni-border); display: flex; flex-direction: column; gap: 9px; }
.c360-tl li { font-size: 12.5px; color: var(--omni-text-2); position: relative; }
.c360-tl li::before { content: ''; position: absolute; left: -19px; top: 6px; width: 8px; height: 8px; border-radius: 50%; background: var(--omni-surface); border: 2px solid var(--omni-primary); }

.c360-full {
  display: inline-flex; align-items: center; justify-content: center; gap: 6px;
  height: 36px; border: 1px dashed var(--omni-border); border-radius: var(--omni-radius-btn);
  background: transparent; color: var(--omni-text-2); font: inherit; font-size: 12.5px; cursor: pointer;
}
.c360-full:hover { color: var(--omni-primary); border-color: var(--omni-primary); }

.c360-skeleton { display: flex; flex-direction: column; gap: 10px; }
.sk { background: var(--omni-surface-2); border-radius: 8px; animation: sk 1.2s ease-in-out infinite; }
.sk-av { width: 56px; height: 56px; border-radius: 50%; }
.sk-line { height: 14px; width: 80%; }
.sk-line.short { width: 50%; }
@keyframes sk { 50% { opacity: 0.5; } }
@media (prefers-reduced-motion: reduce) { .sk { animation: none; } }
</style>
