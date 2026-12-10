<!-- TAKI OmniChat GĐ2 bước 10 (12/2026): trang "Kênh kết nối" — theo docs/design/ui/B6-Kenh-ket-noi.png.
     Lưới thẻ kênh (Zalo gộp 1 thẻ; chat web / Messenger / Instagram = hộp thư Chatwoot chạy ẩn) + sức khoẻ,
     nút "Đồng bộ kênh", mã nhúng chat web. Lô gộp (09/12/2026): tạo chat website NGAY TẠI ĐÂY, không mở Chatwoot. Mức tự chủ AI chỉ hiển thị (GĐ 3 mới dùng).
     Backend: modules/channels/channel-settings*.ts. -->
<template>
  <div class="chv">
    <header class="chv-head">
      <div>
        <h2 class="chv-title">Kênh kết nối</h2>
        <p class="chv-desc">Quản lý các tài khoản nhận và gửi tin nhắn.</p>
        <div v-if="data" class="chv-health" aria-label="Tình trạng hệ thống kênh">
          <span class="hp" :class="data.health.gateway === 'up' ? 'ok' : 'bad'" title="Gateway: máy chủ nhận và gửi tin của mọi kênh">
            <i></i>Máy nhận tin: {{ data.health.gateway === 'up' ? 'đang chạy' : 'đang tắt' }}
          </span>
          <span class="hp" :class="chatwootHealth.cls" title="Hộp thư chạy ẩn cho Chat web, Messenger, Instagram"><i></i>Hộp thư web và Meta: {{ chatwootHealth.text }}</span>
        </div>
      </div>
      <div class="chv-actions">
        <button class="btn" :disabled="syncing || loading" @click="sync">
          <span v-if="syncing" class="spin" aria-hidden="true"></span>
          {{ syncing ? 'Đang đồng bộ…' : 'Đồng bộ kênh' }}
        </button>
        <button class="btn primary" @click="openAdd(null)">+ Thêm kênh</button>
      </div>
    </header>

    <div v-if="error" class="chv-alert bad">{{ error }} <button class="link" @click="load">Thử lại</button></div>

    <div v-if="loading && !data" class="chv-grid">
      <div v-for="i in 8" :key="i" class="card skeleton"></div>
    </div>

    <template v-if="data">
      <section class="chv-grid" aria-label="Danh sách kênh">
        <!-- Zalo cá nhân: một thẻ cho mọi nick -->
        <article class="card">
          <div class="logo" :style="{ background: '#0068FF' }">Z</div>
          <h3 class="card-title">Zalo cá nhân</h3>
          <p class="card-sub">{{ data.zalo.total ? `${data.zalo.connected}/${data.zalo.total} nick đang kết nối` : 'Chưa có nick nào' }}</p>
          <div class="card-row">
            <span class="pill" :class="zaloPill.cls">{{ zaloPill.text }}</span>
            <router-link class="btn sm" to="/settings/channels/zalo">{{ data.zalo.total ? 'Quản lý nick' : 'Kết nối' }}</router-link>
          </div>
          <p class="card-ai" title="Luật cứng: Zalo cá nhân AI chỉ soạn nháp">✦ AI: {{ autonomyText(data.zalo.autonomyLevel) }}</p>
        </article>

        <!-- Tài khoản kênh ngoài Zalo -->
        <article v-for="a in data.accounts" :key="a.id" class="card" :class="{ dim: a.status === 'archived' }">
          <div class="logo" :style="{ background: meta(a.type).background }">{{ meta(a.type).glyph }}</div>
          <h3 class="card-title">{{ meta(a.type).title }}</h3>
          <p class="card-sub" :title="a.displayName || ''">{{ a.displayName || '—' }}</p>
          <div class="card-row">
            <span class="pill" :class="accountPill(a).cls" :title="accountPill(a).hint">{{ accountPill(a).text }}</span>
            <button
              v-if="a.reauthorizationRequired && a.status !== 'archived' && META_TYPES.includes(a.type as never)"
              class="btn sm fb" :disabled="metaBusy" @click="metaReauth(a)"
            >{{ metaBusy ? 'Đang mở Facebook…' : 'Kết nối lại' }}</button>
          </div>
          <p class="card-meta">
            {{ a.conversationCount }} hội thoại<template v-if="a.lastMessageAt"> · tin gần nhất {{ ago(a.lastMessageAt) }}</template>
          </p>
          <router-link class="card-ai" to="/settings/crm/ai" title="Đổi ở Cài đặt AI → Mức tự chủ">✦ AI: {{ aiText(a) }}</router-link>
          <button
            v-if="a.source === 'chatwoot' && a.status !== 'archived' && REMOVABLE.includes(a.type as never)"
            class="link card-rm" :aria-label="`Gỡ kênh ${meta(a.type).title} ${a.displayName || ''}`" @click="removing = a"
          >Gỡ kênh</button>
        </article>

        <!-- Kênh lõi GĐ 2 chưa có -->
        <article v-for="t in missingCore" :key="t" class="card">
          <div class="logo" :style="{ background: meta(t).background }">{{ meta(t).glyph }}</div>
          <h3 class="card-title">{{ meta(t).title }}</h3>
          <p class="card-sub">&nbsp;</p>
          <div class="card-row">
            <span class="pill off">○ Chưa kết nối</span>
            <button class="btn sm" @click="openAdd(t)">Kết nối</button>
          </div>
        </article>

        <!-- Kênh các giai đoạn sau -->
        <article v-for="t in comingShown" :key="t" class="card later">
          <div class="logo" :style="{ background: meta(t).background }">{{ meta(t).glyph }}</div>
          <h3 class="card-title">{{ meta(t).title }}</h3>
          <p class="card-sub">&nbsp;</p>
          <div class="card-row"><span class="pill off">Sắp có</span></div>
        </article>
      </section>

      <!-- Chat trên website -->
      <section class="web card-lg" aria-labelledby="web-title">
        <div class="web-head">
          <h3 id="web-title" class="web-title">Chat trên website</h3>
          <select v-if="widgets.length > 1" v-model="widgetId" class="web-select" aria-label="Chọn kênh chat web">
            <option v-for="w in widgets" :key="w.id" :value="w.id">{{ w.displayName || 'Chat web' }}</option>
          </select>
        </div>

        <div v-if="!widget" class="web-empty">
          Chưa có kênh chat website.
          <button class="link" @click="openAdd('webchat')">Tạo kênh chat website</button>
        </div>

        <div v-else class="web-body">
          <div class="web-col">
            <h4 class="web-sub">Mã nhúng</h4>
            <pre class="code" aria-label="Mã nhúng chat web"><code>{{ widget.widget!.embedCode }}</code></pre>
            <div class="web-copy">
              <button class="btn" @click="copy(widget.widget!.embedCode)">{{ copied ? 'Đã chép ✓' : 'Sao chép mã' }}</button>
              <span class="hint">Dán trước thẻ <code>&lt;/body&gt;</code> của website.</span>
            </div>
            <p v-if="!data.publicChat.ready" class="chv-alert warn">
              Địa chỉ <b>{{ data.publicChat.url }}</b> chưa mở ra internet, nên dán mã lúc này khách chưa chat được.
              Mở địa chỉ này là việc cần làm trước khi bật thật.
            </p>
          </div>

          <div class="web-col">
            <h4 class="web-sub">Xem trước</h4>
            <!-- Xem trước gần đúng khung chat khách thấy trên website (ảnh B8): đầu khung, lời chào, ô nhập -->
            <div class="wpv" :style="{ '--wpv': color }" aria-label="Xem trước khung chat trên website">
              <div class="wpv-head">
                <span class="wpv-av" aria-hidden="true">{{ (widget.displayName || siteName).charAt(0).toUpperCase() }}</span>
                <div class="wpv-who">
                  <b>{{ widget.displayName || siteName }}</b>
                  <span>● {{ REPLY_TIMES.find((r) => r.v === widget!.widget!.replyTime)?.t ?? REPLY_TIMES[0]!.t }}</span>
                </div>
                <span class="wpv-min" aria-hidden="true">–</span>
              </div>
              <div class="wpv-body">
                <div class="wpv-msg">{{ widget.widget!.welcomeTitle || 'Chào anh chị 👋' }}<template v-if="widget.widget!.welcomeTagline"> {{ widget.widget!.welcomeTagline }}</template></div>
                <div v-if="widget.welcome?.enabled" class="wpv-msg">
                  {{ widget.welcome.text }}
                  <span class="wpv-btns"><span v-for="b in widget.welcome.buttons" :key="b" class="wpv-btn">{{ b }}</span></span>
                </div>
                <div class="wpv-ai"><span class="wpv-ai-tag">✦ Trợ lý AI</span>Tin AI tự gửi mang tên "✦ Trợ lý AI"; tin nhân viên mang tên "TAKI Academy".</div>
              </div>
              <div class="wpv-input"><span>Nhập tin nhắn…</span><i aria-hidden="true">➤</i></div>
            </div>
            <p class="hint">Xem trước gần đúng. Chữ ở chân khung và tên người gửi do hộp thư web hiển thị.</p>
            <ul class="web-props">
              <li><span class="sw" :style="{ background: color }"></span>Màu chủ đạo <b>{{ color }}</b></li>
              <li>Giờ làm việc: {{ hoursText(widget.widget!.workingHours) }}</li>
              <li>Lời chào: {{ widget.widget!.welcomeTitle || '—' }}<template v-if="widget.widget!.welcomeTagline"> — {{ widget.widget!.welcomeTagline }}</template></li>
              <li>
                <span class="pill" :class="widget.widget!.hmacMandatory ? 'ok' : 'off'">
                  {{ widget.widget!.hmacMandatory ? '● Xác minh khách đã đăng nhập: bật' : '○ Xác minh khách đã đăng nhập: tắt' }}
                </span>
              </li>
            </ul>
            <button class="btn sm" @click="openEdit(widget)">Chỉnh khung chat</button>
            <div v-if="widget.welcome" class="welcome-row">
              <button
                type="button" role="switch" class="tg" :aria-checked="widget.welcome.enabled" :disabled="savingWelcome"
                aria-labelledby="welcome-lbl" @click="toggleWelcome(widget)"
              ><span aria-hidden="true"></span></button>
              <div>
                <b id="welcome-lbl">Tin chào kèm 3 nút gợi ý</b>
                <p class="hint">Khách mở khung chat lần đầu sẽ thấy câu chào và nút {{ widget.welcome.buttons.join(' · ') }}. Bấm "Nói chuyện với tư vấn viên" thì hội thoại sang tab Cần người.</p>
              </div>
            </div>
          </div>
        </div>
      </section>
    </template>

    <!-- Gộp 3: chỉnh khung chat website ngay trong OmniChat -->
    <div v-if="edit" class="modal-bg" @click.self="edit = null">
      <form class="modal wf" role="dialog" aria-modal="true" aria-labelledby="edit-title" @submit.prevent="saveEdit">
        <h3 id="edit-title" class="modal-title">Chỉnh khung chat website</h3>
        <label for="ed-name">Tên kênh</label>
        <input id="ed-name" v-model="edit.name" maxlength="60" required />
        <label for="ed-url">Địa chỉ website</label>
        <input id="ed-url" v-model="edit.websiteUrl" maxlength="300" inputmode="url" required />
        <div class="wf-row">
          <div>
            <label for="ed-title">Lời chào</label>
            <input id="ed-title" v-model="edit.welcomeTitle" maxlength="100" placeholder="Xin chào 👋" />
          </div>
          <div class="wf-color">
            <label for="ed-color">Màu</label>
            <input id="ed-color" v-model="edit.widgetColor" type="color" />
          </div>
        </div>
        <label for="ed-tag">Câu phụ dưới lời chào</label>
        <input id="ed-tag" v-model="edit.welcomeTagline" maxlength="255" placeholder="Ví dụ: Hỏi gì cũng được, TAKI trả lời ngay" />
        <label for="ed-reply">Khách thấy "thường trả lời trong…"</label>
        <select id="ed-reply" v-model="edit.replyTime">
          <option v-for="r in REPLY_TIMES" :key="r.v" :value="r.v">{{ r.t }}</option>
        </select>
        <div class="wh">
          <label class="wh-on"><input v-model="edit.workingHours.enabled" type="checkbox" /> Bật giờ làm việc (giờ Việt Nam)</label>
          <template v-if="edit.workingHours.enabled">
            <div class="days" role="group" aria-label="Ngày làm việc">
              <label v-for="d in DAYS" :key="d.v" class="day" :class="{ on: edit.workingHours.days.includes(d.v) }">
                <input v-model="edit.workingHours.days" type="checkbox" :value="d.v" />{{ d.t }}
              </label>
            </div>
            <div class="wf-row2">
              <div><label for="ed-open">Mở</label><input id="ed-open" v-model="edit.workingHours.open" type="time" required /></div>
              <div><label for="ed-close">Đóng</label><input id="ed-close" v-model="edit.workingHours.close" type="time" required /></div>
            </div>
            <label for="ed-ooo">Tin tự động ngoài giờ</label>
            <input id="ed-ooo" v-model="edit.workingHours.outOfOfficeMessage" maxlength="500" placeholder="Ví dụ: TAKI đã nhận tin, sáng mai em trả lời anh chị ạ" />
          </template>
        </div>
        <div class="modal-foot gap">
          <button type="button" class="btn" @click="edit = null">Huỷ</button>
          <button type="submit" class="btn primary" :disabled="savingEdit">{{ savingEdit ? 'Đang lưu…' : 'Lưu' }}</button>
        </div>
      </form>
    </div>

    <!-- Gộp 3: gỡ kênh (không hoàn tác) -->
    <div v-if="removing" class="modal-bg" @click.self="removing = null">
      <div class="modal" role="alertdialog" aria-modal="true" aria-labelledby="rm-title" aria-describedby="rm-desc">
        <h3 id="rm-title" class="modal-title">Gỡ kênh {{ meta(removing.type).title }} "{{ removing.displayName || '—' }}"?</h3>
        <p id="rm-desc" class="rm-desc">
          Khách sẽ không nhắn được qua kênh này nữa<template v-if="removing.type === 'webchat'"> (mã nhúng trên website ngừng chạy)</template>.
          {{ removing.conversationCount }} hội thoại cũ vẫn giữ trong OmniChat để xem lại. Không hoàn tác được: muốn dùng lại phải tạo hoặc kết nối lại từ đầu.
        </p>
        <div class="modal-foot gap">
          <button class="btn" :disabled="removingBusy" @click="removing = null">Huỷ</button>
          <button class="btn danger" :disabled="removingBusy" @click="confirmRemove">{{ removingBusy ? 'Đang gỡ…' : 'Gỡ kênh' }}</button>
        </div>
      </div>
    </div>

    <!-- Thêm kênh -->
    <div v-if="addOpen" class="modal-bg" @click.self="addOpen = false">
      <div class="modal" role="dialog" aria-modal="true" aria-labelledby="add-title">
        <h3 id="add-title" class="modal-title">Thêm kênh</h3>
        <div class="opt" :class="{ focus: addFocus === 'zalo' }">
          <div class="logo sm" style="background:#0068FF">Z</div>
          <div class="opt-body">
            <b>Zalo cá nhân</b>
            <p>Thêm nick và quét mã QR ở trang Tài khoản Zalo.</p>
          </div>
          <router-link class="btn sm" to="/settings/channels/zalo">Mở</router-link>
        </div>
        <!-- Chat website: tạo ngay trong OmniChat (Lô gộp) -->
        <div class="opt" :class="{ focus: addFocus === 'webchat' }">
          <div class="logo sm" :style="{ background: meta('webchat').background }">{{ meta('webchat').glyph }}</div>
          <div class="opt-body">
            <b>Chat trên website</b>
            <p>Tạo khung chat cho website của anh chị. Xong là có mã nhúng để dán vào website.</p>
            <form class="wf" @submit.prevent="createWeb">
              <label for="wf-name">Tên kênh</label>
              <input id="wf-name" v-model="webForm.name" maxlength="60" placeholder="Ví dụ: Website TAKI" required />
              <label for="wf-url">Địa chỉ website</label>
              <input id="wf-url" v-model="webForm.websiteUrl" maxlength="300" placeholder="https://taki.vn" inputmode="url" required />
              <div class="wf-row">
                <div>
                  <label for="wf-title">Lời chào trên khung chat</label>
                  <input id="wf-title" v-model="webForm.welcomeTitle" maxlength="100" placeholder="Xin chào 👋" />
                </div>
                <div class="wf-color">
                  <label for="wf-color">Màu</label>
                  <input id="wf-color" v-model="webForm.widgetColor" type="color" />
                </div>
              </div>
              <button class="btn sm primary" type="submit" :disabled="creating || webForm.name.trim().length < 2 || !webForm.websiteUrl.trim()">
                {{ creating ? 'Đang tạo…' : 'Tạo kênh chat website' }}
              </button>
            </form>
          </div>
        </div>
        <!-- Messenger / Instagram: Gộp bước 2. Đăng nhập Facebook bằng app Meta chung, chọn Trang. -->
        <div class="opt" :class="{ focus: addFocus === 'messenger' || addFocus === 'instagram' }">
          <div class="logos">
            <div v-for="t in META_TYPES" :key="t" class="logo xs" :style="{ background: meta(t).background }">{{ meta(t).glyph }}</div>
          </div>
          <div class="opt-body">
            <b>Messenger · Instagram</b>
            <span v-if="metaCfg?.mode === 'mock'" class="pill warn mock-tag" title="Không gọi Facebook thật; Trang và kênh là dữ liệu thử">Giả lập</span>
            <p>Đăng nhập Facebook bằng tài khoản quản trị Trang rồi chọn Trang. Trang có liên kết Instagram doanh nghiệp thì nhận luôn tin Instagram.</p>
            <p v-if="metaCfg && metaCfg.mode === 'off'" class="hint">{{ metaCfg.reason }}. Đang chờ Meta duyệt ứng dụng.</p>
            <template v-else-if="metaPick">
              <p v-if="!metaPick.pages.length" class="hint">Tài khoản này không quản trị Trang nào.</p>
              <div v-else class="pages" role="radiogroup" aria-label="Chọn Trang Facebook">
                <label v-for="p in metaPick.pages" :key="p.id" class="page" :class="{ dis: p.exists }">
                  <input v-model="metaPageId" type="radio" name="meta-page" :value="p.id" :disabled="p.exists" />
                  <span><b>{{ p.name }}</b><small>{{ p.exists ? 'Đã kết nối' : p.category }}</small></span>
                </label>
              </div>
              <div class="wf-btns">
                <button class="btn sm primary" :disabled="!metaPageId || metaBusy" @click="metaConnectPage">{{ metaBusy ? 'Đang kết nối…' : 'Kết nối Trang này' }}</button>
                <button class="btn sm" :disabled="metaBusy" @click="metaPick = null; metaPageId = ''">Huỷ</button>
              </div>
            </template>
            <button v-else class="btn sm fb" :disabled="!metaCfg || metaBusy" @click="metaLogin">
              {{ metaBusy ? 'Đang mở Facebook…' : 'Kết nối Facebook' }}
            </button>
          </div>
        </div>
        <p class="hint">Sắp có: Zalo OA, TikTok Shop, Shopee, Lazada, WhatsApp, Telegram, Email.</p>
        <div class="modal-foot"><button class="btn" @click="addOpen = false">Đóng</button></div>
      </div>
    </div>
  </div>
