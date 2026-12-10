<!-- TAKI OmniChat GĐ3 bước 11 (12/2026): trang "Cài đặt AI" (Cài đặt → CRM Config), theo ảnh B5. Chỉ owner/admin.
     Mức tự chủ theo kênh × ý định (chỉ mức 0 "Gợi ý" và mức 1 "Tự gửi có điều kiện" — GĐ3 không có mức 2),
     ngưỡng tự tin, giờ hoạt động & chuyển người, danh sách cấm, chất lượng (eval gần nhất) và chi tiêu hôm nay / tháng này.
     Bật tự gửi: chỉ chủ tài khoản, kênh phải qua eval ≥ 85% (≤ 30 ngày) + chạy bóng ≥ 7 ngày / 10 lượt. Zalo cá nhân luôn chỉ nháp.
     Backend: agent-bridge/ai-settings.ts. ADR 0013.
     Bước 13 (ADR 0015): mỗi nick Zalo chọn AI soạn nháp 1-1 (AI cũ / bộ AI mới); "Chất lượng" có số lần hai AI cùng soạn.
     Bước 14 (ADR 0016): mục "Chạy bóng & cổng GĐ 4" — ShadowReportPanel.vue. -->
<template>
  <div class="ais">
    <!-- Cột menu riêng của Cài đặt AI (ảnh B5) -->
    <nav class="ais-nav" aria-label="Mục cài đặt AI">
      <h2 class="ais-nav-title"><span class="spark" aria-hidden="true">✦</span> Cài đặt AI</h2>
      <button v-for="s in SECTIONS" :key="s.id" class="nav-item" :class="{ on: section === s.id }" :aria-current="section === s.id ? 'page' : undefined" @click="go(s.id)">
        {{ s.label }}
      </button>
      <div v-if="data" class="ais-switches">
        <label class="sw" :class="{ on: data.settings.enabled }">
          <input type="checkbox" :checked="data.settings.enabled" :disabled="savingGeneral" @change="toggle('enabled', $event.target as HTMLInputElement)" />
          <span class="sw-dot" aria-hidden="true"></span> Bật AI
        </label>
        <label class="sw" :class="{ on: data.settings.shadowMode }" title="AI chỉ chạy thử ở nền để đo, không hiện nháp, không gửi">
          <input type="checkbox" :checked="data.settings.shadowMode" :disabled="savingGeneral" @change="toggle('shadowMode', $event.target as HTMLInputElement)" />
          <span class="sw-dot" aria-hidden="true"></span> Chạy bóng
        </label>
        <label class="sw" :class="{ on: data.settings.customerMemory }" title="AI nhớ điều khách tự kể (ngành, nhu cầu…) để lần sau tư vấn sát hơn">
          <input type="checkbox" :checked="data.settings.customerMemory" :disabled="savingGeneral" @change="toggle('customerMemory', $event.target as HTMLInputElement)" />
          <span class="sw-dot" aria-hidden="true"></span> Nhớ khách
        </label>
      </div>
    </nav>

    <div class="ais-page">
    <header class="ais-head">
      <div>
        <h1 class="ais-title">{{ current.title }}</h1>
        <p class="ais-desc">{{ current.desc }}</p>
      </div>
      <button
        v-if="section === 'autonomy' && data"
        class="btn primary lg"
        :disabled="!dirtyCount || savingAuto || !a.canEdit"
        @click="saveAutonomy"
      >{{ savingAuto ? 'Đang lưu…' : 'Lưu thay đổi' }}</button>
    </header>

    <div v-if="error" class="alert bad" role="alert">{{ error }} <button class="link" @click="load">Thử lại</button></div>
    <p v-if="loading && !data && section !== 'lessons' && section !== 'dna'" class="muted">Đang tải…</p>

    <KnowledgeView v-if="section === 'knowledge'" embedded />
    <LessonsPanel v-if="section === 'lessons'" />
    <DnaPanel v-if="section === 'dna'" />

    <div v-if="data && section !== 'knowledge' && section !== 'lessons' && section !== 'dna'" class="ais-body" :class="{ 'with-side': section === 'autonomy' }">
      <main class="ais-main">
        <!-- ── Mức tự chủ ── -->
        <section v-if="section === 'autonomy'" aria-label="Mức tự chủ">
          <div v-if="data.settings.shadowMode" class="alert info">
            Đang <b>chạy bóng</b>: AI chỉ chạy thử ở nền, không hiện nháp và không gửi gì. Tắt “Chạy bóng” để AI bắt đầu soạn nháp cho nhân viên.
          </div>
          <div class="levels">
            <div class="level" :class="{ cur: !anyAuto }">
              <span class="lv-chip">Gợi ý</span>
              <p>AI soạn nháp, người bấm gửi</p>
            </div>
            <div class="level" :class="{ cur: anyAuto }">
              <span class="lv-chip ai">Tự gửi có điều kiện</span>
              <p>Gửi khi độ tự tin ≥ {{ pct(threshold) }} và qua mọi kiểm tra</p>
            </div>
            <div class="level off" aria-disabled="true" title="Chưa mở ở giai đoạn này: các ca khó luôn cần người">
              <span class="lv-chip ai">Tự gửi hoàn toàn</span>
              <p>Chưa mở · cần chất lượng ≥ 90% và chạy thật ổn định</p>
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
                    <th v-for="i in shownIntents" :key="i.intent">{{ i.label }}</th>
                    <th v-for="l in a.locked" :key="l.intent" class="locked" :title="l.reason">{{ l.label }} 🔒</th>
                  </tr>
                </thead>
                <tbody>
                  <tr v-for="ch in a.channels" :key="ch.id">
                    <th class="ch-col" scope="row">
                      <div class="ch-name"><span class="ch-dot" :style="{ background: dotOf(ch.type) }" aria-hidden="true"></span>{{ ch.label }}</div>
                      <div class="ch-sub" :title="`Chạy bóng ${ch.shadow.days} ngày / ${ch.shadow.runs} lượt`">
                        {{ ch.displayName || '—' }}
                        <span v-if="!ch.canEnable" class="blk" :title="`Chưa bật tự gửi được: ${ch.blockers.join(' · ')}`" :aria-label="`Chưa đủ điều kiện tự gửi: ${ch.blockers.join(' · ')}`">ⓘ</span>
                      </div>
                    </th>
                    <td v-for="i in shownIntents" :key="i.intent">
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
                    <td v-for="l in a.locked" :key="l.intent" class="locked"><span class="lock-cell" :title="l.reason">Người xử lý 🔒</span></td>
                  </tr>
                  <tr v-if="a.zaloPersonal.count" class="zalo">
                    <th class="ch-col" scope="row">
                      <div class="ch-name"><span class="ch-dot" :style="{ background: dotOf('zalo_personal') }" aria-hidden="true"></span>Zalo cá nhân ({{ a.zaloPersonal.count }} nick)</div>
                      <div class="ch-sub">{{ a.zaloPersonal.note }}</div>
                    </th>
                    <td :colspan="shownIntents.length + a.locked.length"><span class="lock-cell">🔒 Chỉ soạn nháp</span></td>
                  </tr>
                  <tr v-if="!a.channels.length && !a.zaloPersonal.count">
                    <td :colspan="shownIntents.length + a.locked.length + 1" class="empty">Chưa có kênh nào. Kết nối kênh ở Cài đặt → Kênh kết nối.</td>
                  </tr>
                </tbody>
              </table>
            </div>
            <button v-if="hiddenIntentCount" type="button" class="more-intents" @click="showAllIntents = !showAllIntents">
              {{ showAllIntents ? 'Thu gọn, chỉ hiện loại câu hỏi chính' : `Hiện thêm ${hiddenIntentCount} loại câu hỏi (Muốn đăng ký, Do dự, Sau bán…)` }}
            </button>
            <div class="thr">
              <div class="thr-top">
                <label for="ai-thr">Ngưỡng độ tự tin: <b>{{ pct(threshold) }}</b></label>
                <span class="muted sm">Dưới ngưỡng này AI để nháp cho người duyệt. Áp dụng cho mọi kênh.</span>
              </div>
              <input
                id="ai-thr" v-model.number="threshold" type="range" class="range" :min="a.thresholdMin" :max="a.thresholdMax" step="0.01"
                :disabled="!a.canEdit" :style="{ '--fill': `${((threshold - a.thresholdMin) / (a.thresholdMax - a.thresholdMin)) * 100}%` }"
              />
              <div class="range-scale"><span>{{ pct(a.thresholdMin) }} · dễ tự gửi</span><span>{{ pct(a.thresholdMax) }} · rất chặt</span></div>
            </div>
            <div v-if="dirtyCount" class="actions">
              <span class="muted sm">{{ dirtyCount }} thay đổi chưa lưu</span>
              <span class="grow"></span>
              <button class="btn" :disabled="savingAuto" @click="resetAutonomy">Huỷ</button>
            </div>
          </div>

          <div v-if="a.zaloPersonal.accounts.length" class="card">
            <div class="card-head">
              <h3>Nháp Zalo 1-1: AI nào soạn</h3>
              <span class="muted sm">
                Mỗi tin khách chỉ một AI soạn nháp. Chọn “AI mới” thì AI cũ ngừng soạn cho nick đó, và Agentic AI thôi đọc nick đó.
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
                      <option value="legacy">AI cũ</option>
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

        <!-- ── Giọng thương hiệu ── -->
        <section v-if="section === 'voice'" aria-label="Giọng thương hiệu" class="card form">
          <h3>AI viết theo giọng nào</h3>
          <p>Mô tả cách xưng hô, độ dài câu, mức trang trọng, cảm xúc. Chỉ là văn phong: giá, ưu đãi, cam kết vẫn chỉ lấy từ Kho tri thức, và các luật an toàn luôn được ưu tiên.</p>
          <textarea v-model="voiceText" class="inp area" rows="8" :maxlength="VOICE_MAX" :placeholder="VOICE_PLACEHOLDER" aria-label="Giọng thương hiệu"></textarea>
          <div class="actions"><span class="muted sm">{{ voiceText.trim().length }}/{{ VOICE_MAX }} ký tự</span><span class="grow"></span>
            <button class="btn" :disabled="savingGeneral || !voiceDirty" @click="voiceText = data?.settings.brandVoice ?? ''">Hoàn tác</button>
            <button class="btn primary" :disabled="savingGeneral || !voiceDirty" @click="saveGeneral(['brandVoice'])">{{ savingGeneral ? 'Đang lưu…' : 'Lưu giọng' }}</button></div>
          <p class="hint">Để trống: AI dùng giọng mặc định (xưng em, gọi anh/chị, ngắn gọn 1 đến 4 câu).</p>
        </section>

        <!-- ── Danh sách cấm ── -->
        <section v-if="section === 'banned'" aria-label="Danh sách cấm" class="card form">
          <h3>Danh sách cấm</h3>
          <p>Câu trả lời của AI có cụm từ nào dưới đây sẽ bị chặn, giữ nháp cho người xem. Mỗi dòng một cụm từ (tối đa 200).</p>
          <textarea v-model="bannedText" class="inp area" rows="10" placeholder="VD: cam kết 100%&#10;hoàn tiền ngay" aria-label="Danh sách cụm từ cấm"></textarea>
          <div class="actions"><span class="muted sm">{{ bannedList.length }} cụm từ</span><span class="grow"></span>
            <button class="btn primary" :disabled="savingGeneral" @click="saveGeneral(['bannedPhrases'])">{{ savingGeneral ? 'Đang lưu…' : 'Lưu danh sách' }}</button></div>
        </section>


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
        <!-- Chạy bóng, đối soát, cổng bật thật (bước 14) -->
        <ShadowReportPanel v-if="section === 'quality'" />
      </main>

      <!-- Cột phải: chất lượng + chi tiêu (như B5) -->
      <aside v-if="section === 'autonomy'" class="ais-side">
        <div class="card ring-card">
          <h3>Chất lượng AI tuần này</h3>
          <template v-if="q.eval">
            <div class="ring" :class="{ pass: q.eval.pass }" :style="{ '--p': String(Math.round(q.eval.score * 100)) }" role="img" :aria-label="`Đạt ${pct(q.eval.score)}`">
              <span>{{ pct(q.eval.score) }}<small>đạt</small></span>
            </div>
            <p class="ring-sub">{{ q.eval.total }} tình huống kiểm thử</p>
            <p class="ring-sub">Lần chạy gần nhất: {{ fmtDate(q.eval.ranAt) }}</p>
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
  </div>
