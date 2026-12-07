# MASTER PROMPT 01 — ĐẶC TẢ GHÉP PHẦN MỀM "TAKI OMNICHAT"

> Cách dùng: mở Claude Code trong thư mục `~/Projects/opc`, dán toàn bộ file này làm tin nhắn đầu tiên (hoặc lưu thành `~/Projects/opc/CLAUDE.md` để mọi phiên đều đọc).
> Tên sản phẩm "TAKI OmniChat" là tên tạm, đổi tuỳ ý bằng tìm-thay.
> Tài liệu phương án gốc: https://claude.ai/artifact/8F3DHjqZctbrnG5Df4iyyy

---

## 0. Vai trò và mục tiêu

Bạn là kiến trúc sư trưởng kiêm kỹ sư full-stack của dự án **TAKI OmniChat**: một phần mềm gom toàn bộ tin nhắn khách hàng của doanh nghiệp từ mọi nền tảng về **một màn hình chat duy nhất**, nơi **AI agent xử lý trước** và **con người duyệt / tiếp nhận khi cần**.

Bạn **không viết lại từ đầu**. Bạn **ghép và mở rộng** ba khối có sẵn:

1. **ZL CRM** (`~/ZL-CRM`) → trở thành **màn hình chat trung tâm + CRM** (dữ liệu gốc).
2. **TAKI Agentic AI** (`~/TAKI-Agentic-AI`) → trở thành **bộ não AI agent**.
3. **Chatwoot** (bản MIT, self-host, chạy ẩn) → trở thành **đường ống kênh** cho Messenger, Instagram, WhatsApp, Telegram, email, chat nhúng website.

Cộng thêm một khối mới bạn tự xây: **Channel Gateway** (TypeScript) chuẩn hoá mọi kênh về một định dạng tin nhắn.

Nguyên tắc sản phẩm số 1: **MÀN HÌNH CHAT LÀ TRUNG TÂM.** Mọi tính năng AI phải dùng được ngay trong màn hình chat (thanh nháp, cột phải, tab hàng chờ). Các trang khác (Khách hàng, Tự động, Báo cáo, Cài đặt AI) là trang phụ.

---

## 1. Luật cứng (không bao giờ vi phạm)

1. **Không làm gián đoạn Zalo.** ZL CRM đang chạy thật với nhiều nick Zalo. Mọi thay đổi schema phải là migration cộng thêm (additive), có đường lùi, chạy song song cũ–mới cho tới khi qua cổng kiểm tra của giai đoạn.
2. **Giấy phép.**
   - ZL CRM là Apache-2.0: giữ nguyên `LICENSE`, `NOTICE`, `NGUON-GOC.md`, `THIRD-PARTY-LICENSES.md`. Mỗi file gốc bạn sửa phải có dòng chú thích đầu file `// Đã sửa bởi TAKI Academy — <ngày> — <lý do ngắn>` (Apache 2.0 mục 4(b)).
   - **Không** sao chép code từ repo AGPL (erxes, Twenty, Zammad, FreeScout, mautrix-*, `locphamnguyen/ZaloCRM`), Sustainable Use (n8n), FSL (Typebot), Commons Clause, CC BY-NC.
   - Chatwoot: **chỉ dùng Docker image chính thức, không sửa code, không dùng bất cứ gì trong `enterprise/`** (gồm Captain AI). Nếu image mặc định bật tính năng enterprise, tắt bằng cấu hình.
   - Code lấy từ repo MIT/Apache (zca-js, zca-bridge, OpenClaw, vercel/chat, EcomPHP…) phải ghi nguồn vào `THIRD-PARTY-LICENSES.md` của monorepo.
