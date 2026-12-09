<!-- TAKI OmniChat · Lô 9 (09/12/2026): Tổng quan quản trị (/admin, chỉ chủ và quản trị).
     Số lấy từ GET /admin/overview (ngày giờ VN). Hàng cảnh báo đầu trang = việc cần chủ để ý ngay; bấm để tới chỗ xử lý.
     Biểu đồ vẽ bằng CSS theo chế độ sáng/tối; màu kênh dùng chung bảng màu đã kiểm của trang Báo cáo. -->
<template>
  <div class="ad">
    <header class="ad-head">
      <div>
        <h1>Tổng quan quản trị</h1>
        <p class="sub">
          Toàn bộ hoạt động {{ rangeDays }} ngày gần nhất<template v-if="o"> · cập nhật {{ hhmm(o.generatedAt) }}</template>
        </p>
      </div>
      <div class="head-actions">
        <div class="seg" role="group" aria-label="Khoảng ngày">
          <button v-for="n in RANGES" :key="n" type="button" :class="{ on: n === rangeDays }" :aria-pressed="n === rangeDays" @click="setRange(n)">{{ n }} ngày</button>
        </div>
        <router-link class="btn" to="/ban-tin">Bản tin</router-link>
        <button type="button" class="btn" :disabled="loading" @click="load">{{ loading ? 'Đang tải…' : 'Làm mới' }}</button>
      </div>
    </header>

    <p v-if="error" class="err" role="alert">{{ error }} <button class="link" @click="load">Thử lại</button></p>

    <!-- Cảnh báo -->
    <section v-if="o" class="alerts" aria-label="Việc cần để ý">
      <component
        :is="a.to ? 'router-link' : 'div'"
        v-for="(a, i) in o.alerts"
        :key="i"
        :to="a.to"
        class="alert"
        :class="a.level"
      >
        <span class="dot" aria-hidden="true"></span>
        <span class="alert-text">{{ a.text }}</span>
        <span v-if="a.to" class="go" aria-hidden="true">›</span>
      </component>
    </section>

    <!-- 4 số chính -->
    <section class="kpis" aria-label="Số chính">
      <div class="kpi">
        <div class="kpi-top"><span>Tin khách gửi tới</span></div>
        <div class="kpi-val">{{ o ? fmtInt(inboundTotal) : '…' }}</div>
        <div class="kpi-sub">{{ o ? `${fmtInt(o.customers.newTotal)} khách mới` : '' }}</div>
      </div>
      <div class="kpi">
        <div class="kpi-top"><span>AI tự gửi</span></div>
        <div class="kpi-val">{{ o ? fmtPct(o.ai.autoSentPct) : '…' }}</div>
        <div class="kpi-sub">{{ o ? `${fmtInt(o.ai.autoSent)} / ${fmtInt(o.ai.runs)} lượt AI trả lời khách` : '' }}</div>
      </div>
      <div class="kpi">
        <div class="kpi-top"><span>Chi phí AI</span></div>
        <div class="kpi-val">{{ o ? fmtUsd(o.cost.totalUsd) : '…' }}</div>
        <div class="kpi-sub">{{ o ? `hôm nay ${fmtUsd(o.cost.todayUsd)}${o.cost.dailyBudgetUsd != null ? ` / trần ${fmtUsd(o.cost.dailyBudgetUsd)}` : ''}` : '' }}</div>
      </div>
      <div class="kpi">
        <div class="kpi-top"><span>Việc chuyển người đang mở</span></div>
        <div class="kpi-val" :class="{ bad: (o?.team.overdue ?? 0) > 0 }">{{ o ? fmtInt(o.team.open) : '…' }}</div>
        <div class="kpi-sub">{{ o ? `${o.team.overdue} quá hạn · ${o.team.unassigned} chưa giao ai` : '' }}</div>
      </div>
    </section>

    <div v-if="o" class="grid">
      <!-- 1. Sức khoẻ kênh -->
      <section class="card span2" aria-labelledby="t-kenh">
        <div class="card-head"><h2 id="t-kenh">Sức khoẻ kênh</h2><router-link class="link sm" to="/settings/channels/overview">Kênh kết nối ›</router-link></div>
        <div class="tbl-wrap">
          <table v-if="o.channels.length" class="tbl">
            <thead><tr><th>Kênh</th><th>Trạng thái</th><th class="num">Tin vào</th><th class="num">Tin ra</th><th class="num">Gửi lỗi</th></tr></thead>
            <tbody>
              <tr v-for="c in o.channels" :key="c.id">
                <td><span class="ch-dot" :style="{ background: colorOf(c.type) }" aria-hidden="true"></span>{{ c.name }} <span class="muted sm">{{ c.label }}</span></td>
                <td><span class="chip" :class="c.status">{{ c.statusLabel }}</span></td>
                <td class="num">{{ fmtInt(c.inbound) }}</td>
                <td class="num">{{ fmtInt(c.outbound) }}</td>
                <td class="num" :class="{ bad: c.failed > 0 }">{{ fmtInt(c.failed) }}</td>
              </tr>
            </tbody>
          </table>
          <p v-else class="empty">Chưa kết nối kênh nào.</p>
        </div>
      </section>

      <!-- 2. Chất lượng AI -->
      <section class="card" aria-labelledby="t-ai">
        <div class="card-head"><h2 id="t-ai">Chất lượng AI</h2><router-link class="link sm" to="/settings/crm/ai">Cài đặt AI ›</router-link></div>
        <dl class="stats">
          <div><dt>Lượt AI trả lời khách</dt><dd>{{ fmtInt(o.ai.runs) }}</dd></div>
          <div><dt>AI tự gửi</dt><dd>{{ fmtInt(o.ai.autoSent) }}</dd></div>
          <div><dt>Nhân viên duyệt nháp</dt><dd>{{ fmtInt(o.ai.staffApproved) }}</dd></div>
          <div><dt>Nháp bị bỏ</dt><dd>{{ fmtInt(o.ai.rejected) }}</dd></div>
          <div><dt>Bị chốt chặn</dt><dd>{{ fmtInt(o.ai.blocked) }}</dd></div>
          <div><dt>Chuyển cho người</dt><dd>{{ fmtInt(o.ai.handoffsInRange) }}</dd></div>
        </dl>
        <h3>AI suýt nói sai, đã bị chặn</h3>
        <ul v-if="o.ai.guardHits.length" class="hbars">
          <li v-for="g in o.ai.guardHits" :key="g.rule">
            <span class="hl" :title="g.label">{{ g.label }}</span>
            <span class="hb" aria-hidden="true"><i class="danger" :style="{ width: `${(g.count / o.ai.guardHits[0].count) * 100}%` }"></i></span>
            <b class="hv">{{ g.count }}</b>
          </li>
        </ul>
        <p v-else class="empty">Không có lần chặn nào.</p>
      </section>

      <!-- 3. Chi phí AI -->
      <section class="card" aria-labelledby="t-cost">
        <div class="card-head"><h2 id="t-cost">Chi phí AI</h2><span class="muted sm">{{ fmtUsd(o.cost.totalUsd) }} · {{ rangeDays }} ngày</span></div>
        <div v-if="o.cost.dailyBudgetUsd != null" class="meter-row">
          <span class="sm">Hôm nay {{ fmtUsd(o.cost.todayUsd) }} / trần {{ fmtUsd(o.cost.dailyBudgetUsd) }}</span>
          <span class="meter" role="meter" :aria-valuenow="o.cost.todayPct ?? 0" aria-valuemin="0" aria-valuemax="100" :aria-label="`Đã dùng ${o.cost.todayPct ?? 0}% trần ngày`">
            <i :class="meterClass" :style="{ width: `${Math.min(100, o.cost.todayPct ?? 0)}%` }"></i>
          </span>
          <b class="sm">{{ o.cost.todayPct ?? 0 }}%</b>
        </div>
        <div class="cbars" role="img" :aria-label="costLabel">
          <div v-for="d in o.cost.byDay" :key="d.day" class="cbar" :title="`${ddmm(d.day)}: trả lời khách ${fmtUsd(d.reply)}, trợ lý ${fmtUsd(d.assistant)}, chạy bóng ${fmtUsd(d.shadow)}`">
            <div class="stack" :style="{ height: `${costMax ? ((d.reply + d.assistant + d.shadow) / costMax) * 100 : 0}%` }">
              <i class="k-shadow" :style="{ flexGrow: share(d, 'shadow') }"></i>
              <i class="k-assistant" :style="{ flexGrow: share(d, 'assistant') }"></i>
              <i class="k-reply" :style="{ flexGrow: share(d, 'reply') }"></i>
            </div>
            <span class="x">{{ ddmm(d.day) }}</span>
          </div>
        </div>
        <ul class="legend">
          <li><span class="sw k-reply"></span>Trả lời khách {{ fmtUsd(o.cost.byKind.reply) }}</li>
          <li><span class="sw k-assistant"></span>Trợ lý nội bộ {{ fmtUsd(o.cost.byKind.assistant) }}</li>
          <li><span class="sw k-shadow"></span>Chạy bóng {{ fmtUsd(o.cost.byKind.shadow) }}</li>
        </ul>
        <p v-if="o.cost.perReplyUsd != null" class="muted sm note">Trung bình {{ fmtUsd(o.cost.perReplyUsd) }} mỗi lượt AI trả lời khách.</p>
      </section>

      <!-- 4. Đội ngũ -->
      <section class="card" aria-labelledby="t-team">
        <div class="card-head"><h2 id="t-team">Đội ngũ</h2><span class="muted sm">việc mở tính tới lúc này</span></div>
        <div class="tbl-wrap">
          <table v-if="o.team.staff.length" class="tbl">
            <thead><tr><th>Nhân viên</th><th class="num">Đang mở</th><th class="num">Quá hạn</th><th class="num">Đã trả lời</th></tr></thead>
            <tbody>
              <tr v-for="s in o.team.staff" :key="s.userId">
                <td>{{ s.name }}</td>
                <td class="num">{{ s.open }}</td>
                <td class="num" :class="{ bad: s.overdue > 0 }">{{ s.overdue }}</td>
                <td class="num">{{ s.handled }}</td>
              </tr>
            </tbody>
          </table>
          <p v-else class="empty">Chưa có nhân viên nào trả lời khách trong khoảng này.</p>
        </div>
        <p class="muted sm note">"Đã trả lời" là số hội thoại người đó gửi ít nhất một tin.</p>
      </section>

      <!-- 5. Khách và đơn -->
      <section class="card" aria-labelledby="t-cus">
        <div class="card-head"><h2 id="t-cus">Khách và đơn</h2><router-link class="link sm" to="/contacts">Khách hàng ›</router-link></div>
        <dl class="stats three">
          <div><dt>Khách mới</dt><dd>{{ fmtInt(o.customers.newTotal) }}</dd></div>
          <div><dt>Đơn chốt từ chat</dt><dd>{{ fmtInt(o.customers.orders) }}</dd></div>
          <div><dt>Khách bực chưa xong</dt><dd :class="{ bad: o.customers.angryOpen > 0 }">{{ fmtInt(o.customers.angryOpen) }}</dd></div>
        </dl>
        <h3>Khách mới theo kênh</h3>
        <ul v-if="o.customers.newByChannel.length" class="hbars">
          <li v-for="c in o.customers.newByChannel" :key="c.channel">
            <span class="hl">{{ c.label }}</span>
            <span class="hb" aria-hidden="true"><i :style="{ width: `${(c.count / o.customers.newByChannel[0].count) * 100}%`, background: colorOf(c.channel) }"></i></span>
            <b class="hv">{{ c.count }}</b>
          </li>
        </ul>
        <p v-else class="empty">Chưa có khách mới.</p>
      </section>

      <!-- 6. Vòng học -->
      <section class="card" aria-labelledby="t-learn">
        <div class="card-head"><h2 id="t-learn">Vòng học của AI</h2><router-link class="link sm" to="/reports">Chi tiết ›</router-link></div>
        <dl class="stats three">
          <div><dt>Gửi nguyên văn</dt><dd>{{ fmtPct(o.learning.rates.verbatimPct) }}</dd></div>
          <div><dt>Phải sửa</dt><dd>{{ fmtPct(o.learning.rates.editedPct) }}</dd></div>
          <div><dt>Bị bỏ</dt><dd>{{ fmtPct(o.learning.rates.dismissedPct) }}</dd></div>
        </dl>
        <h3>Tỉ lệ gửi nguyên văn theo ngày</h3>
        <div class="tbars" role="img" :aria-label="trendLabel">
          <div v-for="t in o.learning.trend" :key="t.day" class="tbar" :title="t.reviewed ? `${ddmm(t.day)}: ${t.verbatimPct}% trên ${t.reviewed} nháp` : `${ddmm(t.day)}: chưa có nháp nào được xử lý`">
            <span class="tv">{{ t.verbatimPct == null ? '' : `${Math.round(t.verbatimPct)}%` }}</span>
            <div class="tcol"><i v-if="t.verbatimPct != null" :style="{ height: `${Math.max(2, t.verbatimPct)}%` }"></i></div>
            <span class="x">{{ ddmm(t.day) }}</span>
          </div>
        </div>
        <p class="muted sm note">
          {{ o.learning.counts.reviewed }} nháp đã xử lý · {{ o.learning.counts.flagged }} lần báo sai<template v-if="o.learning.topDismissReason"> · bỏ nhiều nhất vì "{{ o.learning.topDismissReason.label }}"</template>.
          Đường này đi lên nghĩa là AI đang viết đúng ý người hơn.
        </p>
      </section>

      <!-- 7. Nhật ký não -->
      <section class="card" aria-labelledby="t-log">
        <div class="card-head"><h2 id="t-log">Nhật ký thay đổi não AI</h2></div>
        <ol v-if="o.brainLog.length" class="log">
          <li v-for="(l, i) in o.brainLog" :key="i">
            <span class="log-when">{{ when(l.at) }}</span>
            <span class="log-text">{{ l.text }}</span>
            <span class="muted sm">{{ l.who ?? 'Hệ thống' }}</span>
          </li>
        </ol>
        <p v-else class="empty">Chưa có thay đổi nào.</p>
      </section>
    </div>

    <details class="how">
      <summary>Cách tính các số trên</summary>
      <ul>
        <li><b>Lượt AI trả lời khách</b>: mỗi lần não AI xử lý một tin khách. Không tính chạy bóng và trợ lý nội bộ.</li>
        <li><b>Bị chốt chặn</b>: AI viết ra nhưng bị chặn không cho gửi (giá sai, số không có trong tài liệu, đường dẫn lạ, cụm từ cấm…).</li>
        <li><b>Chi phí AI</b>: tiền gọi model ghi trên từng lượt, gồm cả chạy bóng và trợ lý nội bộ vì đều tốn tiền.</li>
        <li><b>Việc đang mở, quá hạn</b>: tính tới lúc tải trang, không theo khoảng ngày. Quá hạn là chưa ai nhận khi đã hết hạn nhận việc.</li>
        <li><b>Khách mới</b>: khách có lần liên hệ đầu tiên trong khoảng ngày, xếp vào kênh của hội thoại đầu tiên.</li>
        <li><b>Vòng học</b>: xem cách tính ở trang Báo cáo, mục "Nháp AI".</li>
      </ul>
    </details>
  </div>