</template>

<script setup lang="ts">
import { computed, onBeforeUnmount, onMounted, reactive, ref, watch } from 'vue';
import { useRoute, useRouter } from 'vue-router';
import { channelMeta } from '@/constants/channels';
import KnowledgeView from '@/views/settings/knowledge/KnowledgeView.vue';
import { api } from '@/api';
import { apiErrorText, onAiEvent } from '@/composables/use-ai-handling';
import { useToast } from '@/composables/use-toast';
import ShadowReportPanel from './ShadowReportPanel.vue';
import LessonsPanel from './LessonsPanel.vue';
import DnaPanel from './DnaPanel.vue';

interface Channel {
  id: string; type: string; label: string; displayName: string | null; status: string; autonomyLevel: number;
  shadow: { runs: number; days: number; firstAt: string | null; lastAt: string | null; blocked: number; handoff: number };
  cells: Record<string, boolean>; canEnable: boolean; blockers: string[];
}
interface ZaloNick { id: string; displayName: string | null; status: string; omnichat: boolean; owner: 'omnichat' | 'legacy' }
interface Settings {
  enabled: boolean; shadowMode: boolean; activeFrom: string; activeTo: string; humanHoldMinutes: number;
  handoffSlaMinutes: number; handoffOrderVnd: number | null; dailyBudgetUsd: number; bannedPhrases: string[];
  brandVoice: string;
  /** Lô 7b: AI nhớ điều khách tự kể. */
  customerMemory: boolean;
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
  { id: 'autonomy', label: 'Mức tự chủ', title: 'Mức tự chủ của AI', desc: 'Chọn mức AI được tự gửi tin cho từng kênh và từng loại câu hỏi.' },
  { id: 'dna', label: 'DNA doanh nghiệp', title: 'DNA doanh nghiệp', desc: 'Doanh nghiệp là ai, bán gì, nói giọng nào, điều gì cấm nói. AI soạn nháp, chủ duyệt từng mục, mỗi lần đổi lưu thành phiên bản mới.' },
  { id: 'knowledge', label: 'Kho tri thức', title: 'Kho tri thức', desc: 'AI chỉ trả lời giá, chính sách, thông tin sản phẩm theo kho này. Điều gì không có trong kho, AI nói sẽ hỏi lại nhân viên.' },
  { id: 'lessons', label: 'Bài học của AI', title: 'Bài học của AI', desc: 'AI học từ những lần nhân viên sửa hoặc bỏ nháp. Chủ hoặc quản trị duyệt bài nào, AI mới dùng bài đó.' },
  { id: 'voice', label: 'Giọng thương hiệu', title: 'Giọng thương hiệu', desc: 'AI trả lời khách bằng giọng của doanh nghiệp, trên mọi kênh.' },
  { id: 'hours', label: 'Giờ hoạt động', title: 'Giờ hoạt động và chuyển người', desc: 'AI làm việc lúc nào, im khi nào, và khi nào phải chuyển cho người.' },
  { id: 'banned', label: 'Danh sách cấm', title: 'Danh sách cấm', desc: 'Cụm từ AI không bao giờ được viết. Câu trả lời có cụm từ này bị chặn, giữ nháp cho người xem.' },
  { id: 'quality', label: 'Chất lượng AI', title: 'Chất lượng AI', desc: 'AI làm được gì tuần này, chi tiêu, và các điều kiện trước khi cho AI tự gửi thật.' },
] as const;
type SectionId = (typeof SECTIONS)[number]['id'];
const SECTION_IDS = SECTIONS.map((x) => x.id) as readonly string[];

