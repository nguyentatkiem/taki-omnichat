import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { DEFAULT_SETTINGS, closeDb, insert, openDb, q, setAppSetting, type Row } from "@dotaka/db";
import { collectReport, renderReportText, reportChannelIds, setReportChannelIds } from "./daily-report.ts";
import { renderReportHtml } from "./daily-report-html.ts";

/**
 * Phần "Chỉ số từng kênh" của báo cáo chỉ gồm các kênh Sếp chọn (Taki Life, Taki Daily, AI Scale Up), không phải cả chục Trang đang bật.
 * Chọn theo MÃ kênh: tên Taki Life / Taki Daily từng có bản trùng đã gỡ.
 */
let B: string;
let life: Row, daily: Row, scale: Row, other1: Row, other2: Row, oldLife: Row;
const NOW = new Date("2026-11-09T02:00:00Z");
const fb = (name: string, extra: Row = {}) => insert("channel", { biz_id: B, platform: "facebook", kind: "page", name, external_id: `P_${name}`, enabled: 1, whitelisted: 1, meta: {}, ...extra });

beforeAll(() => {
  process.env.DB_PATH = ":memory:";
  openDb(":memory:");
  B = insert("biz", { name: "Shop", settings: { ...DEFAULT_SETTINGS, llm: { provider: "sandbox" } } }).id;
  life = fb("Taki Life");
  daily = fb("Taki Daily");
  scale = fb("AI Scale Up");
  other1 = fb("Taki Nhìn Thấu Cuộc Đời");
  other2 = fb("Remin Cafe");
  oldLife = fb("Taki Life", { enabled: 0, external_id: "takilife.12", meta: { removedAt: "2026-11-05T08:13:12.382Z" } }); // bản trùng đã gỡ
});
afterAll(() => closeDb());

const names = async (period: "week" | "day" = "week") => (await collectReport(B, NOW, period)).channels.map((c) => c.name).sort();

describe("kênh đưa vào phần chỉ số", () => {
  it("chưa đặt → mọi Trang đang bật (như trước), không tính bản trùng đã gỡ", async () => {
    expect(reportChannelIds(B)).toBeNull();
    expect(await names()).toEqual(["AI Scale Up", "Remin Cafe", "Taki Daily", "Taki Life", "Taki Nhìn Thấu Cuộc Đời"]);
  });

  it("đặt 3 kênh → báo cáo chỉ có đúng 3 kênh đó", async () => {
    setReportChannelIds(B, [life.id as string, daily.id as string, scale.id as string]);
    expect(reportChannelIds(B)).toEqual([life.id, daily.id, scale.id]);
    expect(await names()).toEqual(["AI Scale Up", "Taki Daily", "Taki Life"]);
    expect(await names("day")).toEqual(["AI Scale Up", "Taki Daily", "Taki Life"]);
  });

  it("tin chữ và file HTML cũng chỉ nhắc 3 kênh", async () => {
    const d = await collectReport(B, NOW, "week");
    const text = renderReportText(d), html = renderReportHtml(d);
    for (const t of [text, html]) {
      expect(t).not.toContain("Remin Cafe");
      expect(t).not.toContain("Taki Nhìn Thấu Cuộc Đời");
    }
    expect(html).toContain("AI Scale Up");
    expect(html).toContain("Taki Daily");
  });

  it("chọn theo mã kênh: bản trùng tên đã gỡ không lọt vào", async () => {
    setReportChannelIds(B, [oldLife.id as string]);
    expect(await names()).toEqual([]); // kênh đã tắt / gỡ không hiện dù được chọn
    setReportChannelIds(B, [life.id as string]);
    expect(await names()).toEqual(["Taki Life"]);
  });

  it("danh sách rỗng → quay về mọi Trang đang bật", async () => {
    setReportChannelIds(B, []);
    expect(reportChannelIds(B)).toBeNull();
    expect((await names()).length).toBe(5);
  });

  it("cài đặt của doanh nghiệp này không ảnh hưởng doanh nghiệp khác", async () => {
    const B2 = insert("biz", { name: "Khác", settings: { ...DEFAULT_SETTINGS, llm: { provider: "sandbox" } } }).id;
    insert("channel", { biz_id: B2, platform: "facebook", kind: "page", name: "Trang Khác", external_id: "PK", enabled: 1, whitelisted: 1, meta: {} });
    setReportChannelIds(B, [life.id as string]);
    expect(reportChannelIds(B2)).toBeNull();
    expect((await collectReport(B2, NOW, "week")).channels.map((c) => c.name)).toEqual(["Trang Khác"]);
    setAppSetting(`reportChannels:${B}`, {}); // dọn
    q.run("DELETE FROM biz WHERE id = ?", B2);
  });
});
