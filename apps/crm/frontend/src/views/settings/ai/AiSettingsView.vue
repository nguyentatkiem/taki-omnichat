<!-- TAKI OmniChat GĐ3 bước 11 (12/2026): trang "Cài đặt AI" (Cài đặt → CRM Config), theo ảnh B5. Chỉ owner/admin.
     Mức tự chủ theo kênh × ý định (chỉ mức 0 "Gợi ý" và mức 1 "Tự gửi có điều kiện" — GĐ3 không có mức 2),
     ngưỡng tự tin, giờ hoạt động & chuyển người, danh sách cấm, chất lượng (eval gần nhất) và chi tiêu hôm nay / tháng này.
     Bật tự gửi: chỉ chủ tài khoản, kênh phải qua eval ≥ 85% (≤ 30 ngày) + chạy bóng ≥ 7 ngày / 10 lượt. Zalo cá nhân luôn chỉ nháp.
     Backend: agent-bridge/ai-settings.ts. ADR 0013.
     Bước 13 (ADR 0015): mỗi nick Zalo chọn AI soạn nháp 1-1 (AI cũ / bộ AI mới); "Chất lượng" có số lần hai AI cùng soạn.
     Bước 14 (ADR 0016): mục "Chạy bóng & cổng GĐ 4" — ShadowReportPanel.vue. -->
