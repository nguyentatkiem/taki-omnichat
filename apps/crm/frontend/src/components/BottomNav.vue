<!-- Đã sửa bởi TAKI Academy — 09/12/2026 — Lô 4b: 4 mục theo ảnh B7 (Chat · Khách hàng · Báo cáo · Tôi). -->
<template>
  <v-bottom-navigation grow :model-value="activeTab" @update:model-value="navigate" style="position: fixed; bottom: 0; left: 0; right: 0; z-index: 100; padding-bottom: env(safe-area-inset-bottom);">
    <v-btn v-for="tab in tabs" :key="tab.path" :value="tab.path">
      <v-icon>{{ tab.icon }}</v-icon>
      <span class="text-caption">{{ tab.title }}</span>
    </v-btn>
  </v-bottom-navigation>
</template>

<script setup lang="ts">
import { computed } from 'vue';
import { useRoute, useRouter } from 'vue-router';

const route = useRoute();
const router = useRouter();

const tabs = [
  { title: 'Chat', icon: 'mdi-message-text-outline', path: '/chat' },
  { title: 'Khách hàng', icon: 'mdi-account-group-outline', path: '/contacts' },
  { title: 'Báo cáo', icon: 'mdi-chart-box-outline', path: '/reports' },
  { title: 'Tôi', icon: 'mdi-account-circle-outline', path: '/profile' },
];

// /chat/:id vẫn sáng tab Chat; /contacts/... vẫn sáng tab Khách hàng
const activeTab = computed(() => {
  return tabs.find(t => route.path === t.path || route.path.startsWith(`${t.path}/`))?.path ?? '/chat';
});

function navigate(path: string) {
  router.push(path);
}
</script>
