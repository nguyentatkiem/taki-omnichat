import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { DEFAULT_SETTINGS, closeDb, insert, openDb, type Row } from "@dotaka/db";
import { collectReport, renderReportText } from "./daily-report.ts";
import { renderReportHtml } from "./daily-report-html.ts";

/**
 * Phần quảng cáo của báo cáo tuần: GỘP theo tài khoản (tổng chi tiêu, kết quả, chi phí/kết quả, CTR, CPC, hiển thị, xu hướng 7 ngày, số chiến dịch gộp).
 * Không in danh sách từng quảng cáo / từng chiến dịch (trước đây dài dòng, kèm tên + "Hiệu quả nhất" / "Tốn tiền").
 */
let B: string;
let acc: Row, other: Row;
const NOW = new Date("2026-11-09T02:00:00Z"); // tuần báo cáo: 02/11 → 08/11
let n = 0;

function adIn(account: Row, campaign: string, adName: string, day: string, m: { spend: number; impressions: number; clicks: number; results: number; reach: number }) {
  const camp = insert("campaign", { biz_id: B, ad_account_id: account.id, platform: "meta", external_id: `c_${campaign}`, name: campaign, objective: "messages", status: "active" });
  const ad = insert("ad", { biz_id: B, ad_account_id: account.id, platform: "meta", external_id: `a${++n}`, campaign_id: camp.id, name: adName, status: "active", daily_budget: 500_000 });
  insert("metric_snapshot", { biz_id: B, entity_type: "ad", entity_id: ad.id, day, metrics: m, source: "meta", captured_at: "2026-11-09T01:00:00.000Z" });
}

beforeAll(() => {
  process.env.DB_PATH = ":memory:";
  openDb(":memory:");
  B = insert("biz", { name: "Shop", settings: { ...DEFAULT_SETTINGS, llm: { provider: "sandbox" } } }).id;
  acc = insert("ad_account", { biz_id: B, platform: "meta", external_id: "act_1", name: "CÔNG TY TAKI 01 ( VAT)", currency: "VND", status: "active", whitelisted: 1, meta: {} });
  other = insert("ad_account", { biz_id: B, platform: "meta", external_id: "act_4", name: "CÔNG TY TAKI 04 (VAT)", currency: "VND", status: "active", whitelisted: 0, meta: {} });
  // 3 chiến dịch, 4 quảng cáo; 1 quảng cáo tốn tiền không ra kết quả
  adIn(acc, "AI POWER - AICOACHING - 14/1", "ảnh affi1", "2026-11-03", { spend: 1_000_000, impressions: 40_000, clicks: 800, results: 20, reach: 30_000 });
  adIn(acc, "AI POWER - AICOACHING - 14/1", "ảnh affi 2", "2026-11-04", { spend: 600_000, impressions: 20_000, clicks: 300, results: 10, reach: 15_000 });
  adIn(acc, "AI POWER - AICOACHING - 31/12", "video kết quả 1389", "2026-11-05", { spend: 1_400_000, impressions: 60_000, clicks: 1_500, results: 40, reach: 45_000 });
  adIn(acc, "AI SOLO Đ.A", "ad lỗ không kết quả", "2026-11-06", { spend: 500_000, impressions: 10_000, clicks: 50, results: 0, reach: 8_000 });
  adIn(other, "CAMP TÀI KHOẢN KHÁC", "ad tài khoản khác", "2026-11-05", { spend: 9_000_000, impressions: 900_000, clicks: 9_000, results: 90, reach: 800_000 });
});
afterAll(() => closeDb());

describe("quảng cáo gộp theo tài khoản", () => {
  it("tổng đúng: chỉ tài khoản đang nối, cộng mọi chiến dịch", async () => {
    const d = await collectReport(B, NOW, "week");
    expect(d.ads.accounts).toEqual(["CÔNG TY TAKI 01 ( VAT)"]);
    expect(d.ads.cur).toMatchObject({ spend: 3_500_000, results: 70, clicks: 2_650, impressions: 130_000, count: 4 });
    expect(d.ads.campaigns).toBe(3);
  });

  it("tin chữ: các dòng tổng, không có tên quảng cáo / chiến dịch, không còn 'Hiệu quả nhất' / 'Tốn tiền'", async () => {
    const t = renderReportText(await collectReport(B, NOW, "week"));
    expect(t).toContain("**4. QUẢNG CÁO**");
    expect(t).toContain("Tài khoản: CÔNG TY TAKI 01 ( VAT) · gộp 3 chiến dịch (4 quảng cáo có chi tiêu)");
    expect(t).toContain("Chi tiêu **3.500.000đ**");
    expect(t).toContain("Kết quả **70**");
    expect(t).toContain("chi phí/kết quả **50.000đ**");
    expect(t).toMatch(/CTR 2,04%|CTR 2\.04%/);
    for (const name of ["ảnh affi", "AICOACHING", "video kết quả 1389", "AI SOLO", "ad lỗ", "TAKI 04", "CAMP TÀI KHOẢN KHÁC"]) expect(t).not.toContain(name);
    expect(t).not.toContain("Hiệu quả nhất");
    expect(t).not.toContain("Tốn tiền chưa ra kết quả");
  });

  it("HTML: ô tổng + biểu đồ 7 ngày, không còn danh sách 'Từng quảng cáo'", async () => {
    const h = renderReportHtml(await collectReport(B, NOW, "week"));
    expect(h).toContain("Gộp toàn bộ <b>3 chiến dịch</b> (4 quảng cáo có chi tiêu)");
    expect(h).toContain("Chi tiêu 7 ngày");
    expect(h).toContain("Chi phí / kết quả");
    expect(h).not.toContain("Từng quảng cáo");
    for (const name of ["ảnh affi", "AICOACHING", "video kết quả 1389", "AI SOLO", "ad lỗ", "TAKI 04", "Hiệu quả nhất", "Nên tắt / đổi"]) expect(h).not.toContain(name);
  });

  it("phần phân tích vẫn nêu việc cần làm dạng tổng (số quảng cáo tốn tiền chưa ra kết quả), không kèm tên", async () => {
    const d = await collectReport(B, NOW, "week");
    const waste = d.notes.find((x) => x.text.includes("chưa ra kết quả"));
    expect(waste?.text).toContain("1 quảng cáo tiêu 500.000đ chưa ra kết quả");
    expect(waste?.text).not.toContain("ad lỗ");
  });

  it("báo cáo ngày vẫn không có mục quảng cáo", async () => {
    const t = renderReportText(await collectReport(B, NOW, "day"));
    expect(t).not.toContain("QUẢNG CÁO");
  });
});
