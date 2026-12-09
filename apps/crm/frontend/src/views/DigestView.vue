<!-- TAKI OmniChat · Lô 8 (09/12/2026, Sếp chốt "gửi app"): Bản tin tổng kết (/ban-tin, chỉ chủ và quản trị).
     Máy chủ tự tạo 08:00 (hôm qua), 18:00 (hôm nay), 08:00 thứ Hai (tuần trước) — dashboard/digest.ts.
     Số lấy từ Tổng quan quản trị bằng khuôn cố định, không gọi AI viết. Trái: danh sách; phải: bản đang mở. -->
<template>
  <div class="dg">
    <header class="dg-head">
      <div>
        <h1>Bản tin tổng kết</h1>
        <p class="sub">Tự gửi 8 giờ sáng, 6 giờ chiều và sáng thứ Hai. Số lấy từ <router-link class="link" to="/admin">Tổng quan quản trị</router-link>.</p>
      </div>
      <div class="head-actions" role="group" aria-label="Tạo bản tin ngay">
        <button v-for="k in KINDS" :key="k.kind" type="button" class="btn" :disabled="making" @click="make(k.kind)">{{ k.label }}</button>
      </div>
    </header>

    <p v-if="error" class="err" role="alert">{{ error }} <button class="link" @click="load">Thử lại</button></p>

    <div class="dg-body">
      <nav class="dg-list" aria-label="Các bản tin">
        <p v-if="loading && !items.length" class="muted sm">Đang tải…</p>
        <p v-else-if="!items.length" class="muted sm">Chưa có bản tin nào. Bản đầu tiên tới lúc 8 giờ sáng, hoặc bấm nút ở trên để tạo ngay.</p>
        <button
          v-for="d in items"
          :key="d.id"
          type="button"
          class="dg-item"
          :class="{ on: d.id === openId, unread: !d.read }"
          :aria-current="d.id === openId ? 'true' : undefined"
          @click="open(d.id)"
        >
          <span class="dg-kind" :class="d.kind">{{ d.kindLabel }}</span>
          <span class="dg-item-t">{{ d.title.replace(`${d.kindLabel} `, '') }}</span>
          <span v-if="!d.read" class="dg-new" aria-label="chưa đọc"></span>
        </button>
      </nav>

      <article v-if="cur" class="dg-doc" aria-live="polite">
        <p class="dg-meta">{{ cur.kindLabel }} · tạo lúc {{ when(cur.createdAt) }}</p>
        <h2>{{ cur.title }}</h2>
        <p class="dg-headline">{{ cur.headline }}</p>
        <section v-for="(s, i) in cur.sections" :key="i" class="dg-sec">
          <h3>{{ s.title }}</h3>
          <ul>
            <li v-for="(it, j) in s.items" :key="j" :class="it.tone">
              <span class="dot" aria-hidden="true"></span>
              <router-link v-if="it.to" :to="it.to" class="dg-go">{{ it.text }} ›</router-link>
              <span v-else>{{ it.text }}</span>
            </li>
          </ul>
        </section>
      </article>
    </div>
  </div>
</template>

<script setup lang="ts">
import { computed, onMounted, ref } from 'vue';
import { useRoute, useRouter } from 'vue-router';
import { api } from '@/api';
import { apiErrorText } from '@/composables/use-ai-handling';
import { useToast } from '@/composables/use-toast';

type Kind = 'morning' | 'evening' | 'weekly';
interface Item { text: string; tone?: 'danger' | 'warning' | 'good' | 'info'; to?: string }
interface Digest {
  id: string; kind: Kind; kindLabel: string; periodKey: string; from: string; to: string;
  title: string; headline: string; sections: { title: string; items: Item[] }[]; createdAt: string; read: boolean;
}
const KINDS: { kind: Kind; label: string }[] = [
  { kind: 'morning', label: 'Tạo bản sáng' },
  { kind: 'evening', label: 'Tạo bản chiều' },
  { kind: 'weekly', label: 'Tạo bản tuần' },
];

const route = useRoute();
const router = useRouter();
const toast = useToast();
const items = ref<Digest[]>([]);
const openId = ref<string | null>(null);
const loading = ref(false);
const making = ref(false);
const error = ref('');
const cur = computed(() => items.value.find((d) => d.id === openId.value) ?? null);

async function load() {
  loading.value = true;
  error.value = '';
  try {
    const { data } = await api.get('/digests');
    items.value = data.items;
    const want = typeof route.query.id === 'string' ? route.query.id : null;
    const first = (want && items.value.some((d) => d.id === want)) ? want : items.value[0]?.id ?? null;
    if (first) await open(first);
  } catch (err) {
    error.value = apiErrorText(err, 'Chưa tải được bản tin.');
  } finally {
    loading.value = false;
  }
}

async function open(id: string) {
  openId.value = id;
  if (route.query.id !== id) void router.replace({ query: { ...route.query, id } });
  const d = items.value.find((x) => x.id === id);
  if (d && !d.read) {
    try {
      await api.get(`/digests/${id}`); // đánh dấu đã đọc
      d.read = true;
    } catch { /* không chặn việc xem */ }
  }
}

