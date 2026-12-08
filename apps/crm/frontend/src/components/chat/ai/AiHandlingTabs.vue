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
      <span class="aht-label">{{ t.label }}</span>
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
  { key: 'ai' as const, label: 'AI đang xử lý', count: props.counts?.ai ?? null, title: 'Trợ lý AI đang lo: soạn nháp, chờ duyệt, đã tự trả lời' },
  {
    key: 'human' as const, label: 'Cần người', count: props.counts?.human ?? null,
    title: props.counts?.overdue ? `${props.counts.overdue} việc quá hạn chưa ai nhận` : 'AI đã chuyển cho người, hoặc đã tắt AI cho hội thoại',
  },
  { key: 'done' as const, label: 'Xong', count: props.counts?.done ?? null, title: 'Đã xong — khách nhắn lại sẽ tự về tab AI' },
]);
</script>

<style scoped>
.aht {
  display: flex; gap: 2px;
  margin: 6px 10px 4px;
  padding: 3px;
  background: var(--smax-grey-100, #f1f3f5);
  border-radius: 10px;
  font-family: 'Be Vietnam Pro', inherit;
}
.aht-tab {
  flex: 1 1 auto;
  display: inline-flex; align-items: center; justify-content: center; gap: 4px;
  min-width: 0;
  padding: 5px 4px;
  border: none; border-radius: 8px;
  background: transparent;
  font-size: 11.5px; font-weight: 500;
  color: var(--smax-grey-700, #495057);
  cursor: pointer;
  white-space: nowrap;
}
.aht-tab:hover:not(.on) { background: rgba(0, 0, 0, 0.04); }
.aht-tab.on { background: #fff; color: #1f2937; font-weight: 600; box-shadow: 0 1px 2px rgba(15, 23, 42, 0.12); }
.aht-label { overflow: hidden; text-overflow: ellipsis; }
.aht-spark {
  background: linear-gradient(135deg, #7c3aed, #06b6d4);
  -webkit-background-clip: text; background-clip: text; color: transparent;
  font-size: 12px;
}
.aht-ai.on { color: #4f46e5; }
.aht-count {
  min-width: 18px; height: 18px; padding: 0 5px;
  border-radius: 9px;
  background: rgba(79, 70, 229, 0.1); color: #4f46e5;
  font-size: 10.5px; font-weight: 700; line-height: 18px; text-align: center;
}
.aht-count.hot { background: #fff1e6; color: #c2410c; }
.aht-count.overdue { background: #dc2626; color: #fff; }
</style>