<template>
  <div class="ais">
    <header class="ais-head">
      <div>
        <h2 class="ais-title"><span class="spark" aria-hidden="true">✦</span> Cài đặt AI</h2>
        <p class="ais-desc">Quyết định AI được làm gì trên từng kênh. Mặc định AI chỉ soạn nháp, người duyệt rồi mới gửi.</p>
      </div>
      <div v-if="data" class="ais-switches">
        <label class="sw" :class="{ on: data.settings.enabled }">
          <input type="checkbox" :checked="data.settings.enabled" :disabled="savingGeneral" @change="toggle('enabled', $event.target as HTMLInputElement)" />
          <span class="sw-dot" aria-hidden="true"></span> Bật AI
        </label>
        <label class="sw" :class="{ on: data.settings.shadowMode }">
          <input type="checkbox" :checked="data.settings.shadowMode" :disabled="savingGeneral" @change="toggle('shadowMode', $event.target as HTMLInputElement)" />
          <span class="sw-dot" aria-hidden="true"></span> Chạy bóng
        </label>
      </div>
    </header>

    <div v-if="error" class="alert bad" role="alert">{{ error }} <button class="link" @click="load">Thử lại</button></div>
    <p v-if="loading && !data" class="muted">Đang tải…</p>

    <div v-if="data" class="ais-body">
      <nav class="ais-nav" aria-label="Mục cài đặt AI">
        <button v-for="s in SECTIONS" :key="s.id" class="nav-item" :class="{ on: section === s.id }" :aria-current="section === s.id ? 'page' : undefined" @click="section = s.id">
          <span aria-hidden="true">{{ s.icon }}</span> {{ s.label }}
        </button>
      </nav>

      <main class="ais-main">
        <!-- ── Mức tự chủ ── -->
        <section v-if="section === 'autonomy'" aria-label="Mức tự chủ">
          <div v-if="data.settings.shadowMode" class="alert info">
            Đang <b>chạy bóng</b>: AI chỉ chạy thử ở nền, không hiện nháp và không gửi gì. Tắt “Chạy bóng” để AI bắt đầu soạn nháp cho nhân viên.
          </div>
          <div class="levels">
            <div class="level" :class="{ cur: !anyAuto }">
              <div class="lv-n">Mức 0</div>
              <div class="lv-t">Gợi ý</div>
              <p>AI soạn nháp, nhân viên duyệt rồi mới gửi. Mặc định cho mọi kênh mới.</p>
            </div>
            <div class="level" :class="{ cur: anyAuto }">
              <div class="lv-n">Mức 1</div>
              <div class="lv-t">Tự gửi có điều kiện</div>
              <p>AI tự gửi khi độ tự tin ≥ {{ pct(threshold) }}, qua mọi kiểm tra và chỉ với ý định bạn bật. Còn lại vẫn ra nháp.</p>
            </div>
            <div class="level off" aria-disabled="true">
              <div class="lv-n">Mức 2</div>
              <div class="lv-t">Tự gửi hoàn toàn</div>
              <p>Chưa có ở giai đoạn này — luôn cần người ở các ca khó.</p>
            </div>
          </div>

          <div class="card">
            <div class="card-head">
              <h3>Quyền tự gửi theo kênh</h3>
              <span class="muted sm">
                Bật “Tự gửi” cần: eval ≥ {{ pct(a.gates.evalPass) }} trong {{ a.gates.evalMaxAgeDays }} ngày · chạy bóng ≥ {{ a.gates.shadowMinDays }} ngày và {{ a.gates.shadowMinRuns }} lượt trên kênh đó.
                <template v-if="!a.canEnable"> Chỉ chủ tài khoản được bật; bạn có thể tắt.</template>
              </span>
            </div>
            <div class="grid-wrap">
              <table class="grid">
                <thead>
                  <tr>
                    <th class="ch-col">Kênh</th>
                    <th v-for="i in a.intents" :key="i.intent">{{ i.label }}</th>
                    <th v-for="l in a.locked" :key="l.intent" class="locked" :title="l.reason">{{ l.label }} 🔒</th>
                  </tr>
                </thead>
                <tbody>
                  <tr v-for="ch in a.channels" :key="ch.id">
                    <th class="ch-col" scope="row">
                      <div class="ch-name">{{ ch.displayName || ch.label }}</div>
                      <div class="ch-sub">
                        {{ ch.label }} · bóng {{ ch.shadow.days }} ngày / {{ ch.shadow.runs }} lượt
                        <span v-if="!ch.canEnable" class="blk" :title="ch.blockers.join(' · ')">· chưa đủ điều kiện ⓘ</span>
                      </div>
                    </th>
                    <td v-for="i in a.intents" :key="i.intent">
                      <select
                        class="cell" :class="{ auto: cells[ch.id]?.[i.intent], dirty: isDirty(ch.id, i.intent) }"
                        :value="cells[ch.id]?.[i.intent] ? 'auto' : 'suggest'"
                        :disabled="!a.canEdit || (!cells[ch.id]?.[i.intent] && !canTurnOn(ch))"
                        :title="!cells[ch.id]?.[i.intent] && !canTurnOn(ch) ? turnOnBlockers(ch) : ''"
                        :aria-label="`${ch.displayName || ch.label} — ${i.label}`"
                        @change="setCell(ch.id, i.intent, ($event.target as HTMLSelectElement).value === 'auto')"
                      >
                        <option value="suggest">Gợi ý</option>
                        <option value="auto" :disabled="!canTurnOn(ch)">Có điều kiện</option>
                      </select>
                    </td>
                    <td v-for="l in a.locked" :key="l.intent" class="locked"><span class="lock-cell">Chuyển người</span></td>
                  </tr>
                  <tr v-if="a.zaloPersonal.count" class="zalo">
                    <th class="ch-col" scope="row">
                      <div class="ch-name">Zalo cá nhân ({{ a.zaloPersonal.count }} nick)</div>
                      <div class="ch-sub">{{ a.zaloPersonal.note }}</div>
                    </th>
                    <td :colspan="a.intents.length + a.locked.length"><span class="lock-cell">🔒 Chỉ soạn nháp</span></td>
                  </tr>
                  <tr v-if="!a.channels.length && !a.zaloPersonal.count">
                    <td :colspan="a.intents.length + a.locked.length + 1" class="empty">Chưa có kênh nào. Kết nối kênh ở Cài đặt → Kênh kết nối.</td>
                  </tr>
                </tbody>
              </table>
            </div>
          </div>

          <div v-if="a.zaloPersonal.accounts.length" class="card">
            <div class="card-head">
              <h3>Nháp Zalo 1-1: AI nào soạn</h3>
              <span class="muted sm">
                Mỗi tin khách chỉ một AI soạn nháp. Chọn “AI mới” thì AI cũ của ZL CRM ngừng soạn cho nick đó, và Agentic AI thôi đọc nick đó.
                AI mới chỉ nhận khi đã bật AI và tắt chạy bóng; trước đó AI cũ vẫn soạn, AI mới chạy bóng để đo. Zalo cá nhân luôn chỉ nháp.
              </span>
            </div>
            <table class="grid zalo-own">
              <thead><tr><th class="ch-col">Nick Zalo</th><th>Chọn</th><th>Đang soạn nháp</th></tr></thead>
              <tbody>
                <tr v-for="z in a.zaloPersonal.accounts" :key="z.id">
                  <th class="ch-col" scope="row"><div class="ch-name">{{ z.displayName || 'Nick Zalo' }}</div><div v-if="z.status !== 'active'" class="ch-sub">Nick đang không hoạt động</div></th>
                  <td>
                    <select class="cell" :class="{ auto: z.omnichat }" :value="z.omnichat ? 'omnichat' : 'legacy'" :disabled="!a.canEdit || savingZalo === z.id"
                      :aria-label="`AI soạn nháp cho ${z.displayName || 'nick Zalo'}`" @change="setZaloOwner(z, ($event.target as HTMLSelectElement))">
                      <option value="legacy">AI cũ (ZL CRM)</option>
                      <option value="omnichat">AI mới</option>
                    </select>
                  </td>
                  <td>
                    <span class="own" :class="z.owner">{{ z.owner === 'omnichat' ? 'AI mới' : 'AI cũ' }}</span>
                    <span v-if="z.omnichat && z.owner === 'legacy'" class="muted sm"> · chờ bật AI và tắt chạy bóng</span>
                  </td>
                </tr>
              </tbody>
            </table>
          </div>

          <div class="card">
            <div class="card-head">
              <h3>Ngưỡng độ tự tin: <span class="big">{{ pct(threshold) }}</span></h3>
              <span class="muted sm">Dưới ngưỡng này AI không tự gửi mà để nháp cho người duyệt. Áp dụng cho mọi kênh.</span>
            </div>
            <input
              v-model.number="threshold" type="range" class="range" :min="a.thresholdMin" :max="a.thresholdMax" step="0.01"
              :disabled="!a.canEdit" aria-label="Ngưỡng độ tự tin"
            />
            <div class="range-scale"><span>{{ pct(a.thresholdMin) }} — dễ tự gửi</span><span>{{ pct(a.thresholdMax) }} — rất chặt</span></div>
          </div>

          <div class="actions">
            <span class="muted sm" v-if="dirtyCount">{{ dirtyCount }} thay đổi chưa lưu</span>
            <span class="grow"></span>
            <button class="btn" :disabled="!dirtyCount || savingAuto" @click="resetAutonomy">Huỷ</button>
            <button class="btn primary" :disabled="!dirtyCount || savingAuto || !a.canEdit" @click="saveAutonomy">{{ savingAuto ? 'Đang lưu…' : 'Lưu thay đổi' }}</button>
          </div>
        </section>

        <!-- ── Kho tri thức ── -->
        <section v-if="section === 'knowledge'" aria-label="Kho tri thức" class="card">
          <h3>Kho tri thức</h3>
          <p>AI chỉ được nói giá, chính sách, thông tin khoá học có trong kho. Điều không có trong kho AI sẽ nói hỏi lại nhân viên.</p>
          <router-link class="btn primary" to="/settings/crm/knowledge">Mở Kho tri thức AI →</router-link>
        </section>

        <!-- ── Giờ hoạt động & chuyển người ── -->
        <section v-if="section === 'hours'" aria-label="Giờ hoạt động và chuyển người" class="card form">
          <h3>Giờ hoạt động & chuyển người</h3>
          <div class="frow">
            <label for="ai-from">AI làm việc từ</label>
            <div class="inline"><input id="ai-from" v-model="general.activeFrom" type="time" class="inp" /> đến <input v-model="general.activeTo" type="time" class="inp" aria-label="AI làm việc đến" /></div>
            <p class="hint">Ngoài giờ này AI không trả lời; tin của khách chờ người. Giờ Việt Nam. Hai giờ bằng nhau (VD 00:00 – 00:00) = cả ngày.</p>
          </div>
          <div class="frow">
            <label for="ai-hold">AI im sau khi người trả lời</label>
            <div class="inline"><input id="ai-hold" v-model.number="general.humanHoldMinutes" type="number" min="0" max="1440" class="inp num" /> phút</div>
            <p class="hint">Nhân viên vừa nhắn thì AI để yên hội thoại trong khoảng này.</p>
          </div>
          <div class="frow">
            <label for="ai-sla">Hạn xử lý việc chuyển người</label>
            <div class="inline"><input id="ai-sla" v-model.number="general.handoffSlaMinutes" type="number" min="1" max="1440" class="inp num" /> phút</div>
          </div>
          <div class="frow">
            <label for="ai-order">Chuyển người khi đơn từ</label>
            <div class="inline"><input id="ai-order" :value="general.handoffOrderVnd ? general.handoffOrderVnd.toLocaleString('vi-VN') : ''" inputmode="numeric" class="inp num" placeholder="Không giới hạn"
              @input="general.handoffOrderVnd = vnd(($event.target as HTMLInputElement).value)" /> đồng</div>
            <p class="hint">Đơn lớn hơn mức này AI luôn chuyển người. Để trống = không áp dụng.</p>
          </div>
          <div class="frow">
            <label for="ai-budget">Trần chi tiêu AI mỗi ngày</label>
            <div class="inline"><input id="ai-budget" v-model.number="general.dailyBudgetUsd" type="number" min="0" max="100" step="0.5" class="inp num" /> USD</div>
            <p class="hint">Hết trần thì AI dừng tới 0 giờ hôm sau; tin chờ người.</p>
          </div>
          <div class="actions"><span class="grow"></span><button class="btn primary" :disabled="savingGeneral" @click="saveGeneral(['activeFrom', 'activeTo', 'humanHoldMinutes', 'handoffSlaMinutes', 'handoffOrderVnd', 'dailyBudgetUsd'])">{{ savingGeneral ? 'Đang lưu…' : 'Lưu' }}</button></div>
        </section>

        <!-- ── Danh sách cấm ── -->
        <section v-if="section === 'banned'" aria-label="Danh sách cấm" class="card form">
          <h3>Danh sách cấm</h3>
          <p>Câu trả lời của AI có cụm từ nào dưới đây sẽ bị chặn, giữ nháp cho người xem. Mỗi dòng một cụm từ (tối đa 200).</p>
          <textarea v-model="bannedText" class="inp area" rows="10" placeholder="VD: cam kết 100%&#10;hoàn tiền ngay" aria-label="Danh sách cụm từ cấm"></textarea>
          <div class="actions"><span class="muted sm">{{ bannedList.length }} cụm từ</span><span class="grow"></span>
            <button class="btn primary" :disabled="savingGeneral" @click="saveGeneral(['bannedPhrases'])">{{ savingGeneral ? 'Đang lưu…' : 'Lưu danh sách' }}</button></div>
        </section>

        <!-- ── Chạy bóng, đối soát, cổng GĐ 4 (bước 14) ── -->
        <ShadowReportPanel v-if="section === 'shadow'" />

        <!-- ── Chất lượng & chi tiêu ── -->
        <section v-if="section === 'quality'" aria-label="Chất lượng và chi tiêu" class="card">
          <h3>AI tuần này (7 ngày, không tính chạy bóng)</h3>
          <div class="stats">
            <div><b>{{ q.week.runs }}</b><span>lượt</span></div>
            <div><b>{{ q.week.sent }}</b><span>tự gửi</span></div>
            <div><b>{{ q.week.approved }}</b><span>người duyệt gửi</span></div>
            <div><b>{{ q.week.rejected }}</b><span>người bỏ nháp</span></div>
            <div><b>{{ q.week.handoff }}</b><span>chuyển người</span></div>
            <div><b>{{ q.week.blocked }}</b><span>bị chặn</span></div>
            <div><b>{{ q.flagged7d }}</b><span>bị báo sai</span></div>
            <div :class="{ bad: q.doubleDrafts7d > 0 }" title="Tin khách được cả AI cũ và AI mới cùng soạn nháp. Phải bằng 0."><b>{{ q.doubleDrafts7d }}</b><span>hai AI cùng soạn</span></div>
          </div>
          <h3 class="mt">Chi tiêu</h3>
          <p>Hôm nay <b>{{ usd(sp.todayUsd) }}</b> / trần {{ usd(sp.capUsd) }} <span class="muted">(Trợ lý cho nhân viên: {{ usd(sp.assistantTodayUsd) }})</span> · Tháng này <b>{{ usd(sp.monthUsd) }}</b></p>
        </section>
      </main>

      <!-- Cột phải: chất lượng + chi tiêu (như B5) -->
      <aside class="ais-side">
        <div class="card ring-card">
          <h3>Chất lượng AI</h3>
          <template v-if="q.eval">
            <div class="ring" :class="{ pass: q.eval.pass }" :style="{ '--p': String(Math.round(q.eval.score * 100)) }" role="img" :aria-label="`Đạt ${pct(q.eval.score)}`">
              <span>{{ pct(q.eval.score) }}<small>đạt</small></span>
            </div>
            <p class="ring-sub">{{ q.eval.passed }}/{{ q.eval.total }} tình huống · {{ fmtDate(q.eval.ranAt) }}</p>
            <p class="ring-sub" :class="q.eval.pass ? 'ok' : 'warn'">{{ q.eval.pass ? `Đạt ngưỡng ${pct(a.gates.evalPass)}` : `Chưa đạt ${pct(a.gates.evalPass)} — chưa bật tự gửi được` }}</p>
          </template>
          <p v-else class="ring-sub">Chưa chạy bộ chấm điểm (eval). Chưa bật tự gửi được.</p>
        </div>
        <div class="card spend">
          <h3>Chi tiêu</h3>
          <div class="sp-row"><span>Hôm nay</span><b>{{ usd(sp.todayUsd) }}</b></div>
          <div class="bar" role="img" :aria-label="`Đã dùng ${Math.round(spendPct)}% trần ngày`"><i :style="{ width: `${spendPct}%` }" :class="{ hot: spendPct >= 80 }"></i></div>
          <div class="sp-row sm muted"><span>Trần ngày</span><span>{{ usd(sp.capUsd) }}</span></div>
          <div class="sp-row"><span>Tháng này</span><b>{{ usd(sp.monthUsd) }}</b></div>
        </div>
      </aside>
    </div>
  </div>
