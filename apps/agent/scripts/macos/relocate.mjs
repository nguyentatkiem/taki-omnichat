#!/usr/bin/env node
// Đổi đường dẫn tuyệt đối của máy cũ (vd. D:\Taki Agentic AI\data\creative\...) sang thư mục cài trên máy này,
// trong database (data/dotaka.db) và các tệp cấu hình. Chạy lại an toàn (đã đổi rồi thì không còn gì để đổi).
//   node scripts/macos/relocate.mjs <thư-mục-gốc-máy-cũ> [--claude <đường dẫn claude>]
import { existsSync, readFileSync, readdirSync, statSync, writeFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { DatabaseSync } from "node:sqlite";

const ROOT = resolve(import.meta.dirname, "../..");
const argv = process.argv.slice(2);
const oldRoot = argv[0];
const ci = argv.indexOf("--claude");
const claudeBin = ci >= 0 ? argv[ci + 1] ?? "" : "";
if (!oldRoot) { console.error("Dùng: node scripts/macos/relocate.mjs <thư-mục-gốc-máy-cũ>"); process.exit(1); }

const esc = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
const SEP = String.raw`(?:\\+|/)`;
// Gốc cũ với dấu phân cách bất kỳ (\, \\ trong JSON, /) + các đoạn đường dẫn phía sau; dừng ở dấu nháy, xuống dòng, ký tự cấm trong tên tệp.
const rootRe = new RegExp(oldRoot.split(/[\\/]+/).filter(Boolean).map(esc).join(SEP) + String.raw`((?:${SEP}[^\\/"'\r\n\t<>|*?]+)*)${SEP}?`, "gi");
const fix = (s) => s.replace(rootRe, (_, rest) => ROOT + rest.replace(/\\+|\//g, "/"));

/** JSON thì đổi trong từng chuỗi (kể cả JSON lồng trong chuỗi), không thì đổi trên văn bản thô. */
function rewrite(text) {
  rootRe.lastIndex = 0;
  if (!rootRe.test(text)) return text;
  const t = text.trim();
  if (t.startsWith("{") || t.startsWith("[")) {
    try { return JSON.stringify(walk(JSON.parse(text))); } catch { /* không phải JSON */ }
  }
  return fix(text);
}
function walk(v) {
  if (typeof v === "string") {
    const t = v.trim();
    if ((t.startsWith("{") || t.startsWith("[")) && t.length > 1) { try { return JSON.stringify(walk(JSON.parse(v))); } catch { /* chuỗi thường */ } }
    return fix(v);
  }
  if (Array.isArray(v)) return v.map(walk);
  if (v && typeof v === "object") return Object.fromEntries(Object.entries(v).map(([k, x]) => [k, walk(x)]));
  return v;
}

// 1) Database --------------------------------------------------------------------------------------------
const dbPath = join(ROOT, "data/dotaka.db");
let cells = 0;
if (existsSync(dbPath)) {
  const db = new DatabaseSync(dbPath);
  const tail = oldRoot.split(/[\\/]+/).filter(Boolean).pop();
  const tables = db.prepare("SELECT name, sql FROM sqlite_master WHERE type='table' AND name NOT LIKE 'sqlite_%'").all()
    .filter((t) => !/^CREATE VIRTUAL/i.test(t.sql ?? "") && !/_fts(_|$)/.test(t.name) && !/WITHOUT ROWID/i.test(t.sql ?? ""));
  db.exec("BEGIN");
  for (const { name } of tables) {
    for (const { name: col } of db.prepare(`PRAGMA table_info("${name}")`).all()) {
      const rows = db.prepare(`SELECT rowid AS rid, "${col}" AS v FROM "${name}" WHERE typeof("${col}")='text' AND instr("${col}", ?) > 0`).all(tail);
      const upd = db.prepare(`UPDATE "${name}" SET "${col}" = ? WHERE rowid = ?`);
      for (const { rid, v } of rows) {
        const nv = rewrite(v);
        if (nv !== v) { upd.run(nv, rid); cells++; }
      }
    }
  }
  db.exec("COMMIT");
  db.close();
}
console.log(`  ✓ Database: đổi đường dẫn trong ${cells} ô`);

// 2) Tệp cấu hình ---------------------------------------------------------------------------------------
const files = [".env", "config", "data/fb-chrome-boxes.json", "data/brain", "data/ai-accounts", "services/zl-crm/backend/.env", "services/video-ai/MoneyPrinterTurbo/config.toml"];
const TEXT = /\.(json|toml|ya?ml|md|txt|env)$|(^|\/)\.env$/;
let changed = 0;
const visit = (p) => {
  if (!existsSync(p)) return;
  const st = statSync(p);
  if (st.isDirectory()) { for (const n of readdirSync(p)) visit(join(p, n)); return; }
  if (!TEXT.test(p.replace(/\\/g, "/")) || st.size > 5e6) return;
  const s = readFileSync(p, "utf8");
  const n = fix(s);
  if (n !== s) { writeFileSync(p, n); changed++; }
};
for (const f of files) visit(join(ROOT, f));

// 3) .env: bỏ đường dẫn chương trình của máy cũ, trỏ Claude CLI của máy này -------------------------------
const setEnv = (file, key, value) => {
  if (!existsSync(file)) return;
  let s = readFileSync(file, "utf8").replace(/\r\n/g, "\n");
  const line = `${key}=${value}`;
  s = new RegExp(`^${key}=.*$`, "m").test(s) ? s.replace(new RegExp(`^${key}=.*$`, "m"), line) : `${s.trimEnd()}\n${line}\n`;
  writeFileSync(file, s);
};
const env = join(ROOT, ".env");
setEnv(env, "CLAUDE_CLI_PATH", claudeBin);
setEnv(env, "CODEX_CLI_PATH", "");
setEnv(env, "POST_IMAGE_CHROME", "");
const zlEnv = join(ROOT, "services/zl-crm/backend/.env");
if (existsSync(zlEnv) && /^CLAUDE_CLI_BIN=/m.test(readFileSync(zlEnv, "utf8"))) setEnv(zlEnv, "CLAUDE_CLI_BIN", claudeBin);
console.log(`  ✓ Tệp cấu hình: ${changed} tệp đổi đường dẫn; .env trỏ Claude CLI = ${claudeBin || "(tự tìm)"}`);
