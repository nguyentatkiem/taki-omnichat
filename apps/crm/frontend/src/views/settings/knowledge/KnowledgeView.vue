<!-- TAKI OmniChat GĐ3 bước 8 (12/2026): trang "Kho tri thức AI" (Cài đặt → CRM Config). Chỉ owner/admin.
     Bảng giá (sửa theo dòng, dán từ Excel) · Câu hỏi thường gặp · Tài liệu tải lên (.txt .md .docx .pdf ≤ 10 MB) ·
     Thử tìm (AI sẽ đọc được đoạn nào). AI chỉ dùng tài liệu đang bật. Backend: modules/knowledge/*. ADR 0010. -->
<template>
  <div class="kb" :class="{ embedded }">
    <header class="kb-head">
      <div>
        <h2 v-if="!embedded" class="kb-title">Kho tri thức AI</h2>
        <p v-if="!embedded" class="kb-desc">
          AI chỉ trả lời giá, chính sách, thông tin sản phẩm theo kho này. Điều gì không có trong kho, AI nói sẽ hỏi lại nhân viên.
        </p>
        <p class="kb-stat" v-if="docs.length">
          {{ activeDocs.length }} tài liệu đang bật · {{ activeChunks }} đoạn
        </p>
      </div>
    </header>

    <nav class="tabs" role="tablist">
      <button v-for="t in TABS" :key="t.id" role="tab" class="tab" :class="{ on: tab === t.id }" :aria-selected="tab === t.id" @click="tab = t.id">
        {{ t.label }}
      </button>
    </nav>

    <div v-if="error" class="alert bad">{{ error }} <button class="link" @click="loadAll">Thử lại</button></div>

    <!-- ── Bảng giá ── -->
    <section v-if="tab === 'price'" class="kb-panel" aria-label="Bảng giá">
      <div class="row-head">
        <input v-model="price.title" class="inp title-inp" maxlength="200" aria-label="Tên bảng giá" placeholder="Bảng giá" />
        <span v-if="price.status === 'archived'" class="pill off">Đang tắt — AI không dùng</span>
      </div>
      <table class="grid">
        <thead><tr><th>Khoá học / sản phẩm</th><th class="num">Giá (đồng)</th><th>Ghi chú</th><th></th></tr></thead>
        <tbody>
          <tr v-for="(r, i) in price.rows" :key="i">
            <td><input v-model="r.name" class="inp" maxlength="200" :aria-label="`Tên dòng ${i + 1}`" placeholder="VD: AI Business System" /></td>
            <td class="num">
              <input :value="r.priceText" class="inp num" inputmode="numeric" :aria-label="`Giá dòng ${i + 1}`" placeholder="15.900.000"
                @input="r.priceText = ($event.target as HTMLInputElement).value" @blur="r.priceText = fmtPriceText(r.priceText)" />
            </td>
            <td><input v-model="r.note" class="inp" maxlength="500" :aria-label="`Ghi chú dòng ${i + 1}`" placeholder="VD: học 3 ngày, đã gồm VAT" /></td>
            <td><button class="kb-icon" :aria-label="`Xoá dòng ${i + 1}`" @click="price.rows.splice(i, 1)">✕</button></td>
          </tr>
          <tr v-if="!price.rows.length"><td colspan="4" class="empty">Chưa có dòng nào. Thêm dòng hoặc dán từ Excel.</td></tr>
        </tbody>
      </table>
      <div class="actions">
        <button class="btn" @click="price.rows.push({ name: '', priceText: '', note: '' })">+ Thêm dòng</button>
        <button class="btn" @click="pasteOpen = 'price'">Dán từ Excel</button>
        <span class="grow"></span>
        <button class="btn primary" :disabled="saving" @click="savePrice">{{ saving ? 'Đang lưu…' : 'Lưu bảng giá' }}</button>
      </div>
      <p class="hint">Giá ghi số đồng (15.900.000 hoặc 15,9tr). Miễn phí ghi 0. AI chỉ được nói giá có trong bảng này — giá khác sẽ bị chặn, giữ nháp cho người xem.</p>
    </section>

    <!-- ── Câu hỏi thường gặp ── -->
    <section v-if="tab === 'faq'" class="kb-panel" aria-label="Câu hỏi thường gặp">
      <div class="row-head">
        <input v-model="faq.title" class="inp title-inp" maxlength="200" aria-label="Tên bộ câu hỏi" placeholder="Câu hỏi thường gặp" />
        <span v-if="faq.status === 'archived'" class="pill off">Đang tắt — AI không dùng</span>
      </div>
      <div v-for="(r, i) in faq.rows" :key="i" class="qa">
        <span class="qa-n">{{ i + 1 }}</span>
        <div class="qa-body">
          <input v-model="r.q" class="inp" maxlength="500" :aria-label="`Câu hỏi ${i + 1}`" placeholder="Câu hỏi của khách, VD: Học ở đâu?" />
          <textarea v-model="r.a" class="inp ta" rows="2" maxlength="4000" :aria-label="`Câu trả lời ${i + 1}`" placeholder="Câu trả lời chuẩn"></textarea>
        </div>
        <button class="kb-icon" :aria-label="`Xoá câu ${i + 1}`" @click="faq.rows.splice(i, 1)">✕</button>
      </div>
      <p v-if="!faq.rows.length" class="empty">Chưa có câu nào.</p>
      <div class="actions">
        <button class="btn" @click="faq.rows.push({ q: '', a: '' })">+ Thêm câu</button>
        <button class="btn" @click="pasteOpen = 'faq'">Dán từ Excel</button>
        <span class="grow"></span>
        <button class="btn primary" :disabled="saving" @click="saveFaq">{{ saving ? 'Đang lưu…' : 'Lưu câu hỏi' }}</button>
      </div>
    </section>

    <!-- ── Tài liệu ── -->
    <section v-if="tab === 'docs'" class="kb-panel" aria-label="Tài liệu">
      <div class="upload">
        <input ref="fileEl" type="file" accept=".txt,.md,.docx,.pdf" class="file" aria-label="Chọn tệp" @change="pickFile" />
        <input v-model="uploadTitle" class="inp" maxlength="200" placeholder="Tiêu đề (để trống = tên tệp)" aria-label="Tiêu đề tài liệu" />
        <button class="btn primary" :disabled="!file || uploading" @click="upload">{{ uploading ? 'Đang đọc tệp…' : 'Tải lên' }}</button>
      </div>
      <p class="hint">Nhận .txt, .md, .docx, .pdf (tối đa 10 MB). PDF dạng ảnh chụp không có chữ thì AI không đọc được.</p>

      <table class="grid docs">
        <thead><tr><th>Tài liệu</th><th>Loại</th><th class="num">Số đoạn</th><th>Cập nhật</th><th>AI dùng</th><th></th></tr></thead>
        <tbody>
          <tr v-for="d in docs" :key="d.id" :class="{ dim: d.status !== 'active' }">
            <td><button class="link left" @click="openChunks(d)">{{ d.title }}</button><div v-if="d.fileName" class="sub">{{ d.fileName }}</div></td>
            <td>{{ KIND_VI[d.kind] ?? d.kind }}</td>
            <td class="num">{{ d.chunkCount }}</td>
            <td>{{ fmtDate(d.updatedAt) }}</td>
            <td>
              <label class="switch" :title="d.status === 'active' ? 'Đang bật — bấm để tắt' : 'Đang tắt — bấm để bật'">
                <input type="checkbox" :checked="d.status === 'active'" :aria-label="`AI dùng ${d.title}`" @change="toggle(d)" />
                <span></span>
              </label>
            </td>
            <td><button class="kb-icon" :aria-label="`Xoá ${d.title}`" @click="remove(d)">🗑</button></td>
          </tr>
          <tr v-if="!docs.length"><td colspan="6" class="empty">Kho trống.</td></tr>
        </tbody>
      </table>
    </section>

    <!-- ── Thử tìm ── -->
    <section v-if="tab === 'search'" class="kb-panel" aria-label="Thử tìm">
      <form class="upload" @submit.prevent="search">
        <input v-model="q" class="inp" maxlength="500" placeholder="Gõ câu khách hay hỏi, VD: học phí khoá AI bao nhiêu" aria-label="Câu cần tìm" />
        <button class="btn primary" :disabled="!q.trim() || searching">{{ searching ? 'Đang tìm…' : 'Tìm' }}</button>
      </form>
      <p class="hint">Tìm không cần dấu, gần đúng. Kho nhỏ thì AI đọc nguyên kho; kho lớn thì AI đọc các đoạn tìm thấy như dưới đây.</p>
      <p v-if="searched && !results.length" class="empty">Không thấy đoạn nào khớp. Thêm câu này vào Câu hỏi thường gặp?</p>
      <article v-for="r in results" :key="r.chunkId" class="hit">
        <div class="hit-head"><b>{{ r.title }}</b><span class="sub">{{ KIND_VI[r.kind] ?? r.kind }} · độ khớp {{ r.rank.toFixed(2) }}</span></div>
        <pre class="hit-body">{{ r.content }}</pre>
      </article>
    </section>

    <!-- Dán từ Excel -->
    <div v-if="pasteOpen" class="modal-bg" @click.self="pasteOpen = null">
      <div class="modal" role="dialog" aria-modal="true" aria-labelledby="paste-title">
        <h3 id="paste-title" class="modal-title">Dán từ Excel / Google Sheets</h3>
        <p class="hint">
          Chép các ô trong bảng tính rồi dán vào đây, mỗi dòng một {{ pasteOpen === 'price' ? 'sản phẩm: Tên | Giá | Ghi chú' : 'câu: Câu hỏi | Câu trả lời' }}.
          Các dòng dán được <b>thêm</b> vào cuối danh sách.
        </p>
        <textarea v-model="pasteText" class="inp ta big" rows="10" aria-label="Nội dung dán"></textarea>
        <div class="modal-foot">
          <button class="btn" @click="pasteOpen = null">Huỷ</button>
          <button class="btn primary" :disabled="!pasteText.trim()" @click="applyPaste">Thêm</button>
        </div>
      </div>
    </div>

    <!-- Xem các đoạn -->
    <div v-if="viewing" class="modal-bg" @click.self="viewing = null">
      <div class="modal wide" role="dialog" aria-modal="true" aria-labelledby="chunks-title">
        <h3 id="chunks-title" class="modal-title">{{ viewing.doc.title }} — {{ viewing.chunks.length }} đoạn AI đọc được</h3>
        <div class="chunks">
          <pre v-for="c in viewing.chunks" :key="c.id" class="hit-body">{{ c.content }}</pre>
        </div>
        <div class="modal-foot"><button class="btn" @click="viewing = null">Đóng</button></div>
      </div>
    </div>
  </div>
</template>

<script setup lang="ts">
import { computed, onMounted, reactive, ref } from 'vue';
import { api } from '@/api';
import { useToast } from '@/composables/use-toast';

/** embedded: nằm trong trang Cài đặt AI (ảnh B5) → trang đó đã có tiêu đề. */
withDefaults(defineProps<{ embedded?: boolean }>(), { embedded: false });

