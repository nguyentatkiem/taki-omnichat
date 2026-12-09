<!-- TAKI OmniChat · Lô 11 (09/12/2026): "DNA doanh nghiệp" trong Cài đặt AI.
     Chủ dán giới thiệu → AI soạn 8 mục → chủ sửa, duyệt TỪNG mục → chủ kích hoạt thành phiên bản mới.
     Kích hoạt tắt mọi ô tự gửi: phải chạy bóng + eval lại sau mốc kích hoạt. Backend: agent-bridge/ai-dna.ts. -->
<template>
  <div class="dn">
    <p v-if="error" class="alert bad" role="alert">{{ error }} <button class="link" @click="load">Thử lại</button></p>
    <p v-if="loading && !d" class="muted">Đang tải…</p>

    <template v-if="d">
      <section class="sum" aria-label="Tình trạng DNA">
        <div>
          <b>{{ d.active ? `Phiên bản ${d.active.version}` : 'Mặc định' }}</b>
          <span>{{ d.active ? `AI đang dùng · kích hoạt ${when(d.active.activatedAt!)}` : 'AI đang dùng DNA mặc định của bản cài' }}</span>
        </div>
        <div>
          <b :class="{ hot: !!d.draft }">{{ d.draft ? `Nháp ${d.draft.version}` : 'Không' }}</b>
          <span>{{ d.draft ? `${approvedCount}/${d.spec.length} mục đã duyệt` : 'bản nháp đang soạn' }}</span>
        </div>
        <div><b>{{ d.history.length }}</b><span>phiên bản đã lưu</span></div>
      </section>
      <p class="muted sm how">
        DNA là bản AI đọc trước mỗi lần trả lời khách: doanh nghiệp là ai, bán gì, nói giọng nào, điều gì cấm nói.
        Giá để ở <b>Kho tri thức</b>, không ghi vào DNA. Mỗi lần kích hoạt phiên bản mới, mọi ô tự gửi tắt; muốn bật lại phải chạy bóng và chạy eval lại.
      </p>

      <!-- Chưa có nháp -->
      <section v-if="!d.draft" class="card start">
        <div class="head"><h3>{{ d.active ? 'Sửa DNA' : 'Dựng DNA cho doanh nghiệp' }}</h3></div>
        <p class="muted sm">{{ d.active ? 'Mở bản nháp mới, chép từ phiên bản đang dùng. Bản đang dùng không đổi cho tới khi chủ kích hoạt bản nháp.' : 'Mở bản nháp rồi dán phần giới thiệu để AI soạn, hoặc tự viết từng mục.' }}</p>
        <div class="acts"><button type="button" class="btn primary" :disabled="busy === 'start'" @click="startDraft">{{ busy === 'start' ? 'Đang mở…' : 'Soạn phiên bản mới' }}</button></div>
      </section>

      <template v-else>
        <!-- AI soạn -->
        <section class="card" aria-labelledby="t-ai">
          <div class="head"><h3 id="t-ai"><span class="spark" aria-hidden="true">✦</span> AI soạn từ giới thiệu và Kho tri thức</h3><span class="muted sm">chỉ điền mục chưa duyệt</span></div>
          <label class="lbl" for="dn-intro">Dán giới thiệu doanh nghiệp (trang web, fanpage, lời tự kể, 20 câu khách hay hỏi…)</label>
          <textarea id="dn-intro" v-model="intro" rows="5" maxlength="20000" placeholder="Ví dụ: Spa Hoa Mai, 12 năm chăm sóc da mặt cho phụ nữ văn phòng ở Hà Đông. Khách hay hỏi: có đau không, bao lâu thấy hiệu quả, có gói theo tháng không…"></textarea>
          <div class="acts">
            <span class="muted sm">{{ intro.trim().length }}/20.000 · AI không bịa: thiếu thông tin thì để trống cho anh chị tự viết</span>
            <button type="button" class="btn primary" :disabled="busy === 'ai' || approvedCount === d.spec.length" @click="aiDraft">{{ busy === 'ai' ? 'AI đang soạn…' : 'AI soạn' }}</button>
          </div>
        </section>

        <!-- Từng mục -->
        <section class="card" aria-labelledby="t-sec">
          <div class="head"><h3 id="t-sec">Bản nháp phiên bản {{ d.draft.version }}</h3><span class="muted sm">Sửa chữ một mục thì mục đó về "chưa duyệt"</span></div>
          <ol class="secs">
            <li v-for="sp in d.spec" :key="sp.key" class="sec" :class="{ ok: sec(sp.key).approved }">
              <div class="sec-head">
                <label class="lbl" :for="`dn-${sp.key}`">{{ sp.label }}<span v-if="sp.required" class="req" aria-label="bắt buộc">*</span></label>
                <span v-if="sec(sp.key).approved" class="chip ok">Đã duyệt</span>
                <span v-else-if="sec(sp.key).text" class="chip wait">Chưa duyệt</span>
                <span v-if="sec(sp.key).source === 'ai' && sec(sp.key).text" class="chip ai">✦ AI viết</span>
              </div>
              <p class="muted sm hint">{{ sp.hint }}</p>
              <textarea
                v-if="sp.maxChars > 100" :id="`dn-${sp.key}`" v-model="edit[sp.key]" :rows="sp.maxChars > 1500 ? 5 : 3" :maxlength="sp.maxChars"
              ></textarea>
              <input v-else :id="`dn-${sp.key}`" v-model="edit[sp.key]" :maxlength="sp.maxChars" />
              <div class="acts">
                <span class="muted sm">{{ (edit[sp.key] ?? '').trim().length }}/{{ sp.maxChars }}</span>
                <button v-if="dirty(sp.key)" type="button" class="btn ghost" :disabled="busy === sp.key" @click="save(sp.key, false)">Lưu nháp</button>
                <button
                  v-if="dirty(sp.key) || !sec(sp.key).approved" type="button" class="btn primary"
                  :disabled="busy === sp.key || !(edit[sp.key] ?? '').trim()" @click="save(sp.key, true)"
                >{{ dirty(sp.key) ? 'Lưu và duyệt' : 'Duyệt' }}</button>
                <button v-else type="button" class="btn ghost" :disabled="busy === sp.key" @click="unapprove(sp.key)">Bỏ duyệt</button>
              </div>
            </li>
          </ol>
        </section>

        <!-- Kích hoạt -->
        <section class="card act" aria-labelledby="t-act">
          <div class="head"><h3 id="t-act">Kích hoạt phiên bản {{ d.draft.version }}</h3></div>
          <ul v-if="d.draft.problems.length" class="probs">
            <li v-for="p in d.draft.problems" :key="p">{{ p }}</li>
          </ul>
          <p v-else class="muted sm">Đủ điều kiện. AI dùng DNA này từ lượt sau.</p>
          <p class="warn sm" role="note">⚠ Kích hoạt sẽ <b>tắt mọi ô tự gửi</b>. AI quay về soạn nháp cho tới khi chạy bóng đủ ngày, đủ lượt và eval đạt lại.</p>
          <p v-if="!d.canActivate" class="muted sm">Chỉ chủ doanh nghiệp được kích hoạt. Quản trị soạn và duyệt từng mục.</p>
          <div class="acts">
            <button type="button" class="btn ghost" :disabled="!!busy" @click="discard">Bỏ bản nháp</button>
            <button type="button" class="btn primary" :disabled="!!busy || !d.canActivate || d.draft.problems.length > 0 || anyDirty" @click="activate">
              {{ busy === 'activate' ? 'Đang kích hoạt…' : 'Kích hoạt' }}
            </button>
          </div>
        </section>
      </template>

      <!-- Đang dùng -->
      <details v-if="d.active" class="card used">
        <summary><h3>DNA đang dùng · phiên bản {{ d.active.version }}</h3></summary>
        <dl class="ctx">
          <template v-for="sp in d.spec" :key="sp.key">
            <template v-if="activeSec(sp.key)"><dt>{{ sp.label }}</dt><dd>{{ activeSec(sp.key) }}</dd></template>
          </template>
        </dl>
      </details>

      <!-- Lịch sử -->
      <section v-if="d.history.length" class="card" aria-labelledby="t-his">
        <div class="head"><h3 id="t-his">Lịch sử phiên bản</h3></div>
        <ul class="his">
          <li v-for="h in d.history" :key="h.id">
            <b>Phiên bản {{ h.version }}</b>
            <span class="chip" :class="h.status">{{ STATUS_VI[h.status] ?? h.status }}</span>
            <span class="muted sm">{{ h.activatedAt ? `kích hoạt ${when(h.activatedAt)}` : `tạo ${when(h.createdAt)}` }}</span>
          </li>
        </ul>
      </section>
    </template>
  </div>