</template>

<script setup lang="ts">
import { computed, onBeforeUnmount, onMounted, reactive, ref } from 'vue';
import { api } from '@/api';
import { apiErrorText, onAiEvent } from '@/composables/use-ai-handling';
import { useToast } from '@/composables/use-toast';
import ShadowReportPanel from './ShadowReportPanel.vue';

interface Channel {
  id: string; type: string; label: string; displayName: string | null; status: string; autonomyLevel: number;
  shadow: { runs: number; days: number; firstAt: string | null; lastAt: string | null; blocked: number; handoff: number };
  cells: Record<string, boolean>; canEnable: boolean; blockers: string[];
}
interface ZaloNick { id: string; displayName: string | null; status: string; omnichat: boolean; owner: 'omnichat' | 'legacy' }
interface Settings {
  enabled: boolean; shadowMode: boolean; activeFrom: string; activeTo: string; humanHoldMinutes: number;
  handoffSlaMinutes: number; handoffOrderVnd: number | null; dailyBudgetUsd: number; bannedPhrases: string[];
}
interface AiSettingsData {
  configured: boolean;
  settings: Settings;
  autonomy: {
    threshold: number; thresholdMin: number; thresholdMax: number;
    intents: { intent: string; label: string }[]; locked: { intent: string; reason: string; label: string }[];
    channels: Channel[];
    zaloPersonal: { count: number; note: string; accounts: ZaloNick[] };
    gates: { evalPass: number; evalMaxAgeDays: number; shadowMinDays: number; shadowMinRuns: number };
    canEnable: boolean; canEdit: boolean;
  };
  quality: {
    eval: { score: number; total: number; passed: number; ranAt: string; pass: boolean } | null;
    week: { runs: number; sent: number; approved: number; rejected: number; drafted: number; handoff: number; blocked: number };
    flagged7d: number;
    doubleDrafts7d: number;
  };
  spend: { day: string; todayUsd: number; assistantTodayUsd: number; monthUsd: number; capUsd: number };
}

