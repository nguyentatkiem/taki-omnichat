/**
 * "Nhân nhóm ngon / thay nhóm tệ" — chạy ở cấp NHÓM QUẢNG CÁO (Meta), CHỈ trên chiến dịch do app tạo:
 *  - Nhóm NGON (CPA ≤ goodCpa, đủ goodMinResults kết quả)  → nhân thêm 1 nhóm y hệt (cùng nhắm mục tiêu, ngân sách, sự kiện, creative)
 *    để đẩy thêm ngân sách theo chiều ngang thay vì tăng ngân sách nhóm cũ (không phá pha học của nhóm đang ngon).
 *  - Nhóm TỆ (đã tiêu ≥ badSpend mà 0 kết quả, hoặc CPA > badCpa) → tắt nhóm, nhân 1 nhóm mới bù vào
 *    (nhân từ nhóm ngon nhất còn chạy trong chiến dịch; không có thì nhân lại chính nhóm đó để Facebook học lại từ đầu).
 * Giới hạn: tối đa maxAdsets nhóm đang chạy / chiến dịch, tối đa maxNewPerDay nhóm mới / chiến dịch / ngày, mỗi nhóm ngon nhân tối đa 1 lần / 24h,
 * trần tổng ngân sách ngày của doanh nghiệp (Cài đặt → Giới hạn). Dừng khẩn cấp quảng cáo → chỉ còn tắt, không nhân.
 * Camp do người chạy tay (không có dấu vết tạo bởi app) KHÔNG bao giờ bị đụng tới.
 */
import { z } from "zod";
import { audit, bizSettings, emit, insert, isKilled, q, tx, update, type Row } from "@dotaka/db";
import { sendTelegram, type PlatformKey } from "@dotaka/connectors";
import { activeAdBudget, latestDaily, sumMetrics, today } from "./ads.ts";
import { connectorForAccount } from "./connections.ts";

export const AdsetScaleConfig = z.object({
  /** Tài khoản quảng cáo áp dụng; rỗng = mọi tài khoản đang nối (whitelist). */
  accountIds: z.array(z.string()).default([]),
  /** Chỉ áp cho chiến dịch có tên chứa chuỗi này (không phân biệt hoa thường); rỗng = mọi chiến dịch do app tạo. */
  campaignNameContains: z.string().trim().max(200).default(""),
  /** Nhân thêm nhóm khi nhóm ngon. Tắt = không dàn trải ngân sách sang nhóm mới, nhóm ngon cứ để chạy tiếp cho Facebook học. */
  scaleUp: z.boolean().default(true),
  /** Tắt nhóm tệ xong thì nhân 1 nhóm mới bù vào. Tắt = chỉ tắt, không sinh nhóm mới. */
  replaceBad: z.boolean().default(true),
  /** Nhóm mới chạy chưa đủ số giờ này thì không bị chấm tệ (để qua pha học). 0 = không bảo vệ. */
  minAgeHours: z.number().min(0).max(336).default(0),
  goodCpa: z.number().int().positive().default(40_000),
  goodMinResults: z.number().int().min(1).max(100).default(5),
  /** Chỉ NHÂN nhóm khi nhóm đã đạt tối thiểu số chuyển đổi này (trong windowDays), ngoài CPA ≤ goodCpa. null = dùng goodMinResults. */
  scaleMinResults: z.number().int().min(1).max(1000).nullable().default(null),
  badCpa: z.number().int().positive().default(75_000),
  badSpend: z.number().int().positive().default(150_000),
  /** Ngưỡng tiêu tối thiểu để xét "CPA > badCpa" (vd 3× CPA mục tiêu). null = dùng chung badSpend. */
  badCpaSpend: z.number().int().positive().nullable().default(null),
  /** Số ngày gần nhất dùng để chấm nhóm. */
  windowDays: z.number().int().min(1).max(30).default(7),
  maxAdsets: z.number().int().min(1).max(50).default(8),
  maxNewPerDay: z.number().int().min(0).max(20).default(2),
  everyMinutes: z.number().int().min(15).max(1440).default(30),
  notify: z.boolean().default(true),
  live: z.boolean().default(false),
});
export type AdsetScaleCfg = z.infer<typeof AdsetScaleConfig>;

export interface AdsetStat {
  id: string; name: string; active: boolean; spend: number; results: number; dailyBudget: number | null;
  /** Lần gần nhất nhóm này được dùng làm gốc để nhân (ISO) — chống nhân liên tục. */
  lastCopiedAt: string | null;
  /** Lúc nhóm được tạo (ISO) — để bảo vệ nhóm mới đang học. */
  createdAt?: string | null;
}
export type AdsetPlan =
  | { type: "pause_adset"; adsetId: string; reason: string }
  | { type: "copy_adset"; sourceId: string; kind: "scale" | "replace"; reason: string; replaces?: string };

