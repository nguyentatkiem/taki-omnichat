# ADR 0015 — Gộp AI cũ: mỗi tin khách chỉ một AI lo

- Trạng thái: **Chấp nhận** (GĐ 3 bước 13, 08/12/2026).
- Theo:
  - `docs/plans/GD3.md` (bước 13, rủi ro "Hai AI cùng trả lời một khách");
  - ADR 0004 (hợp đồng bộ AI);
  - ADR 0008 (nháp và tự gửi);
  - ADR 0013 (trang Cài đặt AI).
- Quyết định đã duyệt áp dụng ở đây:
  - **1**: bộ AI chung đọc bus, dữ liệu chat chỉ ở ZL CRM. Phần Agentic AI tự hỏi ZL CRM thì tắt dần.
  - **5**: Zalo cá nhân luôn chỉ nháp. Bước này chỉ đổi **AI nào soạn nháp**, không mở tự gửi.
- Mã:
  - ZL CRM, mới: `modules/agent-bridge/ai-ownership.ts`.
  - ZL CRM, sửa (file gốc ZL CRM có dòng "Đã sửa bởi TAKI Academy"):
    - `ai/auto-reply/draft-service.ts`;
    - `ai/auto-reply/listener.ts`;
    - `ai/auto-reply/routes.ts`.
  - ZL CRM, sửa (file GĐ 2–3):
    - `agent-bridge.ts`, `agent-bridge-routes.ts`, `assistant-routes.ts`, `ai-settings.ts`;
    - `channels/channel-settings.ts`;
    - trang `AiSettingsView.vue`.
  - Gateway: `packages/adapters/chatwoot/src/inboxes.ts` (thêm `pageId`).
  - Agentic AI, mới: `packages/orchestrator/src/omnichat-ownership.ts`.
  - Agentic AI, sửa:
    - `chat-engine/src/index.ts` (móc `configureOmnichatOwner`);
    - `orchestrator/src/zalo-followup.ts`, `index.ts`, `business.ts` (lịch `omnichat.ownership`).
- DB: **không đổi**. Cờ nằm trong cột `channel_accounts.config` (JSON) đã có. Không migration.

## 1. Vấn đề

Trước bước này, một tin khách có thể bị tới **ba AI** đọc:

| AI | Kênh | Làm gì |
|---|---|---|
| **AI cũ** của ZL CRM (`draft-service`) | Zalo 1-1 | soạn nháp (9 cổng chặn, không tự gửi) |
| **AI mới** GĐ3 (`apps/agent/packages/omnichat`, đọc bus) | mọi kênh | soạn nháp / tự gửi có điều kiện / chuyển người |
| **Agentic AI** (`apps/agent` orchestrator) | Zalo: `zalo.sync` hỏi ZL CRM 2 phút/lần (chấm lead, follow-up, có chế độ tự trả lời). Messenger: bot riêng qua Graph API của Meta | Zalo: follow-up chờ duyệt; Messenger: trả lời, chăm khách, follow-up |

Hệ quả:
- Bật AI mới thì Zalo 1-1 có **hai thanh nháp**.
- Fanpage đã nối Chatwoot mà Agentic AI vẫn bật bot Messenger thì khách nhận **hai câu trả lời**.

## 2. Luật

Một chỗ quyết định: `ai-ownership.ts`. Phía ZL CRM dùng hàm thuần; phía Agentic AI hỏi qua route nội bộ.

### Zalo 1-1: theo từng nick

- Cờ: `channel_accounts.config.omnichat.zaloDraft`. Chủ hoặc quản trị bật cho từng nick ở trang Cài đặt AI, mục "Nháp Zalo 1-1: AI nào soạn". Mặc định tắt.
- AI mới chỉ **nhận** nick khi đủ ba điều kiện: **bật AI**, **không chạy bóng**, **nick có cờ** (`zaloDraftOwner`).

