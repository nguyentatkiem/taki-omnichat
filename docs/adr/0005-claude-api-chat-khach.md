# ADR 0005 — Gọi Claude API cho bộ AI chat khách

- Trạng thái: **Chấp nhận** (GĐ 3 bước 3, 08/12/2026). Theo quyết định 2 của `docs/plans/GD3.md`.
- Code: `apps/agent/packages/llm-gateway/src/claude-api.ts`, `claude-pricing.ts`, `pii-mask.ts` (import `@dotaka/llm-gateway/claude-api`).
- SDK chính thức `@anthropic-ai/sdk` ~1.17.0. Bản 1.18.0 ra chưa đủ 1 ngày nên pnpm chặn theo `minimumReleaseAge`; không thêm ngoại lệ.

## 1. Tách khỏi đường CLI của Agentic AI

Agentic AI gọi model qua Claude CLI (gói đăng ký) và **cố tình xoá `ANTHROPIC_API_KEY`** để không bao giờ tính tiền API.
Chat khách 24/7 thì phải qua API. Hai đường để riêng:
- Key riêng **`TAKI_CLAUDE_API_KEY`**. Không dùng `ANTHROPIC_API_KEY`: đặt biến đó thì Claude CLI của các agent nội bộ cũng chuyển sang tính tiền API.
- SDK được chốt địa chỉ (`https://api.anthropic.com`, hoặc `TAKI_CLAUDE_BASE_URL`) và **không đọc** `ANTHROPIC_BASE_URL` / `ANTHROPIC_AUTH_TOKEN` của máy. Máy chạy Claude Code có đặt các biến này; process bộ AI mà thừa hưởng thì tin khách đi sai chỗ.
- `index.ts` của `llm-gateway` **không nạp** module này. Agentic AI đang chạy không đổi gì, kể cả khi chưa cài SDK.

## 2. Model và dự phòng

| Việc | Model | Ghi chú |
|---|---|---|
| Phân loại ý định | `claude-haiku-5-5`, effort `low` | Trả JSON theo schema (`output_config.format`). Hết giờ chờ sau 20 giây |
| Soạn trả lời | `claude-opus-5-5`, effort `low` | `fallbacks: "default"` (beta `server-side-fallback-2026-07-01`): model từ chối thì server tự chạy lại trên model Anthropic khuyên dùng. Hết giờ chờ sau 60 giây |
| Lỗi mạng, hết giờ, 408, 429, 5xx, 529 | `claude-sonnet-5-5` | SDK thử lại 1 lần trên cùng model rồi đổi sang Sonnet **một lần**. Vẫn lỗi thì trả `error` (`retryable`) để bộ AI chuyển người |
| 400 / 401 / 403 / 404 | — | Lỗi cấu hình, không đổi model |

Kết quả luôn là một object, không ném lỗi:
- `ok: true` kèm `text` (và `json` cho lượt phân loại).
- `ok: false` kèm `reason`: `no_key` · `budget` · `refusal` · `max_tokens` (bị cắt: không gửi nửa câu) · `bad_output` · `bad_input` · `error`.

`stop_reason` được kiểm **trước** khi đọc nội dung.

## 3. Cache, che dữ liệu, tiền

- **Cache:**
  - Phần hệ thống cố định (`cachedSystem`: DNA, skill, bảng giá, tri thức) có điểm cache ở khối cuối, TTL **1 giờ**. Tin khách rải rác khoảng 80 lượt/ngày nên TTL 5 phút sẽ ghi lại cache gần như mỗi lượt.
  - Phần đổi theo lượt (`dynamicSystem`) nằm **sau** điểm cache.
  - Không được chèn giờ hay id vào phần cố định: đổi một ký tự là mất cache.
- **Che dữ liệu** (`maskPii`): áp cho tin hội thoại và phần động, ngay trước khi gửi.
  - SĐT dùng chung `maskPhonesInText` của `@dotaka/shared`, ví dụ `0912***678`.
  - Email → `[email]`.
  - Số tài khoản (có chữ "stk", "số tài khoản"… đứng trước) và số thẻ 13–19 chữ số → `[số tài khoản]`.
  - OTP (có chữ "otp", "mã xác nhận"… đứng trước) → `[mã OTP]`.
  - Giá tiền và ngày giữ nguyên.
  - Kết quả trả về số mục đã che, để ghi `guardrailHits`.
  - Phần cố định của TAKI (hotline, bảng giá) không bị che.
- **Tiền:**
  - Tính theo `usage.iterations` khi có, gồm cả lượt bị từ chối rồi chạy lại trên model dự phòng. Mỗi lượt tính theo giá model của lượt đó.
  - Ghi cache 5 phút và 1 giờ tính giá riêng.
  - Model lạ tính theo giá đắt và gắn `priceKnown: false`.
  - Kết quả ghi vào `AgentRun.costUsd` (bước 2).
- **Trần ngày** (`DailyBudget`):
  - Ngày tính theo giờ Việt Nam.
  - Đọc tiền đã tiêu hôm nay từ DB một lần mỗi ngày, rồi cộng dồn trong process.
  - Mỗi lượt giữ chỗ trước (0,08 USD cho trả lời, 0,002 USD cho phân loại) để nhiều lượt song song không vượt trần.
  - Vượt trần → `budget`, không gọi model. Trần ≤ 0 → không gọi.
- Id hội thoại gửi Anthropic (`metadata.user_id`) đã được **băm**.
- Không ghi log nội dung tin hay key.

## 4. Kiểm tra

- 33 test với client giả, không tốn tiền: dựng yêu cầu, che dữ liệu, dự phòng khi từ chối và khi quá tải, giá, trần ngày, qua ngày.
- Một test chạy **SDK thật** với máy chủ giả trên 127.0.0.1. Nó kiểm header beta, key nằm ở `Authorization`, body có `fallbacks` và không lộ key hay SĐT.
- Gọi Claude thật: chờ anh tạo `TAKI_CLAUDE_API_KEY` (bước 12–14 có chạy thử trên tin giả).

## 5. Để các bước sau

- Bước 4 (worker): dùng `ClaudeChatApi`. `DailyBudget.loadSpentToday` đọc tổng `costUsd` hôm nay qua API nội bộ ZL CRM. `capUsd` lấy từ `policy.dailyBudgetUsd` của ngữ cảnh.
- Bước 5 (lớp kiểm tra): ghi `maskPii` vào `guardrailHits` (`rule: "pii_mask", action: "rewrite"`).
- Khi gộp `gd3` vào main: chạy `pnpm install` trong `apps/agent` để có SDK.
