# Báo cáo Giai đoạn 2 — Chat web, Messenger, Instagram vào chung màn OmniChat

Ngày: 07/12/2026 · Kế hoạch: `docs/plans/GD2.md` (anh duyệt cả 5 quyết định) · Nhánh `gd2` (worktree `.worktrees/gd2`), **chưa push, chưa ghép vào `main`**.
Commit: `818d2fa` → `f991bb7` → `7b1f5dc` → `431eb1b` → `c80ad0c` → `8e2f3b0` → `829f6bb` → `40d8105` → bước 12.

> Hệ thống thật vẫn chạy **mã GĐ 1** trên `main`. Mã GĐ 2 chỉ bật sau khi GĐ 1 qua cổng 7 ngày (mục 4).

## 1. Đã làm

| # | Việc | Ở đâu | Commit |
|---|---|---|---|
| 1–2 | Hợp đồng Chatwoot v4.20.3 (đọc từ mã trong container): webhook ký HMAC, payload, API gửi, đường dẫn công khai → ADR 0003. `packages/adapters/chatwoot`: kiểm chữ ký (chống phát lại 5 phút), chuẩn hoá tin, gửi kèm `opc_key` chống tin vọng lại, capabilities (24h cho Messenger/IG) | `docs/adr/0003…`, `packages/adapters/chatwoot` | `818d2fa` |
| 3 | Gateway `POST /hooks/chatwoot`: kiểm chữ ký → hàng đợi bền → ZL CRM ingest; lỗi tạm thử lại 8 lần | `apps/gateway` | `f991bb7` |
| — | Hướng dẫn nộp duyệt Meta (Messenger + Instagram) | `docs/` | `7b1f5dc` |
| 4–6 | `zaloAccountId` cho phép rỗng; `ChannelAccountAccess` (quyền theo kênh); `ContactMergeSuggestion`; trạng thái gửi tin. Rà 70 lỗi kiểu ở 10 file: đường Zalo chặn hội thoại không phải Zalo ngay từ đầu, còn lại giữ nguyên. CRM ingest + relay `omni` (con trỏ riêng, không đụng relay Zalo đang đếm cổng GĐ 1) | `apps/crm/backend` | `431eb1b` |
| 9 | Màn chat đa kênh: chip lọc kênh có màu, huy hiệu kênh, banner cửa sổ 24h, ẩn nút chỉ Zalo có, thẻ "Có thể là cùng người" | `frontend/src/components/chat/*` | `c80ad0c` |
| 8 | Gộp hồ sơ: chỉ **gợi ý**, nhân viên bấm Gộp / Không phải (tách lại được) | `merge-suggestion-routes.ts` | `c80ad0c` |
| 7 | Trả lời khách chat web / Messenger / Instagram ngay trong OmniChat: kiểm độ dài, cửa sổ 24h; "đang gửi → đã gửi / Gửi lỗi"; **không bao giờ gửi đôi**. Nhánh Zalo không đổi dòng nào | `chat-routes.ts`, Gateway `/send` | `8e2f3b0` |
| 10 | Trang **Kênh kết nối** (Cài đặt): thẻ từng kênh + sức khoẻ, "Đồng bộ từ Chatwoot", mã nhúng chat web để dán vào website | trang mới | `829f6bb` |
| 11 | Mở `chat.takiuni.com` an toàn: không basic-auth nhưng **chỉ mở** widget, websocket, tệp, webhook Meta; còn lại 404. **Đã chạy thật** | `infra/chatwoot`, Caddy, tunnel | `40d8105` |
| 12 | Đối soát mọi kênh; `dev-all`, `doctor`, CI, giấy phép; báo cáo này | gốc `opc` | bước 12 |

### Bước 12 cụ thể

- **Đối soát mọi kênh** (`reconcile-cli.ts`): mỗi relay (Zalo, kênh mới) có con trỏ riêng nên được đối soát riêng; bảng in **theo từng kênh, từng ngày** (Zalo / Chat web / Messenger / Instagram). `--relay zalo|omni|all` (mặc định `all`). Relay chưa chạy lần nào thì bỏ qua. Thoát mã 1 nếu thiếu tin.
- **`dev-all.mjs status`**: thêm dòng cấu hình Chatwoot ↔ Gateway (chỉ in tên biến, không in giá trị) và gợi ý chạy `check-public.sh`.
- **`doctor.mjs` mục 5 (GĐ 2)**: `FRONTEND_URL` của Chatwoot là https; **báo lỗi nếu bật `SAFE_FETCH_ALLOW_PRIVATE_NETWORK`**; tắt đăng ký Chatwoot; Gateway đủ `CHATWOOT_*`; `OPC_INTERNAL_TOKEN` trùng giữa CRM và Gateway; CRM có `CHATWOOT_PUBLIC_URL`. Không in giá trị bí mật. Chạy trên hệ thống thật: 0 lỗi.
- **CI**: kiểm cú pháp file Caddy (`caddy validate`), `bash -n check-public.sh`, và chặn việc vô tình mở `/app`, `/auth`, `/installation`, `/super_admin`, `/monitoring`, `/platform`.
- **Giấy phép**: GĐ 2 **không thêm thư viện bên thứ ba nào**, chỉ có gói nội bộ `@opc/adapter-chatwoot`. Chatwoot dùng bản gốc (MIT, không dùng `enterprise/`). Công cụ trên máy: Caddy 2, cloudflared (Apache-2.0).