const toast = useToast();
const data = ref<AiSettingsData | null>(null);
const loading = ref(false);
const error = ref('');
const route = useRoute();
const router = useRouter();
const section = ref<SectionId>(SECTION_IDS.includes(String(route.query.muc)) ? (route.query.muc as SectionId) : 'autonomy');
const current = computed(() => SECTIONS.find((x) => x.id === section.value)!);
/** Đổi mục: ghi vào ?muc= để tải lại / gửi link vẫn đúng mục. */
function go(id: SectionId) {
  section.value = id;
  void router.replace({ query: { ...route.query, muc: id === 'autonomy' ? undefined : id } });
}
watch(() => route.query.muc, (m) => { if (SECTION_IDS.includes(String(m))) section.value = m as SectionId; else if (!m) section.value = 'autonomy'; });
function dotOf(type: string) {
  const bg = channelMeta(type)?.background ?? 'var(--omni-text-3)';
  return bg;
}
const savingAuto = ref(false);
const savingGeneral = ref(false);
const savingZalo = ref<string | null>(null);

const cells = ref<Record<string, Record<string, boolean>>>({});
const threshold = ref(0.85);
const general = reactive({ activeFrom: '08:00', activeTo: '22:00', humanHoldMinutes: 30, handoffSlaMinutes: 15, handoffOrderVnd: null as number | null, dailyBudgetUsd: 5 });
const bannedText = ref('');
const voiceText = ref('');
const VOICE_MAX = 2000;
const VOICE_PLACEHOLDER = 'VD: Xưng em, gọi khách là anh/chị.\nCâu ngắn, 1 đến 3 câu, thân thiện nhưng lịch sự.\nKhông dùng từ lóng, tối đa 1 biểu tượng cảm xúc.';
const voiceDirty = computed(() => voiceText.value.trim() !== (data.value?.settings.brandVoice ?? ''));

