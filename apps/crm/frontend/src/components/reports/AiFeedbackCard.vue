<!--
  AiFeedbackCard.vue — Lô 6 (09/12/2026): khối "Nháp AI: nhân viên dùng thế nào" trên trang Báo cáo.
  Đọc GET /api/v1/ai-feedback/summary (chỉ chủ và quản trị). Đây là thước đo vòng học: AI có giỏi lên không
  = tỉ lệ gửi nguyên văn tăng, tỉ lệ bỏ và mức sửa giảm.
-->
<template>
  <section class="card afb" aria-labelledby="t-afb">
    <div class="card-head">
      <h2 id="t-afb">Nháp AI: nhân viên dùng thế nào</h2>
      <span v-if="s" class="muted sm">{{ s.counts.reviewed }} nháp đã xử lý</span>
    </div>

    <p v-if="error" class="empty">{{ error }}</p>
    <p v-else-if="!s" class="empty">Đang tải…</p>
    <p v-else-if="s.counts.reviewed === 0 && s.counts.flagged === 0" class="empty">
      Chưa có dữ liệu trong khoảng này. Số liệu bắt đầu ghi từ khi nhân viên gửi, sửa hoặc bỏ nháp AI.
    </p>

    <template v-else>
      <!-- Thanh 100%: gửi nguyên văn / sửa rồi gửi / bỏ -->
      <div v-if="s.counts.reviewed > 0" class="stack" role="img" :aria-label="stackLabel">
        <i v-for="seg in segments" :key="seg.key" :class="seg.key" :style="{ width: `${seg.pct}%` }" :title="`${seg.label}: ${seg.n} (${seg.pct}%)`"></i>
      </div>
      <ul v-if="s.counts.reviewed > 0" class="legend">
        <li v-for="seg in segments" :key="seg.key">
          <span class="sw" :class="seg.key" aria-hidden="true"></span>{{ seg.label }} <b>{{ seg.pct }}%</b> <span class="muted">({{ seg.n }})</span>
        </li>
      </ul>

      <div class="minis">
        <div><span class="muted">Mức sửa trung bình</span><b>{{ s.avgEditPct == null ? '—' : `${s.avgEditPct}%` }}</b></div>
        <div><span class="muted">Bị báo trả lời sai</span><b :class="{ bad: s.counts.flagged > 0 }">{{ s.counts.flagged }}</b></div>
        <div><span class="muted">AI tự gửi</span><b>{{ s.counts.autoSent }}</b></div>
        <div><span class="muted">Nháp chưa ai xử lý</span><b>{{ s.counts.waiting }}</b></div>
      </div>

      <div v-if="s.counts.dismissed > 0" class="sub">
        <h3>Lý do bỏ nháp</h3>
        <ul class="reasons">
          <li v-for="x in reasonsSorted" :key="x.reason">
            <span class="rl">{{ x.label }}</span>
            <span class="rb" aria-hidden="true"><i :style="{ width: `${maxReason ? (x.count / maxReason) * 100 : 0}%` }"></i></span>
            <b class="rv">{{ x.count }}</b>
          </li>
        </ul>
      </div>

      <div v-if="s.examples.length" class="sub">
        <h3>Gần đây</h3>
        <ul class="ex">
          <li v-for="(e, i) in s.examples.slice(0, 5)" :key="i">
            <div class="ex-head">
              <span class="tag" :class="e.kind">{{ KIND_VI[e.kind] ?? e.kind }}<template v-if="e.reasonLabel"> · {{ e.reasonLabel }}</template></span>
              <span class="muted sm">{{ e.by ?? 'Không rõ' }} · {{ when(e.at) }}</span>
            </div>
            <p v-if="e.before" class="ex-line"><span class="muted">AI:</span> {{ e.before }}</p>
            <p v-if="e.after" class="ex-line"><span class="muted">Gửi:</span> {{ e.after }}</p>
            <p v-if="e.note" class="ex-line"><span class="muted">Ghi chú:</span> {{ e.note }}</p>
          </li>
        </ul>
      </div>
    </template>
  </section>
</template>

<script setup lang="ts">
import { computed, ref, watch } from 'vue';
import { api } from '@/api';

interface Summary {
  range: { from: string; to: string };
  counts: { verbatim: number; edited: number; rewritten: number; dismissed: number; flagged: number; reviewed: number; autoSent: number; waiting: number };
  rates: { verbatimPct: number | null; editedPct: number | null; dismissedPct: number | null };
  avgEditPct: number | null;
  dismissReasons: Array<{ reason: string; label: string; count: number }>;
  examples: Array<{ kind: string; reason: string | null; reasonLabel: string | null; note: string | null; editRatio: number | null; before: string | null; after: string | null; at: string; by: string | null }>;
}

const props = defineProps<{ from: string; to: string }>();
const s = ref<Summary | null>(null);
const error = ref('');

const KIND_VI: Record<string, string> = {
  edited: 'Sửa ít rồi gửi', rewritten: 'Viết lại gần hết', dismissed: 'Bỏ nháp', flagged: 'Báo sai', verbatim: 'Gửi nguyên văn',
};

