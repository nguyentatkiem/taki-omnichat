# ADR 0010 — Kho tri thức (Knowledge base)

- Trạng thái: **Chấp nhận** (GĐ 3 bước 8, 08/12/2026). Theo `docs/plans/GD3.md` (bước 8, quyết định 3: tìm toàn văn trước, pgvector sau), ADR 0004 (hợp đồng), ADR 0007 (lớp kiểm tra), ADR 0008 (nháp).
- Mã ZL CRM:
  - `apps/crm/backend/src/modules/knowledge/knowledge-text.ts`: phần thuần — đọc tệp, chia đoạn, bảng giá, FAQ, câu tìm, ghép kho cho bộ AI.
  - `knowledge-service.ts`: đọc / ghi DB, tìm toàn văn.
  - `knowledge-routes.ts`: route cho trang.
  - Route nội bộ trong `agent-bridge/agent-bridge-routes.ts`.
  - Trang: `frontend/src/views/settings/knowledge/KnowledgeView.vue` (Cài đặt → CRM Config → **Kho tri thức AI**).
- Mã bộ AI:
  - `omnichat/src/pipeline.ts`: lấy kho, ghi nguồn (`citeSources`).
  - `prompt.ts`: `knowledgeBlock`, `knowledgeQuery`.
  - `crm-client.ts`: `knowledge`.
  - `llm-gateway/src/claude-api.ts`: `referenceSystem`.
- Hợp đồng: `agentKnowledgeSchema`, `AgentKnowledge` (`@opc/channel-sdk/agent`) + test hợp đồng.
- DB: bảng `knowledge_docs` / `knowledge_chunks` có từ bước 2. Migration `20261208100000_gd3_knowledge_source` thêm cột `knowledge_docs.source` (JSONB) để lưu bản gốc theo dòng của bảng giá và FAQ. Rollback: `prisma/rollback/20261208_gd3_knowledge_source_down.sql` (chạy **trước** rollback gd3_agent).

## 1. Ba loại tài liệu

| Loại (`kind`) | Số lượng | Cách nhập | Đoạn |
|---|---|---|---|
| `price_list` | **Một** mỗi tổ chức | Sửa theo dòng: tên, giá (số đồng nguyên ≥ 0), ghi chú. Dán từ Excel / Google Sheets. Tối đa 500 dòng | `Bảng giá … (bảng giá, học phí, chi phí):` + mỗi dòng `- Tên: 15.900.000đ — ghi chú`. Giá 0 ghi `miễn phí (0đ)` |
| `faq` | **Một** mỗi tổ chức | Sửa theo cặp hỏi / đáp, dán từ bảng tính. Tối đa 500 câu | Mỗi cặp một đoạn `Hỏi: …\nĐáp: …`. Câu trả lời dài thì chia, đoạn nào cũng mang câu hỏi |
| `document` | Nhiều | Tải tệp .txt .md .docx .pdf, tối đa 10 MB | Gộp đoạn văn tới ~1.200 ký tự. Tiêu đề markdown mở đoạn mới. Câu quá dài thì cắt |

- Giá viết dạng `15.900.000đ` để lớp kiểm tra giá (ADR 0007) đọc được và so khớp.
- Bảng giá và FAQ lưu bản gốc theo dòng ở `source`. Mỗi lần lưu thì dựng lại hết các đoạn trong một transaction (xoá cũ, thêm mới).
- Đọc tệp:
  - .txt / .md: UTF-8, bỏ BOM, đưa chữ Việt về dạng dựng sẵn (NFC), gọn khoảng trắng.
  - .docx: `mammoth`.
  - .pdf: `pdfjs-dist` bản `legacy`, chỉ lấy lớp chữ. PDF chụp ảnh không có chữ → 422, trang có ghi chú.
  - Thư viện mới ghi ở `THIRD-PARTY-LICENSES.md`.
- Giới hạn và mã lỗi:
  - Đuôi lạ → 415.
  - Quá 10 MB → 413; hơn 500.000 ký tự → 413; hơn 1.000 đoạn → 413.
  - Tệp hỏng hoặc rỗng → 422.
- Tài liệu có công tắc **AI dùng** (`active` / `archived`). Chỉ tài liệu `active` vào bộ AI và kết quả tìm. Xoá thì xoá hẳn, xoá luôn các đoạn.

## 2. Tìm toàn văn tiếng Việt (bỏ dấu, gần đúng)