const a = computed(() => data.value!.autonomy);
/** Ảnh B5: mặc định 4 loại câu hỏi chính; ô đang bật ở loại khác vẫn hiện để không giấu quyền tự gửi. */
const MAIN_INTENTS = ['hoi_gia', 'tu_van', 'dat_lich', 'chot_don'];
const showAllIntents = ref(false);
const isMainOrOn = (intent: string) => MAIN_INTENTS.includes(intent) || Object.values(cells.value).some((r) => r[intent]);
const shownIntents = computed(() => a.value.intents.filter((i) => showAllIntents.value || isMainOrOn(i.intent)));
/** Số cột bị gom khi thu gọn (0 = không cần nút). */
const hiddenIntentCount = computed(() => a.value.intents.filter((i) => !isMainOrOn(i.intent)).length);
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
  voiceText.value = s.brandVoice ?? '';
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

async function saveGeneral(keys: (keyof typeof general | 'bannedPhrases' | 'brandVoice')[]) {
  savingGeneral.value = true;
  try {
    const body: Record<string, unknown> = {};
    for (const k of keys) body[k] = k === 'bannedPhrases' ? bannedList.value : k === 'brandVoice' ? voiceText.value.trim() : general[k];
    const { data: d } = await api.put('/ai-settings', body);
    apply(d as AiSettingsData);
    toast.push('Đã lưu', 'success');
  } catch (err) {
    toast.push(apiErrorText(err, 'Chưa lưu được.'), 'error', 4000);
  } finally { savingGeneral.value = false; }
}