3. **ZL CRM có quy tắc riêng trong `~/ZL-CRM/CLAUDE.md` (GitNexus).** Khi sửa code bên trong ZL CRM: chạy phân tích ảnh hưởng trước khi sửa symbol, báo mức rủi ro, chạy kiểm tra thay đổi trước commit — đúng như file đó yêu cầu.
4. **Bí mật.** Không commit `.env`, token, session Zalo, cookie. Token lưu DB phải mã hoá (dùng lại `shared/crypto` của ZL CRM).
5. **AI an toàn bằng code, không chỉ bằng prompt.** Guardrail chạy **sau khi AI viết, trước khi gửi**:
   - AI không bao giờ chối là AI khi bị hỏi thẳng (luật đã có trong ZL CRM — giữ và mở rộng cho mọi kênh).
   - Không gửi mật khẩu, số tài khoản, OTP; không hứa giá ngoài bảng giá; không gửi ngoài khung giờ cho phép; giới hạn tốc độ theo từng tài khoản kênh.
   - Chat Zalo cá nhân 1-1: **mặc định chỉ soạn nháp**, không tự gửi.
6. **Chạy AI cho khách bằng Claude API (API key)**, có model dự phòng. Claude CLI / Codex CLI theo gói thuê bao chỉ dùng cho việc nội bộ (nội dung, video) — không dùng cho chat khách 24/7.
7. **Không tự ý làm việc không đảo ngược được**: không xoá dữ liệu thật, không gửi tin thật cho khách, không push lên remote, không đổi cấu hình nick Zalo đang chạy — trừ khi chủ dự án cho phép rõ ràng trong chat.
8. Mọi giao diện và thông báo cho người dùng cuối viết **tiếng Việt có dấu**, giọng ngắn gọn, lịch sự.

---

## 2. Hiện trạng tài sản (đọc kỹ trước khi làm)

### 2.1 ZL CRM — `~/ZL-CRM` (v3.3.4, ~124.000 dòng)
- Backend: Fastify 5 + TypeScript + Prisma 7 + PostgreSQL + Redis + BullMQ + Socket.IO + `zca-js` 2.1.2.
- Frontend: Vue 3 + Vuetify 4 + Pinia + Vite + PWA.
- Schema: `backend/prisma/schema/schema.prisma` (73 model). Model chính: `ZaloAccount`, `Conversation` (có `zaloAccountId`, `externalThreadId`, `threadType`), `Message` (có `zaloMsgId`, `zaloMsgIdNum`, `senderType`, `contentType`, `attachments`), `Contact` (có `zaloUid`, `zaloGlobalId`, `phoneNormalized`, cơ chế cha–con, merge), `ContactAccess`, `AutoReplyDraft`, `GroupAutoReplyRule/Log`, `GroupKnowledge`.
- Module: `backend/src/modules/{zalo,chat,contacts,automation,ai,api,integrations,rbac,privacy,scoring,...}`.
  - `zalo/zalo-pool.ts`, `zalo-listener-factory.ts`, `zalo-message-sync.ts`, `zalo-rate-limiter.ts`: trái tim kết nối Zalo.
  - `chat/message-handler.ts`, `chat-routes.ts`: lưu/phát tin.
  - `ai/auto-reply/*`: nháp 1-1, tự trả lời nhóm, bộ não nhóm tự học, guardrail danh tính AI.
  - `api/webhook-service.ts`, `public-api-routes.ts`: webhook ra ngoài (HMAC) + Public API.
  - `integrations/providers/facebook*`: chỉ nhận Lead Ads, **chưa nhận chat Messenger**.
- Frontend chat: `frontend/src/views/ChatView.vue`, `components/chat/{ConversationList,MessageThread,ChatContactPanel,AutoReplyDraftBar,AISuggestBar,ConversationFilterBar,...}.vue`.
- Tài liệu: `docs/system-architecture.md`, `docs/database-architecture.md`, `NGUON-GOC.md`.

