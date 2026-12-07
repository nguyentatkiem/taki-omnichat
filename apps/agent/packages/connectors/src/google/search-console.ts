import { createSign } from "node:crypto";
import { ConnectorError } from "../errors.ts";
import { parseServiceAccountKey } from "./ads.ts";

/**
 * Google Search Console API (dữ liệu thật của Google về website: lượt hiển thị, lượt bấm, CTR, thứ hạng trung bình theo từ khoá + trang).
 *  - Xác thực: SERVICE ACCOUNT (JSON key → JWT → access token 1 giờ) hoặc OAuth refresh token. token_uri LUÔN là địa chỉ Google cố định
 *    (không lấy từ file khoá — chống SSRF). Chỉ xin quyền ĐỌC (webmasters.readonly).
 *  - Service account phải được thêm làm người dùng của property trong Search Console (Cài đặt → Người dùng và quyền).
 *  - Dữ liệu trễ khoảng 2-3 ngày; "position" là thứ hạng TRUNG BÌNH có trọng số theo lượt hiển thị, không phải hạng của một lần tra cụ thể.
 */
const TOKEN_URI = "https://oauth2.googleapis.com/token";
const API = "https://www.googleapis.com/webmasters/v3";
const SCOPE = "https://www.googleapis.com/auth/webmasters.readonly";

export type SearchConsoleCreds = { service_account_json?: string; client_id?: string; client_secret?: string; refresh_token?: string; site_url?: string };
export type Fetcher = (url: string, init?: { method?: string; headers?: Record<string, string>; body?: string }) => Promise<{ ok: boolean; status: number; json: () => Promise<any> }>;
const realFetch: Fetcher = (url, init) => fetch(url, { ...init, signal: AbortSignal.timeout(30_000) });

const tokenCache = new Map<string, { token: string; exp: number }>();
/** Access token Google (service account JWT hoặc refresh token) cho 1 scope — dùng chung cho Search Console và GA4. */
export async function googleAccessToken(c: SearchConsoleCreds, f: Fetcher, scope: string = SCOPE): Promise<string> {
  const form = (o: Record<string, string>) => new URLSearchParams(o).toString();
  let cacheKey: string, body: string;
  if (c.service_account_json?.trim()) {
    const key = parseServiceAccountKey(c.service_account_json);
    cacheKey = `sa:${key.client_email}|${scope}`;
    const hit = tokenCache.get(cacheKey);
    if (hit && hit.exp > Date.now() + 60_000) return hit.token;
    const now = Math.floor(Date.now() / 1000), b64 = (o: unknown) => Buffer.from(JSON.stringify(o)).toString("base64url");
    const unsigned = `${b64({ alg: "RS256", typ: "JWT" })}.${b64({ iss: key.client_email, scope, aud: TOKEN_URI, iat: now, exp: now + 3600 })}`;
    let sig: string;
    try { sig = createSign("RSA-SHA256").update(unsigned).sign(key.private_key).toString("base64url"); }
    catch { throw new ConnectorError("InvalidRequest", "private_key trong file khoá bị hỏng — tạo khoá JSON mới cho service account"); }
    body = form({ grant_type: "urn:ietf:params:oauth:grant-type:jwt-bearer", assertion: `${unsigned}.${sig}` });
  } else if (c.refresh_token && c.client_id && c.client_secret) {
    cacheKey = `rt:${c.client_id}:${c.refresh_token.slice(-8)}|${scope}`;
    const hit = tokenCache.get(cacheKey);
    if (hit && hit.exp > Date.now() + 60_000) return hit.token;
    body = form({ grant_type: "refresh_token", refresh_token: c.refresh_token, client_id: c.client_id, client_secret: c.client_secret });
  } else throw new ConnectorError("InvalidRequest", "Cần khoá service account JSON (hoặc Client ID + Client secret + Refresh token)");
  let res: Awaited<ReturnType<Fetcher>>;
  try { res = await f(TOKEN_URI, { method: "POST", headers: { "content-type": "application/x-www-form-urlencoded" }, body }); }
  catch (e) { throw new ConnectorError("Transient", `Google: không kết nối được máy chủ xác thực (${e instanceof Error ? e.message : e})`); }
  const j = await res.json().catch(() => ({}));
  if (!res.ok || !j.access_token) {
    const why = j.error_description || j.error || `HTTP ${res.status}`;
    throw new ConnectorError("AuthError", j.error === "invalid_grant" ? `Google từ chối thông tin xác thực (${why}) — khoá bị xoá/vô hiệu hoá hoặc refresh token bị thu hồi. Tạo khoá mới rồi kết nối lại.` : `Google không cấp access token: ${why}`);
  }
  tokenCache.set(cacheKey, { token: j.access_token, exp: Date.now() + (Number(j.expires_in) || 3600) * 1000 });
  return j.access_token as string;
}

