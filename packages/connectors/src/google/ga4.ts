import { ConnectorError } from "../errors.ts";
import { googleAccessToken, type Fetcher, type SearchConsoleCreds } from "./search-console.ts";

/**
 * Google Analytics 4 (Data API + Admin API), chỉ đọc (analytics.readonly).
 *  - Dùng chung khoá service account với Search Console / Sheets / Google Ads.
 *  - Service account phải được thêm vào THUỘC TÍNH GA4 (Quản trị → Quản lý quyền truy cập thuộc tính → quyền Người xem).
 *  - Cần bật "Google Analytics Data API"; "Google Analytics Admin API" chỉ để tự liệt kê thuộc tính (không bật thì nhập Property ID).
 */
const DATA_API = "https://analyticsdata.googleapis.com/v1beta";
const ADMIN_API = "https://analyticsadmin.googleapis.com/v1beta";
const SCOPE = "https://www.googleapis.com/auth/analytics.readonly";

export type Ga4Creds = SearchConsoleCreds & { property_id?: string };
export type Ga4Property = { propertyId: string; name: string; account: string };
const realFetch: Fetcher = (url, init) => fetch(url, { ...init, signal: AbortSignal.timeout(30_000) });

/** "properties/123", "123", hoặc link GA có "p123" → "123". */
export function normPropertyId(v?: string | null): string {
  const s = String(v ?? "").trim();
  if (!s) return "";
  const m = s.match(/properties\/(\d+)/) ?? s.match(/[^a-z]p(\d{6,})/i) ?? s.match(/^(\d+)$/);
  if (!m) throw new ConnectorError("InvalidRequest", `Property ID "${s}" không đúng dạng — là một dãy số (GA4 → Quản trị → Chi tiết thuộc tính → ID thuộc tính).`);
  return m[1];
}

const HINT_API = (api: string) => `${api} chưa được bật trong project Google Cloud. Vào console.cloud.google.com → APIs & Services → Library → ${api} → Enable, chờ vài phút rồi thử lại.`;
const HINT_PERM = (email?: string) => `Service account${email ? ` ${email}` : ""} chưa có quyền với thuộc tính GA4. Vào analytics.google.com → Quản trị → Quản lý quyền truy cập thuộc tính → + → Thêm người dùng → dán email service account, vai trò Người xem.`;
const saEmail = (c: Ga4Creds) => { try { return JSON.parse(c.service_account_json ?? "{}").client_email as string | undefined; } catch { return undefined; } };

async function call(c: Ga4Creds, f: Fetcher, url: string, api: "Google Analytics Data API" | "Google Analytics Admin API", body?: unknown): Promise<any> {
  const token = await googleAccessToken(c, f, SCOPE);
  let res: Awaited<ReturnType<Fetcher>>;
  try { res = await f(url, { method: body ? "POST" : "GET", headers: { authorization: `Bearer ${token}`, ...(body ? { "content-type": "application/json" } : {}) }, ...(body ? { body: JSON.stringify(body) } : {}) }); }
  catch (e) { throw new ConnectorError("Transient", `Google Analytics: không kết nối được (${e instanceof Error ? e.message : e})`); }
  const j = await res.json().catch(() => ({}));
  if (res.ok) return j;
  const msg = String(j?.error?.message ?? `HTTP ${res.status}`);
  if (res.status === 429) throw new ConnectorError("RateLimited", "Google Analytics: vượt hạn mức, thử lại sau");
  if (res.status >= 500) throw new ConnectorError("Transient", `Google Analytics lỗi máy chủ ${res.status}`);
  if (/has not been used in project|SERVICE_DISABLED|accessNotConfigured|is disabled/i.test(msg)) throw new ConnectorError("InvalidRequest", `Google Analytics: ${HINT_API(api)}`);
  if (res.status === 403 || /permission/i.test(msg)) throw new ConnectorError("AuthError", `Google Analytics: ${HINT_PERM(saEmail(c))}`);
  if (res.status === 404) throw new ConnectorError("NotFound", `Google Analytics: không thấy thuộc tính này — kiểm tra lại Property ID (${msg}).`);
  throw new ConnectorError(res.status === 401 ? "AuthError" : "InvalidRequest", `Google Analytics: ${msg}`);
}