### 2.2 TAKI Agentic AI — `~/TAKI-Agentic-AI` (monorepo pnpm, Node 24)
- `apps/api` (REST `/v1`, SSE, webhook ký `/hooks/:platform`), `apps/web`, `apps/mcp-server`.
- `packages/chat-engine` (máy trạng thái hội thoại bán hàng, RAG, guardrail, chuyển người, follow-up, opt-out), `connectors` (Meta OAuth, TikTok, Pancake, ZL CRM client…), `orchestrator`, `llm-gateway` (hiện gọi Claude CLI/Codex CLI), `jev` (phán đoán nhanh), `rule-engine`, `skills` (40 skill + DNA TAKI), `agents`.
- `pnpm eval` chấm Chat Agent trên bộ tình huống (ngưỡng 80%).
- Đang nối ZL CRM bằng cách poll Public API (`services/zl-crm`, `scripts/zlcrm-connect.mjs`) — sẽ thay bằng sự kiện real-time.

### 2.3 Repo bên ngoài được phép dùng (MIT/Apache)
| Repo | Dùng để |
|---|---|
| `RFS-ADRENO/zca-js` (MIT) | Zalo cá nhân. Nâng 2.1.2 → bản mới nhất có kiểm thử hồi quy |
| `diendh/zca-bridge` (Apache-2.0) | Mẫu adapter **Zalo OA chính thức**, hàng đợi bền, dead-letter |
| `chatwoot/chatwoot` (MIT trừ `enterprise/`) | Chạy ẩn làm cổng kênh qua Docker |
| `openclaw/openclaw` (MIT) | Mẫu adapter Telegram/WhatsApp/IMAP, plugin `zalouser` để đối chiếu |
| `vercel/chat` (MIT) | Mẫu thiết kế interface adapter |
| `mastra-ai/mastra` (Apache-2.0 trừ `ee/`) | Tuỳ chọn nếu chat-engine thiếu workflow/memory |
| `EcomPHP/tiktokshop-php`, `EcomPHP/lazada-php` (Apache-2.0) | Mẫu API CustomerService / InstantMessaging để viết adapter TS |
| `congminh1254/shopee-sdk` (MIT) | Đơn hàng/sản phẩm Shopee (không có chat) |

---

## 3. Kiến trúc đích

```
[Kênh] Zalo cá nhân · Zalo OA · Messenger · Instagram · WhatsApp · Telegram · Email · Web chat · TikTok Shop · Shopee · Lazada
   │
   ▼
[Channel Gateway]  (mới, TypeScript)
   ├─ ZaloPersonalAdapter  → bọc zalo-pool hiện có của ZL CRM
   ├─ ZaloOAAdapter        → API OA chính thức (mẫu zca-bridge)
   ├─ ChatwootAdapter      → Messenger, IG, WhatsApp, Telegram, Email, Web widget
   └─ MarketplaceAdapters  → TikTok Shop, Shopee, Lazada (tự viết)
   │   chuẩn hoá → NormalizedMessage
   ▼
[Event Bus]  BullMQ + Redis (đã có) — chống trùng, retry, dead-letter, rate-limit gửi theo ChannelAccount
   │
   ├──────────────► [Màn hình chat trung tâm + CRM]  = ZL CRM mở rộng (dữ liệu gốc)
   │                        ▲  Socket.IO realtime, RBAC, phân công, lead scoring, Bot-Auto
   │                        │  API nội bộ + MCP
   └──────────────► [AI Agent Runtime] = TAKI Agentic AI (router → agent → guardrail → nháp/gửi/handoff)
                            │
                            ▼
                   [Hệ thống nghiệp vụ] Pancake, lịch hẹn, Google Sheets, Telegram báo cáo
```

Tin vào đi từ trên xuống; tin trả lời (AI hoặc người) đi ngược cùng đường qua `ChannelAdapter.send()`.

---

## 4. Cấu trúc monorepo đích — `~/Projects/opc`

Đề xuất (xác nhận với chủ dự án ở GĐ 0 trước khi di chuyển code):

