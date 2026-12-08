<!-- TAKI OmniChat GĐ3 bước 11 (12/2026): tab "✦ Trợ lý AI" ở cột phải khung chat (ADR 0013).
     Tóm tắt · Gợi ý bước tiếp · Dịch · Chuyển cho người · Tạo đơn nháp / Đặt lịch nháp · Việc AI đề xuất.
     Mọi thứ chỉ nhân viên thấy. Không tự gửi tin cho khách: chữ chỉ được "Đưa vào ô soạn". -->
<template>
  <div class="aa" :class="{ compact }">
    <p v-if="!compact" class="aa-lead">Trợ lý chỉ giúp bạn — không tự nhắn cho khách. Bấm “Đưa vào ô soạn” rồi tự gửi.</p>

    <div class="aa-grid" role="group" aria-label="Việc Trợ lý AI làm">
      <button v-for="b in BUTTONS" :key="b.task" class="aa-btn" :class="{ on: shown === b.task }" :disabled="!!busy" @click="run(b.task)">
        <component :is="b.icon" class="ic" :size="16" :stroke-width="1.9" aria-hidden="true" />
        <span>{{ busy === b.task ? 'Đang làm…' : b.label }}</span>
      </button>
      <button class="aa-btn" :class="{ on: shown === 'handoff' }" :disabled="!!busy" @click="openHandoff">
        <ArrowLeftRight class="ic" :size="16" :stroke-width="1.9" aria-hidden="true" /><span>Chuyển cho người</span>
      </button>
    </div>

    <!-- Dịch: chọn nguồn + ngôn ngữ -->
    <div v-if="shown === 'translate' || translateOpen" class="aa-card">
      <div class="aa-row">
        <label class="aa-lbl" for="aa-src">Dịch</label>
        <select id="aa-src" v-model="translateSrc" class="aa-inp">
          <option value="customer">Tin khách vừa gửi → tiếng Việt</option>
          <option value="draft" :disabled="!composerText.trim()">Câu tôi đang soạn → tiếng của khách</option>
        </select>
      </div>
      <div v-if="translateSrc === 'draft'" class="aa-row">
        <label class="aa-lbl" for="aa-lang">Sang</label>
        <select id="aa-lang" v-model="targetLang" class="aa-inp">
          <option value="">Tự nhận theo tin khách</option>
          <option v-for="l in ASSIST_LANGS" :key="l.id" :value="l.id">{{ l.label }}</option>
        </select>
      </div>
      <button class="aa-primary" :disabled="!!busy" @click="runTranslate">{{ busy === 'translate' ? 'Đang dịch…' : 'Dịch' }}</button>
    </div>

    <div v-if="error" class="aa-error" role="alert">{{ error }}</div>

    <!-- Kết quả chữ: tóm tắt / gợi ý / dịch -->
    <div v-if="result && result.ok && (result.task === 'summary' || result.task === 'next_step' || result.task === 'translate')" class="aa-card" aria-live="polite">
      <h4 class="aa-h">{{ TITLE[result.task] }}</h4>
      <p class="aa-text">{{ result.text }}</p>
      <template v-if="result.task === 'next_step' && result.reply">
        <h4 class="aa-h">Câu trả lời gợi ý</h4>
        <p class="aa-text aa-reply">{{ result.reply }}</p>
        <button class="aa-primary" @click="toComposer(result.reply)">Đưa vào ô soạn</button>
      </template>
      <button v-if="result.task === 'translate' && translatedDraft" class="aa-primary" @click="toComposer(result.text)">Thay câu đang soạn</button>
      <button v-else-if="result.task === 'translate'" class="aa-ghost" @click="toComposer(result.text)">Đưa vào ô soạn</button>
    </div>

    <!-- Đơn nháp -->
    <div v-if="result && result.ok && result.task === 'draft_order' && order" class="aa-card">
      <h4 class="aa-h">Đơn nháp — sửa rồi lưu</h4>
      <div v-for="(it, i) in order.items" :key="i" class="aa-item">
        <input v-model="it.name" class="aa-inp" maxlength="200" :aria-label="`Tên món ${i + 1}`" placeholder="Khoá học / sản phẩm" />
        <input v-model.number="it.quantity" class="aa-inp num" type="number" min="1" max="100" :aria-label="`Số lượng ${i + 1}`" />
        <input :value="it.unitPriceVnd ?? ''" class="aa-inp num" inputmode="numeric" :aria-label="`Đơn giá ${i + 1}`" placeholder="Giá (đ)"
          @input="it.unitPriceVnd = toVnd(($event.target as HTMLInputElement).value)" />
        <button class="aa-x" :aria-label="`Bỏ dòng ${i + 1}`" @click="order.items.splice(i, 1)">✕</button>
      </div>
      <button class="aa-link" :disabled="order.items.length >= 20" @click="order.items.push({ name: '', quantity: 1, unitPriceVnd: null })">+ Thêm dòng</button>
      <textarea v-model="order.note" class="aa-inp" rows="2" maxlength="1000" placeholder="Ghi chú" aria-label="Ghi chú đơn" />
      <p class="aa-hint">Tổng: {{ fmtVnd(orderTotal) }} · Giá để trống = chưa rõ, hỏi lại khách.</p>
      <button class="aa-primary" :disabled="saving || !order.items.some((x) => x.name.trim())" @click="saveOrder">{{ saving ? 'Đang lưu…' : 'Lưu đơn nháp' }}</button>
    </div>

    <!-- Lịch hẹn nháp -->
    <div v-if="result && result.ok && result.task === 'draft_appointment' && appt" class="aa-card">
      <h4 class="aa-h">Lịch hẹn nháp — sửa rồi lưu</h4>
      <input v-model="appt.title" class="aa-inp" maxlength="200" placeholder="Nội dung hẹn" aria-label="Nội dung hẹn" />
      <div class="aa-row2">
        <input v-model="appt.date" class="aa-inp" type="date" aria-label="Ngày hẹn" />
        <input v-model="appt.time" class="aa-inp" type="time" aria-label="Giờ hẹn" />
        <select v-model="appt.type" class="aa-inp" aria-label="Loại hẹn">
          <option v-for="(v, k) in APPOINTMENT_TYPE_VI" :key="k" :value="k">{{ v }}</option>
        </select>
      </div>
      <textarea v-model="appt.note" class="aa-inp" rows="2" maxlength="1000" placeholder="Ghi chú" aria-label="Ghi chú hẹn" />
      <p v-if="!appt.date" class="aa-hint">Khách chưa nói ngày — chọn ngày trước khi lưu.</p>
      <button class="aa-primary" :disabled="saving || !appt.date || !appt.title.trim()" @click="saveAppt">{{ saving ? 'Đang lưu…' : 'Lưu lịch hẹn' }}</button>
    </div>

    <!-- Kết quả không thành -->
    <div v-if="result && !result.ok" class="aa-card aa-warn" role="status">{{ result.message }}</div>

    <!-- Chuyển cho người -->
    <div v-if="shown === 'handoff'" class="aa-card">
      <h4 class="aa-h">Chuyển hội thoại cho người</h4>
      <p v-if="loadingCandidates" class="aa-hint">Đang tải danh sách…</p>
      <template v-else>
        <select v-model="handoffTo" class="aa-inp" aria-label="Người nhận">
          <option value="" disabled>Chọn người nhận</option>
          <option v-for="u in candidates" :key="u.id" :value="u.id">{{ u.name }}{{ u.me ? ' (tôi)' : '' }} · {{ ROLE_VI[u.role] ?? u.role }}</option>
        </select>
        <textarea v-model="handoffNote" class="aa-inp" rows="2" maxlength="500" placeholder="Nhắn kèm (không bắt buộc)" aria-label="Nhắn kèm" />
        <p class="aa-hint">Chỉ hiện người xem được hội thoại này (đã được cấp nick / kênh). AI ngừng trả lời cho tới khi người nhận bấm “Trả lại cho AI”.</p>
        <button class="aa-primary" :disabled="saving || !handoffTo" @click="doHandoff">{{ saving ? 'Đang chuyển…' : 'Chuyển' }}</button>
      </template>
    </div>

    <!-- Việc AI đề xuất -->
    <section v-if="actions.length" class="aa-actions" aria-label="Việc AI đề xuất">
      <h4 class="aa-h">Việc AI đề xuất / đã làm</h4>
      <ul>
        <li v-for="a in actions" :key="a.id" :class="a.status">
          <div class="aa-act-top">
            <span class="aa-tool">{{ TOOL_VI[a.tool] ?? a.tool }}</span>
            <span class="aa-st">{{ STATUS_VI[a.status] ?? a.status }}</span>
          </div>
          <div class="aa-act-sum">{{ a.summary }}</div>
          <div v-if="a.status === 'proposed'" class="aa-act-btns">
            <button class="aa-primary sm" :disabled="saving" @click="decide(a, 'confirm')">Xác nhận</button>
            <button class="aa-ghost sm" :disabled="saving" @click="decide(a, 'dismiss')">Bỏ</button>
          </div>
        </li>
      </ul>
    </section>
  </div>
