import { graphGet } from "./graph.ts";
import type { AdObjective } from "./objectives.ts";

/**
 * Which post can run with which objective — ported from TakiAcademy-AI/ads-os (lib/ads/post-fitness.ts + pages.ts).
 * Pure scoring over data fetched in one call. `is_eligible_for_promotion` is deliberately NOT used: ads-os found it
 * false for 0/90 posts across 6 Pages, including posts running real ads.
 * Confidence of each rule: [thực tế] follows from a required Facebook parameter; [kinh nghiệm] is a heuristic.
 */
export interface PostDetail {
  id: string; message: string; createdTime: string; permalink: string | null; image: string | null;
  statusType: string | null; mediaType: string | null; attachmentUrl: string | null;
  reactions: number; comments: number; shares: number;
  /** Số tương tác không đọc được trực tiếp (token thiếu pages_read_user_content): "insights" = lấy từ insights (có thể thấp hơn thực tế), "none" = không đọc được. */
  social?: "insights" | "none";
}
export type FitVerdict = "good" | "ok" | "warn" | "blocked";
export interface ObjectiveFit { objective: AdObjective; verdict: FitVerdict; reason: string }
export interface PostFitness { engagement: number; commentShare: number; kind: "reel" | "video" | "photo" | "link" | "text"; externalLink: string | null; byObjective: Record<"messages" | "engagement" | "sales", ObjectiveFit> }

export const FIT_LABEL: Record<FitVerdict, string> = { good: "Phù hợp", ok: "Chạy được", warn: "Cân nhắc", blocked: "Không chạy được" };

const POST_FIELDS = ["id", "message", "created_time", "permalink_url", "full_picture", "status_type", "attachments{media_type,type,unshimmed_url}", "shares"];
const SOCIAL_FIELDS = ["comments.summary(true).limit(0)", "reactions.summary(true).limit(0)"];
const INSIGHT_FIELD = "insights.metric(post_reactions_by_type_total,post_activity_by_action_type)";
/**
 * `comments` / `reactions` của bài là nội dung người dùng tạo: Facebook đòi quyền `pages_read_user_content` (hoặc Page Public Content Access) —
 * token người dùng hệ thống chỉ cấp `pages_read_engagement` bị lỗi (#10) và cả danh sách bài không tải được dù đọc bài vẫn được.
 */
