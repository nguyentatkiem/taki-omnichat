<!--
  AiRunDrawer.vue — TAKI OmniChat GĐ3 bước 10 (ảnh B4): ngăn bên phải "✦ Vì sao AI trả lời vậy".
  Mở từ nhãn "AI" trên tin, nút "Vì sao?" của thanh nháp AI, hoặc thẻ chuyển người (use-ai-run-drawer).
  Hiện: tác tử + ý định, độ tự tin, các bước (phân loại → tra tri thức → soạn → kiểm duyệt), nguồn tri thức, điểm kiểm
  duyệt, công cụ AI đã gọi, lý do để nháp, model · token · thời gian (tiền chỉ owner/admin). "Báo AI trả lời sai" ghi lại
  cho bộ eval (bước 12). Chỉ đọc — không gửi gì cho khách.
-->
<template>
  <Teleport to="body">
    <transition name="ard">
      <aside
        v-if="drawer.runId.value"
        class="ard"
        role="dialog"
        aria-modal="false"
        aria-labelledby="ard-title"
        @keydown.esc="drawer.close()"
      >
        <header class="ard-head">
          <h2 id="ard-title"><span class="ard-spark" aria-hidden="true">✦</span> Vì sao AI trả lời vậy</h2>
          <button ref="closeBtn" type="button" class="ard-x" aria-label="Đóng" @click="drawer.close()">✕</button>
        </header>

        <div v-if="loading" class="ard-body ard-muted">Đang tải lượt AI…</div>
        <div v-else-if="error" class="ard-body"><p class="ard-error">{{ error }}</p></div>
        <div v-else-if="run" class="ard-body">
          <div class="ard-meta">
            <span class="ard-agent">Trợ lý {{ agentName }}</span>
            <span v-if="run.intentText" class="ard-intent">· {{ run.intentText }}</span>
            <span v-if="run.confidence != null" class="ard-conf" :class="confClass">Tự tin {{ Math.round(run.confidence * 100) }}%</span>
          </div>
          <div class="ard-status">{{ run.statusText }} · {{ when }}<template v-if="run.reviewedBy"> · {{ run.reviewedBy }}</template></div>
          <div v-if="run.skills.length" class="ard-skills">Kỹ năng: {{ run.skills.join(' · ') }}</div>

          <blockquote v-if="run.text" class="ard-text">{{ run.text }}</blockquote>

          <ol class="ard-steps">
            <li v-for="s in steps" :key="s.key" :class="{ ok: s.done }">
              <span class="ard-check" aria-hidden="true">{{ s.done ? '✓' : '!' }}</span>
              <span class="ard-step-name">{{ s.label }}</span>
              <span class="ard-step-text">{{ s.text }}</span>
            </li>
          </ol>

          <section v-if="run.sources.length" class="ard-sec">
            <h3>Nguồn tri thức đã dùng</h3>
            <ul class="ard-sources">
              <li v-for="s in run.sources" :key="s.docId + s.title">
                <span class="ard-kind" aria-hidden="true">▤</span> {{ s.title }}
              </li>
            </ul>
          </section>

          <section class="ard-sec">
            <h3>Kiểm duyệt an toàn</h3>
            <ul v-if="safety.length" class="ard-checks">
              <li v-for="(c, i) in safety" :key="i" :class="c.action">
                <span class="ard-check" aria-hidden="true">{{ c.action === 'block' ? '✕' : '✓' }}</span>
                <span>{{ c.label }}<template v-if="c.detail"> — <em>{{ c.detail }}</em></template></span>
              </li>
            </ul>
            <p v-else class="ard-muted">Không có điểm nào bị chặn hay sửa.</p>
            <p v-if="run.deliveryReasons.length" class="ard-why">Để nháp vì: {{ run.deliveryReasons.join(', ') }}</p>
          </section>

          <section v-if="run.tools.length" class="ard-sec">
            <h3>Công cụ AI đã gọi</h3>
            <div class="ard-tools">
              <span v-for="(t, i) in run.tools" :key="i" class="ard-tool" :class="t.status" :title="t.detail">
                {{ t.label }} · {{ t.statusText }}
              </span>
            </div>
          </section>

          <section class="ard-flag">
            <template v-if="flagged">
              <p class="ard-flag-ok">Đã ghi nhận — câu này sẽ được xem lại khi chấm AI.</p>
            </template>
            <template v-else-if="flagOpen">
              <label for="ard-note" class="ard-flag-label">AI sai ở đâu? (không bắt buộc)</label>
              <textarea id="ard-note" v-model="note" rows="3" maxlength="1000" placeholder="Vd: báo sai giá, khách hỏi lịch khai giảng mà AI trả lời học phí…" />
              <div class="ard-flag-actions">
                <button type="button" class="ard-danger" :disabled="flagging" @click="submitFlag">Gửi báo</button>
                <button type="button" class="ard-plain" @click="flagOpen = false">Huỷ</button>
              </div>
            </template>
            <button v-else type="button" class="ard-flag-btn" @click="flagOpen = true">⚑ Báo AI trả lời sai</button>
          </section>
        </div>

        <footer v-if="run" class="ard-foot">
          Model: {{ run.model ?? '—' }}<template v-if="run.tokens"> · {{ run.tokens.toLocaleString('vi-VN') }} token</template><template
            v-if="run.latencyMs != null"> · {{ (run.latencyMs / 1000).toLocaleString('vi-VN', { maximumFractionDigits: 1 }) }} giây</template><template
            v-if="run.costUsd != null"> · ${{ run.costUsd.toFixed(4) }}</template>
        </footer>
      </aside>
    </transition>
  </Teleport>