</template>

<script setup lang="ts">
import { computed, reactive, ref } from 'vue';
import { api } from '@/api';
import { apiErrorText } from '@/composables/use-ai-handling';
import { useToast } from '@/composables/use-toast';

interface Section { key: string; text: string; approved: boolean; source: 'ai' | 'manual' }
interface Version {
  id: string; version: number; status: string; sections: Section[]; createdBy: string; approvedBy: string | null;
  activatedAt: string | null; createdAt: string; updatedAt: string; problems: string[];
}
interface DnaData {
  spec: Array<{ key: string; label: string; hint: string; maxChars: number; required: boolean }>;
  active: Version | null;
  draft: Version | null;
  history: Array<{ id: string; version: number; status: string; activatedAt: string | null; createdAt: string }>;
  usingDefault: boolean;
  canActivate: boolean;
}

const STATUS_VI: Record<string, string> = { active: 'Đang dùng', draft: 'Nháp', archived: 'Đã lưu trữ' };

const toast = useToast();
const d = ref<DnaData | null>(null);
const edit = reactive<Record<string, string>>({});
const intro = ref('');
const loading = ref(false);
const error = ref('');
const busy = ref('');

const EMPTY: Section = { key: '', text: '', approved: false, source: 'manual' };
const sec = (k: string) => d.value?.draft?.sections.find((s) => s.key === k) ?? EMPTY;
const activeSec = (k: string) => d.value?.active?.sections.find((s) => s.key === k)?.text ?? '';
const dirty = (k: string) => (edit[k] ?? '').trim() !== sec(k).text;
const anyDirty = computed(() => (d.value?.spec ?? []).some((s) => dirty(s.key)));
const approvedCount = computed(() => d.value?.draft?.sections.filter((s) => s.approved).length ?? 0);

