# Giai đoạn 3 — AI trả lời khách trên mọi kênh, chuyển người, 3 tab (kế hoạch — ĐÃ DUYỆT 07/12/2026, cả 6 quyết định mục 7 theo khuyến nghị)

Ngày lập: 07/12/2026 · Theo: `prompts/01-…` mục 1.5, 1.6, 5.2, 7, 8, 9 · Hướng: **A** (nâng cấp dần ZL CRM, ADR 0001) · Nối tiếp: `GD2.md`, `GD2-BAO-CAO.md`

**Mục tiêu:** mỗi tin khách vào, bất kể kênh (Zalo, chat web, Messenger, Instagram), đều có **một bộ AI chung** đọc tin, hiểu khách muốn gì, soạn câu trả lời dựa trên DNA doanh nghiệp, bảng giá và kho tri thức. Câu trả lời phải qua lớp kiểm tra bằng code, sau đó AI **để nháp cho người duyệt**, **tự gửi** khi được phép, hoặc **chuyển cho người** kèm tóm tắt. Màn chat có 3 tab **AI đang xử lý · Cần người · Xong**, thanh nháp AI có độ tự tin, và ngăn "Vì sao AI trả lời vậy".

**Cổng sang GĐ 4 (theo đặc tả):** eval ≥ 85% trên bộ tình huống đa kênh, chạy mức tự chủ 0–1. Bản cụ thể ở mục 6.

**Làm ở nhánh `gd3`**, tách từ `gd2` (worktree `.worktrees/gd3`). Hệ thống thật chỉ nhận mã GĐ 3 sau khi GĐ 1 và GĐ 2 lần lượt qua cổng. Code được làm song song trong lúc chờ, giống GĐ 2.

---

## 1. Đọc mã — điều quan trọng tìm được

| Chỗ | Thực tế | Hệ quả cho thiết kế |
|---|---|---|
| Bus | Gateway đã có hàng đợi `agent-inbound` (bật bằng `AGENT_INBOUND_ENABLED=1`) nhưng **chưa có ai đọc**. `SendRequest` đã có `origin: ai` và `agentRunId`; `Message.origin`, `Message.agentRunId` đã có trong DB | Bộ AI chỉ cần đọc `agent-inbound` và gửi ngược qua Gateway `/send`, không cần thêm đường mới |
| Chốt gửi | Route gửi nội bộ **đã chặn** tin `origin=ai` khi `ChannelAccount.autonomyLevel < 1`. Zalo cá nhân mặc định 0 | Lớp chặn thứ hai đã có sẵn, nằm ngoài AI |
| `AgentRun` | Bảng có từ GĐ 1 (intent, confidence, nháp, guardrail…), **chưa code nào ghi** | Dùng luôn, chỉ cộng thêm vài cột |
| `Handoff`, `handledBy` | **Chưa có** | Migration cộng thêm (bước 2) |
| Agentic AI (`apps/agent`) | Có sẵn nhiều thứ dùng được: `chat-engine` (máy trạng thái bán hàng, chuyển người, follow-up, từ chối nhận tin, kiểm tra bằng code: giá phải khớp bảng giá, cụm từ cấm, link lạ, lặp câu), `skills` (DNA 3 lớp + persona + playbook), Jev (chấm nhanh), che SĐT trước khi gửi model. Nhưng: chạy trên **SQLite riêng**; hỏi ZL CRM **2 phút/lần** thay vì đọc bus; chỉ biết 4 kênh | Dùng lại phần suy nghĩ (skill, DNA, kiểm tra, opt-out); bỏ phần lưu trữ và polling. Dữ liệu chat chỉ nằm ở ZL CRM |
| Gọi model | `llm-gateway` của Agentic AI **chỉ gọi Claude CLI / Codex CLI**, còn cố tình xoá `ANTHROPIC_API_KEY`. Đặc tả cấm dùng CLI cho chat khách 24/7 | Thêm nhà cung cấp **Claude API** (SDK chính thức `@anthropic-ai/sdk`) |
| **Mâu thuẫn danh tính AI** | Prompt chat của Agentic AI dặn **"KHÔNG tự nhận là trợ lý AI hay bot"**. Luật cứng của đặc tả (mục 1.5) và ZL CRM thì bắt **không bao giờ chối là AI khi bị hỏi thẳng** | Phải chọn một luật → mục 7, câu 4 |
| Kho tri thức | Agentic AI tìm bằng **từ khoá**, chưa có embedding. Postgres thật (Homebrew PG 17, cổng 5434) **chưa cài pgvector**; Anthropic không có API embedding (phải thêm nhà cung cấp khác hoặc model chạy máy) | Đề xuất làm tìm kiếm toàn văn trước, pgvector sau → mục 7, câu 3 |
| Eval hiện có | `pnpm eval` có **12 tình huống**, không có kênh, chỉ chấm quyết định (ý định, chuyển người…), **không chấm câu trả lời**. Ngưỡng 80% | Phải dựng bộ mới (bước 12) |
| AI cũ của ZL CRM | Nháp 1-1 (`draft-service`, 9 cổng chặn, chỉ nháp), tự trả lời nhóm Zalo (`group-service`, có chặn cứng câu hỏi "có phải AI không"), bộ não nhóm | Nháp 1-1 nhường cho bộ AI mới theo từng hội thoại (cờ). **Nhóm Zalo giữ nguyên trong GĐ 3** |
| Lượng tin thật (đọc chỉ-đọc DB thật) | Khoảng **110 tin khách 1-1/ngày** (1.962 tin, 154 hội thoại) và **590 tin/ngày trong nhóm Zalo** (325 nhóm) | Dùng để ước chi phí (mục 7, câu 2) |
| Messenger của Agentic AI | Agentic AI đang tự nối Messenger/Facebook bằng connector Meta riêng | Một fanpage mà nối cả hai đường thì sẽ có **2 AI cùng trả lời** → bước 13 |

