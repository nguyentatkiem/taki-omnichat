#!/usr/bin/env node
// Một lệnh bật/tắt cả hệ thống TAKI OmniChat trên máy.
//   node scripts/dev-all.mjs            = start
//   node scripts/dev-all.mjs stop       tắt Chatwoot + Redis Gateway (giữ nguyên dữ liệu)
//   node scripts/dev-all.mjs status     xem cổng nào đang chạy
//
// start:
//   1. Chatwoot ẩn (127.0.0.1:3100)             — infra/chatwoot (cần infra/chatwoot/.env)
//   2. Redis cho Gateway (127.0.0.1:6380)        — infra/gateway
//   3. Channel Gateway (127.0.0.1:3210)          — apps/gateway (cần apps/gateway/.env + `pnpm install` ở gốc)
//      GĐ 2: đặt đủ CHATWOOT_* trong apps/gateway/.env → nhận webhook Chatwoot + gửi tin chat web/Messenger/Instagram
//   4. Agentic AI + ZL CRM (`pnpm dev` trong apps/agent: 8787/5173 + 3000/5174, Postgres 5434)
//      Bỏ qua bước 4 nếu cổng đang có hệ thống khác chạy (vd bản thật ở ~/TAKI-Agentic-AI)
//      hoặc thiếu apps/agent/.env, apps/crm/backend/.env, node_modules.
//   5. GĐ 3: Bộ AI chat khách (`pnpm omnichat` trong apps/agent) — chỉ bật CÙNG bước 4 (không bao giờ bám vào hệ thống khác
//      đang chạy) và khi apps/agent/.env có CHANNEL_BUS_REDIS_URL + OPC_INTERNAL_TOKEN + (TAKI_CLAUDE_API_KEY hoặc
//      OMNICHAT_FAKE_MODEL=1). Bộ AI tắt trong Cài đặt AI (mặc định) thì process chạy nhưng không làm gì.
// Ctrl+C dừng bước 3–4; Chatwoot/Redis vẫn chạy nền tới khi gọi `stop`.
import { spawn, spawnSync } from 'node:child_process';
import { existsSync, readFileSync } from 'node:fs';
import net from 'node:net';
import { resolve } from 'node:path';

const ROOT = resolve(import.meta.dirname, '..');
const p = (...x) => resolve(ROOT, ...x);
const cmd = process.argv[2] ?? 'start';

const STACKS = [
  { name: 'Chatwoot (ẩn)', file: p('infra/chatwoot/docker-compose.yml'), needs: p('infra/chatwoot/.env') },
  { name: 'Redis Gateway', file: p('infra/gateway/docker-compose.yml') },
];
const PORTS = [
  [3100, 'Chatwoot'], [6380, 'Redis Gateway'], [3210, 'Channel Gateway'],
  [8787, 'Agentic AI API'], [5173, 'Agentic AI web'], [3000, 'ZL CRM backend'], [5174, 'ZL CRM web'], [5434, 'Postgres ZL CRM'],
];

const portOpen = (port) => new Promise((ok) => {
  const s = net.connect({ host: '127.0.0.1', port }, () => { s.destroy(); ok(true); });
  s.on('error', () => ok(false));
  s.setTimeout(700, () => { s.destroy(); ok(false); });
});
const compose = (file, ...args) => spawnSync('docker', ['compose', '-f', file, ...args], { stdio: 'inherit' }).status === 0;
const dockerUp = () => spawnSync('docker', ['info'], { stdio: 'ignore' }).status === 0;

/** Tên biến có giá trị trong một tệp .env (KHÔNG đọc ra giá trị). */
function envKeys(file) {
  if (!existsSync(file)) return null;
  return new Set(readFileSync(file, 'utf8').split('\n').map((l) => /^([A-Z0-9_]+)=(.+)$/.exec(l.trim())).filter(Boolean).map((m) => m[1]));
}