export const userContentDenied = (e: unknown) => /\(#10\)|pages_read_user_content|Page Public Content Access/i.test(e instanceof Error ? e.message : String(e));
/** Trang đã biết bị từ chối → các lần sau đi thẳng đường insights (1 giờ), không gọi lần hỏng rồi mới thử lại. */
const denied = new Map<string, number>();
const DENIED_MS = 3600_000;

/** Số tương tác từ insights của bài: post_activity_by_action_type ({like, comment, share}) và post_reactions_by_type_total. */
function socialFromInsights(p: any): { reactions: number; comments: number } {
  const m: Record<string, any> = {};
  for (const i of p.insights?.data ?? []) m[i.name] = i.values?.[0]?.value;
  const act = m.post_activity_by_action_type ?? {};
  const byType = m.post_reactions_by_type_total ?? {};
  const sum = Object.values(byType).reduce<number>((a, v) => a + (Number(v) || 0), 0);
  return { reactions: sum || Number(act.like) || 0, comments: Number(act.comment) || 0 };
}

export async function fetchPostsDetailed(pageToken: string, pageId: string, limit = 25): Promise<PostDetail[]> {
  return (await fetchPostsPage(pageToken, pageId, { limit })).posts;
}
/**
 * 1 trang bài đã đăng. `after` = con trỏ trang kế (Facebook trả trong paging.cursors.after), `until` = chỉ lấy bài đăng
 * TRƯỚC thời điểm này (giây unix) — để nhảy thẳng về bài cũ. `after` trả về null khi đã hết bài.
 */
export async function fetchPostsPage(pageToken: string, pageId: string, opts: { limit?: number; after?: string | null; until?: number | null } = {}): Promise<{ posts: PostDetail[]; after: string | null }> {
  const extra: Record<string, unknown> = { limit: opts.limit ?? 25 };
  if (opts.after) extra.after = opts.after;
  if (opts.until) extra.until = opts.until; // phải gửi kèm cả khi có `after`: thiếu `until`, con trỏ trang kế quay về bài mới nhất
  const get = (fields: string[]) => graphGet(pageToken, `${pageId}/published_posts`, { fields: fields.join(","), ...extra });
  let social: PostDetail["social"] = undefined;
  let r: any;
  if (Date.now() - (denied.get(pageId) ?? 0) < DENIED_MS) social = "insights";
  else {
    try { r = await get([...POST_FIELDS, ...SOCIAL_FIELDS]); }
    catch (e) {
      if (!userContentDenied(e)) throw e;
      denied.set(pageId, Date.now());
      social = "insights";
    }
  }
  if (social === "insights") {
    try { r = await get([...POST_FIELDS, INSIGHT_FIELD]); }
    catch { r = await get(POST_FIELDS); social = "none"; } // cả insights cũng không đọc được: vẫn hiện bài, tương tác = 0
  }
  const posts = (r.data ?? []).map((p: any): PostDetail => {
    const att = p.attachments?.data?.[0];
    const sc = social === "insights" ? socialFromInsights(p) : social === "none" ? { reactions: 0, comments: 0 } : { reactions: p.reactions?.summary?.total_count ?? 0, comments: p.comments?.summary?.total_count ?? 0 };
    return {
      id: String(p.id), message: String(p.message ?? ""), createdTime: p.created_time, permalink: p.permalink_url ?? null, image: p.full_picture ?? null,
      statusType: p.status_type ?? null, mediaType: att?.media_type ?? att?.type ?? null, attachmentUrl: att?.unshimmed_url ?? null,
      reactions: sc.reactions, comments: sc.comments, shares: p.shares?.count ?? 0, ...(social ? { social } : {}),
    };
  });
  return { posts, after: r.paging?.next && r.paging?.cursors?.after ? String(r.paging.cursors.after) : null };
}

/** Only a link OUTSIDE Facebook is somewhere a conversion ad can send people. */
export function externalLinkOf(url: string | null): string | null {
  if (!url) return null;
  try {
    const h = new URL(url).hostname.replace(/^www\./, "");
    return /(^|\.)(facebook\.com|fb\.com|fb\.watch|instagram\.com)$/.test(h) ? null : url;
  } catch { return null; }
}

function kindOf(p: PostDetail): PostFitness["kind"] {
  const url = p.attachmentUrl ?? "";
  if (/\/reel\//.test(url)) return "reel";
  if (p.statusType === "added_video" || p.mediaType === "video") return "video";
  if (externalLinkOf(p.attachmentUrl)) return "link";
  if (p.statusType === "added_photos" || p.mediaType === "photo") return "photo";
  return "text";
}

/** Video / reel (lọc "chỉ video" trong trình quảng cáo nhanh). */
export const isVideoPost = (p: PostDetail) => { const k = kindOf(p); return k === "video" || k === "reel"; };

export function assessPost(p: PostDetail, median = 0): PostFitness {
  const engagement = p.reactions + p.comments + p.shares;
  const commentShare = engagement > 0 ? p.comments / engagement : 0;
  const externalLink = externalLinkOf(p.attachmentUrl);
  // [kinh nghiệm] people already asking in comments = messaging intent; Reels DO run Tin nhắn once MESSAGE_PAGE is set.
  const messages: ObjectiveFit = p.comments >= 2 && commentShare >= 0.25
    ? { objective: "messages", verdict: "good", reason: `${p.comments} bình luận trên ${engagement} tương tác — đã có người chủ động hỏi, mục tiêu Tin nhắn thường rẻ hơn.` }
    : { objective: "messages", verdict: "ok", reason: "Chạy được. Chưa thấy dấu hiệu người xem muốn hỏi nên chưa chắc rẻ." };
  // [thực tế] Chuyển đổi sends people to a WEBSITE; no external link = nowhere to go and nothing for the pixel.
  const sales: ObjectiveFit = externalLink
    ? { objective: "sales", verdict: "good", reason: `Có trang đích: ${externalLink.slice(0, 60)}` }
    : { objective: "sales", verdict: "blocked", reason: "Bài không có link ra ngoài Facebook nên chưa có chỗ dẫn khách tới — quảng cáo Chuyển đổi cần bài có link tới trang đăng ký (pixel chỉ ghi nhận kết quả, không thay cho link; không phải lỗi pixel). Chọn bài có link, hoặc đổi mẫu sang Tin nhắn." };
  // [kinh nghiệm] compared with THIS Page's typical engagement, not an absolute number.
  const eng: ObjectiveFit = median > 0 && engagement >= Math.max(3, median * 2)
    ? { objective: "engagement", verdict: "good", reason: `${engagement} tương tác — cao hơn hẳn mức thường của Page (${median}).` }
    : engagement === 0
      ? { objective: "engagement", verdict: "warn", reason: "Chưa có tương tác tự nhiên nào — đổ tiền vào thường chỉ mua được lượt hiển thị." }
      : { objective: "engagement", verdict: "ok", reason: `${engagement} tương tác tự nhiên.` };
  return { engagement, commentShare, kind: kindOf(p), externalLink, byObjective: { messages, engagement: eng, sales } };
}

const medianOf = (xs: number[]) => {
  if (!xs.length) return 0;
  const s = [...xs].sort((a, b) => a - b), m = Math.floor(s.length / 2);
  return s.length % 2 ? s[m] : Math.round((s[m - 1] + s[m]) / 2);
};

/** Assess a batch: "high" only means something compared with the Page's own median. */
export function assessPosts(posts: PostDetail[]) {
  const median = medianOf(posts.map((p) => p.reactions + p.comments + p.shares));
  const out = posts.map((p) => {
    const fitness = assessPost(p, median);
    const good = (["sales", "messages", "engagement"] as const).find((o) => fitness.byObjective[o].verdict === "good") ?? null;
    return { ...p, fitness, best: good as AdObjective | null };
  });
  const notes: string[] = [];
  if (posts.some((p) => p.social === "insights")) notes.push("Chưa đọc trực tiếp được bình luận / cảm xúc (token thiếu quyền pages_read_user_content) — số tương tác lấy từ insights nên có thể thấp hơn thực tế.");
  else if (posts.some((p) => p.social === "none")) notes.push("Chưa đọc được số tương tác (token thiếu quyền pages_read_user_content và read_insights) — tương tác hiện 0, không phản ánh thực tế.");
  if (posts.length && median < 3) notes.push(`Tương tác tự nhiên của Page rất thấp (mức giữa ${median}/bài) — thứ tự bài chỉ nên tham khảo.`);
  if (posts.length && posts.every((p) => !externalLinkOf(p.attachmentUrl))) notes.push("Không bài nào có link ra ngoài Facebook nên mục tiêu Chuyển đổi không chạy được với bài nào.");
  return { posts: out, medianEngagement: median, note: notes.join(" ") || null };
}