## 2. Thiết kế

```
ZL CRM (lưu tin) → relay → bus ─┬─ channel-inbound (sổ đối soát, như GĐ 1–2)
                                └─ agent-inbound ──► Bộ AI (worker mới trong apps/agent, process riêng)
                                                        1. gom tin liên tiếp (chờ ~20 giây khách gõ xong)
                                                        2. lấy ngữ cảnh: ZL CRM /api/internal/agent/context
                                                        3. phân loại ý định (model nhỏ) → chọn agent + skill
                                                        4. soạn câu trả lời (Claude API, DNA + skill + tri thức đã cache)
                                                        5. KIỂM TRA BẰNG CODE → cho qua | viết lại | chặn
                                                        6. mức tự chủ × ý định × giờ → nháp | tự gửi | chuyển người
                                                        7. ghi AgentRun (mọi lượt, kể cả bị chặn)
                                                             │
          ┌──────────────────────────────────────────────────┼────────────────────────┐
          ▼ nháp                                    ▼ tự gửi (mức ≥ 1)               ▼ chuyển người
  ZL CRM: thanh nháp AI, chờ người          Gateway /send origin=ai              Handoff + tóm tắt, giao người phụ
  bấm Gửi / Sửa / Bỏ                        (chốt chặn thứ 2: mức tự chủ)        trách khách, tab "Cần người"
```

- **Bộ AI là process riêng.** AI treo, chậm hay hết tiền thì Zalo và màn chat vẫn chạy bình thường. Tin vẫn nằm trong hàng đợi bền, bật lại thì chạy tiếp.
- **ZL CRM là nơi lưu duy nhất.** Bộ AI không giữ dữ liệu chat. Nó đọc và ghi qua API nội bộ của ZL CRM (token nội bộ, chỉ 127.0.0.1, như GĐ 1–2).
- **Mỗi hội thoại xử lý tuần tự.** Không có hai lượt AI chạy song song trên cùng một hội thoại. Có tin mới đến khi AI đang soạn → bỏ bản đang soạn, soạn lại với đủ tin.
- **Nhân viên đã nhảy vào** (trả lời tay, hoặc hội thoại đang ở "Cần người") → AI im lặng, chỉ soạn nháp khi được bấm. Nhân viên bấm "Trả lại cho AI" thì AI xử lý tiếp.
- **Chi tiêu có trần.** Mỗi lượt ghi số token và tiền vào `AgentRun`. Vượt trần ngày thì AI ngừng soạn, hội thoại mới chuyển hết cho người, báo anh qua Telegram có sẵn.

## 3. Việc làm (mỗi dòng = 1 commit nhỏ, có test, trên nhánh `gd3`)

