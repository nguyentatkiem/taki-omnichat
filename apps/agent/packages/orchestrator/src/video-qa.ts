import { execFileSync } from "node:child_process";
import { existsSync, mkdirSync, rmSync } from "node:fs";
import { join } from "node:path";
import { z } from "zod";
import { generate } from "@dotaka/llm-gateway";
import { logger } from "@dotaka/shared";

/**
 * Soát video bằng MẮT trước khi vào hộp Duyệt.
 *
 * Review Agent chấm chữ (kịch bản + caption) nên không thấy lỗi HÌNH mà Veo hay mắc: chữ lạ trên màn hình, đổi áo
 * giữa chừng, méo mặt, thừa người. Ở đây hệ thống trích vài khung hình từ video thành phẩm rồi cho Claude nhìn thật.
 *
 * Không chấm được (thiếu ffmpeg, Claude bận, hết hạn mức…) → trả `null` và video vẫn vào hộp Duyệt như trước.
 * Chấm được mà còn lỗi ĐỒNG NHẤT (lookIssues) sau khi hết vòng tự tạo lại → creative.ts chặn video, không vào hộp Duyệt.
 */

/** Số khung hình tối đa gửi cho Claude: đủ để thấy lỗi mà không thổi phồng chi phí 1 lượt chấm. */
const MAX_FRAMES = 9;
const FRAME_W = 540; // đủ nhìn lỗi hình, nhẹ hơn ảnh gốc 1080 nhiều lần

const Issue = z.object({
  at: z.number().describe("Giây xuất hiện lỗi trong video"),
  kind: z.enum(["chu_la", "sai_trang_phuc", "sai_boi_canh", "meo_mat", "nguoi_thua", "khung_hinh", "khac"]),
  detail: z.string().describe("Lỗi nhìn thấy, 1 câu ngắn"),
  fix: z.string().describe("CHỈ DẪN SỬA cho lần tạo lại cảnh đó (VISUAL FIX), viết cho người ra prompt"),
});
const QaOut = z.object({
  score: z.number().describe("0–100 theo rubric"),
  hook: z.string().describe("Nhận xét 2 giây đầu, 1 câu"),
  issues: z.array(Issue).describe("Tối đa 6 lỗi nhìn thấy RÕ; không bới lỗi thẩm mỹ chung chung"),
  summary: z.string().describe("1 câu kết luận cho Sếp đọc nhanh"),
});
export type VideoQa = z.infer<typeof QaOut> & { frames: number; seconds: number[] };

/** Mốc giây để chụp: rải đều, luôn có khung mở đầu (0.5s) và khung cuối. */
export function frameTimes(duration: number, max = MAX_FRAMES): number[] {
  if (!(duration > 0)) return [];
  const n = Math.max(2, Math.min(max, Math.round(duration / 3)));
  const out = [0.5];
  for (let i = 1; i < n - 1; i++) out.push(Number(((duration * i) / (n - 1)).toFixed(2)));
  const last = Math.max(0.5, duration - 0.4);
  if (last > out.at(-1)!) out.push(Number(last.toFixed(2)));
  return [...new Set(out)].filter((t) => t < duration);
}

/** Trích khung hình ra JPG. Thiếu ffmpeg / video hỏng → mảng rỗng (không ném). */
function grabFrames(video: string, dir: string, times: number[]): string[] {
  const out: string[] = [];
  mkdirSync(dir, { recursive: true });
  for (const [i, t] of times.entries()) {
    const png = join(dir, `f${String(i + 1).padStart(2, "0")}.jpg`);
    try {
      execFileSync("ffmpeg", ["-v", "error", "-y", "-ss", String(t), "-i", video, "-frames:v", "1", "-vf", `scale=${FRAME_W}:-2`, "-q:v", "4", png],
        { timeout: 30_000, stdio: "ignore", windowsHide: true });
      if (existsSync(png)) out.push(png);
    } catch (e) {
      logger.warn("video_qa.frame_failed", { at: t, error: String(e).slice(0, 200) });
    }
  }
  return out;
}

/**
 * Chấm video bằng khung hình thật. Trả `null` khi không chấm được — chỗ gọi phải coi `null` là "bỏ qua", không phải "trượt".
 * `scenes` chỉ dùng để nhắc Claude video có mấy cảnh; không cần mốc cắt chính xác.
 */
