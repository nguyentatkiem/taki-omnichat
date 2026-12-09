<!-- Đã sửa bởi TAKI Academy — 08/12/2026 — Lô 2b tinh gọn: vỏ OmniChat (thanh icon trái 64px + thanh trên) theo ảnh B1. -->
<!-- Đã sửa bởi TAKI Academy (09/2026): thêm tính năng AI trả lời tự động. Xem NGUON-GOC.md. -->
<template>
  <v-app class="smax-app omni-app">
    <!-- ════════ THANH ICON TRÁI (64px) ════════ -->
    <aside class="omni-rail" aria-label="Điều hướng chính">
      <RouterLink to="/chat" class="omni-logo" title="TAKI OmniChat">T</RouterLink>

      <nav class="omni-rail__nav">
        <RouterLink
          v-for="item in shownRail"
          :key="item.path"
          :to="item.path"
          class="omni-rail__item"
          :class="{ active: isActive(item) }"
          :aria-label="item.label"
          :aria-current="isActive(item) ? 'page' : undefined"
        >
          <component :is="item.icon" :size="21" :stroke-width="1.8" />
          <span class="omni-rail__tip">{{ item.label }}</span>
        </RouterLink>
      </nav>

      <div class="omni-rail__bottom">
        <v-menu location="end bottom" offset="8">
          <template #activator="{ props: act }">
            <button class="omni-rail__item" :class="{ active: isOtherSettingsActive }" v-bind="act" aria-label="Cài đặt khác">
              <SettingsIcon :size="21" :stroke-width="1.8" />
              <span class="omni-rail__tip">Cài đặt khác</span>
            </button>
          </template>
          <v-list density="compact" min-width="250">
            <v-list-subheader>Tổ chức &amp; Nhân sự</v-list-subheader>
            <v-list-item to="/settings/rbac/users" title="Nhân viên" prepend-icon="mdi-account-cog-outline" />
            <v-list-item to="/settings/rbac/departments" title="Đội nhóm" prepend-icon="mdi-account-group-outline" />
            <v-list-item to="/settings/rbac/permission-groups" title="Vai trò &amp; Phân quyền" prepend-icon="mdi-shield-account-outline" />
            <v-divider />
            <v-list-subheader>CRM</v-list-subheader>
            <v-list-item to="/settings/crm/tags" title="Tag khách hàng" prepend-icon="mdi-tag-multiple-outline" />
            <v-list-item to="/settings/crm/scoring" title="Chấm điểm khách" prepend-icon="mdi-chart-line" />
            <v-list-item to="/settings/channels/integrations" title="Tích hợp" prepend-icon="mdi-connection" />
            <v-list-item to="/settings/dev/api" title="Webhook" prepend-icon="mdi-api" />
            <v-divider />
            <v-list-item to="/settings" title="Xem tất cả cài đặt" prepend-icon="mdi-cog-outline" />
          </v-list>
        </v-menu>

        <v-menu location="end bottom" offset="8">
          <template #activator="{ props: act }">
            <button class="omni-avatar" v-bind="act" :title="authStore.user?.fullName || 'Tài khoản'">
              {{ initials }}
            </button>
          </template>
          <v-list density="compact" min-width="220">
            <v-list-item :title="authStore.user?.fullName || ''" :subtitle="authStore.user?.email || ''" />
            <v-divider />
            <v-list-item to="/settings/personal/profile" title="Hồ sơ của tôi" prepend-icon="mdi-account-circle-outline" />
            <v-list-item @click="toggleTheme" :title="isDark ? 'Giao diện sáng' : 'Giao diện tối'" :prepend-icon="isDark ? 'mdi-weather-sunny' : 'mdi-weather-night'" />
            <v-divider />
            <v-list-item @click="logout" title="Đăng xuất" prepend-icon="mdi-logout" />
          </v-list>
        </v-menu>
      </div>
    </aside>

    <!-- ════════ THANH TRÊN ════════ -->
    <header class="omni-topbar">
      <div class="omni-brand">TAKI OmniChat</div>
      <span class="omni-topbar__sep" aria-hidden="true" />
      <nav class="omni-crumb" aria-label="Đường dẫn">
        <span>{{ orgName }}</span>
        <ChevronRightIcon :size="14" class="omni-crumb__chev" />
        <span class="omni-crumb__current">{{ pageLabel }}</span>
      </nav>

      <div class="omni-topbar__spacer" />

      <!--
        ATTRIBUTION BANNER — rendered by src/components/AttributionBanner.vue on the
        Reports page (moved from DashboardView, lô 1 tinh gọn 08/12/2026). Required by
        Apache 2.0 §4(d); see src/composables/use-attribution.ts and NOTICE.
      -->

      <GlobalSearch class="omni-search" />

      <!-- Điểm mở rộng UI: plugin có thể chèn action vào topbar. Rỗng nếu không có plugin. -->
      <ExtensionSlot name="topbar.actions" />

      <span class="omni-presence" :class="{ off: !online }" :title="online ? 'Đã kết nối máy chủ' : 'Mất kết nối mạng'">
        <span class="omni-presence__dot" />{{ online ? 'Đang hoạt động' : 'Mất kết nối' }}
      </span>

      <button class="omni-icon-btn" :aria-label="isDark ? 'Chuyển giao diện sáng' : 'Chuyển giao diện tối'" :title="isDark ? 'Giao diện sáng' : 'Giao diện tối'" @click="toggleTheme">
        <SunIcon v-if="isDark" :size="18" />
        <MoonIcon v-else :size="18" />
      </button>

      <NotificationBell class="omni-bell" />
    </header>

    <!-- ════════ NỘI DUNG ════════ -->
    <main class="omni-main">
      <slot />
    </main>

    <!-- Popup nổi: hỏi AI về tình trạng khách hàng hôm nay (ẩn ở màn Chat — đã có cột Trợ lý AI) -->
    <DailyBriefFab v-if="!isChat" />

    <!-- Global toast queue -->
    <ToastContainer />
  </v-app>
