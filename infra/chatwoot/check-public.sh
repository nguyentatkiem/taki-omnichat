#!/usr/bin/env bash
# Kiểm chat.takiuni.com chỉ mở đúng đường dẫn công khai (GĐ2 bước 11). Không gửi tin, không cần đăng nhập.
#   ./check-public.sh                                  → kiểm https://chat.takiuni.com qua internet
#   ./check-public.sh http://127.0.0.1:8099 chat.takiuni.com   → kiểm Caddy trên máy (gửi kèm Host)
#   CURL_EXTRA="--resolve chat.takiuni.com:443:<ip>" ./check-public.sh   → DNS máy chưa cập nhật
set -u
BASE="${1:-https://chat.takiuni.com}"
HOST="${2:-}"
fail=0
req() { # method path → "<mã HTTP> <blocked?>"
  local args=(-s -o /dev/null -D - -X "$1" --max-time 15)
  [ -n "$HOST" ] && args+=(-H "Host: $HOST")
  # shellcheck disable=SC2206
  [ -n "${CURL_EXTRA:-}" ] && args+=($CURL_EXTRA)
  [ "$1" = POST ] && args+=(-H 'content-type: application/json' --data '{}')
  [ "$1" = PUT ] && args+=(--data 'x')
  curl "${args[@]}" "$BASE$2" | awk 'NR==1{code=$2} tolower($1)=="x-opc-blocked:"{b=1} END{print (code?code:"000"), (code?(b?"blocked":"open"):"error")}'
}
expect() { # open|blocked method path
  local got; got=$(req "$2" "$3")
  if [ "${got#* }" = "$1" ]; then printf '  ✓ %-7s %-6s %-48s %s\n' "$1" "$2" "$3" "${got% *}"
  else printf '  ✗ MUỐN %-7s %-6s %-43s nhận %s\n' "$1" "$2" "$3" "$got"; fail=1; fi
}
echo "Kiểm $BASE ${HOST:+(Host: $HOST)}"
echo "Phải MỞ (khách / Meta):"
expect open GET  /packs/js/sdk.js
expect open GET  '/widget?website_token=kiem-tra'
expect open POST '/api/v1/widget/config?website_token=kiem-tra'
expect open GET  /cable
expect open GET  '/bot?hub.mode=subscribe'
expect open GET  '/webhooks/instagram?hub.mode=subscribe'
expect open GET  /instagram/callback
expect open GET  /rails/active_storage/blobs/redirect/x/y.png
expect open POST /opc-hooks/chatwoot
echo "Phải CHẶN (quản trị / nội bộ):"
expect blocked GET  /
expect blocked GET  /app/login
expect blocked GET  /installation/onboarding
expect blocked POST /installation/onboarding
expect blocked POST /auth/sign_in
expect blocked GET  /api
expect blocked GET  /api/v1/accounts/1/inboxes
expect blocked GET  /api/v1/profile
expect blocked GET  /platform/api/v1/users/1
expect blocked GET  /super_admin
expect blocked GET  /monitoring/sidekiq
expect blocked GET  /hc/x
expect blocked POST /public/api/v1/inboxes/x/contacts
expect blocked POST /rails/active_storage/direct_uploads
expect blocked GET  /opc-hooks/chatwoot
expect blocked POST /hooks/chatwoot
expect blocked GET  /health
[ $fail = 0 ] && echo "ĐẠT" || echo "CÓ LỖI — xem dòng ✗"
exit $fail
