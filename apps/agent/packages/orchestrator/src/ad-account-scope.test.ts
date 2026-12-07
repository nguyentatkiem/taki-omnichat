import { beforeAll, beforeEach, describe, expect, it } from "vitest";
import { DEFAULT_SETTINGS, byId, insert, openDb, q, type Row } from "@dotaka/db";
import { saveAssets } from "./connections.ts";

/**
 * Sếp gỡ tài khoản quảng cáo khỏi whitelist mà mỗi giờ tự bật lại hết (thực tế 10:51 và 11:51 ngày 09/11): kết nối "Facebook chỉ số"
 * (token Trang, không có quyền quảng cáo) liệt kê cả 21 tài khoản là "ngoài phạm vi" → chiếm quyền sở hữu + tắt whitelist; kết nối quảng
 * cáo lấy lại thì coi là "vừa được cấp lại" → bật whitelist cho tất cả.
 */
let B = "";
let ads: Row; // kết nối quảng cáo (System User)
let pages: Row; // kết nối Trang / chỉ số, không có quyền quảng cáo

const acct = (externalId: string, outOfScope?: boolean) => ({ externalId, name: `TK ${externalId}`, currency: "VND", active: true, ...(outOfScope === undefined ? {} : { outOfScope }) });
const row = (externalId: string) => q.get<Row>("SELECT * FROM ad_account WHERE biz_id = ? AND external_id = ?", B, externalId)!;
const discover = (conn: Row, list: ReturnType<typeof acct>[]) => saveAssets(B, conn, { accountId: "x", name: "x", adAccounts: list } as never);
const seed = (externalId: string, whitelisted: number, conn: Row, meta: Row = {}) =>
  insert("ad_account", { biz_id: B, platform: "meta", external_id: externalId, name: `TK ${externalId}`, currency: "VND", connection_id: conn.id, status: "active", whitelisted, meta });

beforeAll(() => { openDb(":memory:"); });
beforeEach(() => {
  for (const t of ["biz", "connection", "ad_account"]) q.run(`DELETE FROM ${t}`);
  B = insert("biz", { name: "DOTAKA", settings: { ...DEFAULT_SETTINGS } }).id;
  ads = insert("connection", { biz_id: B, platform: "meta", display_name: "AI SCAE UP ADS", external_account_id: "sys_ads", mode: "live", status: "active", config: {}, token_ciphertext: "x" });
  pages = insert("connection", { biz_id: B, platform: "meta", display_name: "Facebook chỉ số", external_account_id: "sys_pages", mode: "live", status: "active", config: { result_action: "auto" }, token_ciphertext: "x" });
});

describe("hai kết nối Meta cùng thấy các tài khoản quảng cáo", () => {
  it("kết nối không có quyền (ngoài phạm vi) KHÔNG chiếm, KHÔNG đánh dấu, KHÔNG tắt tài khoản đang thuộc kết nối khác", () => {
    seed("act_1", 1, ads); // Sếp chỉ bật TAKI 01
    seed("act_2", 0, ads);
    discover(pages, [acct("act_1", true), acct("act_2", true)]);
    expect(row("act_1")).toMatchObject({ whitelisted: 1, connection_id: ads.id });
    expect(row("act_1").meta.outOfScope).toBeUndefined();
    expect(row("act_2")).toMatchObject({ whitelisted: 0, connection_id: ads.id });
  });

  it("vòng 1 giờ đầy đủ (chỉ số rồi quảng cáo): lựa chọn bật/tắt của Sếp được giữ nguyên", () => {
    seed("act_1", 1, ads);
    seed("act_2", 0, ads);
    seed("act_3", 0, ads);
    for (let hour = 0; hour < 3; hour++) {
      discover(pages, [acct("act_1", true), acct("act_2", true), acct("act_3", true)]);
      discover(ads, [acct("act_1", false), acct("act_2", false), acct("act_3", false)]);
    }
    expect([row("act_1").whitelisted, row("act_2").whitelisted, row("act_3").whitelisted]).toEqual([1, 0, 0]);
    expect(row("act_2").connection_id).toBe(ads.id);
  });

  it("kết nối kia có quyền thật (không ngoài phạm vi) thì vẫn nhận tài khoản như trước", () => {
    seed("act_1", 1, ads);
    discover(pages, [acct("act_1", false)]);
    expect(row("act_1").connection_id).toBe(pages.id);
  });

  it("kết nối sở hữu cũ đã ngắt (revoked) → không còn ai giữ, kết nối này được đánh dấu ngoài phạm vi như cũ", () => {
    q.run("UPDATE connection SET status = 'revoked' WHERE id = ?", ads.id);
    seed("act_1", 1, ads);
    discover(pages, [acct("act_1", true)]);
    expect(row("act_1")).toMatchObject({ whitelisted: 0, connection_id: pages.id });
    expect(row("act_1").meta.outOfScope).toBe(true);
  });
});

describe("chính kết nối sở hữu mất rồi được cấp lại quyền", () => {
  it("trả về đúng lựa chọn cũ: tài khoản Sếp đã tắt vẫn tắt, tài khoản đang bật được bật lại", () => {
    seed("act_on", 1, ads);
    seed("act_off", 0, ads);
    discover(ads, [acct("act_on", true), acct("act_off", true)]); // token tạm thời mất quyền
    expect(row("act_on").whitelisted).toBe(0);
    expect(row("act_off").whitelisted).toBe(0);
    discover(ads, [acct("act_on", true), acct("act_off", true)]); // vẫn mất: không ghi đè lựa chọn đã nhớ
    discover(ads, [acct("act_on", false), acct("act_off", false)]); // được cấp lại
    expect(row("act_on").whitelisted).toBe(1);
    expect(row("act_off").whitelisted).toBe(0);
    expect(row("act_on").meta.outOfScope).toBeUndefined();
    expect(row("act_on").meta.whitelistedBeforeOut).toBeUndefined();
  });

  it("bản ghi cũ đã bị đánh dấu ngoài phạm vi từ trước (chưa nhớ lựa chọn) được cấp lại → bật như hành vi cũ", () => {
    seed("act_legacy", 0, ads, { outOfScope: true });
    discover(ads, [acct("act_legacy", false)]);
    expect(row("act_legacy").whitelisted).toBe(1);
  });

  it("tài khoản mới: ngoài phạm vi → tắt, trong phạm vi → bật (không đổi)", () => {
    discover(ads, [acct("act_new_in", false), acct("act_new_out", true), acct("act_unknown")]);
    expect(row("act_new_in").whitelisted).toBe(1);
    expect(row("act_new_out").whitelisted).toBe(0);
    expect(row("act_unknown").whitelisted).toBe(1); // không biết phạm vi → như cũ
  });

  it("không đổi lựa chọn của Sếp khi chỉ đồng bộ bình thường", () => {
    seed("act_1", 1, ads);
    seed("act_2", 0, ads);
    discover(ads, [acct("act_1", false), acct("act_2", false)]);
    expect([row("act_1").whitelisted, row("act_2").whitelisted]).toEqual([1, 0]);
    expect(byId<Row>("ad_account", row("act_2").id)!.name).toBe("TK act_2");
  });
});
