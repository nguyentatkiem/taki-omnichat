/**
 * use-omni-theme — một chỗ duy nhất đổi giao diện sáng / tối (ảnh B1 sáng, B2 tối).
 *
 * - Tên theme Vuetify: 'omni-light' | 'omni-dark' (plugins/vuetify.ts).
 * - Đồng thời gắn data-theme lên <html> để biến CSS (tokens.css) đổi cả ở những chỗ
 *   nằm ngoài <v-app> (menu, hộp thoại dịch chuyển ra body).
 * - Giá trị cũ trong localStorage ('smax-light', 'legacy-dark', 'light', 'dark') được
 *   tự quy đổi, người dùng cũ không bị mất lựa chọn.
 */
import { computed } from 'vue';
import { useTheme } from 'vuetify';

export const OMNI_LIGHT = 'omni-light';
export const OMNI_DARK = 'omni-dark';
export type OmniThemeName = typeof OMNI_LIGHT | typeof OMNI_DARK;
const STORAGE_KEY = 'theme';

/** Quy đổi mọi giá trị đã lưu về một trong hai theme mới. Không có gì → sáng. */
export function normalizeThemeName(saved: string | null | undefined): OmniThemeName {
  if (!saved) return OMNI_LIGHT;
  return /dark/i.test(saved) ? OMNI_DARK : OMNI_LIGHT;
}

export function initialThemeName(): OmniThemeName {
  try {
    return normalizeThemeName(localStorage.getItem(STORAGE_KEY));
  } catch {
    return OMNI_LIGHT;
  }
}

export function applyHtmlTheme(name: OmniThemeName): void {
  if (typeof document === 'undefined') return;
  const el = document.documentElement;
  el.dataset.theme = name === OMNI_DARK ? 'dark' : 'light';
  el.style.colorScheme = name === OMNI_DARK ? 'dark' : 'light';
}

export function useOmniTheme() {
  const theme = useTheme();
  const isDark = computed(() => theme.global.name.value === OMNI_DARK);

  function setTheme(name: OmniThemeName) {
    theme.global.name.value = name;
    applyHtmlTheme(name);
    try { localStorage.setItem(STORAGE_KEY, name); } catch { /* chế độ riêng tư */ }
  }
  function toggleTheme() {
    setTheme(isDark.value ? OMNI_LIGHT : OMNI_DARK);
  }
  return { isDark, setTheme, toggleTheme };
}