interface Doc { id: string; title: string; kind: string; status: string; fileName: string | null; chunkCount: number; updatedAt: string }
interface Hit { chunkId: string; docId: string; title: string; kind: string; content: string; rank: number }
interface PriceRowEdit { name: string; priceText: string; note: string }
interface FaqRowEdit { q: string; a: string }

const TABS = [
  { id: 'price', label: 'Bảng giá' },
  { id: 'faq', label: 'Câu hỏi thường gặp' },
  { id: 'docs', label: 'Tài liệu' },
  { id: 'search', label: 'Thử tìm' },
] as const;
const KIND_VI: Record<string, string> = { price_list: 'Bảng giá', faq: 'Câu hỏi thường gặp', document: 'Tài liệu' };

const toast = useToast();
const tab = ref<(typeof TABS)[number]['id']>('price');
const error = ref('');
const saving = ref(false);
const docs = ref<Doc[]>([]);
const price = reactive({ title: 'Bảng giá', status: null as string | null, rows: [] as PriceRowEdit[] });
const faq = reactive({ title: 'Câu hỏi thường gặp', status: null as string | null, rows: [] as FaqRowEdit[] });
const fileEl = ref<HTMLInputElement | null>(null);
const file = ref<File | null>(null);
const uploadTitle = ref('');
const uploading = ref(false);
const q = ref('');
const results = ref<Hit[]>([]);
const searching = ref(false);
const searched = ref(false);
const pasteOpen = ref<'price' | 'faq' | null>(null);
const pasteText = ref('');
const viewing = ref<{ doc: Doc; chunks: Array<{ id: string; content: string }> } | null>(null);

