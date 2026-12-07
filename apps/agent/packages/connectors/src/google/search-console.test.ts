import { createVerify, generateKeyPairSync } from "node:crypto";
import { describe, expect, it } from "vitest";
import { ConnectorError } from "../errors.ts";
import { listSearchConsoleSites, pickSite, searchConsoleQuery, searchConsoleTest, type Fetcher } from "./search-console.ts";

const { privateKey, publicKey } = generateKeyPairSync("rsa", { modulusLength: 2048, privateKeyEncoding: { type: "pkcs8", format: "pem" }, publicKeyEncoding: { type: "spki", format: "pem" } });
const sa = (n = 1) => JSON.stringify({ type: "service_account", client_email: `seo${n}@proj.iam.gserviceaccount.com`, private_key: privateKey });
const res = (status: number, body: unknown) => ({ ok: status >= 200 && status < 300, status, json: async () => body });

/** Google giả: cấp token cho JWT hợp lệ, trả danh sách website + dữ liệu truy vấn theo kịch bản. */
function fakeGoogle(o: { sites?: unknown; rowsByStart?: Record<number, unknown[]>; apiError?: { status: number; message: string }; tokenError?: string } = {}) {
  const calls: { url: string; body?: any; auth?: string }[] = [];
  const f: Fetcher = async (url, init) => {
    if (url === "https://oauth2.googleapis.com/token") {
      const form = new URLSearchParams(init!.body);
      calls.push({ url, body: Object.fromEntries(form) });
      if (o.tokenError) return res(400, { error: o.tokenError, error_description: "Invalid grant" });
      if (form.get("grant_type")?.includes("jwt-bearer")) {
        const [h, c, s] = form.get("assertion")!.split(".");
        const ok = createVerify("RSA-SHA256").update(`${h}.${c}`).verify(publicKey, Buffer.from(s, "base64url"));
        if (!ok) return res(400, { error: "invalid_grant" });
      }
      return res(200, { access_token: `tok-${calls.length}`, expires_in: 3600 });
    }
    calls.push({ url, body: init?.body ? JSON.parse(init.body) : undefined, auth: init?.headers?.authorization });
    if (o.apiError) return res(o.apiError.status, { error: { message: o.apiError.message } });
    if (url.endsWith("/sites")) return res(200, o.sites ?? { siteEntry: [] });
    const start = JSON.parse(init!.body!).startRow as number;
    return res(200, { rows: o.rowsByStart?.[start] ?? [] });
  };
  return { f, calls };
}
const row = (q: string, pos: number, imp = 100, clicks = 5) => ({ keys: [q], clicks, impressions: imp, ctr: clicks / imp, position: pos });

