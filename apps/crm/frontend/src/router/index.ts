// Đã sửa bởi TAKI Academy — 08/12/2026 — GĐ3 bước 11: trang Cài đặt AI (/settings/crm/ai).
// Đã sửa bởi TAKI Academy — 08/12/2026 — GĐ3 bước 8: trang Kho tri thức AI (/settings/crm/knowledge).
// Đã sửa bởi TAKI Academy — 07/12/2026 — GĐ2 bước 10: trang Kênh kết nối (/settings/channels/overview).
// Đã sửa bởi TAKI Academy (09/2026): thêm tính năng AI trả lời tự động. Xem NGUON-GOC.md.
import { createRouter, createWebHistory } from 'vue-router';
import { useAuthStore } from '@/stores/auth';

const routes = [
  // Trang chủ = màn Chat (lô 1 tinh gọn: bỏ Dashboard).
  { path: '/', redirect: '/chat' },
  {
    path: '/login',
    name: 'Login',
    component: () => import('@/views/LoginView.vue'),
    meta: { layout: 'auth' },
  },
  {
    // Link demo một chạm: tự đăng nhập tài khoản demo rồi vào Chat.
    path: '/demo',
    name: 'Demo',
    component: () => import('@/views/DemoView.vue'),
    meta: { layout: 'auth' },
  },
  {
    path: '/setup',
    name: 'Setup',
    component: () => import('@/views/SetupView.vue'),
    meta: { layout: 'auth' },
  },
  {
    path: '/chat/:convId?',
    name: 'Chat',
    component: () => import('@/views/ChatView.vue'),
    meta: { requiresAuth: true },
  },
  {
    path: '/contacts',
    name: 'Contacts',
    component: () => import('@/views/ContactsView.vue'),
    meta: { requiresAuth: true },
  },
  {
    // Legacy redirect — now nested under /settings
    path: '/zalo-accounts',
    redirect: '/settings/channels/zalo',
  },
  {
    path: '/profile',
    name: 'Profile',
    component: () => import('@/views/ProfileView.vue'),
    meta: { requiresAuth: true },
  },
  {
    path: '/appointments',
    name: 'Appointments',
    component: () => import('@/views/AppointmentsView.vue'),
    meta: { requiresAuth: true },
  },
  {
    // Lô 9: Tổng quan quản trị — chỉ chủ và quản trị (người khác về /reports).
    path: '/admin',
    name: 'Admin',
    component: () => import('@/views/AdminView.vue'),
    meta: { requiresAuth: true, requiresAdmin: true },
  },
  {
    // Lô 8: bản tin tổng kết gửi trong app — chỉ chủ và quản trị.
    path: '/ban-tin',
    name: 'Digests',
    component: () => import('@/views/DigestView.vue'),
    meta: { requiresAuth: true, requiresAdmin: true },
  },
  {
    path: '/reports',
    name: 'Reports',
    component: () => import('@/views/ReportsView.vue'),
    meta: { requiresAuth: true },
  },
  // ════════ NEW Settings — 6-group sidebar layout ════════
  {
    path: '/settings',
    component: () => import('@/views/settings/SettingsLayout.vue'),
    meta: { requiresAuth: true },
    children: [
      // Default: root /settings → role-based default route (handled in SettingsLayout onMounted)
      { path: '', name: 'Settings', component: () => import('@/views/settings/PersonalProfilePage.vue') },

      // 👤 Personal
      { path: 'personal/profile',       name: 'Settings.Profile',       component: () => import('@/views/settings/PersonalProfilePage.vue') },
      { path: 'personal/password',      name: 'Settings.Password',      component: () => import('@/views/settings/PersonalPasswordPage.vue') },

      // 🏢 Org
      { path: 'org/profile', name: 'Settings.OrgProfile', component: () => import('@/components/settings/OrgSettings.vue') },

      // 👥 Team — Variant C menu reorg 2026-05-22: legacy team/* redirect → rbac/*
      // Em giữ 3 route legacy nhưng redirect sang RBAC pages mới để không break deep link.
      { path: 'team/users', redirect: '/settings/rbac/users' },
      { path: 'team/teams', redirect: '/settings/rbac/departments' },
      { path: 'team/roles', redirect: '/settings/rbac/permission-groups' },
      // RBAC Phase Phân Quyền 2026-05-21 (HS internal, branch private-hs)
      { path: 'rbac/departments',       name: 'Settings.RbacDepartments',       component: () => import('@/views/rbac/DepartmentsView.vue') },
      { path: 'rbac/permission-groups', name: 'Settings.RbacPermissionGroups',  component: () => import('@/views/rbac/PermissionGroupsView.vue') },
      { path: 'rbac/users',             name: 'Settings.RbacUsers',             component: () => import('@/views/rbac/UsersRbacView.vue') },
      // Phase Riêng Tư 2026-05-22 — per-user privacy page (vào nhóm Cá nhân ở sidebar)
      { path: 'privacy',                name: 'Settings.Privacy',               component: () => import('@/views/privacy/PrivacySettingsView.vue') },

      // ⚙ CRM Config
      { path: 'crm/statuses',    name: 'Settings.Statuses',    component: () => import('@/components/settings/StatusManagement.vue') },
      { path: 'crm/tags',        name: 'Settings.Tags',        component: () => import('@/components/settings/CrmTagManagement.vue') },
      { path: 'crm/zalo-labels', name: 'Settings.ZaloLabels',  component: () => import('@/components/settings/ZaloLabelsManagement.vue') },
      { path: 'crm/scoring',     name: 'Settings.Scoring',     component: () => import('@/views/ScoringSettingsView.vue') },
      { path: 'crm/auto-reply',  name: 'Settings.AutoReply',   component: () => import('@/views/settings/AutoReplySettingsView.vue') },
      { path: 'crm/group-auto-reply', name: 'Settings.GroupAutoReply', component: () => import('@/views/settings/GroupAutoReplySettingsView.vue') },
      // Lô 3 (ảnh B5): Kho tri thức nằm trong trang Cài đặt AI (mục "Kho tri thức"); đường cũ chuyển sang đó.
      { path: 'crm/knowledge',   name: 'Settings.Knowledge',   redirect: { path: '/settings/crm/ai', query: { muc: 'knowledge' } } },
      { path: 'crm/ai',          name: 'Settings.Ai',          component: () => import('@/views/settings/ai/AiSettingsView.vue'), meta: { standalone: true } },

      // 🔌 Channels & Integrations
      { path: 'channels/overview',     name: 'Settings.Channels',     component: () => import('@/views/settings/channels/ChannelsView.vue'), meta: { standalone: true } },
      { path: 'channels/zalo',         name: 'Settings.ZaloAccounts', component: () => import('@/views/ZaloAccountsView.vue') },
      { path: 'channels/facebook',     name: 'Settings.Facebook',     component: () => import('@/views/settings/channels/FacebookChannelView.vue') },
      { path: 'channels/integrations', name: 'Settings.Integrations', component: () => import('@/views/IntegrationsView.vue') },
      { path: 'dev/api',           name: 'Settings.Api',          component: () => import('@/views/ApiSettingsView.vue') },

      // 🛠 Dev & API
    ],
  },

  // ════════ Legacy redirects ════════
  // Old query-tab URLs → new nested routes
  {
    path: '/settings/zalo-labels',
    redirect: '/settings/crm/zalo-labels',
  },
  {
    path: '/customers/:id/activity',
    name: 'CustomerActivityLog',
    component: () => import('@/views/CustomerActivityLogView.vue'),
    meta: { requiresAuth: true },
  },
  {
    // Tab "Hồ sơ KH tổng hợp" — SKELETON, render 3 field ẩn cột 4 (email/address/occupation)
    // + aggregate Friend rows. Backend route stub, full impl ở phase sau.
    path: '/contacts/:id/profile',
    name: 'ContactProfile',
    component: () => import('@/views/ContactProfileView.vue'),
    meta: { requiresAuth: true },
  },
  // Legacy redirects — old routes moved under /settings/*
  { path: '/settings/scoring', redirect: '/settings/crm/scoring' },
  { path: '/integrations',     redirect: '/settings/channels/integrations' },
  {
    path: '/automation',
    name: 'Automation',
    component: () => import('@/views/AutomationView.vue'),
    meta: { requiresAuth: true },
  },
  // Phase 7 — Bot-Auto framework (Block / Sequence / Trigger / Broadcast)
  {
    path: '/automation/bot',
    component: () => import('@/views/automation/BotAutoShell.vue'),
    meta: { requiresAuth: true },
    redirect: '/automation/bot/triggers',
    children: [
      { path: 'triggers',   name: 'BotAuto.Triggers',   component: () => import('@/views/automation/TriggersView.vue') },
      { path: 'blocks',     name: 'BotAuto.Blocks',     component: () => import('@/views/automation/BlocksView.vue') },
      { path: 'sequences',  name: 'BotAuto.Sequences',  component: () => import('@/views/automation/SequencesView.vue') },
      { path: 'broadcasts', name: 'BotAuto.Broadcasts', component: () => import('@/views/automation/BroadcastsView.vue') },
      { path: 'lists',      name: 'BotAuto.Lists',      component: () => import('@/views/automation/ListsView.vue') },
      { path: 'lists/:id',  name: 'BotAuto.ListDetail', component: () => import('@/views/automation/ListDetailView.vue') },
    ],
  },
  {
    path: '/:pathMatch(.*)*',
    name: 'NotFound',
    component: () => import('@/views/NotFoundView.vue'),
  },
];

