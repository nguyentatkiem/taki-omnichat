<!-- TAKI OmniChat · Báo cáo (ảnh B9): 4 số chính, hội thoại theo kênh, tỉ lệ AI tự xử lý, nhân viên, lý do chuyển người.
     Số lấy từ GET /reports/omni (ngày giờ VN). Biểu đồ vẽ bằng SVG/CSS để theo đúng chế độ sáng/tối.
     Màu kênh: bảng màu đã kiểm cho người mù màu (dataviz), gán cố định theo kênh, không theo thứ hạng. -->
<template>
  <div class="rp">
    <header class="rp-head">
      <div>
        <h1>Báo cáo</h1>
        <p class="sub">Hiệu quả kênh, nhân viên và trợ lý AI trong {{ rangeDays }} ngày gần nhất.<router-link v-if="auth.isAdmin" class="link admin-link" to="/admin">Tổng quan quản trị ›</router-link></p>
      </div>
      <div class="head-actions">
        <button class="btn ghost" :disabled="exporting" @click="exportExcel">{{ exporting ? 'Đang xuất…' : 'Xuất Excel' }}</button>
        <v-menu location="bottom end">
          <template #activator="{ props: p }">
            <button class="btn primary range-btn" v-bind="p" aria-label="Chọn khoảng ngày">{{ rangeLabel }} <span aria-hidden="true">▾</span></button>
          </template>
          <div class="menu">
            <button v-for="n in RANGES" :key="n" class="menu-item" :class="{ on: n === rangeDays }" @click="setRange(n)">{{ n }} ngày gần nhất</button>
          </div>
        </v-menu>
      </div>
    </header>

    <p v-if="error" class="err" role="alert">{{ error }} <button class="link" @click="load">Thử lại</button></p>

    <!-- 4 số chính -->
    <section class="kpis" aria-label="Số chính">
      <div class="kpi">
        <div class="kpi-top"><span>Hội thoại hôm nay</span><MessagesSquare :size="16" aria-hidden="true" /></div>
        <div class="kpi-val">{{ r ? fmtInt(r.kpi.conversationsToday) : '…' }}</div>
        <div class="kpi-sub">{{ r ? `${fmtInt(r.kpi.conversations)} trong ${rangeDays} ngày` : '' }}</div>
      </div>
      <div class="kpi">
        <div class="kpi-top"><span>AI tự xử lý</span><Sparkles :size="16" class="ai" aria-hidden="true" /></div>
        <div class="kpi-val">{{ r ? fmtPct(r.kpi.aiRate) : '…' }}</div>
        <div class="kpi-sub">không cần người nhận</div>
      </div>
      <div class="kpi">
        <div class="kpi-top"><span>Thời gian phản hồi đầu</span><Clock :size="16" aria-hidden="true" /></div>
        <div class="kpi-val">{{ r ? fmtSec(r.kpi.firstResponseSec) : '…' }}</div>
        <div class="kpi-sub">trung vị, người hoặc AI</div>
      </div>
      <div class="kpi">
        <div class="kpi-top"><span>Đơn chốt từ chat</span><ShoppingBag :size="16" aria-hidden="true" /></div>
        <div class="kpi-val">{{ r ? fmtInt(r.kpi.ordersFromChat) : '…' }}</div>
        <div class="kpi-sub">đơn nháp đã được xác nhận</div>
      </div>
    </section>

    <div class="grid2">
      <!-- Hội thoại theo kênh: cột chồng -->
      <section class="card" aria-labelledby="t-kenh">
        <div class="card-head">
          <h2 id="t-kenh">Hội thoại theo kênh · {{ rangeDays }} ngày</h2>
          <button class="link sm" :aria-pressed="showTable" @click="showTable = !showTable">{{ showTable ? 'Xem biểu đồ' : 'Xem dạng bảng' }}</button>
        </div>
        <template v-if="r && !showTable">
          <div class="bars" role="img" :aria-label="`Số hội thoại mỗi ngày theo kênh, cao nhất ${fmtInt(maxTotal)}`">
            <div class="y-axis" aria-hidden="true"><span v-for="t in barTicks" :key="t" :style="{ bottom: `${(t / barMax) * 100}%` }">{{ fmtInt(t) }}</span></div>
            <div class="plot">
              <div v-for="t in barTicks" :key="`g${t}`" class="grid-line" :style="{ bottom: `${(t / barMax) * 100}%` }" aria-hidden="true"></div>
              <div v-for="d in r.byDay" :key="d.day" class="col" @mouseenter="hoverBar = d.day" @mouseleave="hoverBar = null" @focus="hoverBar = d.day" @blur="hoverBar = null" tabindex="0" :aria-label="barAria(d)">
                <div class="stack" :style="{ height: `${(d.total / barMax) * 100}%` }">
                  <i v-for="c in stackOrder" v-show="d.byChannel[c.type]" :key="c.type" :style="{ flexGrow: d.byChannel[c.type] || 0, background: colorOf(c.type) }"></i>
                </div>
                <span class="x">{{ ddmm(d.day) }}</span>
                <div v-if="hoverBar === d.day" class="tip" role="tooltip">
                  <b>{{ ddmm(d.day) }} · {{ fmtInt(d.total) }} hội thoại</b>
                  <span v-for="c in stackOrder.slice().reverse()" v-show="d.byChannel[c.type]" :key="c.type" class="tip-row"><i :style="{ background: colorOf(c.type) }"></i>{{ c.label }}<em>{{ d.byChannel[c.type] }}</em></span>
                </div>
              </div>
            </div>
          </div>
          <ul class="legend" aria-label="Chú thích kênh">
            <li v-for="c in stackOrder" :key="c.type"><i :style="{ background: colorOf(c.type) }"></i>{{ c.label }}</li>
          </ul>
        </template>
        <table v-else-if="r" class="tbl">
          <thead><tr><th>Ngày</th><th v-for="c in stackOrder" :key="c.type">{{ c.label }}</th><th>Tổng</th></tr></thead>
          <tbody><tr v-for="d in r.byDay" :key="d.day"><td>{{ ddmm(d.day) }}</td><td v-for="c in stackOrder" :key="c.type">{{ d.byChannel[c.type] ?? 0 }}</td><td><b>{{ d.total }}</b></td></tr></tbody>
        </table>
        <p v-if="r && !r.kpi.conversations" class="empty">Chưa có hội thoại nào trong khoảng này.</p>
      </section>

      <!-- Tỉ lệ AI tự xử lý: đường + vùng -->
      <section class="card" aria-labelledby="t-ai">
        <div class="card-head"><h2 id="t-ai">Tỉ lệ AI tự xử lý</h2></div>
        <div v-if="r" class="line-wrap" @mouseleave="hoverLine = null">
          <svg :viewBox="`0 0 ${LW} ${LH}`" class="line" role="img" :aria-label="lineAria" preserveAspectRatio="none">
            <line v-for="t in [0, 25, 50, 75, 100]" :key="t" :x1="PAD_L" :x2="LW - PAD_R" :y1="yOf(t)" :y2="yOf(t)" class="gl" />
            <path v-if="areaPath" :d="areaPath" class="area" />
            <path v-if="linePath" :d="linePath" class="ln" />
            <line v-if="hoverLine !== null" :x1="xOf(hoverLine)" :x2="xOf(hoverLine)" :y1="PAD_T" :y2="LH - PAD_B" class="cross" />
            <template v-for="(d, i) in r.byDay" :key="d.day">
              <circle v-if="d.aiRate !== null && (hoverLine === i || i === lastRated)" :cx="xOf(i)" :cy="yOf(d.aiRate)" r="4.5" class="dot" />
              <rect :x="xOf(i) - colW / 2" :y="0" :width="colW" :height="LH" fill="transparent" @mouseenter="hoverLine = i" />
            </template>
          </svg>
          <div class="y-lab" aria-hidden="true"><span v-for="t in [100, 75, 50, 25, 0]" :key="t" :style="{ top: `${(yOf(t) / LH) * 100}%` }">{{ t }}%</span></div>
          <div class="x-lab" aria-hidden="true"><span v-for="(d, i) in r.byDay" :key="d.day" :style="{ left: `${(xOf(i) / LW) * 100}%` }">{{ ddmm(d.day) }}</span></div>
          <span v-if="lastRated !== null" class="end-lab" :style="{ left: `${(xOf(lastRated) / LW) * 100}%`, top: `${(yOf(r.byDay[lastRated].aiRate ?? 0) / LH) * 100}%` }">{{ fmtPct(r.byDay[lastRated].aiRate) }}</span>
          <div v-if="hoverLine !== null" class="tip line-tip" role="tooltip" :style="{ left: `${(xOf(hoverLine) / LW) * 100}%` }">
            <b>{{ ddmm(r.byDay[hoverLine].day) }}</b>
            <span>{{ r.byDay[hoverLine].aiRate === null ? 'Không có hội thoại' : `${fmtPct(r.byDay[hoverLine].aiRate)} · ${r.byDay[hoverLine].aiHandled}/${r.byDay[hoverLine].total} hội thoại` }}</span>
          </div>
        </div>
        <p v-if="r?.aiTrend" class="trend"><Sparkles :size="13" aria-hidden="true" /> Từ {{ fmtPct(r.aiTrend.from) }} đến {{ fmtPct(r.aiTrend.to) }} trong {{ r.aiTrend.days }} ngày</p>
        <p v-else-if="r" class="trend muted">Cần ít nhất 2 ngày có hội thoại để thấy xu hướng.</p>
      </section>

      <!-- Nhân viên -->
      <section class="card" aria-labelledby="t-nv">
        <div class="card-head"><h2 id="t-nv">Nhân viên</h2></div>
        <table v-if="r && r.staff.length" class="tbl staff">
          <thead><tr><th>Nhân viên</th><th>Đã xử lý</th><th>Nhận từ AI</th><th>Phản hồi TB</th><th>Đơn chốt</th></tr></thead>
          <tbody>
            <tr v-for="s in r.staff" :key="s.userId"><td>{{ s.name }}</td><td>{{ s.handled }}</td><td>{{ s.fromAi }}</td><td>{{ fmtSec(s.firstResponseSec) }}</td><td>{{ s.orders }}</td></tr>
          </tbody>
        </table>
        <p v-else-if="r" class="empty">Chưa có nhân viên nào trả lời khách trong khoảng này.</p>
      </section>

      <!-- Lý do chuyển người -->
      <section class="card" aria-labelledby="t-ld">
        <div class="card-head"><h2 id="t-ld">Lý do chuyển người nhiều nhất</h2><span v-if="r" class="muted sm">{{ r.handoffTotal }} lượt</span></div>
        <ul v-if="r && r.handoffReasons.length" class="reasons">
          <li v-for="x in r.handoffReasons" :key="x.reason">
            <span class="rl" :title="x.label">{{ x.label }}</span>
            <span class="rb" aria-hidden="true"><i :style="{ width: `${(x.count / r.handoffReasons[0].count) * 100}%` }"></i></span>
            <b class="rv">{{ x.count }}</b>
          </li>
        </ul>
        <p v-else-if="r" class="empty">Không có lượt chuyển người nào.</p>
      </section>
    </div>

    <!-- Lô 6: vòng học — chỉ chủ và quản trị (có câu AI soạn và câu nhân viên gửi) -->
    <AiFeedbackCard v-if="auth.isAdmin" :from="fromFor(rangeDays)" :to="vnToday()" />

    <details class="how">
      <summary>Cách tính các số trên</summary>
      <ul>
        <li><b>Hội thoại</b>: hội thoại có ít nhất một tin khách gửi trong ngày (giờ Việt Nam).</li>
        <li><b>AI tự xử lý</b>: AI đã gửi trả lời trong ngày và không có lượt chuyển người. Chạy bóng hay nháp chưa gửi không tính.</li>
        <li><b>Phản hồi đầu</b>: từ tin khách đầu tiên trong ngày tới tin trả lời đầu tiên (trong 24 giờ), lấy trung vị.</li>
        <li><b>Đơn chốt từ chat</b>: đơn nháp (AI hoặc trợ lý AI tạo) được nhân viên bấm xác nhận.</li>
        <li v-if="auth.isAdmin"><b>Nháp AI</b>: nhân viên bấm Gửi hoặc Sửa trên nháp AI rồi gửi trong 30 phút thì so câu gửi thật với câu AI soạn. Giống hệt (bỏ qua khoảng trắng) là <i>nguyên văn</i>; khác ít hơn một nửa số ký tự là <i>sửa ít</i>; còn lại là <i>viết lại</i>. Tỉ lệ tính trên số nháp đã gửi hoặc bỏ.</li>
      </ul>
    </details>

    <AttributionBanner />
  </div>
