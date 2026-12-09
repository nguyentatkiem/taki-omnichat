<!-- TAKI Academy — 09/12/2026 — Link demo một chạm: /demo tự đăng nhập tài khoản demo rồi vào Chat. -->
<template>
  <v-card class="pa-8 text-center" elevation="0">
    <img src="/brand/omnichat.svg" alt="" width="56" height="56" class="mx-auto" style="display: block; border-radius: 14px;" />
    <template v-if="!failed">
      <v-progress-circular indeterminate color="primary" class="mt-6" />
      <p class="mt-4 mb-0">Đang vào bản demo…</p>
    </template>
    <template v-else>
      <p class="mt-6">Bản này chưa bật đăng nhập demo.</p>
      <v-btn color="primary" rounded="xl" to="/login">Đến trang đăng nhập</v-btn>
    </template>
  </v-card>
</template>

<script setup lang="ts">
import { onMounted, ref } from 'vue';
import { useRouter } from 'vue-router';
import { useAuthStore } from '@/stores/auth';

const failed = ref(false);
const router = useRouter();
const authStore = useAuthStore();

onMounted(async () => {
  try {
    await authStore.demoLogin();
    router.replace('/chat');
  } catch {
    failed.value = true;
  }
});
</script>
