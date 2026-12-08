<template>
  <!--
    Dòng ghi công ZL CRM — giấy phép Apache 2.0 §4(d), xem NOTICE ở gốc apps/crm và
    src/composables/use-attribution.ts. Chuyển nguyên văn từ DashboardView (lô 1 tinh gọn, 08/12/2026):
    trang Dashboard bỏ, dòng ghi công vẫn hiển thị ở trang Báo cáo.
  -->
  <a
    v-if="attribution.enabled.value"
    class="contact-marquee dashboard-marquee"
    :href="attribution.href"
    target="_blank"
    rel="noopener"
    :title="attribution.text"
  >
    <span class="marquee-track">
      {{ attribution.text }}&nbsp;•&nbsp;{{ attribution.text }}&nbsp;•&nbsp;
    </span>
  </a>
</template>

<script setup lang="ts">
import { useAttribution } from '@/composables/use-attribution';

const attribution = useAttribution();
</script>

<style scoped>
.contact-marquee {
  display: block;
  width: 25%;
  min-width: 240px;
  margin: 0 0 16px auto; /* right-align */
  padding: 8px 12px;
  background: rgba(0, 242, 255, 0.08);
  border: 1px solid rgba(0, 242, 255, 0.25);
  border-radius: 6px;
  color: #00d4e0;
  font-size: 13px;
  font-weight: 500;
  text-decoration: none;
  overflow: hidden;
  white-space: nowrap;
}
.contact-marquee:hover {
  background: rgba(0, 242, 255, 0.14);
}
.marquee-track {
  display: inline-block;
  animation: marquee 30s linear infinite;
  padding-left: 100%;
}
.contact-marquee:hover .marquee-track {
  animation-play-state: paused;
}
@keyframes marquee {
  0% { transform: translateX(0); }
  100% { transform: translateX(-100%); }
}
</style>