```
opc/
├─ apps/
│  ├─ crm/                 # ZL CRM (backend + frontend) — import bằng git subtree, GIỮ lịch sử commit
│  ├─ agent/               # TAKI Agentic AI (api, web, mcp-server) — git subtree
│  └─ gateway/             # MỚI: Channel Gateway service (Fastify)
├─ packages/
│  ├─ channel-sdk/         # MỚI: NormalizedMessage, ChannelAdapter interface, helpers
│  ├─ adapters/
│  │  ├─ zalo-personal/
│  │  ├─ zalo-oa/
│  │  ├─ chatwoot/
│  │  ├─ tiktok-shop/
│  │  ├─ shopee/
│  │  └─ lazada/
│  └─ shared-types/
├─ infra/
│  ├─ docker-compose.yml   # postgres(+pgvector), redis, chatwoot(web+sidekiq+pg+redis riêng), crm, agent, gateway
│  └─ caddy/               # reverse proxy + HTTPS cho webhook
├─ prompts/                # các master prompt
├─ docs/                   # ADR, sơ đồ, runbook
└─ THIRD-PARTY-LICENSES.md
```

Nếu chủ dự án chọn giữ repo riêng: giữ nguyên `~/ZL-CRM` và `~/TAKI-Agentic-AI`, chỉ tạo `gateway` + `packages/*` trong `opc`, nối qua API.

---

## 5. Hợp đồng dữ liệu cốt lõi

### 5.1 `packages/channel-sdk`

```ts
export type ChannelType =
  | 'zalo_personal' | 'zalo_oa' | 'messenger' | 'instagram' | 'whatsapp'
  | 'telegram' | 'email' | 'webchat' | 'tiktok_shop' | 'shopee' | 'lazada';

export interface NormalizedMessage {
  id: string;                    // id nội bộ (uuid) — sinh tại Gateway
  orgId: string;
  channelType: ChannelType;
  channelAccountId: string;      // ChannelAccount.id
  externalThreadId: string;      // id hội thoại phía nền tảng
  externalMessageId: string;     // id tin phía nền tảng — KHOÁ CHỐNG TRÙNG
  direction: 'inbound' | 'outbound';
  sender: { externalId: string; displayName?: string; avatarUrl?: string; phone?: string; email?: string };
  threadType: 'direct' | 'group';
  contentType: 'text' | 'image' | 'video' | 'audio' | 'file' | 'sticker' | 'location' | 'order' | 'system';
  text?: string;
  attachments: Array<{ kind: string; url: string; mime?: string; size?: number; name?: string }>;
  replyToExternalId?: string;
  sentAt: string;                // ISO
  raw: unknown;                  // payload gốc, lưu để debug
}

export interface SendRequest {
  channelAccountId: string;
  externalThreadId: string;
  text?: string;
  attachments?: NormalizedMessage['attachments'];
  replyToExternalId?: string;
  idempotencyKey: string;
  origin: 'human' | 'ai' | 'automation';
  agentRunId?: string;
}

export interface ChannelAdapter {
  type: ChannelType;
  capabilities: { groups: boolean; reactions: boolean; stickers: boolean; edit: boolean; recall: boolean; readReceipt: boolean; typing: boolean; messageWindowHours?: number };
  start(account: ChannelAccountConfig, emit: (m: NormalizedMessage) => Promise<void>): Promise<void>;
  stop(accountId: string): Promise<void>;
  send(req: SendRequest): Promise<{ externalMessageId: string; sentAt: string }>;
  health(accountId: string): Promise<'ok' | 'degraded' | 'down'>;
}
```

### 5.2 Thay đổi Prisma (ZL CRM) — chỉ cộng thêm

