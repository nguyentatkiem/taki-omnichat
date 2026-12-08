# Báo cáo Giai đoạn 3 — AI trả lời khách trên mọi kênh, chuyển người, 3 tab

Ngày: 08/12/2026 · Kế hoạch: `docs/plans/GD3.md` (anh duyệt cả 6 quyết định) · Nhánh `gd3` (worktree `.worktrees/gd3`, tách từ `gd2`).

Trạng thái nhánh:
- **Chưa push, chưa ghép vào `main`.**
- Hệ thống thật vẫn chạy **mã GĐ 1** trên `main`.
- Mã GĐ 3 chỉ bật sau khi GĐ 1 rồi GĐ 2 lần lượt qua cổng (mục 4).
- Chưa có lần chạy nào với Claude API thật: máy chưa có `TAKI_CLAUDE_API_KEY`. Mọi lần thử đều dùng **model giả**, không tốn tiền, không gửi gì cho khách.

## 1. Đã làm

| # | Việc | ADR | Commit |
|---|---|---|---|
| — | Kế hoạch (chờ duyệt → đã duyệt cả 6 quyết định) | — | `1a4be91`, `9c45e2e` |
| 1 | Hợp đồng bộ AI ↔ ZL CRM: API nội bộ lấy ngữ cảnh, ghi lượt AI | 0004 | `4d908ca` |
| 2 | Bảng cộng thêm: `handledBy`, `AgentSettings`, `AgentIntentPolicy`, `Handoff`, kho tri thức; diễn tập migration trên bản sao DB thật | 0004 §5 | `aa0fb73` |
| 3 | Claude API (SDK chính thức, key riêng `TAKI_CLAUDE_API_KEY`): cache prompt, model dự phòng, che dữ liệu trước khi gửi model, trần tiền ngày | 0005 | `16727d5` |
| 4 | Worker bộ AI (`pnpm omnichat`, process riêng): gom tin, khoá theo hội thoại, phân loại, chọn skill, soạn, ghi `AgentRun` | 0006 | `e9bdd59` |
| 5 | Lớp kiểm tra bằng code: phải nhận là AI khi bị hỏi; không mật khẩu / OTP; giá khớp bảng giá; link cho phép; quyết định nháp hay tự gửi | 0007 | `c7df8b7` |
| 6 | Nháp AI lên thanh nháp sẵn có; tự gửi mức 1 qua ZL CRM → Gateway, có nhãn AI | 0008 | `01241c0` |
| 7 | Chuyển người: `Handoff` + tóm tắt, giao người phụ trách, hạn SLA, báo quá hạn | 0009 | `a008271` |
| 8 | Kho tri thức: bảng giá, câu hỏi thường gặp, tài liệu (txt / md / docx / pdf); tìm toàn văn bỏ dấu; nguồn trích dẫn | 0010 | `a481107` |
| 9 | Công cụ cho AI: tìm khách, đổi trạng thái, gắn tag, đặt lịch, tra đơn Pancake (chỉ đọc), **đơn chỉ là nháp** | 0011 | `de776e5` |
| 10 | Màn chat có AI: 3 tab **AI đang xử lý · Cần người · Xong**, trạng thái từng dòng, thanh nháp mới, "Vì sao AI trả lời vậy" | 0012 | `15eb6f9` |
| 11 | Cột Trợ lý AI cho nhân viên + trang **Cài đặt AI** (mức tự chủ kênh × ý định, chỉ owner bật tự gửi) | 0013 | `ff7a918` |
| 12 | Bộ eval đa kênh: 32 tình huống dựng tay; lịch sử thật đã ẩn danh nằm trên máy, không vào git; khoá vân tay; siết bộ ẩn danh sau lần xuất đầu | 0014 | `4fef173`, `19fb55e` |
| 13 | Gộp AI cũ: chọn AI soạn nháp Zalo theo **từng nick**; Agentic AI im ở nick và Fanpage do OmniChat lo | 0015 | `c5d8f63` |
| 14 | Chạy bóng, đối soát, cổng GĐ 4; `dev-all`, `doctor`, CI, giấy phép; báo cáo này | 0016 | bước 14 |

### Bước 14 cụ thể

