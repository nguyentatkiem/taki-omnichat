<template>
  <!-- Trang đứng riêng (meta.standalone: Cài đặt AI B5, Kênh kết nối B6): mở từ thanh icon trái, không cần cột menu Cài đặt -->
  <div v-if="route.meta.standalone" class="settings-standalone">
    <RouterView />
  </div>
  <div v-else class="settings-layout">
    <!-- Sidebar -->
    <aside class="sl-sidebar" aria-label="Cài đặt sidebar">
      <header class="sl-header">
        <h1 class="sl-title">
          <span class="sl-icon">⚙</span>
          <span>Cài đặt</span>
        </h1>
      </header>

      <div class="sl-search">
        <span class="ic">🔍</span>
        <input
          v-model="searchQuery"
          type="text"
          placeholder="Tìm cài đặt..."
          aria-label="Tìm cài đặt"
        />
        <button v-if="searchQuery" type="button" class="sl-search-clear" @click="searchQuery = ''" aria-label="Xoá tìm kiếm">✕</button>
      </div>

      <nav class="sl-nav" :aria-label="searchQuery ? 'Kết quả tìm kiếm' : 'Cài đặt'">
        <!-- Search results -->
        <div v-if="searchQuery" class="sl-search-results">
          <div v-if="searchResults.length === 0" class="sl-empty">
            Không tìm thấy "{{ searchQuery }}"
          </div>
          <RouterLink
            v-for="item in searchResults"
            :key="`sr-${item.route}`"
            :to="item.route"
            class="sl-item"
            :class="{ active: $route.path === item.route }"
          >
            <span class="sl-item-icon">{{ item.icon }}</span>
            <span class="sl-item-label">{{ item.label }}</span>
          </RouterLink>
        </div>

        <!-- Grouped nav -->
        <div v-else>
          <div v-for="group in visibleGroups" :key="group.id" class="sl-group">
            <button
              type="button"
              class="sl-group-header"
              :class="{ collapsed: !openGroups[group.id] }"
              @click="toggleGroup(group.id)"
            >
              <span class="sl-group-icon">{{ group.icon }}</span>
              <span class="sl-group-label">{{ group.label }}</span>
              <span class="sl-chevron">▾</span>
            </button>
            <div v-if="openGroups[group.id]" class="sl-group-body">
              <RouterLink
                v-for="item in group.items"
                :key="item.route"
                :to="item.route"
                class="sl-item"
                :class="{ active: $route.path === item.route }"
              >
                <span class="sl-item-icon">{{ item.icon }}</span>
                <span class="sl-item-label">{{ item.label }}</span>
              </RouterLink>
            </div>
          </div>
        </div>
      </nav>
    </aside>

    <!-- Content panel -->
    <main class="sl-content" role="main">
      <header class="sl-breadcrumb" v-if="activeItem">
        <RouterLink to="/settings" class="bc-root">Cài đặt</RouterLink>
        <span class="bc-sep">/</span>
        <span class="bc-group">{{ activeItem.group.label }}</span>
        <span class="bc-sep">/</span>
        <span class="bc-current">{{ activeItem.item.label }}</span>
      </header>
      <div class="sl-content-body">
        <RouterView />
      </div>
    </main>
  </div>
</template>

<script setup lang="ts">
import { ref, reactive, computed, watch, onMounted } from 'vue';
import { useRoute, useRouter } from 'vue-router';
import { useSettingsNav } from '@/composables/use-settings-nav';

const route = useRoute();
const router = useRouter();
const { visibleGroups, activeItem, searchItems, defaultRoute } = useSettingsNav();

const searchQuery = ref('');

// Group collapsed state — persist in localStorage
const SECTION_KEY_PREFIX = 'settings-nav.group.';
function loadGroupState(): Record<string, boolean> {
  const result: Record<string, boolean> = {};
  for (const g of visibleGroups.value) {
    const raw = localStorage.getItem(SECTION_KEY_PREFIX + g.id);
    // Default open = true, except 'dev' which defaults closed for cleaner first impression
    const defaultOpen = g.id !== 'dev';
    result[g.id] = raw === null ? defaultOpen : raw === '1';
  }
  return result;
}
const openGroups = reactive<Record<string, boolean>>(loadGroupState());

function toggleGroup(id: string) {
  openGroups[id] = !openGroups[id];
  localStorage.setItem(SECTION_KEY_PREFIX + id, openGroups[id] ? '1' : '0');
}

// Auto-open group of active item
watch(activeItem, (info) => {
  if (info) openGroups[info.group.id] = true;
}, { immediate: true });

// Re-init openGroups when visibleGroups changes (e.g., role loads after login)
watch(visibleGroups, (groups) => {
  for (const g of groups) {
    if (!(g.id in openGroups)) {
      const raw = localStorage.getItem(SECTION_KEY_PREFIX + g.id);
      const defaultOpen = g.id !== 'dev';
      openGroups[g.id] = raw === null ? defaultOpen : raw === '1';
    }
  }
});

const searchResults = computed(() => searchItems(searchQuery.value));

// Redirect /settings (no subroute) to default item
onMounted(() => {
  if (route.path === '/settings' || route.path === '/settings/') {
    router.replace(defaultRoute.value);
  }
});
</script>

