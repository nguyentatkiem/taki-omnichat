# ADR 0011 — Công cụ cho AI (tool use)

- Trạng thái: **Chấp nhận** (GĐ 3 bước 9, 08/12/2026). Theo `docs/plans/GD3.md` (bước 9), ADR 0004 (hợp đồng), ADR 0005 (Claude API), ADR 0007 (lớp kiểm tra), ADR 0008 (nháp), ADR 0009 (chuyển người), ADR 0010 (kho tri thức).
- Mã ZL CRM:
  - `apps/crm/backend/src/modules/agent-bridge/agent-tools.ts`: hồ sơ khách, SĐT để tra đơn, kiểm và làm các việc ghi, nhân viên xác nhận / bỏ đơn nháp.
  - Route nội bộ trong `agent-bridge-routes.ts`; kiểm dữ liệu vào trong `agent-bridge-validate.ts` (`validateActionInput`).
  - Route nhân viên: `agent-action-routes.ts` (`/api/v1/agent-actions`). Giao diện ở bước 10–11.
  - Thanh nháp: `agent-send.ts` ghi thêm "AI đã làm: …" vào lý do.
- Mã bộ AI:
  - `omnichat/src/tools.ts`: định nghĩa công cụ, chạy công cụ, giữ việc ghi chờ làm (`TurnTools`).
  - `omnichat/src/pancake.ts`: tra đơn Pancake POS (chỉ đọc).
  - `pipeline.ts`: lượt soạn có công cụ; làm việc ghi sau lớp kiểm tra; AI tự chuyển người.
  - `llm-gateway/src/claude-api.ts`: vòng công cụ (`tools`, `runTool`, `maxToolRounds`, `maxToolCalls`).
  - `fake-model.ts`: model giả biết gọi công cụ (bản thử).
- Hợp đồng: `agentActionInputSchema`, `AgentActionResult`, `agentCustomerProfileSchema`, `toolsCalled[].status / detail` (`@opc/channel-sdk/agent`) + test hợp đồng.
- DB: bảng mới `agent_actions`. Migration `20261208200000_gd3_agent_actions`. Rollback `prisma/rollback/20261208_gd3_agent_actions_down.sql`, chạy **trước** rollback gd3_knowledge_source và gd3_agent.

## 1. Công cụ

Mọi công cụ chỉ chạm **khách của hội thoại đang chat**. ZL CRM tự lấy khách từ `conversation.contactId`; model không truyền được id khách nào khác.

| Công cụ | Loại | Làm gì |
|---|---|---|
| `customer_profile` | đọc | Tên, trạng thái, nhãn, người phụ trách, lịch hẹn sắp tới, số đơn nháp đang chờ; kèm **trạng thái được phép đổi sang** và **nhãn được phép gắn**. SĐT / email chỉ dạng che (`0912***678`, `mi***@abc.vn`) |
| `search_knowledge` | đọc | Tìm trong kho tri thức (ADR 0010), tối đa 5 đoạn |
| `lookup_orders` | đọc | Tra đơn Pancake POS theo SĐT của khách. **Chỉ có khi đã cấu hình Pancake** |
| `set_status` | ghi | Đổi trạng thái chăm sóc |
| `add_tags` | ghi | Gắn tối đa 3 nhãn |
| `create_appointment` | ghi | Đặt lịch hẹn (gọi điện / gặp / nhắn tin / chăm sóc lại) |
| `draft_order` | ghi | **Đơn nháp** — chỉ đề xuất, nhân viên xác nhận |
| `handoff` | điều khiển | Chuyển tư vấn viên, dừng lượt (không soạn câu trả lời) |

Khác kế hoạch: GD3.md ghi "tìm khách". Bước 9 **không** cho AI tìm khách khác; chỉ xem hồ sơ khách đang chat. Cho AI tìm cả danh bạ là mở dữ liệu khách khác vào prompt, không cần cho việc trả lời một khách.

### Luật của từng việc ghi (ZL CRM kiểm, sai → 422 kèm lý do tiếng Việt)

- **Đổi trạng thái**: chỉ sang trạng thái xếp **sau** trạng thái hiện tại (`Status.order`) và **chưa kết thúc** (`isTerminal = false`). Khách đang ở trạng thái kết thúc → không đổi được. AI không lùi trạng thái, không chốt "Đã chốt" thay người.
- **Gắn nhãn**: chỉ nhãn CRM có sẵn, đang bật, không lưu trữ, không do Zalo quản (`managedBy` rỗng). Chỉ **thêm**, không gỡ. Nhãn khách đã có thì bỏ qua. AI không tạo nhãn mới.
- **Đặt lịch**: ngày `YYYY-MM-DD`, giờ `HH:MM` theo **giờ Việt Nam** (không giờ → 09:00). Phải ở tương lai, trong **90 ngày** tới. Trùng đúng giờ với lịch sẵn có của khách → 422. Lịch lưu `source = 'ai'`, giao người phụ trách khách. `appointmentDate` là thời điểm thật (có múi giờ), đúng quy ước giao diện lịch hẹn.
- **Đơn nháp**: 1–20 dòng (tên, số lượng 1–100, đơn giá nếu có). Lưu ở `agent_actions` trạng thái `proposed`, **không** tạo đơn ở đâu cả. Nhân viên bấm **xác nhận** (`confirmed`) hoặc **bỏ** (`dismissed`). Xác nhận hiện chỉ ghi quyết định; đẩy đơn sang Pancake là việc sau (cổng duyệt đỏ của Agentic AI đã có `pancakeCreateOrder`).
- Mỗi công cụ ghi **một lần mỗi lượt** (khoá duy nhất `agent_run_id × tool`).