</template>

<script setup lang="ts">
import { computed, onMounted, reactive, ref, watch } from 'vue';
import { api } from '@/api';
import { CHANNELS } from '@/constants/channels';
import { useToast } from '@/composables/use-toast';

interface Widget {
  websiteToken: string; websiteUrl: string | null; widgetColor: string | null;
  welcomeTitle: string | null; welcomeTagline: string | null; hmacMandatory: boolean; embedCode: string;
  replyTime?: string; workingHours?: WorkingHours;
}
interface WorkingHours { enabled: boolean; days: number[]; open: string; close: string; outOfOfficeMessage: string }
interface Account {
  id: string; type: string; label: string; displayName: string | null; status: string; autonomyLevel: number;
  source: 'chatwoot' | 'other'; inboxId: number | null; reauthorizationRequired: boolean; missingInChatwoot: boolean;
  syncedAt: string | null; conversationCount: number; autoIntents?: number; lastMessageAt: string | null; widget: Widget | null;
  welcome?: { enabled: boolean; text: string; buttons: string[] } | null;
}
interface ChannelsData {
  health: { gateway: 'up' | 'down'; chatwoot: 'ok' | 'down' | 'off' | 'unknown' };
  zalo: { total: number; connected: number; autonomyLevel: number };
  accounts: Account[];
  publicChat: { url: string; ready: boolean };
}
interface SyncResult { created: number; updated: number; reconnected: number; missing: number; unsupported: Array<{ name: string }> }

