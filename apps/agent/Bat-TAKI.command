#!/bin/bash
# Bật TAKI Agentic AI trên Mac (chạy nền, tự bật lại khi mở máy) rồi mở giao diện.
PLIST="$HOME/Library/LaunchAgents/vn.taki.agentic.plist"
[ -f "$PLIST" ] || { echo "Chưa cài — nhấp đúp CAI-DAT-MAC.command trước."; read -r -p "Enter để đóng"; exit 1; }
launchctl enable "gui/$(id -u)/vn.taki.agentic"
launchctl bootout "gui/$(id -u)/vn.taki.agentic" 2>/dev/null
launchctl bootstrap "gui/$(id -u)" "$PLIST" || { echo "Không bật được dịch vụ nền."; exit 1; }
echo "Đang khởi động TAKI Agentic AI..."
for _ in $(seq 1 120); do
  if curl -fsS -m 2 -o /dev/null http://127.0.0.1:8787/v1/platforms && curl -fsS -m 2 -o /dev/null http://127.0.0.1:5173/; then
    open "http://localhost:5173"
    echo "Đã chạy: http://localhost:5173 (đóng cửa sổ này cũng được, hệ thống vẫn chạy nền)."
    exit 0
  fi
  sleep 1
done
echo "Chưa lên sau 2 phút — xem nhật ký: $HOME/TAKI-Agentic-AI/data/taki-server.log"
exit 1
