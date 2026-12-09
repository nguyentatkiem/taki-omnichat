<!-- Đã sửa bởi TAKI Academy (09/2026): thêm tính năng AI trả lời tự động. Xem NGUON-GOC.md. -->
<!-- Đã sửa bởi TAKI Academy — 09/12/2026 — Lô 4b: vỏ điện thoại TAKI OmniChat (ảnh B7); đang mở một hội thoại thì ẩn thanh trên/dưới cho khung chat toàn màn. -->
<template>
  <v-app class="omni-mobile" :style="{ '--omni-mobile-chrome': inThread ? '0px' : '120px' }">
    <OfflineIndicator />

    <!-- Thanh trên gọn -->
    <v-app-bar v-if="!inThread" density="compact" flat class="omni-mobile-bar">
      <RouterLink to="/chat" class="d-flex align-center ml-3 omni-mobile-brand" style="gap: 8px;">
        <span class="omni-mobile-logo" aria-hidden="true">T</span>
        <span class="font-weight-bold text-body-1">TAKI OmniChat</span>
      </RouterLink>

      <v-spacer />

      <NotificationBell />
      <v-btn icon size="small" variant="text" :aria-label="isDark ? 'Giao diện sáng' : 'Giao diện tối'" @click="toggleTheme">
        <v-icon size="20">{{ isDark ? 'mdi-weather-sunny' : 'mdi-weather-night' }}</v-icon>
      </v-btn>
      <v-btn icon size="small" variant="text" aria-label="Đăng xuất" @click="logout">
        <v-icon size="20">mdi-logout</v-icon>
      </v-btn>
    </v-app-bar>

    <!-- Main content with padding for bottom nav -->
    <v-main>
      <div :style="{ paddingBottom: inThread ? '0' : '72px' }">
        <slot />
      </div>
    </v-main>

    <DailyBriefFab v-if="!inThread" />

    <BottomNav v-if="!inThread" />
  </v-app>
</template>

<script setup lang="ts">
import { useOmniTheme } from '@/composables/use-omni-theme';
import { useAuthStore } from '@/stores/auth';
import { computed } from 'vue';
import { useRoute, useRouter } from 'vue-router';
import NotificationBell from '@/components/NotificationBell.vue';
import BottomNav from '@/components/BottomNav.vue';
import DailyBriefFab from '@/components/ai/DailyBriefFab.vue';
import OfflineIndicator from '@/components/OfflineIndicator.vue';

const authStore = useAuthStore();
const router = useRouter();
const route = useRoute();
/** Đang mở một hội thoại: khung chat chiếm cả màn (ảnh B7 giữa). */
const inThread = computed(() => route.name === 'Chat' && !!route.params.convId);
const { isDark, toggleTheme } = useOmniTheme();

function logout() {
  authStore.logout();
  router.push('/login');
}
</script>

<style scoped>
.omni-mobile-brand { text-decoration: none; color: var(--omni-text); }
.omni-mobile-logo {
  width: 28px; height: 28px; border-radius: 8px; background: var(--omni-primary); color: var(--omni-on-primary, #fff);
  font-weight: 700; font-size: 15px; display: inline-flex; align-items: center; justify-content: center;
}
.omni-mobile-bar { border-bottom: 1px solid var(--omni-border); }
</style>