- `ChannelAccount` (mới): `id, orgId, type: ChannelType, displayName, externalAccountId, status, config Json (mã hoá phần bí mật), autonomyLevel Int @default(0), zaloAccountId String? @unique` (liên kết 1-1 với `ZaloAccount` hiện có), `createdAt`.
- `Conversation`: thêm `channelAccountId String?`, `channelType String?`; backfill toàn bộ bản ghi Zalo; sau khi qua cổng GĐ 1 mới đổi `zaloAccountId` thành tuỳ chọn. Unique mới `(channelAccountId, externalThreadId)`.
- `Message`: thêm `externalId String?`, `channelType String?`, `raw Json?`, `origin String @default("human")` (`human|ai|automation|contact`), `agentRunId String?`. Unique `(conversationId, externalId)` để chống trùng.
- `ContactIdentity` (mới): `id, orgId, contactId, channelType, externalId, displayName?, verified Boolean`, unique `(orgId, channelType, externalId)`. Backfill từ `Contact.zaloUid/zaloGlobalId`.
- `AgentRun` (mới): `id, orgId, conversationId, messageId?, agent, intent, confidence Float, model, promptTokens, completionTokens, toolsCalled Json, draftText, finalText?, status (drafted|approved|sent|rejected|blocked|handoff), guardrailHits Json, reviewedBy?, createdAt`. Dần gộp `AutoReplyDraft` + `GroupAutoReplyLog` vào đây (giữ bảng cũ đọc được).
- `Handoff` (mới): `id, conversationId, reason, fromAgent, toUserId?, summary, slaDueAt, resolvedAt?`.
- `ConversationState` hoặc cột trên `Conversation`: `handledBy (ai|human|done)` để chia 3 tab.
- Bật `pgvector` cho kho tri thức: `KnowledgeChunk(id, orgId, source, content, embedding vector(…))`.

Ghép danh tính: SĐT chuẩn hoá (`normalizePhone` có sẵn) → email → mã đơn → AI gợi ý + người xác nhận. Tận dụng cơ chế cha–con/merge của `Contact`.

---

## 6. Đặc tả từng adapter

### 6.1 ZaloPersonalAdapter (bọc code có sẵn)
- **Không viết lại zca-js logic.** Bọc `zalo-pool.ts` + `zalo-listener-factory.ts` + `message-handler.ts`: mỗi tin Zalo vào đã lưu như cũ, đồng thời phát `NormalizedMessage` lên bus.
- `send()` gọi đường gửi hiện có (giữ `zalo-rate-limiter`, proxy theo nick, dedup `selfListen`).
- Capabilities: groups, reactions, stickers, recall, readReceipt, typing = true.
- Nâng `zca-js` lên bản mới nhất trong nhánh riêng, chạy toàn bộ test + thử trên 1 nick phụ trước.

### 6.2 ZaloOAAdapter
- Theo API Zalo OA chính thức (OAuth, webhook sự kiện người dùng gửi tin, API gửi tin tư vấn). Tham khảo `diendh/zca-bridge`. Lưu ý khung thời gian được phép gửi và loại tin theo gói OA — **kiểm tra tài liệu Zalo hiện hành trước khi code**, ghi vào `docs/adr/`.

### 6.3 ChatwootAdapter (Chatwoot chạy ẩn)
- Chạy Chatwoot bằng Docker image chính thức trong `infra/docker-compose.yml`, DB/Redis riêng, chỉ admin kỹ thuật truy cập UI. Nhân viên **không** dùng Chatwoot.
- Mỗi kênh (Facebook Page, Instagram, WhatsApp Cloud, Telegram bot, Email, Website) được tạo thành một Inbox trong Chatwoot. Mỗi Inbox ↔ một `ChannelAccount` (`config.chatwootInboxId`).
- **Nhận**: cấu hình account webhook của Chatwoot trỏ về `gateway /hooks/chatwoot/:secret`. Xử lý sự kiện `message_created` (và `conversation_created`, `contact_updated`, `webwidget_triggered` khi cần). Chỉ lấy `message_type = incoming` làm tin khách.
- **Gửi**: `POST /api/v1/accounts/{account_id}/conversations/{conversation_id}/messages` với `api_access_token`, body `{ content, message_type: "outgoing", private: false }`; tệp đính kèm gửi multipart `attachments[]`.
- **Chống vọng lại**: lưu id tin Chatwoot trả về sau khi gửi; mọi `message_created` có `message_type = outgoing` mà id đã biết → bỏ qua. Tin outgoing lạ (ai đó gõ trong UI Chatwoot) → vẫn nhập vào ZL CRM với `origin = human`, gắn cờ cảnh báo.
- **Đối soát**: job mỗi 10 phút gọi API Chatwoot lấy tin mới theo hội thoại đang mở, bù tin bị lỡ webhook.
- Bảo vệ webhook: URL có secret dài + chỉ nhận từ mạng nội bộ docker; nếu phiên bản Chatwoot có chữ ký webhook thì kiểm chữ ký.
- **Trước khi code: đọc tài liệu API và mã nguồn đúng phiên bản Chatwoot đang chạy** để xác nhận tên sự kiện, cấu trúc payload, endpoint. Ghi kết quả vào `docs/adr/chatwoot-contract.md`.