</template>

<script setup lang="ts">
import { computed, nextTick, ref, watch } from 'vue';
import { apiErrorText, useAiHandling, type AgentRunDetail } from '@/composables/use-ai-handling';
import { useAiRunDrawer } from '@/composables/use-ai-run-drawer';
import { useToast } from '@/composables/use-toast';

const drawer = useAiRunDrawer();
const { fetchRun, flagRun } = useAiHandling();
const toast = useToast();
const run = ref<AgentRunDetail | null>(null);
const loading = ref(false);
const error = ref('');
const flagOpen = ref(false);
const flagged = ref(false);
const flagging = ref(false);
const note = ref('');
const closeBtn = ref<HTMLButtonElement | null>(null);

const AGENT_VI: Record<string, string> = { omnichat: 'OmniChat' };

const agentName = computed(() => (run.value ? AGENT_VI[run.value.agent] ?? run.value.agent : ''));
const confClass = computed(() => {
  const c = run.value?.confidence ?? 0;
  return c >= 0.85 ? 'hi' : c >= 0.6 ? 'mid' : 'lo';
});
const when = computed(() => (run.value ? new Date(run.value.createdAt).toLocaleString('vi-VN', { hour: '2-digit', minute: '2-digit', day: '2-digit', month: '2-digit' }) : ''));
const steps = computed(() => {
  const s = run.value?.steps;
  if (!s) return [];
  return [
    { key: 'classify', label: 'Phân loại', ...s.classify },
    { key: 'knowledge', label: 'Tra tri thức', ...s.knowledge },
    { key: 'compose', label: 'Soạn trả lời', ...s.compose },
    { key: 'guard', label: 'Kiểm duyệt an toàn', ...s.guard },
  ];
});
/** Điểm kiểm duyệt cho người đọc: bỏ mục nội bộ (bỏ qua, gọi model, công cụ — đã hiện ở chỗ khác). */
const safety = computed(() => (run.value?.checks ?? []).filter((c) => !['skip', 'model', 'tools', 'handoff'].includes(c.rule)));

watch(() => drawer.runId.value, async (id) => {
  run.value = null;
  error.value = '';
  flagOpen.value = false;
  flagged.value = false;
  note.value = '';
  if (!id) return;
  loading.value = true;
  try {
    const r = await fetchRun(id);
    if (drawer.runId.value === id) run.value = r;
  } catch (err) {
    if (drawer.runId.value === id) error.value = apiErrorText(err, 'Không tải được lượt AI');
  } finally {
    loading.value = false;
  }
  await nextTick();
  closeBtn.value?.focus();
});

async function submitFlag() {
  const id = drawer.runId.value;
  if (!id || flagging.value) return;
  flagging.value = true;
  try {
    await flagRun(id, note.value.trim());
    flagged.value = true;
    toast.push('Đã báo AI trả lời sai', 'success');
  } catch (err) {
    toast.push(apiErrorText(err, 'Chưa gửi được, thử lại'), 'error', 4500);
  } finally {
    flagging.value = false;
  }
}
</script>

