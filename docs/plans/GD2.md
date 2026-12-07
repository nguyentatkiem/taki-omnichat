# Giai đoạn 2 — Chatwoot ẩn, chat web, Messenger + Instagram, gộp danh tính, lọc kênh (kế hoạch — ĐÃ DUYỆT 07/12/2026, cả 5 quyết định mục 7 theo khuyến nghị)

Ngày lập: 07/12/2026 · Theo: `prompts/01-…` mục 5.2, 6.3, 6.4, 8, 9 · Hướng: **A** (nâng cấp dần ZL CRM, xem ADR 0001)

**Mục tiêu:** khách nhắn qua **chat trên website**, **Facebook Messenger**, **Instagram** → tin hiện ngay trong **màn hình chat ZL CRM**, cạnh hội thoại Zalo; nhân viên trả lời từ cùng màn hình; một khách nhắn nhiều kênh được gộp về một hồ sơ. Đây là **lần đầu anh thấy giao diện đổi**: chip lọc kênh, huy hiệu kênh trên avatar, trang Kênh.

**Cổng sang GĐ 3 (theo đặc tả):** chat web + 1 fanpage thật chạy ổn 2 tuần, không trùng tin. (Đề xuất điều chỉnh: mục 7, câu 4.)

**Làm ở nhánh `gd2`**, không phải `main`: hệ thống thật đang chạy từ `main` (dịch vụ nền tự khởi động lại), nên mã GĐ 2 chỉ gộp vào `main` khi GĐ 1 đã qua cổng 7 ngày và GĐ 2 đã thử xong.

---

## 1. Đọc mã — điều quan trọng tìm được

| Chỗ | Thực tế | Hệ quả cho thiết kế |
|---|---|---|
| `Conversation.zaloAccountId` | **Bắt buộc**, xoá dây chuyền theo nick Zalo; 5 index và 1 unique dựa trên nó. 58 file backend + 7 file giao diện chat dùng tới. | Hội thoại Messenger/web không có nick Zalo → phải cho phép rỗng (đặc tả đã hẹn "sau cổng GĐ 1"). Đây là thay đổi rủi ro nhất của GĐ 2 → mục 5. |
| Phân quyền | `requireZaloAccess()` tra quyền theo nick Zalo (`ZaloAccountAccess`); owner/admin bỏ qua. | Cần bảng quyền tương tự theo `ChannelAccount` cho kênh mới. Đường Zalo giữ nguyên. |
| Danh sách hội thoại | Lọc cứng `zaloAccount: { archivedAt: null }` → hội thoại không có nick Zalo **bị ẩn**. | Sửa điều kiện lọc thành "nick Zalo chưa lưu trữ **hoặc** không phải hội thoại Zalo". |
| Gửi tin `POST /conversations/:id/messages` | Chỉ gửi qua Zalo. | Rẽ nhánh: kênh khác → Gateway `/send` → ChatwootAdapter. Nhánh Zalo không đổi một dòng. |
| Socket.IO | Phát `chat:message` theo phòng **tổ chức**, không theo nick. | Dùng được ngay cho mọi kênh. |
| Relay GĐ 1 | Chỉ đọc hội thoại `zalo_personal`. | Mở cho mọi kênh → **mọi tin, mọi kênh đi một đường**: lưu vào DB ZL CRM → relay → bus → (GĐ 3) AI. Đối soát GĐ 1 dùng lại nguyên. |
| Chatwoot v4.20.3 (đã kiểm mã trong container) | Webhook có chữ ký `X-Chatwoot-Signature: sha256=HMAC(secret, "<timestamp>.<body>")` + `X-Chatwoot-Timestamp`. **Chặn gửi webhook vào mạng nội bộ** trừ khi đặt `SAFE_FETCH_ALLOW_PRIVATE_NETWORK=true`. Từ container gọi được máy chủ qua `host.docker.internal`. `echo_id` chỉ có trong sự kiện realtime, **không** có trong webhook. Có xác thực danh tính widget bằng HMAC. Có sẵn kênh Facebook Page, Instagram, WhatsApp, Telegram, Email, Web widget, Line, TikTok. | Chống vọng lại phải dựa vào id tin Chatwoot trả về khi gửi (mục 2.3). |
| Chatwoot hiện tại | **0 tài khoản, 0 admin, 0 inbox.** `FRONTEND_URL=http://localhost:3100`. Chưa có Meta App (`FB_APP_ID` trống ở mọi nơi). | Anh phải tạo admin + Meta App (mục 6). Widget và webhook Meta cần Chatwoot có địa chỉ công khai HTTPS. |

## 2. Thiết kế