| # | Việc | Ở đâu | Đụng mã ZL CRM cũ? |
|---|---|---|---|
| 1 | **Hợp đồng bộ AI** (ADR 0004): luồng `agent-inbound` → bộ AI → ZL CRM. API nội bộ: `GET /api/internal/agent/context/:conversationId` (30 tin gần nhất, hồ sơ khách gộp mọi kênh, mức tự chủ, cửa sổ 24h, `handledBy`), `POST /api/internal/agent/runs` (ghi lượt + nháp), `POST …/handoff`. **Đã làm 08/12/2026** → ADR 0004; route handoff dời sang bước 7 (cần bảng `Handoff` của bước 2) | docs + `modules/agent-bridge/` (mới) | Không |
| 2 | **Prisma cộng thêm**: `Conversation.handledBy` (ai / human / done, rỗng = như cũ), `Handoff` (lý do, tóm tắt, người nhận, hạn SLA), `KnowledgeChunk` (+ chỉ mục toàn văn, `unaccent`), `AiPolicy` (mức tự chủ theo kênh × ý định, ngưỡng tự tin, giờ hoạt động, danh sách cấm, trần chi tiêu). `AgentRun` thêm nguồn trích dẫn, thời gian, chi phí. Migration + `down.sql`, diễn tập trên bản sao DB như GĐ 1–2. **Đã làm 08/12/2026** → ADR 0004 mục 5. Khác kế hoạch: không dùng `unaccent` (không cài extension nào): chữ bỏ dấu tính trong code, lưu cột `search_text`, chỉ mục GIN cấu hình `simple`. `AiPolicy` tách thành `AgentSettings` (theo tổ chức) + `AgentIntentPolicy` (kênh × ý định) | `schema.prisma` | Chỉ cộng thêm |
| 3 | **Claude API** trong `llm-gateway`: nhà cung cấp `anthropic_api` (SDK chính thức); cache prompt cho phần cố định (DNA, skill, bảng giá, tri thức); dự phòng khi model từ chối (`fallbacks`) và khi lỗi/quá tải (đổi model); che SĐT, số tài khoản, email, OTP trước khi gửi model; ghi token + tiền mỗi lượt. **Đã làm 08/12/2026** → ADR 0005: key riêng `TAKI_CLAUDE_API_KEY`, Haiku 5.5 phân loại, Opus 5.5 `fallbacks: "default"`, lỗi/quá tải đổi sang Sonnet 5.5 một lần, cache 1 giờ, trần ngày `DailyBudget`. Chưa gọi Claude thật (chờ key) | `apps/agent/packages/llm-gateway` | Không |
| 4 | **Worker bộ AI**: đọc `agent-inbound` (BullMQ), gom tin, khoá theo hội thoại, phân loại ý định (mua, hỏi giá, tư vấn, chốt đơn, khiếu nại, sau bán, đặt lịch, spam, nội bộ) + mức gấp + cảm xúc → chọn agent và skill (`abs-sales-agent`, `objection-handler-ai-sales`, `lead-qualifier-taki`…) → soạn → kiểm tra → quyết định → ghi `AgentRun`. **Đã làm 08/12/2026** → ADR 0006: package `apps/agent/packages/omnichat` (`pnpm omnichat`), gom tin 20 giây + một lượt một lúc mỗi hội thoại bằng deduplication BullMQ, Haiku phân loại 12 ý định → luật chọn đường (chuyển người / bỏ qua / soạn) → Opus soạn với DNA + skill, ghi nháp chạy bóng. Kiểm tra mới có độ dài; lớp kiểm tra đầy đủ là bước 5. Không gửi gì cho khách | `apps/agent` (package mới) + 1 route đọc ở `agent-bridge` | Không |
| 5 | **Lớp kiểm tra bằng code** (một module dùng chung, test kỹ nhất): bị hỏi thẳng "có phải AI/bot không" → **phải nhận**; không gửi mật khẩu / số tài khoản / OTP; giá phải khớp bảng giá; link phải trong danh sách cho phép; trong giờ cho phép; giới hạn tốc độ theo tài khoản kênh; khách đã từ chối nhận tin; cửa sổ 24h; độ dài theo kênh. **Zalo cá nhân 1-1: không bao giờ tự gửi**, kể cả khi cấu hình sai. Kết quả: cho qua / viết lại / chặn. **Đã làm 08/12/2026** → ADR 0007: `omnichat/src/guardrails.ts` (`@dotaka/omnichat/guardrails`), 11 luật nội dung (giá / % / số / email / link phải có trong tài liệu model đã đọc; nhận là AI → viết lại, chối là người → chặn; OTP, mật khẩu, cụm cấm có xét phủ định…) + quyết định gửi (mặc định nháp; Zalo cá nhân xét đầu tiên, độc lập cấu hình; bộ đếm tốc độ Redis). Worker ghi `blocked` / `drafted` + mục `delivery`; chưa gửi thật (bước 6) | `apps/agent` | Không |
| 6 | **Nháp và tự gửi**: mức 0 → nháp lên thanh nháp (thay nháp cũ `AutoReplyDraft` cho hội thoại bộ AI phụ trách). Mức 1 → tự gửi qua Gateway với `origin=ai` + `agentRunId`; tin có nhãn **"AI"**. **Đã làm 08/12/2026** → ADR 0008: nháp AI = dòng `AutoReplyDraft` (id = id lượt, `provider omnichat`) trên thanh nháp sẵn có; Dùng / Bỏ → lượt `approved` / `rejected`. Tự gửi: bộ AI gọi `POST /api/internal/agent/runs/:id/send` → ZL CRM dựng lại ngữ cảnh, kiểm lại mọi điều kiện (chốt chặn thứ hai; thiếu → thanh nháp), giành quyền gửi, gửi bằng đường gửi kênh GĐ2 (`origin=ai`, id tin = id lượt, người gửi "Trợ lý AI"); Gateway chặn `origin=ai` trên Zalo cá nhân (chốt chặn thứ ba). Nhãn "AI" trên bong bóng tin. Chạy thử đầu-cuối với Gateway giả | ZL CRM `agent-bridge` + Gateway | Ít |
| 7 | **Chuyển người**: khách đòi gặp người, cảm xúc tiêu cực, độ tự tin thấp, hỏi lại cùng ý lần 2, đơn vượt ngưỡng tiền, khiếu nại → `Handoff` + tóm tắt AI → giao người phụ trách khách (`ContactAccess`), không có thì giao admin → tab "Cần người" + thông báo. Có hạn SLA; quá hạn thì báo lên. **Đã làm 08/12/2026** → ADR 0009: `POST /api/internal/agent/handoff` (khoá theo hội thoại, một chuyển người mở; chống trùng theo lượt AI) → `Handoff` + tóm tắt + `handled_by = human` (AI im) + `handoff:new`; người nhận: phụ trách khách → người chính → khách cha → chủ nick Zalo → owner/admin. Bộ AI thêm "hỏi lại" (`repeatedQuestion` + đã có tin AI) và "đơn vượt ngưỡng" (`orderValueVnd` / số tiền khách nêu ≥ `handoff_order_vnd`); lớp kiểm tra chặn cũng chuyển người. API nhân viên Nhận / Xong (trả lại AI hoặc đóng), chuông thông báo đếm việc chờ + quá hạn, quét mỗi phút phát `handoff:overdue`. Chạy thử đầu-cuối | ZL CRM `agent-bridge` | Ít |
| 8 | **Kho tri thức**: tải tài liệu (txt, md, docx, pdf) và nhập bảng giá + câu hỏi thường gặp → chia đoạn → `KnowledgeChunk`; tìm toàn văn tiếng Việt (bỏ dấu, gần đúng). Kho nhỏ thì đưa nguyên vào phần prompt đã cache. Nháp hiện **nguồn trích dẫn**. **Đã làm 08/12/2026** → ADR 0010: bảng giá (một bảng, sửa theo dòng, dán từ Excel) + câu hỏi thường gặp + tài liệu tải lên (.txt .md .docx .pdf ≤ 10 MB, có công tắc AI dùng) → đoạn ≤ 1.200 ký tự; tìm toàn văn bỏ dấu (`tsquery` tiền tố + cụm 2 từ, `ts_rank`). Kho ≤ 40.000 ký tự → nguyên kho vào phần system đã cache (thứ tự cố định); lớn hơn → 8 đoạn tìm thấy đặt sau điểm cache (`referenceSystem`, không che số). Giá trong kho qua lớp kiểm tra; nguồn ghi ở `agent_runs.sources` và hiện trên thanh nháp. Trang Cài đặt → Kho tri thức AI (4 tab, có Thử tìm). Cột mới `knowledge_docs.source`. Chạy thử đầu-cuối + xem trang | ZL CRM (trang + API) + bộ AI | Không (module mới) |
| 9 | **Công cụ cho AI** (gọi API nội bộ ZL CRM, có ghi nhật ký): tìm khách, đổi trạng thái, gắn tag, tạo lịch hẹn, tra đơn (Pancake, connector có sẵn), tìm tri thức, chuyển người. **Tạo đơn chỉ ở dạng nháp** để người bấm xác nhận. **Đã làm 08/12/2026** → ADR 0011: vòng công cụ trong `llm-gateway` (≤ 4 vòng, ≤ 6 lần, tiền cộng dồn, trần theo vòng); 8 công cụ chỉ chạm khách của hội thoại: xem hồ sơ (SĐT/email đã che), tìm tri thức, tra đơn Pancake (chỉ đọc, SĐT không vào prompt), đổi trạng thái (chỉ tiến, không kết thúc), gắn nhãn có sẵn (chỉ thêm), đặt lịch (≤ 90 ngày, giờ VN), **đơn nháp** (`proposed`, nhân viên xác nhận / bỏ), chuyển người. Việc ghi: kiểm trước (`dryRun`) trong lúc soạn, **làm thật sau lớp kiểm tra**; bị chặn / có tin mới → bỏ; chạy bóng → chỉ ghi `shadow`. Bảng mới `agent_actions`, nhật ký "Trợ lý AI" trên dòng thời gian khách, thanh nháp ghi "AI đã làm". Khác kế hoạch: không cho AI tìm khách khác. Chạy thử đầu-cuối | bộ AI + `agent-bridge` | Không |
| 10 | **Giao diện chat** (theo ảnh B1, B3, B4): 3 tab **AI đang xử lý · Cần người (đếm, ghim đầu) · Xong**; trạng thái AI trên từng dòng (đang soạn / chờ duyệt / đã tự gửi / đã chuyển người); thanh nháp AI mới (độ tự tin, nguồn, **Gửi / Sửa / Bỏ**, phím tắt); nhãn "AI" + ngăn **"Vì sao AI trả lời vậy"**; nút **tắt AI cho hội thoại này**, **Trả lại cho AI**, **Xong**. **Đã làm 08/12/2026** → ADR 0012: tab tính từ `handled_by` + `is_replied` (không cột mới; khách nhắn lại sau Xong tự về tab AI), số đếm theo phạm vi nhân viên, "Cần người" ghim chuyển người chưa nhận theo hạn SLA; trạng thái từng dòng (đang soạn là suy đoán ≤ 10 phút, chạy bóng không hiện); thanh trên khung chat (công tắc AI, Trả lại cho AI, Xong, thẻ cam B3 Nhận xử lý); thanh nháp B1 (độ tự tin, "Dựa trên", "Để nháp vì", Gửi ⌘↵ / Sửa ⌘⇧↵ / Bỏ ⌘⌫ khi ô soạn trống, Gửi đi đường gửi tin thường); nhãn ✦ AI mở ngăn B4 (4 bước, nguồn, luật kiểm tra, công cụ; tiền chỉ admin) + "Báo AI trả lời sai" ghi nhật ký `ai_reply_flagged` cho eval bước 12. Không đổi DB. Màn chat điện thoại chưa đổi. Chạy thử trên trang thật | `ConversationList`, `MessageThread`, `AutoReplyDraftBar`… | **Có — giao diện chat** |
| 11 | **Cột Trợ lý AI** (cột phải): Tóm tắt · Gợi ý bước tiếp · Dịch · Chuyển cho người · Tạo đơn / Đặt lịch (ra nháp). **Trang Cài đặt AI** (ảnh B5): mức tự chủ theo kênh × ý định, ngưỡng tự tin, giờ hoạt động, danh sách cấm, kho tri thức, kết quả eval gần nhất, chi tiêu hôm nay / tháng này. **Đã làm 08/12/2026** (ADR 0013): Trợ lý chạy qua hàng đợi `agent-assist`, không tự gửi gì (chỉ "Đưa vào ô soạn"; đơn / lịch là nháp, lưu qua luật công cụ bước 9); trang Cài đặt AI chỉ có mức 0 và mức 1, bật ô cần chủ tài khoản + eval ≥ 85% + chạy bóng ≥ 7 ngày / 10 lượt trên kênh đó; Zalo cá nhân khoá. Không đổi DB. Chạy thử trên trang thật | `ChatContactPanel` + trang mới | Có — nhỏ |
| 12 | **Bộ eval đa kênh**: tình huống lấy từ lịch sử chat thật **đã ẩn danh** + tình huống dựng cho chat web / Messenger / Instagram. Chấm 2 phần: **quyết định** (ý định, chuyển người, chặn, không tự gửi Zalo) bằng code, và **chất lượng câu trả lời** bằng model chấm theo thang điểm viết sẵn. Ngưỡng **85%**. Mọi lần đổi prompt hoặc model phải chạy eval trước. **Đã làm 08/12/2026** (ADR 0014): `pnpm eval:omnichat` chạy đúng `runTurn` thật trên ZL CRM giả trong bộ nhớ (không gửi gì); 32 tình huống dựng tay (chat web 18 · Messenger 6 · Instagram 4 · Zalo 4, có chèn lệnh); phần quyết định = luật chung (Zalo không bao giờ tự gửi…) + `expect`, chạy trong CI bằng model giả; phần câu trả lời = Opus chấm theo thang điểm (3 tiêu chí bắt buộc), trần 5 USD / lần, in chi phí; kết quả chính thức đạt ghi `eval-lock.json` (dấu vân tay prompt + model + skill — đổi mà chưa chạy lại eval thì test đỏ) và gửi trang Cài đặt AI. Lịch sử ẩn danh: ZL CRM xuất (chỉ đọc, bỏ nhóm + nick Riêng tư) vào `apps/agent/data/` (không vào git) + `review.md` ~20 mẫu cho chủ duyệt. **Chưa chạy thật: chờ `TAKI_CLAUDE_API_KEY`** | `apps/agent/evals` | Không |
| 13 | **Gộp AI cũ, tránh hai AI cùng trả lời**: cờ theo kênh để chuyển nháp 1-1 của ZL CRM sang bộ AI mới; tắt việc Agentic AI tự hỏi ZL CRM 2 phút/lần (`zalo.sync`) khi bộ AI chạy; fanpage nào nối qua Chatwoot thì tắt trả lời Messenger riêng của Agentic AI cho fanpage đó. Tự trả lời nhóm Zalo **giữ nguyên**. **Đã làm 08/12/2026** (ADR 0015): cờ theo từng nick Zalo trên trang Cài đặt AI (AI mới chỉ nhận khi bật thật, không chạy bóng; trước đó AI cũ soạn, AI mới chạy bóng); ZL CRM có route nội bộ `/ownership`, Agentic AI hỏi 2 phút/lần rồi bỏ qua nick đó trong `zalo.sync` và không tự nhắn Messenger trên Fanpage đã ở Chatwoot (chặn trước khi gửi). Đối soát "hai AI cùng soạn" trên trang Cài đặt AI, phải bằng 0. Không đổi DB | ZL CRM + `apps/agent` | Có — nhỏ (cờ) |
| 14 | **Chạy bóng, đối soát, báo cáo**: chế độ "bóng" (AI soạn trên tin thật nhưng **chỉ ghi lại, không hiện, không gửi**) để so với câu nhân viên thật đã gửi; đối soát mỗi tin khách có đúng 1 lượt AI; `dev-all`, `doctor`, CI, giấy phép; báo cáo GĐ 3. **Đã làm 08/12/2026** (ADR 0016): báo cáo đọc thẳng DB ZL CRM ở trang Cài đặt AI → **Chạy bóng & cổng GĐ 4** và lệnh `shadow-report-cli.ts` (thoát mã 1 khi vi phạm): mỗi tin khách 1-1 lúc AI bật là có lượt AI / người trả lời trước / **thiếu**; AI gửi đôi, lượt trùng, hai AI cùng soạn; nháp bóng so với câu nhân viên (giống / khác một phần / khác hẳn, AI soạn bao lâu so với người trả lời sau bao lâu); kiểm lại an toàn độc lập (lộ dữ liệu, chối AI, tự gửi Zalo 1-1); tiền thật theo ngày; 6 điều kiện cổng GĐ 4 tự chấm. `dev-all` bật bộ AI cùng ZL CRM; `doctor` mục 6; CI kiểm giấy phép (`check-licenses.mjs`). Báo cáo: `GD3-BAO-CAO.md` | gốc `opc` | Không |