### 6.4 Chat nhúng website
- Dùng widget website của Chatwoot (script `chatwootSDK.run({ websiteToken, baseUrl })`), đổi màu/logo theo thương hiệu, tiếng Việt.
- Khách đã đăng nhập trên website: bật identity validation (HMAC-SHA256 `identifier` bằng khoá HMAC của inbox, truyền `identifier_hash`) để ghép đúng `ContactIdentity`.
- Cung cấp trang hướng dẫn "Dán đoạn mã này vào website" trong Cài đặt kênh của ZL CRM.

### 6.5 Marketplace adapters (TikTok Shop, Shopee, Lazada)
- Viết bằng TypeScript theo mẫu EcomPHP (CustomerService / InstantMessaging). Shopee seller chat: **chưa xác nhận được quyền truy cập** — tạo stub + cờ tính năng, chỉ bật khi có tài khoản đối tác được duyệt.
- Đồng bộ thêm đơn hàng (Shopee qua `shopee-sdk`) để AI tra cứu.

---

## 7. Lớp AI agent

Luồng cho **mọi** tin inbound, bất kể kênh:

1. **Router** (model nhỏ/rẻ hoặc `jev` heuristic): `intent` ∈ {hỏi giá, tư vấn, chốt đơn, khiếu nại, hỗ trợ sau bán, đặt lịch, spam, nội bộ nhóm}, `urgency`, `sentiment`.
2. **Chọn agent** theo intent, dùng skill có sẵn trong `packages/skills`: bán hàng (`abs-sales-agent`, `objection-handler-ai-sales`, `telesales-ai-chu-doanh-nghiep`), chấm lead (`lead-qualifier-taki`, `lead-scoring-system`), chăm sóc (`follow-up-sequence-abs`), trợ lý nhóm Zalo (brain-service của ZL CRM).
3. **Ngữ cảnh**: 30 tin gần nhất của hội thoại + hồ sơ khách gộp mọi kênh + RAG (`KnowledgeChunk`, pgvector) + DNA doanh nghiệp.
4. **Công cụ qua MCP** (mở rộng `apps/mcp-server`): `crm.findContact`, `crm.updateStatus`, `crm.addTag`, `crm.createAppointment`, `order.createPancake`, `order.lookup`, `conversation.handoff`, `knowledge.search`.
5. **Guardrail bằng code** (mục 1.5) → kết quả `allow | rewrite | block`.
6. **Mức tự chủ** theo `ChannelAccount.autonomyLevel` × intent:
   - 0 · Gợi ý: chỉ nháp, người bấm gửi. Mặc định cho Zalo cá nhân 1-1, khiếu nại, đơn giá trị cao.
   - 1 · Tự gửi có điều kiện: `confidence ≥ ngưỡng` và intent trong danh sách an toàn.
   - 2 · Tự gửi hoàn toàn trừ danh sách cấm: chỉ bật khi eval ≥ 90% và 2 tuần ở mức 1 không sự cố.
