import { z } from "zod";
import { bizSettings } from "@dotaka/db";

/**
 * CHUẨN VIDEO RIÊNG CỦA DOANH NGHIỆP (cài đặt `videoSpec` trong biz.settings). Chỉ doanh nghiệp có cài đặt này mới bị
 * ép theo — doanh nghiệp khác (vd TAKI Group) chạy y như cũ. Dùng ở 3 chỗ:
 *  1. Agent viết kịch bản: ép thời lượng, số cảnh, số chữ mỗi cảnh, chỉ 1 sản phẩm (videoSpecBrief) + chấm cứng (videoSpecChecks).
 *  2. Lập kế hoạch video Flow: model, mỗi cảnh đúng `sceneSec` giây, giọng cố định, khoá trang phục.
 *  3. Lời dặn agent Flow: gắn avatar ở cả ảnh storyboard lẫn video.
 */
export const VideoSpec = z.object({
  /** Model video trên Flow, vd "Omni 1.2 Flash". */
  model: z.string().min(3).max(60),
  /** Mỗi cảnh = đúng 1 clip dài bấy nhiêu giây. */
  sceneSec: z.number().int().min(4).max(15).default(10),
  /** Số chữ (âm tiết) lời thoại mỗi cảnh, khớp nhịp nói của clip sceneSec giây. */
  sceneWords: z.object({ min: z.number().int().min(1), max: z.number().int().min(1) }),
  /** Tổng thời lượng video (giây). */
  totalSec: z.object({ min: z.number().int().min(5), max: z.number().int().min(5) }),
  /** Sản phẩm DUY NHẤT được nhắc / bán trong video. */
  product: z.string().max(200).optional(),
  /** Giọng LEAD cố định (tiếng Anh, cho Flow) — dán nguyên văn vào MỌI cảnh của MỌI video. */
  voice: z.string().max(200).optional(),
  /** Gắn avatar (@me) cả ở bước tạo ảnh storyboard lẫn bước tạo video. */
  avatarInVideo: z.boolean().default(true),
});
export type VideoSpec = z.infer<typeof VideoSpec>;

export function videoSpec(bizId: string): VideoSpec | null {
  const raw = (bizSettings(bizId) as { videoSpec?: unknown }).videoSpec;
  if (!raw) return null;
  const r = VideoSpec.safeParse(raw);
  return r.success ? r.data : null;
}

/** Số cảnh hợp lệ theo chuẩn: vd 50–60 giây, 10 giây/cảnh → 5–6 cảnh. */
export function sceneCountRange(s: VideoSpec) {
  return { min: Math.ceil(s.totalSec.min / s.sceneSec), max: Math.floor(s.totalSec.max / s.sceneSec) };
}

const countWords = (text: string) => String(text ?? "").split(/\s+/).filter((w) => /[\p{L}\p{N}]/u.test(w)).length;

/**
 * Chữ THỰC SỰ được nói trong lời thoại 1 cảnh: bỏ nhãn người nói ("LEAD:", "MÂY:", "CHỊ THU (qua điện thoại):") và
 * ghi chú diễn xuất trong ngoặc ("(hoảng)") — những thứ đó không phát thành tiếng nên không tính vào nhịp nói.
 */