const activeDocs = computed(() => docs.value.filter((d) => d.status === 'active'));
const activeChunks = computed(() => activeDocs.value.reduce((n, d) => n + d.chunkCount, 0));

function errMsg(err: unknown, fallback: string): string {
  return (err as { response?: { data?: { error?: string } } }).response?.data?.error || fallback;
}

/** "15.900.000", "15,9tr", "990k", "15 triệu" → số đồng; không đọc được → null. */
function parsePrice(text: string): number | null {
  const t = text.trim().toLowerCase().replace(/\s+/g, '').replace(/(đ|vnd|vnđ|đồng)$/, '');
  if (!t) return null;
  const m = t.match(/^(\d+(?:[.,]\d+)?)(tr|triệu|trieu|m|k|nghìn|nghin|ngàn)$/);
  if (m) {
    const n = Number(m[1]!.replace(',', '.'));
    return Math.round(n * (/^(k|nghìn|nghin|ngàn)$/.test(m[2]!) ? 1_000 : 1_000_000));
  }
  if (!/^[\d.,]+$/.test(t)) return null;
  return Number(t.replace(/[.,]/g, ''));
}
function fmtPriceText(text: string): string {
  const n = parsePrice(text);
  return n === null ? text : n.toLocaleString('vi-VN');
}
function fmtDate(iso: string): string {
  return new Date(iso).toLocaleString('vi-VN', { day: '2-digit', month: '2-digit', year: 'numeric', hour: '2-digit', minute: '2-digit' });
}

