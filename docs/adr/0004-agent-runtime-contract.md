# ADR 0004 — Hợp đồng bộ AI (Agent Runtime) ↔ ZL CRM

- Trạng thái: **Chấp nhận** (GĐ 3 bước 1, 08/12/2026; bước 2 cộng thêm mục 5, cùng ngày). Theo kế hoạch `docs/plans/GD3.md` (anh đã duyệt cả 6 quyết định).
- Hợp đồng gốc (zod): `packages/channel-sdk/src/agent.ts` (import `@opc/channel-sdk/agent`).
- ZL CRM kiểm tay (không dùng zod): `apps/crm/backend/src/modules/agent-bridge/agent-bridge-validate.ts`.
- Test hợp đồng: `packages/channel-sdk/src/crm-agent-contract.test.ts`. Nó chạy hàm thật của ZL CRM qua schema gốc; hai bên lệch nhau thì CI đỏ.
- Đổi hợp đồng: sửa cả hai file + test hợp đồng trong **cùng một commit**. Đổi hình dạng ngữ cảnh mà bên cũ không đọc được thì tăng `AGENT_CONTEXT_VERSION`.

## 1. Bối cảnh và quyết định

Bộ AI là **process riêng** trong `apps/agent`, đọc hàng đợi `agent-inbound` trên bus (quyết định 1 của GĐ3).
- **Không giữ dữ liệu chat.** Mọi thứ về hội thoại, khách và lượt AI nằm ở DB ZL CRM.
- Bộ AI đọc và ghi qua **API nội bộ của ZL CRM**, không đọc thẳng Postgres. Lý do:
  - ZL CRM giữ quyền và luật dữ liệu ở một chỗ: hồ sơ gộp nào được dùng, trường nào không lộ cho model.
  - Bộ AI hỏng hay bị lừa (chèn lệnh) cũng không chạm được bảng nào ngoài các route này.
  - Đổi schema DB không làm vỡ bộ AI, miễn hợp đồng giữ nguyên.

```
Gateway ──agent-inbound──► bộ AI ──GET  /api/internal/agent/context/:conversationId──► ZL CRM
   (tin khách, mọi kênh)          ──POST /api/internal/agent/runs───────────────────► ZL CRM (AgentRun)
                                  ──POST /api/internal/agent/runs/:id/send──────────► ZL CRM ──Gateway /send origin=ai──► kênh  (bước 6, chỉ mức ≥ 1; ADR 0008)
```

## 2. Bảo vệ (giống route nội bộ GĐ 1–2)

Có đủ ba lớp, thiếu một lớp là từ chối:
1. Header `x-opc-internal-token` = `OPC_INTERNAL_TOKEN` (so sánh thời gian hằng).
2. Chỉ nhận kết nối từ loopback.
3. Từ chối yêu cầu có header proxy (`x-forwarded-for`…).

Chưa đặt `OPC_INTERNAL_TOKEN` → **503**: tính năng chưa bật, ZL CRM chạy như cũ.

Caddy/tunnel không mở `/api/internal/*` ra ngoài (đã có từ GĐ 1). Đây là lớp chặn thứ tư.

## 3. `GET /api/internal/agent/context/:conversationId`

Trả `AgentContext` (`agentContextSchema`, `version: 1`):

| Phần | Nội dung | Ghi chú |
|---|---|---|
| `conversation` | id, orgId, `channelType`, `threadType` (direct/group), `handledBy`, `lastMessageAt` | Hội thoại Zalo cũ chưa có `channel_type` → `zalo_personal`. `handledBy` lấy từ cột `conversations.handled_by` (bước 2); `null` = chưa phân (hội thoại cũ) |
| `channel` | tài khoản kênh, nhãn, trạng thái, `autonomyLevel` (kẹp 0–2), **`draftOnly`**, cửa sổ trả lời (`windowHours`, `windowOpen`, `windowExpiresAt`), `maxTextLength` | **`draftOnly = true` với mọi hội thoại Zalo cá nhân**, bất kể mức tự chủ (luật cứng 1.5). Cửa sổ 24h tính từ tin khách cuối chưa thu hồi, cùng hằng số với đường gửi của nhân viên (`channel-send.ts`) |
| `contact` | id hồ sơ của hội thoại, `rootId` (hồ sơ gốc), tên hiển thị (tên CRM ưu tiên), trạng thái, tag, điểm, người phụ trách, `consentRevoked`, danh tính các kênh, hội thoại khác của cùng khách | Gồm hồ sơ gốc + hồ sơ con. Cha–con chỉ có khi **nhân viên bấm Gộp** hoặc danh tính **đã xác thực** (luật GĐ2), nên dùng chung lịch sử được |
| `messages` | tối đa **30 tin**, cũ → mới, **bỏ tin đã thu hồi**; mỗi tin: hướng, `origin`, tên người gửi, loại, chữ, giờ, `agentRunId` | Tin ảnh/tệp chỉ có tên/chú thích, **không có đường dẫn tệp** |
| `lastInbound` | id + giờ tin khách cuối | Hội thoại dài mà khách im lâu: đọc riêng, không chen vào 30 tin |
| `policy` | cài đặt bộ AI của tổ chức + chính sách ý định của tài khoản kênh (mục 5) | Chưa có dòng cài đặt → **tắt, chạy bóng** |
| `openHandoff` | lượt chuyển người chưa xong: id, lý do, giờ | Có thì người đang lo → AI không trả lời |

