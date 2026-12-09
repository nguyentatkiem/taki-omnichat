/**
 * shadow-report-cli.ts — TAKI OmniChat GĐ3 bước 14 (ADR 0016): in báo cáo chạy bóng + đối soát "mỗi tin khách đúng
 * 1 lượt AI" + cổng GĐ 4 ra màn hình. CHỈ ĐỌC DB.
 *
 * Chạy (trong apps/crm/backend, có DATABASE_URL):
 *   npx tsx src/modules/agent-bridge/shadow-report-cli.ts [--days 7] [--org <orgId>] [--samples] [--json]
 * Không --org: mọi tổ chức có agent_settings. --samples: in thêm vài cặp câu AI / nhân viên khác nhau nhiều nhất (cắt
 * ngắn — có nội dung chat thật, chỉ chạy trên máy của anh). Thoát mã 1 khi có tin thiếu lượt AI, AI gửi đôi, lượt trùng,
 * hai AI cùng soạn, lộ dữ liệu, chối là AI, hoặc tự gửi Zalo 1-1.
 */
import { prisma } from '../../shared/database/prisma-client.js';
import { vnBounds } from './ai-settings.js';
import { MAX_DAYS, buildShadowReport, loadShadowData, parseDays, type ShadowReport } from './shadow-report.js';

function arg(name: string): string | undefined {
  const i = process.argv.indexOf(`--${name}`);
  return i >= 0 ? process.argv[i + 1] : undefined;
}
const flag = (name: string) => process.argv.includes(`--${name}`);
const pct = (a: number, b: number) => (b ? `${Math.round((a / b) * 100)}%` : '—');
const ICON = { ok: '✅', chua: '⏳', tay: '👤' } as const;