export const router = createRouter({
  history: createWebHistory(),
  routes,
});

// Legacy /settings?tab=X → /settings/<group>/<sub> redirect map
const LEGACY_TAB_MAP: Record<string, string> = {
  users:        '/settings/team/users',
  teams:        '/settings/team/teams',
  roles:        '/settings/team/roles',
  org:          '/settings/org/profile',
  statuses:     '/settings/crm/statuses',
  'crm-tags':   '/settings/crm/tags',
  'zalo-labels':'/settings/crm/zalo-labels',
  scoring:      '/settings/crm/scoring',
};

// Auth guard + legacy tab redirect
router.beforeEach(async (to, _from, next) => {
  const authStore = useAuthStore();

  // Legacy: /settings?tab=X → /settings/<new-path>
  if (to.path === '/settings' && typeof to.query.tab === 'string') {
    const target = LEGACY_TAB_MAP[to.query.tab];
    if (target) return next(target);
  }

  // Skip guard for setup and login pages
  if (to.name === 'Setup' || to.name === 'Login' || to.name === 'Demo') {
    return next();
  }

  // Check auth for protected routes
  if (to.meta.requiresAuth) {
    if (!authStore.token) {
      return next('/login');
    }
    // Fetch profile if not loaded yet
    if (!authStore.user) {
      await authStore.init();
      if (!authStore.isAuthenticated) {
        return next('/login');
      }
    }
    if (to.meta.requiresAdmin && !authStore.isAdmin) return next('/reports');
  }

  next();
});
