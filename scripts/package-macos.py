#!/usr/bin/env python3
"""Đóng gói TAKI Agentic AI (đang chạy trên máy này) thành MỘT file zip để cài trên MacBook.

  python scripts/package-macos.py [--out D:\\TAKI-Release] [--pg-home "C:\\Program Files\\PostgreSQL\\17"] [--no-browser]

Gói gồm: mã nguồn + .git (đúng bản đang chạy, kể cả thay đổi chưa commit), database chính (chụp nhất quán) với toàn bộ
doanh nghiệp/DNA/kênh/kết nối (token mã hóa, khóa trong .env)/lịch chạy/hàng đợi/automation, data/ (brain, creative, uploads,
chat-media, hồ sơ Codex), ZL-CRM (code + bản dump PostgreSQL + tệp đính kèm), phiên đăng nhập Chrome Facebook/Flow (cookie xuất qua
DevTools), skill + đăng nhập Claude của máy này, mã + trọng số video AI. Máy Mac chạy CAI-DAT-MAC.command để dựng lại thư viện
cho macOS, khôi phục PostgreSQL, nạp cookie, đổi đường dẫn và cài dịch vụ chạy nền.
Không gói: node_modules / Python .venv (gắn hệ điều hành — bộ cài Mac dựng lại theo lockfile), thư mục hồ sơ Chrome (thay bằng cookie).
"""
import argparse
import hashlib
import json
import os
import re
import shutil
import socket
import sqlite3
import stat
import subprocess
import sys
import tempfile
import time
import zipfile
from datetime import datetime
from pathlib import Path
from urllib.parse import unquote, urlparse

ROOT = Path(__file__).resolve().parent.parent
TOP = "TAKI-Agentic-AI"
PG_PORT = 5433

EXCLUDE_PATHS = {
    "data/flow-chrome", "data/bin",
    "data/ai-connections-qa", "data/chat-qa", "data/qa-tools", "data/takeover-qa", "data/ui-qa",
    "data/dotaka.db", "data/dotaka.db-shm", "data/dotaka.db-wal",
    "services/zl-crm/data/pgdata", "runtime", "install.log", "_migration",
}
EXCLUDE_DIR_NAMES = {"node_modules", ".venv", "__pycache__", ".pytest_cache", ".mypy_cache"}
EXCLUDE_FILE_SUFFIX = (".log", ".pyc", ".tsbuildinfo")
EXCLUDE_FILE_NAMES = {"Thumbs.db", "desktop.ini", "postmaster.pid", "index.lock"}
STORED_SUFFIX = (".mp4", ".mov", ".png", ".jpg", ".jpeg", ".webp", ".gif", ".zip", ".gz", ".whl", ".mp3", ".woff2", ".7z", ".onnx", ".pth", ".safetensors", ".task")
WIN_LONG = chr(92) * 2 + "?" + chr(92)
EXEC_SUFFIX = (".sh", ".command")


def excluded(rel: str, is_dir: bool) -> bool:
    if rel in EXCLUDE_PATHS:
        return True
    parts = rel.split("/")
    name = parts[-1]
    if is_dir:
        if name in EXCLUDE_DIR_NAMES:
            return True
        if len(parts) == 2 and parts[0] == "data" and name.startswith("fb-chrome"):
            return True  # hồ sơ Chrome Facebook: cookie mã hóa theo máy → mang bằng cookie xuất qua DevTools
        if parts[:2] == ["data", "ai-accounts"] and len(parts) == 4 and name in {"tmp", "cache", "log"}:
            return True  # tệp tạm của hồ sơ Codex; giữ auth.json, state, skills, plugins
        return name == "dist"
    if parts[:2] == ["data", "ai-accounts"] and name.startswith("taki-") and name.endswith(".config.toml"):
        return True  # cấu hình tạm của từng lượt chạy Codex
    return name in EXCLUDE_FILE_NAMES or name.endswith(EXCLUDE_FILE_SUFFIX)


def port_open(port: int) -> bool:
    with socket.socket() as s:
        s.settimeout(1.5)
        return s.connect_ex(("127.0.0.1", port)) == 0