async function status() {
  for (const [port, name] of PORTS) console.log(`${(await portOpen(port)) ? '🟢' : '⚪️'} ${String(port).padEnd(5)} ${name}`);
  // GĐ 2: Gateway đã nối Chatwoot chưa (chỉ xem tên biến, không in giá trị)
  const gw = envKeys(p('apps/gateway/.env'));
  const need = ['CHATWOOT_URL', 'CHATWOOT_ACCOUNT_ID', 'CHATWOOT_API_TOKEN', 'CHATWOOT_WEBHOOK_SECRET'];
  const miss = gw ? need.filter((k) => !gw.has(k)) : need;
  console.log(miss.length ? `⚪️ Chatwoot ↔ Gateway: chưa nối (thiếu ${miss.join(', ')} trong apps/gateway/.env)` : '🟢 Chatwoot ↔ Gateway: đã cấu hình');
  console.log('   Kiểm chat.takiuni.com chỉ mở đường cho khách: infra/chatwoot/check-public.sh');
  // GĐ 3: bộ AI chat khách (process riêng, không mở cổng) — chỉ xem tên biến
  const ag = envKeys(p('apps/agent/.env'));
  const om = omnichatEnv(ag);
  console.log(`${omnichatRunning() ? '🟢' : '⚪️'} Bộ AI chat khách (pnpm omnichat): ${omnichatRunning() ? 'đang chạy' : 'không chạy'}${om.ok ? (om.fake ? ' · cấu hình: model GIẢ' : ' · cấu hình: Claude API') : ` · thiếu ${om.miss.join(', ')} trong apps/agent/.env`}`);
  console.log('   Báo cáo chạy bóng + đối soát "mỗi tin khách đúng 1 lượt AI": trang Cài đặt AI → Chạy bóng & cổng GĐ 4');
  console.log('   (hoặc trong apps/crm/backend: npx tsx src/modules/agent-bridge/shadow-report-cli.ts --days 7)');
}

