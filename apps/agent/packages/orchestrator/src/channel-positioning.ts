import { z } from "zod";
import { audit, byId, emit, q, update, type Row } from "@dotaka/db";
import { generate } from "@dotaka/llm-gateway";
import { AppError, logger, nowIso } from "@dotaka/shared";
import { scrapePagePostsInBox, type ScrapedPagePost } from "./fb-browser.ts";

/**
 * Định vị của TỪNG KÊNH, bên cạnh DNA của cả doanh nghiệp.
 *
 * DNA nói doanh nghiệp là ai. Nhưng một doanh nghiệp chạy nhiều Page với vai khác nhau: Page này nói với chủ
 * doanh nghiệp, Page kia nói với học viên mới; giọng khác, chủ đề khác, điều cấm khác. Trước đây brief của
 * Lái tự động chỉ có DNA nên mọi kênh viết na ná nhau.
 *
 * Lưu trong channel.meta.positioning — cột JSON sẵn có, không đổi schema.
 */

/** Trần độ dài từng ô — trang Kênh đăng dùng đúng các số này để đếm ký tự (apps/web Channels.tsx). */
export const POS_LIMITS = { positioning: 2000, audience: 1500, voice: 1500, avoid: 2000, topic: 300, topics: 100 } as const;
const POS_LABEL: Record<string, string> = { positioning: "Định vị kênh", audience: "Khán giả", voice: "Giọng", avoid: "Tránh", topics: "Hàng đợi chủ đề", videoSkills: "Skill video", videoSubs: "Phụ đề video", hashtags: "Hashtag cố định" };

const HASHTAG_RE = /^#(?=[\p{N}_]*\p{L})[\p{L}\p{N}_]{1,60}$/u;

export const Positioning = z.object({
  /** Kênh này nói về cái gì, cho ai, khác các kênh còn lại chỗ nào. */
  positioning: z.string().max(POS_LIMITS.positioning).default(""),
  audience: z.string().max(POS_LIMITS.audience).default(""),
  voice: z.string().max(POS_LIMITS.voice).default(""),
  /** Điều kênh này TRÁNH: chủ đề, cách nói, cam kết không được hứa. */
  avoid: z.string().max(POS_LIMITS.avoid).default(""),
  /** Hàng đợi chủ đề: hết thì agent tự nghĩ theo định vị. */
  topics: z.array(z.string().max(POS_LIMITS.topic)).max(POS_LIMITS.topics).default([]),
  /** Skill kịch bản video (key) agent Video PHẢI theo cho kênh này, vd "hon-nhan-dao-ly-script"; rỗng = mọi skill đang bật. */
  videoSkills: z.array(z.string().trim().min(1).max(80)).max(5).default([]),
  /** Kiểu phụ đề video của kênh: karaoke = 3 chữ IN HOA, chữ đang nói tô vàng, không hook/CTA trên hình (chuẩn kênh đạo lý mẫu). */
  videoSubs: z.enum(["classic", "karaoke"]).default("classic"),
  /**
   * Xoay vòng ĐỊNH DẠNG video theo khối: mỗi khối `blockSize` video dùng 1 nhóm skill (vd 10 video đi bộ nói đạo lý → 10 video lái xe
   * nói đạo lý → lặp lại). `startGroup` = nhóm của khối đầu tiên. Không đặt = xoay skill theo từng chiến dịch như cũ.
   */
  videoRotation: z.object({
    blockSize: z.number().int().min(1).max(50).default(10),
    groups: z.array(z.array(z.string().trim().min(1).max(80)).min(1).max(5)).min(2).max(4),
    startGroup: z.number().int().min(0).max(3).default(0),
  }).optional(),
  /** Bộ hashtag CỐ ĐỊNH của kênh (chuẩn kênh mẫu): hệ thống tự gắn đúng bộ này vào caption, không để agent thay hay thêm. */
  hashtags: z.array(z.string().trim().regex(HASHTAG_RE, "Hashtag dạng #TuKhoa, không dấu cách")).max(10).default([]),
  updatedAt: z.string().optional(),
  /** Do Sếp nhập tay hay do hệ thống quét bài cũ mà đề xuất. */
  source: z.enum(["manual", "scan"]).optional(),
});
export type Positioning = z.infer<typeof Positioning>;

const EMPTY: Positioning = { positioning: "", audience: "", voice: "", avoid: "", topics: [], videoSkills: [], videoSubs: "classic", hashtags: [] };

export function channelPositioning(channelId: string): Positioning {
  const ch = byId<Row>("channel", channelId);
  const p = (ch?.meta as Row | undefined)?.positioning;
  if (!p) return { ...EMPTY };
  const r = Positioning.safeParse(p);
  return r.success ? r.data : { ...EMPTY };
}