const SECTIONS = [
  { id: 'autonomy', icon: '🎚️', label: 'Mức tự chủ' },
  { id: 'knowledge', icon: '📚', label: 'Kho tri thức' },
  { id: 'hours', icon: '🕘', label: 'Giờ hoạt động & chuyển người' },
  { id: 'banned', icon: '⛔', label: 'Danh sách cấm' },
  { id: 'quality', icon: '📈', label: 'Chất lượng & chi tiêu' },
  { id: 'shadow', icon: '🌓', label: 'Chạy bóng & cổng GĐ 4' },
] as const;
type SectionId = (typeof SECTIONS)[number]['id'];

const toast = useToast();
const data = ref<AiSettingsData | null>(null);
const loading = ref(false);
const error = ref('');
const section = ref<SectionId>('autonomy');
const savingAuto = ref(false);
const savingGeneral = ref(false);
const savingZalo = ref<string | null>(null);

const cells = ref<Record<string, Record<string, boolean>>>({});
const threshold = ref(0.85);
const general = reactive({ activeFrom: '08:00', activeTo: '22:00', humanHoldMinutes: 30, handoffSlaMinutes: 15, handoffOrderVnd: null as number | null, dailyBudgetUsd: 5 });
const bannedText = ref('');

const a = computed(() => data.value!.autonomy);
const q = computed(() => data.value!.quality);
const sp = computed(() => data.value!.spend);
const anyAuto = computed(() => Object.values(cells.value).some((r) => Object.values(r).some(Boolean)));
const bannedList = computed(() => [...new Set(bannedText.value.split('\n').map((s) => s.trim()).filter(Boolean))]);
const spendPct = computed(() => (sp.value.capUsd > 0 ? Math.min(100, (sp.value.todayUsd / sp.value.capUsd) * 100) : 0));

