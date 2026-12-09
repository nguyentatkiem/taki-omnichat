import 'vuetify/styles';
import '@mdi/font/css/materialdesignicons.css';
import { createVuetify } from 'vuetify';
import { initialThemeName, applyHtmlTheme } from '@/composables/use-omni-theme';

/**
 * Vuetify theme — hệ thiết kế TAKI OmniChat (prompts/02, khối [A]).
 * `omni-light` (mặc định, ảnh B1) và `omni-dark` (ảnh B2). Đổi qua useOmniTheme().
 * Biến CSS tương ứng nằm ở assets/tokens.css.
 *
 * Perf 2026-06-19: KHÔNG đăng ký `* as components/directives` toàn cục —
 * vite-plugin-vuetify({ autoImport: true }) chỉ bundle component thực sự dùng.
 */
const startTheme = initialThemeName();
applyHtmlTheme(startTheme);

export const vuetify = createVuetify({
  theme: {
    defaultTheme: startTheme,
    themes: {
      'omni-light': {
        dark: false,
        colors: {
          background: '#F7F8FA',
          surface: '#FFFFFF',
          'surface-variant': '#F1F3F6',
          'on-surface-variant': '#475569',
          primary: '#4F46E5',
          secondary: '#0F172A',
          accent: '#7C3AED',
          error: '#DC2626',
          warning: '#F59E0B',
          success: '#16A34A',
          info: '#2563EB',
          'on-background': '#0F172A',
          'on-surface': '#0F172A',
          'on-primary': '#FFFFFF',
          'on-secondary': '#FFFFFF',
        },
      },
      'omni-dark': {
        dark: true,
        colors: {
          background: '#0B0F1A',
          surface: '#111827',
          'surface-variant': '#1F2937',
          'on-surface-variant': '#CBD5E1',
          primary: '#818CF8',
          secondary: '#E5E7EB',
          accent: '#A78BFA',
          error: '#F87171',
          warning: '#FBBF24',
          success: '#4ADE80',
          info: '#60A5FA',
          'on-background': '#E5E7EB',
          'on-surface': '#E5E7EB',
          'on-primary': '#0B0F1A',
          'on-secondary': '#0B0F1A',
        },
      },
    },
  },
  defaults: {
    VBtn: { variant: 'flat', rounded: 'lg' },
    VTextField: { variant: 'outlined', density: 'compact' },
    VSelect: { variant: 'outlined', density: 'compact' },
    VAutocomplete: { variant: 'outlined', density: 'compact' },
    VTextarea: { variant: 'outlined', density: 'compact' },
    VCard: { rounded: 'lg', variant: 'flat' },
    VChip: { rounded: 'lg', size: 'small' },
    VDialog: { maxWidth: 600 },
  },
});