</template>

<script setup lang="ts">
import { computed, onMounted, onBeforeUnmount, ref, type Component } from 'vue';
import { useRoute, useRouter, RouterLink } from 'vue-router';
import {
  MessageSquareText as ChatIcon,
  Users as UsersIcon,
  CalendarDays as CalendarIcon,
  Zap as FlowIcon,
  ChartColumn as ReportIcon,
  LayoutDashboard as AdminIcon,
  Sparkles as AiIcon,
  RadioTower as ChannelIcon,
  Settings as SettingsIcon,
  ChevronRight as ChevronRightIcon,
  Sun as SunIcon,
  Moon as MoonIcon,
} from 'lucide-vue-next';
import { useOmniTheme } from '@/composables/use-omni-theme';
import { useAuthStore } from '@/stores/auth';
import NotificationBell from '@/components/NotificationBell.vue';
import GlobalSearch from '@/components/GlobalSearch.vue';
import ToastContainer from '@/components/ui/ToastContainer.vue';
import ExtensionSlot from '@/components/ExtensionSlot.vue';
import DailyBriefFab from '@/components/ai/DailyBriefFab.vue';

const route = useRoute();
const router = useRouter();
const authStore = useAuthStore();
const { isDark, toggleTheme } = useOmniTheme();

interface RailItem {
  path: string;
  label: string;
  icon: Component;
  /** Các tiền tố đường dẫn cũng tính là "đang ở mục này". */
  match: string[];
  /** Lô 9: chỉ chủ và quản trị thấy. */
  adminOnly?: boolean;
}

// 7 mục — đúng phạm vi Sếp chốt: Chat, CRM nhỏ, Flow, Não/AI, Kênh, Báo cáo.
const railItems: RailItem[] = [
  { path: '/chat', label: 'Chat', icon: ChatIcon, match: ['/chat'] },
  { path: '/contacts', label: 'Khách hàng', icon: UsersIcon, match: ['/contacts', '/customers'] },
  { path: '/appointments', label: 'Lịch hẹn', icon: CalendarIcon, match: ['/appointments'] },
  { path: '/automation/bot/triggers', label: 'Flow tự động', icon: FlowIcon, match: ['/automation'] },
  { path: '/reports', label: 'Báo cáo', icon: ReportIcon, match: ['/reports'] },
  { path: '/admin', label: 'Tổng quan quản trị', icon: AdminIcon, match: ['/admin', '/ban-tin'], adminOnly: true },
  { path: '/settings/crm/ai', label: 'Cài đặt AI', icon: AiIcon, match: ['/settings/crm/ai', '/settings/crm/knowledge', '/settings/crm/auto-reply'] },
  { path: '/settings/channels/overview', label: 'Kênh kết nối', icon: ChannelIcon, match: ['/settings/channels/overview', '/settings/channels/zalo', '/settings/channels/facebook', '/zalo-accounts'] },
];

const shownRail = computed(() => railItems.filter((i) => !i.adminOnly || authStore.isAdmin));

function matches(prefix: string): boolean {
  return route.path === prefix || route.path.startsWith(prefix + '/');
}
function isActive(item: RailItem): boolean {
  return item.match.some(matches);
}
const activeItem = computed(() => railItems.find(isActive));
const isOtherSettingsActive = computed(() => matches('/settings') && !activeItem.value);
const isChat = computed(() => matches('/chat'));

const pageLabel = computed(() => {
  if (activeItem.value) return activeItem.value.label;
  if (matches('/settings')) return 'Cài đặt';
  if (matches('/profile')) return 'Hồ sơ';
  return 'Trang';
});

const orgName = computed(() => authStore.user?.orgName || 'Tổ chức');
const initials = computed(() => {
  const name = (authStore.user?.fullName || 'U').trim();
  return name.split(/\s+/).map((p) => p[0]).slice(-2).join('').toUpperCase();
});

