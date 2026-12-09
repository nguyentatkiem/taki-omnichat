<!-- Đã sửa bởi TAKI Academy — 09/12/2026 — Lô 6: bấm Bỏ hỏi lý do (vòng học). 08/12/2026 — GĐ3 bước 10: nháp của bộ AI mới (provider omnichat) có giao diện riêng — độ tự tin, nguồn, Gửi / Sửa / Bỏ, phím tắt, "Vì sao?" (ảnh B1). Nháp kiểu cũ giữ nguyên. -->
<!--
  AutoReplyDraftBar.vue — thanh nháp trả lời tự động, nằm ngay trên ô soạn tin.

  Khi khách nhắn tin, backend soạn sẵn một câu trả lời dựa trên lịch sử chat,
  hồ sơ CRM, kịch bản bán hàng và mẫu tin có sẵn. Thanh này hiện nháp đó.

  Nháp kiểu cũ: KHÔNG có nút gửi — "Dùng câu này" chỉ chèn vào ô soạn tin.
  Nháp của bộ AI mới (GĐ3): "Gửi" gửi đúng câu nháp NGAY KHI NHÂN VIÊN BẤM (đi đường gửi tin thường của khung chat,
  như nhân viên tự gõ rồi Enter); "Sửa" chèn vào ô soạn tin để sửa; "Bỏ" bỏ nháp. Phím tắt chỉ chạy khi ô soạn tin
  đang trống (không đè chữ nhân viên đang gõ). Không có gì tự gửi ở đây.
-->
<template>
  <!-- ── Nháp của bộ AI mới (OmniChat) — thẻ nổi trên ô nhập, ảnh B1 ── -->
  <div v-if="visible && isAi && draft" class="ai-bar" role="region" aria-label="Nháp AI">
    <div class="ai-head">
      <span class="ai-title">
        <span aria-hidden="true">✦</span> Nháp AI<template v-if="confidence != null"> · Độ tự tin {{ confidence }}%</template>
      </span>
      <span v-if="run?.intentText" class="ai-intent">{{ run.intentText }}</span>
      <span class="ar-spacer" />
      <button type="button" class="ai-why" title="Vì sao AI trả lời vậy" @click="drawer.open(draft.id)">Vì sao AI trả lời vậy?</button>
      <button class="ar-ghost" type="button" :disabled="loading" title="Bảo AI viết lại" aria-label="Bảo AI viết lại" @click="onRegenerate">
        <v-icon size="15">mdi-refresh</v-icon>
      </button>
    </div>

    <div class="ai-text">{{ draft.content }}</div>

    <div v-if="run?.deliveryReasons?.length" class="ai-reason">Để nháp vì: {{ run.deliveryReasons.join(', ') }}</div>

    <!-- Lô 6: bấm Bỏ → hỏi vì sao (một chạm) để AI học. Phím tắt Bỏ vẫn bỏ ngay, không hỏi. -->
    <div v-if="askReason" class="ai-actions ai-reasons" role="group" aria-label="Vì sao bỏ nháp này">
      <span class="ai-reasons-q">Vì sao bỏ?</span>
      <button
        v-for="r in REASONS"
        :key="r.key"
        type="button"
        class="ai-reason-chip"
        @click="onDismissWith(r.key)"
      >{{ r.label }}</button>
      <span class="ar-spacer" />
      <button type="button" class="ai-why" @click="askReason = false">Quay lại</button>
    </div>

    <div v-else class="ai-actions">
      <button type="button" class="ai-send" :disabled="busy || sending" @click="onSend">
        Gửi <kbd>{{ keys.send }}</kbd>
      </button>
      <button type="button" class="ai-edit" :disabled="busy" :title="`Sửa (${keys.edit})`" @click="onUse">Sửa</button>
      <button type="button" class="ai-drop" :disabled="busy" :title="`Bỏ (${keys.drop})`" @click="askReason = true">Bỏ</button>
      <span class="ar-spacer" />
      <span v-if="sources.length" class="ai-src" :title="sources.join(', ')">Dựa trên: {{ sources.join(', ') }}</span>
      <span v-else class="ar-note">Chỉ gửi khi bạn bấm Gửi</span>
    </div>
    <p v-if="error" class="ar-error">{{ error }}</p>
  </div>

  <!-- ── Nháp kiểu cũ ── -->
  <div v-else-if="visible" class="ar-bar">
    <div class="ar-head">
      <span class="ar-badge">AI soạn sẵn</span>
      <span v-if="draft?.playbookUsed?.length" class="ar-source" :title="draft.playbookUsed.join(' · ')">
        theo kịch bản: {{ draft.playbookUsed.join(' · ') }}
      </span>
      <span v-else-if="draft" class="ar-source">chưa bám kịch bản nào</span>
      <span class="ar-spacer" />
      <button class="ar-ghost" :disabled="loading" title="Bảo AI viết lại" @click="onRegenerate">
        <v-icon size="15">mdi-refresh</v-icon>
      </button>
      <button v-if="draft" class="ar-ghost" title="Bỏ nháp này" @click="onDismiss">
        <v-icon size="16">mdi-close</v-icon>
      </button>
    </div>

    <div v-if="loading" class="ar-loading">
      <v-progress-circular indeterminate size="15" width="2" color="primary" class="mr-2" />
      AI đang đọc lại hội thoại…
    </div>

    <template v-else-if="draft">
      <div class="ar-text">{{ draft.content }}</div>
      <div v-if="draft.rationale" class="ar-why">{{ draft.rationale }}</div>
      <div class="ar-actions">
        <button class="ar-primary" @click="onUse">Dùng câu này</button>
        <span class="ar-note">Chèn vào ô soạn tin, bạn đọc lại rồi mới gửi</span>
      </div>
    </template>

    <p v-if="error" class="ar-error">{{ error }}</p>
  </div>
