/**
 * "Công thức" của một video đã đăng: những lựa chọn làm nên nó (hook, số cảnh, độ dài, giọng, giờ đăng…).
 *
 * Không có công thức thì số liệu chỉ nói "bài này tốt", không nói ĐƯỢC VÌ SAO. Ghi lại ở đây để sau này
 * đối chiếu với post_metric_snapshot mà rút ra sổ tay: hook kiểu nào giữ chân, mấy cảnh là vừa, đăng giờ nào.
 *
 * Thuần dữ liệu, không gọi AI, không chặn đường đăng bài: dựng được thì ghi, không thì thôi.
 */

export interface VideoRecipe {
  /** Công cụ Flow / engine đã dùng (review-do-an-vat, flow-thu-cong, remotion-edit…). */
  tool: string;
  /** Câu đầu tiên trong kịch bản — thứ quyết định 2 giây đầu. */
  hook: string;
  hookWords: number;
  scenes: number;
  durationSec: number;
  /** Tổng số từ lời thoại: đo được nhịp nói nhanh hay chậm. */
  scriptWords: number;
  captionChars: number;
  hashtags: number;
  hasCta: boolean;
  voice: string | null;
  aspect: string | null;
  /** Điểm soát hình lúc xuất bản (nếu có) — để biết video điểm thấp có thật sự chạy kém không. */
  frameQaScore: number | null;
  /** Giờ và thứ đăng theo múi giờ doanh nghiệp (0 = Chủ nhật). */
  postHour: number;
  postWeekday: number;
}

const words = (s: string) => s.trim().split(/\s+/).filter(Boolean).length;

/** Giờ/thứ tại múi giờ doanh nghiệp — `Intl` để không lệch khi máy chủ chạy UTC. */
export function localHourWeekday(at: Date, timeZone: string): { hour: number; weekday: number } {
  try {
    const p = new Intl.DateTimeFormat("en-US", { timeZone, hour: "numeric", hour12: false, weekday: "short" }).formatToParts(at);
    const hour = Number(p.find((x) => x.type === "hour")?.value ?? NaN);
    const wd = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"].indexOf(p.find((x) => x.type === "weekday")?.value ?? "");
    if (Number.isFinite(hour) && wd >= 0) return { hour: hour % 24, weekday: wd };
  } catch { /* múi giờ lạ → rơi về giờ máy chủ */ }
  return { hour: at.getHours(), weekday: at.getDay() };
}

export function buildRecipe(o: {
  tool: string;
  script: { canh: number; loi_thoai: string }[];
  caption: string;
  durationSec: number;
  scenes?: number;
  voice?: string | null;
  aspect?: string | null;
  cta?: string | null;
  frameQaScore?: number | null;
  publishedAt?: Date;
  timeZone?: string;
}): VideoRecipe {
  const lines = o.script.map((s) => s.loi_thoai ?? "").filter(Boolean);
  const hook = (lines[0] ?? "").slice(0, 300);
  const caption = o.caption ?? "";
  const { hour, weekday } = localHourWeekday(o.publishedAt ?? new Date(), o.timeZone || "Asia/Ho_Chi_Minh");
  return {
    tool: o.tool,
    hook,
    hookWords: words(hook),
    scenes: o.scenes || lines.length,
    durationSec: Math.round((o.durationSec ?? 0) * 10) / 10,
    scriptWords: lines.reduce((n, l) => n + words(l), 0),
    captionChars: caption.length,
    hashtags: (caption.match(/#[\p{L}\p{N}_]+/gu) ?? []).length,
    hasCta: Boolean(o.cta?.trim()) || /đăng ký|inbox|nhắn tin|liên hệ|để lại|comment|bình luận/i.test(caption),
    voice: o.voice ?? null,
    aspect: o.aspect ?? null,
    // null/undefined = CHƯA chấm, khác hẳn 0 điểm. Number(null) ra 0 nên phải loại trước khi ép kiểu,
    // không thì mọi video không soát hình đều thành "0/100" và kéo lệch sổ tay sau này.
    frameQaScore: o.frameQaScore == null || !Number.isFinite(Number(o.frameQaScore)) ? null : Number(o.frameQaScore),
    postHour: hour,
    postWeekday: weekday,
  };
}

/**
 * Bóc caption + lời thoại từ thân bài video mà completeVideoJob đã ghi:
 * `<caption>\n\n---\nLời thoại:\n[Cảnh 1] …`. Thân bài khác khuôn → coi cả bài là caption, script rỗng.
 */
export function parseVideoBody(body: string): { caption: string; script: { canh: number; loi_thoai: string }[] } {
  const i = (body ?? "").indexOf("\n---\nLời thoại:\n");
  if (i < 0) return { caption: (body ?? "").trim(), script: [] };
  const caption = body.slice(0, i).trim();
  const script = body.slice(i + "\n---\nLời thoại:\n".length).split("\n")
    .map((l) => /^\[Cảnh (\d+)\]\s*(.*)$/.exec(l.trim()))
    .filter((m): m is RegExpExecArray => !!m && !!m[2])
    .map((m) => ({ canh: Number(m[1]), loi_thoai: m[2] }));
  return { caption, script };
}

const WEEKDAY_VI = ["Chủ nhật", "Thứ 2", "Thứ 3", "Thứ 4", "Thứ 5", "Thứ 6", "Thứ 7"];
/** Một dòng tóm tắt công thức cho thẻ bài đăng / nhật ký. */
export function recipeLine(r: VideoRecipe): string {
  return [
    `${r.scenes} cảnh · ${r.durationSec}s · ${r.scriptWords} từ`,
    r.voice ? `giọng ${r.voice}` : null,
    r.hasCta ? "có CTA" : "không CTA",
    r.hashtags ? `${r.hashtags} hashtag` : null,
    `${WEEKDAY_VI[r.postWeekday] ?? "?"} ${String(r.postHour).padStart(2, "0")}h`,
    r.frameQaScore != null ? `soát hình ${r.frameQaScore}/100` : null,
  ].filter(Boolean).join(" · ");
}