export async function videoFrameQa(o: {
  bizId: string;
  videoPath: string;
  workdir: string;
  duration: number;
  title: string;
  caption: string;
  script: { canh: number; loi_thoai: string }[];
  scenes?: number;
  /** Trang phục / nhân vật đã chốt cho video này — có thì Claude soát được "sai áo". */
  look?: string;
  /** Cỡ cảnh chuẩn kênh áp cho mọi cảnh — có thì cảnh rộng/hẹp hơn chuẩn là lỗi khung hình. */
  shot?: string;
  /** Kính bắt buộc ở mọi khung — khung nào nhân vật chính không đeo kính là lỗi sai_trang_phuc. */
  eyewear?: string;
  taskRunId?: string;
}): Promise<VideoQa | null> {
  const dir = join(o.workdir, "qa-frames");
  try {
    const times = frameTimes(o.duration);
    if (!times.length) return null;
    const frames = grabFrames(o.videoPath, dir, times);
    if (frames.length < 2) return null; // 1 khung thì không kết luận được gì về video

    const lines = o.script.map((s) => `[Cảnh ${s.canh}] ${s.loi_thoai}`).join("\n").slice(0, 3000);
    const r = await generate({
      bizId: o.bizId, agentKey: "creative", tier: "medium", purpose: "video.qa", quality: true, reuse: true, taskRunId: o.taskRunId,
      images: frames.map((path) => ({ path, mediaType: "image/jpeg" as const })),
      system: [
        `Bạn soát chất lượng HÌNH của một video dọc do AI (Google Flow / Veo) tạo. Bạn được xem ${frames.length} khung hình rải đều theo thời gian, lần lượt ở các giây: ${times.slice(0, frames.length).join(", ")}.`,
        "CHỈ chấm cái NHÌN THẤY trên khung hình. Không bình phẩm thẩm mỹ chung chung, không đoán phần không thấy.",
        "Rubric 100 điểm:",
        "- 30đ HOOK: khung ở giây đầu có níu mắt không (chủ thể rõ, bố cục sạch, không mờ/tối/trống).",
        "- 25đ ĐỒNG NHẤT: cùng một người xuyên suốt (mặt, dáng), cùng trang phục, cùng bối cảnh. Đổi áo/đổi mặt giữa chừng là lỗi NẶNG.",
        "  So áo từng khung với khung đầu: khác loại áo, màu, cổ, cúc/nẹp, túi, logo — dù chỉ 1 chi tiết — là lỗi sai_trang_phuc, ghi `at` = giây của khung LỆCH (không ghi khung đúng).",
        "  So bối cảnh từng khung với khung đầu: khác phòng / địa điểm / phông nền (vd sảnh khách sạn thành phòng làm việc có tủ sách) — là lỗi sai_boi_canh (KHÔNG ghi là khac), ghi `at` = giây của khung LỆCH.",
        "- 25đ SẠCH LỖI AI: không chữ lạ / chữ vô nghĩa / chữ tiếng Việt sai dấu trên màn hình; không tay chân thừa, không méo mặt, không người lạ chen vào.",
        "- 20đ KHUNG HÌNH: chủ thể không bị cắt đầu/cắt mặt, không bị watermark, đủ sáng, dọc 9:16 hợp lý.",
        "Mỗi lỗi ghi `at` = giây của khung hình thấy lỗi, `fix` = câu chỉ dẫn sửa ngắn gọn bằng tiếng Việt cho lần tạo lại cảnh đó.",
        "Video sạch thì issues = [] và score cao. Đừng bịa lỗi để tỏ ra khắt khe.",
        o.look ? `Trang phục / nhân vật / bối cảnh đã chốt cho video này: ${o.look.slice(0, 900)}. Khác trang phục là lỗi sai_trang_phuc; khác bối cảnh là lỗi sai_boi_canh.` : "",
        o.eyewear ? `KÍNH BẮT BUỘC: nhân vật chính phải đeo kính (${o.eyewear.slice(0, 200)}) ở MỌI khung. Soát TỪNG khung: khung nào mặt nhân vật chính không có kính, kính khác kiểu, hoặc đang tháo/cầm kính là lỗi sai_trang_phuc NẶNG, ghi \`at\` = giây của khung đó, fix = "đeo kính như cảnh 1". Đây là lỗi dù các khung khác đúng.` : "",
        o.shot ? `Cỡ cảnh đã chốt cho MỌI cảnh: ${o.shot.slice(0, 300)}. Khung nào rộng/hẹp hơn hẳn cỡ này (vd chuẩn cận mặt mà thành trung cảnh thấy tới bụng) là lỗi khung_hinh.` : "",
      ].filter(Boolean).join("\n"),
      user: [
        `Video: ${o.title}`,
        o.scenes ? `Số cảnh: ${o.scenes} · Thời lượng: ${o.duration.toFixed(1)}s` : `Thời lượng: ${o.duration.toFixed(1)}s`,
        lines ? `Lời thoại:\n${lines}` : "",
        o.caption ? `Caption: ${o.caption.slice(0, 500)}` : "",
      ].filter(Boolean).join("\n"),
      schema: QaOut,
      sandbox: () => ({ score: 85, hook: "Sandbox — không gọi AI", issues: [], summary: "Sandbox: bỏ qua soát hình" }),
    });

    const out = (r.output ?? {}) as Partial<VideoQa>;
    const score = Number(out.score);
    if (!Number.isFinite(score)) return null;
    return {
      score: Math.max(0, Math.min(100, Math.round(score))),
      hook: String(out.hook ?? "").slice(0, 300),
      summary: String(out.summary ?? "").slice(0, 400),
      issues: (Array.isArray(out.issues) ? out.issues : []).slice(0, 6).map((i) => ({
        at: Number.isFinite(Number(i?.at)) ? Number(i!.at) : 0,
        kind: (["chu_la", "sai_trang_phuc", "sai_boi_canh", "meo_mat", "nguoi_thua", "khung_hinh", "khac"] as const).includes(i?.kind as never) ? i!.kind : "khac",
        detail: String(i?.detail ?? "").slice(0, 300),
        fix: String(i?.fix ?? "").slice(0, 300),
      })),
      frames: frames.length,
      seconds: times.slice(0, frames.length),
    };
  } catch (e) {
    logger.warn("video_qa.failed", { error: e instanceof Error ? e.message.slice(0, 300) : String(e) });
    return null;
  } finally {
    try { rmSync(dir, { recursive: true, force: true }); } catch { /* thư mục tạm, xoá được thì xoá */ }
  }
}