</template>

<script setup lang="ts">
import { computed, onBeforeUnmount, onMounted, ref, watch, type Component } from 'vue';
import { ArrowLeftRight, CalendarClock, FileText, Languages, Lightbulb, ShoppingBag } from 'lucide-vue-next';
import {
  APPOINTMENT_TYPE_VI, ASSIST_LANGS, useAiAssistant,
  type AgentActionRow, type AssistAppointment, type AssistLang, type AssistOrder, type AssistResult, type AssistTask, type HandoffCandidate,
} from '@/composables/use-ai-assistant';
import { useComposerBridge } from '@/composables/use-composer-bridge';
import { apiErrorText, onAiEvent } from '@/composables/use-ai-handling';
import { useToast } from '@/composables/use-toast';

const props = defineProps<{ conversationId: string; compact?: boolean }>();

// Lô 2c: nhãn + thứ tự theo ảnh B1 (lưới 2 cột 6 nút, nút thứ 6 "Chuyển cho người" nằm riêng bên dưới).
const BUTTONS: { task: AssistTask; icon: Component; label: string }[] = [
  { task: 'summary', icon: FileText, label: 'Tóm tắt hội thoại' },
  { task: 'next_step', icon: Lightbulb, label: 'Gợi ý bước tiếp' },
  { task: 'draft_order', icon: ShoppingBag, label: 'Tạo đơn hàng' },
  { task: 'draft_appointment', icon: CalendarClock, label: 'Đặt lịch hẹn' },
  { task: 'translate', icon: Languages, label: 'Dịch tin nhắn' },
];
const TITLE: Record<string, string> = { summary: 'Tóm tắt', next_step: 'Nên làm gì tiếp', translate: 'Bản dịch' };
const TOOL_VI: Record<string, string> = {
  draft_order: 'Đơn nháp', create_appointment: 'Lịch hẹn', add_tags: 'Gắn thẻ', set_status: 'Đổi trạng thái chăm sóc',
};
const STATUS_VI: Record<string, string> = { done: 'Đã làm', proposed: 'Chờ xác nhận', confirmed: 'Đã xác nhận', dismissed: 'Đã bỏ', shadow: 'Chạy bóng' };
const ROLE_VI: Record<string, string> = { owner: 'Chủ', admin: 'Quản trị', member: 'Nhân viên' };

