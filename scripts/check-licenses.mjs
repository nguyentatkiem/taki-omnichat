#!/usr/bin/env node
// Kiểm giấy phép thư viện đã cài (GĐ 3 bước 14): CHẶN mã AGPL / GPL / SSPL / BUSL… trong sản phẩm (luật dự án: không dùng
// mã AGPL, Chatwoot chỉ dùng image gốc). Gói "A OR B" qua nếu có ít nhất một lựa chọn không chặn (vd jszip: MIT OR GPL-3.0).
// Chỉ đọc node_modules — chạy SAU khi cài. Không mạng.
//   node scripts/check-licenses.mjs [thư mục ...]   (mặc định: gốc, apps/agent, apps/crm/backend, apps/crm/frontend)
// Thoát mã 1 nếu có gói bị chặn; in số gói không ghi giấy phép (chỉ thông tin).
import { existsSync, readdirSync, readFileSync, realpathSync } from 'node:fs';
import { join, resolve } from 'node:path';

const ROOT = resolve(import.meta.dirname, '..');
const dirs = process.argv.slice(2).length ? process.argv.slice(2) : ['.', 'apps/agent', 'apps/crm/backend', 'apps/crm/frontend'];
// GPL nhưng KHÔNG phải LGPL; AGPL; SSPL; BUSL; Commons Clause; "UNLICENSED" của gói ngoài (không có quyền dùng)
const BLOCK = /(^|[^L])A?GPL|SSPL|BUSL|Business Source|Commons Clause/i;

/** Chuỗi giấy phép của package.json (license / licenses cũ). */
export function licenseOf(pkg) {
  const l = pkg.license ?? pkg.licenses;
  if (!l) return null;
  if (typeof l === 'string') return l;
  if (Array.isArray(l)) return l.map((x) => (typeof x === 'string' ? x : x?.type)).filter(Boolean).join(' OR ');
  return typeof l.type === 'string' ? l.type : null;
}

/** Có bị chặn không: mọi lựa chọn trong "A OR B" đều bị chặn mới chặn. Thuần. */
export function blocked(license) {
  if (!license) return false;
  const alts = license.replace(/[()]/g, ' ').split(/\s+OR\s+|\s*\/\s*/i).map((x) => x.trim()).filter(Boolean);
  return alts.length > 0 && alts.every((a) => BLOCK.test(a));
}

function scan(dir) {
  const seen = new Map();
  const walk = (nm, depth) => {
    if (!existsSync(nm) || depth > 12) return;
    for (const e of readdirSync(nm)) {
      if (e.startsWith('.')) continue;
      const d = join(nm, e);
      if (e.startsWith('@')) { walk(d, depth); continue; }
      let real;
      try { real = realpathSync(d); } catch { continue; }
      const pj = join(real, 'package.json');
      if (seen.has(real) || !existsSync(pj)) continue;
      try {
        const p = JSON.parse(readFileSync(pj, 'utf8'));
        seen.set(real, { name: p.name ?? e, version: p.version ?? '?', license: licenseOf(p), private: p.private === true });
      } catch { continue; }
      walk(join(real, 'node_modules'), depth + 1);
    }
  };
  const nm = join(dir, 'node_modules');
  walk(nm, 0);
  const pnpm = join(nm, '.pnpm');
  if (existsSync(pnpm)) for (const e of readdirSync(pnpm)) walk(join(pnpm, e, 'node_modules'), 1);
  return [...seen.values()];
}

if (process.argv[1] && resolve(process.argv[1]) === resolve(import.meta.filename)) {
  let bad = 0;
  for (const rel of dirs) {
    const dir = resolve(ROOT, rel);
    if (!existsSync(join(dir, 'node_modules'))) { console.log(`ℹ️  ${rel}: chưa cài (không có node_modules) — bỏ qua`); continue; }
    const pkgs = scan(dir).filter((p) => !p.private);
    const hit = pkgs.filter((p) => blocked(p.license));
    const none = pkgs.filter((p) => !p.license).length;
    console.log(`${hit.length ? '❌' : '✅'} ${rel}: ${pkgs.length} gói · bị chặn ${hit.length} · không ghi giấy phép ${none}`);
    for (const p of hit) console.log(`   ❌ ${p.name}@${p.version}: ${p.license}`);
    bad += hit.length;
  }
  process.exit(bad ? 1 : 0);
}
