import { q, type Row } from "@dotaka/db";

/**
 * Số lần làm video lỗi của 1 kịch bản — dùng chung cho autopilot (khởi động video) và viral-loop (đếm video còn chờ).
 * Tách riêng để viral-loop không phải import autopilot (autopilot đã import viral-loop).
 */
export const MAX_VIDEO_ATTEMPTS = 2;

/**
 * Tài khoản Claude chạy agent hết giới hạn lượt ("You've hit your 5-hour limit · resets 6pm (Asia/Saigon)"). Đây là lỗi dùng chung, KHÔNG phải
 * lỗi của kịch bản: không tính vào số lần lỗi / thời gian nghỉ của kịch bản, và hệ thống mở lại đúng giờ Claude báo (không chờ đủ 3 giờ).
 */
const CLAUDE_LIMIT_RE = /hit your [\w -]*limit|usage limit reached/i;
export const isClaudeLimitError = (error: unknown) => CLAUDE_LIMIT_RE.test(String(error ?? ""));
/** Lỗi của MÁY, không phải của kịch bản (Chrome Flow bị đăng xuất / không mở được): không tính vào số lần lỗi của kịch bản, đăng nhập lại là làm tiếp. */
const FLOW_ENV_RE = /chưa đăng nhập|FLOW_NOT_LOGGED_IN|đăng xuất|Không mở được Chrome Flow/i;
export const isFlowEnvError = (error: unknown) => FLOW_ENV_RE.test(String(error ?? ""));

/** Các lần làm video lỗi do chính kịch bản (mới nhất trước; bỏ lỗi hết lượt Claude / lỗi máy Chrome Flow). */
export function scriptVideoFailures(contentId: string): Row[] {
  return q.all<Row>("SELECT ended_at, error FROM creative_job WHERE source_content_id = ? AND status IN ('failed','blocked') ORDER BY created_at DESC", contentId)
    .filter((j) => !isClaudeLimitError(j.error) && !isFlowEnvError(j.error));
}

/** Kịch bản đã làm video lỗi đủ số lần: hệ thống không tự thử lại nữa → không còn tính là "đang chờ làm video". */
export const videoAttemptsExhausted = (contentId: string) => scriptVideoFailures(contentId).length >= MAX_VIDEO_ATTEMPTS;

/**
 * Kịch bản đã duyệt của chiến dịch `goalId` chưa có video nào đang/đã làm, mà đã hết lượt thử — coi như chết khi đếm đường ống
 * (trước đây vẫn tính "đang chờ" mãi → lái tự động tưởng đủ nội dung, không mở chiến dịch mới).
 */
export function exhaustedScripts(goalId: string): number {
  return q.all<Row>(`SELECT ci.id FROM content_item ci WHERE ci.goal_id = ? AND ci.kind = 'video_script' AND ci.status = 'approved'
    AND NOT EXISTS (SELECT 1 FROM creative_job cj WHERE cj.source_content_id = ci.id AND cj.status NOT IN ('failed','cancelled','blocked'))`, goalId)
    .filter((r) => videoAttemptsExhausted(String(r.id))).length;
}