const pct = (v: number) => `${Math.round(v * 100)}%`;
const usd = (v: number) => `$${v.toFixed(2)}`;
const fmtDate = (iso: string) => new Date(iso).toLocaleDateString('vi-VN', { timeZone: 'Asia/Ho_Chi_Minh' });
function vnd(v: string): number | null {
  const d = v.replace(/[^\d]/g, '');
  return d ? Math.min(Number(d), 10_000_000_000) : null;
}

function canTurnOn(ch: Channel) { return a.value.canEnable && ch.canEnable; }
function turnOnBlockers(ch: Channel) {
  return [...(a.value.canEnable ? [] : ['Chỉ chủ tài khoản được bật tự gửi']), ...ch.blockers].join(' · ');
}
function serverCell(chId: string, intent: string) {
  return !!data.value?.autonomy.channels.find((c) => c.id === chId)?.cells[intent];
}
function isDirty(chId: string, intent: string) { return !!cells.value[chId]?.[intent] !== serverCell(chId, intent); }
const changedCells = computed(() => {
  const out: { channelAccountId: string; intent: string; autoSend: boolean }[] = [];
  for (const ch of data.value?.autonomy.channels ?? []) {
    for (const i of data.value!.autonomy.intents) {
      if (isDirty(ch.id, i.intent)) out.push({ channelAccountId: ch.id, intent: i.intent, autoSend: !!cells.value[ch.id]?.[i.intent] });
    }
  }
  return out;
});
const thresholdDirty = computed(() => !!data.value && Math.abs(threshold.value - data.value.autonomy.threshold) > 0.001);
const dirtyCount = computed(() => changedCells.value.length + (thresholdDirty.value ? 1 : 0));