**Cố ý không có** SĐT, email, địa chỉ, ghi chú nội bộ của nhân viên.
- Bộ AI cần những thông tin này thì gọi công cụ (bước 9). Mỗi lần gọi đều ghi nhật ký.
- Bộ AI vẫn phải che SĐT, số tài khoản có trong **nội dung tin** trước khi gửi model (bước 3), vì khách có thể tự gõ ra.

`origin` của tin Zalo cũ (cột trống) được suy ra như sau:
- khách gửi → `contact`;
- `sentVia = automation` → `automation`;
- còn lại → `human`.

Mã lỗi: **404** không có hội thoại (không thử lại), **5xx** thử lại.

## 4. `POST /api/internal/agent/runs`

Mỗi lượt AI ghi **một dòng `AgentRun`**: kể cả khi bị chặn, chuyển người hay bỏ qua (đặc tả mục 7.8).

| Trường | Bắt buộc | Ghi chú |
|---|---|---|
| `id` | ✔ uuid | **Do bộ AI sinh, là khoá chống trùng.** Gửi lại cùng id → `200 { status: "duplicate" }`, không ghi lần hai. Id đã dùng cho hội thoại khác → **409** |
| `conversationId` | ✔ | Không có → **404** |
| `messageId` | | Tin khách kích hoạt lượt (tin cuối của lô đã gom). Phải thuộc hội thoại, sai → **422** |
| `agent` | ✔ | Tên agent / skill đã chọn (≤ 64 ký tự) |
| `status` | ✔ | `drafted` (có nháp chờ người duyệt) · `blocked` (lớp kiểm tra chặn) · `handoff` (chuyển người) · `skipped` (không cần trả lời: spam, nhân viên đang lo…) |
| `draftText` | khi `drafted` | ≤ 20.000 ký tự |
| `intent`, `confidence` (0–1), `model`, `promptTokens`, `completionTokens` | | Để đo và tính tiền |
| `toolsCalled` | | `[{ name, ok }]`, tối đa 50 |
| `guardrailHits` | | `[{ rule, action: allow / rewrite / block, detail? }]`, tối đa 50 |
| `sources` | | `[{ docId, chunkId?, title? }]`, tối đa 20: đoạn tri thức đã dùng (bước 8), để người duyệt xem AI dựa vào đâu |
| `latencyMs`, `costUsd` (0–1000) | | Thời gian và tiền Claude API của lượt; `costUsd` cộng dồn để giữ trần ngân sách ngày |
| `shadow` | | Mặc định `false`. `true` = lượt chạy bóng: chỉ để đo, **không phát `agent:run`**, không hiện cho nhân viên |

- Trạng thái **`approved` / `sent` / `rejected` do ZL CRM chuyển**: khi người duyệt bấm, hoặc khi tin AI đã ra kênh (bước 6). Bộ AI không tự ghi các trạng thái này.
- Ghi xong, ZL CRM phát Socket.IO `agent:run` `{ conversationId, runId, status }` vào phòng tổ chức, để màn chat cập nhật (bước 10).
- Mã lỗi: **400 / 409 / 422** = dữ liệu sai, bộ AI ghi log rồi bỏ; **404 / 5xx** = thử lại.

## 5. Bước 2: bảng mới và chính sách (08/12/2026)

Migration `20261208000000_gd3_agent` (+ `prisma/rollback/20261208_gd3_agent_down.sql`). **Chỉ cộng thêm**, không cài extension, áp sau migration GĐ2 và chỉ khi bật GĐ3.

| Bảng / cột | Dùng cho |
|---|---|
| `conversations.handled_by` | ai / human / done (CHECK), rỗng = như cũ. 3 tab ở bước 10 |
| `agent_runs`: `sources`, `latency_ms`, `cost_usd`, `shadow`, `reviewed_at` | Trích dẫn, đo, trần chi tiêu, chạy bóng, giờ người duyệt |
| `agent_settings` (1 dòng / tổ chức) | Công tắc tổng, chạy bóng, giờ hoạt động (CHECK `HH:MM`), im lặng sau khi nhân viên trả lời, hạn SLA chuyển người, ngưỡng giá trị đơn, trần USD/ngày, cụm từ cấm |
| `agent_intent_policies` (tài khoản kênh × ý định) | `autoSend` + ngưỡng tự tin (CHECK 0–1). Không có dòng = **chỉ nháp** |
| `handoffs` | Chuyển người: lý do, tóm tắt, người nhận, hạn SLA, nhận / xong |
| `knowledge_docs`, `knowledge_chunks` | Kho tri thức. `search_text` = chữ thường **bỏ dấu** (`normalizeSearchText`, đ → d) tính trong code, chỉ mục GIN `to_tsvector('simple', search_text)`. Tìm "hoc phi" ra "Học phí" |