/** Kiểm dữ liệu Sếp nhập; sai thì nói rõ ô nào, dài bao nhiêu — không trả "Dữ liệu không hợp lệ" chung chung. */
export function parsePositioningPatch(body: unknown): Partial<Positioning> {
  const r = Positioning.partial().safeParse(body ?? {});
  // Chỉ giữ các ô Sếp gửi: zod vẫn điền giá trị mặc định cho ô vắng mặt → lưu một ô sẽ xoá trắng các ô còn lại.
  if (r.success) return Object.fromEntries(Object.entries(r.data).filter(([k]) => Object.hasOwn((body ?? {}) as object, k))) as Partial<Positioning>;
  const msgs = r.error.issues.map((i) => {
    const [k, idx] = i.path;
    const label = POS_LABEL[String(k)] ?? String(k);
    if (i.code === "too_big" && k === "topics" && idx === undefined) return `${label}: tối đa ${POS_LIMITS.topics} chủ đề`;
    if (i.code === "too_big") return `${label}${typeof idx === "number" ? ` (dòng ${idx + 1})` : ""}: dài quá, tối đa ${(i as any).maximum} ký tự`;
    return `${label}: ${i.message}`;
  });
  throw new AppError("VALIDATION", [...new Set(msgs)].join(" · "), 400, r.error.issues);
}

export function saveChannelPositioning(bizId: string, channelId: string, patch: Partial<Positioning>, actor: string): Positioning {
  const ch = byId<Row>("channel", channelId);
  if (!ch || ch.biz_id !== bizId) throw new AppError("NOT_FOUND", "Không thấy kênh", 404);
  const next = Positioning.parse({ ...channelPositioning(channelId), ...parsePositioningPatch(patch), updatedAt: nowIso() });
  update("channel", channelId, { meta: { ...(ch.meta ?? {}), positioning: next } });
  audit(bizId, actor, "channel.positioning_saved", { type: "channel", id: channelId }, { source: next.source ?? "manual", topics: next.topics.length });
  emit(bizId, "channel.updated", { channelId });
  return next;
}

/** Lấy chủ đề đầu hàng đợi và bỏ nó ra — hết hàng đợi thì null, agent tự nghĩ theo định vị. */
export function takeNextTopic(bizId: string, channelId: string, actor = "autopilot"): string | null {
  const p = channelPositioning(channelId);
  if (!p.topics.length) return null;
  const [next, ...rest] = p.topics;
  saveChannelPositioning(bizId, channelId, { ...p, topics: rest }, actor);
  return next;
}

/**
 * Các dòng brief cho agent viết nội dung của kênh này. Chưa đặt định vị → mảng rỗng, brief giữ nguyên như trước.
 * Đây là lý do thêm định vị kênh KHÔNG đổi hành vi của kênh chưa cấu hình.
 */
export function positioningBrief(p: Positioning, topic?: string | null): string[] {
  const end = (t: string) => t.trim().replace(/[.\s]+$/, ""); // văn bản Sếp nhập hay đã có dấu chấm cuối, tránh ".."
  return [
    p.positioning ? `ĐỊNH VỊ KÊNH NÀY: ${p.positioning}` : "",
    p.audience ? `Khán giả của kênh: ${end(p.audience)}.` : "",
    p.voice ? `Giọng của kênh: ${end(p.voice)}.` : "",
    p.avoid ? `Kênh này TRÁNH: ${end(p.avoid)}.` : "",
    topic ? `Chủ đề lần này (lấy từ hàng đợi của kênh): ${end(topic)}.` : "",
    p.videoSkills.length ? `Kịch bản video của kênh này viết ĐÚNG công thức skill: ${p.videoSkills.join(", ")}.` : "",
    p.hashtags.length ? `Hashtag của kênh (cố định, đúng thứ tự, không thay, không thêm): ${p.hashtags.join(" ")}.` : "",
  ].filter(Boolean);
}

/** Khán giả + giọng của kênh cho bước chấm Review (rỗng → chấm theo DNA chung như trước). */
export type ChannelAudience = { audience: string; voice: string; name: string; skills: string[] };
export function channelAudience(channelId: unknown): ChannelAudience | null {
  if (!channelId) return null;
  const p = channelPositioning(String(channelId));
  const audience = p.audience || p.positioning;
  return audience ? { audience, voice: p.voice, name: String(byId<Row>("channel", String(channelId))?.name ?? ""), skills: p.videoSkills } : null;
}

/**
 * Caption mang ĐÚNG bộ hashtag cố định của kênh: bỏ mọi hashtag agent tự viết rồi gắn bộ của kênh ở cuối.
 * Kịch bản video (có dòng "Caption:") chỉ đụng phần caption, không đụng lời thoại. Kênh chưa đặt bộ hashtag → giữ nguyên.
 */
