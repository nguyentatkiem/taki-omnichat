<!-- Đã sửa bởi TAKI Academy — 08/12/2026 — Lô 2c: tách 2 phần (part="channels" trên danh sách, part="more" trong nút Bộ lọc). -->
<!-- Đã sửa bởi TAKI Academy — 07/12/2026 — GĐ2: hàng chip lọc kênh. -->
<template>
  <div class="cfb" :class="`cfb-part-${part}`">
    <!-- ⓪ GĐ2 — chip lọc kênh, cuộn ngang, chấm màu nhận diện kênh -->
    <div v-if="part !== 'more'" class="cfb-channels" role="tablist" aria-label="Lọc theo kênh">
      <button
        v-for="chip in CHANNEL_FILTER_CHIPS"
        :key="chip.key"
        class="ch-chip"
        :class="{ active: (filters.state.channel || 'all') === chip.key }"
        role="tab"
        :aria-selected="(filters.state.channel || 'all') === chip.key"
        @click="filters.setChannel(chip.key)"
      >
        <span v-if="chip.key !== 'all'" class="ch-dot" :style="{ background: CHANNELS[chip.key].background }"></span>
        {{ chip.label }}
      </button>
    </div>

    <!-- ① Quick pills row — soft button, no icon, count fixed-slot tránh nhảy UI -->
    <template v-if="part !== 'channels'">
    <div class="cfb-pills-wrap">
      <div class="cfb-pills">
        <button
          class="pill alert"
          :class="{ active: filters.state.quickPills.has('unread') }"
          @click="filters.toggleQuickPill('unread')"
        >
          <span class="pill-label">Chưa đọc</span>
          <span class="count">{{ counts.unread ?? 0 }}</span>
        </button>
        <button
          class="pill warning"
          :class="{ active: filters.state.quickPills.has('unanswered') }"
          @click="filters.toggleQuickPill('unanswered')"
        >
          <span class="pill-label">Chưa rep</span>
          <span class="count">{{ counts.unanswered ?? 0 }}</span>
        </button>
        <button
          class="pill danger"
          :class="{ active: filters.state.quickPills.has('stuck') }"
          @click="filters.toggleQuickPill('stuck')"
        >
          <span class="pill-label">Đình trệ</span>
          <span class="count">{{ counts.stuck ?? 0 }}</span>
        </button>
        <button
          class="pill success"
          :class="{ active: filters.state.quickPills.has('ready') }"
          @click="filters.toggleQuickPill('ready')"
        >
          <span class="pill-label">Sẵn sàng</span>
          <span class="count">{{ counts.ready ?? 0 }}</span>
        </button>
      </div>
    </div>

    <!-- ② 4 tabs row — Main Tab style, chia 4 equal, KHÔNG icon KHÔNG count.
         User spec: "Đây dạng Main Tab — fix size không cần đếm số hội thoại". -->
    <div class="cfb-tabs main-tab-style">
      <button
        v-for="tab in TABS"
        :key="tab.key"
        class="cfb-tab"
        :class="{ active: filters.state.activeTab === tab.key }"
        @click="setActiveTab(tab.key)"
        :title="tab.tooltip"
      >
        <span class="tab-label">{{ tab.label }}</span>
      </button>
    </div>

    <!-- ③ Mini counter + sort row — half height, muted -->
    <div class="cfb-mini">
      <span class="mini-count">
        <strong>{{ totalCount }}</strong> hội thoại
        <template v-if="counts.unread">
          <span class="dot">·</span>
          <span class="accent">{{ counts.unread }} chưa đọc</span>
        </template>
      </span>
      <button class="mini-sort" @click="toggleSort">
        {{ filters.state.sortMode === 'unread-first' ? 'Chưa đọc lên trên' : 'Mới nhất lên trên' }}
        <svg class="ic" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="3" stroke-linecap="round" stroke-linejoin="round"><polyline points="6 9 12 15 18 9" /></svg>
      </button>
    </div>
    </template>
  </div>
</template>

<script setup lang="ts">
import { CHANNELS, CHANNEL_FILTER_CHIPS } from '@/constants/channels';