Luật trong `policy` của ngữ cảnh (`agent-policy.ts`, thuần, có test):
- Giờ hoạt động tính theo **giờ Việt Nam** (UTC+7), khoảng `[from, to)`. `to < from` là qua đêm, `from = to` là cả ngày. Giờ sai định dạng → **ngoài giờ** (chỉ nháp).
- Mức tự chủ của kênh, `draftOnly` (Zalo cá nhân) và chính sách ý định đều phải cho phép thì mới được tự gửi. Bộ AI kiểm ở bước 6, route gửi nội bộ chặn lần nữa.

Diễn tập trên bản sao DB thật (483 hội thoại, 15.154 tin, 4.357 khách): áp GĐ2 → GĐ3 → diff với schema rỗng → `down.sql` → diff với schema GĐ2 rỗng → áp lại → rỗng. Số dòng giữ nguyên. Hai CHECK chặn đúng giá trị sai, truy vấn tìm kiếm dùng chỉ mục GIN.

## 6. Bước 4: tiền đã tiêu trong ngày (08/12/2026)

`GET /api/internal/agent/spend?orgId=&day=YYYY-MM-DD` → `{ orgId, day, costUsd }`.
- Cùng ba lớp bảo vệ. Thiếu tham số hoặc ngày sai dạng → 400.
- Ngày theo giờ Việt Nam: cộng `agent_runs.cost_usd` có `created_at` trong `[day 00:00 +07:00, +24 giờ)`.
- Bộ AI đọc một lần mỗi ngày để dựng trần chi tiêu (`DailyBudget`, ADR 0005), rồi cộng dồn trong process.

## 7. Bước 6: nháp và tự gửi (08/12/2026) — chi tiết ở ADR 0008

- `POST /runs` nhận thêm `delivery?: 'draft' | 'auto_send'` (kết quả lớp kiểm tra). Lượt `drafted`, không chạy bóng, không xin tự gửi → ZL CRM đưa lên thanh nháp.
- `POST /api/internal/agent/runs/:id/send` → `AgentSendResult { runId, status, reason?, messageId? }`, `status` ∈ `sent` · `unknown` · `drafted` · `failed` · `stale` · `duplicate`. Cùng ba lớp bảo vệ. **404** không có lượt; **409** lượt không có nháp / chạy bóng / thiếu tin kích hoạt (bộ AI không thử lại); 5xx thử lại. Gọi lại an toàn (`duplicate`).

## 8. Bước 7: chuyển người (08/12/2026) — chi tiết ở ADR 0009

`POST /api/internal/agent/handoff` `{ conversationId, agentRunId?, reason ∈ HANDOFF_REASONS, summary, fromAgent }` → `{ handoffId, status: created | duplicate | already_open, toUserId, slaDueAt }`. Cùng ba lớp bảo vệ. **404** không có hội thoại · **422** lượt không thuộc hội thoại · **409** lượt chạy bóng · 5xx thử lại.

## 9. Bước 8: kho tri thức (08/12/2026) — chi tiết ở ADR 0010

`GET /api/internal/agent/knowledge?orgId=&q=` → `AgentKnowledge { mode: empty | full | search, chunks: [{ chunkId, docId, title, kind, content }], hits: chunkId[], totalChars }`.
- Cùng ba lớp bảo vệ. Thiếu `orgId` → 400; `q` cắt còn 1.000 ký tự.
- `full`: nguyên kho, thứ tự cố định. `search`: tối đa 8 đoạn tìm thấy.
- Bộ AI kiểm bằng `parseAgentKnowledge`. Sai hợp đồng → lỗi 502 không thử lại; lượt vẫn soạn, không có kho.

`POST /runs` nhận thêm `sources: [{ docId, chunkId, title }]` (đã có từ bước 2, nay bộ AI điền).

## 10. Bước 9: công cụ cho AI (08/12/2026) — chi tiết ở ADR 0011

