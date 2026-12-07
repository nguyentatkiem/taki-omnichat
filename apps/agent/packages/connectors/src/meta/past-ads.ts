import { CONVERSION_ACTIONS, countConversions, mapObjective } from "./conversions.ts";
import { graphAll } from "./graph.ts";
import { externalLinkOf } from "./posts.ts";

/**
 * Quảng cáo ĐÃ CHẠY của 1 tài khoản (kể cả quảng cáo chạy ẩn — bài chỉ hiện trong quảng cáo, không đăng lên Trang) kèm creative của nó:
 * nút kêu gọi, link trang đích, chữ, hình, mã bài. Chạy lại bằng đúng creative_id đó thì nút + link đi theo và Meta không phải tạo thêm bài mới
 * (nên không vướng lỗi 100/1885183 khi ứng dụng ở chế độ Phát triển).
 */
export interface PastAd {
  adId: string; name: string; status: string; createdTime: string | null;
  campaign: { id: string; name: string; objective: string };
  adset: { id: string; name: string; conversion: PastConversion | null };
  creative: PastCreativeInfo | null;
  stats: PastStats;
}
export interface PastCreativeInfo {
  id: string; name: string | null;
  /** Loại nút (SIGN_UP, LEARN_MORE, SHOP_NOW…); null = quảng cáo không có nút. */
  cta: string | null;
  /** Trang đích (ngoài Facebook) hiện trên quảng cáo; null = không có link. */
  link: string | null;
  message: string | null; headline: string | null;
  image: string | null; videoId: string | null;
  /** Bài mà quảng cáo hiển thị: <mã Trang>_<mã bài>, kể cả bài quảng cáo ẩn. */
  storyId: string | null;
  /** creative chỉ trỏ tới 1 bài có sẵn (không tự mang cấu trúc): nút + link nằm TRONG bài, creative không cho đọc link → cần đọc bài (token Trang) mới biết. */
  fromPost: boolean;
  kind: "video" | "image" | "link" | "post";
}
/** Sự kiện mà nhóm quảng cáo gốc tối ưu (promoted_object) — chạy lại giữ đúng sự kiện này. null = không phải nhóm Chuyển đổi theo pixel. */
export interface PastConversion { pixelId: string | null; conversionEvent: string | null; customConversionId: string | null }
export function pastConversionOf(adset: any): PastConversion | null {
  const po = adset?.promoted_object;
  if (!po) return null;
  const customConversionId = text(po.custom_conversion_id);
  const ev = text(po.custom_event_type);
  const conversionEvent = ev && ev !== "OTHER" ? ev : null;
  if (!customConversionId && !conversionEvent) return null;
  return { pixelId: text(po.pixel_id), conversionEvent, customConversionId };
}
export interface PastStats { spend: number; impressions: number; clicks: number; results: number; cpa: number | null }
export const NO_STATS: PastStats = { spend: 0, impressions: 0, clicks: 0, results: 0, cpa: null };

/** Cột Graph cần lấy cho 1 quảng cáo (creative lấy cả cấu trúc bài để đọc được nút + link). */
export const PAST_AD_FIELDS = "id,name,effective_status,created_time,adset{id,name,promoted_object},campaign{id,name,objective},"
  + "creative{id,name,call_to_action_type,object_story_id,effective_object_story_id,object_story_spec,asset_feed_spec,thumbnail_url,image_url,video_id,body,title,link_url,object_url}";
/** Mọi trạng thái đã từng chạy (kể cả đã lưu trữ); chỉ loại quảng cáo đã xoá. */
export const PAST_AD_STATUSES = ["ACTIVE", "PAUSED", "CAMPAIGN_PAUSED", "ADSET_PAUSED", "ARCHIVED", "WITH_ISSUES", "DISAPPROVED", "PENDING_REVIEW", "IN_PROCESS"];

const text = (v: unknown): string | null => (typeof v === "string" && v.trim() ? v.trim() : null);

/** creative (Graph) → thông tin cần để xem và để chạy lại. null khi quảng cáo không có creative. */
export function pastCreativeOf(c: any): PastCreativeInfo | null {
  if (!c?.id) return null;
  const spec = c.object_story_spec ?? {};
  const data = spec.video_data ?? spec.link_data ?? spec.photo_data ?? null;
  const feed = c.asset_feed_spec ?? {};
  const cta = data?.call_to_action;
  const ctaType = text(cta?.type) ?? text(c.call_to_action_type) ?? text(feed.call_to_action_types?.[0]);
  // Chỉ link ra NGOÀI Facebook mới là trang đích (link_url của creative bài thường là chính đường dẫn bài).
  const link = [cta?.value?.link, data?.link, feed.link_urls?.[0]?.website_url, c.link_url, c.object_url]
    .map((u) => externalLinkOf(text(u))).find((u): u is string => !!u) ?? null;
  const videoId = text(data?.video_id) ?? text(c.video_id);
  const image = text(data?.picture) ?? text(data?.image_url) ?? text(c.image_url) ?? text(c.thumbnail_url);
  return {
    id: String(c.id), name: text(c.name),
    cta: ctaType && ctaType !== "NO_BUTTON" ? ctaType : null,
    link,
    message: text(data?.message) ?? text(c.body) ?? text(feed.bodies?.[0]?.text),
    headline: text(data?.name) ?? text(data?.title) ?? text(c.title) ?? text(feed.titles?.[0]?.text),
    image, videoId,
    storyId: text(c.effective_object_story_id) ?? text(c.object_story_id),
    fromPost: !c.object_story_spec && !c.asset_feed_spec && !!(c.effective_object_story_id || c.object_story_id),
    kind: videoId ? "video" : link ? "link" : image ? "image" : "post",
  };
}

