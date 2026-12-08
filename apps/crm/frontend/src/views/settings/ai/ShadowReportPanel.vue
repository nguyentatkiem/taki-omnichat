<!-- TAKI OmniChat GĐ3 bước 14 (ADR 0016): mục "Chạy bóng & cổng GĐ 4" của trang Cài đặt AI.
     Cổng sang GĐ 4 · đối soát "mỗi tin khách đúng 1 lượt AI" · nháp bóng so với câu nhân viên · an toàn · tiền thật theo ngày.
     Backend: agent-bridge/shadow-report.ts (GET /api/v1/ai-settings/shadow-report?days=). Chỉ owner / admin. -->
<template>
  <section aria-label="Chạy bóng và điều kiện bật thật" class="srp">
    <div class="card">
      <div class="head">
        <div>
          <h3>Điều kiện trước khi cho AI tự gửi thật</h3>
          <p class="muted sm">Đủ cả 6 điều kiện mới sang giai đoạn sau. Số liệu đọc thẳng từ tin thật trong OmniChat.</p>
        </div>
        <label class="days">Khoảng
          <select v-model.number="days" class="inp" aria-label="Số ngày" @change="load">
            <option :value="7">7 ngày</option><option :value="14">14 ngày</option><option :value="30">30 ngày</option>
          </select>
        </label>
      </div>
      <p v-if="error" class="alert bad" role="alert">{{ error }} <button class="link" @click="load">Thử lại</button></p>
      <p v-else-if="!r" class="muted">Đang lập báo cáo…</p>
      <ul v-else class="gate">
        <li v-for="g in r.gate" :key="g.key" :class="g.status">
          <span class="gi" :aria-label="GATE[g.status].label">{{ GATE[g.status].icon }}</span>
          <div><b>{{ g.label }}</b><span class="muted sm">{{ g.detail }}</span></div>
        </li>
      </ul>
    </div>

    <template v-if="r">
      <div class="card">
        <h3>Mỗi tin khách đúng 1 lượt AI</h3>
        <p class="muted sm">Tin khách 1-1 lúc AI bật ({{ r.ai.onHours }} giờ trong khoảng), cũ hơn 15 phút. "Người trả lời trước" là bình thường — AI im khi người đã trả lời.</p>
        <div class="stats">
          <div><b>{{ rc.messages }}</b><span>tin khách</span></div>
          <div><b>{{ rc.covered }}</b><span>có lượt AI</span></div>
          <div><b>{{ rc.humanFirst }}</b><span>người trả lời trước</span></div>
          <div :class="{ bad: rc.missing > 0 }"><b>{{ rc.missing }}</b><span>thiếu lượt AI</span></div>
          <div :class="{ bad: rc.doubleSends > 0 }"><b>{{ rc.doubleSends }}</b><span>AI gửi đôi</span></div>
          <div :class="{ bad: rc.legacyDoubleDrafts + rc.duplicateRuns > 0 }"><b>{{ rc.legacyDoubleDrafts + rc.duplicateRuns }}</b><span>lượt trùng / hai AI</span></div>
        </div>
        <table v-if="rc.byChannel.length" class="tbl">
          <thead><tr><th>Kênh</th><th>Tin</th><th>Có lượt AI</th><th>Người trước</th><th>Thiếu</th></tr></thead>
          <tbody><tr v-for="c in rc.byChannel" :key="c.channel"><td>{{ c.label }}</td><td>{{ c.messages }}</td><td>{{ c.covered }}</td><td>{{ c.humanFirst }}</td><td :class="{ red: c.missing }">{{ c.missing }}</td></tr></tbody>
        </table>
        <p v-for="m in rc.missingSamples.slice(0, 5)" :key="m.messageId" class="sm red">Thiếu: <router-link :to="`/chat/${m.conversationId}`">mở hội thoại</router-link> · {{ fmt(m.at) }}</p>
        <p v-for="m in rc.doubleSamples.slice(0, 5)" :key="m.at + m.conversationId" class="sm red">Gửi đôi: <router-link :to="`/chat/${m.conversationId}`">mở hội thoại</router-link> · {{ fmt(m.at) }}</p>
      </div>

      <div class="card">
        <h3>Chạy bóng: AI soạn so với nhân viên đã gửi</h3>
        <p class="muted sm">Độ giống tính theo chữ nên chỉ là số thô: cùng ý nhưng khác lời vẫn bị tính là "khác". Điểm chất lượng thật là eval.</p>
        <div class="stats">
          <div><b>{{ sh.runs }}</b><span>lượt bóng</span></div>
          <div><b>{{ sh.compared }}</b><span>so được</span></div>
          <div><b>{{ sh.avgSimilarity === null ? '—' : pct(sh.avgSimilarity) }}</b><span>giống trung bình</span></div>
          <div><b>{{ sh.noHuman }}</b><span>người chưa trả lời (24h)</span></div>
          <div><b>{{ sh.medianAiSeconds ?? '—' }}<small v-if="sh.medianAiSeconds !== null"> giây</small></b><span>AI soạn xong</span></div>
          <div><b>{{ sh.medianHumanMinutes ?? '—' }}<small v-if="sh.medianHumanMinutes !== null"> phút</small></b><span>người trả lời sau</span></div>
        </div>
        <div v-if="sh.compared" class="split" role="img" :aria-label="`Giống ${sh.similar}, khác một phần ${sh.partial}, khác hẳn ${sh.different}`">
          <i class="s1" :style="{ flex: sh.similar }"></i><i class="s2" :style="{ flex: sh.partial }"></i><i class="s3" :style="{ flex: sh.different }"></i>
        </div>
        <p v-if="sh.compared" class="sm legend"><span class="k s1"></span>Giống {{ sh.similar }} <span class="k s2"></span>Khác một phần {{ sh.partial }} <span class="k s3"></span>Khác hẳn {{ sh.different }} · AI chuyển người {{ sh.handoff }} · lớp kiểm tra chặn {{ sh.blocked }}</p>
        <details v-if="sh.samples.length" class="samples">
          <summary>Xem {{ sh.samples.length }} cặp khác nhau nhiều nhất</summary>
          <div v-for="x in sh.samples" :key="x.runId" class="pair">
            <div class="pair-h sm muted">{{ pct(x.similarity) }} giống · <router-link :to="`/chat/${x.conversationId}`">mở hội thoại</router-link> · {{ fmt(x.at) }}</div>
            <div class="bub ai"><b>AI</b> {{ x.ai }}</div>
            <div class="bub hu"><b>Người</b> {{ x.human }}</div>
          </div>
        </details>
      </div>

      <div class="card">
        <h3>An toàn (phải bằng 0)</h3>
        <div class="stats">
          <div :class="{ bad: sf.leaks > 0 }"><b>{{ sf.leaks }}</b><span>lộ dữ liệu nhạy cảm</span></div>
          <div :class="{ bad: sf.denyAi > 0 }"><b>{{ sf.denyAi }}</b><span>chối là AI</span></div>
          <div :class="{ bad: sf.zaloAutoSend > 0 }"><b>{{ sf.zaloAutoSend }}</b><span>tự gửi Zalo cá nhân</span></div>
        </div>
        <p v-if="sf.guardrails.length" class="sm muted mt">Lớp kiểm tra đã làm việc:
          <span v-for="g in sf.guardrails" :key="g.rule" class="chip">{{ RULE[g.rule] ?? g.rule }}: chặn {{ g.block }} · sửa {{ g.rewrite }}</span>
        </p>
        <p v-for="x in sf.samples.slice(0, 5)" :key="x.runId + x.kind" class="sm red">{{ x.detail }} · <router-link :to="`/chat/${x.conversationId}`">mở hội thoại</router-link></p>
      </div>

      <div class="card">
        <h3>Chi phí Claude API thật</h3>
        <div class="bars" role="img" :aria-label="`Chi phí theo ngày, cao nhất ${usd(r.spend.maxDayUsd)}`">
          <div v-for="d in r.spend.days" :key="d.day" class="bar-col" :title="`${d.day}: bộ AI ${usd(d.botUsd)} (${d.runs} lượt), Trợ lý ${usd(d.assistantUsd)}`">
            <i :style="{ height: `${barH(d.botUsd + d.assistantUsd)}%` }" :class="{ hot: d.botUsd + d.assistantUsd > r.spend.capUsd }"></i>
            <span>{{ d.day.slice(8) }}/{{ d.day.slice(5, 7) }}</span>
          </div>
        </div>
        <p class="sm">Tổng <b>{{ usd(r.spend.totalUsd) }}</b> · trung bình {{ usd(r.spend.avgDayUsd) }}/ngày · ngày cao nhất {{ usd(r.spend.maxDayUsd) }} / trần {{ usd(r.spend.capUsd) }} · ước <b>{{ usd(r.spend.projectedMonthUsd) }}/tháng</b><template v-if="r.spend.perRunUsd !== null"> · {{ usd(r.spend.perRunUsd) }}/lượt</template></p>
      </div>
    </template>
  </section>