- `GET /api/internal/agent/tools/profile/:conversationId` → `AgentCustomerProfile` (SĐT / email dạng che; `statusOptions`, `tagOptions`). Bộ AI kiểm bằng `parseAgentCustomerProfile`.
- `GET /api/internal/agent/tools/phones/:conversationId` → `{ phones: string[] }` (chỉ số, ≤ 5). Chỉ để tra đơn, không vào prompt.
- `GET /api/internal/agent/knowledge/search?orgId=&q=` → `{ results: chunk[] }` (≤ 5, cùng dạng `AgentKnowledge.chunks`).
- `POST /api/internal/agent/actions` `{ conversationId, agentRunId (uuid), dryRun = false, shadow = false, tool, input }` → `AgentActionResult { actionId, status: valid | done | proposed | shadow | duplicate, summary }`.
  - `tool`: `set_status` · `add_tags` · `create_appointment` · `draft_order` (`agentActionArgsSchema`).
  - 400 dữ liệu sai · 404 không có hội thoại · 422 luật từ chối (kèm lý do cho model) · 201 đã ghi · 200 kiểm / trùng.
- `POST /runs`: `toolsCalled[]` nhận thêm `status` (`read | done | proposed | shadow | skipped | rejected`) và `detail` (≤ 300 ký tự). Lý do mới của `delivery`: `tool_rejected`.

## 11. Bước 11: Trợ lý AI và Cài đặt AI (08/12/2026) — chi tiết ở ADR 0013

- Hàng đợi mới `agent-assist` (`QUEUES.agentAssist`): ZL CRM đẩy `agentAssistJobSchema` `{ orgId, conversationId, task, targetLang?, text?, requestedBy }` và chờ kết quả trong job (`agentAssistResultSchema`, tối đa 75 s). Bộ AI không ghi gì vào ZL CRM ở đường này; ZL CRM ghi `agent_runs` với `agent = 'assistant'`, `status = 'assist'`.
- `task`: `summary` · `next_step` · `translate` · `draft_order` · `draft_appointment`.
- `POST /api/internal/agent/evals` `{ orgId, score (0–1), total, passed, suite?, model?, ranAt?, note? }` → 201: kết quả eval, ghi `activity_logs` (`ai_eval_run`). Bước 12 gọi.
- Trang Cài đặt AI ghi `agent_settings`, `agent_intent_policies` và `channel_accounts.autonomy_level` (0/1). Zalo cá nhân không bao giờ bị ghi.

## 12. Bước 12: Bộ eval đa kênh (08/12/2026) — chi tiết ở ADR 0014

- Không thêm route hay hàng đợi. Bộ eval chạy `runTurn` trên một ZL CRM giả cài đúng giao diện `AgentCrm` (không gọi route nội bộ nào khi chạy tình huống).
- Kết quả chính thức gửi qua `POST /api/internal/agent/evals` (§11) với `suite = 'omnichat-da-kenh'`, `note` có dấu vân tay prompt + model.
- `@dotaka/omnichat` xuất thêm `ROUTE_SKILLS` (mọi skill bộ AI có thể nạp) để tính dấu vân tay.
- Tình huống lịch sử: ZL CRM xuất bằng script chỉ đọc (`modules/agent-bridge/eval-export-cli.ts`), đúng dạng `evalCaseSchema` của `apps/agent/evals/omnichat/cases.ts` (`source = 'lich_su'`).

## 13. Bước 13: Gộp AI cũ (08/12/2026) — chi tiết ở ADR 0015

- `GET /api/internal/agent/ownership` → `{ generatedAt, zaloAccountIds, messengerPageIds }`: nick Zalo do bộ AI mới soạn nháp + Fanpage đã nối qua Chatwoot. Agentic AI (orchestrator) hỏi 2 phút/lần để im lặng đúng chỗ.
- `GET /context`: hội thoại Zalo cá nhân mà nick chưa chuyển sang bộ AI mới (cờ `channel_accounts.config.omnichat.zaloDraft`, hoặc AI chưa bật thật) → `policy.shadowMode = true`: bộ AI chỉ chạy bóng, AI cũ của ZL CRM soạn nháp. Hợp đồng không đổi dạng.
- Gateway `/chatwoot/inboxes`: inbox Messenger có thêm `pageId`.

## 14. Bước 14 (ADR 0016): chạy bóng, đối soát, cổng GĐ 4

- Không đổi hợp đồng. Báo cáo chỉ ĐỌC những gì hợp đồng đã ghi: `agent_runs` (`message_id` = tin kích hoạt, `shadow`, `status`, `cost_usd`, `latency_ms`, `guardrail_hits`), `messages` (`origin`, `agent_run_id`).
- Hệ quả cho bộ AI: **mọi** tin khách lúc AI bật phải để lại ít nhất một lượt (kể cả `skipped` có lý do), trừ khi người đã trả lời trước. Thiếu là lỗi, đối soát báo đỏ.
- `GET /api/v1/ai-settings/shadow-report?days=` (owner / admin) và `shadow-report-cli.ts`.

## 15. Để sau GĐ 3

- Theo `docs/plans/GD3-BAO-CAO.md` mục "Để sau".