const props = withDefaults(defineProps<{
  /** 'channels' = chỉ chip kênh; 'more' = các lọc phụ (trong nút Bộ lọc); 'all' = như cũ. */
  part?: 'all' | 'channels' | 'more';
  filters: any;
  totalCount: number;
  counts: {
    unread?: number;
    unanswered?: number;
    stuck?: number;
    ready?: number;
    individual?: number;
    group?: number;
    main?: number;
    other?: number;
  };
}>(), { part: 'all' });


type TabKey = 'personal' | 'group' | 'main' | 'other';

const TABS: Array<{
  key: TabKey;
  label: string;
  tooltip: string;
}> = [
  { key: 'personal', label: 'Cá nhân', tooltip: 'Chỉ hội thoại 1-1 (user với user)' },
  { key: 'group',    label: 'Nhóm',    tooltip: 'Chỉ hội thoại nhóm' },
  { key: 'main',     label: 'Chính',   tooltip: 'Hộp thư chính (cả user lẫn nhóm)' },
  { key: 'other',    label: 'Khác',    tooltip: 'Hội thoại đã move qua Khác' },
];

function setActiveTab(key: TabKey) {
  // Single-active: tab khác sẽ tự deselect.
  props.filters.state.activeTab = key;
}

function toggleSort() {
  props.filters.setSortMode(
    props.filters.state.sortMode === 'unread-first' ? 'recent' : 'unread-first'
  );
}
</script>

<style scoped>
/* GĐ2 — chip lọc kênh */
.cfb-channels {
  display: flex;
  gap: 6px;
  padding: 12px 16px 2px;
  overflow-x: auto;
  scrollbar-width: none;
}
.cfb-channels::-webkit-scrollbar { display: none; }
.ch-chip {
  display: inline-flex;
  align-items: center;
  gap: 5px;
  flex-shrink: 0;
  height: 30px;
  padding: 0 12px;
  border: 1px solid var(--omni-border);
  border-radius: var(--omni-radius-btn);
  background: var(--omni-surface);
  color: var(--omni-text);
  font-family: inherit;
  font-size: 12.5px;
  font-weight: 500;
  cursor: pointer;
  transition: background .12s, border-color .12s, color .12s;
}
.ch-chip:hover { background: var(--omni-surface-2); }
.ch-chip.active { background: var(--omni-primary-soft); border-color: transparent; color: var(--omni-primary); font-weight: 600; }
.ch-chip:focus-visible { outline: 2px solid var(--omni-primary); outline-offset: 1px; }
.ch-dot { width: 8px; height: 8px; border-radius: 50%; flex-shrink: 0; }

.cfb {
  background: var(--omni-surface);
  flex-shrink: 0;
}
.cfb-part-more { background: transparent; }

/* ① Quick pills — 4 pills chia ĐỀU, vừa khít khung cột 2, KHÔNG scroll ngang */
.cfb-pills-wrap {
  border-bottom: 1px solid var(--omni-border);
}
.cfb-pills {
  display: flex;
  gap: 4px;
  padding: 7px 10px;
  align-items: center;
}

/* Pill: 2-line layout (label trên, count dưới) — fit gọn trong ~76px/pill
   Cách này tránh ellipsis label "Chưa đọc" → "Ch..." khi cột 2 hẹp. */
.pill {
  flex: 1 1 0;
  min-width: 0;
  display: flex;
  flex-direction: column;
  align-items: center;
  justify-content: center;
  gap: 1px;
  padding: 5px 4px 4px;
  border-radius: 10px;
  font-weight: 500;
  cursor: pointer;
  transition: background-color 0.18s ease, border-color 0.18s ease, color 0.18s ease;
  border: 1px solid var(--omni-border);
  background: var(--omni-surface);
  color: var(--omni-text-2);
  font-family: inherit;
  line-height: 1.2;
}
.pill .pill-label {
  font-size: 10.5px;
  white-space: nowrap;
}
.pill:hover {
  background: var(--omni-surface-2);
  border-color: var(--omni-border);
  color: var(--omni-text);
}
.pill .pill-label {
  font-weight: 500;
}