</template>

<script setup lang="ts">
import { computed, ref } from 'vue';
import { api } from '@/api';

interface Overview {
  range: { from: string; to: string; days: number };
  generatedAt: string;
  alerts: Array<{ level: 'danger' | 'warning' | 'info' | 'ok'; text: string; to?: string }>;
  channels: Array<{ id: string; type: string; label: string; name: string; status: string; statusLabel: string; inbound: number; outbound: number; failed: number }>;
  ai: { runs: number; autoSent: number; autoSentPct: number | null; staffApproved: number; rejected: number; blocked: number; handoff: number; handoffsInRange: number; guardHits: Array<{ rule: string; label: string; count: number }> };
  cost: { totalUsd: number; byKind: { reply: number; assistant: number; shadow: number }; byDay: Array<{ day: string; reply: number; assistant: number; shadow: number }>; todayUsd: number; dailyBudgetUsd: number | null; todayPct: number | null; perReplyUsd: number | null };
  team: { open: number; unassigned: number; overdue: number; staff: Array<{ userId: string; name: string; open: number; overdue: number; handled: number }> };
  customers: { newTotal: number; newByChannel: Array<{ channel: string; label: string; count: number }>; orders: number; angryOpen: number };
  learning: {
    counts: { reviewed: number; flagged: number };
    rates: { verbatimPct: number | null; editedPct: number | null; dismissedPct: number | null };
    topDismissReason: { label: string; count: number } | null;
    trend: Array<{ day: string; reviewed: number; verbatimPct: number | null }>;
  };
  brainLog: Array<{ at: string; who: string | null; text: string; kind: string }>;
}

