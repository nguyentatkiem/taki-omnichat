<!--
  AiStatusChip.vue — TAKI OmniChat GĐ3 bước 10 (ảnh B1, B3): trạng thái AI trên một dòng danh sách hội thoại:
  ✦ Đang soạn nháp · ✦ Chờ duyệt · ✦ AI đã trả lời · <lý do> · còn X phút (đã chuyển người) · Người đang lo · Xong.
-->
<template>
  <span v-if="view" class="asc" :class="view.cls" :title="view.title">
    <span v-if="view.spark" class="asc-spark" aria-hidden="true">✦</span>
    <span v-if="view.cls === 'composing'" class="asc-dot" aria-hidden="true" />
    {{ view.text }}
  </span>
</template>

<script setup lang="ts">
import { computed } from 'vue';
import type { AiRowState } from '@/composables/use-chat';
import { slaText, useAiHandling } from '@/composables/use-ai-handling';

const props = defineProps<{ ai: AiRowState | null | undefined }>();
const { now } = useAiHandling();

const view = computed(() => {
  const a = props.ai;
  if (!a) return null;
  const pct = typeof a.confidence === 'number' ? ` · ${Math.round(a.confidence * 100)}%` : '';
  switch (a.state) {
    case 'composing': return { cls: 'composing', spark: true, text: 'Đang soạn nháp', title: 'Khách vừa nhắn, trợ lý AI đang soạn câu trả lời' };
    case 'awaiting': return { cls: 'awaiting', spark: true, text: `Chờ duyệt${pct}`, title: 'AI đã soạn nháp — mở hội thoại để Gửi / Sửa / Bỏ' };
    case 'sent': return { cls: 'sent', spark: true, text: 'AI đã trả lời', title: 'Trợ lý AI đã tự gửi câu trả lời' };
    case 'handoff': {
      const sla = a.accepted ? null : slaText(a.slaDueAt, now.value);
      const tail = a.accepted ? ' · đã nhận' : sla ? ` · ${sla.text}` : '';
      return {
        cls: sla?.overdue ? 'handoff overdue' : a.accepted ? 'handoff accepted' : 'handoff',
        spark: false, text: `${a.reasonText ?? 'Cần người'}${tail}`, title: 'AI đã chuyển hội thoại này cho người',
      };
    }
    case 'human': return { cls: 'human', spark: false, text: 'Người đang lo', title: 'Đã tắt AI cho hội thoại này' };
    case 'done': return { cls: 'done', spark: false, text: 'Xong', title: 'Đã xong' };
    default: return null;
  }
});
</script>

<style scoped>
.asc {
  display: inline-flex; align-items: center; gap: 3px;
  max-width: 100%;
  height: 18px; padding: 0 7px;
  border-radius: 9px;
  font-size: 10.5px; font-weight: 600; line-height: 18px;
  white-space: nowrap; overflow: hidden; text-overflow: ellipsis;
  flex-shrink: 0;
}
.asc-spark { font-size: 10px; }
.composing, .awaiting, .sent { background: linear-gradient(90deg, rgba(124, 58, 237, 0.1), rgba(6, 182, 212, 0.1)); color: #5b21b6; }
.awaiting { color: #4338ca; box-shadow: inset 0 0 0 1px rgba(79, 70, 229, 0.25); }
.sent { color: #0e7490; }
.handoff { background: #fff1e6; color: #c2410c; }
.handoff.accepted { background: #fef3c7; color: #92400e; }
.handoff.overdue { background: #fee2e2; color: #b91c1c; }
.human { background: #f1f5f9; color: #475569; }
.done { background: #ecfdf5; color: #047857; }
.asc-dot {
  width: 6px; height: 6px; border-radius: 50%;
  background: #7c3aed;
  animation: asc-pulse 1.2s ease-in-out infinite;
}
@keyframes asc-pulse { 0%, 100% { opacity: 0.3; } 50% { opacity: 1; } }
@media (prefers-reduced-motion: reduce) { .asc-dot { animation: none; } }
</style>