async function loadAll() {
  error.value = '';
  try {
    const [d, p, f] = await Promise.all([api.get('/knowledge/docs'), api.get('/knowledge/price-list'), api.get('/knowledge/faq')]);
    docs.value = d.data.docs;
    Object.assign(price, {
      title: p.data.title, status: p.data.status,
      rows: (p.data.rows as Array<{ name: string; priceVnd: number; note?: string }>).map((r) => ({ name: r.name, priceText: r.priceVnd.toLocaleString('vi-VN'), note: r.note ?? '' })),
    });
    Object.assign(faq, { title: f.data.title, status: f.data.status, rows: (f.data.rows as FaqRowEdit[]).map((r) => ({ ...r })) });
  } catch (err) {
    error.value = errMsg(err, 'Không tải được kho tri thức');
  }
}

async function reloadDocs() {
  try { docs.value = (await api.get('/knowledge/docs')).data.docs; } catch { /* giữ danh sách cũ */ }
}

async function savePrice() {
  const rows = price.rows.filter((r) => r.name.trim() || r.priceText.trim());
  for (const [i, r] of rows.entries()) {
    if (parsePrice(r.priceText) === null) { toast.push(`Dòng ${i + 1}: giá "${r.priceText}" không đọc được`, 'error', 5000); return; }
  }
  saving.value = true;
  try {
    await api.put('/knowledge/price-list', {
      title: price.title,
      rows: rows.map((r) => ({ name: r.name, priceVnd: parsePrice(r.priceText), ...(r.note.trim() ? { note: r.note } : {}) })),
    });
    price.rows = rows;
    price.status ??= 'active';
    toast.push('Đã lưu bảng giá — AI dùng ngay từ tin tiếp theo', 'success', 3000);
    await reloadDocs();
  } catch (err) {
    toast.push(errMsg(err, 'Không lưu được bảng giá'), 'error', 6000);
  } finally {
    saving.value = false;
  }
}