const fmt = (n: number) => `${Math.round(n).toLocaleString("vi-VN")}đ`;
export const cpaOf = (s: { spend: number; results: number }) => (s.results > 0 ? s.spend / s.results : null);
export const isYoung = (s: AdsetStat, c: AdsetScaleCfg, now = Date.now()) =>
  c.minAgeHours > 0 && !!s.createdAt && now - Date.parse(s.createdAt) < c.minAgeHours * 3600_000;
export function verdict(s: AdsetStat, c: AdsetScaleCfg, now = Date.now()): "good" | "bad" | "wait" {
  const cpa = cpaOf(s);
  if (s.results >= c.goodMinResults && cpa != null && cpa <= c.goodCpa) return "good";
  if (isYoung(s, c, now)) return "wait";
  if (s.results === 0 && s.spend >= c.badSpend) return "bad";
  if (cpa != null && cpa > c.badCpa && s.spend >= (c.badCpaSpend ?? c.badSpend)) return "bad";
  return "wait";
}
const statText = (s: AdsetStat) => `tiêu ${fmt(s.spend)}, ${s.results} kết quả${s.results ? `, CPA ${fmt(s.spend / s.results)}` : ""}`;

/** Quyết định cho 1 chiến dịch (thuần, không gọi gì bên ngoài — để test). newToday = số nhóm đã nhân hôm nay trong chiến dịch. */
export function planAdsetScale(adsets: AdsetStat[], c: AdsetScaleCfg, newToday: number, now = Date.now()): AdsetPlan[] {
  const out: AdsetPlan[] = [];
  const running = adsets.filter((s) => s.active);
  let count = running.length;
  let slots = Math.max(0, c.maxNewPerDay - newToday);
  const copiedRecently = new Set(adsets.filter((s) => s.lastCopiedAt && now - Date.parse(s.lastCopiedAt) < 24 * 3600_000).map((s) => s.id));
  const bad = running.filter((s) => verdict(s, c, now) === "bad").sort((a, b) => b.spend - a.spend);
  const good = running.filter((s) => verdict(s, c, now) === "good").sort((a, b) => (cpaOf(a) ?? 0) - (cpaOf(b) ?? 0));
  // Nguồn để bù nhóm tệ: nhóm còn chạy có kết quả và CPA chấp nhận được, rẻ nhất trước.
  const donors = running.filter((s) => verdict(s, c, now) !== "bad" && s.results > 0 && (cpaOf(s) ?? Infinity) <= c.badCpa).sort((a, b) => (cpaOf(a) ?? 0) - (cpaOf(b) ?? 0));
  for (const s of bad) {
    out.push({ type: "pause_adset", adsetId: s.id, reason: `${s.name}: ${statText(s)} — ${s.results === 0 ? `tiêu ≥ ${fmt(c.badSpend)} chưa có kết quả` : `CPA > ${fmt(c.badCpa)}`}` });
    count--;
    if (c.replaceBad && slots > 0 && count < c.maxAdsets) {
      const donor = donors[0];
      out.push({ type: "copy_adset", sourceId: donor?.id ?? s.id, kind: "replace", replaces: s.id,
        reason: donor ? `Bù cho "${s.name}": nhân nhóm đang ngon nhất "${donor.name}" (${statText(donor)})` : `Bù cho "${s.name}": chưa có nhóm nào ngon — nhân lại chính nhóm này để Facebook học lại từ đầu` });
      slots--; count++;
      if (donor) copiedRecently.add(donor.id);
    }
  }
  for (const s of c.scaleUp ? good : []) {
    if (slots <= 0 || count >= c.maxAdsets) break;
    if (copiedRecently.has(s.id)) continue;
    if (s.results < (c.scaleMinResults ?? c.goodMinResults)) continue;
    out.push({ type: "copy_adset", sourceId: s.id, kind: "scale", reason: `Nhóm ngon "${s.name}": ${statText(s)} (≤ ${fmt(c.goodCpa)}, ≥ ${c.scaleMinResults ?? c.goodMinResults} chuyển đổi) — nhân thêm 1 nhóm để đẩy ngân sách` });
    slots--; count++; copiedRecently.add(s.id);
  }
  return out;
}