const CORE = ['webchat', 'messenger', 'instagram'] as const;
const COMING = ['zalo_oa', 'tiktok_shop', 'shopee', 'whatsapp'] as const;
const EXTRA: Record<string, { title: string; background: string; glyph: string }> = {
  zalo_oa: { title: 'Zalo OA', background: '#0068FF', glyph: 'Z' },
  tiktok_shop: { title: 'TikTok Shop', background: '#111827', glyph: '♪' },
  shopee: { title: 'Shopee', background: '#EE4D2D', glyph: 'S' },
};
const TITLE: Record<string, string> = { webchat: 'Chat website', messenger: 'Messenger', instagram: 'Instagram', whatsapp: 'WhatsApp', telegram: 'Telegram', email: 'Email' };

const toast = useToast();
const data = ref<ChannelsData | null>(null);
const loading = ref(false);
const syncing = ref(false);
const error = ref('');
const copied = ref(false);
const widgetId = ref<string | null>(null);
const addOpen = ref(false);
const addFocus = ref<string | null>(null);

function meta(type: string) {
  if (EXTRA[type]) return EXTRA[type]!;
  const c = (CHANNELS as Record<string, { background: string; glyph: string; label: string }>)[type];
  return { title: TITLE[type] ?? c?.label ?? type, background: c?.background ?? '#94A3B8', glyph: c?.glyph ?? '•' };
}

