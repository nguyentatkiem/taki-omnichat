# Hướng dẫn vận hành cho AI Agent (Antigravity / Cursor / Claude Code)

## Lưu ý quan trọng khi chạy `pnpm dev` trên Windows (Antigravity IDE)
- Trên **macOS / Linux**: AI chạy `pnpm dev` qua tool dòng lệnh thì các cửa sổ trình duyệt (`Chrome Flow`, `Chrome Facebook #1..N`) vẫn hiện bình thường trên màn hình người dùng.
- Trên **Windows (Antigravity IDE)**: Công cụ `run_command` của AI chạy bên trong một Windows Desktop ảo ẩn (`exebox-*`). Do đặc tả của Windows Kernel, bất kỳ tiến trình GUI nào (`chrome.exe` cho `Chrome Flow` hoặc `Chrome Facebook #1..N`) được spawn từ server `pnpm dev` chạy trong `exebox-*` đều sẽ nằm trong màn hình ẩn `exebox-*` và **không hiển thị trên màn hình thật (`WinSta0\Default`) của người dùng**.
- Vì vậy, khi người dùng trên Windows nhờ AI *"cập nhật bản mới nhất và chạy localhost"*:
  1. AI thực hiện `git pull`, `pnpm install`, `pnpm typecheck` đầy đủ.
  2. Nếu người dùng cần bấm nút mở cửa sổ **Chrome Facebook** hoặc **Chrome Flow** trên giao diện Web để đăng nhập lần đầu, AI cần giải phóng cổng `8787`/`5173` trong `exebox` và nhắc người dùng nhấp đúp **`start-taki.cmd`** (hoặc **`chay-he-thong.bat`**, hoặc gõ `pnpm dev` trong khung Terminal `Ctrl + ~` của họ) để Server chạy trên màn hình chính.
  3. Một khi người dùng đã đăng nhập Facebook xong (lưu trong `data/fb-chrome*`), các tác vụ chạy ngầm (đăng bài tự động, rep comment, đồng bộ Messenger) đều chạy tự động.

