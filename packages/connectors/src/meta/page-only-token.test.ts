import { afterEach, describe, expect, it, vi } from "vitest";
import { metaDiscover } from "../live.ts";

/**
 * Sếp tạo System User chỉ gán 3 Trang để đọc chỉ số (không quảng cáo, không đăng) → dán mã thì "Kết nối thất bại — (#100) Unsupported get
 * request" (10/11): me/adaccounts bị Meta từ chối và làm hỏng cả kết nối dù mã đọc Trang bình thường.
 */
describe("metaDiscover với mã chỉ đọc Trang", () => {
  afterEach(() => vi.unstubAllGlobals());
  const reply = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status });
  const stub = (o: { adsError: Record<string, unknown>; pages: unknown[] }) =>
    vi.stubGlobal("fetch", vi.fn(async (url: string, init?: RequestInit) => {
      const u = String(url);
      if (init?.method === "POST") return reply([{ code: 400, body: "{}" }]); // debug_token qua batch: không đọc được phạm vi
      if (u.includes("me/adaccounts")) return reply({ error: o.adsError }, 400);
      if (u.includes("me/accounts")) return reply({ data: o.pages });
      return reply({ data: [] });
    }));

  it("me/adaccounts bị (#100) nhưng mã thấy Trang → vẫn nối, không có tài khoản quảng cáo", async () => {
    stub({ adsError: { message: "(#100) Unsupported get request.", code: 100 }, pages: [{ id: "1", name: "Taki Life", access_token: "p1" }] });
    const d = await metaDiscover({ access_token: "t" } as never);
    expect(d.adAccounts).toEqual([]);
    expect(d.pages.map((p) => p.name)).toEqual(["Taki Life"]);
  });

  it("không quảng cáo và cũng không thấy Trang nào → báo lỗi gốc của Meta", async () => {
    stub({ adsError: { message: "(#100) Unsupported get request.", code: 100 }, pages: [] });
    await expect(metaDiscover({ access_token: "t" } as never)).rejects.toThrow(/Unsupported get request/);
  });

  it("lỗi khác (mã hết hạn 190) vẫn làm hỏng kết nối như cũ dù có Trang", async () => {
    stub({ adsError: { message: "Session expired", code: 190 }, pages: [{ id: "1", name: "Taki Life", access_token: "p1" }] });
    await expect(metaDiscover({ access_token: "t" } as never)).rejects.toThrow();
  });
});