const HINTS: [RegExp, string][] = [
  [/has not been used in project|SERVICE_DISABLED|accessNotConfigured/i, "Google Search Console API chưa được bật trong project Google Cloud. Vào APIs & Services → Library → Google Search Console API → Enable, chờ vài phút rồi thử lại."],
  [/sufficient permission|forbidden|permission/i, "Tài khoản này chưa có quyền với website. Vào Search Console → Cài đặt → Người dùng và quyền → Thêm người dùng: dán email service account (…@….iam.gserviceaccount.com), quyền Hạn chế hoặc Đầy đủ."],
  [/not found|does not exist|unknown site/i, "Không thấy website này trong Search Console của tài khoản. Kiểm tra đúng dạng property: https://ten-mien.vn/ (tiền tố URL) hoặc sc-domain:ten-mien.vn (miền)."],
];
async function call(c: SearchConsoleCreds, f: Fetcher, path: string, body?: unknown): Promise<any> {
  const token = await googleAccessToken(c, f);
  let res: Awaited<ReturnType<Fetcher>>;
  try { res = await f(`${API}${path}`, { method: body ? "POST" : "GET", headers: { authorization: `Bearer ${token}`, ...(body ? { "content-type": "application/json" } : {}) }, ...(body ? { body: JSON.stringify(body) } : {}) }); }
  catch (e) { throw new ConnectorError("Transient", `Search Console: lỗi mạng (${e instanceof Error ? e.message : e})`); }
  const j = await res.json().catch(() => ({}));
  if (res.ok) return j;
  const msg = String(j?.error?.message ?? `HTTP ${res.status}`);
  const hint = HINTS.find(([re]) => re.test(msg))?.[1] ?? (res.status === 403 ? HINTS[1][1] : res.status === 404 ? HINTS[2][1] : undefined);
  if (res.status === 429) throw new ConnectorError("RateLimited", "Search Console: vượt hạn mức, thử lại sau");
  if (res.status >= 500) throw new ConnectorError("Transient", `Search Console lỗi máy chủ ${res.status}`);
  throw new ConnectorError(res.status === 401 ? "AuthError" : res.status === 404 ? "NotFound" : "InvalidRequest", `Search Console: ${msg}${hint ? ` — ${hint}` : ""}`);
}

export type ScSite = { siteUrl: string; permissionLevel: string };
export const listSearchConsoleSites = async (c: SearchConsoleCreds, f: Fetcher = realFetch): Promise<ScSite[]> =>
  (((await call(c, f, "/sites")).siteEntry ?? []) as ScSite[]).filter((s) => s.permissionLevel !== "siteUnverifiedUser");
/** Property của người dùng có chứa tên miền này (ưu tiên sc-domain:, rồi https://, rồi http://). */
export function pickSite(sites: ScSite[], wanted?: string): ScSite | null {
  const w = (wanted ?? "").trim().toLowerCase();
  if (w) return sites.find((s) => s.siteUrl.toLowerCase() === w) ?? sites.find((s) => s.siteUrl.toLowerCase().replace(/^sc-domain:|^https?:\/\/(www\.)?|\/$/g, "") === w.replace(/^sc-domain:|^https?:\/\/(www\.)?|\/$/g, "")) ?? null;
  return null;
}
/** Kiểm tra kết nối: lấy danh sách website, chọn đúng property. */
export async function searchConsoleTest(c: SearchConsoleCreds, f: Fetcher = realFetch) {
  const sites = await listSearchConsoleSites(c, f);
  if (!sites.length) throw new ConnectorError("InvalidRequest", "Kết nối được Google nhưng tài khoản chưa được thêm vào website nào trong Search Console. " + HINTS[1][1]);
  const site = c.site_url?.trim() ? pickSite(sites, c.site_url) : sites[0];
  if (!site) throw new ConnectorError("NotFound", `Không thấy "${c.site_url}" trong danh sách website của tài khoản (${sites.map((s) => s.siteUrl).join(", ")}).`);
  return { accountId: site.siteUrl, name: `Search Console · ${site.siteUrl}`, siteUrl: site.siteUrl, permission: site.permissionLevel, sites: sites.map((s) => s.siteUrl) };
}

export type ScRow = { keys: string[]; clicks: number; impressions: number; ctr: number; position: number };
const ymd = (d: Date) => d.toISOString().slice(0, 10);
/**
 * Truy vấn Search Analytics (web). `days` ngày kết thúc cách hôm nay `lagDays` (dữ liệu chưa đủ trong 2-3 ngày gần nhất).
 * Tự lật trang (tối đa 25.000 dòng/lượt) tới `maxRows`.
 */
export async function searchConsoleQuery(c: SearchConsoleCreds, siteUrl: string, o: { dimensions: ("query" | "page" | "date")[]; days?: number; lagDays?: number; maxRows?: number; pageSize?: number; now?: Date }, f: Fetcher = realFetch): Promise<ScRow[]> {
  const now = o.now ?? new Date(), end = new Date(now.getTime() - (o.lagDays ?? 3) * 86400_000), start = new Date(end.getTime() - ((o.days ?? 28) - 1) * 86400_000);
  const max = o.maxRows ?? 25_000, page = Math.min(25_000, o.pageSize ?? 25_000), rows: ScRow[] = [];
  for (let startRow = 0; rows.length < max; startRow += page) {
    const j = await call(c, f, `/sites/${encodeURIComponent(siteUrl)}/searchAnalytics/query`, { startDate: ymd(start), endDate: ymd(end), dimensions: o.dimensions, type: "web", rowLimit: page, startRow, dataState: "final" });
    const got = (j.rows ?? []) as ScRow[];
    rows.push(...got);
    if (got.length < page) break;
  }
  return rows.slice(0, max);
}