function autonomyText(level: number): string {
  return level >= 2 ? 'tự gửi' : level === 1 ? 'tự gửi có điều kiện' : 'chỉ soạn nháp';
}

/** Thẻ kênh: AI thực sự làm gì (khớp ô "Có điều kiện" ở Cài đặt AI). */
function aiText(a: Account): string {
  const n = a.autoIntents ?? 0;
  if (a.autonomyLevel < 1 || n === 0) return 'chỉ soạn nháp';
  return `tự gửi ${n} loại câu hỏi`;
}

function ago(iso: string): string {
  const min = Math.max(0, Math.round((Date.now() - new Date(iso).getTime()) / 60_000));
  if (min < 1) return 'vừa xong';
  if (min < 60) return `${min} phút trước`;
  const h = Math.floor(min / 60);
  if (h < 24) return `${h} giờ trước`;
  return `${Math.floor(h / 24)} ngày trước`;
}

const chatwootHealth = computed(() => {
  const s = data.value?.health.chatwoot;
  if (s === 'ok') return { cls: 'ok', text: 'đang chạy' };
  if (s === 'off') return { cls: 'warn', text: 'chưa bật' };
  if (s === 'down') return { cls: 'bad', text: 'không phản hồi' };
  return { cls: 'off', text: 'chưa rõ' };
});

const zaloPill = computed(() => {
  const z = data.value?.zalo;
  if (!z?.total) return { cls: 'off', text: '○ Chưa kết nối' };
  if (z.connected === 0) return { cls: 'bad', text: '● Mất kết nối' };
  return { cls: 'ok', text: '● Đang hoạt động' };
});

function accountPill(a: Account): { cls: string; text: string; hint?: string } {
  if (a.status === 'archived') return { cls: 'off', text: 'Ngừng dùng' };
  if (a.status === 'paused') return { cls: 'off', text: '❚❚ Tạm dừng' };
  if (a.missingInChatwoot || a.status === 'disconnected') {
    return { cls: 'bad', text: '● Mất kết nối', hint: 'Hộp thư của kênh này không còn — hội thoại cũ vẫn xem được' };
  }
  if (a.reauthorizationRequired) return { cls: 'warn', text: '● Cần kết nối lại', hint: 'Meta yêu cầu đăng nhập Facebook lại cho Trang này' };
  const h = data.value!.health;
  if (h.gateway !== 'up') return { cls: 'bad', text: '● Mất kết nối', hint: 'Máy nhận tin (Gateway) đang tắt: chưa nhận, gửi được tin cho tới khi chạy lại' };
  if (a.source === 'chatwoot' && h.chatwoot !== 'ok') return { cls: 'warn', text: '● Cần kiểm tra', hint: `Hộp thư web và Meta: ${chatwootHealth.value.text}` };
  return { cls: 'ok', text: '● Đang hoạt động' };
}

/** "Sắp có" chỉ cho loại kênh chưa có tài khoản nào (tránh 2 thẻ TikTok Shop khi đã nối). */
const comingShown = computed(() => COMING.filter((t) => !data.value?.accounts.some((a) => a.type === t && a.status !== 'archived')));
const missingCore = computed(() => CORE.filter((t) => !data.value?.accounts.some((a) => a.type === t && a.status !== 'archived')));
const widgets = computed(() => (data.value?.accounts ?? []).filter((a) => a.type === 'webchat' && a.widget && a.status !== 'archived'));
const widget = computed(() => widgets.value.find((w) => w.id === widgetId.value) ?? widgets.value[0] ?? null);
const color = computed(() => {
  const c = widget.value?.widget?.widgetColor ?? '';
  return /^#[0-9a-f]{3,8}$/i.test(c) ? c : '#4F46E5';
});
const siteName = computed(() => {
  const u = widget.value?.widget?.websiteUrl;
  try { return u ? new URL(u).hostname : widget.value?.displayName ?? 'Website'; } catch { return u ?? 'Website'; }
});

watch(widgets, (ws) => { if (!ws.some((w) => w.id === widgetId.value)) widgetId.value = ws[0]?.id ?? null; });

