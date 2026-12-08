<!-- Đã sửa bởi TAKI Academy — 08/12/2026 — GĐ3 bước 11: bật tab "Trợ lý AI" ở cột phải khi tổ chức đã cài AI. -->
<!-- Đã sửa bởi TAKI Academy — 08/12/2026 — GĐ3 bước 10: 3 tab AI đang xử lý · Cần người (đếm, ghim việc chuyển người lên đầu) · Xong; làm mới theo sự kiện AI; giữ khung chat khi hội thoại rời tab. -->
<!-- Đã sửa bởi TAKI Academy — 07/12/2026 — GĐ2: đổi chip kênh thì tải lại danh sách ngay; gửi tin lỗi thì báo (trước đây im lặng). -->
<template>
  <MobileChatView v-if="isMobile" />
  <div v-else class="smax-chat-grid">
    <!-- COL 1: NEW Filter Sidebar (Phase 6+ Inbox Triage) -->
    <ConversationFilterSidebar
      :filters="inboxFilters"
      :workspace-name="workspaceName"
      :current-user-name="currentUserName"
      :current-user-id="currentUserId"
      :all-accounts-count="zaloAccounts?.length || 0"
      :total-unread="totalUnreadCount"
      :current-account-id="accountFilter"
      :current-account="currentAccount"
      @manage-folders="showFolderManagePopup = true"
      @clear-account-filter="onFilterAccount(null)"
    />

    <!-- COL 2: conversation list — FilterBar render INSIDE via named slot
         giữa CRM tag bar và conv list (đúng order user yêu cầu) -->
    <div class="smax-conv-col">
      <ConversationList
        :conversations="listConversations"
        :selected-id="selectedConvId"
        :loading="loadingConvs"
        :accounts="accountList"
        :selected-account-ids="selectedAccountIds"
        :active-tab-key="inboxFilters.state.activeTab"
        v-model:search="searchQuery"
        @select="onSelectConv"
        @filter-account="onFilterAccount"
        @update:filters="onFiltersUpdate"
        @conversation-moved="onConversationMoved"
        @compose-opened="onComposeOpened"
      >
        <template #filters>
          <!-- GĐ3 bước 10: AI đang xử lý · Cần người · Xong (ảnh B1, B3) -->
          <AiHandlingTabs
            v-if="handlingCounts && (handlingCounts.configured || handlingCounts.human > 0 || inboxFilters.state.handling)"
            :model-value="inboxFilters.state.handling"
            :counts="handlingCounts"
            @update:model-value="inboxFilters.setHandling"
          />
          <ConversationFilterBar
            :filters="inboxFilters"
            :total-count="conversations.length"
            :counts="conversationCounts"
          />
        </template>
      </ConversationList>
    </div>

    <!-- COL 3: message thread (giữ nguyên — handles header/messages/input bên trong) -->
    <MessageThread
      :conversation="threadConv"
      :messages="messages"
      :loading="loadingMsgs"
      :sending="sendingMsg"
      :ai-suggestion="aiSuggestion"
      :ai-suggestion-loading="aiSuggestionLoading"
      :ai-suggestion-error="aiSuggestionError"
      :all-conversations="conversations"
      :replying-to="replyingTo"
      :editing-message="editingMessage"
      :typing-users="currentTypers"
      :show-contact-panel="showContactPanel"
      class="smax-msg-col"
      @send="onSend"
      @ask-ai="generateAiSuggestion"
      @toggle-contact-panel="showContactPanel = !showContactPanel"
      @add-reaction="onAddReaction"
      @remove-reaction="onRemoveReaction"
      @delete-message="onDeleteMessage"
      @undo-message="onUndoMessage"
      @edit-message="onEditMessage"
      @forward-message="onForwardMessage"
      @pin-conversation="onPinConversation"
      @set-reply-to="setReplyTo"
      @set-editing="setEditing"
      @cancel-reply-edit="onCancelReplyEdit"
      @typing="onTyping"
      @refresh-thread="selectedConvId && fetchMessages(selectedConvId)"
    />

    <!-- Folder management modal (overlay) -->
    <FolderManagePopup
      v-model="showFolderManagePopup"
      :filters="inboxFilters"
      :all-accounts-count="zaloAccounts?.length || 0"
      :total-unread="totalUnreadCount"
      :current-account-id="accountFilter"
      @view-applied="onFolderViewApplied"
    />

    <!-- COL 4: contact info panel (chỉ hiện khi có contact) -->
    <ChatContactPanel
      v-if="showContactPanel && threadConv?.contact"
      :contact-id="threadConv.contact.id"
      :contact="threadConv.contact"
      :friendship="threadConv.friendship ?? null"
      :active-zalo-account-id="threadConv.zaloAccount?.id ?? null"
      :friend-id="threadConv.friendship?.id ?? null"
      :conversation-id="threadConv.id ?? null"
      :ai-assistant="!!handlingCounts?.configured"
      :ai-summary="aiSummary"
      :ai-summary-loading="aiSummaryLoading"
      :ai-sentiment="aiSentiment"
      :ai-sentiment-loading="aiSentimentLoading"
      class="smax-info-col"
      @refresh-ai-summary="generateAiSummary"
      @refresh-ai-sentiment="generateAiSentiment"
      @close="showContactPanel = false"
      @saved="fetchConversations()"
    />
  </div>