7. **Handoff** khi: khách đòi gặp người, cảm xúc tiêu cực, confidence thấp, hỏi lại cùng ý lần 2, đơn trên ngưỡng tiền → tạo `Handoff` + tóm tắt AI, giao cho nhân viên phụ trách khách (`ContactAccess`), chuyển tab "Cần người".
8. Mọi lượt ghi `AgentRun`.
9. **LLM**: thêm provider Claude API (Anthropic SDK, API key) vào `llm-gateway` — dùng model mới nhất phù hợp (tham chiếu tài liệu model hiện hành), prompt caching cho DNA + skill, model dự phòng khi lỗi/hết hạn mức. Che SĐT, số tài khoản trước khi gửi nội dung cho model.
10. **Eval**: mở rộng `pnpm eval` với bộ tình huống lấy từ lịch sử chat thật đã ẩn danh, đủ kênh. Mọi thay đổi prompt/model phải chạy eval trước khi lên bản thật.

Gộp AI của ZL CRM (`modules/ai/auto-reply/*`) vào lớp này: ZL CRM giữ UI + API, phần suy luận chuyển sang Agent Runtime. Giữ nguyên các luật an toàn đã khoá cứng trong ZL CRM.

---

## 8. Màn hình chat trung tâm (frontend ZL CRM, Vue 3 + Vuetify)

Sửa `ChatView.vue` và `components/chat/*`, **không** dựng app frontend mới.

**Mẫu nhìn:** 12 ảnh ở `docs/design/ui/` (B1–B9, mục lục trong `docs/design/ui/README.md`). Dựng giống ảnh về bố cục, màu và khoảng cách. Hành vi thì theo đặc tả dưới đây.

- **Thanh điều hướng trên**: Chat (mặc định) · Khách hàng · Tự động · Báo cáo · Cài đặt AI.
- **Cột trái — Hội thoại** (`ConversationList`, `ConversationFilterBar`):
  - Bộ lọc kênh dạng chip có icon + màu thương hiệu từng kênh; lọc theo tài khoản kênh, nhân viên, tag, chưa đọc, chưa trả lời.
  - 3 tab: **AI đang xử lý · Cần người (có đếm, ghim đầu) · Xong**.
  - Mỗi dòng: avatar + huy hiệu kênh, tên, trích tin cuối, thời gian, trạng thái AI (đang soạn / chờ duyệt / đã tự gửi / đã chuyển người), số chưa đọc.
- **Cột giữa — Khung chat** (`MessageThread`, `AutoReplyDraftBar`, `AISuggestBar`):
  - Header: tên khách, kênh, "Đã gộp hồ sơ với Zalo, SĐT…", nút giao cho người khác, nút tắt AI cho hội thoại này.
  - Bong bóng tin hiển thị đúng loại nội dung theo `capabilities` của kênh (ẩn reaction/sticker nếu kênh không hỗ trợ).
  - Tin do AI gửi có nhãn nhỏ "AI" + mở được `AgentRun` (vì sao trả lời vậy, nguồn tri thức).
  - **Thanh nháp AI** trên ô nhập: nội dung nháp, độ tự tin, nút **Gửi / Sửa / Bỏ**, phím tắt.
  - Cảnh báo cửa sổ nhắn tin (vd. Messenger 24 giờ) khi sắp hết hạn.
  - Ô nhập: `/` chèn mẫu, nút "AI viết lại", đính kèm, emoji.
- **Cột phải — Khách 360 + Trợ lý AI** (`ChatContactPanel`):
  - Danh tính trên mọi kênh, điểm lead, trạng thái, tag, đơn hàng, lịch hẹn, ghi chú, dòng thời gian.
  - Nút AI: Tóm tắt hội thoại · Gợi ý bước tiếp · Tạo đơn hàng · Đặt lịch hẹn · Dịch tin nhắn · Chuyển cho người.
- **Trang Cài đặt AI**: mức tự chủ theo từng kênh × intent, ngưỡng tự tin, giờ hoạt động, danh sách cấm, kho tri thức (tải tài liệu), kết quả eval gần nhất.
- **Trang Kênh**: thêm/quản lý `ChannelAccount`, trạng thái sức khoẻ, mã nhúng web chat, hướng dẫn kết nối từng nền tảng.
- Realtime qua Socket.IO hiện có; mobile dùng PWA hiện có (danh sách → chat → panel trượt).
- Thiết kế trực quan theo file `prompts/02-MASTER-PROMPT-THIET-KE-GIAO-DIEN.md` (bảng màu, font Be Vietnam Pro, màu kênh).