const RANGES = [7, 14, 30] as const;
const rangeDays = ref<number>(7);
const o = ref<Overview | null>(null);
const error = ref('');
const loading = ref(false);

function vnToday(): string { return new Date(Date.now() + 7 * 3_600_000).toISOString().slice(0, 10); }
function fromFor(days: number): string { return new Date(Date.parse(vnToday()) - (days - 1) * 86_400_000).toISOString().slice(0, 10); }

async function load() {
  loading.value = true;
  error.value = '';
  try {
    const { data } = await api.get('/admin/overview', { params: { from: fromFor(rangeDays.value), to: vnToday() } });
    o.value = data as Overview;
  } catch {
    error.value = 'Chưa tải được bảng quản trị.';
  } finally {
    loading.value = false;
  }
}
function setRange(n: number) { rangeDays.value = n; void load(); }
void load();

const SLOT: Record<string, number> = { zalo_personal: 1, zalo_oa: 1, shopee: 2, tiktok_shop: 3, webchat: 4, instagram: 5, telegram: 6, messenger: 7 };
const colorOf = (type: string) => `var(--viz-${SLOT[type] ?? 8})`;

const inboundTotal = computed(() => (o.value?.channels ?? []).reduce((a, c) => a + c.inbound, 0));
const costMax = computed(() => Math.max(0, ...(o.value?.cost.byDay ?? []).map((d) => d.reply + d.assistant + d.shadow)));
const meterClass = computed(() => {
  const p = o.value?.cost.todayPct ?? 0;
  return p >= 100 ? 'danger' : p >= 80 ? 'warning' : 'ok';
});
/** Phần của từng loại trong cột (0..100). flex-grow tổng < 1 thì trình duyệt chỉ chia một phần chỗ trống → phải chuẩn hoá. */
function share(d: { reply: number; assistant: number; shadow: number }, k: 'reply' | 'assistant' | 'shadow') {
  const t = d.reply + d.assistant + d.shadow;
  return t > 0 ? (d[k] / t) * 100 : 0;
}
const costLabel = computed(() => (o.value?.cost.byDay ?? []).map((d) => `${ddmm(d.day)} ${fmtUsd(d.reply + d.assistant + d.shadow)}`).join(', '));
const trendLabel = computed(() => (o.value?.learning.trend ?? []).map((t) => `${ddmm(t.day)} ${t.verbatimPct == null ? 'chưa có' : `${t.verbatimPct}%`}`).join(', '));