</template>

<script setup lang="ts">
import { ref, computed, onMounted, onUnmounted, watch } from 'vue';
import { useRoute, useRouter } from 'vue-router';
import { useToast } from '@/composables/use-toast';
import ConversationList from '@/components/chat/ConversationList.vue';
import MessageThread from '@/components/chat/MessageThread.vue';
import ChatContactPanel from '@/components/chat/ChatContactPanel.vue';
import ConversationFilterSidebar from '@/components/chat/ConversationFilterSidebar.vue';
import ConversationFilterBar from '@/components/chat/ConversationFilterBar.vue';
import FolderManagePopup from '@/components/chat/FolderManagePopup.vue';
import { useChat } from '@/composables/use-chat';
import { useInboxFilters } from '@/composables/use-inbox-filters';
import { useAuthStore } from '@/stores/auth';
import { usePrivacyStore } from '@/stores/privacy';
import { useChatOperations } from '@/composables/use-chat-operations';
import { useZaloAccounts } from '@/composables/use-zalo-accounts';
import MobileChatView from '@/views/MobileChatView.vue';
import AiHandlingTabs from '@/components/chat/ai/AiHandlingTabs.vue'; // GĐ3 bước 10
import { onAiEvent, useAiHandling } from '@/composables/use-ai-handling'; // GĐ3 bước 10
import type { Conversation } from '@/composables/use-chat';
import { useMobile } from '@/composables/use-mobile';

const { isMobile } = useMobile();
const route = useRoute();
const router = useRouter();

const {
  conversations, selectedConvId, selectedConv, messages,
  loadingConvs, loadingMsgs, sendingMsg, searchQuery, accountFilter, extraFilters,
  aiSuggestion, aiSuggestionLoading, aiSuggestionError,
  aiSummary, aiSummaryLoading, aiSentiment, aiSentimentLoading,
  fetchConversations, fetchAiConfig, fetchMessages, selectConversation, sendMessage,
  generateAiSuggestion, generateAiSummary, generateAiSentiment,
  initSocket, destroySocket, getSocket,
  typingConvIds,
} = useChat();

const {
  typingUsers, replyingTo, editingMessage,
  addReaction, removeReaction, sendTypingEvent, deleteMessage, undoMessage,
  editMessage, forwardMessage, pinConversation,
  setReplyTo, clearReplyTo, setEditing, clearEditing,
  registerSocketListeners,
  unpinConversation,
} = useChatOperations();

// ════════ Zalo accounts (for FilterRail nick picker) ════════
const { accounts: zaloAccounts, fetchAccounts: fetchZaloAccounts } = useZaloAccounts();
const selectedAccountIds = ref<string[]>([]);
const currentAccount = computed(() => {
  if (!accountFilter.value) return null;
  return zaloAccounts.value.find(a => a.id === accountFilter.value) || null;
});
const accountList = computed(() =>
  (zaloAccounts.value || []).map(a => ({
    id: a.id,
    displayName: a.displayName,
    avatarUrl: a.avatarUrl ?? null,
    ownerUserId: a.ownerUserId,
  })),
);

// ════════ Phase 6+ Inbox Triage Filters ════════
const inboxFilters = useInboxFilters();
const authStore = useAuthStore();
const workspaceName = computed(() => authStore.user?.fullName?.split(' ')[0] || 'CRM');
const currentUserName = computed(() => authStore.user?.fullName || 'Tôi');
const currentUserId = computed(() => authStore.user?.id || '');
const showFolderManagePopup = ref(false);