function setCell(chId: string, intent: string, on: boolean) {
  cells.value = { ...cells.value, [chId]: { ...(cells.value[chId] ?? {}), [intent]: on } };
}

function apply(d: AiSettingsData) {
  data.value = d;
  cells.value = Object.fromEntries(d.autonomy.channels.map((c) => [c.id, { ...c.cells }]));
  threshold.value = d.autonomy.threshold;
  const s = d.settings;
  Object.assign(general, {
    activeFrom: s.activeFrom, activeTo: s.activeTo, humanHoldMinutes: s.humanHoldMinutes, handoffSlaMinutes: s.handoffSlaMinutes,
    handoffOrderVnd: s.handoffOrderVnd, dailyBudgetUsd: s.dailyBudgetUsd,
  });
  bannedText.value = s.bannedPhrases.join('\n');
}
function resetAutonomy() { if (data.value) { cells.value = Object.fromEntries(data.value.autonomy.channels.map((c) => [c.id, { ...c.cells }])); threshold.value = data.value.autonomy.threshold; } }

async function load() {
  loading.value = true; error.value = '';
  try {
    const { data: d } = await api.get('/ai-settings');
    apply(d as AiSettingsData);
  } catch (err) {
    error.value = apiErrorText(err, 'Không tải được cài đặt AI.');
  } finally { loading.value = false; }
}

async function saveAutonomy() {
  const turningOn = changedCells.value.filter((c) => c.autoSend).length;
  if (turningOn && !window.confirm(`Bật tự gửi cho ${turningOn} ô? AI sẽ tự nhắn khách khi độ tự tin ≥ ${pct(threshold.value)} và qua mọi kiểm tra.`)) return;
  savingAuto.value = true;
  try {
    const body: Record<string, unknown> = {};
    if (changedCells.value.length) body.cells = changedCells.value;
    if (thresholdDirty.value) body.threshold = Math.round(threshold.value * 100) / 100;
    const { data: d } = await api.put('/ai-settings/autonomy', body);
    apply(d as AiSettingsData);
    toast.push('Đã lưu mức tự chủ', 'success');
  } catch (err) {
    toast.push(apiErrorText(err, 'Chưa lưu được mức tự chủ.'), 'error', 4000);
  } finally { savingAuto.value = false; }
}

async function setZaloOwner(z: ZaloNick, box: HTMLSelectElement) {
  const omnichat = box.value === 'omnichat';
  const name = z.displayName || 'nick Zalo';
  const ask = omnichat
    ? `Chuyển nháp 1-1 của ${name} sang AI mới? AI cũ của ZL CRM sẽ ngừng soạn nháp cho nick này. Vẫn chỉ nháp, không tự gửi.`
    : `Trả nháp 1-1 của ${name} về AI cũ? AI mới sẽ chỉ chạy bóng trên nick này.`;
  if (!window.confirm(ask)) { box.value = z.omnichat ? 'omnichat' : 'legacy'; return; }
  savingZalo.value = z.id;
  try {
    const { data: d } = await api.put('/ai-settings/zalo-draft', { channelAccountId: z.id, omnichat });
    apply(d as AiSettingsData);
    toast.push('Đã đổi AI soạn nháp', 'success');
  } catch (err) {
    toast.push(apiErrorText(err, 'Chưa đổi được.'), 'error', 4000);
    box.value = z.omnichat ? 'omnichat' : 'legacy';
  } finally { savingZalo.value = null; }
}

async function saveGeneral(keys: (keyof typeof general | 'bannedPhrases')[]) {
  savingGeneral.value = true;
  try {
    const body: Record<string, unknown> = {};
    for (const k of keys) body[k] = k === 'bannedPhrases' ? bannedList.value : general[k];
    const { data: d } = await api.put('/ai-settings', body);
    apply(d as AiSettingsData);
    toast.push('Đã lưu', 'success');
  } catch (err) {
    toast.push(apiErrorText(err, 'Chưa lưu được.'), 'error', 4000);
  } finally { savingGeneral.value = false; }
}

async function toggle(key: 'enabled' | 'shadowMode', box: HTMLInputElement) {
  const value = box.checked;
  const ask = key === 'enabled'
    ? (value ? 'Bật AI cho tổ chức? (Đang chạy bóng thì AI chỉ chạy thử ở nền.)' : 'Tắt AI? AI sẽ ngừng mọi việc, tin của khách chờ người.')
    : (value ? 'Bật chạy bóng? AI chỉ chạy thử ở nền, không hiện nháp.' : 'Tắt chạy bóng? AI bắt đầu soạn nháp cho nhân viên (và tự gửi ở những ô đã bật).');
  if (!window.confirm(ask)) { box.checked = !value; return; }
  savingGeneral.value = true;
  try {
    const { data: d } = await api.put('/ai-settings', { [key]: value });
    apply(d as AiSettingsData);
    toast.push('Đã lưu', 'success');
  } catch (err) {
    toast.push(apiErrorText(err, 'Chưa lưu được.'), 'error', 4000);
    box.checked = !value;
  } finally { savingGeneral.value = false; }
}