</template>

<script setup lang="ts">
import { computed, ref } from 'vue';
import { Clock, MessagesSquare, ShoppingBag, Sparkles } from 'lucide-vue-next';
import AttributionBanner from '@/components/AttributionBanner.vue';
import AiFeedbackCard from '@/components/reports/AiFeedbackCard.vue';
import { useAuthStore } from '@/stores/auth';
import { api } from '@/api';

interface DayRow { day: string; total: number; byChannel: Record<string, number>; aiHandled: number; aiRate: number | null }
interface OmniReport {
  range: { from: string; to: string; days: number };
  kpi: { conversationsToday: number; conversations: number; aiRate: number | null; firstResponseSec: number | null; ordersFromChat: number };
  channels: Array<{ type: string; label: string }>;
  byDay: DayRow[];
  aiTrend: { from: number | null; to: number | null; days: number } | null;
  staff: Array<{ userId: string; name: string; handled: number; fromAi: number; orders: number; firstResponseSec: number | null }>;
  handoffReasons: Array<{ reason: string; label: string; count: number }>;
  handoffTotal: number;
}

const RANGES = [7, 14, 30] as const;
const rangeDays = ref<number>(7);
const auth = useAuthStore();
const r = ref<OmniReport | null>(null);
const error = ref('');
const exporting = ref(false);
const showTable = ref(false);
const hoverBar = ref<string | null>(null);
const hoverLine = ref<number | null>(null);