<style scoped>
.ard {
  position: fixed; top: 0; right: 0; bottom: 0; z-index: 2400;
  width: min(400px, 100vw);
  display: flex; flex-direction: column;
  background: #fff;
  border-left: 1px solid #e5e7eb;
  box-shadow: -12px 0 32px rgba(15, 23, 42, 0.14);
  font-family: 'Be Vietnam Pro', inherit;
  font-size: 13px; color: #1f2937;
}
.ard-head { display: flex; align-items: center; justify-content: space-between; padding: 14px 16px 10px; border-bottom: 1px solid #f1f5f9; }
.ard-head h2 { font-size: 15px; font-weight: 700; margin: 0; }
.ard-spark { background: linear-gradient(135deg, #7c3aed, #06b6d4); -webkit-background-clip: text; background-clip: text; color: transparent; }
.ard-x { border: none; background: none; font-size: 16px; cursor: pointer; color: #6b7280; width: 30px; height: 30px; border-radius: 6px; }
.ard-x:hover { background: #f3f4f6; }
.ard-x:focus-visible, .ard-flag-btn:focus-visible { outline: 2px solid #4f46e5; outline-offset: 2px; }
.ard-body { flex: 1; overflow-y: auto; padding: 12px 16px 16px; }
.ard-muted { color: #6b7280; }
.ard-error { color: #b91c1c; background: #fef2f2; border-radius: 6px; padding: 8px 10px; }
.ard-meta { display: flex; align-items: center; gap: 6px; flex-wrap: wrap; font-weight: 600; }
.ard-intent { color: #4b5563; font-weight: 500; }
.ard-conf { margin-left: auto; font-size: 11.5px; font-weight: 700; padding: 2px 8px; border-radius: 999px; }
.ard-conf.hi { background: #ecfdf5; color: #047857; }
.ard-conf.mid { background: #fef3c7; color: #92400e; }
.ard-conf.lo { background: #fee2e2; color: #b91c1c; }
.ard-status { margin-top: 3px; color: #6b7280; font-size: 12px; }
.ard-skills { margin-top: 2px; color: #6b7280; font-size: 11.5px; }
.ard-text {
  margin: 10px 0 0; padding: 8px 11px; white-space: pre-wrap; line-height: 1.5;
  border-left: 3px solid #7c3aed; background: #faf5ff; border-radius: 0 8px 8px 0;
}
.ard-steps { list-style: none; margin: 12px 0 0; padding: 0; display: grid; gap: 6px; }
.ard-steps li { display: grid; grid-template-columns: 20px 130px 1fr; align-items: center; gap: 6px; }
.ard-check {
  width: 18px; height: 18px; border-radius: 50%; display: inline-flex; align-items: center; justify-content: center;
  font-size: 10.5px; font-weight: 700; background: #fef3c7; color: #92400e;
}
.ard-steps li.ok .ard-check { background: #ecfdf5; color: #047857; }
.ard-step-name { font-weight: 600; }
.ard-step-text { color: #4b5563; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.ard-sec { margin-top: 16px; }
.ard-sec h3 { font-size: 11.5px; font-weight: 700; text-transform: uppercase; letter-spacing: 0.3px; color: #6b7280; margin: 0 0 6px; }
.ard-sources { list-style: none; margin: 0; padding: 0; display: grid; gap: 4px; }
.ard-kind { font-size: 10.5px; font-weight: 700; color: #4f46e5; background: rgba(79, 70, 229, 0.08); border-radius: 5px; padding: 1px 6px; margin-right: 4px; }
.ard-checks { list-style: none; margin: 0; padding: 0; display: grid; gap: 4px; }
.ard-checks li { display: flex; gap: 6px; align-items: flex-start; line-height: 1.45; }
.ard-checks li.block .ard-check { background: #fee2e2; color: #b91c1c; }
.ard-checks li.rewrite .ard-check, .ard-checks li.allow .ard-check { background: #ecfdf5; color: #047857; }
.ard-checks em { color: #6b7280; font-style: normal; }
.ard-why { margin: 8px 0 0; font-size: 12px; color: #92400e; background: #fffbeb; border-radius: 6px; padding: 5px 8px; }
.ard-tools { display: flex; flex-wrap: wrap; gap: 5px; }
.ard-tool { font-size: 11.5px; padding: 2px 8px; border-radius: 999px; background: #f1f5f9; color: #334155; }
.ard-tool.done, .ard-tool.read { background: #eef2ff; color: #4338ca; }
.ard-tool.proposed { background: #fef3c7; color: #92400e; }
.ard-tool.rejected { background: #fee2e2; color: #b91c1c; }
.ard-flag { margin-top: 18px; padding-top: 12px; border-top: 1px dashed #e5e7eb; }
.ard-flag-btn { border: 1px solid #fecaca; color: #b91c1c; background: #fff; border-radius: 7px; padding: 5px 12px; cursor: pointer; font-weight: 600; font-size: 12.5px; }
.ard-flag-btn:hover { background: #fef2f2; }
.ard-flag-label { display: block; font-size: 12px; font-weight: 600; margin-bottom: 4px; }
.ard-flag textarea { width: 100%; border: 1px solid #d1d5db; border-radius: 7px; padding: 6px 8px; font: inherit; resize: vertical; }
.ard-flag-actions { display: flex; gap: 6px; margin-top: 6px; }
.ard-danger { border: none; background: #dc2626; color: #fff; border-radius: 7px; padding: 5px 12px; cursor: pointer; font-weight: 600; }
.ard-danger:disabled { opacity: 0.6; }
.ard-plain { border: none; background: none; color: #4b5563; cursor: pointer; }
.ard-flag-ok { color: #047857; margin: 0; }
.ard-foot { padding: 9px 16px; border-top: 1px solid #f1f5f9; color: #6b7280; font-size: 11.5px; }
.ard-enter-active, .ard-leave-active { transition: transform 0.18s ease, opacity 0.18s ease; }
.ard-enter-from, .ard-leave-to { transform: translateX(24px); opacity: 0; }
@media (prefers-reduced-motion: reduce) { .ard-enter-active, .ard-leave-active { transition: none; } }
</style>