async function saveFaq() {
  const rows = faq.rows.filter((r) => r.q.trim() || r.a.trim());
  saving.value = true;
  try {
    await api.put('/knowledge/faq', { title: faq.title, rows });
    faq.rows = rows;
    faq.status ??= 'active';
    toast.push('Đã lưu câu hỏi thường gặp', 'success', 3000);
    await reloadDocs();
  } catch (err) {
    toast.push(errMsg(err, 'Không lưu được câu hỏi'), 'error', 6000);
  } finally {
    saving.value = false;
  }
}

function applyPaste() {
  const lines = pasteText.value.split(/\r?\n/).map((l) => l.split('\t').map((c) => c.trim())).filter((c) => c.some(Boolean));
  let added = 0;
  if (pasteOpen.value === 'price') {
    // Bỏ dòng tiêu đề kiểu "Tên | Giá" (cột giá không phải số)
    for (const [name = '', p = '', note = ''] of lines) {
      if (parsePrice(p) === null && /giá|gia|price/i.test(p)) continue;
      price.rows.push({ name, priceText: fmtPriceText(p), note });
      added++;
    }
  } else {
    for (const [q1 = '', a = ''] of lines) {
      if (/^(câu hỏi|hỏi|question)$/i.test(q1) && /^(câu trả lời|trả lời|đáp|answer)$/i.test(a)) continue;
      faq.rows.push({ q: q1, a });
      added++;
    }
  }
  toast.push(`Đã thêm ${added} dòng — nhớ bấm Lưu`, 'default', 3000);
  pasteText.value = '';
  pasteOpen.value = null;
}

function pickFile(e: Event) {
  const f = (e.target as HTMLInputElement).files?.[0] ?? null;
  if (f && f.size > 10 * 1024 * 1024) { toast.push('Tệp quá 10 MB', 'error', 4000); (e.target as HTMLInputElement).value = ''; file.value = null; return; }
  file.value = f;
}

async function upload() {
  if (!file.value) return;
  uploading.value = true;
  try {
    const form = new FormData();
    form.append('title', uploadTitle.value);
    form.append('file', file.value);
    const { data } = await api.post('/knowledge/docs/upload', form);
    toast.push(`Đã nạp "${data.doc.title}" — ${data.doc.chunkCount} đoạn`, 'success', 3000);
    file.value = null;
    uploadTitle.value = '';
    if (fileEl.value) fileEl.value.value = '';
    await reloadDocs();
  } catch (err) {
    toast.push(errMsg(err, 'Không nạp được tệp'), 'error', 6000);
  } finally {
    uploading.value = false;
  }
}

async function toggle(d: Doc) {
  const status = d.status === 'active' ? 'archived' : 'active';
  try {
    await api.patch(`/knowledge/docs/${d.id}`, { status });
    d.status = status;
    if (d.kind === 'price_list') price.status = status;
    if (d.kind === 'faq') faq.status = status;
  } catch (err) {
    toast.push(errMsg(err, 'Không đổi được'), 'error', 4000);
  }
}

async function remove(d: Doc) {
  if (!window.confirm(`Xoá hẳn "${d.title}" khỏi kho? AI sẽ không dùng tài liệu này nữa. Không hoàn tác được — muốn tạm ngưng thì tắt công tắc thay vì xoá.`)) return;
  try {
    await api.delete(`/knowledge/docs/${d.id}`);
    docs.value = docs.value.filter((x) => x.id !== d.id);
    if (d.kind === 'price_list') Object.assign(price, { status: null, rows: [] });
    if (d.kind === 'faq') Object.assign(faq, { status: null, rows: [] });
    toast.push('Đã xoá', 'success', 2000);
  } catch (err) {
    toast.push(errMsg(err, 'Không xoá được'), 'error', 4000);
  }
}

