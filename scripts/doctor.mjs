#!/usr/bin/env node
// Kiểm tra máy có đủ điều kiện chạy TAKI OmniChat (GĐ 0; GĐ 2 thêm mục 5 — cấu hình kênh; GĐ 3 thêm mục 6 — bộ AI chat khách).
// Chỉ đọc, không sửa gì.
// Không bao giờ in giá trị trong .env — chỉ xem biến có hay không.
// Chạy: node scripts/doctor.mjs
import { execSync } from 'node:child_process';
import { existsSync, readFileSync } from 'node:fs';
import { dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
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

// 5. GĐ 2 — cấu hình kênh (chỉ tên biến, không đọc giá trị ra màn hình)
const ROOT = process.env.OPC_ROOT || join(dirname(fileURLToPath(import.meta.url)), '..'); // OPC_ROOT: kiểm bản khác (vd bản đang chạy thật)
const envOf = (rel) => {
  const f = join(ROOT, rel);
  if (!existsSync(f)) return null;
  const out = new Map();
  for (const l of readFileSync(f, 'utf8').split('\n')) {
    const m = /^([A-Z0-9_]+)=(.*)$/.exec(l.trim());
    if (m) out.set(m[1], m[2].replace(/^["']|["']$/g, ''));
  }
  return out;
};
const cw = envOf('infra/chatwoot/.env');
if (!cw) add('thong-tin', 'infra/chatwoot/.env', 'chưa có (chép .env.example)');
else {
  const fe = cw.get('FRONTEND_URL') ?? '';
  add(fe.startsWith('https://') ? 'ok' : 'canh-bao', 'Chatwoot FRONTEND_URL là địa chỉ https công khai (widget, Meta)', fe.startsWith('https://') ? 'đã đặt' : 'chưa — widget/Meta không chạy được từ ngoài');
  const sf = (cw.get('SAFE_FETCH_ALLOW_PRIVATE_NETWORK') ?? '').toLowerCase();
  add(sf === 'true' || sf === '1' ? 'loi' : 'ok', 'Chatwoot KHÔNG bật SAFE_FETCH_ALLOW_PRIVATE_NETWORK (chống SSRF từ widget)', sf ? `đang đặt ${sf}` : 'không đặt');
  add(cw.get('ENABLE_ACCOUNT_SIGNUP') === 'false' ? 'ok' : 'loi', 'Chatwoot tắt đăng ký tài khoản', cw.get('ENABLE_ACCOUNT_SIGNUP') ?? 'không đặt');
}
const gw = envOf('apps/gateway/.env');
const cwKeys = ['CHATWOOT_URL', 'CHATWOOT_ACCOUNT_ID', 'CHATWOOT_API_TOKEN', 'CHATWOOT_WEBHOOK_SECRET'];
const gwMiss = gw ? cwKeys.filter((k) => !gw.get(k)) : cwKeys;
add(gwMiss.length ? 'thong-tin' : 'ok', 'Gateway nối Chatwoot (CHATWOOT_*)', gwMiss.length ? `chưa đặt ${gwMiss.join(', ')}` : 'đủ');
const crm = envOf('apps/crm/backend/.env');
if (crm) {
  const tokCrm = crm.get('OPC_INTERNAL_TOKEN');
  const tokGw = gw?.get('OPC_INTERNAL_TOKEN');
  add(tokCrm && tokCrm === tokGw ? 'ok' : 'canh-bao', 'OPC_INTERNAL_TOKEN trùng nhau ở ZL CRM và Gateway', !tokCrm ? 'ZL CRM chưa đặt' : !tokGw ? 'Gateway chưa đặt' : tokCrm === tokGw ? 'trùng' : 'KHÁC NHAU — gửi/nhận tin kênh sẽ lỗi 401');
  add(crm.get('CHATWOOT_PUBLIC_URL')?.startsWith('https://') ? 'ok' : 'thong-tin', 'ZL CRM CHATWOOT_PUBLIC_URL (mã nhúng chat web)', crm.get('CHATWOOT_PUBLIC_URL') ? 'đã đặt' : 'chưa đặt — trang Kênh báo "chưa mở ra internet"');
}

// 6. GĐ 3 — bộ AI chat khách (pnpm omnichat) + Agentic AI im đúng chỗ (bước 13). Chỉ xem tên biến / so trùng, không in giá trị.
const ag = envOf('apps/agent/.env');
if (!ag) add('thong-tin', 'apps/agent/.env', 'chưa có — bộ AI chat khách chưa cấu hình');
else {
  // Claude CLI thấy ANTHROPIC_API_KEY sẽ chuyển sang tính tiền API cho MỌI việc của Agentic AI — bộ AI dùng biến riêng.
  add(ag.get('ANTHROPIC_API_KEY') ? 'loi' : 'ok', 'apps/agent/.env KHÔNG đặt ANTHROPIC_API_KEY (bộ AI dùng TAKI_CLAUDE_API_KEY)', ag.get('ANTHROPIC_API_KEY') ? 'đang đặt — xoá, chuyển sang TAKI_CLAUDE_API_KEY' : 'không đặt');
  const fake = ag.get('OMNICHAT_FAKE_MODEL') === '1';
  add(ag.get('TAKI_CLAUDE_API_KEY') ? 'ok' : 'thong-tin', 'Bộ AI chat khách có key Claude API (TAKI_CLAUDE_API_KEY)', ag.get('TAKI_CLAUDE_API_KEY') ? 'đã đặt' : 'chưa đặt — bộ AI không gọi được model');
  add(fake ? 'canh-bao' : 'ok', 'Bộ AI KHÔNG dùng model giả (OMNICHAT_FAKE_MODEL)', fake ? 'đang bật model giả — chỉ để thử, không dùng cho khách thật' : 'không bật');
  const tokAg = ag.get('OPC_INTERNAL_TOKEN');
  const tokCrm = crm?.get('OPC_INTERNAL_TOKEN');
  add(!tokAg ? 'thong-tin' : tokAg === tokCrm ? 'ok' : 'loi', 'OPC_INTERNAL_TOKEN của Agentic AI trùng ZL CRM (bộ AI + "im đúng chỗ" bước 13)', !tokAg ? 'chưa đặt — bộ AI chưa chạy, Agentic AI chạy như trước' : tokAg === tokCrm ? 'trùng' : 'KHÁC NHAU — bộ AI và lịch omnichat.ownership sẽ lỗi 401');
  const busAg = ag.get('CHANNEL_BUS_REDIS_URL');
  const busGw = gw?.get('CHANNEL_BUS_REDIS_URL');
  if (busAg) add(busAg === busGw ? 'ok' : 'canh-bao', 'CHANNEL_BUS_REDIS_URL của bộ AI trùng Gateway', busAg === busGw ? 'trùng' : 'khác — bộ AI không nhận được tin khách');
  const crmUrl = ag.get('CRM_INTERNAL_URL') || 'http://127.0.0.1:3000';
  let loop = false;
  try { loop = ['127.0.0.1', 'localhost', '[::1]'].includes(new URL(crmUrl).hostname); } catch { /* sai dạng */ }
  add(loop ? 'ok' : 'loi', 'CRM_INTERNAL_URL trỏ về máy này (API nội bộ ZL CRM chỉ nhận 127.0.0.1)', loop ? 'đúng' : 'không phải địa chỉ máy này — API nội bộ sẽ từ chối');
  const inbound = gw?.get('AGENT_INBOUND_ENABLED');
  add(inbound === '1' ? 'ok' : 'thong-tin', 'Gateway đẩy tin khách sang bộ AI (AGENT_INBOUND_ENABLED=1)', inbound === '1' ? 'bật' : 'đang tắt — bộ AI không nhận tin (an toàn khi chưa dùng)');
}

// In kết quả
const icon = { ok: '✅', loi: '❌', 'canh-bao': '⚠️ ', 'thong-tin': 'ℹ️ ' };
for (const r of results) console.log(`${icon[r.status]} ${r.name}: ${r.detail}`);
const errors = results.filter((r) => r.status === 'loi').length;
const warns = results.filter((r) => r.status === 'canh-bao').length;
console.log(`\n${errors} lỗi, ${warns} cảnh báo.`);
process.exit(errors ? 1 : 0);
