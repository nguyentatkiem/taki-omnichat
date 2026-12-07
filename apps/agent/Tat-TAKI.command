#!/bin/bash
# Tắt TAKI Agentic AI trên Mac (dừng lịch đăng bài / tự trả lời) và không tự bật lại khi mở máy cho tới khi bấm "Bật TAKI".
ROOT="$(cd "$(dirname "$(readlink "$0" || echo "$0")")" && pwd)"
launchctl bootout "gui/$(id -u)/vn.taki.agentic" 2>/dev/null
launchctl disable "gui/$(id -u)/vn.taki.agentic"
for p in 8787 5173 3000 5174; do lsof -ti "tcp:$p" -sTCP:LISTEN 2>/dev/null | xargs kill 2>/dev/null; done
for b in /opt/homebrew/bin/brew /usr/local/bin/brew; do [ -x "$b" ] && eval "$("$b" shellenv)" && break; done
PGD="$HOME/.taki-zlcrm/pgdata"
[ -f "$PGD/PG_VERSION" ] && "$(brew --prefix postgresql@17)/bin/pg_ctl" -D "$PGD" -m fast -w stop >/dev/null 2>&1
pkill -f "user-data-dir=$ROOT/data/" 2>/dev/null
echo "Đã tắt TAKI Agentic AI."