const totalUnreadCount = computed(() =>
  conversations.value.reduce((sum, c) => sum + ((c as any).unreadCount || 0), 0)
);

const conversationCounts = computed(() => {
  const list = conversations.value;
  const unread = list.filter((c) => ((c as any).unreadCount || 0) > 0).length;
  const unanswered = list.filter((c) => (c as any).isReplied === false).length;
  const stuck = list.filter((c) => (c as any).friendship?.stuckSince != null).length;
  const ready = list.filter((c) => ((c as any).contact?.leadScore || 0) >= 80).length;
  const individual = list.filter((c) => c.threadType === 'user').length;
  const group = list.filter((c) => c.threadType === 'group').length;
  return { unread, unanswered, stuck, ready, individual, group };
});

// Apply inbox filter state → extraFilters → refetch.
// Sync ngay extraFilters trên mount để first fetch dùng đúng default tab
// (Cá nhân → threadType=user) thay vì load tất cả conv.
extraFilters.value = inboxFilters.buildQueryParams();

let filterApplyTimer: ReturnType<typeof setTimeout> | null = null;
// M-tier follow-up (2026-05-21) — tách activeTab khỏi debounce.
// Tab click cần FEEDBACK NGAY (cache hit paint instant), 150ms debounce làm user
// cảm giác lag 280-420ms thay vì <100ms. Filter khác (tags/pills) vẫn debounce
// để tránh refetch khi user gõ nhiều ký tự.
watch(
  // GĐ2: chip kênh cũng cần phản hồi ngay như tab. GĐ3 bước 10: tab AI cũng vậy.
  () => [inboxFilters.state.activeTab, inboxFilters.state.channel, inboxFilters.state.handling],
  () => {
    if (filterApplyTimer) clearTimeout(filterApplyTimer);
    const params = inboxFilters.buildQueryParams();
    extraFilters.value = params;
    fetchConversations();
  },
);
watch(
  () => [
    inboxFilters.state.folderId,
    inboxFilters.state.saleAssigneeId,
    Array.from(inboxFilters.state.quickPills).join(','),
    inboxFilters.state.tagsZalo.join(','),
    inboxFilters.state.tagsCrm.join(','),
    inboxFilters.state.sortMode,
    inboxFilters.state.timeAxis,
    inboxFilters.state.timeRangePreset,
  ],
  () => {
    if (filterApplyTimer) clearTimeout(filterApplyTimer);
    filterApplyTimer = setTimeout(() => {
      const params = inboxFilters.buildQueryParams();
      extraFilters.value = params;
      fetchConversations();
    }, 150);
  },
  { deep: true }
);

// Anh chốt 2026-05-22: khi privacy state đổi (lock/unlock) → refetch conversation
// list + messages thread đang mở. Server sẽ trả msg.redacted + conv.redacted
// theo state mới → bubble blur cập nhật đúng cả cột 2 + cột 3 ngay lập tức
// (không phải F5 mới apply). Skip lần đầu mount.
const _privacyStore = usePrivacyStore();
watch(
  () => _privacyStore.isUnlocked,
  () => {
    fetchConversations();
    if (selectedConvId.value) fetchMessages(selectedConvId.value);
  },
);

// ════════ GĐ3 bước 10: tab AI ════════
const { counts: handlingCounts, fetchCounts: fetchHandlingCounts } = useAiHandling();

/** Số đếm 3 tab theo cùng chip kênh / nick / loại hội thoại đang lọc. */
function refreshHandlingCounts() {
  const p = inboxFilters.buildQueryParams();
  void fetchHandlingCounts({
    channel: p.channel,
    threadType: p.threadType,
    accountIds: selectedAccountIds.value.length ? selectedAccountIds.value.join(',') : (accountFilter.value ?? undefined),
  });
}
watch(
  () => [inboxFilters.state.activeTab, inboxFilters.state.channel, accountFilter.value, selectedAccountIds.value.join(',')],
  refreshHandlingCounts,
);

/** Tab "Cần người": việc AI chuyển người lên đầu — quá hạn trước, rồi hạn gần nhất; sau đó hội thoại đã tắt AI. */
const listConversations = computed<Conversation[]>(() => {
  if (inboxFilters.state.handling !== 'human') return conversations.value;
  const rank = (c: Conversation) => (c.ai?.state === 'handoff' ? (c.ai.accepted ? 1 : 0) : 2);
  const due = (c: Conversation) => (c.ai?.slaDueAt ? Date.parse(c.ai.slaDueAt) : Number.MAX_SAFE_INTEGER);
  return [...conversations.value].sort((a, b) => rank(a) - rank(b) || (rank(a) < 2 ? due(a) - due(b) : 0));
});