async function toggle(key: 'enabled' | 'shadowMode' | 'customerMemory', box: HTMLInputElement) {
  const value = box.checked;
  const ask = key === 'customerMemory'
    ? (value ? 'Bật nhớ khách? AI ghi lại điều khách tự kể (ngành, nhu cầu…) để lần sau tư vấn sát hơn. Nhân viên xem và xoá được trong Hồ sơ khách.' : 'Tắt nhớ khách? AI không ghi thêm và không dùng những gì đã nhớ (dữ liệu cũ vẫn giữ, xoá được trong Hồ sơ khách).')
    : key === 'enabled'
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
/* Ảnh B5: cột menu riêng 240px + nội dung; mọi màu qua biến omni (có bản tối) */
.ais { display: grid; grid-template-columns: 240px minmax(0, 1fr); min-height: calc(100vh - var(--omni-topbar-h)); font-size: 13.5px; color: var(--omni-text); }
.ais-nav {
  background: var(--omni-surface); border-right: 1px solid var(--omni-border);
  padding: 22px 14px; display: flex; flex-direction: column; gap: 4px;
  position: sticky; top: var(--omni-topbar-h); height: calc(100vh - var(--omni-topbar-h)); box-sizing: border-box;
}
.ais-nav-title { font-size: 18px; font-weight: 700; margin: 0 0 14px 8px; }
.spark { background: var(--omni-ai-gradient); -webkit-background-clip: text; background-clip: text; color: transparent; }
.nav-item { text-align: left; border: none; background: none; padding: 10px 12px; border-radius: 10px; cursor: pointer; font: inherit; font-size: 14px; color: var(--omni-text); }
.nav-item:hover { background: var(--omni-surface-2); }
.nav-item.on { background: var(--omni-primary-soft); color: var(--omni-primary); font-weight: 600; }
.ais-switches { margin-top: auto; display: flex; flex-direction: column; gap: 8px; padding-top: 14px; border-top: 1px solid var(--omni-border); }
.sw { display: inline-flex; align-items: center; gap: 10px; padding: 8px 10px; border-radius: 10px; cursor: pointer; font-weight: 600; user-select: none; position: relative; }
.sw:hover { background: var(--omni-surface-2); }
.sw input { position: absolute; opacity: 0; width: 1px; height: 1px; }
.sw-dot { width: 32px; height: 18px; border-radius: 999px; background: var(--omni-border); position: relative; transition: background 0.15s; flex-shrink: 0; }
.sw-dot::after { content: ''; position: absolute; top: 2px; left: 2px; width: 14px; height: 14px; border-radius: 50%; background: #fff; transition: left 0.15s; }
.sw.on .sw-dot { background: var(--omni-primary); }
.sw.on .sw-dot::after { left: 16px; }
.sw:focus-within { outline: 2px solid var(--omni-primary); outline-offset: 2px; }

.ais-page { padding: 28px 32px 40px; min-width: 0; max-width: 1400px; }
.ais-head { display: flex; justify-content: space-between; gap: 16px; align-items: flex-start; margin-bottom: 20px; }
.ais-title { margin: 0; font-size: 30px; font-weight: 700; letter-spacing: -0.01em; }
.ais-desc { margin: 6px 0 0; color: var(--omni-text-2); font-size: 15px; }
.ais-body { display: grid; grid-template-columns: minmax(0, 1fr); gap: 18px; align-items: start; }
.ais-body.with-side { grid-template-columns: minmax(0, 1fr) 250px; }
.ais-main { display: flex; flex-direction: column; gap: 16px; min-width: 0; }
.ais-main > section { display: flex; flex-direction: column; gap: 16px; }
.card { background: var(--omni-surface); border: 1px solid var(--omni-border); border-radius: 16px; padding: 18px 20px; box-shadow: var(--omni-shadow-1); }
.card h3 { margin: 0 0 6px; font-size: 16px; font-weight: 700; }
.card p { margin: 0 0 10px; line-height: 1.5; }
.card-head { display: flex; flex-direction: column; gap: 4px; margin-bottom: 12px; }
.muted { color: var(--omni-text-2); }
.sm { font-size: 12px; }
.mt { margin-top: 16px !important; }

.levels { display: grid; grid-template-columns: repeat(3, 1fr); gap: 14px; }
.level { border: 1px solid var(--omni-border); border-radius: 14px; padding: 16px 18px; background: var(--omni-surface); box-shadow: var(--omni-shadow-1); }
.level.cur { border-color: var(--omni-primary); box-shadow: 0 0 0 3px var(--omni-primary-soft); }
.level.off { opacity: 0.55; }
.level p { margin: 10px 0 0; color: var(--omni-text-2); font-size: 13.5px; line-height: 1.45; }
.lv-chip { display: inline-block; font-size: 12.5px; font-weight: 600; padding: 4px 10px; border-radius: 8px; border: 1px solid var(--omni-border); color: var(--omni-text); }
.lv-chip.ai { border-color: transparent; background: var(--omni-ai-soft); color: var(--omni-ai-text); }

.grid-wrap { overflow-x: auto; }
.grid { border-collapse: collapse; width: 100%; }
.grid th, .grid td { border-bottom: 1px solid var(--omni-border); padding: 9px 4px; text-align: left; font-size: 13px; }
.grid thead th { white-space: nowrap; font-weight: 500; color: var(--omni-text-2); background: var(--omni-surface-2); font-size: 13px; }
.grid .ch-col { min-width: 150px; padding-left: 10px; position: sticky; left: 0; z-index: 1; background: var(--omni-surface); }
.grid thead .ch-col { background: var(--omni-surface-2); }
.ch-name { font-weight: 600; font-size: 14px; display: flex; align-items: center; gap: 7px; }
.ch-dot { width: 9px; height: 9px; border-radius: 50%; flex-shrink: 0; }
.ch-sub { font-weight: 400; color: var(--omni-text-2); font-size: 11.5px; margin-top: 2px; padding-left: 16px; }
.blk { color: var(--omni-warning); cursor: help; margin-left: 4px; font-weight: 700; }
.cell {
  appearance: none; -webkit-appearance: none;
  border: 1px solid var(--omni-border); border-radius: 8px; padding: 5px 24px 5px 10px; font: inherit; font-size: 12.5px; font-weight: 500;
  background: var(--omni-surface) url("data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' width='10' height='10' viewBox='0 0 24 24' fill='none' stroke='%2364748B' stroke-width='3'%3E%3Cpath d='m6 9 6 6 6-6'/%3E%3C/svg%3E") no-repeat right 8px center;
  color: var(--omni-text); cursor: pointer; min-width: 92px;
}
.cell.auto { border-color: transparent; background-color: var(--omni-ai-soft); color: var(--omni-ai-text); font-weight: 600; }
.cell.dirty { box-shadow: 0 0 0 2px color-mix(in srgb, var(--omni-warning) 45%, transparent); }
.cell:disabled { opacity: 0.55; cursor: not-allowed; }
.cell option { background: var(--omni-surface); color: var(--omni-text); }
.lock-cell { display: inline-block; white-space: nowrap; font-size: 12.5px; color: var(--omni-text-2); border: 1px solid var(--omni-border); border-radius: 8px; padding: 5px 10px; }
tr.zalo .ch-col, tr.zalo td { background: color-mix(in srgb, var(--omni-warning) 6%, var(--omni-surface)); }
.empty { color: var(--omni-text-2); padding: 16px !important; }

.thr { margin-top: 18px; }
.more-intents { margin-top: 10px; border: none; background: none; color: var(--omni-primary); font: inherit; font-size: 12.5px; cursor: pointer; padding: 0; }
.more-intents:hover { text-decoration: underline; }
.thr-top { display: flex; flex-wrap: wrap; align-items: baseline; gap: 4px 12px; margin-bottom: 10px; }
.thr-top label { font-weight: 600; font-size: 14px; }
.range { width: 100%; appearance: none; -webkit-appearance: none; height: 6px; border-radius: 999px; background: linear-gradient(to right, var(--omni-primary) var(--fill, 50%), var(--omni-border) var(--fill, 50%)); }
.range::-webkit-slider-thumb { -webkit-appearance: none; width: 18px; height: 18px; border-radius: 50%; background: var(--omni-primary); border: 3px solid var(--omni-surface); box-shadow: 0 0 0 1px var(--omni-primary); cursor: pointer; }
.range::-moz-range-thumb { width: 14px; height: 14px; border-radius: 50%; background: var(--omni-primary); border: 3px solid var(--omni-surface); cursor: pointer; }
.range-scale { display: flex; justify-content: space-between; font-size: 11.5px; color: var(--omni-text-2); margin-top: 6px; }
.actions { display: flex; align-items: center; gap: 8px; margin-top: 12px; }
.grow { flex: 1; }
.btn { border: 1px solid var(--omni-border); background: var(--omni-surface); border-radius: var(--omni-radius-btn); padding: 8px 16px; font: inherit; font-weight: 600; cursor: pointer; color: var(--omni-text); text-decoration: none; display: inline-block; }
.btn:hover:not(:disabled) { background: var(--omni-surface-2); }
.btn.primary { border: none; color: var(--omni-on-primary); background: var(--omni-primary); }
.btn.primary:hover:not(:disabled) { background: var(--omni-primary-hover); }
.btn.lg { padding: 11px 20px; font-size: 14px; flex-shrink: 0; }
.btn:disabled { opacity: 0.5; cursor: default; }
.nav-item:focus-visible, .btn:focus-visible, .cell:focus-visible, .range:focus-visible { outline: 2px solid var(--omni-primary); outline-offset: 2px; }
.alert { border-radius: 12px; padding: 10px 14px; }
.alert.bad { background: var(--omni-danger-soft); color: var(--omni-danger); margin-bottom: 12px; }
.alert.info { background: var(--omni-info-soft); color: var(--omni-text); }
.link { border: none; background: none; color: inherit; text-decoration: underline; cursor: pointer; font: inherit; font-weight: 600; }
.form .frow { display: grid; grid-template-columns: 240px 1fr; gap: 4px 14px; align-items: center; padding: 12px 0; border-bottom: 1px solid var(--omni-border); }
.form .frow label { font-weight: 600; }
.form .hint { grid-column: 2; margin: 0; font-size: 12px; color: var(--omni-text-2); }
.inline { display: flex; align-items: center; gap: 6px; }
.inp { border: 1px solid var(--omni-border); border-radius: 8px; padding: 7px 10px; font: inherit; background: var(--omni-surface); color: inherit; }
.inp.num { width: 140px; text-align: right; }
.inp.area { width: 100%; box-sizing: border-box; font-family: inherit; resize: vertical; }
.inp:focus { outline: none; border-color: var(--omni-primary); box-shadow: 0 0 0 3px var(--omni-primary-soft); }
.stats { display: grid; grid-template-columns: repeat(auto-fill, minmax(120px, 1fr)); gap: 10px; }
.stats div { background: var(--omni-surface-2); border-radius: 12px; padding: 10px 12px; display: flex; flex-direction: column; }
.stats b { font-size: 20px; }
.stats span { font-size: 12px; color: var(--omni-text-2); }
.stats div.bad { background: var(--omni-danger-soft); color: var(--omni-danger); }
.zalo-own .cell { min-width: 140px; }
.own { display: inline-block; padding: 2px 9px; border-radius: 999px; font-size: 12px; font-weight: 600; background: var(--omni-surface-2); color: var(--omni-text); }
.own.omnichat { background: var(--omni-ai-soft); color: var(--omni-ai-text); }

.ais-side { display: flex; flex-direction: column; gap: 16px; position: sticky; top: calc(var(--omni-topbar-h) + 16px); }
.ring-card { text-align: center; }
.ring {
  --p: 0; width: 150px; height: 150px; margin: 10px auto 12px; border-radius: 50%;
  background: conic-gradient(var(--omni-warning) calc(var(--p) * 1%), var(--omni-primary-soft) 0);
  display: flex; align-items: center; justify-content: center;
}
.ring.pass { background: conic-gradient(var(--omni-primary) calc(var(--p) * 1%), var(--omni-primary-soft) 0); }
.ring span { width: 124px; height: 124px; border-radius: 50%; background: var(--omni-surface); display: flex; flex-direction: column; align-items: center; justify-content: center; font-size: 30px; font-weight: 700; }
.ring small { font-size: 12.5px; font-weight: 500; color: var(--omni-text-2); }
.ring-sub { font-size: 13px; color: var(--omni-text-2); margin: 3px 0 !important; }
.ring-sub.ok { color: var(--omni-success); }
.ring-sub.warn { color: var(--omni-warning); }
.sp-row { display: flex; justify-content: space-between; padding: 4px 0; }
.bar { height: 7px; border-radius: 999px; background: var(--omni-surface-2); overflow: hidden; margin: 4px 0; }
.bar i { display: block; height: 100%; background: var(--omni-primary); border-radius: 999px; }
.bar i.hot { background: var(--omni-danger); }
@media (max-width: 1100px) {
  .ais { grid-template-columns: 1fr; }
  .ais-nav { position: static; height: auto; flex-direction: row; flex-wrap: wrap; align-items: center; padding: 14px; border-right: 0; border-bottom: 1px solid var(--omni-border); }
  .ais-nav-title { flex-basis: 100%; margin: 0 0 6px 8px; }
  .nav-item { white-space: nowrap; padding: 8px 12px; }
  .ais-switches { flex-direction: row; margin-top: 0; border: none; flex-basis: 100%; }
  .ais-body.with-side { grid-template-columns: 1fr; }
  .ais-side { position: static; }
  .levels { grid-template-columns: 1fr; }
}
</style>