- **Trang Cài đặt AI → "Chạy bóng & cổng GĐ 4"** (owner / admin), xem theo 7 / 14 / 30 ngày. Có thêm lệnh `shadow-report-cli.ts`, lệnh này thoát mã 1 khi vi phạm luật cứng.
- **Mỗi tin khách đúng 1 lượt AI.** Mỗi tin khách 1-1 lúc AI bật được xếp vào một trong ba loại:
  - **có lượt AI**, kể cả lượt AI tự bỏ qua có ghi lý do;
  - **người trả lời trước**;
  - **thiếu**: AI không nhìn tới, tức là lỗi.

  Báo cáo còn đếm AI gửi đôi, lượt trùng và hai AI cùng soạn. Mọi số này phải bằng 0.
- **Nháp bóng so với câu nhân viên đã gửi:**
  - mỗi nháp xếp vào giống / khác một phần / khác hẳn;
  - AI soạn xong sau bao nhiêu giây, nhân viên trả lời sau bao nhiêu phút;
  - số tin nhân viên chưa trả lời trong 24 giờ;
  - 8 cặp câu khác nhau nhất để anh đọc.
- **An toàn, kiểm lại độc lập phía ZL CRM:**
  - lộ dữ liệu nhạy cảm, chối là AI, tự gửi Zalo 1-1: phải bằng 0;
  - số lần lớp kiểm tra đã chặn / sửa theo từng luật.
- **Tiền Claude API thật theo ngày:** trung bình, ngày cao nhất so với trần, ước theo tháng.
- **Cổng GĐ 4:** 6 điều kiện của mục 6 kế hoạch được tự chấm (✅ đạt · ⏳ chưa · 👤 anh xác nhận).
- **Vận hành:**
  - `dev-all start` bật bộ AI cùng ZL CRM của repo này (không bám vào hệ thống khác); `status` cho biết bộ AI có chạy không và thiếu biến nào.
  - `doctor` mục 6:
    - chặn `ANTHROPIC_API_KEY` trong `apps/agent/.env`;
    - kiểm token nội bộ trùng nhau, `CRM_INTERNAL_URL` trỏ về máy này;
    - cảnh báo khi dùng model giả.
  - Đã chạy `doctor` trên cấu hình hệ thống thật (chỉ đọc): **0 lỗi**.
- **CI:**
  - kiểm giấy phép thư viện sau mỗi lần cài (`scripts/check-licenses.mjs`): chặn AGPL / GPL / SSPL / BUSL;
  - kiểm cú pháp mọi script vận hành.

### Giấy phép

GĐ 3 thêm các thư viện sau, tất cả đều được phép:

| Thư viện | Giấy phép |
|---|---|
| `@anthropic-ai/sdk` | Apache-2.0 |
| `bullmq`, `ioredis`, `zod` | MIT |
| `mammoth` | BSD-2-Clause |
| `pdfjs-dist` | Apache-2.0 |

Quét toàn bộ thư viện đã cài: **0 gói bị chặn** trên khoảng 1.900 gói ở 4 nơi (gốc, Agentic AI, ZL CRM backend, ZL CRM frontend).
- `jszip` là "MIT OR GPL-3.0", dùng theo MIT.
- 7 gói không ghi giấy phép trong `package.json`, đều có từ trước GĐ 3: `assignment`, `webgl-constants`, `@maily-to/core`, `@maily-to/render`, `buffers`, `seq-queue`, và một `package.json` phụ trong thư mục `benchmarks`.

Không dùng mã AGPL. Chatwoot vẫn là image gốc, không dùng `enterprise/`.

## 2. Kiểm thử

| Phần | Kết quả |
|---|---|
| ZL CRM backend: `tsc` + test | ✅ **779/779** (GĐ 2: 526) |
| Giao diện: `vue-tsc` + `build` | ✅ |
| Workspace gốc (SDK, adapter, Gateway, test hợp đồng) | ✅ **167/167** (GĐ 2: 77) |
| Agentic AI + bộ AI: `tsc` + test | ✅ **1961** đạt. ❌ **4 lỗi có từ trước GĐ 3**: `skills.test.ts` thiếu skill `taki-cafe-lai-xe-dao-ly-video` trong `assets/claude/skills`, không liên quan bộ AI |
| Eval phần không tốn tiền (khung chạy + khoá vân tay, model giả) | ✅ trong `pnpm verify` |
| Kiểm giấy phép, `doctor`, `dev-all status` | ✅ |
| GitNexus impact / `detect_changes` trước mỗi commit | Đã báo trước các chỗ rủi ro cao: danh sách hội thoại, nháp 1-1 (`draft-service`), `handleIncoming` và khởi động của Agentic AI. Mỗi chỗ chỉ rẽ nhánh ở đầu hàm và có test riêng |