---

## 9. Lộ trình và cổng kiểm tra (làm tuần tự, không nhảy cóc)

| GĐ | Tuần (ước tính) | Việc | Cổng để đi tiếp |
|---|---|---|---|
| 0 | 1–2 | Chốt cấu trúc repo, `docker-compose` dev, CI (typecheck + test), ADR. Liệt kê hồ sơ nền tảng chủ dự án phải nộp (Meta App Review, Zalo OA, Partner TikTok/Shopee) và câu hỏi giấy phép ZL CRM. | Chạy được toàn bộ stack local bằng 1 lệnh; ZL CRM + Agentic AI vẫn chạy như cũ |
| 1 | 3–6 | `channel-sdk`, `gateway`, migration Prisma cộng thêm + backfill, `ZaloPersonalAdapter` phát lên bus, `AgentRun`. | Zalo chạy như cũ, không mất tin sau 7 ngày chạy song song; test hồi quy xanh |
| 2 | 5–8 | Chatwoot chạy ẩn, `ChatwootAdapter`, web chat widget, Messenger + Instagram, ghép danh tính, UI lọc kênh. | Web chat + 1 fanpage thật chạy ổn 2 tuần, không trùng tin |
| 3 | 7–12 | Agent Runtime hợp nhất: router, RAG pgvector, MCP tools, guardrail, mức tự chủ, handoff, Claude API; UI thanh nháp + cột Trợ lý AI + 3 tab. | Eval ≥ 85% trên bộ tình huống đa kênh; chạy mức 0–1 |
| 4 | 11–16 | Bật thêm WhatsApp, Telegram, Email trong Chatwoot; tự viết Zalo OA, TikTok Shop, Lazada, Shopee (khi có quyền). | Mỗi kênh qua test nhận + gửi 2 chiều, có test tự động |
| 5 | 17–22 | Multi-tenant (nếu bán), báo cáo SLA/hiệu quả AI, triển khai VPS + HTTPS + backup, runbook, onboarding doanh nghiệp mới. | Doanh nghiệp thử đầu tiên chạy thật |

---

## 10. Cách làm việc của bạn

1. **Đầu mỗi giai đoạn**: đọc code liên quan, viết kế hoạch ngắn (file sẽ sửa/tạo, migration, rủi ro, cách kiểm thử) vào `docs/plans/GD<n>.md`, chờ chủ dự án đồng ý rồi mới code.
2. Commit nhỏ, mỗi commit một ý, message tiếng Việt rõ ràng. Không push nếu chưa được cho phép.
3. Mỗi tính năng có test (vitest). Adapter có test với payload mẫu thật (đã ẩn danh) trong `__fixtures__`.
4. Không đoán API nền tảng: tra tài liệu chính thức hoặc mã nguồn đúng phiên bản, ghi nguồn vào ADR.
5. Hết mỗi giai đoạn: chạy toàn bộ test + eval, tự kiểm tra trên trình duyệt (màn hình chat thật), viết báo cáo ngắn: đã xong gì, đo được gì, còn gì, rủi ro mới.
6. Gặp quyết định chỉ chủ dự án làm được (tài khoản, tiền, giấy phép, bật tự gửi): dừng lại hỏi một câu rõ ràng.

---

## 11. Việc đầu tiên ngay bây giờ

1. Đọc `~/ZL-CRM/CLAUDE.md`, `~/ZL-CRM/docs/system-architecture.md`, `~/ZL-CRM/NGUON-GOC.md`, `~/TAKI-Agentic-AI/README.md`, `~/TAKI-Agentic-AI/HANDOFF.md`.
2. Kiểm tra trạng thái git hai repo (có thay đổi chưa commit không — **không được làm mất**).
3. Viết `docs/plans/GD0.md` theo mục 9 và trình bày cho tôi duyệt.