const ai = useAiAssistant();
const bridge = useComposerBridge();
const toast = useToast();

const busy = ref<AssistTask | null>(null);
const saving = ref(false);
const error = ref('');
const result = ref<AssistResult | null>(null);
const shown = ref<AssistTask | 'handoff' | null>(null);
const order = ref<AssistOrder | null>(null);
const appt = ref<AssistAppointment | null>(null);

const translateOpen = ref(false);
const translateSrc = ref<'customer' | 'draft'>('customer');
const targetLang = ref<AssistLang | ''>('');
const translatedDraft = ref(false);
const composerText = computed(() => (bridge.conversationId.value === props.conversationId ? bridge.text.value : ''));

const candidates = ref<HandoffCandidate[]>([]);
const loadingCandidates = ref(false);
const handoffTo = ref('');
const handoffNote = ref('');

const actions = ref<AgentActionRow[]>([]);

const orderTotal = computed(() => (order.value?.items ?? []).reduce((s, x) => s + (x.unitPriceVnd ?? 0) * (x.quantity || 0), 0));
function fmtVnd(n: number) { return `${n.toLocaleString('vi-VN')} đ`; }
function toVnd(v: string): number | null {
  const d = v.replace(/[^\d]/g, '');
  return d ? Math.min(Number(d), 10_000_000_000) : null;
}

function reset() {
  result.value = null; error.value = ''; shown.value = null; order.value = null; appt.value = null;
  translateOpen.value = false; translatedDraft.value = false; handoffTo.value = ''; handoffNote.value = '';
}

async function run(task: AssistTask) {
  if (task === 'translate') {
    reset(); shown.value = 'translate'; translateOpen.value = true;
    translateSrc.value = composerText.value.trim() ? 'draft' : 'customer';
    return;
  }
  await exec(task);
}

async function runTranslate() {
  const draft = translateSrc.value === 'draft' ? composerText.value.trim() : '';
  await exec('translate', draft ? { text: draft.slice(0, 4000), ...(targetLang.value ? { targetLang: targetLang.value } : {}) } : {});
  translatedDraft.value = !!draft;
  translateOpen.value = true;
}