## 2. Kiểm thử

| Phần | Kết quả |
|---|---|
| ZL CRM backend: `tsc` + test | ✅ **526/526** (458 của GĐ 1 + 68 mới) |
| Giao diện: `vue-tsc` + `build` | ✅ |
| Workspace gốc (SDK, adapter Chatwoot, Gateway, test hợp đồng Gateway ↔ CRM) | ✅ **77/77** |
| CI tương đương chạy trên máy (Caddy validate, check-public, chặn đường quản trị) | ✅ |
| GitNexus `detect_changes` / impact trước mỗi commit | Rủi ro cao đã báo trước: hàm gửi tin chính và danh sách hội thoại. Cả hai chỉ rẽ nhánh ở đầu hàm |

### Thử đầu-cuối trên bản thử (DB, Redis tạm, Chatwoot giả)

- Tin chat web vào qua webhook → Gateway → ZL CRM → hiện trên màn chat.
- Trả lời từ OmniChat → Gateway → Chatwoot. Tin vọng lại khớp đúng tin đã gửi; báo lỗi khi gửi hỏng; quá 24h thì chặn; gửi 2 lần cùng khoá chỉ ra **1 tin**.
- Đối soát kênh mới: 11 tin DB = 11 tin trong sổ Gateway, thiếu 0. Thử xoá 1 id khỏi sổ → đối soát bắt được, in đúng id, thoát mã 1.
- `chat.takiuni.com` thật, kiểm qua internet: 9 đường mở đều mở, 17 đường chặn đều chặn (gồm `/installation/onboarding`). Websocket trả 101. Các site `opc`, `edit`, `post`, `zalo` vẫn đòi đăng nhập như trước.

### Diễn tập migration trên bản sao dữ liệu thật (đã xoá sau khi thử)

Bản sao lấy bằng `pg_dump` (chỉ đọc) từ DB thật, khôi phục vào một cụm PostgreSQL 17 tạm trên máy. Trong bản sao đã **xoá phiên Zalo** để không nick nào tự đăng nhập.

| Bước | Kết quả |
|---|---|
| Khôi phục | 2 nick, 4.357 liên hệ, 483 hội thoại, 15.154 tin. Lệch so với schema GĐ 1: **0** |
| Áp migration GĐ 2 | **39 ms**. Sau đó DB khớp schema `gd2` (diff rỗng). Số dòng không đổi; cả 483 hội thoại giữ `zalo_account_id`; ràng buộc CHECK (Zalo hoặc kênh khác) qua |
| Chạy ZL CRM mã `gd2` trên bản sao | Khởi động sạch, "reconnect 0 nick" (đúng, phiên đã xoá). Danh sách hội thoại **482**, giống hệt GĐ 1: hội thoại thứ 483 thuộc nick đã lưu trữ, nên GĐ 1 cũng ẩn. Lọc "Zalo": 482; lọc "Chat web": 0; mở tin của hội thoại OK; trang Kênh đọc đúng nick |
| **Gỡ** (`down.sql`) | **23 ms**. DB về **đúng** schema GĐ 1 (diff rỗng), số dòng không đổi |
| Áp lại sau khi gỡ | 23 ms, diff rỗng, số dòng không đổi |

## 3. Phát hiện quan trọng

1. **Không bật `SAFE_FETCH_ALLOW_PRIVATE_NETWORK`** (đổi so với kế hoạch). Cờ này áp cho toàn bộ Chatwoot: khách lạ trên widget công khai có thể khiến Chatwoot gọi vào dịch vụ nội bộ của máy (qua `avatar_url`). Webhook Chatwoot → Gateway đi vòng qua `https://chat.takiuni.com/opc-hooks/chatwoot`; Gateway kiểm chữ ký HMAC và mốc giờ. `doctor` báo lỗi nếu ai đó bật cờ này.
2. **Trang cài đặt Chatwoot `/installation/onboarding` mở cho bất kỳ ai** khi chưa có admin, tức là ai vào trước thì chiếm quyền. Đã chặn ngoài internet; **anh tạo admin qua http://localhost:3100**.
3. **Bộ đọc URL của Node chấp nhận dấu `'` trong tên miền**, nên một địa chỉ độc có thể chèn mã vào đoạn nhúng widget. Test đã bắt được lỗi này; đã sửa bằng kiểm tên miền chặt.
4. Lỗi chỉ lộ khi chạy thử và đã sửa trước khi commit: danh sách hội thoại trả 500 khi có hội thoại không có nick Zalo; API tin nhắn chưa trả trạng thái gửi.
5. Gửi tin kênh mới **không tự gửi lại** khi không rõ kết quả: thà để "đang gửi" còn hơn gửi đôi cho khách. Hệ quả là nếu Gateway hoặc Chatwoot treo đúng lúc gửi, nhân viên thấy tin "đang gửi" và tự quyết định có gửi lại không.