</template>

<script setup lang="ts">
import { computed, onBeforeUnmount, onMounted, ref, toRef, watch } from 'vue';
import { useAutoReply } from '@/composables/use-auto-reply';
import { useAiHandling, type AgentRunDetail } from '@/composables/use-ai-handling';
import { useAiRunDrawer } from '@/composables/use-ai-run-drawer';

const props = defineProps<{
  conversationId: string | null;
  /** GĐ3 bước 10 — ô soạn tin đang trống (phím tắt chỉ chạy khi trống). */
  composerEmpty?: boolean;
  /** GĐ3 bước 10 — đang gửi tin (khoá nút Gửi). */
  sending?: boolean;
}>();
const emit = defineEmits<{ use: [text: string]; send: [text: string] }>();

const convId = toRef(props, 'conversationId');
const { draft, enabled, loading, error, regenerate, useDraft, dismiss, teardown } =
  useAutoReply(() => convId.value);
const { fetchRun } = useAiHandling();
const drawer = useAiRunDrawer();

/* Ẩn hẳn khi tính năng tắt và cũng không có gì để hiện — tránh chiếm chỗ vô ích. */
const visible = computed(() => enabled.value && (!!draft.value || loading.value || !!error.value));
const isAi = computed(() => draft.value?.provider === 'omnichat');
const busy = ref(false);

/* Nháp bộ AI: id nháp = id lượt AI → lấy độ tự tin, nguồn, lý do để nháp. Lỗi thì vẫn hiện nháp, chỉ thiếu phần phụ. */
const run = ref<AgentRunDetail | null>(null);
watch(() => (isAi.value ? draft.value?.id : null), async (id) => {
  run.value = null;
  if (!id) return;
  try {
    const r = await fetchRun(id);
    if (draft.value?.id === id) run.value = r;
  } catch { /* phụ */ }
}, { immediate: true });

const confidence = computed(() => (typeof run.value?.confidence === 'number' ? Math.round(run.value.confidence * 100) : null));
const sources = computed(() => (run.value?.sources ?? []).map((s) => s.title).slice(0, 3));

const isMac = typeof navigator !== 'undefined' && /Mac|iPhone|iPad/.test(navigator.platform || navigator.userAgent);
const keys = isMac ? { send: '⌘↵', edit: '⌘⇧↵', drop: '⌘⌫' } : { send: 'Ctrl+↵', edit: 'Ctrl+⇧+↵', drop: 'Ctrl+⌫' };

async function onUse() {
  const text = await useDraft();
  if (text) emit('use', text);
}

/** Gửi đúng câu nháp — nhân viên đã bấm. Đi đường gửi tin thường của khung chat. */
async function onSend() {
  if (busy.value || props.sending) return;
  busy.value = true;
  try {
    const text = await useDraft();
    if (text) emit('send', text);
  } finally {
    busy.value = false;
  }
}

function onDismiss() { askReason.value = false; void dismiss(); }