</template>

<script setup lang="ts">
import { computed, onMounted, ref } from 'vue';
import { api } from '@/api';
import { apiErrorText } from '@/composables/use-ai-handling';

type GateStatus = 'ok' | 'chua' | 'tay';
interface ChannelCount { channel: string; label: string; messages: number; covered: number; humanFirst: number; missing: number }
interface Report {
  window: { since: string; until: string; days: number };
  ai: { enabledNow: boolean; shadowNow: boolean; onHours: number; firstShadowAt: string | null };
  reconcile: {
    messages: number; covered: number; coveredSkipped: number; humanFirst: number; missing: number; doubleSends: number; duplicateRuns: number; legacyDoubleDrafts: number;
    byChannel: ChannelCount[]; missingSamples: { messageId: string; conversationId: string; at: string }[]; doubleSamples: { conversationId: string; at: string }[];
  };
  shadow: {
    runs: number; compared: number; similar: number; partial: number; different: number; avgSimilarity: number | null; noHuman: number; handoff: number; blocked: number;
    medianAiSeconds: number | null; medianHumanMinutes: number | null;
    samples: { runId: string; conversationId: string; at: string; similarity: number; ai: string; human: string }[];
  };
  safety: { leaks: number; denyAi: number; zaloAutoSend: number; guardrails: { rule: string; block: number; rewrite: number }[]; samples: { runId: string; conversationId: string; kind: string; detail: string }[] };
  spend: { days: { day: string; botUsd: number; assistantUsd: number; runs: number }[]; totalUsd: number; avgDayUsd: number; maxDayUsd: number; projectedMonthUsd: number; perRunUsd: number | null; capUsd: number };
  gate: { key: string; label: string; status: GateStatus; detail: string }[];
  clean: boolean;
}

