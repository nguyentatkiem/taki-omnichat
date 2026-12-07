import { beforeAll, beforeEach, describe, expect, it } from "vitest";
import { DEFAULT_SETTINGS, insert, openDb, q, type Row } from "@dotaka/db";
import { AppError } from "@dotaka/shared";
import { adsAgent } from "@dotaka/agents";
import { ADS_REPORT_MAX_ROWS, adAccountsToSync, startAdsReport, today } from "./ads.ts";

let B = "";
let acc: Row;
const ZERO = { spend: 0, impressions: 0, clicks: 0, results: 0, reach: 0 };
const daysAgo = (n: number) => today(new Date(Date.now() - n * 86400_000));
let n = 0;

beforeAll(() => { openDb(":memory:"); });
beforeEach(() => {
  for (const t of ["biz", "ad_account", "campaign", "ad", "metric_snapshot", "task", "job", "audit_log"]) q.run(`DELETE FROM ${t}`);
  B = insert("biz", { name: "DOTAKA", timezone: "Asia/Ho_Chi_Minh", currency: "VND", settings: { ...DEFAULT_SETTINGS } }).id;
  acc = insert("ad_account", { biz_id: B, platform: "meta", external_id: "act_1", name: "TK", whitelisted: 1, status: "active" });
});

/** Ad kèm snapshot hôm nay. Đồng bộ thật ghi snapshot 0 đồng cho MỌI ad, nên ad không chi tiêu vẫn có dòng số liệu. */
function adOf(status: "active" | "paused", spend: number, results = 0, day = daysAgo(0)) {
  const ad = insert("ad", { biz_id: B, ad_account_id: acc.id, platform: "meta", external_id: `ad_${++n}`, name: `Ad ${n}`, status: status, daily_budget: 500_000 });
  insert("metric_snapshot", { biz_id: B, entity_type: "ad", entity_id: ad.id, day, metrics: spend ? { spend, impressions: 1000, clicks: 20, results, reach: 800 } : ZERO, source: "meta", captured_at: new Date().toISOString() });
  return ad;
}
const lastTask = () => q.get<Row>("SELECT * FROM task WHERE biz_id = ? AND agent_key = 'ads' ORDER BY created_at DESC", B)!;

describe("báo cáo ads tuần: bảng số liệu gửi cho Ads Agent", () => {
  it("bỏ hàng nghìn ad tạm dừng không chi tiêu (dù có snapshot 0 đồng) — chỉ giữ ad đang chạy hoặc có chi tiêu", () => {
    for (let i = 0; i < 300; i++) adOf("paused", 0);
    adOf("paused", 250_000, 3);
    adOf("active", 0);
    adOf("active", 400_000, 5);
    startAdsReport(B);
    const t = lastTask();
    expect(t.input.table).toHaveLength(3);
    expect(t.input.omitted).toBe(300 + 3 - 3);
  });

  it("xếp theo chi tiêu giảm dần; ad đang chạy chưa chi đứng sau cùng", () => {
    adOf("active", 0);
    adOf("paused", 100_000, 1);
    adOf("active", 900_000, 4);
    startAdsReport(B);
    const spends = lastTask().input.table.map((r: Row) => r.spend);
    expect(spends).toEqual([900_000, 100_000, 0]);
  });

  it("chặn trần số dòng, giữ các ad chi nhiều nhất", () => {
    for (let i = 1; i <= ADS_REPORT_MAX_ROWS + 30; i++) adOf("active", i * 1000, 1);
    startAdsReport(B);
    const t = lastTask();
    expect(t.input.table).toHaveLength(ADS_REPORT_MAX_ROWS);
    expect(t.input.table[0].spend).toBe((ADS_REPORT_MAX_ROWS + 30) * 1000);
    expect(t.input.omitted).toBe(30);
    // Bảng đủ nhỏ để không vượt trần token mỗi lần chạy (400.000 token ≈ 1,2 triệu ký tự).
    expect(JSON.stringify(t.input.table).length).toBeLessThan(60_000);
  });

  it("ad chi tiêu cách đây hơn 7 ngày không được tính", () => {
    adOf("paused", 800_000, 2, daysAgo(10));
    adOf("active", 0);
    startAdsReport(B);
    expect(lastTask().input.table).toHaveLength(1);
  });

  it("không có ad nào đang chạy / có chi tiêu: báo NO_ADS, không tạo việc rỗng", () => {
    adOf("paused", 0);
    expect(() => startAdsReport(B)).toThrowError(AppError);
    try { startAdsReport(B); } catch (e) { expect((e as AppError).code).toBe("NO_ADS"); }
    expect(q.get("SELECT id FROM task WHERE agent_key = 'ads'")).toBeUndefined();
  });

  it("chưa có ad nào: vẫn NO_ADS như cũ", () => {
    try { startAdsReport(B); expect.unreachable(); } catch (e) { expect((e as AppError).code).toBe("NO_ADS"); }
  });
});