def crlf_tracked() -> set[str]:
    """Tệp git lưu LF nhưng thư mục làm việc là CRLF (core.autocrlf trên Windows) → trả về LF cho Mac."""
    out = subprocess.run(["git", "ls-files", "--eol", "-z"], cwd=ROOT, capture_output=True).stdout.decode("utf-8", "replace")
    res = set()
    for rec in out.split("\0"):
        if "\t" not in rec:
            continue
        meta, path = rec.split("\t", 1)
        f = meta.split()
        if len(f) >= 2 and f[0] in ("i/lf", "i/mixed") and f[1] == "w/crlf":
            res.add(path)
    return res


def snapshot_sqlite(src: Path, dst: Path) -> dict:
    s = sqlite3.connect(f"file:{src.as_posix()}?mode=ro", uri=True)
    d = sqlite3.connect(str(dst))
    s.backup(d)
    check = d.execute("PRAGMA integrity_check").fetchone()[0]
    tables = [r[0] for r in d.execute("SELECT name FROM sqlite_master WHERE type='table' AND name NOT LIKE 'sqlite_%'")]
    rows = {t: d.execute(f'SELECT COUNT(*) FROM "{t}"').fetchone()[0] for t in tables}
    d.execute("PRAGMA journal_mode=DELETE")
    d.close()
    s.close()
    if check != "ok":
        sys.exit(f"Bản chụp SQLite lỗi toàn vẹn: {check}")
    keep = ("schedule", "automation", "rule", "connection", "channel", "job", "publish_job", "content_item", "skill", "agent_config")
    return {"tables": len(tables), "rows": sum(rows.values()), "detail": {k: rows[k] for k in keep if k in rows}}


def dump_zlcrm(pg_home: Path, dst: Path) -> dict | None:
    env_file = ROOT / "services/zl-crm/backend/.env"
    if not env_file.exists():
        print("  (không có ZL-CRM — bỏ qua)")
        return None
    url = next((l.split("=", 1)[1].strip().strip("'\"") for l in env_file.read_text("utf-8").splitlines() if l.startswith("DATABASE_URL=")), None)
    if not url:
        sys.exit("services/zl-crm/backend/.env thiếu DATABASE_URL")
    u = urlparse(url)
    exe = next((p for p in (ROOT / "runtime/pgsql/bin/pg_dump.exe", pg_home / "bin/pg_dump.exe") if p.exists()), None) or shutil.which("pg_dump")
    if not exe:
        sys.exit("Không thấy pg_dump — dùng --pg-home trỏ tới thư mục PostgreSQL 17")
    if not port_open(u.port or PG_PORT):
        print("  bật PostgreSQL ZL-CRM...")
        subprocess.run(["node", "scripts/zlcrm-pg.mjs", "start"], cwd=ROOT, check=False, stdout=subprocess.DEVNULL)
    env = {**os.environ, "PGPASSWORD": unquote(u.password or "")}
    cmd = [str(exe), "-h", u.hostname or "127.0.0.1", "-p", str(u.port or PG_PORT), "-U", unquote(u.username or ""), "-d", u.path.lstrip("/"), "-Fc", "-Z", "6", "-f", str(dst)]
    r = subprocess.run(cmd, env=env, capture_output=True, text=True)
    if r.returncode != 0:
        sys.exit(f"pg_dump ZL-CRM lỗi: {r.stderr.strip()}")
    return {"database": u.path.lstrip("/"), "bytes": dst.stat().st_size}