/** Chiến dịch do app tạo (chạy lại creative / tạo từ bài) — camp người chạy tay không có các dấu vết này. */
export function appCreatedCampaigns(bizId: string, accountIds: string[], nameContains = ""): Row[] {
  const needle = nameContains.trim().toLowerCase();
  return q.all<Row>(`SELECT c.*, x.currency acc_currency FROM campaign c JOIN ad_account x ON x.id = c.ad_account_id
    WHERE c.biz_id = ? AND c.status = 'active' AND c.platform = 'meta' AND x.whitelisted = 1
      AND (EXISTS (SELECT 1 FROM action k WHERE k.target_type = 'campaign' AND k.target_id = c.id AND k.type IN ('create_ad_from_creative', 'create_ad_from_post'))
        OR EXISTS (SELECT 1 FROM ad a JOIN ad_candidate d ON d.ad_id = a.id WHERE a.campaign_id = c.id))`, bizId)
    .filter((c) => !accountIds.length || accountIds.includes(String(c.ad_account_id)))
    .filter((c) => !needle || String(c.name ?? "").toLowerCase().includes(needle));
}

function adsetStats(bizId: string, campaignId: string, c: AdsetScaleCfg): { stats: AdsetStat[]; ads: Row[] } {
  const ads = q.all<Row>("SELECT * FROM ad WHERE campaign_id = ? AND json_extract(meta, '$.budgetOwner') = 'adset' AND json_extract(meta, '$.adsetId') IS NOT NULL", campaignId);
  const from = today(new Date(Date.now() - (c.windowDays - 1) * 86400_000));
  const by = new Map<string, AdsetStat>();
  for (const a of ads) {
    const id = String(a.meta.adsetId);
    const s = by.get(id) ?? { id, name: String(a.meta.adsetName ?? id), active: false, spend: 0, results: 0, dailyBudget: a.daily_budget ?? null, lastCopiedAt: null, createdAt: null };
    if (a.created_at && (!s.createdAt || String(a.created_at) < s.createdAt)) s.createdAt = String(a.created_at);
    const m = sumMetrics(latestDaily(bizId, a.id, from));
    s.spend += m.spend; s.results += m.results; s.active ||= a.status === "active";
    by.set(id, s);
  }
  for (const r of q.all<Row>("SELECT params, created_at FROM action WHERE target_type = 'campaign' AND target_id = ? AND type = 'duplicate_adset' AND status = 'done' ORDER BY created_at", campaignId)) {
    const s = by.get(String(r.params?.sourceAdsetId));
    if (s) s.lastCopiedAt = String(r.created_at);
  }
  return { stats: [...by.values()], ads };
}

