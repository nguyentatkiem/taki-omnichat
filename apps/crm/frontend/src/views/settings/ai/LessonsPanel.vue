<!-- TAKI OmniChat · Lô 7 (09/12/2026): "Bài học của AI" trong Cài đặt AI. Học CÓ DUYỆT (Sếp chốt 09/12):
     đề xuất rút từ lần nhân viên sửa / bỏ / báo sai nháp AI → chủ hoặc quản trị đọc, sửa chữ nếu cần, rồi Duyệt.
     Chỉ bài đã duyệt mới vào não AI. Backend: agent-bridge/ai-lessons.ts. -->
<template>
  <div class="ls">
    <p v-if="error" class="alert bad" role="alert">{{ error }} <button class="link" @click="load">Thử lại</button></p>
    <p v-if="loading && !d" class="muted">Đang tải…</p>

    <template v-if="d">
      <section class="sum" aria-label="Đang dùng">
        <div><b>{{ d.inUse.rules }}</b><span>điều cần nhớ đang dùng</span></div>
        <div><b>{{ d.inUse.examples }}</b><span>câu mẫu đang dùng</span></div>
        <div><b :class="{ hot: d.proposed.length > 0 }">{{ d.proposed.length }}</b><span>đề xuất chờ duyệt</span></div>
      </section>
      <p class="muted sm how">
        Mỗi lần nhân viên sửa nháp AI hoặc bỏ nháp kèm ghi chú, hệ thống rút thành một đề xuất. Chỉ đề xuất được duyệt mới vào não AI.
        Bài học chỉ dạy <b>cách trả lời</b>: giá, lịch, ưu đãi AI vẫn chỉ lấy từ Kho tri thức.
      </p>

      <!-- Chờ duyệt -->
      <section class="card" aria-labelledby="t-wait">
        <div class="head"><h3 id="t-wait">Chờ duyệt</h3><span class="muted sm">{{ d.proposed.length }} đề xuất</span></div>
        <p v-if="!d.proposed.length" class="muted sm">Chưa có đề xuất mới. Đề xuất hiện khi nhân viên sửa nháp AI hoặc bỏ nháp có ghi chú.</p>
        <ul class="list">
          <li v-for="l in d.proposed" :key="l.id" class="item">
            <div class="tags">
              <span class="chip" :class="l.kind">{{ l.kind === 'example' ? 'Câu mẫu' : 'Điều cần nhớ' }}</span>
              <span class="muted sm">{{ SOURCE_VI[l.source] }}<template v-if="l.intent"> · {{ intentVi(l.intent) }}</template> · {{ when(l.createdAt) }}</span>
            </div>
            <dl class="ctx">
              <template v-if="l.question"><dt>Khách hỏi</dt><dd>{{ l.question }}</dd></template>
              <template v-if="l.badAnswer"><dt>AI đã viết</dt><dd class="old">{{ l.badAnswer }}</dd></template>
            </dl>
            <label class="lbl" :for="`t-${l.id}`">{{ l.kind === 'example' ? 'Câu trả lời tốt (nhân viên đã sửa)' : 'Điều AI cần nhớ' }}</label>
            <textarea
              :id="`t-${l.id}`"
              v-model="draft[l.id]"
              rows="3"
              :maxlength="l.kind === 'rule' ? d.limits.ruleChars : d.limits.answerChars"
            ></textarea>
            <div class="acts">
              <button type="button" class="btn ghost" :disabled="busy === l.id" @click="act(l, 'reject')">Bỏ</button>
              <button type="button" class="btn primary" :disabled="busy === l.id || (draft[l.id] ?? '').trim().length < 4" @click="act(l, 'approve')">
                {{ (draft[l.id] ?? '').trim() !== l.text ? 'Sửa và duyệt' : 'Duyệt' }}
              </button>
            </div>
          </li>
        </ul>
      </section>

      <!-- Tự thêm -->
      <section class="card" aria-labelledby="t-add">
        <div class="head"><h3 id="t-add">Tự thêm bài học</h3></div>
        <div class="seg" role="radiogroup" aria-label="Loại bài học">
          <button type="button" role="radio" :aria-checked="form.kind === 'rule'" :class="{ on: form.kind === 'rule' }" @click="form.kind = 'rule'">Điều cần nhớ</button>
          <button type="button" role="radio" :aria-checked="form.kind === 'example'" :class="{ on: form.kind === 'example' }" @click="form.kind = 'example'">Câu mẫu</button>
        </div>
        <template v-if="form.kind === 'example'">
          <label class="lbl" for="f-q">Khách hỏi</label>
          <input id="f-q" v-model="form.question" :maxlength="d.limits.questionChars" placeholder="Ví dụ: Khoá AI cho chủ doanh nghiệp học mấy buổi em?" />
          <label class="lbl" for="f-i">Loại câu hỏi</label>
          <select id="f-i" v-model="form.intent">
            <option value="">Mọi loại câu hỏi</option>
            <option v-for="(v, k) in INTENT_VI" :key="k" :value="k">{{ v }}</option>
          </select>
        </template>
        <label class="lbl" for="f-t">{{ form.kind === 'example' ? 'Câu trả lời tốt' : 'Điều AI cần nhớ' }}</label>
        <textarea
          id="f-t"
          v-model="form.text"
          rows="3"
          :maxlength="form.kind === 'rule' ? d.limits.ruleChars : d.limits.answerChars"
          :placeholder="form.kind === 'rule' ? 'Ví dụ: Khách hỏi lịch khai giảng thì hỏi khách học ở Hà Nội hay online trước.' : 'Câu nhân viên giỏi nhất sẽ trả lời.'"
        ></textarea>
        <div class="acts">
          <span class="muted sm">{{ form.text.trim().length }}/{{ form.kind === 'rule' ? d.limits.ruleChars : d.limits.answerChars }}</span>
          <button type="button" class="btn primary" :disabled="adding || form.text.trim().length < 4 || (form.kind === 'example' && !form.question.trim())" @click="add">
            {{ adding ? 'Đang thêm…' : 'Thêm và dùng ngay' }}
          </button>
        </div>
      </section>

      <!-- Đang dùng -->
      <section class="card" aria-labelledby="t-use">
        <div class="head">
          <h3 id="t-use">Đang dùng</h3>
          <span class="muted sm">não AI dùng {{ d.limits.rules }} điều cần nhớ và {{ d.limits.examples }} câu mẫu mới duyệt nhất</span>
        </div>
        <p v-if="!d.approved.length" class="muted sm">Chưa có bài học nào được duyệt.</p>
        <ul class="list">
          <li v-for="l in d.approved" :key="l.id" class="item used">
            <div class="tags">
              <span class="chip" :class="l.kind">{{ l.kind === 'example' ? 'Câu mẫu' : 'Điều cần nhớ' }}</span>
              <span class="muted sm"><template v-if="l.intent">{{ intentVi(l.intent) }} · </template>duyệt {{ when(l.reviewedAt ?? l.createdAt) }}</span>
              <button type="button" class="btn ghost sm-btn" :disabled="busy === l.id" @click="act(l, 'retire')">Gỡ</button>
            </div>
            <p v-if="l.question" class="q"><span class="muted">Khách:</span> {{ l.question }}</p>
            <p class="t">{{ l.text }}</p>
          </li>
        </ul>
      </section>
    </template>
  </div>