async function make(kind: Kind) {
  making.value = true;
  try {
    const { data } = await api.post('/digests', { kind });
    const d = data.digest as Digest;
    if (!items.value.some((x) => x.id === d.id)) items.value.unshift(d);
    await open(d.id);
    toast.success(data.created ? 'Đã tạo bản tin' : 'Bản tin này đã có hôm nay, mở lại bản đó');
  } catch (err) {
    toast.error(apiErrorText(err, 'Chưa tạo được bản tin'));
  } finally {
    making.value = false;
  }
}

function when(iso: string) {
  return new Date(iso).toLocaleString('vi-VN', { timeZone: 'Asia/Ho_Chi_Minh', hour: '2-digit', minute: '2-digit', day: '2-digit', month: '2-digit' });
}

onMounted(load);
</script>

<style scoped>
.dg { max-width: 1180px; margin: 0 auto; padding: 8px 4px 24px; color: var(--omni-text); }
.dg-head { display: flex; align-items: flex-start; justify-content: space-between; gap: 16px; margin-bottom: 16px; flex-wrap: wrap; }
h1 { font-size: 28px; font-weight: 700; margin: 0; letter-spacing: -0.01em; }
h2 { font-size: 20px; font-weight: 700; margin: 2px 0 8px; }
h3 { font-size: 13px; font-weight: 700; color: var(--omni-text-2); text-transform: uppercase; letter-spacing: .04em; margin: 0 0 8px; }
.sub { margin: 4px 0 0; color: var(--omni-text-2); font-size: 14px; }
.head-actions { display: flex; gap: 8px; flex-wrap: wrap; }
.btn { border-radius: var(--omni-radius-btn, 10px); padding: 8px 14px; font-weight: 600; font-size: 14px; border: 1px solid var(--omni-border); background: var(--omni-surface); color: var(--omni-text); cursor: pointer; }
.btn:disabled { opacity: .6; cursor: default; }
.link { background: none; border: 0; color: var(--omni-primary); font-weight: 600; cursor: pointer; padding: 0; text-decoration: none; }
.muted { color: var(--omni-text-2); }
.sm { font-size: 13px; line-height: 1.5; }
.err { color: var(--omni-danger); font-size: 14px; }

.dg-body { display: grid; grid-template-columns: 280px 1fr; gap: 16px; align-items: start; }
.dg-list { display: flex; flex-direction: column; gap: 4px; padding: 8px; border: 1px solid var(--omni-border); border-radius: 14px; background: var(--omni-surface); max-height: calc(100vh - 200px); overflow: auto; }
.dg-item { position: relative; display: flex; flex-direction: column; align-items: flex-start; gap: 3px; width: 100%; text-align: left; padding: 9px 26px 9px 10px; border: 0; border-radius: 10px; background: transparent; font: inherit; color: var(--omni-text); cursor: pointer; }
.dg-item:hover { background: var(--omni-surface-2); }
.dg-item.on { background: var(--omni-primary-soft, var(--omni-surface-2)); }
.dg-item:focus-visible { outline: 2px solid var(--omni-primary); outline-offset: 1px; }
.dg-item-t { font-size: 13px; color: var(--omni-text-2); }
.dg-item.unread .dg-item-t { color: var(--omni-text); font-weight: 600; }
.dg-kind { font-size: 11.5px; font-weight: 700; padding: 1px 8px; border-radius: 999px; background: var(--omni-surface-2); color: var(--omni-text-2); }
.dg-kind.morning { background: var(--omni-warning-soft); color: var(--omni-text); }
.dg-kind.evening { background: var(--omni-info-soft, var(--omni-surface-2)); color: var(--omni-text); }
.dg-kind.weekly { background: var(--omni-ai-soft); color: var(--omni-text); }
.dg-new { position: absolute; right: 10px; top: 14px; width: 8px; height: 8px; border-radius: 50%; background: var(--omni-primary); }

.dg-doc { padding: 20px 24px; border: 1px solid var(--omni-border); border-radius: 14px; background: var(--omni-surface); }
.dg-meta { margin: 0; font-size: 12.5px; color: var(--omni-text-2); }
.dg-headline { margin: 0 0 18px; font-size: 15px; line-height: 1.55; padding: 12px 14px; border-radius: 10px; background: var(--omni-surface-2); }
.dg-sec + .dg-sec { margin-top: 18px; }
.dg-sec ul { list-style: none; margin: 0; padding: 0; display: flex; flex-direction: column; gap: 6px; }
.dg-sec li { display: flex; align-items: baseline; gap: 10px; font-size: 14px; line-height: 1.5; }
.dg-sec .dot { width: 7px; height: 7px; border-radius: 50%; flex-shrink: 0; background: var(--omni-text-3); transform: translateY(-1px); }
.dg-sec li.danger .dot { background: var(--omni-danger); }
.dg-sec li.warning .dot { background: var(--omni-warning); }
.dg-sec li.info .dot { background: var(--omni-info); }
.dg-sec li.good .dot { background: var(--omni-success); }
.dg-go { color: var(--omni-text); text-decoration: none; border-bottom: 1px dashed var(--omni-border-strong, var(--omni-border)); }
.dg-go:hover { color: var(--omni-primary); }

@media (max-width: 860px) {
  .dg-body { grid-template-columns: 1fr; }
  .dg-list { max-height: 220px; }
  .dg-doc { padding: 16px; }
}
</style>
