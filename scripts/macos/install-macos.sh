#!/bin/bash
# TAKI Agentic AI — cài trên MacBook từ gói đóng gói sẵn (chạy bằng CAI-DAT-MAC.command). Chạy lại an toàn.
#   --nhe        bỏ qua công cụ video AI (MoneyPrinterTurbo, LivePortrait, Remotion) — cài nhanh hơn ~3 GB
#   --khong-bat  cài xong không tự bật hệ thống (khi máy cũ vẫn đang chạy)
set -uo pipefail

TARGET="$HOME/TAKI-Agentic-AI"
SRC="$(cd "$(dirname "$0")/../.." && pwd)"
LITE=0; NOSTART=0
for a in "$@"; do case "$a" in --nhe) LITE=1 ;; --khong-bat) NOSTART=1 ;; esac; done

c_step() { printf "\n\033[1;36m▶ %s\033[0m\n" "$1"; }
c_ok() { printf "   \033[32m✓\033[0m %s\n" "$1"; }
c_warn() { printf "   \033[33m!\033[0m %s\n" "$1"; WARNS+=("$1"); }
die() { printf "\n\033[31m✗ %s\033[0m\nChi tiết: %s\n" "$1" "$TARGET/install-macos.log"; exit 1; }
WARNS=()

[ "$(uname)" = "Darwin" ] || die "Bộ cài này dành cho macOS."

# 0) Chép gói về ~/TAKI-Agentic-AI (Downloads/Desktop bị macOS chặn với tác vụ chạy nền) ---------------------
if [ "$SRC" != "$TARGET" ]; then
  echo "TAKI Agentic AI — cài đặt trên Mac"
  echo "Chép hệ thống vào $TARGET ..."
  if [ -e "$TARGET" ]; then
    BAK="$TARGET.cu-$(date +%Y%m%d-%H%M%S)"
    launchctl bootout "gui/$(id -u)/vn.taki.agentic" 2>/dev/null
    mv "$TARGET" "$BAK" && echo "  (bản cài cũ được giữ ở $BAK)"
  fi
  mkdir -p "$TARGET"
  rsync -a "$SRC/" "$TARGET/" || die "Không chép được vào $TARGET (ổ đĩa đầy?)"
  exec /bin/bash "$TARGET/scripts/macos/install-macos.sh" "$@"
fi