## 2. Kiểm trước, làm sau

Model gọi công cụ ghi **trong lúc soạn**, khi câu trả lời chưa qua lớp kiểm tra. Nên việc ghi chia hai lần:

1. **Trong vòng**: bộ AI gọi `POST /api/internal/agent/actions` với `dryRun: true`. ZL CRM kiểm đủ luật ở §1 nhưng **không ghi gì**. Sai → lý do về model (`is_error`) để model sửa hoặc nói khác. Đúng → bộ AI **xếp hàng** việc đó.
2. **Sau lớp kiểm tra**: câu trả lời qua (cho qua hoặc viết lại) **và** không có tin khách mới trong lúc soạn → bộ AI gọi lại `dryRun: false` cho từng việc đã xếp. ZL CRM kiểm lại lần nữa rồi ghi trong **một transaction**: dòng `agent_actions` + thay đổi thật.

| Kết cục lượt | Việc ghi đã xếp |
|---|---|
| Soạn xong, qua lớp kiểm tra | Làm thật (`done`; đơn nháp → `proposed`) |
| Chạy bóng (`shadow_mode`) | ZL CRM **chỉ ghi** dòng `agent_actions` trạng thái `shadow`, không đổi gì, không nhật ký, không socket |
| Lớp kiểm tra chặn | Bỏ (`skipped`) |
| Có tin khách mới trong lúc soạn | Bỏ (`skipped`) |
| Model lỗi / từ chối / hết trần | Bỏ (`skipped`) |
| AI gọi `handoff` | Làm thật rồi chuyển người (vd. hẹn gọi lại trước khi giao người) |

- Làm thật bị ZL CRM từ chối (vd. giữa chừng nhân viên vừa đặt lịch trùng giờ) → `rejected`, ghi `tools:block` và lượt **chỉ để nháp**, không tự gửi (`delivery` = `draft:tool_rejected`). Câu trả lời có thể đã nhắc việc đó, nên người phải xem.
- ZL CRM tạm lỗi (5xx, mất kết nối) ở bất kỳ công cụ nào → cả lượt chạy lại (BullMQ). Việc đã làm ở lần trước trả `duplicate`, không làm hai lần.
- Hai lần làm thật song song cùng lượt × công cụ → lần sau thua khoá duy nhất (P2002) → `duplicate`.

## 3. Vòng công cụ trong `llm-gateway`

`ClaudeChatApi.call` nhận thêm `tools`, `runTool(name, input) → { text, isError?, stop?, mask? }`, `maxToolRounds` (mặc định 4), `maxToolCalls` (mặc định 6).

- Mỗi vòng là một lời gọi API. Token, tiền, số yêu cầu **cộng dồn**. Trần ngày giữ chỗ **theo từng vòng**; hết tiền giữa vòng → `budget`, tiền đã tiêu vẫn tính.
- Nội dung model trả (gồm khối suy nghĩ của Opus 5.5) được gửi lại **nguyên vẹn**, kèm `tool_result`. Không sửa lịch sử trong vòng.
- Hết số vòng → lời gọi cuối đặt `tool_choice: none`, model phải trả lời bằng chữ. Quá số lần công cụ → công cụ không chạy, model nhận lỗi.
- Model chính lỗi / quá tải giữa vòng → đổi hẳn sang Sonnet 5.5 cho phần còn lại; bỏ khối suy nghĩ của Opus (model khác không đọc được). Server đã chạy lại trên model dự phòng (từ chối) → các vòng sau gọi thẳng model đó.
- `stop` (công cụ `handoff`) → dừng vòng ngay, không gọi model nữa.
- `runTool` ném lỗi = lỗi hạ tầng → `call()` ném theo để lượt chạy lại.
- Danh sách công cụ **cố định trong một process** (có hay không có tra đơn tuỳ cấu hình lúc khởi động). Công cụ nằm trước system trong tiền tố cache, nên giữ nguyên thì cache vẫn đọc được.

## 4. Dữ liệu khách và model