/* Lô 6: lý do bỏ nháp → vòng học (bảng ai_feedback). */
type DismissReason = 'wrong_info' | 'wrong_tone' | 'no_reply_needed' | 'other';
const REASONS: Array<{ key: DismissReason; label: string }> = [
  { key: 'wrong_info', label: 'Sai thông tin' },
  { key: 'wrong_tone', label: 'Sai giọng' },
  { key: 'no_reply_needed', label: 'Không cần trả lời' },
  { key: 'other', label: 'Khác' },
];
const askReason = ref(false);
watch(() => draft.value?.id, () => { askReason.value = false; });
function onDismissWith(reason: DismissReason) {
  askReason.value = false;
  void dismiss(reason);
}
function onRegenerate() { void regenerate(); }

/** Phím tắt: chỉ khi có nháp AI, ô soạn tin trống, và không đang gõ trong ô nhập khác (ghi chú, tìm kiếm…). */
function onKey(e: KeyboardEvent) {
  if (!visible.value || !isAi.value || !draft.value || !props.composerEmpty) return;
  if (!(e.metaKey || e.ctrlKey) || e.altKey) return;
  const el = document.activeElement as HTMLElement | null;
  if (el && (el.tagName === 'INPUT' || el.tagName === 'TEXTAREA' || el.tagName === 'SELECT')) return;
  if (el?.isContentEditable && !el.closest('.message-thread')) return;
  if (e.key === 'Enter' && !e.shiftKey) { e.preventDefault(); e.stopPropagation(); void onSend(); }
  else if (e.key === 'Enter' && e.shiftKey) { e.preventDefault(); e.stopPropagation(); void onUse(); }
  else if (e.key === 'Backspace' && !e.shiftKey) { e.preventDefault(); e.stopPropagation(); onDismiss(); }
}
onMounted(() => window.addEventListener('keydown', onKey, true));
onBeforeUnmount(() => {
  window.removeEventListener('keydown', onKey, true);
  teardown();
});
</script>

<style scoped>
/* ── Nháp AI (GĐ3) — ảnh B1 ── */
.ai-bar {
  margin: 0 20px 10px;
  padding: 13px 16px 12px;
  border-radius: 14px;
  border: 1.5px solid transparent;
  background:
    linear-gradient(var(--omni-ai-soft), var(--omni-ai-soft)) padding-box,
    linear-gradient(var(--omni-surface), var(--omni-surface)) padding-box,
    var(--omni-ai-gradient) border-box;
  box-shadow: 0 6px 20px rgba(124, 58, 237, 0.10);
  flex-shrink: 0;
}
html[data-theme="dark"] .ai-bar { box-shadow: 0 0 24px rgba(124, 58, 237, 0.28), 0 0 2px rgba(6, 182, 212, 0.5); }
.ai-head { display: flex; align-items: center; gap: 8px; margin-bottom: 6px; }
.ai-title {
  font-size: 14.5px; font-weight: 700;
  background: var(--omni-ai-gradient); -webkit-background-clip: text; background-clip: text; color: transparent;
}
.ai-intent { font-size: 11.5px; color: var(--omni-ai-text); background: var(--omni-surface); border: 1px solid var(--omni-ai-border); border-radius: 6px; padding: 0 7px; line-height: 18px; }
.ai-why { border: none; background: none; color: var(--omni-primary); font: inherit; font-size: 12px; cursor: pointer; padding: 0 4px; }
.ai-why:hover { text-decoration: underline; }
.ai-text {
  font-size: 14px; line-height: 1.55; color: var(--omni-text);
  white-space: pre-wrap; word-break: break-word;
  max-height: 140px; overflow-y: auto;
}
.ai-src { font-size: 12px; color: var(--omni-ai-text); overflow: hidden; text-overflow: ellipsis; white-space: nowrap; min-width: 0; max-width: 55%; }
.ai-reason { margin-top: 6px; font-size: 11.5px; color: var(--omni-text-2); }
.ai-actions { display: flex; align-items: center; gap: 8px; margin-top: 10px; }
.ai-reasons { flex-wrap: wrap; gap: 6px; }
.ai-reasons-q { font-size: 12.5px; font-weight: 600; color: var(--omni-text); margin-right: 2px; }
.ai-reason-chip {
  height: 30px; padding: 0 12px;
  border: 1px solid var(--omni-border); border-radius: var(--omni-radius-btn);
  background: var(--omni-surface); color: var(--omni-text);
  font: inherit; font-size: 12.5px; font-weight: 500; cursor: pointer;
}
.ai-reason-chip:hover { background: var(--omni-surface-2); border-color: var(--omni-primary); }
.ai-reason-chip:focus-visible { outline: 2px solid var(--omni-primary); outline-offset: 2px; }
.ai-send, .ai-edit, .ai-drop {
  display: inline-flex; align-items: center; gap: 8px;
  height: 36px; padding: 0 16px; border-radius: var(--omni-radius-btn);
  font: inherit; font-size: 13.5px; font-weight: 600; cursor: pointer; flex-shrink: 0;
}
.ai-send { border: none; background: var(--omni-primary); color: var(--omni-on-primary); }
.ai-send:hover:not(:disabled) { background: var(--omni-primary-hover); }
.ai-edit, .ai-drop { border: 1px solid var(--omni-border); background: var(--omni-surface); color: var(--omni-text); }
.ai-edit:hover:not(:disabled), .ai-drop:hover:not(:disabled) { background: var(--omni-surface-2); }
.ai-send:disabled, .ai-edit:disabled, .ai-drop:disabled { opacity: 0.55; cursor: default; }
.ai-send:focus-visible, .ai-edit:focus-visible, .ai-drop:focus-visible, .ai-why:focus-visible { outline: 2px solid var(--omni-primary); outline-offset: 2px; }
.ai-actions kbd {
  font-family: inherit; font-size: 11px; font-weight: 600; opacity: 0.85;
  background: rgba(255, 255, 255, 0.18); border-radius: 5px; padding: 1px 5px;
}

