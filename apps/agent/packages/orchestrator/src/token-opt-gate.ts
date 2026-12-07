/**
 * Cổng chất lượng của tối ưu token (PLAN-TOI-UU-TOKEN.md, mục 1): so chỉ số chất lượng sau khi bật 1 cờ (canary / on) với 14 ngày
 * trước đó. Tụt quá ngưỡng → tự lùi cờ về shadow + báo Sếp. Riêng chính sách model là quyết định của Sếp: chỉ báo, không tự lùi.
 * Chạy cùng job học hằng ngày (learn.daily). Kèm báo cáo: token theo mục đích, tỷ lệ khớp của các cờ đang shadow.
 */
import { audit, emit, q, type Row } from "@dotaka/db";
import { OPT_DEFAULTS, optMode, setOptMode, tokenOptSettings, type OptKey } from "@dotaka/llm-gateway";
import { logger } from "@dotaka/shared";

const CONTENT_RUBRICS = "('content_social', 'video_script', 'seo_article', 'video_final')";
export const GATE = { minReviews: 15, maxScoreDrop: 3, maxPassDropPct: 5, maxRejectRisePct: 5 };

export interface QualityWindow { reviews: number; avgScore: number; passPct: number; decided: number; rejectPct: number }

export function qualityWindow(bizId: string, from: string, to: string): QualityWindow {
  const r = q.get<Row>(`SELECT COUNT(*) n, AVG(total) avg, SUM(CASE WHEN verdict = 'pass' THEN 1 ELSE 0 END) pass FROM review_score
    WHERE biz_id = ? AND rubric_key IN ${CONTENT_RUBRICS} AND created_at >= ? AND created_at < ?`, bizId, from, to) ?? {};
  const a = q.get<Row>(`SELECT COUNT(*) n, SUM(CASE WHEN status = 'rejected' THEN 1 ELSE 0 END) rej FROM approval
    WHERE biz_id = ? AND subject_type IN ('content_item', 'video') AND decided_at IS NOT NULL AND decided_at >= ? AND decided_at < ?`, bizId, from, to) ?? {};
  const n = Number(r.n ?? 0), d = Number(a.n ?? 0);
  return {
    reviews: n, avgScore: Math.round(Number(r.avg ?? 0) * 10) / 10, passPct: n ? Math.round((Number(r.pass ?? 0) / n) * 1000) / 10 : 0,
    decided: d, rejectPct: d ? Math.round((Number(a.rej ?? 0) / d) * 1000) / 10 : 0,
  };
}

/** Tụt chất lượng không (so sau/trước). Trả lý do khi tụt, null khi ổn hoặc chưa đủ số liệu. */
export function qualityDrop(before: QualityWindow, after: QualityWindow): string | null {
  if (after.reviews < GATE.minReviews || before.reviews < GATE.minReviews) return null;
  const why: string[] = [];
  if (before.avgScore - after.avgScore > GATE.maxScoreDrop) why.push(`điểm review TB ${before.avgScore} → ${after.avgScore}`);
  if (before.passPct - after.passPct > GATE.maxPassDropPct) why.push(`tỷ lệ đạt ${before.passPct}% → ${after.passPct}%`);
  if (after.decided >= 5 && before.decided >= 5 && after.rejectPct - before.rejectPct > GATE.maxRejectRisePct) why.push(`tỷ lệ Sếp từ chối ${before.rejectPct}% → ${after.rejectPct}%`);
  return why.length ? why.join("; ") : null;
}

export function tokenOptGate(bizId: string, now = new Date()): { key: OptKey; reason: string; reverted: boolean }[] {
  const out: { key: OptKey; reason: string; reverted: boolean }[] = [];
  const since = tokenOptSettings(bizId).since ?? {};
  for (const key of Object.keys(OPT_DEFAULTS) as OptKey[]) {
    const mode = optMode(bizId, key);
    const start = since[key];
    if ((mode !== "canary" && mode !== "on") || !start) continue;
    const s = new Date(start);
    const before = qualityWindow(bizId, new Date(s.getTime() - 14 * 86400_000).toISOString(), s.toISOString());
    const after = qualityWindow(bizId, s.toISOString(), now.toISOString());
    const reason = qualityDrop(before, after);
    if (!reason) continue;
    const revert = key !== "modelPolicy";
    if (revert) setOptMode(bizId, key, "shadow");
    const text = revert
      ? `Tối ưu token "${key}" làm chất lượng tụt (${reason}) → đã tự lùi về chế độ chỉ ghi log.`
      : `Sau khi đổi model theo chính sách mới, chất lượng tụt (${reason}). Sếp xem có cần đổi lại model không.`;
    emit(bizId, "alert.raised", { level: "warning", text, category: "token_opt", key: `token-opt:${key}` });
    audit(bizId, "token_opt_gate", revert ? "token_opt.reverted" : "token_opt.quality_drop", { type: "token_opt", id: key }, { reason, before, after });
    logger.warn("token_opt.quality_drop", { bizId, key, reason });
    out.push({ key, reason, reverted: revert });
  }
  return out;
}

/** Báo cáo: cờ hiện tại, tỷ lệ khớp của các cờ shadow, token 7 ngày theo mục đích. */
export function tokenOptReport(bizId: string) {
  const since14 = new Date(Date.now() - 14 * 86400_000).toISOString();
  const since7 = new Date(Date.now() - 7 * 86400_000).toISOString();
  const shadow = q.all<Row>(`SELECT opt_key, COUNT(*) n, SUM(CASE WHEN agree = 1 THEN 1 ELSE 0 END) agree, SUM(CASE WHEN agree IS NOT NULL THEN 1 ELSE 0 END) judged
    FROM token_opt_log WHERE biz_id = ? AND created_at >= ? GROUP BY opt_key`, bizId, since14)
    .map((r) => ({ key: r.opt_key, logs: Number(r.n), agreePct: Number(r.judged) ? Math.round((Number(r.agree) / Number(r.judged)) * 1000) / 10 : null }));
  const byPurpose = q.all<Row>(`SELECT COALESCE(purpose, agent_key) purpose, model, COUNT(*) calls, SUM(reused) reused, SUM(tokens_in) tokens_in, SUM(tokens_out) tokens_out, SUM(tokens_cached) tokens_cached
    FROM model_usage WHERE biz_id = ? AND at >= ? GROUP BY 1, 2 ORDER BY tokens_in DESC LIMIT 60`, bizId, since7);
  return {
    flags: Object.fromEntries((Object.keys(OPT_DEFAULTS) as OptKey[]).map((k) => [k, optMode(bizId, k)])),
    settings: tokenOptSettings(bizId),
    shadow,
    byPurpose,
    quality7d: qualityWindow(bizId, since7, new Date().toISOString()),
  };
}