## 4. Kiểm thử

- **Unit**: lớp kiểm tra (mỗi luật có test vượt và test chặn; Zalo 1-1 không bao giờ tự gửi dù cấu hình sai); phân loại → mức tự chủ → quyết định; gom tin; khoá theo hội thoại; điều kiện chuyển người; che dữ liệu nhạy cảm trước khi gửi model; trần chi tiêu.
- **Hợp đồng**: bộ AI ↔ API nội bộ ZL CRM (như test hợp đồng Gateway ↔ CRM của GĐ 2).
- **Eval** (bước 12): ≥ 85%, chạy lại sau mỗi lần đổi prompt hoặc model. Phần chấm quyết định chạy trong CI (không tốn tiền); phần chấm câu trả lời chạy tay (tốn tiền API, có báo chi phí mỗi lần).
- **Hồi quy**: toàn bộ test ZL CRM + workspace + build giao diện xanh sau mỗi commit; GitNexus impact trước khi sửa hàm cũ (dự kiến rủi ro cao: danh sách hội thoại, nháp 1-1).
- **Đầu cuối trên bản thử** (DB/Redis tạm, Chatwoot giả, **model giả** để không tốn tiền), rồi một lượt với Claude API thật trên tin giả:
  - khách nhắn → nháp hiện ≤ 10 giây → bấm Gửi → khách nhận;
  - mức 1 → tự gửi, có nhãn AI;
  - khách đòi gặp người → sang tab "Cần người" + tóm tắt;
  - tắt bộ AI giữa chừng → bật lại → không mất lượt, không gửi đôi.