const nf = new Intl.NumberFormat('vi-VN');
function fmtInt(n: number) { return nf.format(n); }
function fmtPct(n: number | null) { return n == null ? '—' : `${nf.format(n)}%`; }
function fmtUsd(n: number) {
  if (n === 0) return '$0';
  return n < 0.01 ? `$${n.toFixed(4)}` : `$${n.toFixed(2)}`;
}
function ddmm(ymd: string) { return `${ymd.slice(8, 10)}/${ymd.slice(5, 7)}`; }
function hhmm(iso: string) { return new Date(iso).toLocaleTimeString('vi-VN', { timeZone: 'Asia/Ho_Chi_Minh', hour: '2-digit', minute: '2-digit' }); }
function when(iso: string) {
  return new Date(iso).toLocaleString('vi-VN', { timeZone: 'Asia/Ho_Chi_Minh', hour: '2-digit', minute: '2-digit', day: '2-digit', month: '2-digit' });
}
</script>

<style scoped>
.ad {
  --viz-1: #257de0; --viz-2: #f47230; --viz-3: #00b894; --viz-4: #f2a600;
  --viz-5: #ee7fac; --viz-6: #008a17; --viz-7: #6a4ce2; --viz-8: #ec4647;
  max-width: 1320px; margin: 0 auto; padding: 8px 4px 24px; color: var(--omni-text);
}
:global(html[data-theme="dark"]) .ad {
  --viz-1: #338ced; --viz-2: #e76624; --viz-3: #00a888; --viz-4: #d28e05;
  --viz-5: #e24d8b; --viz-6: #0aac23; --viz-7: #9887ef; --viz-8: #eb6263;
}
.ad-head { display: flex; align-items: flex-start; justify-content: space-between; gap: 16px; margin-bottom: 16px; flex-wrap: wrap; }
h1 { font-size: 28px; font-weight: 700; margin: 0; letter-spacing: -0.01em; }
h2 { font-size: 16px; font-weight: 700; margin: 0; }
h3 { font-size: 13px; font-weight: 600; color: var(--omni-text-2); margin: 16px 0 10px; }
.sub { margin: 4px 0 0; color: var(--omni-text-2); font-size: 14px; }
.head-actions { display: flex; gap: 8px; align-items: center; flex-wrap: wrap; }
.seg { display: inline-flex; padding: 3px; border: 1px solid var(--omni-border); border-radius: 10px; background: var(--omni-surface-2); }
.seg button { border: 0; background: transparent; padding: 6px 12px; border-radius: 8px; font: inherit; font-size: 13px; font-weight: 500; color: var(--omni-text-2); cursor: pointer; }
.seg button.on { background: var(--omni-surface); color: var(--omni-text); font-weight: 600; box-shadow: var(--omni-shadow-1); }
.btn { text-decoration: none; border-radius: var(--omni-radius-btn, 10px); padding: 8px 14px; font-weight: 600; font-size: 14px; border: 1px solid var(--omni-border); background: var(--omni-surface); color: var(--omni-text); cursor: pointer; }
.btn:disabled { opacity: .6; cursor: default; }
.link { background: none; border: 0; color: var(--omni-primary); font-weight: 600; cursor: pointer; padding: 0; text-decoration: none; }
.sm { font-size: 13px; }
.muted { color: var(--omni-text-2); }
.err { color: var(--omni-danger); font-size: 14px; }
.bad { color: var(--omni-danger) !important; }
.empty { color: var(--omni-text-2); font-size: 13px; margin: 8px 0 0; }
.note { margin: 10px 0 0; }