describe("Google Search Console: xác thực + truy vấn", () => {
  it("service account ký JWT RS256 đúng (verify được bằng public key), chỉ xin quyền ĐỌC, gọi đúng token_uri cố định", async () => {
    const g = fakeGoogle({ sites: { siteEntry: [{ siteUrl: "sc-domain:dotaka.vn", permissionLevel: "siteRestrictedUser" }] } });
    await listSearchConsoleSites({ service_account_json: sa(10) }, g.f);
    const tok = g.calls[0];
    expect(tok.url).toBe("https://oauth2.googleapis.com/token");
    const claims = JSON.parse(Buffer.from(tok.body.assertion.split(".")[1], "base64url").toString());
    expect(claims).toMatchObject({ iss: "seo10@proj.iam.gserviceaccount.com", scope: "https://www.googleapis.com/auth/webmasters.readonly", aud: "https://oauth2.googleapis.com/token" });
    expect(g.calls[1].auth).toBe("Bearer tok-1");
  });
  it("token được dùng lại (không xin lại mỗi lượt)", async () => {
    const g = fakeGoogle({ sites: { siteEntry: [{ siteUrl: "https://a.vn/", permissionLevel: "siteOwner" }] } });
    await listSearchConsoleSites({ service_account_json: sa(11) }, g.f);
    await listSearchConsoleSites({ service_account_json: sa(11) }, g.f);
    expect(g.calls.filter((c) => c.url.includes("oauth2")).length).toBe(1);
  });
  it("OAuth refresh token cũng dùng được; thiếu thông tin → báo rõ", async () => {
    const g = fakeGoogle({ sites: { siteEntry: [{ siteUrl: "https://a.vn/", permissionLevel: "siteOwner" }] } });
    await listSearchConsoleSites({ client_id: "cid", client_secret: "sec", refresh_token: "rt-abcdefgh" }, g.f);
    expect(g.calls[0].body).toMatchObject({ grant_type: "refresh_token", client_id: "cid" });
    await expect(listSearchConsoleSites({}, g.f)).rejects.toThrow(/service account/);
  });
  it("khoá hỏng / không phải service account / Google từ chối → lỗi tiếng Việt dễ hiểu", async () => {
    const g = fakeGoogle();
    await expect(listSearchConsoleSites({ service_account_json: "không phải json" }, g.f)).rejects.toThrow(/Không đọc được JSON/);
    await expect(listSearchConsoleSites({ service_account_json: JSON.stringify({ web: {} }) }, g.f)).rejects.toThrow(/OAuth client/);
    await expect(listSearchConsoleSites({ service_account_json: sa(12) }, fakeGoogle({ tokenError: "invalid_grant" }).f)).rejects.toThrow(/Google từ chối thông tin xác thực/);
  });
  it("chọn đúng property: khớp chính xác, khớp theo tên miền (sc-domain / https / www), không có → null", () => {
    const sites = [{ siteUrl: "https://www.dotaka.vn/", permissionLevel: "siteOwner" }, { siteUrl: "sc-domain:khac.vn", permissionLevel: "siteOwner" }];
    expect(pickSite(sites, "https://www.dotaka.vn/")?.siteUrl).toBe("https://www.dotaka.vn/");
    expect(pickSite(sites, "sc-domain:dotaka.vn")?.siteUrl).toBe("https://www.dotaka.vn/");
    expect(pickSite(sites, "dotaka.vn")?.siteUrl).toBe("https://www.dotaka.vn/");
    expect(pickSite(sites, "khongco.vn")).toBeNull();
  });
  it("kiểm tra kết nối: bỏ website chưa xác minh; chưa được cấp quyền website nào → hướng dẫn thêm người dùng", async () => {
    const ok = fakeGoogle({ sites: { siteEntry: [{ siteUrl: "https://x.vn/", permissionLevel: "siteUnverifiedUser" }, { siteUrl: "sc-domain:dotaka.vn", permissionLevel: "siteRestrictedUser" }] } });
    expect(await searchConsoleTest({ service_account_json: sa(13) }, ok.f)).toMatchObject({ siteUrl: "sc-domain:dotaka.vn", sites: ["sc-domain:dotaka.vn"] });
    await expect(searchConsoleTest({ service_account_json: sa(13), site_url: "https://khac.vn/" }, ok.f)).rejects.toThrow(/Không thấy "https:\/\/khac\.vn\/"/);
    await expect(searchConsoleTest({ service_account_json: sa(14) }, fakeGoogle({ sites: {} }).f)).rejects.toThrow(/Người dùng và quyền/);
  });
  it("truy vấn: đúng khoảng ngày (trễ 3 ngày, 28 ngày), chỉ web, lật trang tới khi hết dòng", async () => {
    const page1 = Array.from({ length: 3 }, (_, i) => row(`q${i}`, 5 + i)), page2 = [row("q3", 9)];
    const g = fakeGoogle({ rowsByStart: { 0: page1, 3: page2 } });
    // mỗi trang 3 dòng → trang 1 đủ 3 (lật tiếp), trang 2 chỉ 1 dòng (dừng)
    const rows = await searchConsoleQuery({ service_account_json: sa(15) }, "sc-domain:dotaka.vn", { dimensions: ["query"], maxRows: 10, pageSize: 3, now: new Date("2026-11-14T00:00:00Z") }, g.f);
    expect(rows).toHaveLength(4);
    const q = g.calls.find((c) => c.url.includes("searchAnalytics"))!;
    expect(q.url).toContain("/sites/sc-domain%3Adotaka.vn/searchAnalytics/query");
    expect(q.body).toMatchObject({ startDate: "2026-10-15", endDate: "2026-11-11", dimensions: ["query"], type: "web" });
  });
  it("lỗi thường gặp có gợi ý sửa: chưa bật API, thiếu quyền, không thấy website, hết hạn mức", async () => {
    const run = (status: number, message: string) => searchConsoleQuery({ service_account_json: sa(16) }, "https://a.vn/", { dimensions: ["query"] }, fakeGoogle({ apiError: { status, message } }).f);
    await expect(run(403, "Google Search Console API has not been used in project 123 before")).rejects.toThrow(/Library → Google Search Console API → Enable/);
    await expect(run(403, "User does not have sufficient permission for site 'https://a.vn/'")).rejects.toThrow(/Thêm người dùng/);
    await expect(run(404, "Site not found")).rejects.toThrow(/sc-domain:/);
    await expect(run(429, "Quota exceeded")).rejects.toMatchObject({ kind: "RateLimited" });
    await expect(run(503, "x")).rejects.toBeInstanceOf(ConnectorError);
  });
});