### Thử đầu-cuối (bản thử: Postgres 17 + Redis tạm, Gateway giả, model giả, dữ liệu giả)

Các bước 6–14 mỗi bước có một lượt thử đầu-cuối riêng; chi tiết ở ADR của từng bước. Nổi bật:

- **Tin khách vào → nháp:** tin khách vào qua bus, bộ AI soạn nháp, nháp hiện ở thanh nháp. Bấm Dùng thì gửi qua Gateway.
- **Mức 1 → tự gửi:** tin AI tự gửi có nhãn AI; Zalo cá nhân **không bao giờ** tự gửi, có ba lớp chặn.
- **Chuyển người:** khách đòi gặp người hoặc đang bực thì hội thoại sang tab "Cần người", kèm tóm tắt; quá hạn SLA thì báo lên.
- **Bước 13:** đổi AI soạn nháp cho từng nick ngay trên trang; Agentic AI nhận danh sách kênh phải im và trả mã 401 khi sai token.
- **Bước 14:**
  - Lần chạy đầu trên Postgres thật **bắt được một lỗi tên cột** mà DB giả không bắt; đã sửa và thêm test chặn lại.
  - Số liệu khớp đúng kịch bản dựng sẵn: 7 tin → 5 có lượt AI, 1 người trả lời trước, 1 thiếu (cố ý); 3 cặp so: 2 giống, 1 khác hẳn.
  - Bơm một tin khách mới qua bus: bộ AI thật (model giả) ghi lượt bóng đúng tin đó, và báo cáo tính tin là "có lượt AI".

## 3. Phát hiện quan trọng

1. **Luật danh tính AI mâu thuẫn** giữa prompt cũ của Agentic AI ("không tự nhận là AI") và đặc tả. Đã theo đặc tả (quyết định 4): khách hỏi thẳng thì AI phải nhận. Luật này nằm trong lớp kiểm tra bằng code, và báo cáo bước 14 kiểm lại độc lập.
2. **Lần xuất lịch sử thật đầu tiên (bước 12) lộ 4 kiểu dữ liệu** qua bộ ẩn danh, gồm ID dài, thẻ Zalo đặc biệt, tên người khác được nhắc trong tin, chữ dạng NFD. Bước kiểm tra tự động đối chiếu với danh bạ đã bắt được cả 4, và đã sửa trước khi dùng (`19fb55e`).
3. **Nháp AI mới cũng nằm ở bảng nháp chung** (`auto_reply_drafts`, `provider = omnichat`). Đối soát "hai AI cùng soạn" ở bước 13 lúc đầu đếm nhầm vì điểm này; đã sửa và thêm test.
4. **Bộ AI không tắt được khi bus mất kết nối:** gửi SIGTERM thì đóng hàng đợi treo mãi. Bản thử bước 14 gặp đúng chuyện này với hai process thử còn sót. Giờ quá 10 giây là thoát; job chưa xong vẫn nằm trong hàng đợi bền.
5. **Fanpage nối Chatwoot trước bước 13** cần bấm "Đồng bộ từ Chatwoot" một lần để có page id, nếu không Agentic AI chưa biết phải im ở Trang đó. Chủ nên **tắt bot Messenger của Agentic AI trước khi nối Trang**, vì Agentic AI cập nhật danh sách 2 phút / lần.
6. **Độ giống chữ chỉ là số thô.** Cùng ý mà khác lời thì vẫn bị tính là "khác". Quyết định lên mức 1 dựa vào eval, không dựa vào số này.

## 4. Cách bật

Làm theo đúng thứ tự, sau khi GĐ 1 rồi GĐ 2 lần lượt qua cổng.