export function spokenText(voice: string): string {
  return String(voice ?? "")
    .replace(/(^|[\s.!?…"“])([\p{Lu}][\p{Lu}\p{N}_ ]{0,29}?)\s*(\([^)]*\))?\s*:(?=\s)/gu, "$1")
    .replace(/\([^)]*\)/g, " ")
    .replace(/\s+/g, " ")
    .trim();
}
export const spokenWords = (voice: string) => countWords(spokenText(voice));

/** Đoạn ép buộc cho agent viết kịch bản (đứng trên skill khi hai bên khác nhau). */
export function videoSpecBrief(s: VideoSpec): string {
  const n = sceneCountRange(s);
  return [
    "# CHUẨN VIDEO BẮT BUỘC CỦA DOANH NGHIỆP (đứng TRÊN skill: skill ghi khác về thời lượng / số cảnh / số chữ / sản phẩm thì theo chuẩn này)",
    `- Tổng thời lượng ${s.totalSec.min}–${s.totalSec.max} giây, KHÔNG vượt ${s.totalSec.max} giây. durationSec trong khoảng này.`,
    `- Mỗi cảnh dài ĐÚNG ${s.sceneSec} giây (to - from = ${s.sceneSec}), tức ${n.min === n.max ? n.min : `${n.min}–${n.max}`} cảnh: [0-${s.sceneSec}s], [${s.sceneSec}-${s.sceneSec * 2}s], … Không chia cảnh 3–6 giây.`,
    `- Lời thoại (voiceover) MỖI cảnh có ${s.sceneWords.min}–${s.sceneWords.max} chữ được nói thành tiếng (đếm từng tiếng tiếng Việt, không tính nhãn người nói như "LEAD:" và ghi chú trong ngoặc). Cảnh nào cũng phải đủ chữ — không có cảnh nói ngắn để tránh hụt nhịp, không cảnh nào quá ${s.sceneWords.max} chữ.`,
    "- Mỗi cảnh là MỘT khung hình liền (1 clip AI), không ghi \"ba cú cắt nhanh\", \"cắt sang\", \"shot ngược\" trong cùng một cảnh.",
    "- Nhân vật chính (LEAD) mặc ĐÚNG MỘT bộ trang phục xuyên suốt cả video: mô tả trang phục cụ thể (loại áo, màu, cổ, chi tiết) ở cảnh 1 và lặp lại y hệt ở mọi cảnh có LEAD. Video khác có thể mặc bộ khác.",
    ...(s.product ? [
      `- CHỈ nói về MỘT sản phẩm duy nhất: ${s.product}. KHÔNG nhắc, KHÔNG bán, KHÔNG so sánh các gói dịch vụ, gói phần mềm, gói thuê bao, combo hay quà / phụ kiện đi kèm. CTA chỉ dẫn về ${s.product}.`,
    ] : []),
  ].join("\n");
}

type Check = { check: string; passed: boolean; severity: "fatal" | "major" | "minor"; detail?: string };

/** Chấm cứng kịch bản theo chuẩn: trượt = "major" → kịch bản quay lại agent sửa, không tự duyệt. */
export function videoSpecChecks(s: VideoSpec, output: { durationSec?: number; scenes?: { from: number; to: number; voiceover?: string }[] }): Check[] {
  const scenes = output.scenes ?? [];
  const total = scenes.reduce((a, x) => a + (x.to - x.from), 0);
  const n = sceneCountRange(s);
  const badLen = scenes.map((x, i) => ({ i: i + 1, d: x.to - x.from })).filter((x) => x.d !== s.sceneSec);
  const badWords = scenes.map((x, i) => ({ i: i + 1, w: spokenWords(x.voiceover ?? "") })).filter((x) => x.w < s.sceneWords.min || x.w > s.sceneWords.max);
  return [
    { check: `Tổng thời lượng ${s.totalSec.min}–${s.totalSec.max} giây`, passed: total >= s.totalSec.min && total <= s.totalSec.max, severity: "major", detail: `đang ${total} giây` },
    { check: `${n.min}–${n.max} cảnh, mỗi cảnh đúng ${s.sceneSec} giây`, passed: scenes.length >= n.min && scenes.length <= n.max && !badLen.length, severity: "major", detail: badLen.length ? `cảnh sai độ dài: ${badLen.map((x) => `${x.i} (${x.d}s)`).join(", ")}` : `${scenes.length} cảnh` },
    { check: `Mỗi cảnh ${s.sceneWords.min}–${s.sceneWords.max} chữ lời thoại`, passed: !badWords.length, severity: "major", detail: badWords.length ? `sửa cảnh ${badWords.map((x) => `${x.i} (${x.w} chữ)`).join(", ")}` : undefined },
  ];
}

/**
 * Kịch bản ĐÃ DUYỆT (dạng [a-bs] + 🎙) có đúng chuẩn không — chặn ở bước làm video để kịch bản cũ (viết trước khi có chuẩn,
 * cảnh 3–6 giây lời ngắn) không bị kéo thành mỗi cảnh 1 clip 10 giây (video dài gấp đôi, đầy khoảng lặng). null = đạt.
 */
export function specScriptIssue(s: VideoSpec, scenes: { from: number; to: number; voice: string }[]): string | null {
  const bad = videoSpecChecks(s, { scenes: scenes.map((x) => ({ from: x.from, to: x.to, voiceover: x.voice })) }).filter((c) => !c.passed);
  if (!bad.length) return null;
  return `Kịch bản không đúng chuẩn video của doanh nghiệp (${s.totalSec.min}–${s.totalSec.max} giây, cảnh ${s.sceneSec} giây, ${s.sceneWords.min}–${s.sceneWords.max} chữ/cảnh): ${bad.map((c) => `${c.check} — ${c.detail ?? "chưa đạt"}`).join("; ")}. Cần viết lại kịch bản theo chuẩn rồi mới làm video.`;
}
