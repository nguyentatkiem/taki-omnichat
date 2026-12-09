# TAKI OmniChat (monorepo `opc`)

Gom chat mọi nền tảng (Zalo, Messenger, Instagram, WhatsApp, Telegram, email, chat web, sàn TMĐT) về **một màn hình chat** — AI Agent hỗ trợ trả lời.

| Thư mục | Là gì | Nguồn |
|---|---|---|
| `apps/crm` | ZL CRM — màn hình chat trung tâm + Zalo | subtree từ `~/ZL-CRM` (nhánh `merge/taki-patches`) |
| `apps/brain` | **Não AI chung**: đọc tin khách mọi kênh từ bus, soạn nháp / tự gửi / chuyển người, Trợ lý AI cho nhân viên | tách từ `packages/omnichat` của TAKI Agentic AI (08/12/2026) |
| `apps/gateway` | Channel Gateway: chuẩn hoá mọi kênh về một dạng tin, hàng đợi bền | mới |
| `infra/chatwoot` | Chatwoot chạy ẩn (cổng kênh Meta/WhatsApp/Telegram/email/widget) | image chính thức v4.20.3 |
| `docs/` | ADR, kế hoạch từng giai đoạn, hồ sơ nền tảng, giấy phép | |
| `prompts/` | Master prompt đặc tả + thiết kế giao diện | |
| `scripts/` | `doctor.mjs` (kiểm tra máy), `dev-all.mjs` (bật/tắt cả hệ thống) | |

Bắt đầu: `node scripts/doctor.mjs` → xem `docs/plans/GD0.md`.

> Hệ thống đang chạy thật (`zalo.takiuni.com`) vẫn chạy từ `~/TAKI-Agentic-AI/services/zl-crm` cho tới khi chuyển hẳn sang repo này (sau GĐ 0).