async function openChunks(d: Doc) {
  try {
    viewing.value = (await api.get(`/knowledge/docs/${d.id}`)).data;
  } catch (err) {
    toast.push(errMsg(err, 'Không mở được tài liệu'), 'error', 4000);
  }
}

async function search() {
  searching.value = true;
  try {
    results.value = (await api.get('/knowledge/search', { params: { q: q.value } })).data.results;
    searched.value = true;
  } catch (err) {
    toast.push(errMsg(err, 'Không tìm được'), 'error', 4000);
  } finally {
    searching.value = false;
  }
}

onMounted(loadAll);
</script>

<style scoped>
.kb { padding: 8px 4px 32px; color: var(--omni-text); width: 100%; max-width: 1100px; box-sizing: border-box; }
.kb-head { margin-bottom: 16px; }
.kb-title { font-size: 26px; font-weight: 700; margin: 0; letter-spacing: -0.01em; }
.kb-desc { color: var(--omni-text-2); margin: 4px 0 0; font-size: 14px; }
.kb-stat { color: var(--omni-ai-text); font-size: 12.5px; margin: 8px 0 0; }

.tabs { display: flex; gap: 4px; border-bottom: 1px solid var(--omni-border); margin-bottom: 16px; }
.tab { background: none; border: 0; border-bottom: 2px solid transparent; padding: 10px 14px; font-size: 14px; font-weight: 600; color: var(--omni-text-2); cursor: pointer; }
.tab.on { color: var(--omni-primary); border-bottom-color: var(--omni-primary); }

.kb-panel { background: var(--omni-surface); border: 1px solid var(--omni-border); border-radius: 14px; padding: 20px; }
.row-head { display: flex; align-items: center; gap: 12px; margin-bottom: 12px; }
.title-inp { max-width: 360px; font-weight: 600; }

