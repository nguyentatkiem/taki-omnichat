import { randomUUID } from "node:crypto";
import { audit, bizSettings, byId, emit, insert, isKilled, q, tx, type Row } from "@dotaka/db";
import { live } from "@dotaka/connectors";
import { AppError, decryptSecret } from "@dotaka/shared";
import { activeAdBudget, takeInterestSwaps, today } from "./ads.ts";
import { dnaAdsetTargeting } from "./ad-targeting.ts";
import { connectorForAccount, connectorForAdPublish } from "./connections.ts";

/**
 * "Quảng cáo đã chạy": đọc lại quảng cáo cũ của tài khoản (kể cả bài chạy ẩn) cùng nút + link trang đích của creative, rồi CHẠY LẠI bằng đúng creative đó.
 * Dùng lại creative_id nên nút + link đi theo nguyên vẹn và Meta không phải tạo thêm bài mới (không vướng lỗi ứng dụng ở chế độ Phát triển, 100/1885183).
 * Chiến dịch mới luôn qua cùng cổng kiểm soát với "Tạo chiến dịch": whitelist, dừng khẩn cấp, trần ngân sách ngày, giới hạn lượt tạo/ngày.
 */
const CACHE_MS = 10 * 60_000;
const cache = new Map<string, { at: number; value: PastAdsResult }>();
export const clearPastAdsCache = () => cache.clear();

export type PastCreativeRow = live.PastCreative & {
  /** Mã Trang của bài (từ mã bài), null khi không rõ. */
  pageId: string | null;
  /** Trang của bài nếu đã có trong hệ thống. */
  page: { channelId: string; name: string } | null;
  /** Chạy lại được không: Trang của bài phải nằm trong whitelist (hệ thống chỉ chạy quảng cáo cho tài sản đã chọn). */
  runnable: boolean; blockedReason: string | null;
  /** Đã thử đọc link trong bài (chỉ bài của Trang đã nối có token Trang). false + fromPost = chưa biết link, không phải "không có link". */
  linkChecked: boolean;
};
export interface PastAdsResult {
  account: { id: string; name: string; currency: string };
  creatives: PastCreativeRow[];
  adCount: number;
  /** false = Meta không cho đọc số liệu (thiếu quyền) — danh sách vẫn đủ, cột số liệu để trống. */
  statsOk: boolean;
  cachedAt: string;
}

function metaAccount(bizId: string, accountId: string): Row {
  const acc = byId<Row>("ad_account", accountId);
  if (!acc || acc.biz_id !== bizId) throw new AppError("NOT_FOUND", "Không tìm thấy tài khoản quảng cáo", 404);
  if (acc.platform !== "meta") throw new AppError("NOT_SUPPORTED", "Trang này hiện hỗ trợ Facebook (Meta Ads)");
  if (!acc.whitelisted) throw new AppError("NOT_WHITELISTED", `Tài khoản "${acc.name}" không nằm trong whitelist`);
  return acc;
}
const pageIdOfStory = (storyId: string | null | undefined) => (storyId && storyId.includes("_") ? storyId.split("_")[0] : null);

/** Quảng cáo đã chạy của 1 tài khoản, gộp theo creative. Lưu tạm 10 phút (đọc nhiều trang Graph); `refresh` đọc lại. */
export async function pastAdsFor(bizId: string, accountId: string, opts: { refresh?: boolean } = {}): Promise<PastAdsResult> {
  const acc = metaAccount(bizId, accountId);
  const hit = cache.get(acc.id);
  if (hit && !opts.refresh && Date.now() - hit.at < CACHE_MS) return hit.value;
  const { c } = connectorForAccount(acc.id, "meta");
  if (!c.listPastAds) throw new AppError("NOT_SUPPORTED", "Kết nối này chưa đọc được quảng cáo đã chạy");
  const { ads, statsOk } = await c.listPastAds(acc.external_id);
  const pages = new Map(q.all<Row>("SELECT id, name, external_id, whitelisted FROM channel WHERE biz_id = ? AND platform = 'facebook' AND kind = 'page'", bizId).map((p) => [String(p.external_id), p]));
  const creatives = live.groupPastCreatives(ads).map((g): PastCreativeRow => {
    const pageId = pageIdOfStory(g.storyId);
    const page = pageId ? pages.get(pageId) : undefined;
    const blockedReason = !pageId ? null : !page ? `Bài của Trang ${pageId} — Trang này chưa nối vào hệ thống`
      : !page.whitelisted ? `Bài của Trang “${page.name}” — Trang chưa bật trong whitelist (Trung tâm tích hợp)` : null;
    return { ...g, pageId, page: page ? { channelId: String(page.id), name: String(page.name) } : null, runnable: !blockedReason, blockedReason, linkChecked: false };
  });
  await fillLinksFromPosts(bizId, creatives);
  const value: PastAdsResult = { account: { id: acc.id, name: acc.name, currency: acc.currency ?? "VND" }, creatives, adCount: ads.length, statsOk, cachedAt: new Date().toISOString() };
  cache.set(acc.id, { at: Date.now(), value });
  return value;
}

