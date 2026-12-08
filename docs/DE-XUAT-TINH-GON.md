# Đề xuất tinh gọn TAKI OmniChat — 08/12/2026

Mục tiêu Sếp chốt: **một phần mềm gom chat mọi kênh về một nơi, dùng chung một não AI**. Chỉ giữ 5 khối: **Chat · Flow · Não · AI Agent chat · CRM nhỏ**. Giao diện theo 12 ảnh ở `docs/design/ui/`.

## 1. Hiện trạng đo được

| Khối | Dòng mã | Ghi chú |
|---|---|---|
| `apps/crm` (ZL CRM) frontend | 79.364 | 54 đường dẫn trang, 10 mục menu trên cùng |
| `apps/crm` backend | 56.678 | 22 module |
| `apps/agent` (TAKI Agentic AI) | 112.825 | ads, SEO, video, email, reel, 39 trang, 91 skill (81 MB) |
| Não AI chat khách thật sự dùng (`packages/omnichat` + `llm-gateway`) | 8.912 | chỉ cần Claude API + channel-sdk + skill `taki-dna` |
| Phần mới (`gateway`, `channel-sdk`, adapter) | nhỏ | 167/167 test xanh |

Nhánh mới nhất: `gd3` (đã gồm GĐ2). `main` mới tới GĐ1.

## 2. Giữ lại

| Khối | Giữ |
|---|---|
| Chat | `modules/chat`, `channels`, `zalo`, `apps/gateway`, `packages/channel-sdk`, `packages/adapters/*`, `infra/chatwoot` |
| Flow | `modules/automation` (kịch bản, chuỗi tin, gửi hàng loạt) |
| Não | `modules/knowledge`, `packages/omnichat`, phần `claude-api` của `llm-gateway`, skill `taki-dna` |
| AI Agent chat | worker omnichat, guardrail, handoff, AgentRun, Cài đặt AI, eval omnichat |
| CRM nhỏ | `contacts` (hồ sơ, tag, trạng thái, điểm), lịch hẹn, báo cáo |

## 3. Đề xuất xoá (sau khi Sếp duyệt, làm trên nhánh riêng, test phải xanh)

**apps/agent:** bỏ toàn bộ nền marketing: `orchestrator` (201 file), `connectors`, `email`, `reel`, `jev`, `rule-engine`, `agents`, `apps/web` (39 trang ads/SEO/video), `apps/mcp-server`, `tools/`, 90 skill video/marketing, các file `.bat/.command`. Chuyển `packages/omnichat` + `claude-api` ra `apps/brain`.
→ Hệ thống Agentic AI đang chạy thật ở `~/TAKI-Agentic-AI` **không bị ảnh hưởng** (thư mục khác).

**apps/crm frontend:** Bạn bè, Nhóm, Bài nhóm, Chào hàng, KH đình trệ (gộp thành bộ lọc), Dashboard (thay bằng Báo cáo), Analytics trùng Báo cáo, Chế độ riêng tư, phân quyền phòng ban/nhóm quyền (giữ 3 vai trò), trang API dev, Tích hợp, Nhãn Zalo, heatmap tương tác, cột lọc trái 12 nhóm, ô "Defer".

**apps/crm backend:** `campaign`, `engagement`, `privacy`, `dashboard`, `analytics` (gộp vào báo cáo), trợ lý Telegram trong `ai/telegram`, AI nháp cũ trong `ai/auto-reply` (gộp về một não omnichat). `agent-bridge` kiểm từng chỗ trước khi xoá vì GĐ3 nối qua đây.

## 4. Còn thiếu so với 12 ảnh

| Ảnh | Thiếu |
|---|---|
| Khung chung | Vẫn logo/tên "ZaloCRM"; menu trên 10 mục thay vì thanh icon trái 6 mục; chưa nạp phông Be Vietnam Pro |
| B1–B4 | Có 3 tab, thanh nháp, ngăn "Vì sao AI trả lời", nhưng bố cục còn rối; cột Khách 360 chưa gọn như ảnh |
| B2 | Chưa có chế độ tối theo bảng màu mới |
| B5 | Có trang Cài đặt AI; thiếu thanh trượt ngưỡng tự tin, vòng "Chất lượng AI tuần này" |
| B6 | WhatsApp, TikTok Shop, Shopee, Zalo OA chưa có adapter (GĐ4) |
| B7 | PWA chưa có thanh dưới 4 mục + hồ sơ khách trượt lên |
| B8 | Đang dùng widget Chatwoot, chưa có widget mang nhãn TAKI có nút gợi ý nhanh |
| B9 | Trang Báo cáo theo ảnh chưa làm (GĐ5) |
| Vận hành | Chưa có `TAKI_CLAUDE_API_KEY` → AI chưa chạy thật lần nào; eval ≥85% chưa chạy; Zalo chưa quét QR; Chatwoot chưa có admin; Meta chưa duyệt; key `zcrm_…`/JWT đã lộ chưa đổi; giấy phép ZL CRM (Apache hay AGPL) chưa rõ |

## 5. Lộ trình đề xuất

1. **Lô 1 – Tinh gọn:** xoá theo mục 3 trên nhánh `tinh-gon` tách từ `gd3`.
2. **Lô 2 – Khung giao diện mới:** thanh icon trái 6 mục (Chat, Khách hàng, Flow, Báo cáo, Cài đặt AI, Kênh), tên TAKI OmniChat, Be Vietnam Pro, sáng/tối; màn chat 3 cột đúng B1–B4.
3. **Lô 3 – Não + Cài đặt AI + Kênh:** B5, B6, kho tri thức một chỗ.
4. **Lô 4 – PWA, widget, báo cáo:** B7, B8, B9.
5. **Lô 5 – Bật thật:** key Claude, eval, chạy bóng 7 ngày, rồi mức 0 → 1.
