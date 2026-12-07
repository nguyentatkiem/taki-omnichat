import { bizSettings, q } from "@dotaka/db";

/**
 * Skill làm video mặc định của doanh nghiệp (cài đặt `defaultVideoSkill`) — chỉ trả về khi skill đó đang có trong bảng skill của
 * CHÍNH doanh nghiệp này. Chiến dịch / kênh chỉ định skill riêng thì skill đó vẫn đứng trước.
 */
export function defaultVideoSkill(bizId: string): string | undefined {
  const key = String((bizSettings(bizId) as { defaultVideoSkill?: string }).defaultVideoSkill ?? "").trim();
  if (!key) return undefined;
  return q.get("SELECT id FROM skill WHERE biz_id = ? AND key = ? AND status = 'active'", bizId, key) ? key : undefined;
}