/** Màu cố định theo kênh (bảng màu đã kiểm định CVD, thứ tự slot 1→8). Kênh lạ → slot 8. */
const SLOT: Record<string, number> = { zalo_personal: 1, zalo_oa: 1, shopee: 2, tiktok_shop: 3, webchat: 4, instagram: 5, telegram: 6, messenger: 7 };
const colorOf = (type: string) => `var(--viz-${SLOT[type] ?? 8})`;
const stackOrder = computed(() => (r.value?.channels ?? []).slice().sort((a, b) => (SLOT[a.type] ?? 8) - (SLOT[b.type] ?? 8)));

const fmtInt = (n: number) => n.toLocaleString('vi-VN');
const fmtPct = (n: number | null) => (n === null ? 'Chưa có' : `${n}%`);
function fmtSec(s: number | null): string {
  if (s === null) return 'Chưa có';
  if (s < 60) return `${s} giây`;
  const m = Math.floor(s / 60);
  if (m < 60) return s % 60 ? `${m} phút ${s % 60} giây` : `${m} phút`;
  return `${Math.floor(m / 60)} giờ ${m % 60} phút`;
}
const ddmm = (ymd: string) => `${ymd.slice(8, 10)}/${ymd.slice(5, 7)}`;
const rangeLabel = computed(() => (r.value ? `${ddmm(r.value.range.from)} – ${ddmm(r.value.range.to)}/${r.value.range.to.slice(0, 4)}` : `${rangeDays.value} ngày`));