/* Active state: light tint + colored border (no dark solid bg) */
.pill.alert.active {
  background: var(--omni-danger-soft);
  border-color: color-mix(in srgb, var(--omni-danger) 45%, transparent);
  color: var(--omni-danger);
  font-weight: 600;
}
.pill.warning.active {
  background: var(--omni-warning-soft);
  border-color: color-mix(in srgb, var(--omni-warning) 55%, transparent);
  color: var(--omni-warning);
  font-weight: 600;
}
.pill.danger.active {
  background: var(--omni-danger-soft);
  border-color: var(--omni-danger);
  color: var(--omni-danger);
  font-weight: 600;
}
.pill.success.active {
  background: var(--omni-success-soft);
  border-color: color-mix(in srgb, var(--omni-success) 45%, transparent);
  color: var(--omni-success);
  font-weight: 600;
}

/* Count: fixed slot, monospace tiny, always visible */
/* Count dưới label (2-line layout) — compact, đậm */
.pill .count {
  color: var(--omni-text-2);
  font-size: 11px;
  font-weight: 700;
  font-variant-numeric: tabular-nums;
  line-height: 1.1;
  transition: color 0.18s ease;
}
/* Active state: count inherit accent color (không cần background — 2-line clean) */
.pill.alert.active .count { color: var(--omni-danger); }
.pill.warning.active .count { color: var(--omni-warning); }
.pill.danger.active .count { color: var(--omni-danger); }
.pill.success.active .count { color: var(--omni-success); }

/* ② Main Tab style — 4 tabs prominent, fix size, KHÔNG count */
.cfb-tabs.main-tab-style {
  display: grid;
  grid-template-columns: repeat(4, 1fr);
  padding: 6px;
  margin: 8px 10px 0;
  background: var(--omni-surface-2);
  border-radius: 10px;
  gap: 2px;
  border-bottom: none;
}
.cfb-tabs.main-tab-style .cfb-tab {
  padding: 7px 4px;
  text-align: center;
  font-size: 12.5px;
  font-weight: 600;
  color: var(--omni-text-2);
  cursor: pointer;
  border: none;
  background: transparent;
  border-radius: 7px;
  transition: background-color 0.18s ease, color 0.18s ease, box-shadow 0.18s ease;
  display: flex;
  align-items: center;
  justify-content: center;
  white-space: nowrap;
  overflow: hidden;
  font-family: inherit;
}
.cfb-tabs.main-tab-style .cfb-tab:hover {
  background: color-mix(in srgb, var(--omni-surface) 60%, transparent);
  color: var(--omni-primary);
}
.cfb-tabs.main-tab-style .cfb-tab.active {
  background: var(--omni-surface);
  color: var(--omni-primary);
  box-shadow: 0 1px 3px rgba(0, 0, 0, 0.08), 0 0 0 1px rgba(99, 102, 241, 0.1);
}
.cfb-tab .tab-label {
  overflow: hidden;
  text-overflow: ellipsis;
}
/* Bottom border thay cho tabs section sau khi đổi sang main-tab pill style */
.cfb-tabs.main-tab-style + .cfb-mini {
  margin-top: 8px;
}

/* ④ Mini row — half height, muted */
.cfb-mini {
  display: flex;
  justify-content: space-between;
  align-items: center;
  padding: 4px 14px;
  background: var(--omni-surface-2);
  font-size: 10.5px;
  color: var(--omni-text-3);
  border-bottom: 1px solid var(--omni-border);
  min-height: 22px;
}
.mini-count strong { color: var(--omni-text-2); font-weight: 600; }
.mini-count .dot { margin: 0 4px; color: var(--omni-text-3); }
.mini-count .accent { color: var(--omni-danger); font-weight: 600; }
.mini-sort {
  display: inline-flex;
  align-items: center;
  gap: 3px;
  cursor: pointer;
  padding: 2px 6px;
  border-radius: 4px;
  background: transparent;
  border: none;
  color: var(--omni-text-2);
  font-weight: 500;
  font-size: 10.5px;
  font-family: inherit;
  transition: color 0.15s, background 0.15s;
}
.mini-sort:hover { color: var(--omni-primary); background: var(--omni-surface); }
.mini-sort .ic { width: 10px; height: 10px; opacity: 0.7; }
</style>