/** Hội thoại đang mở rời khỏi tab (vừa bấm Xong / Trả lại cho AI…) → giữ khung chat, không trắng màn. */
const stickyConv = ref<Conversation | null>(null);
watch(selectedConv, (c) => { if (c) stickyConv.value = c; });
const threadConv = computed(() => selectedConv.value ?? (stickyConv.value && stickyConv.value.id === selectedConvId.value ? stickyConv.value : null));

/** Sự kiện AI (chuyển người, lượt AI, nháp, đổi người lo) → làm mới danh sách + số đếm, gom 800ms. */
let aiRefreshTimer: ReturnType<typeof setTimeout> | null = null;
const offAiEvents = onAiEvent(() => {
  if (aiRefreshTimer) clearTimeout(aiRefreshTimer);
  aiRefreshTimer = setTimeout(() => {
    aiRefreshTimer = null;
    void fetchConversations({ bypassCache: true });
    refreshHandlingCounts();
  }, 800);
});

// ════════ Existing handlers ════════
// currentTypers: sale collab typing (typingUsers từ presence) + KH typing
// (typingConvIds từ Wave 1 zalo:typing socket). KH hiện thành "KH" hoặc tên contact.
// Loại bỏ CHÍNH user đang đăng nhập khỏi list — user tự biết mình đang gõ, không
// cần hiện "thanhpc@x đang nhập" cho chính họ thấy. Anh chốt 2026-05-22.
const currentTypers = computed(() => {
  const myId = currentUserId.value;
  const internalAll = (selectedConvId.value ? typingUsers.value.get(selectedConvId.value) : null) || [];
  const internal = myId ? internalAll.filter(u => u.userId !== myId) : internalAll;
  if (!selectedConvId.value || !typingConvIds.value.has(selectedConvId.value)) {
    return internal;
  }
  const conv = selectedConv.value;
  const customerName = conv?.contact?.fullName || (conv?.threadType === 'group' ? 'Thành viên' : 'Khách hàng');
  return [
    { userId: '__customer__', userName: customerName },
    ...internal,
  ];
});

async function onAddReaction(msgId: string, reaction: string) {
  if (!selectedConvId.value) return;
  await addReaction(selectedConvId.value, msgId, reaction);
}
async function onRemoveReaction(msgId: string, reaction: string) {
  if (!selectedConvId.value) return;
  await removeReaction(selectedConvId.value, msgId, reaction);
}
const toast = useToast();

/** GĐ2: gửi tin — báo lỗi thay vì im lặng (kênh mới: cửa sổ 24h, Gateway lỗi…; Zalo: nick mất kết nối…). */
async function onSend(content: string, replyMessageId?: string | null, styles?: Array<{ st: string; start: number; len: number }>) {
  try {
    const m = await sendMessage(content, replyMessageId, styles);
    if (m?.sendStatus === 'failed') toast.push(`Gửi lỗi: ${m.sendError || 'kênh từ chối'}`, 'error', 5000);
  } catch (err) {
    const msg = (err as { response?: { data?: { error?: string } } }).response?.data?.error;
    toast.push(`Chưa gửi được: ${msg || 'lỗi mạng, thử lại'}`, 'error', 5000);
  }
}