- Mỗi đoạn có `search_text = bỏ dấu(tiêu đề tài liệu + nội dung)`, viết thường, `đ → d`. Chỉ mục GIN trên `to_tsvector('simple', search_text)`.
  - Cấu hình `simple`: không tách gốc từ. Tiếng Việt là từ đơn âm nên vậy là đủ.
- Câu tìm:
  1. Bỏ dấu, tách từ.
  2. Bỏ từ đệm (ạ, ơi, cho, em, anh, chị, hỏi, với, …). Giữ tối đa 12 từ.
  3. Dựng `tsquery`, ráp các phần bằng OR:
     - từ ≥ 3 ký tự dùng tiền tố (`hoc:*`);
     - thêm cụm 2 từ liền nhau (`hoc <-> phi`) để cụm đúng thứ tự được điểm cao hơn.
  4. Xếp theo `ts_rank`.
- Câu chỉ toàn từ đệm ("ok ạ") → không truy vấn DB.
- `tsquery` đi vào SQL dạng **tham số** (`$queryRaw` có tham số), không ghép chuỗi.
- Trang có tab **Thử tìm**: gõ câu khách hay hỏi → thấy AI sẽ đọc được đoạn nào.

## 3. Kho đến bộ AI: `GET /api/internal/agent/knowledge?orgId=&q=`

Cùng ba lớp bảo vệ của route nội bộ (ADR 0004 §2). Trả `AgentKnowledge { mode, chunks, hits, totalChars }`:

| `mode` | Khi nào | `chunks` |
|---|---|---|
| `empty` | Chưa có tài liệu đang bật | `[]` |
| `full` | Tổng chữ các đoạn đang bật ≤ **40.000 ký tự** (~10–15 nghìn token) | **Nguyên kho**, thứ tự cố định: bảng giá → FAQ → tài liệu (cũ trước), đoạn theo vị trí |
| `search` | Kho lớn hơn | Tối đa 8 đoạn tìm thấy theo câu khách |

- `hits` gồm tối đa 5 đoạn khớp câu khách nhất, dùng để ghi nguồn trích dẫn.
- Câu tìm (`knowledgeQuery`) là các tin chữ của khách sau tin trả lời cuối, tối đa 500 ký tự, cộng tóm tắt của bộ phân loại.

**Đặt vào prompt.**
- `full`: kho nằm trong **phần system dùng chung đã cache**: luật → DNA → kho, điểm cache đặt sau kho.
  - Thứ tự đoạn cố định nên tiền tố cache giữ nguyên giữa các lượt và giữa các khách. Đọc từ cache chỉ tốn ~1/10 giá.
  - Sửa kho thì lần gọi đầu sau đó ghi cache lại một lần.
- `search`: đoạn tìm thấy đổi theo từng câu, nên đặt **sau** điểm cache, trong khối mới `referenceSystem` của llm-gateway.
  - Khối này **không** bị che số.
  - Phần ngữ cảnh khách (`dynamicSystem`) vẫn che SĐT / email. Kho là thông tin công khai của TAKI: hotline, số tài khoản công ty phải giữ nguyên.

**Lớp kiểm tra.** Chữ của kho được thêm vào "dữ kiện" của lớp kiểm tra (ADR 0007), nên giá có trong kho được qua. Giá không có trong kho vẫn bị chặn, giữ nháp và chuyển người.

**Lỗi đọc kho.** Bộ AI vẫn soạn, ghi `knowledge:error` vào `guardrail_hits`. Lúc đó lớp kiểm tra chặn mọi giá, vì không có dữ kiện.

## 4. Nguồn trích dẫn

`citeSources(kb, draft)` chọn tối đa 5 đoạn, theo thứ tự:
1. Đoạn chứa **đúng số tiền** mà nháp nhắc tới.
2. Rồi tới `hits`.

Không lấy trùng đoạn. Kết quả ghi vào `agent_runs.sources` (`[{ docId, chunkId, title }]`) cho cả lượt `drafted` lẫn `blocked`.

Thanh nháp (ADR 0008) hiện lý do kèm nguồn, ví dụ:

> Trợ lý AI (OmniChat) · ý định: hỏi giá · tự tin 90% · **nguồn: Bảng giá TAKI, Câu hỏi thường gặp** · để nháp vì: …

Tên tài liệu không lặp lại. `guardrail_hits` có mục `knowledge:allow:<mode>:<số đoạn>:hits=<n>` để đo.