- **Không gửi tin thật cho khách khi thử.** Chạy bóng trên tin thật chỉ ghi lại, không hiện cho khách.

## 5. Rủi ro

| Rủi ro | Giảm thiểu |
|---|---|
| AI tự gửi câu sai cho khách thật | Mặc định mức 0 (chỉ nháp) mọi kênh; lên mức 1 chỉ sau eval ≥ 85% + chạy bóng; **anh bật từng kênh, từng ý định**; chốt chặn ở 3 lớp (lớp kiểm tra, route gửi nội bộ, Gateway) |
| AI trả lời Zalo cá nhân 1-1 | Luật cứng trong code + route gửi đã chặn khi mức < 1; có test riêng |
| Hai AI cùng trả lời một khách | Bước 13 + đối soát "mỗi tin khách đúng 1 lượt AI" |
| Chi phí API vượt dự tính | Trần chi tiêu ngày; vượt thì tự chuyển người; cache prompt; model nhỏ để phân loại; báo cáo tiền mỗi ngày |
| AI lộ thông tin khách cho người khác | Ngữ cảnh chỉ lấy từ đúng hội thoại và hồ sơ đã gộp **đã xác thực** (luật gộp của GĐ 2); che SĐT, số tài khoản trước khi gửi model |
| Khách lừa AI (chèn lệnh vào tin nhắn) | Tin khách luôn là dữ liệu, không phải lệnh; công cụ có quyền hẹp; tạo đơn chỉ là nháp; tình huống chèn lệnh có trong eval |
| Claude API lỗi hoặc chậm | Đổi model dự phòng; vẫn lỗi thì chuyển người; tin nằm trong hàng đợi bền |
| Sửa giao diện chat làm lỗi màn Zalo | Thêm tab và thanh mới, giữ nguyên hành vi cũ khi tắt bộ AI; hồi quy + kiểm trên trình duyệt |

