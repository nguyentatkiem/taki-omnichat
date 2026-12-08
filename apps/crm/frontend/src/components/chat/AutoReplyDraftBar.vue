<!-- Đã sửa bởi TAKI Academy — 08/12/2026 — GĐ3 bước 10: nháp của bộ AI mới (provider omnichat) có giao diện riêng — độ tự tin, nguồn, Gửi / Sửa / Bỏ, phím tắt, "Vì sao?" (ảnh B1). Nháp kiểu cũ giữ nguyên. -->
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
  <!-- ── Nháp của bộ AI mới (OmniChat) ── -->
  <div v-if="visible && isAi && draft" class="ai-bar" role="region" aria-label="Nháp AI">
    <div class="ai-head">
      <span class="ai-badge"><span aria-hidden="true">✦</span> Nháp AI</span>
      <span v-if="confidence != null" class="ai-conf" :class="confClass">Độ tự tin {{ confidence }}%</span>
      <span v-if="run?.intentText" class="ai-intent">· {{ run.intentText }}</span>
      <span class="ar-spacer" />
      <button type="button" class="ai-why" title="Vì sao AI trả lời vậy" @click="drawer.open(draft.id)">Vì sao?</button>
      <button class="ar-ghost" type="button" :disabled="loading" title="Bảo AI viết lại" aria-label="Bảo AI viết lại" @click="onRegenerate">
        <v-icon size="15">mdi-refresh</v-icon>
      </button>
    </div>

    <div class="ai-main">
      <div class="ai-text">{{ draft.content }}</div>
      <aside v-if="sources.length" class="ai-src" aria-label="Nguồn">
        <div class="ai-src-h">Dựa trên</div>
        <div v-for="s in sources" :key="s" class="ai-src-item" :title="s">▤ {{ s }}</div>
      </aside>
    </div>

    <div v-if="run?.deliveryReasons?.length" class="ai-reason">Để nháp vì: {{ run.deliveryReasons.join(', ') }}</div>

    <div class="ai-actions">
      <button type="button" class="ai-send" :disabled="busy || sending" @click="onSend">
        Gửi <kbd>{{ keys.send }}</kbd>
      </button>
      <button type="button" class="ai-edit" :disabled="busy" @click="onUse">
        Sửa <kbd>{{ keys.edit }}</kbd>
      </button>
      <button type="button" class="ai-drop" :disabled="busy" @click="onDismiss">
        Bỏ <kbd>{{ keys.drop }}</kbd>
      </button>
      <span class="ar-note">Chỉ gửi khi bạn bấm Gửi</span>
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
const confClass = computed(() => ((confidence.value ?? 0) >= 85 ? 'hi' : (confidence.value ?? 0) >= 60 ? 'mid' : 'lo'));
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

function onDismiss() { void dismiss(); }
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
  flex-shrink: 0;
  margin: 6px 12px 4px;
  padding: 9px 12px 10px;
  border-radius: 12px;
  background: #fff;
  border: 1.5px solid transparent;
  background-image: linear-gradient(#fff, #fff), linear-gradient(135deg, rgba(124, 58, 237, 0.55), rgba(6, 182, 212, 0.55));
  background-origin: border-box;
  background-clip: padding-box, border-box;
  box-shadow: 0 2px 10px rgba(79, 70, 229, 0.08);
  font-family: 'Be Vietnam Pro', inherit;
}
.ai-head { display: flex; align-items: center; gap: 7px; margin-bottom: 6px; }
.ai-badge {
  font-size: 11.5px; font-weight: 700; color: #fff;
  background: linear-gradient(135deg, #7c3aed, #06b6d4);
  border-radius: 999px; padding: 2px 9px;
}
.ai-conf { font-size: 11.5px; font-weight: 700; border-radius: 999px; padding: 1px 8px; }
.ai-conf.hi { background: #ecfdf5; color: #047857; }
.ai-conf.mid { background: #fef3c7; color: #92400e; }
.ai-conf.lo { background: #fee2e2; color: #b91c1c; }
.ai-intent { font-size: 12px; color: #6b7280; }
.ai-why { border: none; background: none; color: #4f46e5; font-size: 12px; cursor: pointer; text-decoration: underline; padding: 0 4px; }
.ai-main { display: flex; gap: 12px; align-items: flex-start; }
.ai-text {
  flex: 1; min-width: 0;
  font-size: 13.5px; line-height: 1.55; white-space: pre-wrap; word-break: break-word;
  max-height: 160px; overflow-y: auto;
}
.ai-src { flex: 0 0 170px; border-left: 1px solid #eef2ff; padding-left: 10px; font-size: 11.5px; color: #4b5563; }
.ai-src-h { font-weight: 700; color: #6b7280; margin-bottom: 3px; }
.ai-src-item { overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.ai-reason { margin-top: 6px; font-size: 11.5px; color: #92400e; }
.ai-actions { display: flex; align-items: center; gap: 7px; margin-top: 8px; flex-wrap: wrap; }
.ai-send, .ai-edit, .ai-drop {
  display: inline-flex; align-items: center; gap: 6px;
  border-radius: 8px; padding: 6px 13px; font-size: 12.5px; font-weight: 600; cursor: pointer;
}
.ai-send { border: none; background: #4f46e5; color: #fff; }
.ai-send:hover:not(:disabled) { background: #4338ca; }
.ai-edit { border: 1px solid #c7d2fe; background: #fff; color: #4338ca; }
.ai-edit:hover:not(:disabled) { background: #eef2ff; }
.ai-drop { border: 1px solid #e5e7eb; background: #fff; color: #6b7280; }
.ai-drop:hover:not(:disabled) { background: #f9fafb; }
.ai-send:disabled, .ai-edit:disabled, .ai-drop:disabled { opacity: 0.55; cursor: default; }
.ai-send:focus-visible, .ai-edit:focus-visible, .ai-drop:focus-visible, .ai-why:focus-visible { outline: 2px solid #4f46e5; outline-offset: 2px; }
.ai-actions kbd {
  font-family: inherit; font-size: 10.5px; font-weight: 600;
  padding: 0 4px; border-radius: 4px; background: rgba(255, 255, 255, 0.22); opacity: 0.85;
}
.ai-edit kbd, .ai-drop kbd { background: #f3f4f6; }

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
</style>