/** Các thuộc tính GA4 service account xem được (Admin API · accountSummaries). */
export async function listGa4Properties(c: Ga4Creds, f: Fetcher = realFetch): Promise<Ga4Property[]> {
  const out: Ga4Property[] = [];
  let pageToken = "";
  for (let i = 0; i < 10; i++) {
    const j = await call(c, f, `${ADMIN_API}/accountSummaries?pageSize=200${pageToken ? `&pageToken=${encodeURIComponent(pageToken)}` : ""}`, "Google Analytics Admin API");
    for (const a of j.accountSummaries ?? []) for (const p of a.propertySummaries ?? []) out.push({ propertyId: normPropertyId(p.property), name: p.displayName ?? p.property, account: a.displayName ?? a.account ?? "" });
    pageToken = j.nextPageToken ?? "";
    if (!pageToken) break;
  }
  return out;
}

export type Ga4Metric = "sessions" | "totalUsers" | "newUsers" | "activeUsers" | "screenPageViews" | "engagementRate" | "averageSessionDuration" | "bounceRate" | "keyEvents" | "conversions";
export type Ga4Row = { dims: string[]; values: Record<string, number> };
/** runReport (Data API). Ngày dạng YYYY-MM-DD hoặc "7daysAgo"/"yesterday"/"today". */
export async function ga4Report(c: Ga4Creds, propertyId: string, spec: { startDate: string; endDate: string; metrics: Ga4Metric[]; dimensions?: string[]; limit?: number; orderByMetric?: Ga4Metric }, f: Fetcher = realFetch): Promise<Ga4Row[]> {
  const id = normPropertyId(propertyId);
  if (!id) throw new ConnectorError("InvalidRequest", "Thiếu Property ID của GA4");
  const j = await call(c, f, `${DATA_API}/properties/${id}:runReport`, "Google Analytics Data API", {
    dateRanges: [{ startDate: spec.startDate, endDate: spec.endDate }],
    metrics: spec.metrics.map((name) => ({ name })),
    dimensions: (spec.dimensions ?? []).map((name) => ({ name })),
    limit: String(spec.limit ?? 1000),
    ...(spec.orderByMetric ? { orderBys: [{ metric: { metricName: spec.orderByMetric }, desc: true }] } : spec.dimensions?.includes("date") ? { orderBys: [{ dimension: { dimensionName: "date" } }] } : {}),
  });
  const names = ((j.metricHeaders ?? []) as { name: string }[]).map((h) => h.name);
  return ((j.rows ?? []) as any[]).map((r) => ({
    dims: ((r.dimensionValues ?? []) as { value: string }[]).map((d) => d.value),
    values: Object.fromEntries(names.map((n, i) => [n, Number(r.metricValues?.[i]?.value ?? 0)])),
  }));
}

/**
 * Kiểm tra kết nối: có Property ID → chạy thử 1 báo cáo nhỏ; không có → tự liệt kê thuộc tính (Admin API) và lấy cái đầu tiên.
 * Trả tên thuộc tính khi đọc được (Admin API không bật thì vẫn kết nối được, chỉ thiếu tên).
 */
export async function ga4Test(c: Ga4Creds, f: Fetcher = realFetch) {
  const wanted = normPropertyId(c.property_id);
  let props: Ga4Property[] | null = null;
  let adminError: ConnectorError | null = null;
  try { props = await listGa4Properties(c, f); } catch (e) { if (e instanceof ConnectorError) adminError = e; else throw e; }
  if (!wanted) {
    if (!props) throw new ConnectorError("InvalidRequest", `Chưa nhập Property ID và không tự liệt kê được thuộc tính (${adminError?.message ?? "lỗi"}). Nhập Property ID (GA4 → Quản trị → Chi tiết thuộc tính) rồi thử lại.`);
    if (!props.length) throw new ConnectorError("InvalidRequest", `Kết nối được Google nhưng service account chưa được thêm vào thuộc tính GA4 nào. ${HINT_PERM(saEmail(c))}`);
  }
  const propertyId = wanted || props![0].propertyId;
  const rows = await ga4Report(c, propertyId, { startDate: "7daysAgo", endDate: "yesterday", metrics: ["sessions", "totalUsers"] }, f);
  const name = props?.find((p) => p.propertyId === propertyId)?.name ?? null;
  return {
    accountId: `ga4:${propertyId}`, propertyId, propertyName: name,
    name: `GA4 · ${name ?? `thuộc tính ${propertyId}`}`,
    properties: (props ?? []).map((p) => ({ id: p.propertyId, name: p.name })),
    sessions7d: rows[0]?.values.sessions ?? 0, users7d: rows[0]?.values.totalUsers ?? 0,
  };
}