/* ── Nháp kiểu cũ ── */
.ar-bar {
  background: linear-gradient(90deg, rgba(0, 150, 136, 0.07), rgba(0, 119, 182, 0.07));
  border-top: 1px solid var(--smax-grey-200);
  padding: 8px 17px 10px;
  flex-shrink: 0;
}

.ar-head {
  display: flex; align-items: center; gap: 8px;
  margin-bottom: 5px;
}
.ar-badge {
  font-size: 10px; font-weight: 700;
  text-transform: uppercase; letter-spacing: 0.4px;
  color: #00695c;
  background: rgba(0, 150, 136, 0.14);
  border-radius: 10px;
  padding: 2px 8px;
  flex-shrink: 0;
}
.ar-source {
  font-size: 11px; opacity: 0.65;
  overflow: hidden; text-overflow: ellipsis; white-space: nowrap;
  max-width: 45%;
}
.ar-spacer { flex: 1; }
.ar-ghost {
  width: 26px; height: 26px; border-radius: 6px;
  border: none; background: transparent; cursor: pointer;
  color: var(--smax-grey-700);
  display: flex; align-items: center; justify-content: center;
  flex-shrink: 0;
}
.ar-ghost:hover:not(:disabled) { background: rgba(0, 0, 0, 0.06); }
.ar-ghost:disabled { opacity: 0.45; cursor: default; }

.ar-loading { font-size: 12px; opacity: 0.72; display: flex; align-items: center; }

.ar-text {
  font-size: 13px; line-height: 1.55;
  white-space: pre-wrap; word-break: break-word;
  background: var(--smax-bg);
  border: 1px solid rgba(0, 150, 136, 0.28);
  border-radius: 9px;
  padding: 8px 11px;
}
.ar-why {
  font-size: 11px; opacity: 0.6;
  margin-top: 4px; font-style: italic;
}

.ar-actions { display: flex; align-items: center; gap: 9px; margin-top: 7px; }
.ar-primary {
  background: #00796b; color: white;
  border: none; border-radius: 7px;
  padding: 6px 14px; font-size: 12.5px; font-weight: 600;
  cursor: pointer;
}
.ar-primary:hover { background: #00695c; }
.ar-note { font-size: 11px; opacity: 0.6; }

.ar-error {
  font-size: 11.5px; color: #c62828;
  background: #fdecea; border-radius: 6px;
  padding: 6px 9px; margin: 6px 0 0;
}

/* Màn hẹp (điện thoại, ảnh B7): bỏ phím tắt và nhãn phụ, giữ Gửi · Sửa · Bỏ to dễ bấm */
@media (max-width: 600px) {
  .ai-intent, .ai-send kbd, .ai-src, .ar-note { display: none; }
  .ai-head { flex-wrap: wrap; row-gap: 4px; }
  .ai-why { font-size: 12px; }
  .ai-actions button { min-height: 40px; }
}
</style>