def main() -> None:
    sys.stdout.reconfigure(encoding="utf-8", errors="replace")
    ap = argparse.ArgumentParser()
    ap.add_argument("--out", default=r"D:\TAKI-Release")
    ap.add_argument("--pg-home", default=r"C:\Program Files\PostgreSQL\17")
    ap.add_argument("--no-backups", action="store_true", help="bỏ data/backups (các bản sao lưu DB cũ, ~1.5 GB)")
    ap.add_argument("--no-browser", action="store_true", help="không mang phiên đăng nhập Chrome Facebook/Flow")
    a = ap.parse_args()
    if a.no_backups:
        EXCLUDE_PATHS.add("data/backups")
    out_dir = Path(a.out)
    out_dir.mkdir(parents=True, exist_ok=True)
    stamp = datetime.now().strftime("%Y%m%d-%H%M")
    zip_path = out_dir / f"TAKI-Agentic-AI-macOS-{stamp}.zip"
    part = zip_path.with_suffix(".zip.part")
    tmp = Path(tempfile.mkdtemp(prefix="taki-mac-"))
    mig = tmp / "_migration"
    mig.mkdir()
    skipped: list[str] = []
    count = size = 0

    try:
        print("1/6 Chụp database chính (SQLite) nhất quán...")
        db_snap = tmp / "dotaka.db"
        db_info = snapshot_sqlite(ROOT / "data/dotaka.db", db_snap)
        print(f"  {db_info['tables']} bảng, {db_info['rows']} dòng — {db_info['detail']}")

        print("2/6 Dump PostgreSQL của ZL-CRM (Zalo)...")
        pg_info = dump_zlcrm(Path(a.pg_home), mig / "zlcrm.dump")
        if pg_info:
            print(f"  {pg_info['database']}: {pg_info['bytes'] / 1e6:.1f} MB")

        print("3/6 Xuất phiên đăng nhập Chrome Facebook / Chrome Flow...")
        sessions = []
        if not a.no_browser:
            bdir = mig / "browser"
            subprocess.run(["node", "scripts/macos/browser-sessions.mjs", "export", str(bdir)], cwd=ROOT, check=False)
            try:
                sessions = json.loads((bdir / "sessions.json").read_text("utf-8"))
            except OSError:
                pass
            for d in (ROOT / "data").iterdir():
                for marker in (".post-ai-source.json", ".taki-source.json"):
                    if d.is_dir() and (d / marker).exists():
                        shutil.copy2(d / marker, bdir / f"{d.name}.source.json")

        print("4/6 Skill + đăng nhập Claude của máy này...")
        home_claude = Path.home() / ".claude"
        dst_claude = mig / "home/claude"
        dst_claude.mkdir(parents=True)
        for k in ("skills", "agents", "commands"):
            if (home_claude / k).is_dir():
                shutil.copytree(home_claude / k, dst_claude / k, ignore=shutil.ignore_patterns("__pycache__", "node_modules", ".venv"))
        if (home_claude / ".credentials.json").exists():
            shutil.copy2(home_claude / ".credentials.json", dst_claude / ".credentials.json")

        mem = home_claude / "projects" / re.sub(r"[^A-Za-z0-9]", "-", str(ROOT)) / "memory"
        if mem.is_dir():
            shutil.copytree(mem, mig / "home/claude-memory")

        commit = subprocess.run(["git", "rev-parse", "HEAD"], cwd=ROOT, capture_output=True, text=True).stdout.strip()
        dirty = bool(subprocess.run(["git", "status", "--porcelain"], cwd=ROOT, capture_output=True, text=True).stdout.strip())
        manifest = {"sourceRoot": str(ROOT), "sourceOs": sys.platform, "createdAt": datetime.now().isoformat(timespec="seconds"),
                    "gitCommit": commit, "workingTreeDirty": dirty, "sqlite": db_info, "zlcrm": pg_info, "browserSessions": sessions}
        (mig / "manifest.json").write_text(json.dumps(manifest, ensure_ascii=False, indent=2), "utf-8")

        to_lf = crlf_tracked()
        print(f"5/6 Nén vào {zip_path.name} ...")
        t0 = time.time()
        with zipfile.ZipFile(part, "w", zipfile.ZIP_DEFLATED, compresslevel=6, allowZip64=True, strict_timestamps=False) as zf:

            def info(arc: str, mode: int, mtime: float) -> zipfile.ZipInfo:
                zi = zipfile.ZipInfo(arc, time.localtime(max(mtime, 315532800))[:6])
                zi.create_system = 3  # Unix: Archive Utility / unzip giữ quyền chạy
                zi.external_attr = mode << 16
                return zi

            def add_dir(rel: str) -> None:
                zi = info(f"{TOP}/{rel}/", stat.S_IFDIR | 0o755, time.time())
                zi.external_attr |= 0x10
                zf.writestr(zi, b"")

            def add(path: Path, rel: str) -> None:
                nonlocal count, size
                src = Path(WIN_LONG + str(path)) if os.name == "nt" and len(str(path)) >= 240 else path
                try:
                    st = src.stat()
                    executable = rel.endswith(EXEC_SUFFIX) or rel.startswith("scripts/macos/")
                    zi = info(f"{TOP}/{rel}", stat.S_IFREG | (0o755 if executable else 0o644), st.st_mtime)
                    zi.compress_type = zipfile.ZIP_STORED if path.suffix.lower() in STORED_SUFFIX else zipfile.ZIP_DEFLATED
                    name = rel.rsplit("/", 1)[-1]
                    if rel == "services/zl-crm/backend/.env":
                        txt = src.read_bytes().decode("utf-8").replace("\r\n", "\n")
                        txt = re.sub(r"^(DATABASE_URL=.*?@(?:localhost|127\.0\.0\.1)):\d+/", rf"\1:{PG_PORT}/", txt, flags=re.M)
                        zf.writestr(zi, txt.encode("utf-8"))
                    elif rel in to_lf or rel.endswith(EXEC_SUFFIX) or name == ".env" or rel.startswith("scripts/macos/"):
                        zf.writestr(zi, src.read_bytes().replace(b"\r\n", b"\n"))
                    else:
                        with open(src, "rb") as f, zf.open(zi, "w", force_zip64=st.st_size > 1 << 30) as w:
                            shutil.copyfileobj(f, w, 1 << 20)
                    count += 1
                    size += st.st_size
                except (OSError, PermissionError) as e:
                    skipped.append(f"{rel}: {e}")

            def add_tree(base: Path, prefix: str, filt=None) -> None:
                add_dir(prefix)
                for dp, dns, fns in os.walk(base):
                    d = Path(dp)
                    rel_dir = prefix if d == base else f"{prefix}/{d.relative_to(base).as_posix()}"
                    keep = []
                    for dn in dns:
                        rel = f"{rel_dir}/{dn}"
                        if filt is not None and filt(rel, True):
                            continue
                        keep.append(dn)
                        add_dir(rel)
                    dns[:] = keep
                    for fn in fns:
                        rel = f"{rel_dir}/{fn}"
                        if filt is not None and filt(rel, False):
                            continue
                        add(d / fn, rel)

            add_dir("")
            for entry in sorted(ROOT.iterdir(), key=lambda p: p.name):
                rel = entry.name
                if excluded(rel, entry.is_dir()):
                    continue
                if entry.is_dir():
                    add_tree(entry, rel, excluded)
                else:
                    add(entry, rel)
            add(db_snap, "data/dotaka.db")
            add_tree(mig, "_migration")
            zf.writestr(info(f"{TOP}/PACKAGE-INFO.json", stat.S_IFREG | 0o644, time.time()),
                        json.dumps({**{k: manifest[k] for k in ("createdAt", "gitCommit", "workingTreeDirty")}, "files": count, "bytesUncompressed": size,
                                    "requires": "macOS 13+ (Apple Silicon hoặc Intel), Internet khi cài"}, ensure_ascii=False, indent=2))
        print(f"  {count} tệp, {size / 1e9:.2f} GB gốc, {time.time() - t0:.0f}s")

        print("6/6 Kiểm tra CRC + SHA-256...")
        with zipfile.ZipFile(part) as zf:
            bad = zf.testzip()
            names = set(zf.namelist())
        if bad:
            sys.exit(f"ZIP LỖI tại {bad}")
        required = ["CAI-DAT-MAC.command", "Bat-TAKI.command", "Tat-TAKI.command", "HUONG-DAN-CAI-MAC.md", "package.json", "pnpm-lock.yaml", ".env",
                    "data/dotaka.db", "scripts/bootstrap.mjs", "scripts/macos/install-macos.sh", "scripts/macos/run-taki.sh",
                    "scripts/macos/relocate.mjs", "scripts/macos/browser-sessions.mjs", "_migration/manifest.json"]
        if pg_info:
            required += ["_migration/zlcrm.dump", "services/zl-crm/backend/.env", "services/zl-crm/backend/package-lock.json"]
        missing = [r for r in required if f"{TOP}/{r}" not in names]
        if missing:
            sys.exit("THIẾU trong gói: " + ", ".join(missing))
        part.replace(zip_path)
        h = hashlib.sha256()
        with open(zip_path, "rb") as f:
            for chunk in iter(lambda: f.read(1 << 20), b""):
                h.update(chunk)
        (out_dir / (zip_path.name + ".sha256")).write_text(f"{h.hexdigest()}  {zip_path.name}\n")
        print(f"\nXONG: {zip_path}  ({zip_path.stat().st_size / 1e9:.2f} GB)\nSHA-256: {h.hexdigest()}")
        if skipped:
            print(f"\n!! {len(skipped)} tệp không đọc được (bị khóa/không có quyền):")
            for s in skipped[:30]:
                print("  -", s)
    finally:
        shutil.rmtree(tmp, ignore_errors=True)
        part.unlink(missing_ok=True)


if __name__ == "__main__":
    main()