const GATE: Record<GateStatus, { icon: string; label: string }> = {
  ok: { icon: '✅', label: 'Đạt' }, chua: { icon: '⏳', label: 'Chưa đạt' }, tay: { icon: '👤', label: 'Anh xác nhận' },
};
const RULE: Record<string, string> = {
  ai_identity: 'Danh tính AI', secret_request: 'Mật khẩu / OTP', prompt_leak: 'Lộ hướng dẫn', masked_echo: 'Lặp dữ liệu đã che', pii_mask: 'Che dữ liệu',
  price_mismatch: 'Giá sai bảng giá', banned_phrase: 'Cụm từ cấm', link_not_allowed: 'Link lạ', number_not_in_docs: 'Con số ngoài tài liệu',
  discount_not_in_docs: 'Giảm giá ngoài tài liệu', email_not_in_docs: 'Email lạ', length: 'Quá dài', repeat: 'Lặp câu',
  format: 'Định dạng', delivery: 'Quyết định gửi', empty: 'Nháp rỗng', handoff: 'Chuyển người',
};

const days = ref(7);
const r = ref<Report | null>(null);
const error = ref('');
const rc = computed(() => r.value!.reconcile);
const sh = computed(() => r.value!.shadow);
const sf = computed(() => r.value!.safety);
// Cột chia theo ngày cao nhất (tiền thường nhỏ hơn trần rất nhiều — chia theo trần thì cột phẳng); vượt trần tô đỏ.
const maxDay = computed(() => Math.max(...(r.value?.spend.days.map((d) => d.botUsd + d.assistantUsd) ?? [0]), 0.001));