export function withChannelHashtags(text: string, tags: string[]): string {
  if (!tags.length || !text) return text;
  const at = text.search(/(?:^|\n)Caption:/);
  const head = at > 0 ? text.slice(0, at) : "";
  const tail = at > 0 ? text.slice(at) : text;
  const cleaned = tail.replace(/(^|[ \t\n])#(?=[\p{N}_]*\p{L})[\p{L}\p{N}_]+/gu, "$1").replace(/[ \t]+$/gm, "").replace(/\n{3,}/g, "\n\n").trimEnd();
  return `${head}${cleaned}\n${tags.join(" ")}`;
}

// ---------------- Quét bài cũ của kênh để đề xuất định vị ----------------

const ScanOut = z.object({
  positioning: z.string().describe("Kênh này nói về cái gì, cho ai — 1–2 câu"),
  audience: z.string().describe("Khán giả thật của kênh, suy từ nội dung và số liệu"),
  voice: z.string().describe("Giọng kênh đang dùng — 1 câu"),
  avoid: z.string().describe("Điều kênh nên tránh: chủ đề lạc, cách nói sai tông, hứa hẹn rủi ro"),
  topics: z.array(z.string()).describe("8–12 chủ đề nên làm tiếp, đúng định vị, không trùng bài cũ"),
  rationale: z.string().describe("1–2 câu căn cứ, dẫn ra bài nào chạy tốt"),
});

/** Bài đã đăng của kênh kèm số liệu 24h — nguồn để suy ra định vị. */
export function channelPosts(bizId: string, channelId: string, limit = 40) {
  return q.all<Row>(
    `SELECT p.title, p.body, p.kind, p.published_at, s.metrics
       FROM post p LEFT JOIN post_metric_snapshot s ON s.post_id = p.id AND s.mark = '24h'
      WHERE p.biz_id = ? AND p.channel_id = ? AND p.simulated = 0
      ORDER BY p.published_at DESC LIMIT ?`, bizId, channelId, limit);
}

/** Số bài tối thiểu mới đủ căn cứ để nói kênh này "đang định vị ở đâu". */
export const MIN_POSTS_TO_SCAN = 5;

/** Page Facebook nối qua hộp Chrome Facebook: hộp nào, mã tài sản Business Suite, link Page công khai. */
export function fbChromeSource(ch: Row): { boxId: string; assetId: string | null; pageUrl: string | null } | null {
  const meta = (ch.meta ?? {}) as Row;
  const boxId = meta.fbChromeBoxId ?? meta.browser?.fbChromeBoxId;
  if (ch.platform !== "facebook" || !boxId) return null;
  const urls = [meta.profileUrl, meta.browser?.profileUrl].filter((u): u is string => typeof u === "string");
  const ext = String(ch.external_id ?? "");
  const assetId = urls.map((u) => u.match(/[?&]asset_id=(\d+)/)?.[1]).find(Boolean) ?? null;
  // Mã tài sản Business Suite KHÔNG phải mã Page công khai (facebook.com/<mã tài sản> mở nhầm trang) → chỉ dùng link công khai thật.
  const pageUrl = urls.find((u) => /^https:\/\/(www\.|m\.)?facebook\.com\//.test(u)) ?? (!assetId && ext ? `https://www.facebook.com/${ext}` : null);
  return { boxId: String(boxId), assetId, pageUrl };
}

/**
 * Bài Page đã có sẵn trên Facebook (đăng trước khi nối vào hệ thống, hoặc đăng tay) — đọc qua hộp Chrome Facebook.
 * Business Suite trước (có số liệu), không ra bài thì dòng thời gian công khai. Không phải Page qua Chrome → [].
 */
export async function liveChannelPosts(ch: Row, limit = 30): Promise<ScrapedPagePost[]> {
  const src = fbChromeSource(ch);
  if (!src) return [];
  let posts: ScrapedPagePost[] = [];
  if (src.assetId) posts = await scrapePagePostsInBox(src.boxId, { assetId: src.assetId, limit });
  if (posts.length < MIN_POSTS_TO_SCAN && src.pageUrl) posts = await scrapePagePostsInBox(src.boxId, { pageUrl: src.pageUrl, limit });
  return posts;
}

/**
 * Đọc bài kênh đã đăng rồi để Claude đề xuất định vị + hàng đợi chủ đề. KHÔNG tự lưu — trả bản đề xuất để
 * Sếp xem và sửa trước khi bấm lưu. Thiếu bài hoặc Claude lỗi → ném AppError có thông điệp đọc được.
 */
export async function scanChannelPositioning(bizId: string, channelId: string): Promise<Positioning & { rationale: string }> {
  const ch = byId<Row>("channel", channelId);
  if (!ch || ch.biz_id !== bizId) throw new AppError("NOT_FOUND", "Không thấy kênh", 404);
  const posts = channelPosts(bizId, channelId);
  let lines = posts.map((p, i) => {
    const m = (p.metrics ?? {}) as Row;
    const num = m.reach ? ` — tiếp cận ${m.reach}, tương tác ${Number(m.reactions ?? 0) + Number(m.comments ?? 0) + Number(m.shares ?? 0)}` : "";
    return `${i + 1}. [${p.kind}] ${String(p.title ?? "").slice(0, 100)}: ${String(p.body ?? "").replace(/\s+/g, " ").slice(0, 220)}${num}`;
  });
  // Hệ thống chưa đăng đủ bài cho kênh này → đọc thẳng bài có sẵn trên Page (Page qua Chrome Facebook).
  if (posts.length < MIN_POSTS_TO_SCAN) {
    const live = await liveChannelPosts(ch).catch((e) => {
      logger.warn("channel_positioning.live_posts_failed", { channelId, error: String(e).slice(0, 300) });
      if (e instanceof AppError) throw e;
      throw new AppError("SCAN_FAILED", `Không đọc được bài trên Page qua Chrome: ${String((e as Error)?.message ?? e).slice(0, 160)}`);
    });
    if (live.length > posts.length) {
      lines = live.map((p, i) => {
        const eng = p.engagement || p.reactions + p.comments + p.shares;
        const num = [p.reach ? `tiếp cận ${p.reach}` : "", p.views ? `lượt xem ${p.views}` : "", eng ? `tương tác ${eng}` : ""].filter(Boolean).join(", ");
        return `${i + 1}.${p.date ? ` (${p.date})` : ""} ${p.text.replace(/\s+/g, " ").slice(0, 300)}${num ? ` — ${num}` : ""}`;
      });
    }
  }
  if (lines.length < MIN_POSTS_TO_SCAN) {
    const where = fbChromeSource(ch) ? " (đã đọc cả trên Page qua Chrome Facebook)" : "";
    throw new AppError("NOT_ENOUGH_POSTS", `Kênh mới có ${lines.length} bài${where} — cần ít nhất ${MIN_POSTS_TO_SCAN} bài đã đăng thì mới đọc ra định vị. Trong lúc chờ, Sếp nhập tay cũng được.`);
  }

  const r = await generate({
    bizId, agentKey: "strategy", tier: "medium", purpose: "strategy.channel_positioning", quality: false,
    system: [
      `Bạn đọc các bài một kênh (${ch.platform} · ${ch.name}) đã đăng để rút ra ĐỊNH VỊ THẬT của kênh đó — không phải định vị lý tưởng.`,
      "Căn cứ vào nội dung đã đăng và số liệu đi kèm: bài nào tiếp cận/tương tác cao thì trọng số lớn hơn.",
      "Viết tiếng Việt, cụ thể, tránh chữ sáo rỗng kiểu 'mang lại giá trị'. topics = chủ đề làm được ngay, không trùng bài cũ.",
      "Nếu các bài quá tạp, không ra định vị rõ, hãy nói thẳng điều đó trong rationale thay vì bịa ra một định vị đẹp.",
    ].join("\n"),
    user: `Kênh: ${ch.name} (${ch.platform}). ${lines.length} bài gần nhất:\n${lines.join("\n")}`,
    schema: ScanOut,
    sandbox: () => ({ positioning: "", audience: "", voice: "", avoid: "", topics: [], rationale: "Sandbox — không gọi AI" }),
  });
  const o = (r.output ?? {}) as z.infer<typeof ScanOut>;
  return {
    ...Positioning.parse({
      positioning: String(o.positioning ?? "").slice(0, POS_LIMITS.positioning),
      audience: String(o.audience ?? "").slice(0, POS_LIMITS.audience),
      voice: String(o.voice ?? "").slice(0, POS_LIMITS.voice),
      avoid: String(o.avoid ?? "").slice(0, POS_LIMITS.avoid),
      topics: (Array.isArray(o.topics) ? o.topics : []).slice(0, POS_LIMITS.topics).map((t) => String(t).slice(0, POS_LIMITS.topic)).filter(Boolean),
      source: "scan" as const,
    }),
    rationale: String(o.rationale ?? "").slice(0, 500),
  };
}

/** Kênh chính của một nền tảng trong doanh nghiệp — Lái tự động dùng để lấy định vị. */
export function mainChannelFor(bizId: string, platform: string): Row | undefined {
  try {
    return q.get<Row>("SELECT * FROM channel WHERE biz_id = ? AND platform = ? AND enabled = 1 ORDER BY created_at LIMIT 1", bizId, platform);
  } catch (e) {
    logger.warn("channel_positioning.main_channel_failed", { platform, error: String(e).slice(0, 200) });
    return undefined;
  }
}