function errMsg(err: unknown, fallback: string): string {
  return (err as { response?: { data?: { error?: string } } }).response?.data?.error || fallback;
}

async function load() {
  loading.value = true;
  error.value = '';
  try {
    data.value = (await api.get('/channels')).data;
  } catch (err) {
    error.value = errMsg(err, 'Không tải được danh sách kênh');
  } finally {
    loading.value = false;
  }
}

async function sync() {
  syncing.value = true;
  try {
    const { data: r } = await api.post<ChannelsData & SyncResult>('/channels/sync-chatwoot', {}, SLOW);
    data.value = r;
    const parts = [
      r.created && `${r.created} kênh mới`,
      r.updated && `${r.updated} cập nhật`,
      r.reconnected && `${r.reconnected} nối lại`,
      r.missing && `${r.missing} kênh không còn hộp thư`,
    ].filter(Boolean);
    toast.push(`Đồng bộ xong${parts.length ? ': ' + parts.join(', ') : ' — không có thay đổi'}`, r.missing ? 'warning' : 'success', 4000);
    if (r.unsupported.length) {
      toast.push(`Bỏ qua ${r.unsupported.length} hộp thư loại chưa hỗ trợ: ${r.unsupported.map((u) => u.name).join(', ')}`, 'default', 5000);
    }
  } catch (err) {
    toast.push(errMsg(err, 'Không đồng bộ được'), 'error', 5000);
  } finally {
    syncing.value = false;
  }
}

const savingWelcome = ref(false);
async function toggleWelcome(acc: Account) {
  if (!acc.welcome) return;
  const enabled = !acc.welcome.enabled;
  savingWelcome.value = true;
  try {
    const { data: r } = await api.patch<{ welcome: Account['welcome'] }>(`/channels/${acc.id}/welcome`, { enabled });
    acc.welcome = r.welcome;
    toast.push(enabled ? 'Đã bật tin chào kèm nút' : 'Đã tắt tin chào kèm nút', 'success', 2500);
  } catch (err) {
    toast.push(errMsg(err, 'Không lưu được'), 'error', 4000);
  } finally {
    savingWelcome.value = false;
  }
}

async function copy(text: string) {
  try {
    await navigator.clipboard.writeText(text);
  } catch {
    const ta = document.createElement('textarea');
    ta.value = text;
    document.body.appendChild(ta);
    ta.select();
    document.execCommand('copy');
    ta.remove();
  }
  copied.value = true;
  toast.push('Đã chép mã nhúng', 'success', 2000);
  setTimeout(() => { copied.value = false; }, 2000);
}

/** Thao tác kênh đi qua Gateway tới hộp thư ẩn (có thể 2 lượt, mỗi lượt tới 25 giây ở CRM): chờ lâu hơn mặc định 30 giây. */
const SLOW = { timeout: 60_000 };
const META_TYPES = ['messenger', 'instagram'] as const;
const creating = ref(false);
const webForm = reactive({ name: '', websiteUrl: '', welcomeTitle: '', widgetColor: '#F97316' });
async function createWeb() {
  creating.value = true;
  try {
    const url = webForm.websiteUrl.trim();
    const { data: r } = await api.post<ChannelsData & { channelAccountId: string | null }>('/channels/webchat', {
      ...webForm,
      websiteUrl: /^https?:\/\//i.test(url) ? url : `https://${url}`,
    }, SLOW);
    data.value = r;
    if (r.channelAccountId) widgetId.value = r.channelAccountId;
    addOpen.value = false;
    Object.assign(webForm, { name: '', websiteUrl: '', welcomeTitle: '' });
    toast.push('Đã tạo kênh chat website. Sao chép mã nhúng bên dưới để dán vào website', 'success', 5000);
  } catch (err) {
    toast.push(errMsg(err, 'Không tạo được kênh chat website'), 'error', 5000);
  } finally {
    creating.value = false;
  }
}

// ── Gộp bước 2: Kết nối Facebook / Instagram ──
interface MetaCfg { mode: 'off' | 'mock' | 'live'; appId: string | null; apiVersion: string; mockToken: string | null; reason: string | null }
interface MetaPick { selectionId: string; pages: Array<{ id: string; name: string; category: string; exists: boolean }> }
const metaCfg = ref<MetaCfg | null>(null);
const metaPick = ref<MetaPick | null>(null);
const metaPageId = ref('');
const metaBusy = ref(false);
const FB_SCOPES = 'pages_manage_metadata,business_management,pages_messaging,pages_show_list,pages_read_engagement,instagram_basic,instagram_manage_messages';
type FbSdk = { init: (o: object) => void; login: (cb: (r: { authResponse?: { accessToken?: string } }) => void, o: object) => void };
let fbReady: Promise<FbSdk> | null = null;

/** Nạp JS SDK Facebook sớm (khi mở cửa sổ) để FB.login chạy ngay trong cú bấm, trình duyệt không chặn cửa sổ bật lên. */
function preloadFb(cfg: MetaCfg): Promise<FbSdk> {
  fbReady ??= new Promise<FbSdk>((resolve, reject) => {
    const w = window as unknown as { FB?: FbSdk; fbAsyncInit?: () => void };
    const done = () => { w.FB!.init({ appId: cfg.appId, version: cfg.apiVersion, xfbml: false, cookie: false }); resolve(w.FB!); };
    if (w.FB) return done();
    w.fbAsyncInit = done;
    const sc = document.createElement('script');
    sc.src = 'https://connect.facebook.net/vi_VN/sdk.js';
    sc.async = true;
    sc.onerror = () => { fbReady = null; reject(new Error('Không tải được Facebook (mạng chặn?)')); };
    document.head.appendChild(sc);
  });
  return fbReady;
}

async function loadMetaCfg() {
  if (metaCfg.value) return;
  try {
    metaCfg.value = (await api.get<MetaCfg>('/channels/meta/config')).data;
    if (metaCfg.value.mode === 'live') preloadFb(metaCfg.value).catch(() => {});
  } catch {
    metaCfg.value = { mode: 'off', appId: null, apiVersion: '', mockToken: null, reason: 'Không đọc được cấu hình kết nối Facebook' };
  }
}

function fbToken(cfg: MetaCfg): Promise<string | null> {
  if (cfg.mode === 'mock') return Promise.resolve(cfg.mockToken);
  return preloadFb(cfg).then((FB) => new Promise((resolve) => {
    FB.login((r) => resolve(r.authResponse?.accessToken ?? null), { scope: FB_SCOPES, return_scopes: true });
  }));
}

