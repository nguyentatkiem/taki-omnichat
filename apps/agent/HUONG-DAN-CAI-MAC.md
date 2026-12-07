# TAKI Agentic AI — Cài trên MacBook

Gói này là **toàn bộ hệ thống đang chạy trên máy cũ**, mang sang Mac dùng tiếp ngay:

- Database chính: doanh nghiệp, DNA, kênh, bài, agent, skill, kịch bản, lead, hội thoại, quảng cáo…
- **Kết nối**: Meta (Fanpage/Ads), Google Ads, Resend (email), WordPress, ZL-CRM. Token được mã hóa bằng khóa trong `.env` đi kèm nên dùng được luôn.
- **Kế hoạch đang chạy**: lịch (`schedule`), automation, rule, hàng đợi tác vụ, bài chờ đăng. Mọi thứ chạy tiếp từ đúng chỗ đang dừng.
- ZL-CRM (Zalo): toàn bộ dữ liệu PostgreSQL, nick Zalo đã đăng nhập và tệp đính kèm.
- Phiên đăng nhập **Chrome Facebook #1..N** và **Chrome Flow**: cookie được xuất ra rồi nạp lại trên Mac.
- Brain, creative, uploads, chat-media, hồ sơ Codex (ChatGPT), skill cá nhân và đăng nhập Claude.
- Mã và trọng số video AI (LivePortrait, MoneyPrinterTurbo).

> ⚠️ File này chứa khóa và token đăng nhập. Hãy giữ kín: không gửi qua nhóm chat, không để trên ổ chia sẻ.

## Cài đặt (1 lần, khoảng 15–40 phút)

1. Chép file `.zip` sang Mac (AirDrop/USB), nhấp đúp để giải nén.
2. Trong thư mục `TAKI-Agentic-AI`, **chuột phải `CAI-DAT-MAC.command` → Mở → Mở**. Lần đầu macOS chặn file tải về, nên phải dùng chuột phải thay vì nhấp đúp.
3. Nhập mật khẩu đăng nhập Mac khi được hỏi. Mật khẩu này dùng để cài Homebrew, Node.js, PostgreSQL và Chrome.
4. Cuối quá trình, bộ cài hỏi *"Máy cũ đã tắt TAKI, bật hệ thống trên Mac ngay?"*. Chỉ trả lời `c` khi **máy Windows đã tắt TAKI**. Nếu hai máy cùng chạy, bài sẽ bị đăng 2 lần và khách bị nhắn 2 lần.

Bộ cài tự làm các việc sau:

- Chép hệ thống về `~/TAKI-Agentic-AI`.
- Cài phần mềm nền: Homebrew, Node 24, PostgreSQL 17, git, uv, ffmpeg, Chrome, pnpm, Claude Code CLI và Codex CLI.
- Dựng lại thư viện cho macOS theo lockfile, nên đúng phiên bản đang chạy.
- Đổi đường dẫn Windows trong database sang đường dẫn của Mac.
- Khôi phục PostgreSQL của Zalo và nạp phiên đăng nhập Chrome.
- Cài dịch vụ chạy nền. Hệ thống tự bật khi mở máy, nên lịch đăng bài vẫn chạy khi bạn đóng Terminal.

Cần Internet trong lúc cài. Nếu bị lỗi giữa chừng, chạy lại `CAI-DAT-MAC.command`: bước nào đã xong sẽ được bỏ qua.
Muốn cài nhanh, không cần công cụ video AI: mở Terminal và gõ `bash ~/TAKI-Agentic-AI/scripts/macos/install-macos.sh --nhe`.

## Dùng hằng ngày

| Việc | Cách làm |
| --- | --- |
| Bật hệ thống | Nhấp đúp **Bật TAKI** ngoài Desktop. Trình duyệt tự mở http://localhost:5173 |
| Tắt hệ thống (dừng mọi lịch tự động) | Nhấp đúp **Tắt TAKI** |
| Giao diện | http://localhost:5173 |
| ZL-CRM (Zalo) | http://localhost:5174 |
| Nhật ký | `~/TAKI-Agentic-AI/data/taki-server.log` |

Lịch đăng bài chỉ chạy khi Mac **thức**. Khi hệ thống chạy, máy không tự ngủ lúc rảnh. Nhưng nếu gập nắp, máy vẫn ngủ. Muốn chạy 24/7 thì để Mac mở nắp và cắm sạc.

## Kiểm tra sau khi cài (5 phút)

1. **Kết nối AI**: nếu agent báo chưa đăng nhập Claude, mở Terminal, gõ `claude` rồi `/login`. Đăng nhập Claude trên Mac lưu trong Keychain, nên có thể phải đăng nhập lại 1 lần.
2. **Kênh đăng → Chrome Facebook #1..N**: bấm mở. Facebook thường đã đăng nhập sẵn. Nếu Facebook hỏi xác minh thiết bị mới, xác nhận 1 lần.
3. **Sản xuất video Flow**: mở Chrome Flow. Nếu Google yêu cầu, đăng nhập lại 1 lần.
4. **Kết nối**: trạng thái Meta/Google Ads/Resend/WordPress/ZL-CRM phải hiện "active".

## Khi có lỗi

- Nhật ký cài: `~/TAKI-Agentic-AI/install-macos.log`.
- Cổng 5173/8787/3000/5174/5433 bị chương trình khác chiếm: tắt chương trình đó rồi bấm Bật TAKI.
- macOS báo "không thể mở vì nhà phát triển không xác định": chuột phải → Mở. Hoặc vào System Settings → Privacy & Security → Open Anyway.
- Đăng nhập Codex/Claude bị đăng xuất trên một máy: do hai máy dùng chung 1 phiên. Đăng nhập lại trên máy đang dùng.
