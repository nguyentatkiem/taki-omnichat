#!/bin/bash
# Nhấp đúp để cài TAKI Agentic AI trên MacBook (lần đầu: chuột phải → Mở). Chạy lại an toàn.
cd "$(dirname "$0")" || exit 1
/bin/bash scripts/macos/install-macos.sh "$@"
echo ""
read -r -p "Nhấn Enter để đóng cửa sổ này." _