/**
 * Cảnh nào chứa mốc giây này (1-based). `durations` = thời lượng từng clip theo đúng thứ tự ghép —
 * finish.py nối clip rồi mới overlay chữ, không chèn thẻ tiêu đề, nên mốc giây của video thành phẩm
 * khớp thẳng với dòng thời gian này.
 */
export function sceneAtSecond(durations: number[], second: number): number {
  if (!durations.length) return 0;
  let acc = 0;
  for (const [i, d] of durations.entries()) {
    acc += d;
    if (second < acc) return i + 1;
  }
  return durations.length; // quá cuối (làm tròn) → cảnh cuối
}

/** Lỗi HÌNH đáng tạo lại cảnh. "khac" quá mơ hồ để đốt tín dụng Flow nên không tính. */
const REDOABLE = new Set(["chu_la", "sai_trang_phuc", "sai_boi_canh", "meo_mat", "nguoi_thua", "khung_hinh"]);
/**
 * Lỗi ĐỒNG NHẤT (đổi áo, đổi bối cảnh, đổi mặt, sai cỡ cảnh): người xem thấy ngay ở chỗ cắt cảnh, nên video KHÔNG đạt dù điểm tổng cao
 * (video thử đầu tiên được 82/100 mà mỗi cảnh một áo). Các lỗi này cũng nằm sẵn trong ảnh storyboard → làm lại cả ảnh.
 */
const LOOK = new Set(["sai_trang_phuc", "sai_boi_canh", "meo_mat", "khung_hinh"]);
export const lookIssues = (qa: VideoQa) => qa.issues.filter((i) => LOOK.has(i.kind));

/**
 * Những cảnh cần tạo lại, kèm chỉ dẫn sửa gộp cho từng cảnh. Trả rỗng khi video đã đạt (điểm ≥ pass và không lỗi đồng nhất)
 * hoặc khi lỗi THƯỜNG rải khắp video (≥ 2/3 số cảnh) — lúc đó vấn đề là kịch bản, tạo lại từng cảnh chỉ tốn tín dụng.
 * Lỗi đồng nhất thì không có ngoại lệ đó: lệch áo ở 2/3 cảnh vẫn là lỗi hình, tạo lại đúng các cảnh lệch.
 */
export function scenesToRedo(qa: VideoQa, durations: number[], pass: number): { scene: number; fix: string; look: boolean }[] {
  const look = lookIssues(qa).length > 0;
  if ((qa.score >= pass && !look) || !durations.length) return [];
  const byScene = new Map<number, { notes: string[]; look: boolean }>();
  for (const i of qa.issues) {
    if (!REDOABLE.has(i.kind)) continue;
    const s = sceneAtSecond(durations, i.at);
    if (!s) continue;
    const cur = byScene.get(s) ?? { notes: [], look: false };
    byScene.set(s, { notes: [...cur.notes, `${QA_ISSUE_LABEL[i.kind]}: ${i.fix || i.detail}`], look: cur.look || LOOK.has(i.kind) });
  }
  if (!byScene.size) return [];
  if (!look && byScene.size * 3 >= durations.length * 2) return []; // hỏng diện rộng → kịch bản yếu, không vá từng cảnh
  return [...byScene.entries()].sort((a, b) => a[0] - b[0]).map(([scene, v]) => ({ scene, fix: v.notes.join(" · ").slice(0, 500), look: v.look }));
}

/** Nhãn tiếng Việt cho từng loại lỗi — dùng ở thẻ Duyệt và nhật ký. */
export const QA_ISSUE_LABEL: Record<VideoQa["issues"][number]["kind"], string> = {
  chu_la: "Chữ lạ trên màn hình",
  sai_trang_phuc: "Sai trang phục",
  sai_boi_canh: "Sai bối cảnh",
  meo_mat: "Méo mặt / sai nhân vật",
  nguoi_thua: "Người thừa trong khung",
  khung_hinh: "Lỗi khung hình",
  khac: "Khác",
};
