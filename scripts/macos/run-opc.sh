#!/bin/bash
# Chạy hệ thống TAKI OmniChat từ monorepo opc (thay ~/TAKI-Agentic-AI/scripts/macos/run-taki.sh).
#   Chatwoot ẩn 3100 + Redis bus 6380 (Docker) · Channel Gateway 3210
#   Agentic AI 8787/5173 + ZL CRM 3000/5174 (PostgreSQL 5434)
# Dừng: Ctrl+C ở cửa sổ đang chạy. Lùi về bản cũ: dừng script này rồi chạy run-taki.sh của ~/TAKI-Agentic-AI.
ROOT="$(cd "$(dirname "$0")/../.." && pwd)"
cd "$ROOT" || exit 1
for b in /opt/homebrew/bin/brew /usr/local/bin/brew; do [ -x "$b" ] && eval "$("$b" shellenv)" && break; done
PG_BIN="$(brew --prefix postgresql@17)/bin"
export NPM_CONFIG_PREFIX="$HOME/.npm-global"
# /usr/local/bin + Docker.app: lệnh docker (launchd không có sẵn trong PATH)
export PATH="$(brew --prefix node@24)/bin:$HOME/.npm-global/bin:$HOME/.local/bin:$PG_BIN:/usr/local/bin:/Applications/Docker.app/Contents/Resources/bin:$PATH"
export PG_CTL="$PG_BIN/pg_ctl"
export LANG=en_US.UTF-8 LC_ALL=en_US.UTF-8
export NODE_OPTIONS="--max-old-space-size=8192"
# Tiến trình cũ còn giữ cổng (lần chạy trước bị ngắt giữa chừng)
for p in 8787 5173 3000 5174 3210; do lsof -ti "tcp:$p" -sTCP:LISTEN 2>/dev/null | xargs kill 2>/dev/null; done
echo "=== $(date '+%F %T') khởi động TAKI OmniChat (opc) ==="
# caffeinate -i: máy không tự ngủ khi rảnh (lịch đăng bài / trả lời tin chạy đúng giờ)
exec caffeinate -i node scripts/dev-all.mjs start