async function metaLogin() {
  const cfg = metaCfg.value;
  if (!cfg || cfg.mode === 'off') return;
  metaBusy.value = true;
  try {
    const token = await fbToken(cfg);
    if (!token) { toast.push('Chưa đăng nhập Facebook (đã đóng cửa sổ hoặc từ chối quyền)', 'default', 4000); return; }
    metaPick.value = (await api.post<MetaPick>('/channels/meta/pages', { userAccessToken: token }, SLOW)).data;
    metaPageId.value = metaPick.value.pages.find((p) => !p.exists)?.id ?? '';
  } catch (err) {
    toast.push(errMsg(err, 'Không đọc được danh sách Trang'), 'error', 5000);
  } finally {
    metaBusy.value = false;
  }
}

async function metaConnectPage() {
  if (!metaPick.value || !metaPageId.value) return;
  metaBusy.value = true;
  try {
    const { data: r } = await api.post<ChannelsData & { channelAccountId: string | null }>('/channels/meta/connect', {
      selectionId: metaPick.value.selectionId, pageId: metaPageId.value,
    }, SLOW);
    data.value = r;
    const name = metaPick.value.pages.find((p) => p.id === metaPageId.value)?.name ?? 'Trang';
    metaPick.value = null;
    metaPageId.value = '';
    addOpen.value = false;
    toast.push(`Đã kết nối ${name}. Tin Messenger (và Instagram liên kết) sẽ vào mục Chat`, 'success', 5000);
  } catch (err) {
    toast.push(errMsg(err, 'Không kết nối được Trang'), 'error', 5000);
    if ((err as { response?: { status?: number } }).response?.status === 410) metaPick.value = null;
  } finally {
    metaBusy.value = false;
  }
}

// ── Gộp 3: chỉnh khung chat, gỡ kênh, kết nối lại Trang ──
const REPLY_TIMES = [
  { v: 'in_a_few_minutes', t: 'Thường trả lời trong vài phút' },
  { v: 'in_a_few_hours', t: 'Thường trả lời trong vài giờ' },
  { v: 'in_a_day', t: 'Thường trả lời trong một ngày' },
] as const;
const DAYS = [
  { v: 1, t: 'T2' }, { v: 2, t: 'T3' }, { v: 3, t: 'T4' }, { v: 4, t: 'T5' }, { v: 5, t: 'T6' }, { v: 6, t: 'T7' }, { v: 0, t: 'CN' },
];
const REMOVABLE = ['webchat', 'messenger', 'instagram'] as const;

function hoursText(w?: WorkingHours): string {
  if (!w?.enabled) return 'không giới hạn';
  const days = DAYS.filter((d) => w.days.includes(d.v)).map((d) => d.t).join(', ');
  return `${days} · ${w.open}–${w.close}`;
}