```
Khách: web widget (taki.vn) · Messenger · Instagram
        │ (Meta webhook / widget websocket — qua chat.takiuni.com, chỉ mở đường dẫn công khai)
        ▼
Chatwoot ẩn (127.0.0.1:3100) — mỗi kênh = 1 Inbox ↔ 1 ChannelAccount
        │ webhook có chữ ký  →  https://chat.takiuni.com/opc-hooks/chatwoot → Gateway /hooks/chatwoot (bước 11)
        ▼
Gateway: kiểm chữ ký + mốc thời gian → hàng đợi `chatwoot-events` (jobId = id tin Chatwoot) → trả 200 ngay
        │ worker (thử lại 5 lần) → chuẩn hoá NormalizedMessage
        ▼
ZL CRM  POST /api/internal/channels/ingest (MỚI, như route gửi GĐ1: token + chỉ 127.0.0.1)
        ├─ khách: ContactIdentity → Contact (tạo mới / gắn vào hồ sơ có sẵn — mục 2.4)
        ├─ hội thoại: theo (channelAccountId, externalThreadId)
        ├─ tin: theo (conversationId, externalId) — trùng thì bỏ qua
        └─ Socket.IO chat:message → màn hình chat cập nhật ngay
        ▼
Relay GĐ 1 (mở cho mọi kênh) → bus → sổ đối soát → (GĐ 3) AI
```

### 2.1 Nhận tin
- Gateway trả 200 cho Chatwoot **ngay sau khi xếp hàng** (Redis bền, AOF) → CRM tắt vẫn không mất tin, bật lại tự chạy tiếp.
- Chỉ nhận `message_created` / `message_updated` (+ `conversation_created`, `contact_updated` để cập nhật tên/ảnh). Webhook giả (sai chữ ký, lệch giờ > 5 phút) → 401.
- **Bù tin lỡ**: mỗi 10 phút Gateway hỏi API Chatwoot các hội thoại có hoạt động gần đây, xếp lại vào cùng hàng đợi (trùng jobId thì bỏ).

### 2.2 Gửi tin
- Nhân viên gõ trong ZL CRM → lưu tin (trạng thái đang gửi) → Gateway `/send` (`idempotencyKey` = id tin CRM) → ChatwootAdapter gọi `POST /api/v1/accounts/{id}/conversations/{id}/messages` → ghi id tin Chatwoot vào `messages.external_id`.
- Messenger/Instagram có **cửa sổ 24 giờ**: quá hạn thì ô nhập báo trước, không gửi rồi mới lỗi.

### 2.3 Chống tin vọng lại (tin mình gửi quay về qua webhook)
- Webhook `outgoing` có id đã ghi ở 2.2 → bỏ qua.
- Webhook về **trước** khi API gửi kịp trả id (tranh chấp) → worker hoãn 5 giây, thử lại tối đa 3 lần; vẫn không khớp thì coi là tin ai đó gõ trong giao diện Chatwoot → vẫn nhập (`origin = human`) + gắn cờ cảnh báo, theo đặc tả.

### 2.4 Gộp danh tính (một khách, nhiều kênh)
- Mỗi danh tính kênh = 1 dòng `ContactIdentity` (bảng đã có từ GĐ 1).
- **Tự gộp** chỉ khi danh tính **đã xác thực**: website gửi `identifier_hash` (HMAC) cho khách đã đăng nhập.
- Trùng SĐT/email **chưa xác thực** (khách tự gõ vào form chat) → **không tự gộp**, tạo **gợi ý gộp** hiện ở cột phải màn chat: "Có thể là cùng người với … (Zalo)" — nút **Gộp / Không phải**. Gộp dùng cơ chế KH cha–con có sẵn (gỡ được).
- Lý do: ai cũng gõ được SĐT người khác; tự gộp sai thì GĐ 3 AI có thể đem lịch sử của khách thật trả lời kẻ mạo danh.

## 3. Việc làm (mỗi dòng = 1 commit nhỏ, có test, trên nhánh `gd2`)