async function onDeleteMessage(msgId: string) {
  if (!selectedConvId.value) return;
  await deleteMessage(selectedConvId.value, msgId);
}
async function onUndoMessage(msgId: string) {
  if (!selectedConvId.value) return;
  try {
    await undoMessage(selectedConvId.value, msgId);
    toast.success('Đã thu hồi tin nhắn');
    await fetchMessages(selectedConvId.value);
  } catch (err: any) {
    toast.error(err?.response?.data?.error || 'Không thu hồi được tin');
  }
}
async function onEditMessage(msgId: string, content: string) {
  if (!selectedConvId.value) return;
  try {
    await editMessage(selectedConvId.value, msgId, content);
    toast.warning('Đã sửa trên CRM — KH ở Zalo vẫn thấy bản gốc');
    clearEditing();
    await fetchMessages(selectedConvId.value);
  } catch (err: any) {
    toast.error(err?.response?.data?.error || 'Không sửa được tin');
  }
}
async function onForwardMessage(msgId: string, targetIds: string[]) {
  if (!selectedConvId.value) return;
  try {
    await forwardMessage(selectedConvId.value, msgId, targetIds);
    toast.success(`Đã chuyển tiếp tới ${targetIds.length} hội thoại`);
  } catch (err: any) {
    toast.error(err?.response?.data?.error || 'Không chuyển tiếp được');
  }
}
async function onPinConversation() {
  if (!selectedConvId.value || !selectedConv.value) return;
  if (selectedConv.value.isPinned) {
    await unpinConversation(selectedConvId.value);
  } else {
    await pinConversation(selectedConvId.value);
  }
  // bypassCache: pin state đã đổi server-side → cache cũ sẽ làm conv flicker
  await fetchConversations({ bypassCache: true });
}
function onCancelReplyEdit() {
  clearReplyTo();
  clearEditing();
}
function onTyping() {
  if (selectedConvId.value) sendTypingEvent(selectedConvId.value);
}
function onFilterAccount(id: string | null) {
  accountFilter.value = id;
  fetchConversations();
}
function onFolderViewApplied(payload: { folderId: string | null; accountId: string | null }) {
  inboxFilters.setFolder(payload.folderId);
  accountFilter.value = payload.accountId;
  fetchConversations();
}
function onFiltersUpdate(params: Record<string, string>) {
  extraFilters.value = { ...extraFilters.value, ...params };
  fetchConversations();
}
function onConversationMoved(_id: string, _tab: string) {
  // bypassCache: conv vừa move qua tab khác → cache cũ sẽ flicker conv tại tab cũ
  fetchConversations({ bypassCache: true });
}

// Khi user tạo conv mới từ "Tin nhắn mới" dialog → refresh list + nav vào conv đó.
async function onComposeOpened(conversationId: string) {
  await fetchConversations();
  router.push({ name: 'Chat', params: { convId: conversationId } });
}

// Auto-show panel khi chọn conv có contact
const showContactPanel = ref(true);

// ════════ URL routing: /chat/:convId — deep-link hội thoại ════════
/** Khi user click 1 conv → push URL /chat/:id (watcher bên dưới sẽ trigger selectConversation) */
function onSelectConv(convId: string) {
  if (route.params.convId === convId) {
    // Click lại conv đang mở → vẫn refresh messages
    selectConversation(convId);
    return;
  }
  router.push({ name: 'Chat', params: { convId } });
}

// Watch route → select conv khi convId thay đổi (deep-link, back/forward, mới click)
watch(
  () => route.params.convId,
  (id) => {
    if (typeof id === 'string' && id && id !== selectedConvId.value) {
      selectConversation(id);
    }
  },
  { immediate: false },
);

// Watch query.contactId — khi nav từ Contacts/Friends qua /chat?contactId=xxx
// Resolve sang convId qua conversations list, rồi redirect /chat/:convId.
watch(
  [() => route.query.contactId, conversations],
  ([contactId, convs]) => {
    if (!contactId || typeof contactId !== 'string') return;
    if (!Array.isArray(convs) || !convs.length) return;
    const match = convs.find(c => c.contact?.id === contactId && c.threadType === 'user');
    if (match) {
      router.replace({ name: 'Chat', params: { convId: match.id } });
    }
  },
  { deep: false, immediate: false },
);

// Listener cho zalo-labels-synced custom event (dispatch từ MessageThread sau khi
// touch/assign/sync labels). Refetch conversation detail để update friendship.zaloLabels.
function onLabelsSynced() {
  if (selectedConvId.value) {
    selectConversation(selectedConvId.value);
  }
}

onMounted(async () => {
  if (!isMobile.value) {
    await fetchZaloAccounts();
    fetchConversations();
    refreshHandlingCounts(); // GĐ3 bước 10
    fetchAiConfig();
    initSocket();
    registerSocketListeners(getSocket());
    // Nếu URL đã có /chat/:convId → select luôn (deep-link)
    const initId = route.params.convId;
    if (typeof initId === 'string' && initId) {
      selectConversation(initId);
    }
    window.addEventListener('zalo-labels-synced', onLabelsSynced);
  }
});
onUnmounted(() => {
  offAiEvents(); // GĐ3 bước 10
  if (aiRefreshTimer) clearTimeout(aiRefreshTimer);
  if (!isMobile.value) {
    destroySocket();
    window.removeEventListener('zalo-labels-synced', onLabelsSynced);
  }
});