/** Nạp dữ liệu; `keepEdits` giữ chữ đang gõ ở các mục chưa lưu. */
function apply(data: DnaData, keepEdits = false) {
  const prev = d.value;
  d.value = data;
  for (const s of data.spec) {
    const before = prev?.draft?.sections.find((x) => x.key === s.key)?.text;
    const typed = keepEdits && edit[s.key] !== undefined && edit[s.key]!.trim() !== (before ?? '');
    if (!typed) edit[s.key] = data.draft?.sections.find((x) => x.key === s.key)?.text ?? '';
  }
}

async function load() {
  loading.value = true;
  error.value = '';
  try {
    const { data } = await api.get('/ai/dna');
    apply(data as DnaData);
  } catch (err) {
    error.value = apiErrorText(err, 'Chưa tải được DNA.');
  } finally {
    loading.value = false;
  }
}
void load();

async function withBusy(key: string, fn: () => Promise<void>, failText: string) {
  busy.value = key;
  try {
    await fn();
  } catch (err) {
    toast.error(apiErrorText(err, failText));
  } finally {
    busy.value = '';
  }
}

function startDraft() {
  return withBusy('start', async () => { await api.post('/ai/dna/draft'); await load(); }, 'Không mở được bản nháp');
}

/** Đặt lại bản nháp vào dữ liệu đang có (API trả bản nháp). */
function setDraft(v: Version, keepEdits = true) {
  if (!d.value) return;
  apply({ ...d.value, draft: v }, keepEdits);
}

function save(key: string, approved: boolean) {
  return withBusy(key, async () => {
    const text = (edit[key] ?? '').trim();
    const { data } = await api.patch(`/ai/dna/draft/sections/${key}`, dirty(key) ? { text, approved } : { approved });
    edit[key] = text;
    setDraft(data as Version);
    toast.success(approved ? 'Đã duyệt mục này' : 'Đã lưu nháp');
  }, 'Không lưu được');
}
function unapprove(key: string) {
  return withBusy(key, async () => {
    const { data } = await api.patch(`/ai/dna/draft/sections/${key}`, { approved: false });
    setDraft(data as Version);
  }, 'Không lưu được');
}

function aiDraft() {
  return withBusy('ai', async () => {
    const { data } = await api.post('/ai/dna/draft/ai', { intro: intro.value }, { timeout: 150_000 });
    const r = data as Version & { filled: number };
    setDraft(r);
    toast.success(r.filled ? `AI đã soạn ${r.filled} mục: đọc kỹ rồi duyệt từng mục` : 'AI chưa soạn thêm được mục nào: dán thêm phần giới thiệu');
  }, 'AI chưa soạn được');
}

function activate() {
  if (!window.confirm('Kích hoạt DNA mới? Mọi ô tự gửi sẽ tắt; AI chỉ soạn nháp cho tới khi chạy bóng và eval đạt lại.')) return;
  return withBusy('activate', async () => {
    const { data } = await api.post('/ai/dna/draft/activate');
    const r = data as DnaData & { autoSendOff: number };
    apply(r);
    toast.success(r.autoSendOff ? `Đã kích hoạt. Đã tắt ${r.autoSendOff} ô tự gửi` : 'Đã kích hoạt: AI dùng DNA mới từ lượt sau');
  }, 'Không kích hoạt được');
}

function discard() {
  if (!window.confirm('Bỏ bản nháp này? Chữ đã soạn sẽ mất.')) return;
  return withBusy('discard', async () => { await api.delete('/ai/dna/draft'); await load(); }, 'Không bỏ được');
}

