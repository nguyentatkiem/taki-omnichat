<!--
  AiConversationBar.vue — TAKI OmniChat GĐ3 bước 10 (ảnh B1, B3), nằm ngay dưới đầu khung chat.

  - Công tắc "✦ AI cho hội thoại này: Bật / Tắt" (tắt = nhân viên tự lo, AI im lặng; bật lại = Trả lại cho AI).
  - Nút "Trả lại cho AI" và "Xong".
  - Thẻ cam "✦ AI đã chuyển hội thoại này cho bạn" (người chuyển tay ở bước 11: "Đã chuyển tay…") khi có chuyển người đang mở: lý do, hạn xử lý, tóm tắt của AI,
    "Nhận xử lý" / "Trả lại cho AI" / "Xong", "Xem lượt AI".
  Lô 2c: part="controls" = công tắc + Trả lại cho AI / Xong (đặt trong đầu khung chat, ảnh B1);
          part="card" = chỉ thẻ chuyển người (dưới đầu khung, ảnh B3); part="all" = như cũ.
  Không nút nào ở đây gửi tin cho khách. Bộ AI chưa bật và hội thoại chưa từng có AI → không hiện gì (màn chat như cũ).
-->
<template>
  <div v-if="visible && info && (part !== 'card' || info.handoff)" class="acb" :class="[`tab-${info.tab}`, `acb-part-${part}`]">
    <div v-if="part !== 'card'" class="acb-row">
      <button
        type="button"
        class="acb-switch"
        :class="{ on: aiOn }"
        :disabled="busy"
        :title="aiOn ? 'Tắt AI cho hội thoại này — bạn tự trả lời, AI im lặng' : 'Trả lại cho AI — AI lo từ tin tiếp theo của khách'"
        @click="setMode(aiOn ? 'human' : 'ai')"
      >
        <span class="acb-spark" aria-hidden="true">✦</span>
        {{ isZaloPersonal ? 'AI soạn nháp' : 'AI tự trả lời' }}:
        <strong>{{ aiOn ? 'Bật' : 'Tắt' }}</strong>
        <span class="acb-knob" aria-hidden="true"><span /></span>
      </button>
      <span v-if="info.ai.shadow && info.ai.enabled" class="acb-note" title="AI chỉ soạn để đo, không hiện nháp, không gửi">Đang chạy bóng</span>
      <span v-else-if="!info.ai.enabled" class="acb-note" title="Công tắc tổng của trợ lý AI đang tắt">AI đang tắt toàn hệ thống</span>
      <span class="acb-spacer" />
      <button v-if="info.tab !== 'ai'" type="button" class="acb-btn" :disabled="busy" @click="setMode('ai')">
        <span class="acb-spark" aria-hidden="true">✦</span> Trả lại cho AI
      </button>
      <button v-if="info.tab !== 'done'" type="button" class="acb-btn acb-done" :disabled="busy" @click="setMode('done')">
        ✓ Xong
      </button>
    </div>

    <!-- B3: AI đã chuyển hội thoại cho người -->
    <div v-if="info.handoff && part !== 'controls'" class="acb-card" :class="{ overdue: sla?.overdue, collapsed }">
      <div class="acb-card-head" @click="collapsed = !collapsed">
        <span class="acb-spark" aria-hidden="true">✦</span>
        <strong>{{ info.handoff.reason === 'manual' ? 'Đã chuyển tay' : 'AI đã chuyển' }} hội thoại này cho {{ handoffTarget }}</strong>
        <span class="acb-reason">{{ info.handoff.reasonText }}</span>
        <span v-if="info.handoff.acceptedAt" class="acb-sla ok">Đã nhận{{ info.handoff.toUserName ? ` · ${info.handoff.toUserName}` : '' }}</span>
        <span v-else-if="sla" class="acb-sla" :class="{ bad: sla.overdue }">{{ sla.text }}</span>
        <span class="acb-spacer" />
        <button type="button" class="acb-ghost" :aria-label="collapsed ? 'Mở thẻ' : 'Thu gọn thẻ'">{{ collapsed ? '▾' : '▴' }}</button>
      </div>
      <template v-if="!collapsed">
        <div v-if="summaryParts.summary" class="acb-sec">
          <div class="acb-label">Tóm tắt</div>
          <div class="acb-summary">{{ summaryParts.summary }}</div>
        </div>
        <div v-if="summaryParts.tip" class="acb-sec acb-tip">
          <div class="acb-label"><span class="acb-spark" aria-hidden="true">✦</span> Gợi ý xử lý</div>
          <div class="acb-summary">{{ summaryParts.tip }}</div>
        </div>
        <div class="acb-actions">
          <button
            v-if="!info.handoff.acceptedAt || !info.handoff.mine"
            type="button"
            class="acb-primary"
            :disabled="busy"
            @click="accept"
          >Nhận xử lý</button>
          <button
            v-if="assignable.length === 1"
            type="button"
            class="acb-btn"
            :disabled="busy"
            @click="assign(assignable[0].id, assignable[0].fullName)"
          >Giao cho {{ assignable[0].fullName }}</button>
          <v-menu v-else-if="assignable.length > 1" location="bottom start" :offset="6">
            <template #activator="{ props: mp }">
              <button v-bind="mp" type="button" class="acb-btn" :disabled="busy">
                Giao cho người khác ▾
              </button>
            </template>
            <div class="acb-menu">
              <button v-for="u in assignable" :key="u.id" type="button" @click="assign(u.id, u.fullName)">{{ u.fullName }}</button>
            </div>
          </v-menu>
          <span class="acb-spacer" />
          <button v-if="info.handoff.agentRunId" type="button" class="acb-link" @click="drawer.open(info.handoff.agentRunId)">
            Vì sao AI chuyển?
          </button>
        </div>
      </template>
    </div>
  </div>