const LINK_READS = 40;
/**
 * Creative trỏ tới bài có sẵn (bài dạng link, có nút) không cho đọc link trực tiếp: link nằm trong bài. Bài của Trang đã nối (có token Trang)
 * thì đọc link từ bài — chỉ đọc, tối đa ${LINK_READS} bài mỗi lần, lỗi thì bỏ qua (giữ "chưa biết").
 */
async function fillLinksFromPosts(bizId: string, creatives: PastCreativeRow[]) {
  const todo = creatives.filter((c) => c.fromPost && !c.link && c.storyId && c.pageId && c.runnable).slice(0, LINK_READS);
  const queue = [...todo];
  const worker = async () => {
    for (let c = queue.shift(); c; c = queue.shift()) {
      const ch = q.get<Row>("SELECT external_id, secret_ciphertext FROM channel WHERE biz_id = ? AND platform = 'facebook' AND kind = 'page' AND external_id = ?", bizId, c.pageId);
      if (!ch?.secret_ciphertext) continue;
      try {
        const m = await live.metaPostMedia(String(ch.external_id), decryptSecret(ch.secret_ciphertext as string), c.storyId!);
        c.link = m.ownLink ?? null;
        c.linkChecked = true;
      } catch { /* không đọc được bài: giữ "chưa biết" */ }
    }
  };
  await Promise.all([worker(), worker(), worker(), worker()]);
}

export interface ReuseInput {
  adAccountId: string; channelId: string;
  /** Creative đã chạy muốn chạy lại (mã creative + mã bài của nó). */
  creatives: { creativeId: string; storyId?: string | null }[];
  templateId: string | null;
  adsets: { dailyBudget: number; templateId?: string | null; name?: string }[];
  targeting?: "dna" | "template";
  name?: string; startPaused: boolean; actor: string;
}
export interface ReuseResult {
  campaignId: string; campaignExternalId: string; status: "active" | "paused"; name: string;
  adsets: { externalId: string; name: string; dailyBudget: number; ads: { externalId: string; name: string; creativeId: string }[] }[];
  note: string | null;
}

/** Số lượt tạo quảng cáo hôm nay: đề xuất đã tạo + lượt chạy lại creative (1 lần bấm = 1 lượt, dù nhiều nhóm / quảng cáo). */
function createdToday(bizId: string): number {
  const since = `${today()}T00:00:00`;
  return q.scalar<number>("SELECT COUNT(*) FROM ad_candidate WHERE biz_id = ? AND created_at >= ? AND status != 'rejected'", bizId, since)
    + q.scalar<number>("SELECT COUNT(*) FROM action WHERE biz_id = ? AND type = 'create_ad_from_creative' AND created_at >= ?", bizId, since);
}