async function load() {
  error.value = '';
  try {
    const { data } = await api.get('/ai-feedback/summary', { params: { from: props.from, to: props.to } });
    s.value = data as Summary;
  } catch {
    error.value = 'Chưa tải được chỉ số nháp AI.';
  }
}
watch(() => [props.from, props.to], load, { immediate: true });

const segments = computed(() => {
  const c = s.value?.counts;
  if (!c || c.reviewed === 0) return [];
  const p = (n: number) => Math.round((n / c.reviewed) * 1000) / 10;
  return [
    { key: 'ok', label: 'Gửi nguyên văn', n: c.verbatim, pct: p(c.verbatim) },
    { key: 'ed', label: 'Sửa rồi gửi', n: c.edited + c.rewritten, pct: p(c.edited + c.rewritten) },
    { key: 'no', label: 'Bỏ', n: c.dismissed, pct: p(c.dismissed) },
  ];
});
const stackLabel = computed(() => segments.value.map((x) => `${x.label} ${x.pct}%`).join(', '));
const reasonsSorted = computed(() => [...(s.value?.dismissReasons ?? [])].sort((a, b) => b.count - a.count));
const maxReason = computed(() => reasonsSorted.value[0]?.count ?? 0);

function when(iso: string): string {
  const d = new Date(iso);
  return d.toLocaleString('vi-VN', { timeZone: 'Asia/Ho_Chi_Minh', hour: '2-digit', minute: '2-digit', day: '2-digit', month: '2-digit' });
}

defineExpose({ reload: load });
</script>

<style scoped>
.card { padding: 16px 18px; min-width: 0; background: var(--omni-surface); border: 1px solid var(--omni-border); border-radius: var(--omni-radius-card, 12px); margin-top: 16px; }
.card-head { display: flex; justify-content: space-between; align-items: baseline; gap: 8px; margin-bottom: 12px; }
.card-head h2 { font-size: 16px; font-weight: 700; margin: 0; }
.muted { color: var(--omni-text-2); }
.sm { font-size: 12.5px; }
.empty { color: var(--omni-text-2); font-size: 13.5px; margin: 4px 0; }

.stack { display: flex; height: 14px; border-radius: 7px; overflow: hidden; background: var(--omni-surface-2); gap: 2px; }
.stack i { display: block; height: 100%; min-width: 0; }
.ok { background: var(--omni-success); }
.ed { background: var(--omni-primary); }
.no { background: var(--omni-warning); }
.legend { list-style: none; padding: 0; margin: 10px 0 0; display: flex; flex-wrap: wrap; gap: 6px 18px; font-size: 13px; }
.legend b { font-variant-numeric: tabular-nums; }
.sw { display: inline-block; width: 10px; height: 10px; border-radius: 3px; margin-right: 6px; vertical-align: -1px; }

.minis { display: grid; grid-template-columns: repeat(4, minmax(0, 1fr)); gap: 10px; margin-top: 16px; }
.minis div { display: flex; flex-direction: column; gap: 2px; padding: 10px 12px; border: 1px solid var(--omni-border); border-radius: 10px; font-size: 12.5px; }
.minis b { font-size: 20px; font-weight: 700; font-variant-numeric: tabular-nums; color: var(--omni-text); }
.minis b.bad { color: var(--omni-danger); }

.sub { margin-top: 18px; }
.sub h3 { font-size: 13px; font-weight: 600; color: var(--omni-text-2); margin: 0 0 10px; }
.reasons { list-style: none; padding: 0; margin: 0; display: flex; flex-direction: column; gap: 10px; }
.reasons li { display: grid; grid-template-columns: minmax(120px, 30%) 1fr 32px; align-items: center; gap: 12px; font-size: 13px; }
.rb { height: 8px; border-radius: 4px; background: var(--omni-surface-2); overflow: hidden; }
.rb i { display: block; height: 100%; background: var(--omni-warning); border-radius: 4px; }
.rv { text-align: right; font-variant-numeric: tabular-nums; }

.ex { list-style: none; padding: 0; margin: 0; display: flex; flex-direction: column; gap: 10px; }
.ex li { padding: 10px 12px; border: 1px solid var(--omni-border); border-radius: 10px; }
.ex-head { display: flex; justify-content: space-between; gap: 8px; margin-bottom: 4px; flex-wrap: wrap; }
.tag { font-size: 12px; font-weight: 600; padding: 2px 8px; border-radius: 6px; background: var(--omni-surface-2); color: var(--omni-text); }
.tag.edited, .tag.rewritten { background: var(--omni-primary-soft); color: var(--omni-primary); }
.tag.dismissed { background: var(--omni-warning-soft); color: var(--omni-text); }
.tag.flagged { background: var(--omni-danger-soft); color: var(--omni-danger); }
.ex-line { margin: 2px 0 0; font-size: 13px; line-height: 1.45; word-break: break-word; }

@media (max-width: 700px) {
  .minis { grid-template-columns: repeat(2, minmax(0, 1fr)); }
}
</style>