// "Đang hoạt động" = trình duyệt đang có mạng. Mất mạng → chấm xám.
const online = ref(typeof navigator === 'undefined' ? true : navigator.onLine);
const setOnline = () => { online.value = true; };
const setOffline = () => { online.value = false; };
onMounted(() => {
  window.addEventListener('online', setOnline);
  window.addEventListener('offline', setOffline);
});
onBeforeUnmount(() => {
  window.removeEventListener('online', setOnline);
  window.removeEventListener('offline', setOffline);
});

function logout() {
  authStore.logout();
  router.push('/login');
}
</script>

<style scoped>
.omni-app {
  background: var(--omni-bg) !important;
  color: var(--omni-text);
}

/* ── Thanh icon trái ── */
.omni-rail {
  position: fixed; inset: 0 auto 0 0;
  width: var(--omni-rail-w);
  background: var(--omni-surface);
  border-right: 1px solid var(--omni-border);
  display: flex; flex-direction: column; align-items: center;
  padding: 12px 0;
  z-index: 110;
}
.omni-logo {
  width: 40px; height: 40px;
  border-radius: 12px;
  background: var(--omni-primary);
  color: #fff; font-weight: 700; font-size: 20px;
  display: flex; align-items: center; justify-content: center;
  text-decoration: none;
  margin-bottom: 20px;
  box-shadow: 0 4px 12px rgba(79, 70, 229, 0.3);
}
.omni-rail__nav { display: flex; flex-direction: column; gap: 6px; flex: 1; }
.omni-rail__bottom { display: flex; flex-direction: column; align-items: center; gap: 10px; }
.omni-rail__item {
  position: relative;
  width: 44px; height: 44px;
  border-radius: 12px;
  display: flex; align-items: center; justify-content: center;
  color: var(--omni-text-2);
  background: transparent; border: none; cursor: pointer;
  text-decoration: none;
  transition: background 0.15s, color 0.15s;
}
.omni-rail__item:hover { background: var(--omni-surface-2); color: var(--omni-text); }
.omni-rail__item.active { background: var(--omni-primary-soft); color: var(--omni-primary); }
.omni-rail__item:focus-visible { outline: 2px solid var(--omni-primary); outline-offset: 2px; }
.omni-rail__tip {
  position: absolute; left: calc(100% + 10px); top: 50%;
  transform: translateY(-50%);
  background: #0F172A; color: #fff;
  font-size: 12px; font-weight: 500; white-space: nowrap;
  padding: 5px 9px; border-radius: 8px;
  pointer-events: none; opacity: 0; transition: opacity 0.12s;
  z-index: 10;
}
.omni-rail__item:hover .omni-rail__tip,
.omni-rail__item:focus-visible .omni-rail__tip { opacity: 1; }
.omni-avatar {
  width: 38px; height: 38px; border-radius: 50%;
  background: var(--omni-primary-soft); color: var(--omni-primary);
  font-weight: 700; font-size: 13px;
  border: none; cursor: pointer;
}

/* ── Thanh trên ── */
.omni-topbar {
  position: fixed; top: 0; right: 0; left: var(--omni-rail-w);
  height: var(--omni-topbar-h);
  background: var(--omni-surface);
  border-bottom: 1px solid var(--omni-border);
  display: flex; align-items: center; gap: 12px;
  padding: 0 20px;
  z-index: 100;
}
.omni-brand { font-weight: 700; font-size: 17px; color: var(--omni-text); letter-spacing: -0.01em; white-space: nowrap; }
.omni-topbar__sep { width: 1px; height: 20px; background: var(--omni-border); }
.omni-crumb { display: flex; align-items: center; gap: 6px; font-size: 13.5px; color: var(--omni-text-2); white-space: nowrap; overflow: hidden; }
.omni-crumb__chev { color: var(--omni-text-3); flex-shrink: 0; }
.omni-crumb__current { color: var(--omni-text); font-weight: 500; }
.omni-topbar__spacer { flex: 1; }
.omni-search { max-width: 240px; flex-shrink: 1; }
@media (max-width: 1180px) { .omni-search { display: none; } }
.omni-search :deep(.v-field) { background: var(--omni-surface-2) !important; border-radius: var(--omni-radius-btn) !important; }
.omni-presence {
  display: inline-flex; align-items: center; gap: 6px;
  font-size: 13px; color: var(--omni-text-2); white-space: nowrap;
}
.omni-presence__dot { width: 8px; height: 8px; border-radius: 50%; background: var(--omni-success); box-shadow: 0 0 0 3px var(--omni-success-soft); }
.omni-presence.off .omni-presence__dot { background: var(--omni-text-3); box-shadow: none; }
.omni-icon-btn,
.omni-bell :deep(> *) {
  width: 36px; height: 36px; border-radius: 10px;
  display: flex; align-items: center; justify-content: center;
  color: var(--omni-text-2);
  background: transparent; border: none; cursor: pointer;
}
.omni-icon-btn:hover,
.omni-bell :deep(> *:hover) { background: var(--omni-surface-2); color: var(--omni-text); }

/* ── Nội dung ── */
.omni-main {
  margin-left: var(--omni-rail-w);
  padding-top: var(--omni-topbar-h);
  min-height: 100vh;
  background: var(--omni-bg);
}
</style>