// Cột chồng: trục từ 0, mốc tròn
const maxTotal = computed(() => Math.max(0, ...(r.value?.byDay ?? []).map((d) => d.total)));
const barMax = computed(() => {
  // 4 khoảng, mỗi khoảng là số tròn (1, 2, 3, 5 × 10ⁿ) nhỏ nhất đủ chứa cột cao nhất
  const raw = Math.max(4, maxTotal.value) / 4;
  const pow = Math.pow(10, Math.floor(Math.log10(raw)));
  const step = [1, 2, 3, 5, 10].map((k) => k * pow).find((v) => v >= raw) ?? 10 * pow;
  return step * 4;
});
const barTicks = computed(() => [0, 1, 2, 3, 4].map((i) => (barMax.value / 4) * i));
const barAria = (d: DayRow) => `${ddmm(d.day)}: ${d.total} hội thoại. ` + stackOrder.value.filter((c) => d.byChannel[c.type]).map((c) => `${c.label} ${d.byChannel[c.type]}`).join(', ');

// Đường tỉ lệ AI
const LW = 600, LH = 220, PAD_L = 8, PAD_R = 24, PAD_T = 12, PAD_B = 12;
const n = computed(() => r.value?.byDay.length ?? 0);
const xOf = (i: number) => (n.value <= 1 ? (LW - PAD_R + PAD_L) / 2 : PAD_L + ((LW - PAD_L - PAD_R) * i) / (n.value - 1));
const yOf = (p: number) => PAD_T + (LH - PAD_T - PAD_B) * (1 - p / 100);
const colW = computed(() => (n.value <= 1 ? LW : (LW - PAD_L - PAD_R) / (n.value - 1)));
const ratedIdx = computed(() => (r.value?.byDay ?? []).map((d, i) => (d.aiRate === null ? -1 : i)).filter((i) => i >= 0));
const lastRated = computed(() => (ratedIdx.value.length ? ratedIdx.value[ratedIdx.value.length - 1] : null));
const linePath = computed(() => {
  if (!r.value) return '';
  let d = '';
  let pen = false;
  r.value.byDay.forEach((row, i) => {
    if (row.aiRate === null) { pen = false; return; }
    d += `${pen ? 'L' : 'M'}${xOf(i).toFixed(1)},${yOf(row.aiRate).toFixed(1)} `;
    pen = true;
  });
  return d.trim();
});
const areaPath = computed(() => {
  const idx = ratedIdx.value;
  if (!r.value || idx.length < 2) return '';
  // Vùng chỉ vẽ khi các ngày có số liền nhau (không lấp chỗ trống bằng số bịa)
  if (idx[idx.length - 1] - idx[0] !== idx.length - 1) return '';
  const pts = idx.map((i) => `${xOf(i).toFixed(1)},${yOf(r.value!.byDay[i].aiRate!).toFixed(1)}`);
  return `M${xOf(idx[0]).toFixed(1)},${yOf(0)} L${pts.join(' L')} L${xOf(idx[idx.length - 1]).toFixed(1)},${yOf(0)} Z`;
});
const lineAria = computed(() => (r.value ? `Tỉ lệ AI tự xử lý theo ngày: ${r.value.byDay.map((d) => `${ddmm(d.day)} ${fmtPct(d.aiRate)}`).join(', ')}` : ''));