</template>

<script setup lang="ts">
import { reactive, ref } from 'vue';
import { api } from '@/api';
import { apiErrorText } from '@/composables/use-ai-handling';
import { useToast } from '@/composables/use-toast';

interface Lesson {
  id: string; kind: 'rule' | 'example'; status: string; source: 'edit' | 'dismiss' | 'flag' | 'manual';
  intent: string | null; text: string; question: string | null; badAnswer: string | null; createdAt: string; reviewedAt: string | null;
}
interface LessonsData {
  scanned: number;
  proposed: Lesson[];
  approved: Lesson[];
  inUse: { rules: number; examples: number };
  limits: { rules: number; examples: number; ruleChars: number; answerChars: number; questionChars: number };
}

const SOURCE_VI: Record<Lesson['source'], string> = {
  edit: 'Nhân viên sửa nháp', dismiss: 'Nhân viên bỏ nháp', flag: 'Nhân viên báo sai', manual: 'Tự thêm',
};
const INTENT_VI: Record<string, string> = {
  chao_hoi: 'Chào hỏi', hoi_gia: 'Hỏi giá', tu_van: 'Cần tư vấn', mua: 'Muốn đăng ký', phan_doi: 'Do dự, phản đối',
  chot_don: 'Chốt đơn', dat_lich: 'Đặt lịch', sau_ban: 'Hỗ trợ sau mua', khieu_nai: 'Khiếu nại', khac: 'Khác',
};
const intentVi = (i: string) => INTENT_VI[i] ?? i;