/* Cảnh báo */
.alerts { display: flex; flex-direction: column; gap: 8px; margin-bottom: 16px; }
.alert { display: flex; align-items: center; gap: 10px; padding: 10px 14px; border-radius: 10px; border: 1px solid var(--omni-border); background: var(--omni-surface); color: var(--omni-text); text-decoration: none; font-size: 14px; }
a.alert:hover { border-color: var(--omni-primary); }
.alert .dot { width: 8px; height: 8px; border-radius: 50%; flex-shrink: 0; background: var(--omni-text-3); }
.alert.danger { background: var(--omni-danger-soft); border-color: transparent; }
.alert.danger .dot { background: var(--omni-danger); }
.alert.warning { background: var(--omni-warning-soft); border-color: transparent; }
.alert.warning .dot { background: var(--omni-warning); }
.alert.info .dot { background: var(--omni-info); }
.alert.ok { background: var(--omni-success-soft); border-color: transparent; }
.alert.ok .dot { background: var(--omni-success); }
.alert-text { flex: 1; min-width: 0; }
.go { color: var(--omni-text-2); font-size: 18px; line-height: 1; }

/* Số chính */
.kpis { display: grid; grid-template-columns: repeat(4, minmax(0, 1fr)); gap: 16px; margin-bottom: 16px; }
.kpi, .card { background: var(--omni-surface); border: 1px solid var(--omni-border); border-radius: var(--omni-radius-card, 12px); }
.kpi { padding: 16px 18px; min-width: 0; }
.kpi-top { color: var(--omni-text-2); font-size: 13px; }
.kpi-val { font-size: 32px; font-weight: 700; margin-top: 6px; line-height: 1.1; font-variant-numeric: tabular-nums; }
.kpi-sub { color: var(--omni-text-3); font-size: 12px; margin-top: 4px; }