## 6. Cổng sang GĐ 4

Trang Cài đặt AI → **Chạy bóng & cổng GĐ 4** tự chấm các điều kiện dưới (✅ đạt · ⏳ chưa · 👤 anh xác nhận) — ADR 0016.

- [ ] Eval ≥ 85% trên bộ tình huống đa kênh (bước 12).
- [ ] Chạy bóng 1 tuần trên tin thật: 0 lần lộ dữ liệu nhạy cảm, 0 lần chối là AI, 0 lần đòi tự gửi Zalo 1-1.
- [ ] Mức 0 cho mọi kênh; **mức 1 trên ít nhất 1 kênh mới** (chat web hoặc Messenger), chỉ với các ý định an toàn anh chọn, 2 tuần không sự cố.
- [ ] Zalo chạy như cũ; đối soát không mất tin vẫn thiếu 0.
- [ ] Chi phí thật nằm trong trần anh duyệt.

## 7. Quyết định (anh đã chốt 07/12/2026: "Duyệt cả 6" — theo khuyến nghị từng câu)

1. **Bộ AI chạy riêng một process, trong Agentic AI, đọc bus; dữ liệu chat chỉ lưu ở ZL CRM** (mục 2). Dùng lại skill, DNA và lớp kiểm tra của Agentic AI; bỏ phần SQLite và polling cho chat. *Khuyến nghị: đồng ý. AI có sự cố cũng không kéo Zalo đổ theo.*