cd "$TARGET"
exec > >(tee -a "$TARGET/install-macos.log") 2>&1
echo "=== $(date) — cài tại $TARGET ==="
xattr -dr com.apple.quarantine "$TARGET" 2>/dev/null
chmod +x ./*.command scripts/macos/*.sh 2>/dev/null
MIG="$TARGET/_migration"
[ -f "$MIG/manifest.json" ] || die "Thiếu _migration/manifest.json — gói không đầy đủ, hãy đóng gói lại trên máy cũ."

# 1) Kiểm tra máy ---------------------------------------------------------------------------------------------
c_step "Kiểm tra máy"
FREE_GB=$(df -g "$HOME" | awk 'NR==2 {print $4}')
[ "${FREE_GB:-0}" -ge 12 ] || die "Ổ đĩa còn ${FREE_GB} GB — cần ít nhất 12 GB trống."
c_ok "macOS $(sw_vers -productVersion) · $(uname -m) · còn ${FREE_GB} GB trống"
curl -fsS -m 15 -o /dev/null https://registry.npmjs.org/ && c_ok "Có Internet" || die "Không có Internet — cần mạng để tải thư viện trong lúc cài."
echo "   Bộ cài cần quyền quản trị để cài phần mềm nền — nhập mật khẩu đăng nhập Mac nếu được hỏi."
sudo -v || die "Cần mật khẩu quản trị của Mac."
( while true; do sudo -n true; sleep 50; kill -0 "$$" 2>/dev/null || exit; done ) 2>/dev/null &

# 2) Phần mềm nền qua Homebrew ---------------------------------------------------------------------------------
c_step "Phần mềm nền (Homebrew, Node.js 24, PostgreSQL 17, Git, uv, ffmpeg, Google Chrome)"
if ! command -v brew >/dev/null && [ ! -x /opt/homebrew/bin/brew ] && [ ! -x /usr/local/bin/brew ]; then
  echo "   Cài Homebrew (vài phút)..."
  NONINTERACTIVE=1 /bin/bash -c "$(curl -fsSL https://raw.githubusercontent.com/Homebrew/install/HEAD/install.sh)" || die "Cài Homebrew không thành công."
fi
for b in /opt/homebrew/bin/brew /usr/local/bin/brew; do [ -x "$b" ] && eval "$("$b" shellenv)" && break; done
command -v brew >/dev/null || die "Không tìm thấy Homebrew."
c_ok "Homebrew $(brew --version | head -1 | awk '{print $2}')"
export HOMEBREW_NO_AUTO_UPDATE=1 HOMEBREW_NO_INSTALL_CLEANUP=1
for f in node@24 postgresql@17 git uv ffmpeg; do
  brew list --formula "$f" >/dev/null 2>&1 || { echo "   brew install $f ..."; brew install "$f" || die "Không cài được $f"; }
done
NODE_BIN="$(brew --prefix node@24)/bin"
PG_BIN="$(brew --prefix postgresql@17)/bin"
export NPM_CONFIG_PREFIX="$HOME/.npm-global"
export PATH="$NODE_BIN:$NPM_CONFIG_PREFIX/bin:$HOME/.local/bin:$PG_BIN:$PATH"
c_ok "Node.js $(node -v) · PostgreSQL $("$PG_BIN/postgres" --version | awk '{print $3}') · ffmpeg · uv · git"
if [ ! -d "/Applications/Google Chrome.app" ] && [ ! -d "$HOME/Applications/Google Chrome.app" ]; then
  brew install --cask google-chrome || c_warn "Chưa cài được Google Chrome — tải tay tại google.com/chrome rồi chạy lại bộ cài."
fi
[ -d "/Applications/Google Chrome.app" ] || [ -d "$HOME/Applications/Google Chrome.app" ] && c_ok "Google Chrome"

# PATH cho cửa sổ Terminal mới (gõ được claude, codex, pnpm)
PROFILE="$HOME/.zprofile"
if ! grep -q "TAKI Agentic AI" "$PROFILE" 2>/dev/null; then
  {
    echo ""
    echo "# TAKI Agentic AI"
    echo "eval \"\$($(brew --prefix)/bin/brew shellenv)\""
    echo "export NPM_CONFIG_PREFIX=\"\$HOME/.npm-global\""
    echo "export PATH=\"$NODE_BIN:\$HOME/.npm-global/bin:\$HOME/.local/bin:$PG_BIN:\$PATH\""
  } >> "$PROFILE"
fi

# 3) pnpm + Claude Code CLI + Codex CLI -----------------------------------------------------------------------
c_step "pnpm, Claude Code CLI, Codex CLI"
mkdir -p "$NPM_CONFIG_PREFIX"
PNPM_WANT=$(node -p "require('./package.json').packageManager.split('@')[1]")
command -v pnpm >/dev/null || npm install -g "pnpm@$PNPM_WANT" >/dev/null || die "Không cài được pnpm"
c_ok "pnpm $(pnpm -v)"
command -v claude >/dev/null || npm install -g @anthropic-ai/claude-code >/dev/null || c_warn "Chưa cài được Claude Code CLI"
command -v codex >/dev/null || npm install -g @openai/codex >/dev/null || c_warn "Chưa cài được Codex CLI"
CLAUDE_BIN="$(command -v claude || true)"
[ -n "$CLAUDE_BIN" ] && c_ok "Claude Code CLI: $CLAUDE_BIN"
command -v codex >/dev/null && c_ok "Codex CLI"

# Đăng nhập Claude + skill/agent cá nhân mang từ máy cũ (không ghi đè nếu máy này đã có)
if [ -d "$MIG/home/claude" ]; then
  mkdir -p "$HOME/.claude"
  for k in skills agents commands; do
    [ -d "$MIG/home/claude/$k" ] && mkdir -p "$HOME/.claude/$k" && rsync -a --ignore-existing "$MIG/home/claude/$k/" "$HOME/.claude/$k/"
  done
  if [ -f "$MIG/home/claude/.credentials.json" ] && [ ! -f "$HOME/.claude/.credentials.json" ]; then
    cp "$MIG/home/claude/.credentials.json" "$HOME/.claude/.credentials.json" && chmod 600 "$HOME/.claude/.credentials.json"
  fi
  c_ok "Skill/agent cá nhân và đăng nhập Claude từ máy cũ"
fi

# Trí nhớ làm việc của Claude Code cho dự án này (quy tắc, ghi chú đã học) → để Claude trên máy mới làm tiếp đúng ngữ cảnh
if [ -d "$MIG/home/claude-memory" ]; then
  MEMDIR="$HOME/.claude/projects/$(printf '%s' "$TARGET" | sed 's/[^A-Za-z0-9]/-/g')/memory"
  mkdir -p "$MEMDIR" && rsync -a --ignore-existing "$MIG/home/claude-memory/" "$MEMDIR/" && c_ok "Trí nhớ làm việc của Claude (memory)"
fi

# 4) Đổi đường dẫn máy cũ → máy này (database + cấu hình) --------------------------------------------------------
c_step "Chuyển dữ liệu sang đường dẫn của Mac"
OLD_ROOT=$(node -p "require('./_migration/manifest.json').sourceRoot")
node --no-warnings scripts/macos/relocate.mjs "$OLD_ROOT" --claude "$CLAUDE_BIN" || die "Không đổi được đường dẫn trong database"
chmod 600 .env services/zl-crm/backend/.env 2>/dev/null

# 5) Thư viện hệ thống + hậu kỳ video + video AI --------------------------------------------------------------------
c_step "Thư viện hệ thống (pnpm install theo lockfile)$([ $LITE = 1 ] && echo ' — bỏ qua video AI' || echo ' + công cụ video AI, 10-30 phút lần đầu')"
BOOT=(scripts/bootstrap.mjs --no-zlcrm)
[ $LITE = 1 ] && BOOT+=(--no-video-ai)
CI=true node "${BOOT[@]}" || die "Cài thư viện không thành công (thường do mất mạng) — chạy lại CAI-DAT-MAC.command"
c_ok "Thư viện + skill Phòng Marketing"

# 6) ZL-CRM (Zalo) + PostgreSQL riêng cổng 5434 --------------------------------------------------------------------
c_step "ZL-CRM (Zalo) — khôi phục dữ liệu PostgreSQL"
ZL="$TARGET/services/zl-crm"
PGD="$HOME/.taki-zlcrm/pgdata"
if [ -f "$MIG/zlcrm.dump" ] && [ -f "$ZL/backend/.env" ]; then
  mkdir -p "$HOME/.taki-zlcrm" "$ZL/data/files"
  if [ ! -f "$PGD/PG_VERSION" ]; then
    "$PG_BIN/initdb" -D "$PGD" -U postgres -A trust -E UTF8 --locale=C >/dev/null || die "initdb PostgreSQL lỗi"
  fi
  if ! "$PG_BIN/pg_isready" -h 127.0.0.1 -p 5434 -q; then
    rm -f "$PGD/postmaster.pid"
    "$PG_BIN/pg_ctl" -D "$PGD" -l "$HOME/.taki-zlcrm/postgres.log" -o "-p 5434 -c listen_addresses=127.0.0.1" -w -t 60 start >/dev/null || die "Không bật được PostgreSQL (xem ~/.taki-zlcrm/postgres.log)"
  fi
  DBURL=$(grep -E '^DATABASE_URL=' "$ZL/backend/.env" | head -1 | cut -d= -f2- | tr -d '"'"'")
  DBUSER=$(node -e 'const u=new URL(process.argv[1]);console.log(decodeURIComponent(u.username))' "$DBURL")
  DBPASS=$(node -e 'const u=new URL(process.argv[1]);console.log(decodeURIComponent(u.password))' "$DBURL")
  DBNAME=$(node -e 'const u=new URL(process.argv[1]);console.log(u.pathname.slice(1))' "$DBURL")
  PSQL=("$PG_BIN/psql" -h 127.0.0.1 -p 5434 -U postgres -d postgres -v ON_ERROR_STOP=1 -qtA)
  if [ "$("${PSQL[@]}" -c "SELECT 1 FROM pg_roles WHERE rolname='$DBUSER'")" != "1" ]; then
    echo "CREATE ROLE \"$DBUSER\" LOGIN CREATEDB PASSWORD :'pw';" | "${PSQL[@]}" -v pw="$DBPASS" || die "Không tạo được tài khoản PostgreSQL"
  fi
  if [ "$("${PSQL[@]}" -c "SELECT 1 FROM pg_database WHERE datname='$DBNAME'")" != "1" ]; then
    "$PG_BIN/createdb" -h 127.0.0.1 -p 5434 -U postgres -O "$DBUSER" -T template0 -E UTF8 --locale=C "$DBNAME" || die "Không tạo được database $DBNAME"
    "$PG_BIN/pg_restore" -h 127.0.0.1 -p 5434 -U postgres -d "$DBNAME" --no-privileges "$MIG/zlcrm.dump" 2>"$HOME/.taki-zlcrm/restore.log" \
      || echo "   (pg_restore có cảnh báo — xem ~/.taki-zlcrm/restore.log)"
    "${PSQL[@]}" -d "$DBNAME" -c "GRANT ALL ON SCHEMA public TO \"$DBUSER\"" >/dev/null 2>&1
    N=$("$PG_BIN/psql" -h 127.0.0.1 -p 5434 -U postgres -d "$DBNAME" -qtA -c "SELECT count(*) FROM information_schema.tables WHERE table_schema='public'")
    [ "${N:-0}" -gt 0 ] && c_ok "Khôi phục $N bảng dữ liệu Zalo" || c_warn "Database ZL-CRM rỗng sau khi khôi phục — xem ~/.taki-zlcrm/restore.log"
  else
    c_ok "Database $DBNAME đã có — giữ nguyên"
  fi
  for part in backend frontend; do
    (cd "$ZL/$part" && npm ci --no-audit --no-fund --loglevel=error) || c_warn "npm ci ZL-CRM $part lỗi"
  done
  (cd "$ZL/backend" && npx prisma generate >/dev/null) && c_ok "ZL-CRM sẵn sàng (Zalo đăng nhập sẵn theo dữ liệu máy cũ)" || c_warn "prisma generate lỗi"
  "$PG_BIN/pg_ctl" -D "$PGD" -m fast -w stop >/dev/null 2>&1
else
  c_warn "Gói không có dữ liệu ZL-CRM — bỏ qua"
fi

# 7) Phiên đăng nhập Chrome Facebook / Chrome Flow ---------------------------------------------------------------
c_step "Phiên đăng nhập Chrome Facebook + Chrome Flow"
if ls "$MIG/browser"/*.cookies.json >/dev/null 2>&1; then
  pkill -f "user-data-dir=$TARGET/data/" 2>/dev/null
  node scripts/macos/browser-sessions.mjs import "$MIG/browser" || c_warn "Chưa nạp được phiên đăng nhập Chrome"
  for f in "$MIG"/browser/*.source.json; do
    [ -e "$f" ] || continue
    d=$(basename "$f" .source.json)
    n=$([ "$d" = "flow-chrome" ] && echo ".taki-source.json" || echo ".post-ai-source.json")
    mkdir -p "data/$d" && cp "$f" "data/$d/$n"
  done
else
  c_warn "Gói không có phiên Chrome — đăng nhập Facebook/Flow lại trong giao diện"
fi

# 8) Tự chạy nền khi mở máy (LaunchAgent) + nút bật/tắt ------------------------------------------------------------
c_step "Tự chạy nền (lịch đăng bài, trả lời bình luận, đồng bộ Messenger chạy cả khi đóng Terminal)"
PLIST="$HOME/Library/LaunchAgents/vn.taki.agentic.plist"
mkdir -p "$HOME/Library/LaunchAgents"
cat > "$PLIST" <<EOF
<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0">
<dict>
  <key>Label</key><string>vn.taki.agentic</string>
  <key>ProgramArguments</key><array><string>/bin/bash</string><string>$TARGET/scripts/macos/run-taki.sh</string></array>
  <key>WorkingDirectory</key><string>$TARGET</string>
  <key>RunAtLoad</key><true/>
  <key>KeepAlive</key><dict><key>SuccessfulExit</key><false/></dict>
  <key>ThrottleInterval</key><integer>30</integer>
  <key>StandardOutPath</key><string>$TARGET/data/taki-server.log</string>
  <key>StandardErrorPath</key><string>$TARGET/data/taki-server.log</string>
</dict>
</plist>
EOF
c_ok "Đã cài dịch vụ nền vn.taki.agentic"
ln -sf "$TARGET/Bat-TAKI.command" "$HOME/Desktop/Bật TAKI.command" 2>/dev/null
ln -sf "$TARGET/Tat-TAKI.command" "$HOME/Desktop/Tắt TAKI.command" 2>/dev/null
c_ok "Lối tắt \"Bật TAKI\" / \"Tắt TAKI\" ngoài Desktop"

# 9) Kiểm tra mã nguồn -----------------------------------------------------------------------------------------------
c_step "Kiểm tra mã nguồn (typecheck)"
pnpm typecheck >/dev/null 2>&1 && c_ok "typecheck sạch" || c_warn "typecheck báo lỗi — chạy: pnpm typecheck để xem"

# 10) Bật hệ thống ---------------------------------------------------------------------------------------------------
echo ""
printf "\033[1;33m⚠  QUAN TRỌNG: Lịch đăng bài, tự trả lời bình luận/tin nhắn sẽ chạy trên Mac này.\n"
printf "   Nếu máy Windows cũ vẫn đang chạy TAKI, hãy TẮT nó trước — chạy cả hai máy sẽ đăng bài và nhắn khách 2 lần.\033[0m\n"
START=0
if [ $NOSTART = 0 ]; then
  read -r -p "   Máy cũ đã tắt TAKI, bật hệ thống trên Mac ngay? [c/k] " ans </dev/tty
  case "$ans" in c|C|y|Y|co|có) START=1 ;; esac
fi
if [ $START = 1 ]; then
  /bin/bash "$TARGET/Bat-TAKI.command"
else
  launchctl disable "gui/$(id -u)/vn.taki.agentic" 2>/dev/null  # không tự chạy khi đăng nhập lại cho tới khi bấm "Bật TAKI"
  echo "   Chưa bật. Khi sẵn sàng: nhấp đúp \"Bật TAKI\" ngoài Desktop."
fi

echo ""
if [ ${#WARNS[@]} -gt 0 ]; then
  printf "\033[33mCÒN %d MỤC CẦN XEM:\033[0m\n" "${#WARNS[@]}"
  for w in "${WARNS[@]}"; do echo "  • $w"; done
  echo "Chạy lại CAI-DAT-MAC.command sẽ làm tiếp phần còn thiếu."
else
  printf "\033[1;32mCÀI ĐẶT HOÀN TẤT.\033[0m\n"
fi
echo ""
echo "  Giao diện:  http://localhost:5173      ZL-CRM (Zalo): http://localhost:5174"
echo "  Thư mục:    $TARGET"
echo "  Nhật ký:    $TARGET/data/taki-server.log"
echo "  Nếu agent báo chưa đăng nhập Claude: mở Terminal, gõ  claude  rồi /login (1 lần)."