</template>

<script setup lang="ts">
import { computed, onBeforeUnmount, ref, watch } from 'vue';
import { apiErrorText, onAiEvent, slaText, splitHandoffSummary, useAiHandling, type ConversationAi, type HandlingMode } from '@/composables/use-ai-handling';
import { useAiRunDrawer } from '@/composables/use-ai-run-drawer';
import { useToast } from '@/composables/use-toast';
import { api } from '@/api';
import { useAuthStore } from '@/stores/auth';

const props = withDefaults(
  defineProps<{ conversationId: string; channelType?: string | null; zaloPersonal?: boolean; part?: 'all' | 'controls' | 'card' }>(),
  { part: 'all' },
);

const { now, fetchConversationAi, setHandling, acceptHandoff, assignHandoff } = useAiHandling();
const auth = useAuthStore();
const drawer = useAiRunDrawer();
const toast = useToast();
const info = ref<ConversationAi | null>(null);
const busy = ref(false);
const collapsed = ref(false);

const isZaloPersonal = computed(() => props.zaloPersonal || props.channelType === 'zalo_personal');
const aiOn = computed(() => info.value?.tab === 'ai');
const visible = computed(() => !!info.value && (info.value.ai.enabled || !!info.value.handledBy || !!info.value.handoff));
const sla = computed(() => (info.value?.handoff && !info.value.handoff.acceptedAt ? slaText(info.value.handoff.slaDueAt, now.value) : null));
const handoffTarget = computed(() => {
  const h = info.value?.handoff;
  if (!h) return '';
  if (h.mine) return 'bạn';
  return h.toUserName ?? 'người phụ trách';
});

/** Tóm tắt của AI: dòng bắt đầu bằng "Gợi ý" tách sang mục Gợi ý xử lý (ảnh B3). */
const summaryParts = computed(() => splitHandoffSummary(info.value?.handoff?.summary ?? ''));

// Danh sách người có thể giao (còn hoạt động, trừ mình và người đang nhận) — tải một lần cho cả phiên.
interface StaffLite { id: string; fullName: string; isActive: boolean }
const staff = ref<StaffLite[]>([]);
let staffLoaded = false;
async function loadStaff() {
  if (staffLoaded) return;
  staffLoaded = true;
  try {
    const { data } = await api.get<{ users?: StaffLite[] }>('/users');
    staff.value = (data.users ?? []).filter((u) => u.isActive);
  } catch { staffLoaded = false; }
}
const assignable = computed(() => {
  const h = info.value?.handoff;
  if (!h) return [];
  return staff.value.filter((u) => u.id !== auth.user?.id && u.id !== h.toUserId);
});