describe("lời nhắn gửi Ads Agent", () => {
  it("nói rõ còn bao nhiêu ad không đưa vào bảng", () => {
    const u = adsAgent.buildUser({ table: [{ name: "A" }], omitted: 42 }, {} as never);
    expect(u).toContain("42 ad khác");
  });
  it("không thêm dòng ghi chú khi không bỏ ad nào", () => {
    expect(adsAgent.buildUser({ table: [{ name: "A" }], omitted: 0 }, {} as never)).not.toContain("ad khác");
  });
});

describe("chỉ tài khoản trong whitelist", () => {
  const other = () => insert("ad_account", { biz_id: B, platform: "meta", external_id: `act_o${++n}`, name: "TK khác", whitelisted: 0, status: "active" });
  function adIn(account: Row, spend: number) {
    const ad = insert("ad", { biz_id: B, ad_account_id: account.id, platform: "meta", external_id: `ad_${++n}`, name: `Ad ${n}`, status: "active", daily_budget: 500_000 });
    insert("metric_snapshot", { biz_id: B, entity_type: "ad", entity_id: ad.id, day: daysAgo(0), metrics: { spend, impressions: 1000, clicks: 20, results: 2, reach: 800 }, source: "meta", captured_at: new Date().toISOString() });
    return ad;
  }

  it("báo cáo AI bỏ ad của tài khoản đã gỡ khỏi whitelist", () => {
    const off = other();
    adIn(acc, 300_000);
    adIn(off, 900_000);
    adIn(off, 700_000);
    startAdsReport(B);
    const t = lastTask();
    expect(t.input.table).toHaveLength(1);
    expect(t.input.table[0].spend).toBe(300_000);
    expect(t.input.omitted).toBe(0);
  });

  it("chỉ còn ad ở tài khoản đã gỡ → NO_ADS (không báo cáo về tài khoản không còn nối)", () => {
    adIn(other(), 900_000);
    try { startAdsReport(B); expect.unreachable(); } catch (e) { expect((e as AppError).code).toBe("NO_ADS"); }
  });

  it("đồng bộ số liệu định kỳ chỉ kéo tài khoản trong whitelist", () => {
    const off = other();
    adIn(acc, 1000);
    adIn(off, 1000);
    expect(adAccountsToSync(B)).toEqual([acc.id]);
  });

  it("cấu hình tự chọn rõ tài khoản (vd. đẩy Google Sheets) giữ đúng lựa chọn, kể cả tài khoản ngoài whitelist", () => {
    const off = other();
    adIn(acc, 1000);
    adIn(off, 1000);
    expect(adAccountsToSync(B, [off.id])).toEqual([off.id]);
    expect(adAccountsToSync(B, [acc.id, off.id]).sort()).toEqual([acc.id, off.id].sort());
  });
});