async function exec(task: AssistTask, opts: { text?: string; targetLang?: AssistLang } = {}) {
  const keepTranslate = task === 'translate';
  result.value = null; error.value = ''; order.value = null; appt.value = null;
  if (!keepTranslate) translateOpen.value = false;
  shown.value = task; busy.value = task;
  const conv = props.conversationId;
  try {
    const r = await ai.run(conv, task, opts);
    if (conv !== props.conversationId) return;
    result.value = r;
    if (r.ok && r.order) order.value = { items: r.order.items.map((x) => ({ ...x })), note: r.order.note };
    if (r.ok && r.appointment) appt.value = { ...r.appointment };
    if (r.ok && task === 'draft_order' && !r.order) order.value = { items: [{ name: '', quantity: 1, unitPriceVnd: null }], note: '' };
  } catch (err) {
    if (conv === props.conversationId) error.value = apiErrorText(err, 'Trợ lý AI chưa trả lời được. Thử lại sau.');
  } finally {
    busy.value = null;
  }
}

function toComposer(text: string | null) {
  if (!text) return;
  bridge.insert(props.conversationId, text);
  toast.push('Đã đưa vào ô soạn — xem lại rồi tự gửi', 'success', 2500);
}

async function saveOrder() {
  if (!order.value || !result.value?.runId) return;
  saving.value = true; error.value = '';
  try {
    const items = order.value.items.filter((x) => x.name.trim()).map((x) => ({ ...x, name: x.name.trim(), quantity: Math.max(1, Math.min(100, Math.round(x.quantity || 1))) }));
    await ai.saveOrder(props.conversationId, result.value.runId, { items, note: order.value.note });
    toast.push('Đã lưu đơn nháp — chờ xác nhận', 'success', 3000);
    order.value = null; result.value = null; shown.value = null;
    await loadActions();
  } catch (err) {
    error.value = apiErrorText(err, 'Chưa lưu được đơn nháp.');
  } finally { saving.value = false; }
}

async function saveAppt() {
  if (!appt.value || !result.value?.runId) return;
  saving.value = true; error.value = '';
  try {
    await ai.saveAppointment(props.conversationId, result.value.runId, { ...appt.value, title: appt.value.title.trim(), time: appt.value.time || null });
    toast.push('Đã đặt lịch hẹn', 'success', 3000);
    appt.value = null; result.value = null; shown.value = null;
    await loadActions();
  } catch (err) {
    error.value = apiErrorText(err, 'Chưa đặt được lịch hẹn.');
  } finally { saving.value = false; }
}

async function openHandoff() {
  reset(); shown.value = 'handoff'; loadingCandidates.value = true;
  try {
    candidates.value = await ai.candidates(props.conversationId);
  } catch (err) {
    error.value = apiErrorText(err, 'Không tải được danh sách người nhận.');
  } finally { loadingCandidates.value = false; }
}

async function doHandoff() {
  saving.value = true; error.value = '';
  try {
    const r = await ai.handoff(props.conversationId, handoffTo.value, handoffNote.value.trim());
    toast.push(`Đã chuyển cho ${r.toUserName}`, 'success', 3000);
    shown.value = null; handoffTo.value = ''; handoffNote.value = '';
  } catch (err) {
    error.value = apiErrorText(err, 'Chưa chuyển được.');
  } finally { saving.value = false; }
}

async function loadActions() {
  const conv = props.conversationId;
  try {
    const rows = await ai.actions(conv);
    if (conv === props.conversationId) actions.value = rows.filter((a) => a.status !== 'shadow').slice(0, 10);
  } catch { /* danh sách phụ — lỗi thì để trống */ }
}

async function decide(a: AgentActionRow, d: 'confirm' | 'dismiss') {
  saving.value = true;
  try {
    await ai.decide(a.id, d);
    toast.push(d === 'confirm' ? 'Đã xác nhận' : 'Đã bỏ', 'success', 2000);
    await loadActions();
  } catch (err) {
    toast.push(apiErrorText(err, 'Chưa làm được.'), 'error', 3500);
  } finally { saving.value = false; }
}

watch(() => props.conversationId, () => { reset(); actions.value = []; void loadActions(); });
let off: (() => void) | null = null;
onMounted(() => {
  void loadActions();
  off = onAiEvent((ev, p) => {
    if (ev === 'agent:action' && p.conversationId === props.conversationId) void loadActions();
  });
});
onBeforeUnmount(() => off?.());
</script>