| Tình huống | AI cũ (ZL CRM) | AI mới | Agentic AI `zalo.sync` |
|---|---|---|---|
| Nick có cờ + AI mới bật thật | im (lý do `omnichat`, kể cả bấm "AI viết lại") | soạn nháp (hiện ở thanh nháp) | bỏ qua nick: không đọc tin, không follow-up, không tự trả lời |
| Nick không cờ, hoặc AI mới tắt / chạy bóng | soạn như trước | **chỉ chạy bóng** trên nick đó (ZL CRM ép `shadowMode` trong ngữ cảnh): ghi để đo, không hiện, không gọi công cụ ghi | như trước |

- Không bao giờ có hai thanh nháp.
- Không có lúc nào khách không có nháp: đã chọn AI mới nhưng AI mới chưa bật thật thì AI cũ vẫn soạn.
- Zalo cá nhân vẫn **không bao giờ tự gửi**. Ba lớp chặn của ADR 0008 giữ nguyên.
- Hội thoại Zalo cũ chưa có tài khoản kênh: tính là AI cũ lo.

### Messenger: theo Fanpage

- Fanpage **đã nối qua Chatwoot** (tài khoản kênh `messenger` còn `active`, có page id) thì Agentic AI **không tự nhắn khách** trên Trang đó.
- Tính cả khi AI mới đang tắt. Trang đã ở Chatwoot thì nhân viên làm việc ở ZL CRM, nên bot thứ hai không được nói chen.
- Tin vẫn được lưu và chấm lead như khi tắt bot Messenger: hội thoại chuyển "người xử lý", follow-up đang chờ dừng.
- Bị chặn, kiểm **trước** khi gọi kênh (`AppError OMNICHAT_OWNED`):
  - bot trả lời (`makeSend`);
  - chăm khách xác nhận SĐT và nhắc lại (`sendBotMessage`, `nurtureHook`);
  - gợi ý ghim;
  - follow-up Messenger.
- Nhân viên trả lời tay từ app Agentic AI **vẫn được**.
- Không đụng: trả lời **bình luận** trên bài viết (không phải Messenger, Chatwoot không lo phần này).
  - Tin nhắc SĐT trong Messenger sau bình luận thì bị chặn trên Trang đó, vì hội thoại Messenger thuộc ZL CRM.

### Nhóm Zalo

Tự trả lời nhóm Zalo (`group-service`, bộ não nhóm) **giữ nguyên**. Agentic AI vốn bỏ qua nhóm.

## 3. Hợp đồng mới

- `GET /api/internal/agent/ownership`:
  - bảo vệ giống mọi route nội bộ: token, chỉ loopback, không đi qua proxy;
  - trả về `{ generatedAt, zaloAccountIds: string[], messengerPageIds: string[] }`;
  - tính cho mọi tổ chức (máy chủ một khách hàng);
  - nick đã lưu trữ không tính.
- `PUT /api/v1/ai-settings/zalo-draft` `{ channelAccountId, omnichat: boolean }`:
  - chủ hoặc quản trị; chỉ nick `zalo_personal`;
  - ghi nhật ký `ai_zalo_draft_owner`, báo socket `agent:settings`;
  - trả lại toàn trang Cài đặt AI.
- `GET /api/v1/ai-settings` có thêm:
  - `autonomy.zaloPersonal.accounts[] = { id, displayName, status, omnichat, owner }`, trong đó `owner` là AI đang thật sự soạn;
  - `quality.doubleDrafts7d`.
- Gateway: `SafeInbox.pageId`.
  - Chỉ Messenger, chỉ số 5–30 chữ số. Lấy từ `page_id` của inbox Chatwoot, không phải bí mật.
  - "Đồng bộ từ Chatwoot" lưu vào `channel_accounts.config.chatwoot.pageId`.
  - Fanpage nối trước bước này cần bấm **Đồng bộ từ Chatwoot** một lần để có page id.

## 4. Phía Agentic AI

