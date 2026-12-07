import { generateKeyPairSync } from "node:crypto";
import { describe, expect, it } from "vitest";
import { ConnectorError } from "../errors.ts";
import { ga4Report, ga4Test, listGa4Properties, normPropertyId } from "./ga4.ts";
import type { Fetcher } from "./search-console.ts";

const { privateKey } = generateKeyPairSync("rsa", { modulusLength: 2048, privateKeyEncoding: { type: "pkcs8", format: "pem" }, publicKeyEncoding: { type: "spki", format: "pem" } });
let n = 0;
const sa = () => JSON.stringify({ type: "service_account", client_email: `ga${++n}@proj.iam.gserviceaccount.com`, private_key: privateKey });
const res = (status: number, body: unknown) => ({ ok: status >= 200 && status < 300, status, json: async () => body });

/** Google giả: token, Admin API (accountSummaries), Data API (runReport). */
function fakeGoogle(o: { summaries?: unknown; adminError?: { status: number; message: string }; dataError?: { status: number; message: string }; report?: unknown } = {}) {
  const calls: { url: string; body?: any; scope?: string }[] = [];
  const f: Fetcher = async (url, init) => {
    if (url === "https://oauth2.googleapis.com/token") {
      const jwt = new URLSearchParams(init!.body).get("assertion")!.split(".")[1];
      calls.push({ url, scope: JSON.parse(Buffer.from(jwt, "base64url").toString()).scope });
      return res(200, { access_token: "tok", expires_in: 3600 });
    }
    calls.push({ url, body: init?.body ? JSON.parse(init.body) : undefined });
    if (url.includes("analyticsadmin")) return o.adminError ? res(o.adminError.status, { error: { message: o.adminError.message } }) : res(200, o.summaries ?? { accountSummaries: [] });
    if (o.dataError) return res(o.dataError.status, { error: { message: o.dataError.message } });
    return res(200, o.report ?? { metricHeaders: [{ name: "sessions" }, { name: "totalUsers" }], rows: [{ metricValues: [{ value: "120" }, { value: "95" }] }] });
  };
  return { f, calls };
}
const summaries = { accountSummaries: [{ displayName: "TAKI", propertySummaries: [{ property: "properties/111", displayName: "taki.vn" }, { property: "properties/222", displayName: "blog" }] }] };

describe("Google Analytics 4: kết nối + báo cáo", () => {
  it("Property ID nhận nhiều dạng; sai dạng báo rõ", () => {
    expect(normPropertyId("properties/123456789")).toBe("123456789");
    expect(normPropertyId(" 123456789 ")).toBe("123456789");
    expect(normPropertyId("https://analytics.google.com/analytics/web/#/p123456789/reports")).toBe("123456789");
    expect(normPropertyId("")).toBe("");
    expect(() => normPropertyId("G-ABC123")).toThrow(/dãy số/);
  });
  it("chỉ xin quyền ĐỌC analytics; không nhập Property ID → lấy thuộc tính đầu tiên và chạy thử báo cáo 7 ngày", async () => {
    const g = fakeGoogle({ summaries });
    const r = await ga4Test({ service_account_json: sa() }, g.f);
    expect(g.calls.find((c) => c.scope)!.scope).toBe("https://www.googleapis.com/auth/analytics.readonly");
    expect(r).toMatchObject({ propertyId: "111", propertyName: "taki.vn", name: "GA4 · taki.vn", sessions7d: 120, users7d: 95, accountId: "ga4:111" });
    expect(r.properties).toEqual([{ id: "111", name: "taki.vn" }, { id: "222", name: "blog" }]);
    const report = g.calls.find((c) => c.url.includes(":runReport"))!;
    expect(report.url).toBe("https://analyticsdata.googleapis.com/v1beta/properties/111:runReport");
    expect(report.body.dateRanges).toEqual([{ startDate: "7daysAgo", endDate: "yesterday" }]);
  });
  it("có Property ID mà Admin API chưa bật → vẫn kết nối được (chỉ thiếu tên thuộc tính)", async () => {
    const g = fakeGoogle({ adminError: { status: 403, message: "Google Analytics Admin API has not been used in project 42 before or it is disabled." } });
    const r = await ga4Test({ service_account_json: sa(), property_id: "properties/222" }, g.f);
    expect(r).toMatchObject({ propertyId: "222", propertyName: null, name: "GA4 · thuộc tính 222" });
  });
  it("không Property ID và chưa được thêm vào thuộc tính nào → hướng dẫn thêm email service account làm Người xem", async () => {
    const g = fakeGoogle({ summaries: { accountSummaries: [] } });
    await expect(ga4Test({ service_account_json: sa() }, g.f)).rejects.toThrow(/Người xem/);
  });
  it("lỗi Data API dịch sang hướng dẫn: chưa bật API / chưa có quyền / sai ID", async () => {
    const run = (status: number, message: string) => ga4Report({ service_account_json: sa() }, "111", { startDate: "7daysAgo", endDate: "yesterday", metrics: ["sessions"] }, fakeGoogle({ dataError: { status, message } }).f);
    await expect(run(403, "Google Analytics Data API has not been used in project 42 before or it is disabled.")).rejects.toThrow(/Google Analytics Data API → Enable/);
    const perm = await run(403, "User does not have sufficient permissions for this property.").catch((e) => e);
    expect(perm).toBeInstanceOf(ConnectorError);
    expect(perm.kind).toBe("AuthError");
    expect(perm.message).toMatch(/Quản lý quyền truy cập thuộc tính/);
    await expect(run(404, "Requested entity was not found.")).rejects.toThrow(/Property ID/);
  });
  it("báo cáo theo chiều: đọc giá trị theo tên chỉ số, sắp theo chỉ số khi có orderByMetric", async () => {
    const g = fakeGoogle({ report: { metricHeaders: [{ name: "sessions" }, { name: "keyEvents" }], rows: [{ dimensionValues: [{ value: "Organic Search" }], metricValues: [{ value: "80" }, { value: "3" }] }, { dimensionValues: [{ value: "Direct" }], metricValues: [{ value: "40" }, { value: "0" }] }] } });
    const rows = await ga4Report({ service_account_json: sa() }, "111", { startDate: "28daysAgo", endDate: "yesterday", metrics: ["sessions", "keyEvents"], dimensions: ["sessionDefaultChannelGroup"], orderByMetric: "sessions" }, g.f);
    expect(rows).toEqual([{ dims: ["Organic Search"], values: { sessions: 80, keyEvents: 3 } }, { dims: ["Direct"], values: { sessions: 40, keyEvents: 0 } }]);
    const body = g.calls.find((c) => c.url.includes(":runReport"))!.body;
    expect(body.orderBys).toEqual([{ metric: { metricName: "sessions" }, desc: true }]);
    expect(body.dimensions).toEqual([{ name: "sessionDefaultChannelGroup" }]);
  });
  it("liệt kê thuộc tính qua nhiều trang", async () => {
    let page = 0;
    const f: Fetcher = async (url) => {
      if (url.includes("oauth2")) return res(200, { access_token: "t", expires_in: 3600 });
      page++;
      return res(200, page === 1 ? { accountSummaries: [{ propertySummaries: [{ property: "properties/1", displayName: "a" }] }], nextPageToken: "x" } : { accountSummaries: [{ propertySummaries: [{ property: "properties/2", displayName: "b" }] }] });
    };
    expect((await listGa4Properties({ service_account_json: sa() }, f)).map((p) => p.propertyId)).toEqual(["1", "2"]);
  });
});