2. **Model và chi phí** (cần **API key Claude**, theo luật đặc tả không dùng CLI cho chat khách):
   - **Phân loại ý định:** Claude Haiku 5.5 (đặc tả yêu cầu model nhỏ, rẻ). Khoảng 1 USD/tháng.
   - **Soạn câu trả lời:** **Claude Opus 5.5**, mức suy nghĩ thấp, cache phần cố định. Mỗi lượt khoảng 0,03–0,04 USD (khoảng 900 đ). Với khoảng 80 lượt/ngày (110 tin khách 1-1, gom tin liên tiếp) là **khoảng 80–100 USD/tháng**, chưa tính chat web mới.
   - **Phương án rẻ hơn:** Claude Sonnet 5.5, chi phí khoảng một nửa (**40–50 USD/tháng**). Chất lượng sẽ do eval quyết định: nếu Sonnet cũng ≥ 85% thì có thể đổi sau.
   - **Trần chi tiêu đề xuất:** 5 USD/ngày.
   - Số liệu trên là **ước tính**. Số thật đo được khi chạy bóng sẽ có trong báo cáo.

   *Khuyến nghị: Opus 5.5 + Haiku 5.5, trần 5 USD/ngày.*

3. **Kho tri thức: tìm kiếm toàn văn trước, pgvector sau.** Đặc tả ghi pgvector, nhưng máy thật chưa cài. Muốn có pgvector phải cài thêm vào Postgres đang chạy Zalo, và thêm một nhà cung cấp embedding (thêm tài khoản và chi phí). Kho tri thức hiện còn nhỏ: Postgres tìm toàn văn tiếng Việt cộng cache prompt là đủ. Bảng vẫn chừa chỗ cho vector; chuyển sang khi eval cho thấy tìm sai nhiều. *Khuyến nghị: đồng ý.*