async function assign(userId: string, name: string) {
  const h = info.value?.handoff;
  if (!h || busy.value) return;
  busy.value = true;
  try {
    await assignHandoff(h.id, userId);
    toast.push(`Đã giao cho ${name}`, 'success');
    await load();
  } catch (err) {
    toast.push(apiErrorText(err, 'Chưa giao được, thử lại'), 'error', 4500);
  } finally {
    busy.value = false;
  }
}

async function load() {
  const id = props.conversationId;
  const r = await fetchConversationAi(id);
  if (id === props.conversationId) info.value = r;
  if (r?.handoff) void loadStaff();
  collapsed.value = !!r?.handoff?.acceptedAt;
}

const DONE_TEXT: Record<HandlingMode, string> = {
  human: 'Đã tắt AI cho hội thoại này — bạn tự trả lời',
  ai: 'Đã trả lại cho AI — AI lo từ tin tiếp theo của khách',
  done: 'Đã đánh dấu Xong',
};

async function setMode(mode: HandlingMode) {
  if (busy.value) return;
  busy.value = true;
  try {
    await setHandling(props.conversationId, mode);
    toast.push(DONE_TEXT[mode], 'success');
    await load();
  } catch (err) {
    toast.push(apiErrorText(err, 'Chưa đổi được, thử lại'), 'error', 4500);
  } finally {
    busy.value = false;
  }
}

async function accept() {
  const h = info.value?.handoff;
  if (!h || busy.value) return;
  busy.value = true;
  try {
    await acceptHandoff(h.id);
    toast.push('Đã nhận xử lý', 'success');
    await load();
  } catch (err) {
    toast.push(apiErrorText(err, 'Chưa nhận được, thử lại'), 'error', 4500);
  } finally {
    busy.value = false;
  }
}

watch(() => props.conversationId, () => { info.value = null; void load(); }, { immediate: true });

const off = onAiEvent((ev, p) => {
  if (p.conversationId !== props.conversationId) return;
  if (ev === 'conversation:handling' || ev.startsWith('handoff:') || ev === 'agent:run') void load();
});
onBeforeUnmount(off);
</script>