/** Số liệu cả đời của 1 quảng cáo (hàng insights) → chi tiêu, kết quả theo mục tiêu của chiến dịch, CPA. */
export function pastStatsOf(row: any, campaignObjective: string): PastStats {
  if (!row) return { ...NO_STATS };
  const spend = Math.round(Number(row.spend ?? 0));
  const results = countConversions(row.actions, CONVERSION_ACTIONS[mapObjective(campaignObjective)] ?? CONVERSION_ACTIONS.messages).count;
  return { spend, impressions: Number(row.impressions ?? 0), clicks: Number(row.clicks ?? 0), results, cpa: results > 0 ? Math.round(spend / results) : null };
}

export function pastAdFromGraph(a: any, insight?: any): PastAd {
  const objective = String(a.campaign?.objective ?? "");
  return {
    adId: String(a.id), name: String(a.name ?? ""), status: String(a.effective_status ?? ""), createdTime: text(a.created_time),
    campaign: { id: String(a.campaign?.id ?? ""), name: String(a.campaign?.name ?? ""), objective },
    adset: { id: String(a.adset?.id ?? ""), name: String(a.adset?.name ?? ""), conversion: pastConversionOf(a.adset) },
    creative: pastCreativeOf(a.creative),
    stats: pastStatsOf(insight, objective),
  };
}

/** 1 creative = 1 dòng ở trang "Quảng cáo đã chạy": gộp các quảng cáo dùng chung creative (3 nhóm × 1 bài = 3 quảng cáo, 1 creative). */
export interface PastCreative extends PastCreativeInfo {
  /** Mục tiêu của chiến dịch gần nhất dùng creative này (đã quy về Chuyển đổi / Truy cập / Tin nhắn / Tương tác). */
  objective: "sales" | "traffic" | "messages" | "engagement";
  ads: { adId: string; name: string; status: string; campaignId: string; campaignName: string; adsetName: string; createdTime: string | null }[];
  lastRun: string | null;
  /** Sự kiện tối ưu của lần chạy gần nhất (nhóm quảng cáo gốc); null = không phải Chuyển đổi theo pixel. */
  conversion: PastConversion | null;
  stats: PastStats;
}
const OBJ: Record<string, PastCreative["objective"]> = { sales: "sales", leads: "sales", traffic: "traffic", messages: "messages", engagement: "engagement", video_views: "engagement", awareness: "engagement" };

export function groupPastCreatives(ads: PastAd[]): PastCreative[] {
  const by = new Map<string, PastCreative>();
  for (const a of ads) {
    if (!a.creative) continue;
    let g = by.get(a.creative.id);
    if (!g) {
      g = { ...a.creative, objective: OBJ[mapObjective(a.campaign.objective)] ?? "messages", ads: [], lastRun: null, conversion: a.adset.conversion, stats: { ...NO_STATS } };
      by.set(a.creative.id, g);
    }
    g.ads.push({ adId: a.adId, name: a.name, status: a.status, campaignId: a.campaign.id, campaignName: a.campaign.name, adsetName: a.adset.name, createdTime: a.createdTime });
    if (a.createdTime && (!g.lastRun || a.createdTime > g.lastRun)) { g.lastRun = a.createdTime; g.objective = OBJ[mapObjective(a.campaign.objective)] ?? g.objective; g.conversion = a.adset.conversion; }
    g.stats = { ...g.stats, spend: g.stats.spend + a.stats.spend, impressions: g.stats.impressions + a.stats.impressions, clicks: g.stats.clicks + a.stats.clicks, results: g.stats.results + a.stats.results };
  }
  const out = [...by.values()];
  for (const g of out) g.stats.cpa = g.stats.results > 0 ? Math.round(g.stats.spend / g.stats.results) : null;
  // Gần đây nhất lên trước; chi tiêu nhiều xếp trước khi cùng ngày.
  return out.sort((x, y) => (y.lastRun ?? "").localeCompare(x.lastRun ?? "") || y.stats.spend - x.stats.spend);
}

/**
 * Đọc quảng cáo đã chạy của tài khoản (chỉ đọc). Số liệu là lượt đọc riêng: lỗi/thiếu quyền insights không làm mất danh sách, chỉ mất cột số liệu.
 * `maxAds` chặn số quảng cáo đọc (mỗi trang 50 vì creative kèm cấu trúc bài khá nặng — trang to dễ bị Meta báo "giảm bớt dữ liệu").
 */
export async function listPastAds(token: string, accountExternalId: string, maxAds = 500): Promise<{ ads: PastAd[]; statsOk: boolean }> {
  const act = accountExternalId.startsWith("act_") ? accountExternalId : `act_${accountExternalId}`;
  const rows = await graphAll(token, `${act}/ads`, { fields: PAST_AD_FIELDS, filtering: [{ field: "effective_status", operator: "IN", value: PAST_AD_STATUSES }], limit: 50 }, Math.ceil(maxAds / 50));
  const insights = new Map<string, any>();
  let statsOk = true;
  try {
    for (const r of await graphAll(token, `${act}/insights`, { level: "ad", fields: "ad_id,spend,impressions,clicks,actions", date_preset: "maximum", limit: 500 }, 10)) insights.set(String(r.ad_id), r);
  } catch { statsOk = false; }
  return { ads: rows.slice(0, maxAds).map((a) => pastAdFromGraph(a, insights.get(String(a.id)))), statsOk };
}