let searchTimeout: ReturnType<typeof setTimeout>;
watch(searchQuery, () => {
  clearTimeout(searchTimeout);
  searchTimeout = setTimeout(() => fetchConversations(), 300);
});
</script>

<style scoped>
/* ════════ Responsive chat layout — adaptive 4 tier + filter collapse ════════
   Filter rail có 2 mode: expanded (default tier width) hoặc collapsed (56px).
   Collapse state qua :has(.filter-rail.collapsed) — auto sync khi FilterRail
   toggle localStorage. Grid template column 1 thay đổi theo. */
.smax-chat-grid {
  display: grid;
  grid-template-columns: 290px 380px 1fr 350px;
  height: calc(100vh - var(--smax-topnav-h, 52px));
  overflow: hidden;
  background: var(--smax-grey-100);
}

/* Khi info-panel đóng, col 4 collapse → grid auto-adjust */
.smax-chat-grid:has(.smax-info-col:not(:empty)) { /* presence query placeholder */ }
.smax-chat-grid:not(:has(.smax-info-col)) {
  grid-template-columns: 290px 380px 1fr;
}
/* Khi filter rail collapsed → col 1 = 56px (cả new sidebar lẫn legacy) */
.smax-chat-grid:has(.filter-rail.collapsed),
.smax-chat-grid:has(.filter-sidebar.collapsed) {
  grid-template-columns: 56px 380px 1fr 350px;
}
.smax-chat-grid:has(.filter-rail.collapsed):not(:has(.smax-info-col)),
  .smax-chat-grid:has(.filter-sidebar.collapsed):not(:has(.smax-info-col)),
.smax-chat-grid:has(.filter-sidebar.collapsed):not(:has(.smax-info-col)) {
  grid-template-columns: 56px 380px 1fr;
}

.smax-conv-col,
.smax-msg-col,
.smax-info-col {
  min-width: 0; min-height: 0;
  height: 100%;
  overflow: hidden;
}

.smax-conv-col {
  border-right: 1px solid var(--smax-grey-200);
  background: var(--smax-bg);
}

.smax-msg-col {
  background: var(--smax-grey-100);
}

/* HD+ compact: thu nhỏ chút để thread có thêm space */
@media (max-width: 1700px) {
  .smax-chat-grid { grid-template-columns: 260px 340px 1fr 310px; }
  .smax-chat-grid:not(:has(.smax-info-col)) {
    grid-template-columns: 260px 340px 1fr;
  }
  .smax-chat-grid:has(.filter-rail.collapsed),
  .smax-chat-grid:has(.filter-sidebar.collapsed) {
    grid-template-columns: 56px 340px 1fr 310px;
  }
  .smax-chat-grid:has(.filter-rail.collapsed):not(:has(.smax-info-col)),
  .smax-chat-grid:has(.filter-sidebar.collapsed):not(:has(.smax-info-col)) {
    grid-template-columns: 56px 340px 1fr;
  }
}
/* Tight: filter rail vẫn show nhưng compact */
@media (max-width: 1440px) {
  .smax-chat-grid { grid-template-columns: 240px 320px 1fr 280px; }
  .smax-chat-grid:not(:has(.smax-info-col)) {
    grid-template-columns: 240px 320px 1fr;
  }
  .smax-chat-grid:has(.filter-rail.collapsed),
  .smax-chat-grid:has(.filter-sidebar.collapsed) {
    grid-template-columns: 56px 320px 1fr 280px;
  }
  .smax-chat-grid:has(.filter-rail.collapsed):not(:has(.smax-info-col)),
  .smax-chat-grid:has(.filter-sidebar.collapsed):not(:has(.smax-info-col)) {
    grid-template-columns: 56px 320px 1fr;
  }
}
/* < 1200: drop filter rail */
@media (max-width: 1200px) {
  .smax-chat-grid { grid-template-columns: 0 320px 1fr 280px; }
  .smax-chat-grid:not(:has(.smax-info-col)) {
    grid-template-columns: 0 320px 1fr;
  }
  .smax-chat-grid > :first-child { display: none; }
}
/* < 1024: drop info panel too — chỉ còn conv list + thread */
@media (max-width: 1024px) {
  .smax-chat-grid { grid-template-columns: 320px 1fr; }
  .smax-chat-grid > :first-child,
  .smax-chat-grid > :nth-child(4) { display: none; }
}
</style>