<style scoped>
.acb {
  flex-shrink: 0;
  padding: 6px 14px;
  background: var(--omni-surface);
  border-bottom: 1px solid var(--omni-border);
  font-size: 12.5px;
}
.acb-part-controls { padding: 0; background: transparent; border: none; }
.acb-part-controls .acb-row { flex-wrap: nowrap; gap: 6px; }
.acb-part-controls .acb-spacer { display: none; }
.acb-part-card { padding: 10px 20px 0; background: transparent; border: none; }
.acb-row { display: flex; align-items: center; gap: 8px; flex-wrap: wrap; }
.acb-spacer { flex: 1; }
.acb-spark {
  background: linear-gradient(135deg, #7c3aed, #06b6d4);
  -webkit-background-clip: text; background-clip: text; color: transparent;
}
.acb-switch {
  display: inline-flex; align-items: center; gap: 6px;
  height: 32px; padding: 0 6px 0 11px;
  border: 1px solid var(--omni-border); border-radius: var(--omni-radius-btn);
  background: var(--omni-surface); color: var(--omni-text-2); cursor: pointer; font: inherit; font-size: 12.5px; font-weight: 600;
  white-space: nowrap;
}
.acb-switch strong { color: var(--omni-text-2); }
.acb-switch.on { border-color: transparent; background: var(--omni-success-soft); color: var(--omni-success); }
.acb-switch.on strong { color: var(--omni-success); }
.acb-knob {
  width: 26px; height: 15px; border-radius: 8px; background: var(--omni-border); position: relative; transition: background 0.15s;
}
.acb-knob span {
  position: absolute; top: 2px; left: 2px; width: 11px; height: 11px; border-radius: 50%; background: #fff; transition: left 0.15s;
}
.acb-switch.on .acb-knob { background: linear-gradient(90deg, #7c3aed, #06b6d4); }
.acb-switch.on .acb-knob span { left: 13px; }
.acb-note { font-size: 11px; color: var(--omni-warning); background: var(--omni-warning-soft); border-radius: 6px; padding: 1px 7px; }
.acb-btn, .acb-primary {
  display: inline-flex; align-items: center; gap: 4px;
  height: 32px; padding: 0 12px; border-radius: var(--omni-radius-btn); font: inherit; font-size: 12.5px; font-weight: 600; cursor: pointer;
  white-space: nowrap;
}
.acb-btn { border: 1px solid var(--omni-border); background: var(--omni-surface); color: var(--omni-text); }
.acb-btn:hover:not(:disabled) { background: var(--omni-surface-2); }
.acb-done { color: var(--omni-success); }
.acb-primary { border: none; background: var(--omni-primary); color: var(--omni-on-primary); }
.acb-primary:hover:not(:disabled) { background: var(--omni-primary-hover); }
.acb-btn:disabled, .acb-primary:disabled, .acb-switch:disabled { opacity: 0.55; cursor: default; }
.acb-btn:focus-visible, .acb-primary:focus-visible, .acb-switch:focus-visible, .acb-link:focus-visible { outline: 2px solid var(--omni-primary); outline-offset: 2px; }

/* Thẻ chuyển người (ảnh B3): viền cam, nền cam rất nhạt; quá hạn chuyển đỏ. Dùng biến omni để có bản tối. */
.acb-card {
  --acb-tone: var(--omni-warning);
  --acb-ink: #9A3412;
  border: 1.5px solid color-mix(in srgb, var(--acb-tone) 55%, transparent);
  background: color-mix(in srgb, var(--acb-tone) 7%, var(--omni-surface));
  border-radius: 14px;
  padding: 12px 16px;
  box-shadow: var(--omni-shadow-1);
}
html[data-theme="dark"] .acb-card { --acb-ink: #FDBA74; }
.acb-card.overdue { --acb-tone: var(--omni-danger); --acb-ink: #991B1B; }
html[data-theme="dark"] .acb-card.overdue { --acb-ink: #FCA5A5; }
.acb-card-head { display: flex; align-items: center; gap: 8px; flex-wrap: wrap; cursor: pointer; font-size: 13.5px; }
.acb-card-head strong { color: var(--acb-ink); }
.acb-reason { font-size: 11.5px; font-weight: 600; color: var(--acb-ink); background: color-mix(in srgb, var(--acb-tone) 16%, transparent); border-radius: 6px; padding: 1px 8px; }
.acb-sla { font-size: 12px; color: var(--acb-ink); }
.acb-sla.bad { font-weight: 700; }
.acb-sla.ok { color: var(--omni-success); }
.acb-ghost { border: none; background: transparent; cursor: pointer; color: var(--acb-ink); font-size: 12px; }
.acb-sec { margin-top: 10px; }
.acb-tip { padding: 8px 10px; border-radius: 10px; background: var(--omni-ai-soft); border: 1px solid var(--omni-ai-border); }
.acb-label { font-size: 11px; font-weight: 700; color: var(--omni-text-2); text-transform: uppercase; letter-spacing: 0.4px; }
.acb-tip .acb-label { color: var(--omni-ai-text); }
.acb-summary { white-space: pre-wrap; line-height: 1.55; color: var(--omni-text); margin-top: 3px; max-height: 130px; overflow: auto; font-size: 13px; }
.acb-actions { display: flex; align-items: center; gap: 8px; margin-top: 12px; flex-wrap: wrap; }
.acb-link { border: none; background: none; color: var(--omni-primary); font-size: 12.5px; cursor: pointer; }
.acb-link:hover { text-decoration: underline; }
.acb-menu {
  background: var(--omni-surface); border: 1px solid var(--omni-border); border-radius: 12px;
  box-shadow: var(--omni-shadow-2); padding: 6px; min-width: 200px; display: flex; flex-direction: column;
}
.acb-menu button {
  text-align: left; padding: 8px 10px; border: none; background: none; border-radius: 8px;
  font: inherit; font-size: 13.5px; color: var(--omni-text); cursor: pointer;
}
.acb-menu button:hover { background: var(--omni-surface-2); }
</style>