.inp { width: 100%; height: 34px; border: 1px solid var(--omni-border); border-radius: 8px; padding: 0 10px; font-size: 13.5px; background: var(--omni-surface); color: var(--omni-text); box-sizing: border-box; }
.inp:focus { outline: none; border-color: var(--omni-primary); box-shadow: 0 0 0 3px #EEF2FF; }
.inp.num { text-align: right; }
.inp.ta { height: auto; padding: 8px 10px; resize: vertical; font-family: inherit; line-height: 1.5; }
.inp.ta.big { font-family: ui-monospace, monospace; font-size: 12.5px; }

.grid { width: 100%; border-collapse: collapse; font-size: 13.5px; table-layout: fixed; }
.grid:not(.docs) th:first-child { width: 42%; }
.grid th:last-child { width: 44px; }
.grid.docs th:nth-child(2) { width: 150px; } .grid.docs th:nth-child(4) { width: 140px; } .grid.docs th:nth-child(5) { width: 70px; }
.grid th { text-align: left; font-size: 12px; font-weight: 600; color: var(--omni-text-2); padding: 6px 8px; border-bottom: 1px solid var(--omni-border); }
.grid td { padding: 6px 8px; border-bottom: 1px solid var(--omni-border); vertical-align: middle; }
.grid th.num, .grid td.num { text-align: right; width: 160px; }
.grid.docs td.num { width: 80px; }
.grid tr.dim td { color: var(--omni-text-3); }
.sub { font-size: 12px; color: var(--omni-text-3); }
.empty { color: var(--omni-text-3); font-size: 13px; text-align: center; padding: 16px 0; }

.qa { display: flex; gap: 10px; align-items: flex-start; padding: 10px 0; border-bottom: 1px solid var(--omni-border); }
.qa-n { width: 24px; color: var(--omni-text-3); font-size: 12.5px; padding-top: 8px; text-align: right; flex-shrink: 0; }
.qa-body { flex: 1; display: grid; gap: 6px; }

.actions { display: flex; gap: 8px; align-items: center; margin-top: 14px; }
.grow { flex: 1; }
.upload { display: flex; gap: 8px; align-items: center; }
.upload .inp { flex: 1; }
.file { font-size: 13px; max-width: 280px; }

.btn { display: inline-flex; align-items: center; gap: 6px; height: 36px; padding: 0 14px; border-radius: 8px; border: 1px solid var(--omni-border); background: var(--omni-surface); color: var(--omni-text); font-size: 13.5px; font-weight: 600; cursor: pointer; white-space: nowrap; }
.btn:hover:not(:disabled) { border-color: var(--omni-text-3); }
.btn:disabled { opacity: .6; cursor: default; }
.btn.primary { background: var(--omni-primary); border-color: var(--omni-primary); color: var(--omni-on-primary); }
.btn.primary:hover:not(:disabled) { background: var(--omni-primary-hover); }
.kb-icon { background: none; border: 0; color: var(--omni-text-3); cursor: pointer; font-size: 14px; padding: 4px 6px; border-radius: 6px; }
.kb-icon:hover { color: var(--omni-danger); background: var(--omni-danger-soft); }
.link { background: none; border: 0; color: var(--omni-primary); font-weight: 600; cursor: pointer; padding: 0 4px; font-size: inherit; }
.link.left { padding: 0; text-align: left; }

.hint { font-size: 12px; color: var(--omni-text-3); margin: 8px 0 0; }
.alert { padding: 10px 12px; border-radius: 8px; font-size: 13px; margin: 0 0 16px; }
.alert.bad { background: var(--omni-danger-soft); color: var(--omni-danger); }
.pill { display: inline-flex; align-items: center; height: 26px; padding: 0 10px; border-radius: 7px; font-size: 12px; font-weight: 600; }
.pill.off { background: var(--omni-surface); color: var(--omni-text-2); border: 1px solid var(--omni-border); }

.switch { position: relative; display: inline-block; width: 36px; height: 20px; cursor: pointer; }
.switch input { opacity: 0; width: 0; height: 0; }
.switch span { position: absolute; inset: 0; background: var(--omni-border); border-radius: 20px; transition: .15s; }
.switch span::before { content: ''; position: absolute; width: 16px; height: 16px; left: 2px; top: 2px; background: var(--omni-surface); border-radius: 50%; transition: .15s; }
.switch input:checked + span { background: var(--omni-primary); }
.switch input:checked + span::before { transform: translateX(16px); }
.switch input:focus-visible + span { box-shadow: 0 0 0 3px #C7D2FE; }

.hit { border: 1px solid var(--omni-border); border-radius: 10px; padding: 12px; margin-top: 10px; }
.hit-head { display: flex; gap: 10px; align-items: baseline; }
.hit-body { white-space: pre-wrap; font-family: inherit; font-size: 13px; color: var(--omni-text); margin: 6px 0 0; line-height: 1.55; }

.modal-bg { position: fixed; inset: 0; background: rgba(15, 23, 42, .35); display: flex; align-items: center; justify-content: center; z-index: 2000; }
.modal { background: var(--omni-surface); border-radius: 14px; padding: 20px; width: min(600px, calc(100vw - 32px)); box-shadow: 0 20px 50px rgba(15, 23, 42, .2); }
.modal.wide { width: min(820px, calc(100vw - 32px)); }
.modal-title { font-size: 18px; font-weight: 700; margin: 0 0 12px; }
.modal-foot { display: flex; justify-content: flex-end; gap: 8px; margin-top: 12px; }
.chunks { max-height: 60vh; overflow-y: auto; display: grid; gap: 8px; }
.chunks .hit-body { border: 1px solid var(--omni-border); border-radius: 8px; padding: 10px; margin: 0; }

@media (max-width: 720px) {
  .upload { flex-direction: column; align-items: stretch; }
  .grid th.num, .grid td.num { width: auto; }
}
</style>