let off: (() => void) | null = null;
onMounted(() => {
  void load();
  // Người khác đổi cài đặt → tải lại nếu mình không đang sửa dở.
  off = onAiEvent((ev) => { if (ev === 'agent:settings' && !dirtyCount.value && !savingAuto.value && !savingGeneral.value) void load(); });
});
onBeforeUnmount(() => off?.());
</script>

<style scoped>
.ais { padding: 20px 24px 32px; font-size: 13.5px; color: #1f2937; max-width: 1320px; }
.ais-head { display: flex; justify-content: space-between; gap: 16px; align-items: flex-start; margin-bottom: 14px; }
.ais-title { margin: 0; font-size: 20px; font-weight: 700; }
.spark { background: linear-gradient(135deg, #7c3aed, #06b6d4); -webkit-background-clip: text; background-clip: text; color: transparent; }
.ais-desc { margin: 4px 0 0; color: #6b7280; }
.ais-switches { display: flex; gap: 10px; }
.sw { display: inline-flex; align-items: center; gap: 8px; padding: 6px 12px; border: 1px solid #e5e7eb; border-radius: 999px; cursor: pointer; font-weight: 600; background: #fff; user-select: none; }
.sw input { position: absolute; opacity: 0; width: 1px; height: 1px; }
.sw-dot { width: 30px; height: 17px; border-radius: 999px; background: #d1d5db; position: relative; transition: background 0.15s; }
.sw-dot::after { content: ''; position: absolute; top: 2px; left: 2px; width: 13px; height: 13px; border-radius: 50%; background: #fff; transition: left 0.15s; }
.sw.on .sw-dot { background: #7c3aed; }
.sw.on .sw-dot::after { left: 15px; }
.sw:focus-within { outline: 2px solid #4f46e5; outline-offset: 2px; }
.ais-body { display: grid; grid-template-columns: 180px minmax(0, 1fr) 230px; gap: 16px; align-items: start; }
.ais-nav { display: flex; flex-direction: column; gap: 2px; position: sticky; top: 12px; }
.nav-item { text-align: left; border: none; background: none; padding: 8px 10px; border-radius: 8px; cursor: pointer; font: inherit; color: #374151; }
.nav-item:hover { background: #f5f3ff; }
.nav-item.on { background: #ede9fe; color: #5b21b6; font-weight: 700; }
.nav-item:focus-visible, .btn:focus-visible, .cell:focus-visible, .range:focus-visible { outline: 2px solid #4f46e5; outline-offset: 2px; }
.ais-main { display: flex; flex-direction: column; gap: 14px; min-width: 0; }
.ais-main > section { display: flex; flex-direction: column; gap: 14px; }
.card { background: #fff; border: 1px solid #e5e7eb; border-radius: 12px; padding: 14px 16px; }
.card h3 { margin: 0 0 6px; font-size: 14.5px; font-weight: 700; }
.card p { margin: 0 0 10px; line-height: 1.5; }
.card-head { display: flex; flex-direction: column; gap: 2px; margin-bottom: 10px; }
.big { color: #6d28d9; }
.muted { color: #6b7280; }
.sm { font-size: 12px; }
.mt { margin-top: 14px !important; }
.levels { display: grid; grid-template-columns: repeat(3, 1fr); gap: 10px; }
.level { border: 1.5px solid #e5e7eb; border-radius: 12px; padding: 12px 14px; background: #fff; }
.level.cur { border-color: #7c3aed; background: #faf5ff; }
.level.off { opacity: 0.5; background: #f9fafb; }
.level p { margin: 4px 0 0; color: #4b5563; font-size: 12.5px; line-height: 1.45; }
.lv-n { font-size: 11px; font-weight: 700; color: #7c3aed; text-transform: uppercase; letter-spacing: 0.3px; }
.lv-t { font-weight: 700; font-size: 14px; margin-top: 2px; }
.grid-wrap { overflow-x: auto; }
.grid { border-collapse: collapse; width: 100%; }
.grid th, .grid td { border-bottom: 1px solid #f1f5f9; padding: 6px 3px; text-align: center; font-size: 12px; }
.grid thead th { font-weight: 700; color: #4b5563; background: #f9fafb; font-size: 11.5px; }
.grid .ch-col { text-align: left; min-width: 150px; padding-left: 6px; position: sticky; left: 0; z-index: 1; background: #fff; box-shadow: 1px 0 0 #f1f5f9; }
.grid thead .ch-col { background: #f9fafb; }
tr.zalo .ch-col { background: #fffbeb; }
.ch-name { font-weight: 700; }
.ch-sub { font-weight: 400; color: #6b7280; font-size: 11.5px; }
.blk { color: #b45309; cursor: help; }
.cell { border: 1px solid #d1d5db; border-radius: 7px; padding: 3px 2px; font: inherit; font-size: 11.5px; background: #fff; width: 92px; }
.cell.auto { border-color: #7c3aed; background: #f5f3ff; color: #5b21b6; font-weight: 600; }
.cell.dirty { box-shadow: 0 0 0 2px rgba(245, 158, 11, 0.35); }
.cell:disabled { background: #f9fafb; color: #9ca3af; cursor: not-allowed; }
.locked { background: #fafafa; }
.lock-cell { font-size: 11.5px; color: #6b7280; }
tr.zalo th, tr.zalo td { background: #fffbeb; }
.empty { color: #6b7280; padding: 16px !important; }
.range { width: 100%; accent-color: #7c3aed; }
.range-scale { display: flex; justify-content: space-between; font-size: 11.5px; color: #6b7280; }
.actions { display: flex; align-items: center; gap: 8px; }
.grow { flex: 1; }
.btn { border: 1px solid #d1d5db; background: #fff; border-radius: 8px; padding: 7px 14px; font: inherit; font-weight: 600; cursor: pointer; color: #374151; text-decoration: none; display: inline-block; }
.btn.primary { border: none; color: #fff; background: linear-gradient(135deg, #7c3aed, #4f46e5); }
.btn:disabled { opacity: 0.5; cursor: default; }
.alert { border-radius: 10px; padding: 9px 12px; }
.alert.bad { background: #fef2f2; color: #b91c1c; margin-bottom: 12px; }
.alert.info { background: #eff6ff; color: #1e40af; }
.link { border: none; background: none; color: inherit; text-decoration: underline; cursor: pointer; font: inherit; font-weight: 600; }
.form .frow { display: grid; grid-template-columns: 220px 1fr; gap: 4px 12px; align-items: center; padding: 8px 0; border-bottom: 1px solid #f3f4f6; }
.form .frow label { font-weight: 600; }
.form .hint { grid-column: 2; margin: 0; font-size: 12px; color: #6b7280; }
.inline { display: flex; align-items: center; gap: 6px; }
.inp { border: 1px solid #d1d5db; border-radius: 7px; padding: 6px 8px; font: inherit; background: #fff; color: inherit; }
.inp.num { width: 130px; text-align: right; }
.inp.area { width: 100%; box-sizing: border-box; font-family: inherit; resize: vertical; }
.inp:focus { outline: none; border-color: #7c3aed; box-shadow: 0 0 0 2px rgba(124, 58, 237, 0.15); }
.stats { display: grid; grid-template-columns: repeat(auto-fill, minmax(110px, 1fr)); gap: 8px; }
.stats div { background: #f9fafb; border-radius: 9px; padding: 8px 10px; display: flex; flex-direction: column; }
.stats b { font-size: 18px; }
.stats span { font-size: 11.5px; color: #6b7280; }
.stats div.bad { background: #fef2f2; color: #b91c1c; }
.zalo-own .cell { width: 130px; }
.own { display: inline-block; padding: 2px 8px; border-radius: 999px; font-size: 11.5px; font-weight: 600; background: #f3f4f6; color: #374151; }
.own.omnichat { background: #ede9fe; color: #5b21b6; }
.ais-side { display: flex; flex-direction: column; gap: 14px; position: sticky; top: 12px; }
.ring-card { text-align: center; }
.ring {
  --p: 0; width: 120px; height: 120px; margin: 6px auto 8px; border-radius: 50%;
  background: conic-gradient(#f59e0b calc(var(--p) * 1%), #f3f4f6 0);
  display: flex; align-items: center; justify-content: center;
}
.ring.pass { background: conic-gradient(#7c3aed calc(var(--p) * 1%), #f3f4f6 0); }
.ring span { width: 92px; height: 92px; border-radius: 50%; background: #fff; display: flex; flex-direction: column; align-items: center; justify-content: center; font-size: 22px; font-weight: 800; }
.ring small { font-size: 11px; font-weight: 600; color: #6b7280; }
.ring-sub { font-size: 12px; color: #6b7280; margin: 2px 0 !important; }
.ring-sub.ok { color: #047857; }
.ring-sub.warn { color: #b45309; }
.sp-row { display: flex; justify-content: space-between; padding: 3px 0; }
.bar { height: 7px; border-radius: 999px; background: #f3f4f6; overflow: hidden; margin: 4px 0; }
.bar i { display: block; height: 100%; background: #7c3aed; border-radius: 999px; }
.bar i.hot { background: #dc2626; }
@media (max-width: 1100px) {
  .ais-body { grid-template-columns: 1fr; }
  .ais-nav { flex-direction: row; flex-wrap: wrap; position: static; }
  .ais-side { position: static; }
  .levels { grid-template-columns: 1fr; }
}
</style>
