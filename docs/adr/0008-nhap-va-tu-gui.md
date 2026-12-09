# ADR 0008 — Nháp lên thanh nháp và tự gửi tin AI

- Trạng thái: **Chấp nhận** (GĐ 3 bước 6, 08/12/2026). Theo `docs/plans/GD3.md` (quyết định 5), ADR 0004 (hợp đồng), ADR 0006 (worker), ADR 0007 (lớp kiểm tra).
- Mã ZL CRM: `apps/crm/backend/src/modules/agent-bridge/agent-send.ts`, route trong `agent-bridge-routes.ts`; đường gửi kênh `channels/channel-send.ts` (GĐ2) thêm nhánh AI.
- Mã bộ AI: `omnichat/src/pipeline.ts` (gọi gửi), `crm-client.ts` (`sendRun`), `queue.ts` (bộ đếm tốc độ).
- Hợp đồng: `delivery` trong `AgentRunInput`, `AgentSendResult` (`@opc/channel-sdk/agent`) + test hợp đồng.

## 1. Quyết định

**Nháp dùng lại thanh nháp sẵn có của khung chat** (`AutoReplyDraft` + `AutoReplyDraftBar`), không làm giao diện mới.
- Nháp của bộ AI là một dòng `AutoReplyDraft` với **`id` = id lượt AI**, `provider = 'omnichat'`.
- Lý do: nhân viên đã quen bấm Dùng / Bỏ ở đây. Socket `autoreply:draft` sẵn có nên nháp hiện ngay, không sửa frontend.

**Tự gửi đi qua ZL CRM, không gọi thẳng Gateway.**
- Bộ AI gọi `POST /api/internal/agent/runs/:id/send`. ZL CRM gửi bằng đường gửi kênh của GĐ2.
- Nhờ vậy tin AI có dòng `messages` như tin người gửi: hiện trong khung chat, theo dõi được trạng thái gửi, webhook xác nhận cập nhật được.
- Bộ AI vẫn không chạm DB (ADR 0004).

## 2. Mức 0, hoặc không đủ điều kiện tự gửi: lên thanh nháp

1. Bộ AI ghi lượt `drafted` (`POST /runs`) kèm `delivery: 'draft'`, hoặc không ghi `delivery` (bộ AI cũ).
2. ZL CRM ghi `AutoReplyDraft`:
   - Nháp đang chờ khác của hội thoại → `superseded` (cùng transaction).
   - Phát `autoreply:draft`.
   - Lỗi ghi nháp chỉ ghi log: lượt AI vẫn đã lưu.
3. Không lên thanh nháp: lượt chạy bóng, `blocked`, `handoff`, `skipped`, và lượt xin tự gửi (`delivery: 'auto_send'`, bước 3 lo).
4. Phần "vì sao" của nháp (`rationale`, tiếng Việt), ví dụ: `Trợ lý AI (OmniChat) · ý định: hỏi giá · tự tin 90% · để nháp vì: ý định này chưa bật tự gửi`. `playbookUsed` = các skill đã dùng.
5. Nhân viên bấm **Dùng** / **Bỏ** → lượt AI chuyển `approved` / `rejected`, có `reviewedBy` và `reviewedAt` (`auto-reply/routes.ts`).
   - Chỉ đổi khi lượt đang `drafted`, không chạy bóng, cùng tổ chức.
6. Thanh nháp hiện nháp `omnichat` kể cả khi tính năng nháp cũ (auto-reply) đang tắt.

## 3. Mức 1: tự gửi

```
bộ AI: lớp kiểm tra → delivery auto_send
  → POST /runs {delivery: 'auto_send'}                (lượt drafted, chưa lên thanh nháp)
  → POST /runs/:id/send ─► ZL CRM: chốt chặn thứ hai ─► sendToChannel(origin=ai) ─► Gateway: chốt chặn thứ ba ─► kênh
```

