#!/bin/bash
# Chạy TAKI Agentic AI trên Mac — dịch vụ nền vn.taki.agentic gọi script này (API 8787, giao diện 5173, ZL-CRM 3000/5174, PostgreSQL 5434).
ROOT="$(cd "$(dirname "$0")/../.." && pwd)"
cd "$ROOT" || exit 1
for b in /opt/homebrew/bin/brew /usr/local/bin/brew; do [ -x "$b" ] && eval "$("$b" shellenv)" && break; done
PG_BIN="$(brew --prefix postgresql@17)/bin"
export NPM_CONFIG_PREFIX="$HOME/.npm-global"
export PATH="$(brew --prefix node@24)/bin:$HOME/.npm-global/bin:$HOME/.local/bin:$PG_BIN:$PATH"
export PG_CTL="$PG_BIN/pg_ctl"
export LANG=en_US.UTF-8 LC_ALL=en_US.UTF-8
export NODE_OPTIONS="--max-old-space-size=8192"
# Tiến trình cũ còn giữ cổng (lần chạy trước bị ngắt giữa chừng)
for p in 8787 5173 3000 5174; do lsof -ti "tcp:$p" -sTCP:LISTEN 2>/dev/null | xargs kill 2>/dev/null; done
echo "=== $(date '+%F %T') khởi động TAKI Agentic AI ==="
# caffeinate -i: máy không tự ngủ khi đang rảnh, để lịch đăng bài / trả lời tin nhắn chạy đúng giờ (gập máy vẫn ngủ)
exec caffeinate -i pnpm dev
