<!-- Đã sửa bởi TAKI Academy — 09/12/2026 — Lô 5: logo đăng nhập TAKI OmniChat (dòng ghi công ZL CRM vẫn ở trang Báo cáo + NOTICE). -->
<template>
  <v-card class="pa-8" style="backdrop-filter: blur(20px);" elevation="0">
    <div class="text-center mb-8">
      <img src="/brand/omnichat.svg" alt="" width="64" height="64" class="mx-auto" style="display: block; border-radius: 16px;" />
      <h1 class="login-brand">TAKI OmniChat</h1>
      <p class="login-tag">Gom chat mọi kênh về một nơi, một trợ lý AI</p>
    </div>

    <v-form @submit.prevent="handleLogin">
      <v-text-field
        v-model="identifier"
        label="Email hoặc số điện thoại"
        type="text"
        autocomplete="username"
        prepend-inner-icon="mdi-account-outline"
        required
        class="mb-3"
      />
      <v-text-field
        v-model="password"
        label="Mật khẩu"
        type="password"
        autocomplete="current-password"
        prepend-inner-icon="mdi-lock-outline"
        required
        class="mb-2"
      />
      <v-checkbox
        v-model="remember"
        label="Ghi nhớ đăng nhập"
        density="compact"
        hide-details
        class="mb-4"
      />
      <v-btn type="submit" color="primary" block size="large" :loading="loading" rounded="xl">
        <v-icon start>mdi-login</v-icon>
        Đăng nhập
      </v-btn>
    </v-form>

    <v-alert v-if="error" type="error" class="mt-4" density="compact" closable variant="tonal">
      {{ error }}
    </v-alert>
  </v-card>
</template>

<script setup lang="ts">
import { ref, onMounted } from 'vue';
import { useRouter } from 'vue-router';
import { useAuthStore } from '@/stores/auth';

const identifier = ref('');
const password = ref('');
const remember = ref(true);
const loading = ref(false);
const error = ref('');
const router = useRouter();
const authStore = useAuthStore();

onMounted(async () => {
  try {
    const needs = await authStore.checkSetup();
    if (needs) router.replace('/setup');
  } catch {}
});

async function handleLogin() {
  loading.value = true;
  error.value = '';
  try {
    await authStore.login(identifier.value.trim(), password.value, remember.value);
    router.push('/');
  } catch (err: any) {
    error.value = err.response?.data?.error || 'Đăng nhập thất bại';
  } finally {
    loading.value = false;
  }
}
</script>

<style scoped>
.login-brand { font-size: 24px; font-weight: 700; margin: 14px 0 2px; letter-spacing: -0.01em; }
.login-tag { font-size: 13px; opacity: .7; margin: 0; }
</style>