function vnToday(): string { return new Date(Date.now() + 7 * 3_600_000).toISOString().slice(0, 10); }
function fromFor(days: number): string { return new Date(Date.parse(vnToday()) - (days - 1) * 86_400_000).toISOString().slice(0, 10); }

async function load() {
  error.value = '';
  try {
    const { data } = await api.get('/reports/omni', { params: { from: fromFor(rangeDays.value), to: vnToday() } });
    r.value = data as OmniReport;
  } catch {
    error.value = 'Chưa tải được báo cáo.';
  }
}
function setRange(days: number) { rangeDays.value = days; hoverLine.value = null; load(); }

async function exportExcel() {
  exporting.value = true;
  try {
    const from = fromFor(rangeDays.value);
    const to = vnToday();
    const res = await api.get('/reports/export', { params: { type: 'messages', from, to }, responseType: 'blob' });
    const url = URL.createObjectURL(res.data);
    const a = document.createElement('a');
    a.href = url;
    a.download = `bao-cao-tin-nhan-${from}-${to}.xlsx`;
    a.click();
    URL.revokeObjectURL(url);
  } catch {
    error.value = 'Chưa xuất được tệp Excel.';
  } finally {
    exporting.value = false;
  }
}

load();
</script>

<style scoped>
.rp {
  --viz-1: #257de0; --viz-2: #f47230; --viz-3: #00b894; --viz-4: #f2a600;
  --viz-5: #ee7fac; --viz-6: #008a17; --viz-7: #6a4ce2; --viz-8: #ec4647;
  max-width: 1320px; margin: 0 auto; padding: 8px 4px 24px; color: var(--omni-text);
}
:global(html[data-theme="dark"]) .rp {
  --viz-1: #338ced; --viz-2: #e76624; --viz-3: #00a888; --viz-4: #d28e05;
  --viz-5: #e24d8b; --viz-6: #0aac23; --viz-7: #9887ef; --viz-8: #eb6263;
}
.rp-head { display: flex; align-items: flex-start; justify-content: space-between; gap: 16px; margin-bottom: 18px; flex-wrap: wrap; }
h1 { font-size: 28px; font-weight: 700; margin: 0; letter-spacing: -0.01em; }
.sub { margin: 4px 0 0; color: var(--omni-text-2); font-size: 14px; }
.head-actions { display: flex; gap: 8px; align-items: center; }
.btn { border-radius: var(--omni-radius-btn, 10px); padding: 9px 14px; font-weight: 600; font-size: 14px; border: 1px solid var(--omni-border); background: var(--omni-surface); color: var(--omni-text); cursor: pointer; }
.btn.primary { background: var(--omni-primary); border-color: var(--omni-primary); color: var(--omni-on-primary, #fff); }
.btn:disabled { opacity: .6; cursor: default; }
.menu { background: var(--omni-surface); border: 1px solid var(--omni-border); border-radius: 10px; padding: 4px; box-shadow: 0 8px 24px rgba(15, 23, 42, .12); }
.menu-item { display: block; width: 100%; text-align: left; padding: 8px 12px; border-radius: 8px; background: none; border: 0; color: var(--omni-text); font-size: 14px; cursor: pointer; }
.menu-item:hover, .menu-item.on { background: var(--omni-primary-soft); color: var(--omni-primary); }
.link { background: none; border: 0; color: var(--omni-primary); font-weight: 600; cursor: pointer; padding: 0; }
.admin-link { margin-left: 10px; text-decoration: none; white-space: nowrap; }
.sm { font-size: 13px; }
.muted { color: var(--omni-text-2); }
.err { color: var(--omni-danger, #dc2626); font-size: 14px; }

.kpis { display: grid; grid-template-columns: repeat(4, minmax(0, 1fr)); gap: 16px; margin-bottom: 16px; }
.kpi, .card { background: var(--omni-surface); border: 1px solid var(--omni-border); border-radius: var(--omni-radius-card, 12px); }
.kpi { padding: 16px 18px; }
.kpi-top { display: flex; justify-content: space-between; align-items: center; color: var(--omni-text-2); font-size: 13px; }
.kpi-top .ai { color: var(--omni-ai, #7c3aed); }
.kpi-val { font-size: 34px; font-weight: 700; margin-top: 6px; line-height: 1.1; font-variant-numeric: tabular-nums; }
.kpi-sub { color: var(--omni-text-3); font-size: 12px; margin-top: 4px; }

.grid2 { display: grid; grid-template-columns: minmax(0, 1.35fr) minmax(0, 1fr); gap: 16px; }
.card { padding: 16px 18px; min-width: 0; }
.card-head { display: flex; justify-content: space-between; align-items: baseline; gap: 8px; margin-bottom: 12px; }
h2 { font-size: 16px; font-weight: 700; margin: 0; }
.empty { color: var(--omni-text-2); font-size: 13px; margin: 8px 0 0; }

/* Cột chồng */
.bars { display: grid; grid-template-columns: 40px 1fr; height: 230px; }
.y-axis { position: relative; margin-bottom: 22px; }
.y-axis span { position: absolute; right: 8px; transform: translateY(50%); font-size: 11px; color: var(--omni-text-3); font-variant-numeric: tabular-nums; }
.plot { position: relative; display: flex; align-items: flex-end; gap: 8px; padding-bottom: 22px; }
.grid-line { position: absolute; left: 0; right: 0; border-top: 1px solid var(--omni-border); margin-bottom: 22px; }
.col { position: relative; flex: 1; height: 100%; display: flex; flex-direction: column; justify-content: flex-end; align-items: center; outline: none; z-index: 1; }
.stack { width: min(44px, 70%); display: flex; flex-direction: column-reverse; gap: 2px; min-height: 0; }
.stack i { display: block; min-height: 2px; }
.stack i:last-child { border-radius: 4px 4px 0 0; }
.col:hover .stack, .col:focus-visible .stack { filter: brightness(1.06); }
.col:focus-visible .stack { outline: 2px solid var(--omni-primary); outline-offset: 2px; }
.x { position: absolute; bottom: -20px; font-size: 11px; color: var(--omni-text-3); }
.legend { display: flex; flex-wrap: wrap; gap: 6px 14px; list-style: none; padding: 0; margin: 12px 0 0; font-size: 12px; color: var(--omni-text-2); }
.legend li { display: flex; align-items: center; gap: 6px; }
.legend i, .tip-row i { width: 10px; height: 10px; border-radius: 3px; display: inline-block; }

.tip { position: absolute; bottom: calc(100% - 20px); left: 50%; transform: translateX(-50%); z-index: 5; background: var(--omni-surface); border: 1px solid var(--omni-border); border-radius: 10px; padding: 8px 10px; box-shadow: 0 8px 24px rgba(15, 23, 42, .16); font-size: 12px; white-space: nowrap; display: flex; flex-direction: column; gap: 3px; pointer-events: none; }
.tip-row { display: flex; align-items: center; gap: 6px; color: var(--omni-text-2); }
.tip-row em { font-style: normal; margin-left: auto; padding-left: 12px; color: var(--omni-text); font-weight: 600; font-variant-numeric: tabular-nums; }

/* Đường */
.line-wrap { position: relative; padding: 0 0 22px 40px; }
.line { width: 100%; height: 220px; display: block; overflow: visible; }
.gl { stroke: var(--omni-border); stroke-width: 1; vector-effect: non-scaling-stroke; }
.area { fill: var(--viz-7); opacity: .12; }
.ln { fill: none; stroke: var(--viz-7); stroke-width: 2; vector-effect: non-scaling-stroke; stroke-linejoin: round; stroke-linecap: round; }
.dot { fill: var(--viz-7); stroke: var(--omni-surface); stroke-width: 2; vector-effect: non-scaling-stroke; }
.cross { stroke: var(--omni-text-3); stroke-width: 1; stroke-dasharray: 3 3; vector-effect: non-scaling-stroke; }
.y-lab span { position: absolute; left: 0; transform: translateY(-50%); font-size: 11px; color: var(--omni-text-3); }
.y-lab span, .x-lab span { font-variant-numeric: tabular-nums; }
.x-lab span { position: absolute; bottom: 0; transform: translateX(-50%); font-size: 11px; color: var(--omni-text-3); margin-left: 40px; }
.y-lab, .x-lab { position: absolute; inset: 0 0 22px 0; pointer-events: none; }
.x-lab { inset: auto 0 0 0; height: 16px; right: 0; width: calc(100% - 40px); }
.end-lab { position: absolute; transform: translate(-50%, -150%); margin-left: 20px; font-size: 12px; font-weight: 700; color: var(--omni-text); pointer-events: none; }
.line-tip { bottom: auto; top: 0; margin-left: 20px; }
.trend { display: flex; align-items: center; gap: 6px; font-size: 13px; color: var(--omni-ai, #7c3aed); margin: 6px 0 0; }
.trend.muted { color: var(--omni-text-2); }

/* Bảng */
.tbl { width: 100%; border-collapse: collapse; font-size: 14px; font-variant-numeric: tabular-nums; }
.tbl th { text-align: left; font-weight: 600; color: var(--omni-text-2); font-size: 13px; padding: 8px 10px; border-bottom: 1px solid var(--omni-border); }
.tbl td { padding: 10px; border-bottom: 1px solid var(--omni-border); }
.tbl tr:last-child td { border-bottom: 0; }

/* Lý do */
.reasons { list-style: none; padding: 0; margin: 4px 0 0; display: flex; flex-direction: column; gap: 14px; }
.reasons li { display: grid; grid-template-columns: minmax(120px, 34%) 1fr 32px; align-items: center; gap: 12px; font-size: 13px; }
.rl { color: var(--omni-text-2); overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.rb { height: 8px; border-radius: 4px; background: var(--omni-surface-2); overflow: hidden; }
.rb i { display: block; height: 100%; border-radius: 4px; background: var(--omni-primary); }
.rv { text-align: right; font-variant-numeric: tabular-nums; }

.how { margin-top: 16px; font-size: 13px; color: var(--omni-text-2); }
.how summary { cursor: pointer; font-weight: 600; }
.how ul { margin: 8px 0 0; padding-left: 18px; display: flex; flex-direction: column; gap: 4px; }

@media (max-width: 1100px) { .grid2 { grid-template-columns: 1fr; } }
@media (max-width: 760px) { .kpis { grid-template-columns: repeat(2, minmax(0, 1fr)); } .kpi-val { font-size: 26px; } }
</style>