4. **Luật danh tính AI: theo đặc tả.** Khách hỏi thẳng "em là người hay máy" thì AI **phải nhận là trợ lý AI** (và có thể đề nghị nối với nhân viên). Luật này nằm trong lớp kiểm tra bằng code. Điều này **đổi cách bot bán hàng hiện tại của Agentic AI**, vốn đang dặn không tự nhận là AI. Bình thường AI không cần tự giới thiệu là AI; chỉ không được chối. *Khuyến nghị: đồng ý.*

5. **Bật tự gửi từng bước.** Zalo cá nhân 1-1: **luôn mức 0**. Kênh mới khởi đầu ở mức 0. Chỉ lên mức 1 khi đủ 3 điều kiện: eval ≥ 85%, chạy bóng ổn, và **anh tự bấm bật trên trang Cài đặt AI cho từng kênh, từng ý định**. Đề xuất ý định đầu tiên: hỏi giá có trong bảng giá, hỏi thông tin khoá học / lịch khai giảng, xin địa chỉ / liên hệ. Mức 2 chưa bật trong GĐ 3. *Khuyến nghị: đồng ý.*

6. **Bộ eval từ lịch sử chat thật đã ẩn danh.** Che tên, SĐT, số tài khoản, địa chỉ. Bộ eval **chỉ lưu trên máy, không commit lên git**; trong repo chỉ có tình huống dựng tay. Khi chấm, nội dung đã ẩn danh được gửi qua Claude API, cùng đường với lúc chạy thật. *Khuyến nghị: đồng ý. Anh xem qua khoảng 20 tình huống mẫu trước khi chốt bộ.*

## 8. Việc anh làm (không ai làm thay được)

1. **Tạo API key Claude** trên Claude Console (console.anthropic.com), đặt **giới hạn chi tiêu tháng** ngay trên Console. Dán key vào `apps/agent/.env` (tôi không đọc hay in key).
2. **Bảng giá và câu hỏi thường gặp chuẩn** (khoá học, gói, lịch khai giảng, chính sách hoàn tiền): AI chỉ được nói giá có trong bảng này.
3. **Chọn ý định được tự gửi** và **ngưỡng đơn hàng** phải chuyển người (câu 5).
4. **Duyệt mẫu tình huống eval** (khoảng 20 tình huống, câu 6).
5. Việc còn tồn: quét QR Zalo (cổng GĐ 1), tạo admin Chatwoot + inbox Website, đổi key `zcrm_…`, Meta.

**Ước thời gian:** đặc tả ghi tuần 7–12. Code trên `gd3` làm được ngay; bật thật theo thứ tự: GĐ 1 qua cổng → bật GĐ 2 + 2 tuần chat web → bật GĐ 3 ở chế độ bóng → mức 0 → mức 1.

**Để sang GĐ sau:** AI trong nhóm Zalo chuyển sang bộ AI chung; mức 2 (tự gửi hoàn toàn); pgvector khi kho tri thức lớn; WhatsApp / Telegram / Email / Zalo OA / sàn TMĐT (GĐ 4); báo cáo hiệu quả AI và SLA (GĐ 5).
