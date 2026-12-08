/**
 * pii-mask.ts — TAKI OmniChat GĐ3 bước 3. Che dữ liệu nhạy cảm trong NỘI DUNG TIN trước khi gửi cho Claude API.
 *
 * Ngữ cảnh từ ZL CRM đã không có SĐT/email/địa chỉ của hồ sơ (ADR 0004), nhưng khách có thể tự gõ ra trong tin.
 * Che ở đây, ngay trước khi gửi model — mọi lời gọi Claude API của bộ AI đều đi qua `ClaudeChatApi.call`.
 *
 *   SĐT      → dùng chung `maskPhonesInText` của @dotaka/shared ("0912 345 678" → "0912***678"; giá tiền giữ nguyên)
 *   email    → "[email]"
 *   số TK    → "[số tài khoản]"  (khi có chữ "stk", "số tài khoản", "tk", "account"… đứng trước) và số thẻ 13–19 chữ số
 *   OTP      → "[mã OTP]"        (khi có chữ "otp", "mã xác nhận/xác thực", "mã xác minh", "code" đứng trước)
 */
import { extractVnPhones, maskPhonesInText } from "@dotaka/shared";

export interface PiiCounts {
  phone: number;
  email: number;
  bank: number;
  otp: number;
}

const EMAIL = /[\p{L}\p{N}._%+-]+@[\p{L}\p{N}.-]+\.[\p{L}]{2,}/gu;
// Từ khoá + (tối đa vài chữ như "của em là", dấu ":") + dãy số (cho phép cách/gạch/chấm giữa các nhóm).
const BANK = /((?:^|[^\p{L}])(?:stk|số\s*tài\s*khoản|so\s*tai\s*khoan|s[oố]\s*tk|tk|tài\s*khoản|tai\s*khoan|account(?:\s*(?:no|number))?|acc)\b[^\d\n]{0,20}?)(\d[\d .-]{5,30}\d)/giu;
const OTP = /((?:^|[^\p{L}])(?:otp|mã\s*xác\s*(?:nhận|thực|minh)|ma\s*xac\s*(?:nhan|thuc|minh)|mã\s*otp|code|passcode)\b[^\d\n]{0,15}?)(\d{4,8})(?!\d)/giu;
// Số thẻ: 13–19 chữ số, có thể cách theo nhóm 4.
const CARD = /(?<!\d)(?:\d[ -]?){12,18}\d(?!\d)/g;

/** Che dữ liệu nhạy cảm. Trả chữ đã che + đếm từng loại (để ghi vào guardrailHits). */
export function maskPii(text: string): { text: string; counts: PiiCounts } {
  const counts: PiiCounts = { phone: 0, email: 0, bank: 0, otp: 0 };
  let out = String(text ?? "");
  out = out.replace(EMAIL, () => { counts.email++; return "[email]"; });
  out = out.replace(OTP, (_m, pre: string) => { counts.otp++; return `${pre}[mã OTP]`; });
  out = out.replace(BANK, (_m, pre: string) => { counts.bank++; return `${pre}[số tài khoản]`; });
  out = out.replace(CARD, (m) => {
    // Dãy 13–19 số không phải SĐT (SĐT VN tối đa 11–12 chữ số kể cả 84) → coi là số thẻ/tài khoản.
    if (extractVnPhones(m).length) return m;
    counts.bank++;
    return "[số tài khoản]";
  });
  counts.phone = extractVnPhones(out).length;
  if (counts.phone) out = maskPhonesInText(out);
  return { text: out, counts };
}

export const emptyPiiCounts = (): PiiCounts => ({ phone: 0, email: 0, bank: 0, otp: 0 });

export function addPiiCounts(a: PiiCounts, b: PiiCounts): PiiCounts {
  return { phone: a.phone + b.phone, email: a.email + b.email, bank: a.bank + b.bank, otp: a.otp + b.otp };
}