| # | Việc | Ở đâu | Đụng mã ZL CRM cũ? |
|---|---|---|---|
| 1 | **Hợp đồng Chatwoot**: ghi payload thật của v4.20.3 (bắt từ inbox thử), endpoint, chữ ký, đường dẫn công khai cần mở → `docs/adr/0003-chatwoot-contract.md` + fixtures ẩn danh cho test | docs, `packages/adapters/chatwoot/__fixtures__` | Không |
| 2 | **`packages/adapters/chatwoot`**: chuẩn hoá payload → `NormalizedMessage`; `send()` (văn bản + ảnh/tệp); `health()`; capabilities theo loại inbox (Messenger/IG: cửa sổ 24h, có reaction; web: không) | mới | Không |
| 3 | **Gateway**: `POST /hooks/chatwoot` (chữ ký, mốc thời gian, xếp hàng), worker → CRM ingest, chống vọng lại, job bù tin 10 phút | `apps/gateway` | Không |
| 4 | **Prisma cộng thêm**: `ChannelAccountAccess` (quyền theo kênh), `ContactMergeSuggestion` (gợi ý gộp). `Conversation.zaloAccountId` **cho phép rỗng** — migration này **chỉ áp sau cổng GĐ 1** | `schema.prisma` + migration + `down.sql` | Có — xem mục 5 |
| 5 | **Rà soát `zaloAccountId` rỗng**: TypeScript báo lỗi ở mọi chỗ dùng → từng chỗ: đường Zalo thì chỉ chạy với hội thoại Zalo; danh sách hội thoại sửa điều kiện lọc. GitNexus impact trước mỗi hàm | khoảng 58 file backend | **Có — nhiều file, mỗi file sửa nhỏ** |
| 6 | **CRM ingest** `POST /api/internal/channels/ingest` + mở relay cho mọi kênh + phân quyền theo `ChannelAccount` | `modules/channels/` (mới) | Không (module mới) |
| 7 | **Gửi tin kênh mới** trong `POST /conversations/:id/messages`: rẽ nhánh sang Gateway, kiểm cửa sổ 24h. Nhánh Zalo giữ nguyên | `chat-routes.ts` | **Có — 1 hàm, rủi ro cao** (đường gửi chính) |
| 8 | **Gộp danh tính**: tạo/gắn `ContactIdentity`, gợi ý gộp, API Gộp / Không phải | `modules/channels/` + 1 route | Ít |
| 9 | **Giao diện (thay đổi đầu tiên anh thấy)**, theo ảnh `docs/design/ui/` + màu kênh ở `prompts/02`: chip lọc kênh có màu (`ConversationFilterBar`); huy hiệu kênh trên avatar (`ConversationList`); header khung chat ghi kênh; ẩn tính năng Zalo-riêng (sticker, kết bạn, nhãn Zalo) với kênh khác; cảnh báo cửa sổ 24h; thẻ "Có thể là cùng người" ở cột phải | `frontend/src/components/chat/*` | **Có — giao diện chat** |
| 10 | **Trang Kênh** (Cài đặt): danh sách kênh + sức khoẻ; "Đồng bộ inbox từ Chatwoot" (tự tạo `ChannelAccount`); mã nhúng chat web để dán vào website; mức tự chủ AI (chỉ hiển thị, GĐ 3 mới dùng) | trang mới | Không |
| 11 | **Mở Chatwoot ra ngoài an toàn**: `chat.takiuni.com` qua tunnel `opc` → Caddy, **không** basic-auth nhưng **chỉ mở** đường dẫn widget, websocket, webhook Meta; chặn `/app`, `/auth`, `/api/v1/accounts`, `/super_admin`. `FRONTEND_URL`, widget tiếng Việt + màu thương hiệu. **Đã làm 07/12/2026** — đổi so với kế hoạch: KHÔNG bật `SAFE_FETCH_ALLOW_PRIVATE_NETWORK` (cờ toàn cục, mở SSRF từ widget công khai); webhook đi qua `/opc-hooks/chatwoot` (xem ADR 0003) | `infra/chatwoot`, Caddy, cloudflared | Không |
| 12 | Đối soát mở rộng cho mọi kênh; `dev-all`, CI, giấy phép; báo cáo GĐ 2. **Đã làm 07/12/2026**, gồm diễn tập migration trên bản sao dữ liệu thật → `GD2-BAO-CAO.md` | gốc `opc` | Không |

**Thứ tự chạy thật:** chat web chạy đầu tiên (không cần ai duyệt) → Messenger + Instagram ở chế độ thử của Meta (chỉ tài khoản được thêm vào app) → bật thật khi Meta duyệt.

**Để sang GĐ sau:** AI trả lời (GĐ 3), 3 tab AI/Cần người/Xong (GĐ 3), WhatsApp/Telegram/Email (GĐ 4), TikTok (Chatwoot v4.20 có kênh TikTok — xem lại ở GĐ 4).

## 4. Kiểm thử