interface EditForm {
  id: string; name: string; websiteUrl: string; widgetColor: string; welcomeTitle: string; welcomeTagline: string;
  replyTime: string; workingHours: WorkingHours;
}
const edit = ref<EditForm | null>(null);
const savingEdit = ref(false);
function openEdit(a: Account) {
  const w = a.widget!;
  edit.value = {
    id: a.id, name: a.displayName ?? '', websiteUrl: w.websiteUrl ?? '', widgetColor: /^#[0-9a-f]{6}$/i.test(w.widgetColor ?? '') ? w.widgetColor! : '#F97316',
    welcomeTitle: w.welcomeTitle ?? '', welcomeTagline: w.welcomeTagline ?? '', replyTime: w.replyTime ?? 'in_a_few_minutes',
    workingHours: w.workingHours
      ? { ...w.workingHours, days: [...w.workingHours.days] }
      : { enabled: false, days: [1, 2, 3, 4, 5, 6], open: '08:00', close: '17:30', outOfOfficeMessage: '' },
  };
  if (!edit.value.workingHours.days.length) edit.value.workingHours.days = [1, 2, 3, 4, 5, 6];
}
async function saveEdit() {
  if (!edit.value) return;
  savingEdit.value = true;
  try {
    const { id, ...body } = edit.value;
    const url = body.websiteUrl.trim();
    data.value = (await api.patch<ChannelsData>(`/channels/${id}/webchat`, { ...body, websiteUrl: /^https?:\/\//i.test(url) ? url : `https://${url}` }, SLOW)).data;
    edit.value = null;
    toast.push('Đã lưu khung chat. Website đang dùng mã nhúng sẽ thấy thay đổi khi khách tải lại trang', 'success', 4000);
  } catch (err) {
    toast.push(errMsg(err, 'Không lưu được khung chat'), 'error', 5000);
  } finally {
    savingEdit.value = false;
  }
}

const removing = ref<Account | null>(null);
const removingBusy = ref(false);
async function confirmRemove() {
  const a = removing.value;
  if (!a) return;
  removingBusy.value = true;
  try {
    data.value = (await api.delete<ChannelsData>(`/channels/${a.id}`, SLOW)).data;
    removing.value = null;
    toast.push(`Đã gỡ kênh ${meta(a.type).title} "${a.displayName ?? ''}"`, 'success', 4000);
  } catch (err) {
    toast.push(errMsg(err, 'Không gỡ được kênh'), 'error', 5000);
  } finally {
    removingBusy.value = false;
  }
}

async function metaReauth(a: Account) {
  await loadMetaCfg();
  const cfg = metaCfg.value;
  if (!cfg || cfg.mode === 'off') { toast.push(cfg?.reason ?? 'Kết nối Facebook chưa bật', 'default', 4000); return; }
  metaBusy.value = true;
  try {
    const token = await fbToken(cfg);
    if (!token) { toast.push('Chưa đăng nhập Facebook (đã đóng cửa sổ hoặc từ chối quyền)', 'default', 4000); return; }
    data.value = (await api.post<ChannelsData>(`/channels/${a.id}/meta/reauthorize`, { userAccessToken: token }, SLOW)).data;
    toast.push(`Đã kết nối lại ${a.displayName ?? 'Trang'}`, 'success', 4000);
  } catch (err) {
    toast.push(errMsg(err, 'Không kết nối lại được. Tài khoản Facebook phải là quản trị của Trang này'), 'error', 5000);
  } finally {
    metaBusy.value = false;
  }
}

function openAdd(focus: string | null) {
  addFocus.value = focus;
  addOpen.value = true;
  loadMetaCfg();
}

onMounted(load);
</script>

<style scoped>
.chv { padding: 8px 4px 32px; color: var(--omni-text); }
.chv-head { display: flex; justify-content: space-between; align-items: flex-start; gap: 16px; margin-bottom: 20px; }
.chv-title { font-size: 26px; font-weight: 700; margin: 0; letter-spacing: -0.01em; }
.chv-desc { color: var(--omni-text-2); margin: 4px 0 0; font-size: 14px; }
.chv-health { display: flex; gap: 14px; margin-top: 10px; font-size: 12.5px; color: var(--omni-text-2); }
.hp { display: inline-flex; align-items: center; gap: 6px; }
.hp i { width: 8px; height: 8px; border-radius: 50%; background: #94A3B8; }
.hp.ok i { background: #16A34A; } .hp.warn i { background: #F59E0B; } .hp.bad i { background: #DC2626; }
.chv-actions { display: flex; gap: 8px; flex-shrink: 0; }

.btn {
  display: inline-flex; align-items: center; gap: 6px; height: 36px; padding: 0 14px; border-radius: 8px;
  border: 1px solid var(--omni-border); background: var(--omni-surface); color: var(--omni-text); font-size: 13.5px; font-weight: 600;
  cursor: pointer; text-decoration: none; white-space: nowrap;
}
.btn:hover:not(:disabled) { border-color: var(--omni-text-3); }
.btn:disabled { opacity: .6; cursor: default; }
.btn.primary { background: var(--omni-primary); border-color: var(--omni-primary); color: var(--omni-on-primary); }
.btn.primary:hover:not(:disabled) { background: var(--omni-primary-hover); }
.btn.sm { height: 28px; padding: 0 10px; font-size: 12.5px; }
.link { background: none; border: 0; color: var(--omni-primary); font-weight: 600; cursor: pointer; padding: 0 4px; font-size: inherit; }
.spin { width: 12px; height: 12px; border: 2px solid #C7D2FE; border-top-color: var(--omni-primary); border-radius: 50%; animation: sp .8s linear infinite; }
@keyframes sp { to { transform: rotate(360deg); } }

.chv-alert { padding: 10px 12px; border-radius: 8px; font-size: 13px; margin: 0 0 16px; }
.chv-alert.bad { background: var(--omni-danger-soft); color: var(--omni-danger); }
.chv-alert.warn { background: var(--omni-warning-soft); color: var(--omni-warning); margin-top: 12px; }

.chv-grid { display: grid; grid-template-columns: repeat(4, minmax(0, 1fr)); gap: 16px; }
@media (max-width: 1200px) { .chv-grid { grid-template-columns: repeat(2, minmax(0, 1fr)); } }
@media (max-width: 640px) { .chv-grid { grid-template-columns: 1fr; } .chv-head { flex-direction: column; } }

.card { position: relative; background: var(--omni-surface); border: 1px solid var(--omni-border); border-radius: 14px; padding: 18px; min-height: 172px; display: flex; flex-direction: column; }
.card.skeleton { background: linear-gradient(90deg, #F1F3F6, #F7F8FA, #F1F3F6); background-size: 200% 100%; animation: sk 1.2s infinite; }
@keyframes sk { to { background-position: -200% 0; } }
.card.later { background: var(--omni-surface-2); }
.card.later .logo { opacity: .55; }
.card.dim { opacity: .6; }
.logo { width: 40px; height: 40px; border-radius: 10px; color: #FFFFFF; font-weight: 800; font-size: 17px; display: flex; align-items: center; justify-content: center; }
.logo.sm { width: 34px; height: 34px; font-size: 15px; flex-shrink: 0; }
.logo.xs { width: 24px; height: 24px; border-radius: 7px; font-size: 10.5px; }
.card-title { font-size: 16px; font-weight: 700; margin: 12px 0 0; }
.card-sub { font-size: 13.5px; color: var(--omni-text-2); margin: 2px 0 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.card-row { display: flex; align-items: center; gap: 8px; margin-top: 12px; flex-wrap: wrap; }
.card-meta { font-size: 12px; color: var(--omni-text-3); margin: 8px 0 0; }
.card-ai { font-size: 12px; color: var(--omni-ai-text); margin: auto 0 0; padding-top: 8px; text-decoration: none; display: block; }
a.card-ai:hover { text-decoration: underline; }

.pill { display: inline-flex; align-items: center; height: 26px; padding: 0 10px; border-radius: 7px; font-size: 12px; font-weight: 600; }
.pill.ok { background: var(--omni-success-soft); color: var(--omni-success); }
.pill.warn { background: var(--omni-warning-soft); color: var(--omni-warning); }
.pill.bad { background: var(--omni-danger-soft); color: var(--omni-danger); }
.pill.off { background: var(--omni-surface); color: var(--omni-text-2); border: 1px solid var(--omni-border); }

.card-lg { background: var(--omni-surface); border: 1px solid var(--omni-border); border-radius: 14px; padding: 20px; margin-top: 20px; }
.web-head { display: flex; align-items: center; justify-content: space-between; gap: 12px; }
.web-title { font-size: 17px; font-weight: 700; margin: 0; }
.web-select { height: 32px; border: 1px solid var(--omni-border); border-radius: 8px; padding: 0 8px; font-size: 13px; background: var(--omni-surface); }
.web-empty { color: var(--omni-text-2); font-size: 13.5px; margin-top: 12px; }
.web-body { display: grid; grid-template-columns: 1fr 1fr; gap: 24px; margin-top: 12px; }
@media (max-width: 900px) { .web-body { grid-template-columns: 1fr; } }
.web-sub { font-size: 14px; font-weight: 700; margin: 0 0 8px; }
.code { background: #111827; color: #CBD5E1; border-radius: 10px; padding: 14px 16px; font-size: 12px; line-height: 1.6; overflow-x: auto; margin: 0; white-space: pre; }
.web-copy { display: flex; align-items: center; gap: 10px; margin-top: 10px; }
.hint { font-size: 12px; color: var(--omni-text-3); margin: 6px 0 0; }
.hint code { background: var(--omni-surface-2); padding: 0 4px; border-radius: 4px; }
.wpv { border: 1px solid var(--omni-border); border-radius: 16px; overflow: hidden; background: var(--omni-surface); box-shadow: 0 10px 28px rgba(15, 23, 42, .10); max-width: 360px; }
.wpv-head { background: var(--wpv); color: #fff; display: flex; align-items: center; gap: 10px; padding: 12px 14px; }
.wpv-av { width: 34px; height: 34px; border-radius: 10px; background: rgba(255, 255, 255, .22); display: flex; align-items: center; justify-content: center; font-weight: 700; }
.wpv-who { display: flex; flex-direction: column; line-height: 1.25; flex: 1; min-width: 0; }
.wpv-who b { font-size: 14px; }
.wpv-who span { font-size: 11.5px; opacity: .9; }
.wpv-min { font-weight: 700; opacity: .9; }
.wpv-body { padding: 12px; display: flex; flex-direction: column; gap: 8px; }
.wpv-msg, .wpv-ai { background: var(--omni-surface-2); border-radius: 14px; padding: 9px 12px; font-size: 13px; color: var(--omni-text); max-width: 92%; }
.wpv-btns { display: flex; flex-direction: column; gap: 6px; margin-top: 8px; }
.wpv-btn { border: 1px solid var(--wpv); color: var(--wpv); background: var(--omni-surface); border-radius: 999px; padding: 4px 12px; font-size: 12.5px; align-self: flex-start; }
.welcome-row { display: flex; gap: 12px; align-items: flex-start; margin-top: 14px; padding-top: 12px; border-top: 1px solid var(--omni-border); }
.welcome-row b { font-size: 13.5px; color: var(--omni-text); }
.welcome-row .hint { margin: 2px 0 0; }
.tg { flex: none; width: 38px; height: 22px; border-radius: 999px; border: 0; background: var(--omni-border); position: relative; cursor: pointer; padding: 0; margin-top: 1px; }
.tg span { position: absolute; top: 3px; left: 3px; width: 16px; height: 16px; border-radius: 50%; background: #fff; transition: transform .15s; box-shadow: 0 1px 2px rgba(0, 0, 0, .2); }
.tg[aria-checked="true"] { background: var(--omni-primary); }
.tg[aria-checked="true"] span { transform: translateX(16px); }
.tg:disabled { opacity: .6; cursor: default; }
.tg:focus-visible { outline: 2px solid var(--omni-primary); outline-offset: 2px; }
.wpv-ai-tag { display: block; color: var(--omni-ai, #7c3aed); font-weight: 600; font-size: 12px; margin-bottom: 2px; }
.wpv-input { margin: 0 12px 12px; border: 1px solid var(--omni-border); border-radius: 12px; padding: 8px 8px 8px 12px; display: flex; align-items: center; justify-content: space-between; font-size: 13px; color: var(--omni-text-3); }
.wpv-input i { font-style: normal; width: 30px; height: 30px; border-radius: 9px; background: var(--wpv); color: #fff; display: flex; align-items: center; justify-content: center; font-size: 13px; }
.web-props { list-style: none; padding: 0; margin: 12px 0 0; display: grid; gap: 8px; font-size: 13.5px; color: var(--omni-text); }
.web-props li { display: flex; align-items: center; gap: 8px; }
.sw { width: 14px; height: 14px; border-radius: 50%; }

.modal-bg { position: fixed; inset: 0; background: rgba(15, 23, 42, .35); display: flex; align-items: center; justify-content: center; z-index: 2000; }
.modal { background: var(--omni-surface); border-radius: 14px; padding: 20px; width: min(560px, calc(100vw - 32px)); box-shadow: 0 20px 50px rgba(15, 23, 42, .2); }
.modal-title { font-size: 18px; font-weight: 700; margin: 0 0 12px; }
.opt { display: flex; gap: 12px; align-items: flex-start; border: 1px solid var(--omni-border); border-radius: 10px; padding: 12px; margin-bottom: 10px; }
.opt.focus { border-color: var(--omni-primary); box-shadow: 0 0 0 3px var(--omni-primary-soft); }
.opt-body { flex: 1; font-size: 13.5px; }
.opt-body p, .opt-body ol { margin: 4px 0 0; color: var(--omni-text-2); }
.opt-body ol { padding-left: 18px; display: grid; gap: 4px; }
.logos { display: grid; gap: 4px; }
.wf { display: grid; gap: 6px; margin-top: 10px; }
.wf label { font-size: 12.5px; font-weight: 600; color: var(--omni-text); }
.wf input:not([type=color]):not([type=checkbox]) { width: 100%; box-sizing: border-box; font: inherit; font-size: 14px; padding: 7px 10px; border: 1px solid var(--omni-border); border-radius: 8px; background: var(--omni-surface); color: var(--omni-text); }
.wf input:focus { outline: 2px solid var(--omni-primary); outline-offset: -1px; }
.wf-row { display: grid; grid-template-columns: 1fr auto; gap: 10px; align-items: end; }
.wf-row > div { display: grid; gap: 6px; }
.wf-color input { width: 44px; height: 34px; padding: 2px; border: 1px solid var(--omni-border); border-radius: 8px; background: var(--omni-surface); }
.wf .btn { justify-self: start; margin-top: 4px; }
.mock-tag { margin-left: 6px; font-size: 11px; vertical-align: 1px; }
.pages { display: grid; gap: 6px; margin-top: 8px; }
.page { display: flex; gap: 8px; align-items: center; border: 1px solid var(--omni-border); border-radius: 8px; padding: 7px 10px; cursor: pointer; }
.page.dis { opacity: .55; cursor: default; }
.page span { display: grid; }
.page small { color: var(--omni-text-3); font-size: 12px; }
.wf-btns { display: flex; gap: 8px; margin-top: 8px; }
.btn.fb { margin-top: 8px; background: #1877F2; border-color: #1877F2; color: #fff; }
.card-rm { position: absolute; top: 12px; right: 10px; font-size: 12px; font-weight: 500; color: var(--omni-text-3); }
.card-rm:hover, .card-rm:focus-visible { color: var(--omni-danger); }
.btn.danger { background: var(--omni-danger); border-color: var(--omni-danger); color: #fff; }
.rm-desc { font-size: 14px; color: var(--omni-text-2); line-height: 1.55; margin: 0; }
.modal-foot.gap { gap: 8px; }
form.modal { max-height: calc(100vh - 48px); overflow: auto; }
.wf select { font: inherit; font-size: 14px; padding: 7px 10px; border: 1px solid var(--omni-border); border-radius: 8px; background: var(--omni-surface); color: var(--omni-text); }
.wh { display: grid; gap: 6px; margin-top: 6px; padding-top: 10px; border-top: 1px solid var(--omni-border); }
.wh-on { display: flex; gap: 8px; align-items: center; font-weight: 600; }
.days { display: flex; gap: 6px; flex-wrap: wrap; }
.day { display: inline-flex; align-items: center; border: 1px solid var(--omni-border); border-radius: 999px; padding: 4px 10px; font-size: 12.5px; cursor: pointer; }
.day input { position: absolute; opacity: 0; pointer-events: none; }
.day.on { background: var(--omni-primary); border-color: var(--omni-primary); color: #fff; }
.day:has(input:focus-visible) { outline: 2px solid var(--omni-primary); outline-offset: 2px; }
.wf-row2 { display: grid; grid-template-columns: 1fr 1fr; gap: 10px; }
.wf-row2 > div { display: grid; gap: 6px; }
.modal-foot { display: flex; justify-content: flex-end; margin-top: 12px; }
</style>