<style scoped>
.settings-standalone {
  min-height: calc(100vh - var(--omni-topbar-h));
  background: var(--omni-bg);
  color: var(--omni-text);
}
.settings-layout {
  display: grid;
  grid-template-columns: 260px 1fr;
  height: calc(100vh - 56px);
  background: var(--omni-surface-2);
  font-family: var(--omni-font);
  font-size: 13.5px;
  color: var(--omni-text);
  -webkit-font-smoothing: antialiased;
  letter-spacing: -0.005em;
}

/* ── Sidebar ── */
.sl-sidebar {
  background: var(--omni-surface);
  border-right: 1px solid var(--omni-border);
  display: flex;
  flex-direction: column;
  overflow: hidden;
}

.sl-header {
  padding: 16px 18px 12px;
  border-bottom: 1px solid var(--omni-border);
  flex-shrink: 0;
}
.sl-title {
  display: flex;
  align-items: center;
  gap: 8px;
  font-size: 15px;
  font-weight: 700;
  color: var(--omni-text);
  margin: 0;
}
.sl-icon {
  font-size: 16px;
}

.sl-search {
  padding: 10px 14px;
  display: flex;
  align-items: center;
  gap: 8px;
  border-bottom: 1px solid var(--omni-border);
  background: var(--omni-surface);
  flex-shrink: 0;
}
.sl-search input {
  flex: 1;
  border: none;
  outline: none;
  background: var(--omni-surface-2);
  border-radius: 6px;
  padding: 6px 10px;
  font-size: 12.5px;
  font-family: inherit;
  color: var(--omni-text);
  min-width: 0;
  border: 1px solid transparent;
}
.sl-search input:focus {
  background: var(--omni-surface);
  border-color: var(--omni-primary);
  box-shadow: 0 0 0 2px rgba(94, 106, 210, 0.12);
}
.sl-search .ic {
  color: var(--omni-text-3);
  font-size: 13px;
}
.sl-search-clear {
  background: transparent;
  border: none;
  color: var(--omni-text-3);
  cursor: pointer;
  padding: 4px 6px;
  border-radius: 4px;
  font-family: inherit;
  font-size: 10px;
}
.sl-search-clear:hover { color: var(--omni-danger); background: var(--omni-danger-soft); }

.sl-nav {
  flex: 1;
  overflow-y: auto;
  padding: 8px 6px 16px;
}
.sl-nav::-webkit-scrollbar { width: 5px; }
.sl-nav::-webkit-scrollbar-thumb { background: var(--omni-border); border-radius: 2px; }

.sl-group {
  margin-bottom: 4px;
}
.sl-group-header {
  display: flex;
  align-items: center;
  gap: 8px;
  width: 100%;
  padding: 8px 10px;
  background: transparent;
  border: none;
  border-radius: 6px;
  cursor: pointer;
  font-family: inherit;
  text-align: left;
  user-select: none;
}
.sl-group-header:hover { background: var(--omni-surface-2); }
.sl-group-icon {
  font-size: 13px;
  flex-shrink: 0;
}
.sl-group-label {
  flex: 1;
  font-size: 11px;
  font-weight: 700;
  color: var(--omni-text-2);
  text-transform: uppercase;
  letter-spacing: 0.06em;
}
.sl-chevron {
  color: var(--omni-text-3);
  font-size: 10px;
  transition: transform 0.15s;
}
.sl-group-header.collapsed .sl-chevron {
  transform: rotate(-90deg);
}

.sl-group-body {
  display: flex;
  flex-direction: column;
  gap: 1px;
  padding: 2px 0 6px 8px;
}
.sl-search-results {
  display: flex;
  flex-direction: column;
  gap: 2px;
}

.sl-item {
  display: flex;
  align-items: center;
  gap: 9px;
  padding: 7px 10px;
  border-radius: 6px;
  text-decoration: none;
  color: var(--omni-text);
  font-size: 12.5px;
  font-weight: 500;
  transition: all 0.12s;
}
.sl-item:hover {
  background: var(--omni-surface-2);
}
.sl-item.active,
.sl-item.router-link-exact-active {
  background: var(--omni-primary-soft);
  color: var(--omni-primary);
  font-weight: 600;
  box-shadow: inset 3px 0 0 #5E6AD2;
}
.sl-item-icon {
  font-size: 14px;
  flex-shrink: 0;
}
.sl-item-label {
  flex: 1;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}
.sl-empty {
  padding: 20px 14px;
  font-size: 12px;
  color: var(--omni-text-3);
  text-align: center;
  font-style: italic;
}

/* ── Content ── */
.sl-content {
  display: flex;
  flex-direction: column;
  overflow: hidden;
  background: var(--omni-surface-2);
}
.sl-breadcrumb {
  display: flex;
  align-items: center;
  gap: 8px;
  padding: 12px 24px;
  font-size: 12px;
  color: var(--omni-text-2);
  background: var(--omni-surface);
  border-bottom: 1px solid var(--omni-border);
  flex-shrink: 0;
}
.bc-root {
  color: var(--omni-primary);
  text-decoration: none;
  font-weight: 500;
}
.bc-root:hover { text-decoration: underline; }
.bc-sep {
  color: #D4D6DB;
}
.bc-group {
  color: var(--omni-text-2);
}
.bc-current {
  color: var(--omni-text);
  font-weight: 600;
}
.sl-content-body {
  flex: 1;
  overflow-y: auto;
  padding: 24px 32px;
}
.sl-content-body::-webkit-scrollbar { width: 8px; }
.sl-content-body::-webkit-scrollbar-thumb { background: var(--omni-border); border-radius: 4px; }
</style>