function when(iso: string) {
  return new Date(iso).toLocaleString('vi-VN', { timeZone: 'Asia/Ho_Chi_Minh', hour: '2-digit', minute: '2-digit', day: '2-digit', month: '2-digit', year: 'numeric' });
}
</script>

<style scoped>
.dn { display: flex; flex-direction: column; gap: 16px; max-width: 860px; }
.sum { display: grid; grid-template-columns: repeat(3, minmax(0, 1fr)); gap: 12px; }
.sum div { background: var(--omni-surface); border: 1px solid var(--omni-border); border-radius: 12px; padding: 12px 16px; display: flex; flex-direction: column; gap: 2px; }
.sum b { font-size: 20px; }
.sum b.hot { color: var(--omni-primary); }
.sum span { font-size: 13px; color: var(--omni-text-2); }
.how { margin: 0; line-height: 1.5; }
.card { background: var(--omni-surface); border: 1px solid var(--omni-border); border-radius: 16px; padding: 18px 20px; box-shadow: var(--omni-shadow-1); }
.head { display: flex; justify-content: space-between; align-items: baseline; gap: 8px; flex-wrap: wrap; margin-bottom: 10px; }
h3 { margin: 0; font-size: 16px; font-weight: 700; }
.spark { color: var(--omni-primary); }
.muted { color: var(--omni-text-2); }
.sm { font-size: 13px; }
.link { background: none; border: 0; color: var(--omni-primary); font-weight: 600; cursor: pointer; padding: 0; }
.alert.bad { color: var(--omni-danger); margin: 0; }
.lbl { font-size: 14px; font-weight: 600; }
.req { color: var(--omni-danger); margin-left: 2px; }
textarea, input {
  width: 100%; box-sizing: border-box; font: inherit; font-size: 14px; color: var(--omni-text);
  background: var(--omni-surface); border: 1px solid var(--omni-border); border-radius: 10px; padding: 8px 10px; margin-top: 6px;
}
textarea { resize: vertical; line-height: 1.5; }
textarea:focus, input:focus { outline: 2px solid var(--omni-primary); outline-offset: -1px; }
.acts { display: flex; justify-content: flex-end; align-items: center; gap: 8px; margin-top: 8px; flex-wrap: wrap; }
.acts .muted { margin-right: auto; }
.btn { border: 1px solid var(--omni-border); background: var(--omni-surface); border-radius: var(--omni-radius-btn); padding: 8px 16px; font: inherit; font-size: 14px; font-weight: 600; cursor: pointer; color: var(--omni-text); }
.btn:hover:not(:disabled) { background: var(--omni-surface-2); }
.btn.primary { border: none; color: var(--omni-on-primary); background: var(--omni-primary); }
.btn.primary:hover:not(:disabled) { background: var(--omni-primary-hover); }
.btn:disabled { opacity: .55; cursor: default; }
.secs { list-style: none; padding: 0; margin: 0; display: flex; flex-direction: column; gap: 12px; }
.sec { border: 1px solid var(--omni-border); border-left: 4px solid var(--omni-border); border-radius: 12px; padding: 12px 14px; }
.sec.ok { border-left-color: var(--omni-success); }
.sec-head { display: flex; align-items: center; gap: 8px; flex-wrap: wrap; }
.hint { margin: 2px 0 0; }
.chip { font-size: 12px; font-weight: 600; padding: 2px 8px; border-radius: 6px; background: var(--omni-surface-2); color: var(--omni-text-2); }
.chip.ok, .chip.active { background: var(--omni-success-soft); color: var(--omni-success); }
.chip.wait, .chip.draft { background: var(--omni-primary-soft); color: var(--omni-primary); }
.chip.ai { background: var(--omni-primary-soft); color: var(--omni-primary); }
.probs { margin: 0 0 8px; padding-left: 18px; color: var(--omni-danger); font-size: 13px; line-height: 1.6; }
.warn { margin: 8px 0 0; color: var(--omni-text); background: var(--omni-surface-2); border-radius: 10px; padding: 8px 12px; }
.used summary { cursor: pointer; list-style: none; }
.used summary::-webkit-details-marker { display: none; }
.used summary h3::after { content: ' ▾'; color: var(--omni-text-3); }
.ctx { margin: 12px 0 0; display: grid; grid-template-columns: 180px 1fr; gap: 8px 12px; font-size: 14px; }
.ctx dt { color: var(--omni-text-2); }
.ctx dd { margin: 0; white-space: pre-wrap; word-break: break-word; line-height: 1.5; }
.his { list-style: none; padding: 0; margin: 0; display: flex; flex-direction: column; gap: 8px; }
.his li { display: flex; align-items: center; gap: 10px; flex-wrap: wrap; font-size: 14px; }
@media (max-width: 640px) {
  .sum { grid-template-columns: 1fr; }
  .ctx { grid-template-columns: 1fr; }
}
</style>