/** Bộ AI chat khách có đủ biến để chạy không (chỉ tên biến; OMNICHAT_FAKE_MODEL đọc giá trị vì không phải bí mật). */
function omnichatEnv(keys) {
  const need = ['CHANNEL_BUS_REDIS_URL', 'OPC_INTERNAL_TOKEN'];
  const miss = keys ? need.filter((k) => !keys.has(k)) : need;
  const env = existsSync(p('apps/agent/.env')) ? readFileSync(p('apps/agent/.env'), 'utf8') : '';
  const fake = /^OMNICHAT_FAKE_MODEL=["']?1["']?\s*$/m.test(env);
  if (!fake && !keys?.has('TAKI_CLAUDE_API_KEY')) miss.push('TAKI_CLAUDE_API_KEY (hoặc OMNICHAT_FAKE_MODEL=1)');
  return { ok: !miss.length, miss, fake };
}
const omnichatRunning = () => spawnSync('pgrep', ['-f', 'packages/omnichat/src/main.ts'], { stdio: 'ignore' }).status === 0;

async function start() {
  // Docker (Chatwoot + Redis bus) bật song song, KHÔNG chặn phần Node: vừa khởi động máy thì Docker Desktop
  // thường chưa lên, mà watchdog sẽ khởi động lại nếu API 8787 chưa chạy sau ~45 giây.
  // Zalo không phụ thuộc Docker; relay/Gateway tự chờ Redis rồi chạy tiếp.
  void (async () => {
    let docker = dockerUp();
    if (!docker) console.log('⏳ Docker chưa chạy — vẫn bật Gateway / Agentic AI / ZL CRM, chờ Docker tối đa 10 phút để bật Chatwoot + Redis bus...');
    for (let i = 0; i < 120 && !docker; i++) { await new Promise((r) => setTimeout(r, 5_000)); docker = dockerUp(); }
    if (!docker) { console.log('⚠️  Docker vẫn tắt — Chatwoot/Redis bus chưa bật. Mở Docker Desktop rồi chạy: node scripts/dev-all.mjs start'); return; }
    for (const s of STACKS) {
      if (s.needs && !existsSync(s.needs)) { console.log(`⚠️  Bỏ qua ${s.name}: thiếu ${s.needs} (xem .env.example)`); continue; }
      console.log(`▶︎ ${s.name}`);
      if (!compose(s.file, 'up', '-d')) console.log(`⚠️  ${s.name} không bật được — xem: docker compose -f ${s.file} logs`);
    }
  })();

  const children = [];
  const run = (name, args, cwd) => {
    const child = spawn('pnpm', args, { cwd, stdio: 'inherit' });
    child.on('exit', (code) => {
      console.log(`■ ${name} dừng (mã ${code ?? 0})`);
      children.splice(children.indexOf(child), 1);
      if (!children.length) process.exit(code ?? 0);
    });
    children.push(child);
  };
  for (const sig of ['SIGINT', 'SIGTERM']) process.on(sig, () => children.forEach((c) => c.kill(sig)));

  // 3. Channel Gateway
  const gwMissing = [p('apps/gateway/.env'), p('node_modules')].filter((f) => !existsSync(f));
  if (await portOpen(3210)) console.log('\nℹ️  Cổng 3210 đã có Channel Gateway chạy — không bật thêm.');
  else if (gwMissing.length) console.log(`\nℹ️  Chưa bật Channel Gateway — còn thiếu: ${gwMissing.map((f) => f.replace(ROOT + '/', '')).join(', ')} (chép apps/gateway/.env.example; \`pnpm install\` ở gốc)`);
  else { console.log('\n▶︎ Channel Gateway (127.0.0.1:3210)'); run('Channel Gateway', ['--filter', '@opc/gateway', 'start'], ROOT); }

  // 4. Agentic AI + ZL CRM
  const agent = p('apps/agent');
  const missing = [p('apps/agent/.env'), p('apps/crm/backend/.env'), p('apps/agent/node_modules'), p('apps/crm/backend/node_modules'), p('apps/crm/frontend/node_modules')]
    .filter((f) => !existsSync(f));
  const busy = [];
  for (const port of [8787, 5173, 3000, 5174]) if (await portOpen(port)) busy.push(port);

  if (busy.length) {
    console.log(`\nℹ️  Cổng ${busy.join(', ')} đang có hệ thống khác chạy (có thể là bản thật ở ~/TAKI-Agentic-AI) — không bật Agentic AI/ZL CRM từ repo này.`);
  } else if (missing.length) {
    console.log('\nℹ️  Chưa bật Agentic AI/ZL CRM từ repo này — còn thiếu:');
    for (const f of missing) console.log(`   - ${f.replace(ROOT + '/', '')}`);
    console.log('   (.env chép từ bản đang dùng; node_modules: `pnpm install` trong apps/agent, `npm ci` trong apps/crm/backend và apps/crm/frontend)');
  } else {
    console.log('\n▶︎ Agentic AI + ZL CRM (pnpm dev) — Ctrl+C để dừng\n');
    run('Agentic AI + ZL CRM', ['dev'], agent);
    // 5. GĐ 3: bộ AI chat khách — cùng ZL CRM của repo này, không bao giờ bám vào hệ thống khác
    const om = omnichatEnv(envKeys(p('apps/agent/.env')));
    if (omnichatRunning()) console.log('ℹ️  Bộ AI chat khách đã chạy — không bật thêm.');
    else if (!om.ok) console.log(`ℹ️  Chưa bật bộ AI chat khách — thiếu ${om.miss.join(', ')} trong apps/agent/.env (xem .env.example, phần TAKI OmniChat)`);
    else { console.log(`▶︎ Bộ AI chat khách (pnpm omnichat${om.fake ? ', model GIẢ' : ''})`); run('Bộ AI chat khách', ['omnichat'], agent); }
  }
  if (children.length) { console.log('   (Ctrl+C để dừng Gateway / Agentic AI / ZL CRM)'); return; }
  console.log('');
  await status();
  console.log('\n👉 Chatwoot admin: http://localhost:3100   ·   Tắt: node scripts/dev-all.mjs stop');
}

async function stop() {
  if (!dockerUp()) { console.log('Docker đang tắt — không có gì để dừng.'); return; }
  for (const s of STACKS) { console.log(`■ ${s.name}`); compose(s.file, 'stop'); }
  console.log('\nChannel Gateway / Agentic AI / ZL CRM chạy trong cửa sổ `dev-all start` thì dừng bằng Ctrl+C ở cửa sổ đó.');
}

if (cmd === 'start') await start();
else if (cmd === 'stop') await stop();
else if (cmd === 'status') await status();
else { console.error(`Lệnh không hợp lệ: ${cmd} (start | stop | status)`); process.exit(1); }