const copyName = (src: string, campaignNames: Set<string>) => {
  const base = src.replace(/ · nhân \d{2}\/\d{2}( #\d+)?$/, "");
  const d = new Date(Date.now() + 7 * 3600_000).toISOString(); // giờ VN
  let name = `${base} · nhân ${d.slice(8, 10)}/${d.slice(5, 7)}`;
  for (let i = 2; campaignNames.has(name); i++) name = `${base} · nhân ${d.slice(8, 10)}/${d.slice(5, 7)} #${i}`;
  campaignNames.add(name);
  return name;
};

/** 1 lượt chạy của cấu hình. dryRun → chỉ liệt kê việc sẽ làm. */
export async function runAdsetScale(bizId: string, automationId: string, cfgIn: unknown, dryRun: boolean): Promise<{ text: string; lines: string[] }> {
  const c = AdsetScaleConfig.parse(cfgIn);
  const live = c.live && !dryRun;
  const killed = isKilled(bizId, "ads");
  const lines: string[] = [];
  let done = 0, evaluated = 0;
  for (const camp of appCreatedCampaigns(bizId, c.accountIds, c.campaignNameContains)) {
    const { stats, ads } = adsetStats(bizId, camp.id, c);
    if (!stats.length) continue;
    evaluated += stats.filter((s) => s.active).length;
    const newToday = q.scalar<number>("SELECT COUNT(*) FROM action WHERE target_type = 'campaign' AND target_id = ? AND type = 'duplicate_adset' AND status = 'done' AND created_at >= ?", camp.id, `${today()}T00:00:00`);
    const plan = planAdsetScale(stats, c, newToday);
    if (!plan.length) continue;
    const { c: conn } = connectorForAccount(camp.ad_account_id, "meta" as PlatformKey);
    const names = new Set(stats.map((s) => s.name));
    for (const p of plan) {
      const tag = `[${camp.name}]`;
      if (!live) { lines.push(`${tag} Sẽ ${p.type === "pause_adset" ? "TẮT" : p.kind === "scale" ? "NHÂN" : "NHÂN BÙ"}: ${p.reason}`); continue; }
      try {
        if (p.type === "pause_adset") {
          if (conn.mode !== "live" || !conn.pauseAdset) throw new Error("kết nối không hỗ trợ tắt nhóm");
          await conn.pauseAdset(p.adsetId);
          const st = stats.find((s) => s.id === p.adsetId)!;
          tx(() => {
            for (const a of ads.filter((x) => String(x.meta.adsetId) === p.adsetId)) update("ad", a.id, { status: "paused" });
            insert("action", { biz_id: bizId, actor: "rule", type: "pause_adset", target_type: "campaign", target_id: camp.id,
              params: { automationId, adsetId: p.adsetId, adsetName: st.name, spend: st.spend, results: st.results }, before: { status: "active" }, after: { status: "paused" },
              status: "done", reason: p.reason, reversible: 1, idempotency_key: `adset_scale:pause:${p.adsetId}` });
          });
          lines.push(`${tag} Đã TẮT ${p.reason}`); done++;
        } else {
          if (killed) { lines.push(`${tag} Bỏ qua nhân nhóm: đang bật dừng khẩn cấp quảng cáo`); continue; }
          if (conn.mode !== "live" || !conn.copyAdset) throw new Error("kết nối không hỗ trợ nhân nhóm");
          const src = stats.find((s) => s.id === p.sourceId)!;
          const cap = bizSettings(bizId).caps.maxTotalDailyAdBudget;
          if (src.dailyBudget && activeAdBudget(bizId) + src.dailyBudget > cap) { lines.push(`${tag} Bỏ qua nhân "${src.name}": vượt trần tổng ngân sách ngày ${fmt(cap)}`); continue; }
          const name = copyName(src.name, names);
          const res = await conn.copyAdset(p.sourceId, name, camp.acc_currency ?? "VND");
          const srcAds = new Map(ads.map((a) => [String(a.external_id), a]));
          tx(() => {
            for (const a of res.ads) {
              const o = srcAds.get(a.sourceAdExternalId);
              insert("ad", { biz_id: bizId, ad_account_id: camp.ad_account_id, platform: "meta", external_id: a.externalId, campaign_id: camp.id, name: a.name, status: "active",
                daily_budget: res.dailyBudget, post_id: o?.post_id ?? null, currency: o?.currency ?? camp.acc_currency ?? "VND",
                meta: { ...(o?.meta ?? {}), adsetId: res.adsetId, adsetName: name, budgetOwner: "adset", budgetOwnerId: res.adsetId, copiedFromAdsetId: p.sourceId } });
            }
            insert("action", { biz_id: bizId, actor: "rule", type: "duplicate_adset", target_type: "campaign", target_id: camp.id,
              params: { automationId, kind: p.kind, sourceAdsetId: p.sourceId, newAdsetId: res.adsetId, newAdsetName: name, ads: res.ads.length, ...(p.type === "copy_adset" && p.replaces ? { replaces: p.replaces } : {}) },
              before: {}, after: { status: "active", daily_budget: res.dailyBudget }, status: "done", reason: p.reason, reversible: 1, idempotency_key: `adset_scale:copy:${res.adsetId}` });
          });
          lines.push(`${tag} Đã ${p.kind === "scale" ? "NHÂN" : "NHÂN BÙ"} → "${name}" (${res.ads.length} quảng cáo, ${res.dailyBudget ? fmt(res.dailyBudget) : "?"}/ngày). ${p.reason}`); done++;
        }
      } catch (e) {
        lines.push(`${tag} LỖI ${p.type === "pause_adset" ? "tắt nhóm" : "nhân nhóm"}: ${e instanceof Error ? e.message : String(e)}`);
      }
    }
  }
  if (live && done) {
    audit(bizId, "rule", "adset_scale.ran", { type: "automation", id: automationId }, { done, lines });
    emit(bizId, "action.executed", { type: "adset_scale", target: `${done} việc` });
    if (c.notify) await sendTelegram(`🤖 Nhân nhóm / thay nhóm tệ:\n${lines.map((l) => `• ${l}`).join("\n")}`, "info").catch(() => false);
  }
  const text = lines.length ? `${live ? "LIVE" : "Chạy thử"}: ${lines.length} việc — ${lines[0]}` : `Đã chấm ${evaluated} nhóm đang chạy — chưa nhóm nào đủ điều kiện nhân / tắt`;
  return { text, lines };
}