## 4. Cách bật sau khi GĐ 1 qua cổng 7 ngày

1. **Sao lưu DB thật** (`pg_dump -Fc`) vào `~/Backups/taki-omnichat/`.
2. Áp migration GĐ 2 (vài chục ms, gỡ được bằng `prisma/rollback/20261207_gd2_channels_down.sql`):
   ```bash
   cd apps/crm/backend
   psql "$DATABASE_URL" -v ON_ERROR_STOP=1 -f prisma/migrations/20261207100000_gd2_channels/migration.sql
   ```
3. Ghép `gd2` vào `main` (hot reload sẽ nạp mã mới cho ZL CRM; Gateway khởi động lại).
4. Biến môi trường (không commit `.env`):
   - `apps/gateway/.env`: `CHATWOOT_URL=http://127.0.0.1:3100`, `CHATWOOT_ACCOUNT_ID`, `CHATWOOT_API_TOKEN` (token admin), `CHATWOOT_WEBHOOK_SECRET`.
   - `apps/crm/backend/.env`: `CHATWOOT_PUBLIC_URL=https://chat.takiuni.com`.
   - Chatwoot → Cài đặt → Tích hợp → Webhook: `https://chat.takiuni.com/opc-hooks/chatwoot`, chọn sự kiện tin nhắn.
5. Kiểm tra:
   ```bash
   OPC_ROOT=~/Projects/opc node scripts/doctor.mjs
   ```
   ```bash
   infra/chatwoot/check-public.sh https://chat.takiuni.com
   ```
6. ZL CRM → Cài đặt → **Kênh kết nối** → "Đồng bộ từ Chatwoot" → sao chép mã nhúng chat web.
7. Đối soát hằng ngày cho mọi kênh:
   ```bash
   cd apps/crm/backend && npx tsx --env-file=.env src/modules/channels/reconcile-cli.ts --days 7 --relay all
   ```

**Đường lùi:** chạy `down.sql` (diễn tập: 23 ms, dữ liệu không đổi) và trả `main` về commit trước khi ghép. Lưu ý: hội thoại chat web/Messenger/IG đã có thì phải xoá trước khi gỡ, vì GĐ 1 không chứa được hội thoại không có nick Zalo. `down.sql` sẽ báo lỗi thay vì làm mất dữ liệu.

## 5. Cổng sang GĐ 3 (anh đã duyệt: chat web thật 2 tuần + Messenger/IG đúng ở chế độ thử)

- [x] Mã đủ 12 bước, test xanh (526 + 77), build xanh.
- [x] Diễn tập migration trên bản sao dữ liệu thật: áp, chạy, gỡ, áp lại đều sạch.
- [x] `chat.takiuni.com` mở đúng phạm vi, kiểm qua internet.
- [ ] GĐ 1 qua cổng 7 ngày (đang chờ nick Zalo quét QR, xem `GD1-BAO-CAO.md` mục 8).
- [ ] Bật GĐ 2 trên hệ thống thật (mục 4).
- [ ] **2 tuần chat web thật** trên website, đối soát thiếu 0.
- [ ] Messenger + Instagram chạy đúng ở chế độ thử của Meta (tài khoản của anh).

## 6. Việc anh làm

1. **Tạo admin Chatwoot tại http://localhost:3100** (không làm được qua internet, xem mục 3.2), rồi tạo inbox **Website** (tên miền website của anh).
2. **Quét QR nick Zalo** để GĐ 1 bắt đầu đếm 7 ngày.
3. **Đổi (rotate) API key `zcrm_…` và JWT** từng lộ trong lịch sử git ZL-CRM.
4. **Meta**: xác minh doanh nghiệp, tạo app, thêm Messenger + Instagram (hướng dẫn ở commit `7b1f5dc`). Khi thêm inbox Messenger trong Chatwoot, có thể cần khai báo tên miền `chat.takiuni.com` trong app Meta.
5. Dán mã nhúng chat web vào website khi bật GĐ 2.

## 7. Còn thiếu / để sau

- Kênh mới mới gửi được **văn bản**; ảnh, tệp, trích dẫn, sửa tin chưa làm (nhận ảnh/tệp thì đã được).
- Bản di động: chưa có khoá 24h và thông báo lỗi gửi; cột hồ sơ khách còn trường chỉ Zalo có.
- Màu và lời chào widget chỉ chỉnh được trong Chatwoot (trang Kênh chỉ hiển thị).
- Khảo sát hài lòng (CSAT `/survey`) chưa mở ra ngoài.
- Tin sửa/thu hồi của kênh mới chưa đưa lên bus.
- GĐ 3: AI trả lời, 3 tab AI / Cần người / Xong. GĐ 4: WhatsApp, Telegram, Email, TikTok.