<style scoped>
.aa { display: flex; flex-direction: column; gap: 10px; padding: 12px; font-size: 13px; color: var(--omni-text); }
.aa.compact { padding: 0; }
.aa-lead { margin: 0; color: var(--omni-text-2); font-size: 12px; line-height: 1.45; }
.aa-grid { display: grid; grid-template-columns: 1fr 1fr; gap: 6px; }
.aa-btn {
  display: flex; align-items: center; gap: 7px; padding: 0 10px; min-height: 40px; border-radius: var(--omni-radius-btn); cursor: pointer;
  border: 1px solid var(--omni-border); background: var(--omni-surface); font: inherit; font-size: 12.5px; font-weight: 600; color: var(--omni-text); text-align: left; line-height: 1.25;
}
.aa-btn .ic { color: var(--omni-ai-from); flex-shrink: 0; }
.aa-btn:hover:not(:disabled) { border-color: var(--omni-ai-border); background: var(--omni-ai-soft); }
.aa-btn.on { border-color: var(--omni-ai-from); background: var(--omni-ai-soft); color: var(--omni-ai-text); }
.aa-btn:disabled { opacity: 0.6; cursor: default; }
.aa-btn:focus-visible, .aa-primary:focus-visible, .aa-ghost:focus-visible, .aa-x:focus-visible, .aa-link:focus-visible { outline: 2px solid #4f46e5; outline-offset: 2px; }
.aa-card { display: flex; flex-direction: column; gap: 7px; border: 1px solid var(--omni-ai-border); background: var(--omni-ai-soft); border-radius: var(--omni-radius-card); padding: 11px 12px; }
.aa-warn { border-color: #fde68a; background: #fffbeb; color: #92400e; }
.aa-h { margin: 0; font-size: 12.5px; font-weight: 700; color: var(--omni-ai-text); }
.aa-text { margin: 0; white-space: pre-wrap; line-height: 1.5; }
.aa-reply { border-left: 3px solid var(--omni-ai-from); background: var(--omni-surface); padding: 6px 9px; border-radius: 0 7px 7px 0; }
.aa-row { display: grid; grid-template-columns: 40px 1fr; align-items: center; gap: 6px; }
.aa-row2 { display: grid; grid-template-columns: 1.4fr 1fr; gap: 6px; }
.aa-row2 > select { grid-column: 1 / -1; }
.aa-lbl { font-weight: 600; color: var(--omni-text-2); }
.aa-inp { width: 100%; box-sizing: border-box; border: 1px solid var(--omni-border); border-radius: 8px; padding: 6px 8px; font: inherit; background: var(--omni-surface); color: inherit; }
.aa-inp:focus { outline: none; border-color: #7c3aed; box-shadow: 0 0 0 2px rgba(124, 58, 237, 0.15); }
.aa-inp.num { text-align: right; }
textarea.aa-inp { resize: vertical; }
.aa-item { display: grid; grid-template-columns: 60px 1fr 26px; gap: 5px; align-items: center; padding-bottom: 6px; border-bottom: 1px dashed #ede9fe; }
.aa-item > .aa-inp:first-child { grid-column: 1 / -1; }
.aa-x { border: none; background: none; color: #9ca3af; cursor: pointer; border-radius: 5px; height: 26px; }
.aa-x:hover { background: #fef2f2; color: #b91c1c; }
.aa-link { align-self: flex-start; border: none; background: none; color: #6d28d9; font: inherit; font-weight: 600; cursor: pointer; padding: 0; }
.aa-hint { margin: 0; font-size: 11.5px; color: var(--omni-text-2); }
.aa-primary {
  align-self: flex-start; border: none; border-radius: 8px; padding: 7px 14px; cursor: pointer; font: inherit; font-weight: 700;
  color: #fff; background: var(--omni-primary);
}
.aa-primary:disabled { opacity: 0.55; cursor: default; }
.aa-ghost { align-self: flex-start; border: 1px solid var(--omni-border); background: var(--omni-surface); border-radius: 8px; padding: 6px 12px; cursor: pointer; font: inherit; font-weight: 600; color: var(--omni-text); }
.aa-primary.sm, .aa-ghost.sm { padding: 4px 10px; font-size: 12px; }
.aa-error { color: #b91c1c; background: #fef2f2; border-radius: 8px; padding: 8px 10px; }
.aa-actions ul { list-style: none; margin: 6px 0 0; padding: 0; display: grid; gap: 6px; }
.aa-actions li { border: 1px solid var(--omni-border); border-radius: 9px; padding: 7px 9px; background: var(--omni-surface); }
.aa-actions li.proposed { border-color: #fde68a; background: #fffbeb; }
.aa-act-top { display: flex; justify-content: space-between; gap: 6px; font-size: 11.5px; }
.aa-tool { font-weight: 700; color: var(--omni-primary); }
.aa-st { color: var(--omni-text-2); }
.aa-act-sum { margin-top: 2px; line-height: 1.4; }
.aa-act-btns { display: flex; gap: 6px; margin-top: 6px; }
</style>