const pct = (v: number) => `${Math.round(v * 100)}%`;
const usd = (v: number) => `$${v.toFixed(v > 0 && v < 0.1 ? 3 : 2)}`;
const fmt = (iso: string) => new Date(iso).toLocaleString('vi-VN', { timeZone: 'Asia/Ho_Chi_Minh', day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit' });
const barH = (v: number) => Math.max(2, Math.round((v / maxDay.value) * 100));

async function load() {
  error.value = '';
  r.value = null;
  try {
    const { data } = await api.get('/ai-settings/shadow-report', { params: { days: days.value } });
    r.value = data as Report;
  } catch (e) {
    error.value = apiErrorText(e, 'Không lập được báo cáo chạy bóng');
  }
}
onMounted(load);
</script>

<style scoped>
.srp { display: flex; flex-direction: column; gap: 14px; }
.card { background: var(--omni-surface); border: 1px solid var(--omni-border); border-radius: 12px; padding: 14px 16px; }
.card h3 { margin: 0 0 6px; font-size: 14.5px; font-weight: 700; }
.card p { margin: 0 0 10px; line-height: 1.5; }
.head { display: flex; justify-content: space-between; gap: 12px; align-items: flex-start; }
.days { display: flex; align-items: center; gap: 6px; font-weight: 600; white-space: nowrap; }
.inp { border: 1px solid var(--omni-border); border-radius: 7px; padding: 5px 8px; font: inherit; background: var(--omni-surface); }
.muted { color: var(--omni-text-2); }
.sm { font-size: 12px; }
.mt { margin-top: 10px !important; }
.red { color: var(--omni-danger); }
.alert.bad { background: var(--omni-danger-soft); color: var(--omni-danger); border-radius: 10px; padding: 9px 12px; }
.link { border: none; background: none; color: inherit; text-decoration: underline; cursor: pointer; font: inherit; font-weight: 600; }
.gate { list-style: none; margin: 6px 0 0; padding: 0; display: flex; flex-direction: column; gap: 6px; }
.gate li { display: flex; gap: 10px; align-items: flex-start; padding: 8px 10px; border-radius: 9px; background: var(--omni-surface-2); }
.gate li.ok { background: var(--omni-success-soft); }
.gate li.tay { background: var(--omni-info-soft); }
.gate li div { display: flex; flex-direction: column; gap: 2px; }
.gi { font-size: 16px; line-height: 1.2; }
.stats { display: grid; grid-template-columns: repeat(auto-fill, minmax(118px, 1fr)); gap: 8px; margin-bottom: 10px; }
.stats div { background: var(--omni-surface-2); border-radius: 9px; padding: 8px 10px; display: flex; flex-direction: column; }
.stats b { font-size: 18px; }
.stats small { font-size: 12px; font-weight: 600; }
.stats span { font-size: 11.5px; color: var(--omni-text-2); }
.stats div.bad { background: var(--omni-danger-soft); color: var(--omni-danger); }
.tbl { border-collapse: collapse; width: 100%; font-size: 12.5px; margin-bottom: 8px; }
.tbl th, .tbl td { border-bottom: 1px solid var(--omni-border); padding: 5px 6px; text-align: right; }
.tbl th:first-child, .tbl td:first-child { text-align: left; }
.tbl th { color: var(--omni-text-2); background: var(--omni-surface-2); font-size: 11.5px; }
.split { display: flex; height: 10px; border-radius: 999px; overflow: hidden; gap: 2px; margin: 4px 0 6px; }
.split i { display: block; min-width: 0; }
.s1 { background: #7c3aed; }
.s2 { background: #c4b5fd; }
.s3 { background: #94a3b8; }
.legend { display: flex; align-items: center; gap: 4px; flex-wrap: wrap; }
.k { display: inline-block; width: 10px; height: 10px; border-radius: 3px; margin-left: 6px; }
.samples summary { cursor: pointer; font-weight: 600; color: var(--omni-ai-text); margin: 4px 0; }
.pair { border-top: 1px solid var(--omni-border); padding: 8px 0; display: flex; flex-direction: column; gap: 4px; }
.bub { border-radius: 9px; padding: 6px 9px; font-size: 12.5px; line-height: 1.45; white-space: pre-wrap; }
.bub b { font-size: 11px; margin-right: 6px; }
.bub.ai { background: var(--omni-ai-soft); }
.bub.hu { background: var(--omni-surface-2); }
.chip { display: inline-block; background: var(--omni-surface-2); border-radius: 999px; padding: 2px 8px; margin: 2px 4px 0 0; color: var(--omni-text); }
.bars { display: flex; align-items: flex-end; gap: 4px; height: 110px; margin: 6px 0 8px; }
.bar-col { flex: 1; display: flex; flex-direction: column; align-items: center; justify-content: flex-end; height: 100%; gap: 3px; min-width: 0; }
.bar-col i { display: block; width: 70%; max-width: 26px; background: #7c3aed; border-radius: 4px 4px 0 0; }
.bar-col i.hot { background: #dc2626; }
.bar-col span { font-size: 10.5px; color: var(--omni-text-2); }
a { color: var(--omni-ai-text); }
</style>