## 5. Trang "Kho tri thức AI" (owner / admin)

| Route | Việc |
|---|---|
| `GET /api/v1/knowledge/docs` | Danh sách tài liệu, sắp bảng giá → FAQ → tài liệu |
| `GET /api/v1/knowledge/docs/:id` | Các đoạn của một tài liệu (xem AI đọc được gì) |
| `POST /api/v1/knowledge/docs/upload` | multipart `file` + `title?` → 201 |
| `PATCH /api/v1/knowledge/docs/:id` | `{ status?, title? }`. Đổi tên thì dựng lại `search_text` |
| `DELETE /api/v1/knowledge/docs/:id` | Xoá hẳn. Trang hỏi lại và gợi ý tắt công tắc thay vì xoá |
| `GET` / `PUT /api/v1/knowledge/price-list` | `{ title?, rows: [{ name, priceVnd, note? }] }`. Lỗi ghi rõ "Dòng N" |
| `GET` / `PUT /api/v1/knowledge/faq` | `{ title?, rows: [{ q, a }] }` |
| `GET /api/v1/knowledge/search?q=` | Thử tìm, 10 đoạn |

- Giao diện có 4 tab: Bảng giá · Câu hỏi thường gặp · Tài liệu · Thử tìm.
- Ô giá nhận `15.900.000`, `15,9tr`, `990k`, `15 triệu`.
- "Dán từ Excel" thêm dòng vào cuối danh sách và bỏ dòng tiêu đề.

## 6. Chạy thử đầu-cuối (08/12/2026)

Chạy trên PG 17 tạm (schema gd3), Redis tạm, model giả, Gateway giả. Không gửi gì cho ai.

| Ca | Kết quả |
|---|---|
| Lưu bảng giá 2 dòng, FAQ 2 câu, tải `lich.md` qua API | 3 tài liệu, 5 đoạn. Tệp `.exe` → 415. Giá `"15tr"` gửi thẳng API → 400 "Dòng 1" |
| Tìm trên PG thật: "hoc phi khoa AI", "Học ở đâu vậy", "khai giang khi nao", "tra gop", "hoan tien" | Đoạn đúng đứng đầu cả 5 câu (bảng giá / FAQ / tài liệu). "ok ạ" → không có |
| Route nội bộ | `full`, 5 đoạn, thứ tự price_list → faq → document. Sai token → 401 |
| Khách hỏi "học phí khoá AI Business System" | Lượt `drafted`. Nháp nói `15.900.000đ` và **qua** lớp kiểm tra giá. Có `knowledge:allow:full:5:hits=4`. Nguồn: Bảng giá TAKI, … Thanh nháp hiện "nguồn: …" |
| Tắt bảng giá rồi hỏi lại | Tìm "hoc phi" không còn bảng giá. Kho lượt mới còn 4 đoạn, không còn dòng giá nào, nên model giả không nêu giá |
| Trang trên trình duyệt (Vite + máy chủ thử) | Bảng giá / FAQ / Tài liệu / Thử tìm hiện đúng. Dán `6,5tr` → 6.500.000 và `990k` → 990.000, lưu được |
| Tin gửi ra | 0 |

Model giả (`OMNICHAT_FAKE_MODEL=1`) gặp câu hỏi giá thì nhắc lại dòng giá đầu tiên có trong kho, để thử được đường "giá có trong kho".

## 7. Giới hạn đã biết

- Tìm theo từ (bỏ dấu, tiền tố), **chưa hiểu nghĩa**. Ví dụ "bao nhiêu tiền" không khớp "học phí" nếu kho không có chữ đó. Vì vậy đoạn bảng giá luôn kèm chữ "bảng giá, học phí, chi phí".
  - Kho nhỏ (thường gặp) thì không sao: AI đọc nguyên kho.
  - Tìm theo nghĩa (pgvector) để sau, khi kho lớn thật (quyết định 3).
- PDF dạng ảnh chụp không đọc được: chưa có OCR.
- Bảng giá chưa có hạn hiệu lực / khuyến mãi theo ngày. Muốn đổi giá thì sửa bảng.
- Nguồn trích dẫn là đoạn AI **được cho đọc** (khớp số tiền hoặc khớp câu khách), không phải model tự trích. Lời model có đúng nguồn không thì đo ở bộ eval (bước 12).