1. **Sao lưu DB thật** (`pg_dump -Fc`) vào `~/Backups/taki-omnichat/`.
2. **Diễn tập lại cả 3 migration GĐ 3 trên một bản sao mới**: áp → so schema → gỡ bằng `prisma/rollback/*_down.sql` → áp lại. Bước 2 đã diễn tập migration đầu; hai migration sau (bước 8, 9) chưa diễn tập trên bản sao.
3. **Áp migration theo thứ tự:**
   - `20261208000000_gd3_agent`
   - `20261208100000_gd3_knowledge_source`
   - `20261208200000_gd3_agent_actions`

   Mỗi migration có `down.sql` để gỡ.
4. **Ghép `gd3` vào `main`.** Hot reload sẽ nạp mã mới cho ZL CRM. Agentic AI khởi động lại.
5. **Biến môi trường** (không commit `.env`). Chạy `node scripts/doctor.mjs`; mục 6 phải 0 lỗi.
   - `apps/agent/.env`:
     - `TAKI_CLAUDE_API_KEY`, key đặt giới hạn chi tiêu tháng trên Console;
     - `CHANNEL_BUS_REDIS_URL`;
     - `OPC_INTERNAL_TOKEN` (trùng ZL CRM và Gateway);
     - `CRM_INTERNAL_URL=http://127.0.0.1:3000`.
   - `apps/gateway/.env`: `AGENT_INBOUND_ENABLED=1`.
6. **Chạy eval thật lần đầu:** `pnpm eval:omnichat` trong `apps/agent` (trần 5 USD / lần), rồi commit `eval-lock.json`. Phải đạt ≥ 85%.
7. **Bật bộ AI ở chế độ bóng.** Bật `pnpm omnichat` (`dev-all start` tự bật), rồi vào trang Cài đặt AI: **Bật AI** + **Chạy bóng**. Đây là mặc định, chỉ ghi lại.
8. **Theo dõi 7 ngày ở mục "Chạy bóng & cổng GĐ 4":**
   - thiếu 0, đôi 0, lộ 0, chối AI 0, tự gửi Zalo 0;
   - tiền nằm trong trần;
   - đọc các cặp câu khác nhau.
9. **Tắt "Chạy bóng" để sang mức 0** (AI chỉ soạn nháp, người duyệt). Zalo 1-1:
   - chọn từng nick ở thẻ "Nháp Zalo 1-1: AI nào soạn";
   - nick chưa chọn vẫn dùng AI cũ.
10. **Mức 1:** owner bật tự gửi cho từng ô kênh × ý định an toàn trên **một kênh mới** (chat web hoặc Messenger). Chạy 2 tuần không sự cố thì xét cổng GĐ 4.

**Gỡ khi có sự cố:**
- tắt **Bật AI** trên trang: bộ AI không làm gì nữa, Agentic AI và AI cũ tự chạy lại như trước;
- hoặc dừng `pnpm omnichat`;
- migration gỡ bằng `down.sql`.

## 5. Việc anh làm (không ai làm thay được)

1. **Tạo API key Claude** (Claude Console), đặt giới hạn chi tiêu tháng, rồi dán vào `apps/agent/.env`.
2. **Bảng giá và câu hỏi thường gặp chuẩn:** nhập ở Kho tri thức AI.
3. **Duyệt ~20 mẫu eval** trong `apps/agent/data/…/review.md` (chỉ trên máy).
4. **Chọn ý định được tự gửi** và **ngưỡng đơn hàng** phải chuyển người.
5. Việc còn tồn từ trước:
   - quét QR Zalo (cổng GĐ 1);
   - tạo admin Chatwoot + inbox Website;
   - **đổi key `zcrm_…` và JWT đã lộ**;
   - Meta (Messenger / Instagram).

## 6. Để sau

- **Tắt hẳn** `zalo.sync` và bot Messenger của Agentic AI sau 2 tuần không sự cố ở cổng GĐ 4. Bước 13 mới chỉ làm cho chúng "im đúng chỗ".
- AI trong nhóm Zalo chuyển sang bộ AI chung; mức 2 (tự gửi hoàn toàn).
- pgvector khi kho tri thức lớn; báo cáo chạy bóng tự gửi Telegram mỗi ngày (GĐ 4–5, cùng báo cáo SLA).
- So nháp theo ý (model chấm) nếu số giống chữ gây hiểu sai.
- Sửa 4 test skill có từ trước (`taki-cafe-lai-xe-dao-ly-video`).