- **Unit**: chữ ký webhook (đúng / sai / lệch giờ), chuẩn hoá từng loại payload (fixtures thật đã ẩn danh), chống vọng lại kể cả tranh chấp, ingest không trùng khi gọi 2 lần, phân quyền kênh, quy tắc gộp danh tính (không tự gộp khi chưa xác thực).
- **Hồi quy**: toàn bộ 458 test ZL CRM + build giao diện xanh sau mỗi commit. GitNexus `detect_changes` trước mỗi commit; báo anh nếu mức rủi ro HIGH/CRITICAL (dự kiến: hàm gửi tin, danh sách hội thoại).
- **Diễn tập migration** `zaloAccountId` rỗng trên **bản sao** DB thật (như GĐ 1): áp → chạy CRM với dữ liệu thật → kiểm màn chat Zalo y như cũ → gỡ bằng `down.sql`.
- **Đầu cuối trên máy**: trang web thử (localhost) có widget → nhắn → hiện trong ZL CRM ≤ 3 giây → trả lời từ ZL CRM → hiện trong widget; tắt CRM giữa chừng → bật lại không mất tin; gửi 2 lần cùng `idempotencyKey` → khách nhận 1 tin.
- **Không gửi tin thật cho khách** khi thử. Messenger/IG thử bằng tài khoản Facebook của anh (vai trò trong app).

## 5. Rủi ro

| Rủi ro | Giảm thiểu |
|---|---|
| `zaloAccountId` rỗng làm hỏng đường Zalo ở chỗ nào đó (58 file) | TypeScript bắt mọi chỗ dùng; GitNexus impact từng hàm; dữ liệu Zalo cũ vẫn đủ `zaloAccountId`; diễn tập trên bản sao DB thật; migration chỉ áp sau cổng GĐ 1 |
| Sửa hàm gửi tin chính làm lỗi gửi Zalo | Rẽ nhánh ở đầu hàm, nhánh Zalo không đổi; test hồi quy riêng cho gửi Zalo; báo mức rủi ro trước khi sửa |
| Mở Chatwoot ra internet | Chỉ mở đường dẫn công khai (widget/webhook); trang quản trị chỉ vào từ máy; tắt đăng ký; mật khẩu admin mạnh |
| Tin trùng do vọng lại / gửi lại | id tin Chatwoot + `idempotencyKey` + unique `(conversation, externalId)` + đối soát |
| **Meta duyệt lâu (thường nhiều tuần)** | Nộp hồ sơ ngay; trong lúc chờ chạy chế độ thử; chat web không phụ thuộc Meta |
| Webhook lỡ | Hàng đợi bền + job bù tin 10 phút |
| Chatwoot tốn tài nguyên máy | Đã chạy từ GĐ 0; theo dõi RAM/CPU trong 2 tuần |

## 6. Việc anh làm (không ai làm thay được)

1. **Tạo tài khoản admin Chatwoot** tại http://localhost:3100 (còn tồn từ GĐ 0) — tự đặt email + mật khẩu mạnh.
2. **Meta — nộp sớm vì lâu nhất**: xác minh doanh nghiệp trên Meta Business; tạo app loại Business (hoặc dùng app Lead Ads đang có); xin quyền nhắn tin Page + Instagram qua App Review. Tôi soạn sẵn hướng dẫn từng bước + nội dung mô tả để nộp.
3. Chọn **fanpage thật** dùng cho cổng GĐ 2 và tài khoản Instagram Business gắn với nó.
4. Quyền **dán mã widget** vào website (taki.vn hoặc trang anh chọn) — cuối GĐ 2.

## 7. Quyết định cần anh chốt

1. **Mọi kênh đi chung một đường** (lưu vào DB ZL CRM trước → relay → bus) như mục 2. *Khuyến nghị: đồng ý.*
2. **Cho `zaloAccountId` rỗng**: code trên nhánh `gd2` ngay; migration chỉ áp lên hệ thống thật sau khi GĐ 1 qua cổng 7 ngày. *Khuyến nghị: đồng ý.*
3. **Gộp danh tính**: chỉ tự gộp khi đã xác thực; trùng SĐT/email chưa xác thực → gợi ý để nhân viên bấm Gộp. *Khuyến nghị: đồng ý.*
4. **Cổng GĐ 2**: đặc tả đòi "1 fanpage thật 2 tuần" — phụ thuộc Meta duyệt, có thể kéo dài. Đề xuất: **chat web thật 2 tuần + Messenger/IG chạy đúng ở chế độ thử** là qua cổng; Messenger/IG thật bật khi Meta duyệt (không chặn GĐ 3). *Khuyến nghị: đổi như đề xuất.*
5. **Mở `chat.takiuni.com`** ra internet, chỉ các đường dẫn widget/webhook. *Khuyến nghị: đồng ý (bắt buộc để widget và Meta hoạt động).*