- Lịch `omnichat.ownership` hỏi ZL CRM mỗi **2 phút**, kèm một lần lúc khởi động.
  - Dùng `OPC_INTERNAL_TOKEN` và `CRM_INTERNAL_URL` trong `apps/agent/.env`, cùng biến với bộ AI.
  - Bản mới nhất lưu ở `app_setting omnichatOwnership`, nên giữ được qua khởi động lại.
- ZL CRM không trả lời, hoặc trả dữ liệu sai dạng: **giữ bản cũ**. Im lặng đúng chỗ cũ an toàn hơn nói chen.
- Chưa có token: tính năng tắt, Agentic AI chạy như trước.
- `zalo.sync`:
  - bỏ qua hội thoại của nick do AI mới lo, nhưng vẫn dời con trỏ;
  - mọi nick đều do AI mới lo thì không hỏi danh sách hội thoại nữa, chỉ đọc danh sách nick, và dời con trỏ tới hiện tại để khi trả nick về không xử lý tin cũ.
- Follow-up Zalo của nick đã chuyển:
  - dừng, kể cả mục Sếp đã duyệt (`sendZaloFollowUp` từ chối, không gọi ZL CRM);
  - lý do ghi trong lịch: "Nick này do bộ AI OmniChat lo".
- Kênh đổi chủ trong lúc một lượt đang chạy: chặn ngay ở bước gửi.
- Độ trễ tối đa khoảng 2 phút sau khi đổi cờ.
  - Trong 2 phút đó Zalo không có rủi ro hai câu trả lời, vì `zalo.sync` mặc định chỉ follow-up chờ duyệt.
  - Riêng Fanpage: chủ nên tắt bot Messenger của Agentic AI trước khi nối Trang vào Chatwoot.

## 5. Đối soát "mỗi tin khách đúng một AI"

- `countDoubleDrafts(orgId, since)` đếm số nháp AI cũ mà cùng hội thoại có lượt AI mới **hiện ra** trong ±15 phút.
  - "Hiện ra" nghĩa là không chạy bóng, không phải Trợ lý, có trạng thái `drafted / sent / approved / rejected`.
  - Trang Cài đặt AI → Chất lượng hiện số này trong 7 ngày ("hai AI cùng soạn"), tô đỏ khi khác 0.
  - **Phải luôn bằng 0.**
- Câu trả lời do Agentic AI gửi trên Messenger không nằm trong ZL CRM, nên phía đó được bảo vệ bằng chặn ở bước gửi, không bằng đối soát.

## 6. Thử

- ZL CRM (`tests/agent-bridge/ai-ownership.test.ts`, `ai-settings.test.ts`, `agent-bridge.test.ts`, `channels/channel-settings.test.ts`):
  - bảng chủ nháp;
  - AI cũ im đúng nick, kể cả khi bấm "AI viết lại", và không gọi model;
  - AI cũ vẫn soạn khi AI mới đang chạy bóng hoặc tắt;
  - ngữ cảnh ép chạy bóng, cấu hình kênh không lọt vào ngữ cảnh;
  - route `/ownership`: token, nick lưu trữ, Trang ngắt kết nối;
  - đổi cờ: quyền, giữ cấu hình khác, nhật ký;
  - lưu page id.
- Gateway (`chatwoot.test.ts`): page id chỉ cho Messenger, chỉ dạng số.
- Agentic AI (`omnichat-ownership.test.ts`):
  - lỗi thì giữ bản cũ;
  - `zalo.sync` không đọc tin nick đã chuyển, mọi nick đã chuyển thì không hỏi danh sách hội thoại;
  - Messenger trên Trang đã chuyển: lưu, giao người, không gửi gì; bot / chăm khách bị chặn trước khi gọi kênh;
  - follow-up đã duyệt không gửi.

## 7. Để sau

- Tắt hẳn `zalo.sync` và bot Messenger của Agentic AI sau 2 tuần không sự cố ở cổng GĐ 4. Bước này mới chỉ "im đúng chỗ".
- Gộp "bộ não nhóm" và tự trả lời nhóm Zalo vào bộ AI chung: chưa làm trong GĐ 3.