const toast = useToast();
const d = ref<LessonsData | null>(null);
const draft = reactive<Record<string, string>>({});
const loading = ref(false);
const error = ref('');
const busy = ref('');
const adding = ref(false);
const form = reactive({ kind: 'rule' as 'rule' | 'example', text: '', question: '', intent: '' });

async function load() {
  loading.value = true;
  error.value = '';
  try {
    const { data } = await api.get('/ai-lessons');
    d.value = data as LessonsData;
    for (const l of d.value.proposed) if (draft[l.id] === undefined) draft[l.id] = l.text;
  } catch (err) {
    error.value = apiErrorText(err, 'Chưa tải được bài học.');
  } finally {
    loading.value = false;
  }
}
void load();

async function act(l: Lesson, action: 'approve' | 'reject' | 'retire') {
  busy.value = l.id;
  try {
    await api.patch(`/ai-lessons/${l.id}`, action === 'approve' ? { action, text: (draft[l.id] ?? l.text).trim() } : { action });
    toast.success(action === 'approve' ? 'Đã duyệt: AI dùng từ lượt sau' : action === 'reject' ? 'Đã bỏ đề xuất' : 'Đã gỡ khỏi não AI');
    await load();
  } catch (err) {
    toast.error(apiErrorText(err, 'Không lưu được'));
    if ((err as { response?: { status?: number } })?.response?.status === 409) await load();
  } finally {
    busy.value = '';
  }
}

async function add() {
  adding.value = true;
  try {
    await api.post('/ai-lessons', { kind: form.kind, text: form.text, ...(form.kind === 'example' ? { question: form.question, intent: form.intent || null } : {}) });
    toast.success('Đã thêm: AI dùng từ lượt sau');
    Object.assign(form, { text: '', question: '', intent: '' });
    await load();
  } catch (err) {
    toast.error(apiErrorText(err, 'Không thêm được'));
  } finally {
    adding.value = false;
  }
}

function when(iso: string) {
  return new Date(iso).toLocaleString('vi-VN', { timeZone: 'Asia/Ho_Chi_Minh', hour: '2-digit', minute: '2-digit', day: '2-digit', month: '2-digit' });
}
</script>