.grid { display: grid; grid-template-columns: repeat(2, minmax(0, 1fr)); gap: 16px; }
.span2 { grid-column: 1 / -1; }
.card { padding: 16px 18px; min-width: 0; }
.card-head { display: flex; justify-content: space-between; align-items: baseline; gap: 8px; margin-bottom: 12px; }

/* Bảng */
.tbl-wrap { overflow-x: auto; }
.tbl { width: 100%; border-collapse: collapse; font-size: 14px; font-variant-numeric: tabular-nums; }
.tbl th { text-align: left; font-weight: 600; color: var(--omni-text-2); font-size: 13px; padding: 8px 10px; border-bottom: 1px solid var(--omni-border); white-space: nowrap; }
.tbl td { padding: 10px; border-bottom: 1px solid var(--omni-border); }
.tbl tr:last-child td { border-bottom: 0; }
.tbl .num { text-align: right; }
.ch-dot { display: inline-block; width: 8px; height: 8px; border-radius: 50%; margin-right: 8px; vertical-align: 1px; }
.chip { font-size: 12px; font-weight: 600; padding: 2px 8px; border-radius: 6px; background: var(--omni-surface-2); white-space: nowrap; }
.chip.active { background: var(--omni-success-soft); color: var(--omni-success); }
.chip.paused { background: var(--omni-warning-soft); color: var(--omni-text); }
.chip.disconnected { background: var(--omni-danger-soft); color: var(--omni-danger); }