- Hồ sơ khách: ZL CRM đã che SĐT / email. Bộ AI vẫn chạy `maskPii` lên kết quả công cụ có dữ liệu khách (`mask: true`), như tin khách.
- Tra đơn: SĐT lấy qua `GET /api/internal/agent/tools/phones/:conversationId` (SĐT chính + phụ + hồ sơ con, chỉ số, tối đa 5), gọi Pancake trực tiếp. **SĐT không đi vào prompt**, không ghi log. Kết quả đưa model chỉ có mã đơn, ngày, trạng thái, tổng tiền, tên sản phẩm; không địa chỉ, không SĐT.
- Pancake chỉ nhận khoá và từ khoá tìm ở query (`?api_key=…&search=…`), như connector có sẵn. Chỉ gọi `pos.pages.fm` qua HTTPS.
- Kết quả "tìm tri thức" và "tra đơn" được thêm vào **tài liệu của lớp kiểm tra** (ADR 0007): số tiền / mã đơn đúng như công cụ trả thì qua; số bịa vẫn bị chặn. Đoạn tri thức tìm được thêm vào nguồn trích dẫn.

## 5. Ghi lại

- `agent_actions` (mỗi việc ghi một dòng): `tool`, `input`, `result` (vd. id lịch hẹn, trạng thái cũ / mới, nhãn đã thêm, tổng đơn), `status` (`done` / `proposed` / `shadow` / `confirmed` / `dismissed`), `summary` tiếng Việt, `decided_by` / `decided_at`.
- `activity_logs` (dòng thời gian khách), người làm **"Trợ lý AI"** (`actor_type = bot`): `status_change`, `tag_add_crm`, `appointment_create`, `order_draft_propose`. Nhân viên xác nhận / bỏ → `order_draft_confirm` / `order_draft_dismiss` dưới tên nhân viên.
- Socket `agent:action` tới phòng tổ chức (không phát cho chạy bóng).
- `agent_runs.tools_called`: mỗi công cụ một mục `{ name, ok, status: read | done | proposed | shadow | skipped | rejected, detail ≤ 300 }`.
- Thanh nháp: lý do có thêm **"AI đã làm: …"** (việc `done` / `proposed`).

## 6. Route

Nội bộ (cùng ba lớp bảo vệ, ADR 0004 §2):

- `GET /api/internal/agent/tools/profile/:conversationId` → `AgentCustomerProfile`.
- `GET /api/internal/agent/tools/phones/:conversationId` → `{ phones }`.
- `GET /api/internal/agent/knowledge/search?orgId=&q=` → `{ results }` (≤ 5 đoạn).
- `POST /api/internal/agent/actions` `{ conversationId, agentRunId, dryRun?, shadow?, tool, input }` → `{ actionId, status: valid | done | proposed | shadow | duplicate, summary }`. 400 dữ liệu sai · 404 không có hội thoại · 422 bị luật từ chối · 201 đã ghi · 200 kiểm / trùng.

Nhân viên (đăng nhập):

- `GET /api/v1/agent-actions?conversationId=&status=` — owner / admin xem cả tổ chức; nhân viên khác phải chọn hội thoại và xem được khách (`contact.view`). Mặc định không gồm chạy bóng.
- `POST /api/v1/agent-actions/:id/confirm` · `/dismiss` — chỉ đơn nháp đang `proposed`. Bấm lại cùng quyết định → `duplicate`; quyết định ngược lại sau khi đã quyết → 409.

## 7. Cấu hình

`apps/agent/.env`:
- `OMNICHAT_PANCAKE_API_KEY`, `OMNICHAT_PANCAKE_SHOP_ID` — thiếu thì không có công cụ tra đơn (log khởi động ghi "tra đơn Pancake tắt").
- `OMNICHAT_PANCAKE_URL` — chỉ để bản thử trỏ vào máy chủ giả.

Không thêm thư viện nào (Pancake gọi bằng `fetch`).

## 8. Kiểm thử

- ZL CRM `tests/agent-bridge/agent-tools.test.ts`: luật từng việc ghi, kiểm trước, chạy bóng, trùng lượt, P2002, hồ sơ che dữ liệu, route nội bộ + nhân viên.
- Bộ AI `omnichat/src/tools.test.ts`: lượt đầy đủ (đặt lịch, chạy bóng, bị chặn, có tin mới, AI chuyển người, tra đơn, đơn nháp, ZL CRM từ chối, ZL CRM tạm lỗi + chạy lại), Pancake, crm-client.
- `llm-gateway/claude-api.test.ts`: vòng công cụ (gửi lại nguyên nội dung, che kết quả, dừng, hết vòng, đổi model giữa vòng, trần theo vòng).
- Hợp đồng `channel-sdk/crm-agent-contract.test.ts`: kiểm tay của ZL CRM ↔ schema gốc cho việc ghi và `toolsCalled`.
- Chạy thử đầu-cuối: PG tạm, Redis tạm, Gateway giả, Pancake giả, model giả. Migration bước 9 áp lên schema trước bước 9 rồi so với schema mới: **không lệch**; rollback về schema cũ: **không lệch**. Lịch hẹn, trạng thái, nhãn, đơn nháp, nhật ký "Trợ lý AI", lý do thanh nháp, chuyển người kèm ghi chú, chạy bóng không đổi gì, nhân viên xác nhận đơn nháp; 0 tin gửi ra.