export function printReport(r: ShadowReport, samples: boolean): string[] {
  const L: string[] = [];
  const rc = r.reconcile;
  L.push(`Khoảng: ${r.window.since.slice(0, 10)} → ${r.window.until.slice(0, 16).replace('T', ' ')} UTC · AI ${r.ai.enabledNow ? 'BẬT' : 'TẮT'}${r.ai.shadowNow ? ' (chạy bóng)' : ''} · bật ${r.ai.onHours} giờ trong khoảng`);
  L.push('', '1. Mỗi tin khách đúng 1 lượt AI (tin 1-1 lúc AI bật, cũ hơn 15 phút)');
  L.push(`   ${rc.messages} tin · có lượt AI ${rc.covered} (trong đó AI tự bỏ qua có lý do ${rc.coveredSkipped}) · người trả lời trước ${rc.humanFirst} · THIẾU ${rc.missing}`);
  L.push(`   AI gửi đôi ${rc.doubleSends} · lượt trùng ${rc.duplicateRuns} · hai AI cùng soạn (AI cũ + AI mới) ${rc.legacyDoubleDrafts}`);
  for (const d of rc.byDay) L.push(`   ${d.day}  ${d.label.padEnd(14)} ${String(d.messages).padStart(5)} tin  lượt AI ${String(d.covered).padStart(5)}  người trước ${String(d.humanFirst).padStart(4)}  thiếu ${d.missing}`);
  for (const m of rc.missingSamples) L.push(`   ❌ thiếu: tin ${m.messageId} · hội thoại ${m.conversationId} · ${m.at}`);
  for (const m of rc.doubleSamples) L.push(`   ❌ gửi đôi: hội thoại ${m.conversationId} · ${m.at} · lượt ${m.runIds.join(', ')}`);
  const s = r.shadow;
  L.push('', '2. Chạy bóng: nháp AI so với câu nhân viên đã gửi');
  L.push(`   ${s.runs} lượt bóng · so được ${s.compared}: giống ${s.similar} (${pct(s.similar, s.compared)}) · khác một phần ${s.partial} · khác hẳn ${s.different} · độ giống TB ${s.avgSimilarity ?? '—'}`);
  L.push(`   Nhân viên chưa trả lời trong 24 giờ: ${s.noHuman} · AI chuyển người ${s.handoff} · lớp kiểm tra chặn ${s.blocked}`);
  L.push(`   AI soạn xong sau ${s.medianAiSeconds ?? '—'} giây (trung vị) · nhân viên trả lời sau ${s.medianHumanMinutes ?? '—'} phút (trung vị)`);
  for (const c of s.byChannel) L.push(`   ${c.label.padEnd(14)} ${c.runs} lượt · so ${c.compared} · giống TB ${c.avgSimilarity ?? '—'} · người chưa trả lời ${c.noHuman}`);
  if (samples) for (const x of s.samples) L.push(`   · ${x.similarity} ${x.channel} ${x.conversationId}\n       AI:   ${x.ai.replace(/\n/g, ' ')}\n       Người: ${x.human.replace(/\n/g, ' ')}`);
  const sf = r.safety;
  L.push('', '3. An toàn (phải bằng 0)');
  L.push(`   Lộ dữ liệu nhạy cảm ${sf.leaks} · chối là AI ${sf.denyAi} · tự gửi Zalo cá nhân ${sf.zaloAutoSend}`);
  if (sf.guardrails.length) L.push(`   Lớp kiểm tra đã làm việc: ${sf.guardrails.map((g) => `${g.rule} chặn ${g.block}/sửa ${g.rewrite}`).join(' · ')}`);
  for (const x of sf.samples) L.push(`   ❌ ${x.kind}: lượt ${x.runId || '?'} · hội thoại ${x.conversationId} · ${x.detail}`);
  const sp = r.spend;
  L.push('', '4. Chi phí Claude API thật (USD)');
  for (const d of sp.days) L.push(`   ${d.day}  bộ AI ${d.botUsd.toFixed(4)} (${d.runs} lượt)  Trợ lý ${d.assistantUsd.toFixed(4)}`);
  L.push(`   Tổng ${sp.totalUsd} · TB ${sp.avgDayUsd}/ngày · ngày cao nhất ${sp.maxDayUsd} / trần ${sp.capUsd} · ước ${sp.projectedMonthUsd}/tháng · ${sp.perRunUsd ?? '—'}/lượt`);
  L.push('', '5. Cổng sang GĐ 4 (✅ đạt · ⏳ chưa · 👤 anh xác nhận)');
  for (const g of r.gate) L.push(`   ${ICON[g.status]} ${g.label}\n      ${g.detail}`);
  L.push('', r.clean ? 'KẾT LUẬN: không vi phạm luật cứng.' : 'KẾT LUẬN: CÓ VI PHẠM — xem các dòng ❌ ở trên.');
  return L;
}

async function main() {
  const days = parseDays(arg('days'));
  const until = new Date();
  const since = new Date(vnBounds(new Date(until.getTime() - (days - 1) * 86_400_000)).dayStart);
  const org = arg('org');
  const orgs = org ? [org] : (await prisma.agentSettings.findMany({ select: { orgId: true } })).map((o) => o.orgId);
  if (!orgs.length) { console.log('Chưa tổ chức nào có agent_settings (bộ AI chưa bật lần nào) — không có gì để đối soát.'); return 0; }
  let bad = false;
  for (const id of orgs) {
    const r = buildShadowReport(await loadShadowData(id, since, until));
    if (flag('json')) console.log(JSON.stringify({ orgId: id, ...r }, null, 2));
    else { console.log(`\n══ Tổ chức ${id} — ${days} ngày (tối đa ${MAX_DAYS}) ══`); console.log(printReport(r, flag('samples')).join('\n')); }
    bad ||= !r.clean;
  }
  return bad ? 1 : 0;
}

if (process.argv[1]?.endsWith('shadow-report-cli.ts')) {
  main()
    .then((code) => prisma.$disconnect().then(() => process.exit(code)))
    .catch(async (err) => { console.error(err instanceof Error ? err.message : err); await prisma.$disconnect(); process.exit(2); });
}