/* Ô số nhỏ */
.stats { display: grid; grid-template-columns: repeat(3, minmax(0, 1fr)); gap: 10px; margin: 0; }
.stats div { padding: 10px 12px; border: 1px solid var(--omni-border); border-radius: 10px; min-width: 0; }
.stats dt { font-size: 12px; color: var(--omni-text-2); }
.stats dd { margin: 2px 0 0; font-size: 20px; font-weight: 700; font-variant-numeric: tabular-nums; }

/* Thanh ngang */
.hbars { list-style: none; padding: 0; margin: 0; display: flex; flex-direction: column; gap: 10px; }
.hbars li { display: grid; grid-template-columns: minmax(110px, 38%) 1fr 32px; align-items: center; gap: 12px; font-size: 13px; }
.hl { overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.hb { height: 8px; border-radius: 4px; background: var(--omni-surface-2); overflow: hidden; }
.hb i { display: block; height: 100%; border-radius: 4px; background: var(--omni-primary); }
.hb i.danger { background: var(--omni-danger); }
.hv { text-align: right; font-variant-numeric: tabular-nums; }

/* Chi phí */
.meter-row { display: grid; grid-template-columns: auto 1fr auto; align-items: center; gap: 10px; margin-bottom: 14px; }
.meter { height: 8px; border-radius: 4px; background: var(--omni-surface-2); overflow: hidden; }
.meter i { display: block; height: 100%; border-radius: 4px; }
.meter i.ok { background: var(--omni-success); }
.meter i.warning { background: var(--omni-warning); }
.meter i.danger { background: var(--omni-danger); }
.cbars { display: flex; align-items: stretch; gap: 6px; height: 140px; }
.cbar { flex: 1; display: flex; flex-direction: column; justify-content: flex-end; min-width: 0; }
.cbar .stack { display: flex; flex-direction: column; border-radius: 4px 4px 0 0; overflow: hidden; min-height: 0; }
.cbar .stack i { display: block; min-height: 0; flex-basis: 0; }
.k-reply { background: var(--viz-7); }
.k-assistant { background: var(--viz-1); }
.k-shadow { background: var(--viz-4); }
.x { display: block; text-align: center; font-size: 11px; color: var(--omni-text-3); margin-top: 6px; white-space: nowrap; }
.legend { list-style: none; padding: 0; margin: 12px 0 0; display: flex; flex-wrap: wrap; gap: 6px 16px; font-size: 13px; }
.sw { display: inline-block; width: 10px; height: 10px; border-radius: 3px; margin-right: 6px; vertical-align: -1px; }

/* Vòng học */
.tbars { display: flex; gap: 6px; height: 130px; }
.tbar { flex: 1; display: flex; flex-direction: column; min-width: 0; }
.tv { font-size: 11px; text-align: center; color: var(--omni-text-2); height: 16px; font-variant-numeric: tabular-nums; }
.tcol { flex: 1; display: flex; align-items: flex-end; background: var(--omni-surface-2); border-radius: 4px; overflow: hidden; }
.tcol i { display: block; width: 100%; background: var(--omni-success); border-radius: 4px 4px 0 0; }

/* Nhật ký */
.log { list-style: none; padding: 0; margin: 0; display: flex; flex-direction: column; }
.log li { display: grid; grid-template-columns: 92px 1fr auto; gap: 10px; padding: 8px 0; border-bottom: 1px solid var(--omni-border); font-size: 13px; align-items: baseline; }
.log li:last-child { border-bottom: 0; }
.log-when { color: var(--omni-text-3); font-variant-numeric: tabular-nums; }
.log-text { min-width: 0; word-break: break-word; }

.how { margin-top: 16px; font-size: 13px; color: var(--omni-text-2); }
.how summary { cursor: pointer; font-weight: 600; }
.how ul { margin: 8px 0 0; padding-left: 18px; display: flex; flex-direction: column; gap: 4px; }

@media (max-width: 1100px) {
  .grid { grid-template-columns: minmax(0, 1fr); }
}
@media (max-width: 760px) {
  .kpis { grid-template-columns: repeat(2, minmax(0, 1fr)); gap: 10px; }
  .kpi-val { font-size: 24px; }
  .stats { grid-template-columns: repeat(2, minmax(0, 1fr)); }
  .stats.three { grid-template-columns: repeat(3, minmax(0, 1fr)); }
  .stats dd { font-size: 17px; }
  h1 { font-size: 22px; }
  .log li { grid-template-columns: 80px 1fr; }
  .log li .muted { grid-column: 2; }
}
</style>
