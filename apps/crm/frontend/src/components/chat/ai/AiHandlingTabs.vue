<!--
  AiHandlingTabs.vue — TAKI OmniChat GĐ3 bước 10 (ảnh B1, B3): 3 tab "✦ AI đang xử lý · Cần người · Xong" trên danh sách
  hội thoại. Mặc định không chọn tab nào = mọi hội thoại như màn chat cũ; bấm lại tab đang chọn để bỏ lọc.
  Tab "Cần người" có số đếm, đỏ khi có việc quá hạn chưa ai nhận.
-->
<template>
  <div class="aht" role="tablist" aria-label="Lọc theo người đang lo hội thoại">
    <button
      v-for="t in tabs"
      :key="t.key"
      type="button"
      role="tab"
      class="aht-tab"
      :class="[`aht-${t.key || 'all'}`, { on: modelValue === t.key }]"
      :aria-selected="modelValue === t.key"
      :title="modelValue === t.key ? 'Bấm lại để xem mọi hội thoại' : t.title"
      @click="$emit('update:modelValue', modelValue === t.key ? '' : t.key)"
    >
      <span v-if="t.key === 'ai'" class="aht-spark" aria-hidden="true">✦</span>
      <span class="aht-label">
        <span class="aht-full">{{ t.label }}</span>
        <span v-if="t.short" class="aht-short" aria-hidden="true">{{ t.short }}</span>
      </span>
      <span
        v-if="t.count != null && t.key !== 'done'"
        class="aht-count"
        :class="{ hot: t.key === 'human' && (counts?.human ?? 0) > 0, overdue: t.key === 'human' && (counts?.overdue ?? 0) > 0 }"
      >{{ t.count > 99 ? '99+' : t.count }}</span>
    </button>
  </div>
</template>

<script setup lang="ts">
import { computed } from 'vue';
import type { HandlingCounts } from '@/composables/use-ai-handling';
import type { HandlingFilter } from '@/composables/use-inbox-filters';

const props = defineProps<{ modelValue: HandlingFilter; counts: HandlingCounts | null }>();
defineEmits<{ 'update:modelValue': [v: HandlingFilter] }>();

const tabs = computed(() => [
  { key: 'ai' as const, label: 'AI đang xử lý', short: 'AI', count: props.counts?.ai ?? null, title: 'Trợ lý AI đang lo: soạn nháp, chờ duyệt, đã tự trả lời' },
  {
    key: 'human' as const, label: 'Cần người', short: '', count: props.counts?.human ?? null,
    title: props.counts?.overdue ? `${props.counts.overdue} việc quá hạn chưa ai nhận` : 'AI đã chuyển cho người, hoặc đã tắt AI cho hội thoại',
  },
  { key: 'done' as const, label: 'Xong', short: '', count: props.counts?.done ?? null, title: 'Đã xong — khách nhắn lại sẽ tự về tab AI' },
]);
</script>

<style scoped>
.aht {
  container-type: inline-size;
  display: flex; gap: 2px;
  margin: 10px 12px 8px;
  padding: 4px;
  background: var(--omni-surface-2);
  border: 1px solid var(--omni-border);
  border-radius: 12px;
}
.aht-tab {
  /* 09/12/2026: cho phép co lại (min-width: 0) để 3 tab luôn nằm gọn trong khung,
     không tràn che chữ "Xong"; chữ dài tự rút gọn bằng dấu … */
  flex: 1 1 auto;
  display: inline-flex; align-items: center; justify-content: center; gap: 5px;
  min-width: 0;
  height: 32px; padding: 0 7px;
  border: none; border-radius: 9px;
  background: transparent;
  font-size: 12.5px; font-weight: 500; letter-spacing: -0.01em;
  color: var(--omni-text-2);
  cursor: pointer;
  white-space: nowrap;
  font-family: inherit;
}
.aht-tab:hover:not(.on) { color: var(--omni-text); }
.aht-tab.on { background: var(--omni-surface); color: var(--omni-text); font-weight: 600; box-shadow: var(--omni-shadow-1); }
.aht-tab:focus-visible { outline: 2px solid var(--omni-primary); outline-offset: 1px; }
.aht-label { overflow: hidden; text-overflow: ellipsis; }
.aht-done { flex: 0 0 auto; }
.aht-spark, .aht-count { flex-shrink: 0; }
.aht-short { display: none; }
/* Khung danh sách hẹp (máy tính cửa sổ nhỏ): "AI đang xử lý" rút thành "AI",
   rê chuột vẫn thấy đủ nghĩa ở title. */
@container (max-width: 300px) {
  .aht-tab.aht-ai .aht-full { display: none; }
  .aht-tab.aht-ai .aht-short { display: inline; }
}
.aht-spark {
  background: var(--omni-ai-gradient);
  -webkit-background-clip: text; background-clip: text; color: transparent;
  font-size: 12px;
}
.aht-ai.on { color: var(--omni-primary); }
.aht-count {
  min-width: 18px; height: 18px; padding: 0 5px;
  border-radius: 9px;
  background: var(--omni-primary-soft); color: var(--omni-primary);
  font-size: 11px; font-weight: 700; line-height: 18px; text-align: center;
}
.aht-count.hot { background: var(--omni-danger-soft); color: var(--omni-danger); }
.aht-count.overdue { background: var(--omni-danger); color: #fff; }
</style>
