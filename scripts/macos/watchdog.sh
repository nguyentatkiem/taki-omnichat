#!/bin/bash
# Canh chừng TAKI: API (8787) chết mà dịch vụ vẫn đang bật -> khởi động lại. Bấm "Tắt TAKI" thì không can thiệp.
S="gui/$(id -u)/vn.taki.agentic"
launchctl print "$S" >/dev/null 2>&1 || exit 0
launchctl print-disabled "gui/$(id -u)" 2>/dev/null | grep -q '"vn.taki.agentic" => disabled' && exit 0
ok() { curl -fsS -m 5 -o /dev/null http://127.0.0.1:8787/v1/platforms; }
ok && exit 0
sleep 45; ok && exit 0   # đang khởi động thì chờ
echo "$(date '+%F %T') API 8787 không phản hồi -> khởi động lại TAKI"
launchctl kickstart -k "$S"
