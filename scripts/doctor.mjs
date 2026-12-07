#!/usr/bin/env node
// Kiểm tra máy có đủ điều kiện chạy TAKI OmniChat (GĐ 0). Chỉ đọc, không sửa gì.
// Chạy: node scripts/doctor.mjs
import { execSync } from 'node:child_process';
import { existsSync } from 'node:fs';
import { homedir } from 'node:os';
import { join } from 'node:path';
import net from 'node:net';

const HOME = homedir();
const results = [];
const add = (status, name, detail) => results.push({ status, name, detail });

const sh = (cmd) => {
  try { return execSync(cmd, { stdio: ['ignore', 'pipe', 'ignore'] }).toString().trim(); } catch { return null; }
};

// 1. Công cụ
const nodeMajor = Number(process.versions.node.split('.')[0]);
add(nodeMajor >= 24 ? 'ok' : 'loi', 'Node >= 24 (TAKI Agentic AI yêu cầu)', `đang có v${process.versions.node}`);
const pnpm = sh('pnpm --version');
add(pnpm?.startsWith('12.') ? 'ok' : 'loi', 'pnpm 12.x (TAKI khoá 12.8.1)', pnpm ? `đang có ${pnpm}` : 'chưa cài');
add(sh('docker --version') ? 'ok' : 'loi', 'Docker đã cài', sh('docker --version') ?? 'chưa cài');
add(sh('docker info --format "{{.ServerVersion}}"') ? 'ok' : 'loi', 'Docker daemon đang chạy', sh('docker info --format "{{.ServerVersion}}"') ?? 'đang tắt — mở Docker Desktop');
add(sh('pg_ctl --version') ? 'ok' : 'canh-bao', 'PostgreSQL (pg_ctl) cho ZL CRM local', sh('pg_ctl --version') ?? 'chưa cài');
add(sh('git --version') ? 'ok' : 'loi', 'git', sh('git --version') ?? 'chưa cài');

// 2. Repo nguồn
for (const [name, dir] of [['ZL CRM (nguồn chuẩn)', join(HOME, 'ZL-CRM')], ['TAKI Agentic AI', join(HOME, 'TAKI-Agentic-AI')]]) {
  if (!existsSync(dir)) { add('loi', `${name} tồn tại`, `không thấy ${dir}`); continue; }
  const branch = sh(`git -C "${dir}" branch --show-current`);
  const dirty = sh(`git -C "${dir}" status --porcelain`);
  const n = dirty ? dirty.split('\n').filter(Boolean).length : 0;
  add(n === 0 ? 'ok' : 'canh-bao', `${name} sạch (không có thay đổi chưa commit)`, `nhánh ${branch}, ${n} file chưa commit`);
}

// 3. Dữ liệu ZL CRM đang chạy thật
const pgdata = join(HOME, '.taki-zlcrm', 'pgdata');
add(existsSync(pgdata) ? 'ok' : 'loi', 'Dữ liệu Postgres ZL CRM', existsSync(pgdata) ? pgdata : 'không thấy');

// 4. Cổng
const portOpen = (port) => new Promise((resolve) => {
  const s = net.connect({ host: '127.0.0.1', port }, () => { s.destroy(); resolve(true); });
  s.on('error', () => resolve(false));
  s.setTimeout(500, () => { s.destroy(); resolve(false); });
});
const ports = [
  [3000, 'ZL CRM backend', 'co-san'], [5174, 'ZL CRM frontend', 'co-san'], [5434, 'Postgres ZL CRM (~/.taki-zlcrm)', 'co-san'], [5433, 'Postgres Docker cũ zalo-crm-db', 'co-san'],
  [8787, 'TAKI API', 'co-san'], [5173, 'TAKI web', 'co-san'], [8099, 'Caddy opc-auth', 'co-san'],
  [3100, 'Chatwoot (mới)', 'moi'], [3210, 'Gateway (mới)', 'moi'], [6380, 'Redis Gateway (mới)', 'moi'],
];
for (const [port, name, kind] of ports) {
  const open = await portOpen(port);
  // Cổng mới đang mở thường là chính opc đã bật (dev-all.mjs) — kiểm tra bằng `node scripts/dev-all.mjs status`
  if (kind === 'moi') add(open ? 'thong-tin' : 'ok', `Cổng ${port} cho ${name}`, open ? 'đang có dịch vụ chạy (nếu không phải opc → đổi cổng)' : 'trống');
  else add(open ? 'ok' : 'thong-tin', `Cổng ${port} — ${name}`, open ? 'đang chạy' : 'đang tắt');
}

// In kết quả
const icon = { ok: '✅', loi: '❌', 'canh-bao': '⚠️ ', 'thong-tin': 'ℹ️ ' };
for (const r of results) console.log(`${icon[r.status]} ${r.name}: ${r.detail}`);
const errors = results.filter((r) => r.status === 'loi').length;
const warns = results.filter((r) => r.status === 'canh-bao').length;
console.log(`\n${errors} lỗi, ${warns} cảnh báo.`);
process.exit(errors ? 1 : 0);