<style scoped>
.ls { display: flex; flex-direction: column; gap: 16px; max-width: 860px; }
.sum { display: grid; grid-template-columns: repeat(3, minmax(0, 1fr)); gap: 12px; }
.sum div { background: var(--omni-surface); border: 1px solid var(--omni-border); border-radius: 12px; padding: 12px 16px; display: flex; flex-direction: column; gap: 2px; }
.sum b { font-size: 24px; font-variant-numeric: tabular-nums; }
.sum b.hot { color: var(--omni-primary); }
.sum span { font-size: 13px; color: var(--omni-text-2); }
.how { margin: 0; line-height: 1.5; }
.card { background: var(--omni-surface); border: 1px solid var(--omni-border); border-radius: 16px; padding: 18px 20px; box-shadow: var(--omni-shadow-1); }
.head { display: flex; justify-content: space-between; align-items: baseline; gap: 8px; flex-wrap: wrap; margin-bottom: 10px; }
h3 { margin: 0; font-size: 16px; font-weight: 700; }
.muted { color: var(--omni-text-2); }
.sm { font-size: 13px; }
.link { background: none; border: 0; color: var(--omni-primary); font-weight: 600; cursor: pointer; padding: 0; }
.alert.bad { color: var(--omni-danger); margin: 0; }
.list { list-style: none; padding: 0; margin: 0; display: flex; flex-direction: column; gap: 12px; }
.item { border: 1px solid var(--omni-border); border-radius: 12px; padding: 12px 14px; display: flex; flex-direction: column; gap: 8px; }
.item.used { gap: 4px; }
.tags { display: flex; align-items: center; gap: 8px; flex-wrap: wrap; }
.chip { font-size: 12px; font-weight: 600; padding: 2px 8px; border-radius: 6px; background: var(--omni-primary-soft); color: var(--omni-primary); }
.chip.example { background: var(--omni-success-soft); color: var(--omni-success); }
.ctx { margin: 0; display: grid; grid-template-columns: 90px 1fr; gap: 4px 10px; font-size: 13px; }
.ctx dt { color: var(--omni-text-2); }
.ctx dd { margin: 0; min-width: 0; word-break: break-word; }
.ctx dd.old { color: var(--omni-text-2); text-decoration: line-through; text-decoration-color: var(--omni-text-3); }
.lbl { font-size: 13px; font-weight: 600; margin-top: 4px; }
textarea, input, select {
  width: 100%; box-sizing: border-box; font: inherit; font-size: 14px; color: var(--omni-text);
  background: var(--omni-surface); border: 1px solid var(--omni-border); border-radius: 10px; padding: 8px 10px;
}
textarea { resize: vertical; line-height: 1.5; }
textarea:focus, input:focus, select:focus { outline: 2px solid var(--omni-primary); outline-offset: -1px; }
.card > .lbl, .card > input, .card > select, .card > textarea { display: block; margin-bottom: 6px; }
.acts { display: flex; justify-content: flex-end; align-items: center; gap: 8px; }
.acts .muted { margin-right: auto; }
.btn { border: 1px solid var(--omni-border); background: var(--omni-surface); border-radius: var(--omni-radius-btn); padding: 8px 16px; font: inherit; font-size: 14px; font-weight: 600; cursor: pointer; color: var(--omni-text); }
.btn:hover:not(:disabled) { background: var(--omni-surface-2); }
.btn.primary { border: none; color: var(--omni-on-primary); background: var(--omni-primary); }
.btn.primary:hover:not(:disabled) { background: var(--omni-primary-hover); }
.btn:disabled { opacity: .55; cursor: default; }
.sm-btn { margin-left: auto; padding: 4px 12px; font-size: 13px; }
.seg { display: inline-flex; padding: 3px; border: 1px solid var(--omni-border); border-radius: 10px; background: var(--omni-surface-2); margin-bottom: 10px; }
.seg button { border: 0; background: transparent; padding: 6px 12px; border-radius: 8px; font: inherit; font-size: 13px; color: var(--omni-text-2); cursor: pointer; }
.seg button.on { background: var(--omni-surface); color: var(--omni-text); font-weight: 600; box-shadow: var(--omni-shadow-1); }
.q, .t { margin: 0; font-size: 14px; line-height: 1.5; word-break: break-word; }
@media (max-width: 640px) {
  .sum b { font-size: 20px; }
  .ctx { grid-template-columns: 1fr; }
  .ctx dt { margin-top: 4px; }
}
</style>