**Chốt chặn thứ hai (ZL CRM).** Dựng lại ngữ cảnh từ DB, không tin bộ AI.
1. Lượt phải `drafted`, có nháp, không chạy bóng, có tin kích hoạt. `approved` / `sent` / `rejected` → `duplicate`.
2. **Cũ** (khách đã nhắn thêm, hoặc người / AI đã trả lời sau tin kích hoạt) → `stale`. Không gửi, không lên thanh nháp: lượt sau lo.
3. `sendBlockers` xét lại mọi điều kiện, giống lớp kiểm tra (ADR 0007 §3) trừ phần nội dung và bộ đếm theo tài khoản:
   - Zalo cá nhân / `draftOnly`, AI tắt, chạy bóng, tin nhóm, mức 0, kênh ngừng;
   - ý định chưa bật hoặc dưới ngưỡng tự tin;
   - ngoài giờ, cửa sổ 24h đóng, khách từ chối nhận tin;
   - nhân viên đang lo, có chuyển người đang mở;
   - 3 tin AI trong 10 phút.

   Có một lý do bất kỳ → **thanh nháp**, trả `drafted`.
4. **Giành quyền gửi**: chỉ một yêu cầu đổi được `drafted` → `approved` (`reviewedBy = 'ai:auto'`). Gọi song song → `duplicate`.
5. Gửi bằng `sendToChannel`:
   - `origin = 'ai'`, `agentRunId`;
   - **id tin = id lượt**, nên gọi lại không tạo tin thứ hai (khoá chính), và Gateway nhận `idempotencyKey` = id lượt;
   - `sentVia = 'automation'`, người gửi "Trợ lý AI", không gắn nhân viên.

| Kết quả gửi | Lượt AI | Trả bộ AI | Thanh nháp |
|---|---|---|---|
| Gateway nhận | `sent`, `finalText` | `sent` | — |
| Đường gửi từ chối trước khi tạo tin (cửa sổ đóng, quá dài, kênh ngừng…) | về `drafted` | `drafted` | có |
| Gateway báo chắc chắn chưa gửi (4xx, 503, Gateway chưa chạy) | về `drafted` | `failed` | có (tin lỗi vẫn hiện "Gửi lỗi" trong khung chat) |
| Chưa rõ (Gateway chậm, 409, 5xx) | giữ `approved` | `unknown` | — (không gửi lại kẻo trùng; webhook xác nhận) |

**Chốt chặn thứ ba (Gateway).** `origin = 'ai'` + kênh `zalo_personal` → **403** vĩnh viễn, trước cả khi tìm adapter.

**Bộ AI** (`pipeline.ts`):
- `sent` / `unknown` → `noteAutoSend` (bộ đếm Redis theo tài khoản kênh, ADR 0007).
- Lỗi ZL CRM thử lại được → job thử lại. Gọi lại an toàn nhờ `duplicate`.
- Lỗi khác → ghi log; lượt vẫn ở `drafted`.
- Chờ tối đa 45 giây (đường gửi chờ Gateway).

## 4. Nhãn "AI"

- Danh sách tin trả thêm `origin`.
- Bong bóng tin có `origin = 'ai'` hiện nhãn nhỏ **AI** cạnh giờ gửi (`message-bubble.vue`).

## 5. Chạy thử đầu-cuối (08/12/2026)

Chạy trên PG tạm, Redis tạm và **Gateway giả**. Model giả, không gửi gì cho ai.

| Ca | Kết quả |
|---|---|
| Fanpage mức 1, ý định "chào hỏi" bật tự gửi | `delivery auto_send` → lượt `sent`; tin `origin ai`, `automation`, "Trợ lý AI", id = id lượt; Gateway giả nhận `origin ai` + `agentRunId` + `idempotencyKey` = id lượt; bộ đếm Redis = 1 |
| Cùng fanpage, ý định "hỏi giá" chưa bật | `draft:intent_not_enabled` → thanh nháp `omnichat` |
| Fanpage mức 0 | `draft:autonomy_0,…` → thanh nháp |
| Đẩy lại tin đã trả lời | Không gửi lần hai (Gateway vẫn nhận 1 lần) |

## 6. Giới hạn đã biết

- Lượt `unknown` giữ `approved` kể cả khi webhook đã xác nhận tin tới khách. Nối webhook → `sent` để sau.
- Nút "soạn lại" trên thanh nháp vẫn dùng bộ soạn cũ (auto-reply), không gọi bộ AI.
- Auto-reply cũ và bộ AI cùng bật cho một hội thoại thì nháp sau đè nháp trước. Công tắc theo kênh: bước 13.
- Giá vẫn bị chặn cho tới khi có kho tri thức (bước 8), nên ý định "hỏi giá" thực tế chỉ ra nháp.