export async function reusePastCreatives(bizId: string, p: ReuseInput): Promise<ReuseResult> {
  const acc = metaAccount(bizId, p.adAccountId);
  const ch = byId<Row>("channel", p.channelId);
  if (!ch || ch.biz_id !== bizId) throw new AppError("NOT_FOUND", "Không tìm thấy Fanpage", 404);
  if (!ch.whitelisted) throw new AppError("NOT_WHITELISTED", `Fanpage "${ch.name}" không nằm trong whitelist`);
  if (isKilled(bizId, "ads")) throw new AppError("KILLED", "Đang bật dừng khẩn cấp quảng cáo");
  if (!p.creatives.length) throw new AppError("INVALID", "Chọn ít nhất 1 quảng cáo đã chạy");
  if (new Set(p.creatives.map((x) => x.creativeId)).size !== p.creatives.length) throw new AppError("INVALID", "Một creative được chọn hai lần");
  if (!p.adsets.length) throw new AppError("INVALID", "Cần ít nhất 1 nhóm quảng cáo");
  // Bài của creative phải thuộc đúng Fanpage đã chọn: chiến dịch Tin nhắn gắn với 1 Trang, và để không chạy nhầm bài của Trang khác.
  for (const x of p.creatives) {
    const pid = pageIdOfStory(x.storyId);
    if (pid && pid !== String(ch.external_id)) throw new AppError("INVALID", `Creative ${x.creativeId} là bài của Trang khác (${pid}) — chọn đúng Fanpage hoặc bỏ creative đó`);
  }
  // Creative phải là của chính tài khoản này (đọc từ danh sách đã tải): không cho dán mã tuỳ ý.
  // Danh sách chỉ nằm trong bộ nhớ tạm của máy chủ: máy chủ khởi động lại (hoặc danh sách cũ thiếu creative vừa chọn) thì tự đọc lại từ Meta 1 lần
  // (chỉ đọc) thay vì bắt người dùng mở lại trang.
  let known = new Map((cache.get(acc.id)?.value.creatives ?? []).map((c) => [c.id, c]));
  if (!known.size || p.creatives.some((x) => !known.has(x.creativeId))) {
    known = new Map((await pastAdsFor(bizId, acc.id, { refresh: true })).creatives.map((c) => [c.id, c]));
  }
  if (!known.size) throw new AppError("INVALID", "Tài khoản này chưa có quảng cáo đã chạy nào để chạy lại");
  for (const x of p.creatives) {
    const row = known.get(x.creativeId);
    if (!row) throw new AppError("INVALID", `Creative ${x.creativeId} không nằm trong quảng cáo đã chạy của tài khoản này`);
    if (!row.runnable) throw new AppError("INVALID", `Creative ${x.creativeId}: ${row.blockedReason}`);
    // Mã bài lấy từ lần đọc Meta đã lưu, không tin giá trị trình duyệt gửi lên.
    const pid = pageIdOfStory(row.storyId);
    if (pid && pid !== String(ch.external_id)) throw new AppError("INVALID", `Creative ${x.creativeId} là bài của Trang khác (${pid}) — chọn đúng Fanpage hoặc bỏ creative đó`);
  }

  const tpl = p.templateId ? byId<Row>("ad_template", p.templateId) : null;
  if (p.templateId && (!tpl || tpl.biz_id !== bizId)) throw new AppError("NOT_FOUND", "Không tìm thấy mẫu quảng cáo", 404);
  const mainObjective = tpl?.definition?.objective ?? "messages";
  const sets: { dailyBudget: number; templateId: string | null; name?: string; targeting?: Awaited<ReturnType<typeof dnaAdsetTargeting>>[number] }[] = p.adsets.map((a) => ({ dailyBudget: a.dailyBudget, templateId: a.templateId || null, name: a.name?.trim() || undefined }));
  for (const a of sets) {
    if (!a.templateId) continue;
    const t = byId<Row>("ad_template", a.templateId);
    if (!t || t.biz_id !== bizId) throw new AppError("NOT_FOUND", "Không tìm thấy mẫu của nhóm quảng cáo", 404);
    if ((t.definition?.objective ?? "messages") !== mainObjective) throw new AppError("INVALID", `Mẫu "${t.name}" khác mục tiêu chiến dịch — các nhóm trong 1 chiến dịch phải cùng mục tiêu`);
  }

  // Chạy lại GIỮ ĐÚNG sự kiện tối ưu của nhóm quảng cáo gốc (vd. chuyển đổi tùy chỉnh "vào trang /thanks"), không lấy sự kiện của mẫu:
  // mẫu từng đặt "Đăng ký xong" mà pixel không bao giờ bắn → nhóm mới tối ưu theo sự kiện 0 lượt, không ra kết quả (camp 20261112_AIScaleUp).
  const srcConv = mainObjective === "sales" ? p.creatives.map((x) => known.get(x.creativeId)?.conversion).find((c) => !!c) ?? null : null;
  const keepConv = (d: any) => (srcConv && d ? { ...d, pixelId: srcConv.pixelId ?? d.pixelId ?? null, conversionEvent: srcConv.customConversionId ? null : srcConv.conversionEvent, customConversionId: srcConv.customConversionId } : d);
  const s = bizSettings(bizId);
  const total = sets.reduce((a, x) => a + x.dailyBudget, 0);
  if (!p.startPaused && activeAdBudget(bizId) + total > s.caps.maxTotalDailyAdBudget) throw new AppError("CAP_EXCEEDED", `Vượt trần tổng ngân sách ngày ${s.caps.maxTotalDailyAdBudget.toLocaleString("vi-VN")}đ`);
  if (createdToday(bizId) >= s.caps.maxAdsCreatedPerDay) throw new AppError("CAP_EXCEEDED", `Đã đạt giới hạn ${s.caps.maxAdsCreatedPerDay} lượt tạo quảng cáo/ngày (Cài đặt → Giới hạn)`);

  if (p.targeting === "dna") {
    const list = await dnaAdsetTargeting(bizId, sets.length, acc.id);
    sets.forEach((a, i) => { if (!a.templateId) a.targeting = list[i]; });
  }
  const { c } = await connectorForAdPublish(acc.id, ch.external_id, "meta");
  if (!c.createCampaignFromCreatives) throw new AppError("NOT_SUPPORTED", "Kết nối này chưa hỗ trợ chạy lại quảng cáo đã chạy");
  const name = p.name?.trim() || `${today().replace(/-/g, "")}_${String(ch.name ?? "TAKI").replace(/\s+/g, "")}_chaylai_${sets.length}nhom_${p.creatives.length}bai_${tpl?.name ?? "msg"}`;
  const res = await c.createCampaignFromCreatives({
    name, template: keepConv(tpl?.definition), accountExternalId: acc.external_id, pageExternalId: ch.external_id, startPaused: p.startPaused, currency: acc.currency,
    creatives: p.creatives.map((x) => ({ creativeId: x.creativeId, storyId: known.get(x.creativeId)?.storyId ?? null })),
    adsets: sets.map((a) => ({
      dailyBudget: a.dailyBudget, name: a.name,
      // Tệp DNA chỉ thay phần nhắm mục tiêu; vị trí hiển thị… vẫn theo mẫu của nhóm / của chiến dịch.
      template: a.targeting ? keepConv({ ...((a.templateId ? byId<Row>("ad_template", a.templateId)?.definition : tpl?.definition) ?? {}), ...a.targeting })
        : a.templateId ? keepConv(byId<Row>("ad_template", a.templateId)?.definition) : undefined,
    })),
  }, `reuse:${randomUUID()}`);

  const status = res.status ?? (p.startPaused ? "paused" : "active");
  const activationError = (res.meta as any)?.activationError as string | undefined;
  const swap = takeInterestSwaps(bizId, res.meta);
  const creativeOf = new Map(p.creatives.map((x, j) => [j, x.creativeId]));
  let campaignId = "";
  tx(() => {
    let campaign = q.get<Row>("SELECT id FROM campaign WHERE ad_account_id = ? AND external_id = ?", acc.id, res.campaignExternalId);
    if (!campaign) campaign = insert("campaign", { biz_id: bizId, ad_account_id: acc.id, platform: "meta", external_id: res.campaignExternalId, name, objective: mainObjective, status, daily_budget: null, target_cpa: tpl?.definition?.targetCpa ?? null });
    campaignId = campaign.id as string;
    for (const [i, set] of res.adsets.entries()) {
      for (const [j, a] of set.ads.entries()) {
        if (q.get("SELECT id FROM ad WHERE ad_account_id = ? AND external_id = ?", acc.id, a.externalId)) continue;
        insert("ad", { biz_id: bizId, ad_account_id: acc.id, platform: "meta", external_id: a.externalId, campaign_id: campaign.id, name: a.name, status, daily_budget: set.dailyBudget, post_id: null, currency: acc.currency,
          meta: { ...swap.meta, adsetId: set.externalId, adsetName: set.name, budgetOwner: "adset", budgetOwnerId: set.externalId, reusedCreativeId: creativeOf.get(j) ?? null, ...(sets[i]?.targeting?.persona ? { dnaPersona: sets[i].targeting!.persona } : {}) } });
      }
    }
    insert("action", { biz_id: bizId, actor: p.actor, type: "create_ad_from_creative", target_type: "campaign", target_id: campaign.id, params: { creatives: p.creatives.map((x) => x.creativeId), adsets: res.adsets.length, ...(srcConv ? { conversion: srcConv } : {}), ...(swap.swaps.length ? { interestSwaps: swap.swaps } : {}) },
      before: {}, after: { status, daily_budget: total }, status: "done",
      reason: `${activationError ? `Chạy lại creative cũ (tạm dừng) — chưa bật được: ${activationError}` : `Chạy lại ${p.creatives.length} quảng cáo đã chạy × ${res.adsets.length} nhóm`}${swap.note}`, reversible: 1, idempotency_key: `reuse:${res.campaignExternalId}` });
  });
  audit(bizId, p.actor, "ad.reuse_creatives", { type: "campaign", id: campaignId }, { account: acc.name, page: ch.name, creatives: p.creatives.length, adsets: res.adsets.length, total, startPaused: p.startPaused });
  emit(bizId, "action.executed", { type: "create_ad_from_creative", target: name });
  return {
    campaignId, campaignExternalId: res.campaignExternalId, status, name,
    adsets: res.adsets.map((set) => ({ externalId: set.externalId, name: set.name, dailyBudget: set.dailyBudget, ads: set.ads.map((a, j) => ({ externalId: a.externalId, name: a.name, creativeId: creativeOf.get(j) ?? "" })) })),
    note: activationError ? `Đã tạo nhưng chưa bật được (đang tạm dừng): ${activationError}` : swap.note.replace(/^ · /, "") || null,
  };
}
