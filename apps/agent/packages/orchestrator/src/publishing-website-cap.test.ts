import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { DEFAULT_SETTINGS, closeDb, insert, openDb, q, type Row } from "@dotaka/db";
import { nextWebsiteSlot, reschedulePublishJob, schedulePublish } from "./publishing.ts";

/**
 * Trần "Số bài tối đa/ngày/kênh" cho website: bài vượt trần sang NGÀY sau, mỗi bài một khung giờ riêng — không dồn hết về "24 giờ sau"
 * rồi lên website cùng lúc. Khung giờ mặc định 8:00 / 11:30 / 20:00 (giờ VN).
 */
let B = "";
let CH = "";
const SLOTS = [8, 11.5, 20];
/** 06:00 sáng 10/11/2026 giờ VN. */
const NOW = new Date("2026-11-09T23:00:00.000Z");
const vn = (iso: string) => new Date(new Date(iso).getTime() + 7 * 3600_000).toISOString().slice(5, 16).replace("T", " ");

beforeAll(() => { openDb(":memory:"); });
afterAll(() => closeDb());
beforeEach(() => {
  for (const t of ["biz", "channel", "content_item", "publish_job", "job"]) q.run(`DELETE FROM ${t}`);
  B = insert("biz", { name: "TAKI", settings: { ...DEFAULT_SETTINGS, caps: { ...DEFAULT_SETTINGS.caps, maxPostsPerDayPerChannel: 3 } } }).id;
  CH = insert("channel", { biz_id: B, platform: "website", kind: "blog", name: "Website", external_id: "https://taki.vn", enabled: 1, whitelisted: 1, meta: {} }).id;
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(NOW);
});
afterEach(() => vi.useRealTimers());

const job = (at: string, status = "scheduled") => insert("publish_job", { biz_id: B, content_item_id: `c${Math.random()}`, channel_id: CH, scheduled_at: at, status, mode: "publish", idempotency_key: `k${Math.random()}` });

describe("trần bài/ngày cho website", () => {
  it("ngày còn chỗ → khung giờ trống kế tiếp; ngày đủ trần → khung đầu của ngày sau", () => {
    expect(vn(nextWebsiteSlot(CH, SLOTS, 3, NOW).toISOString())).toBe("11-10 08:00");
    job("2026-11-10T01:00:00.000Z"); // 08:00 VN
    expect(vn(nextWebsiteSlot(CH, SLOTS, 3, NOW).toISOString())).toBe("11-10 11:30");
    expect(vn(nextWebsiteSlot(CH, SLOTS, 1, NOW).toISOString())).toBe("11-11 08:00"); // trần 1 bài/ngày
    job("2026-11-10T04:30:00.000Z", "published");
    job("2026-11-10T13:00:00.000Z", "failed");
    expect(vn(nextWebsiteSlot(CH, SLOTS, 3, NOW).toISOString())).toBe("11-11 08:00");
    job("2026-11-11T01:00:00.000Z", "cancelled"); // lượt đã huỷ không giữ chỗ
    expect(vn(nextWebsiteSlot(CH, SLOTS, 3, NOW).toISOString())).toBe("11-11 08:00");
  });

  it("duyệt 7 bài SEO cùng lúc → 3 bài/ngày, mỗi bài một khung giờ, không bài nào lên cùng giờ", () => {
    for (let i = 0; i < 7; i++) {
      const ci = insert("content_item", { biz_id: B, agent_key: "seo_web", kind: "seo_article", channel: "website", title: `Bài ${i}`, body: "Meta: m\nTừ khóa: k\n\nThân bài.", status: "approved" });
      schedulePublish(B, ci.id);
    }
    const at = q.all<Row>("SELECT scheduled_at FROM publish_job WHERE channel_id = ? ORDER BY scheduled_at", CH).map((r) => vn(String(r.scheduled_at)));
    expect(at).toEqual(["11-10 08:00", "11-10 11:30", "11-10 20:00", "11-11 08:00", "11-11 11:30", "11-11 20:00", "11-12 08:00"]);
  });

  it("kênh Facebook: duyệt 6 video cùng lúc khi hôm nay đã đủ 3 bài → rải khung giờ các ngày sau, không dồn về 24 giờ sau", () => {
    const FB = insert("channel", { biz_id: B, platform: "facebook", kind: "page", name: "Taki Life", external_id: "fb-2", enabled: 1, whitelisted: 1, meta: {} }).id;
    for (const at of ["2026-11-09T01:00:00.000Z", "2026-11-09T04:30:00.000Z", "2026-11-09T13:00:00.000Z"]) {
      insert("publish_job", { biz_id: B, content_item_id: `c${Math.random()}`, channel_id: FB, scheduled_at: at, status: "done", mode: "publish", idempotency_key: `k${Math.random()}` });
    }
    for (let i = 0; i < 6; i++) {
      const ci = insert("content_item", { biz_id: B, agent_key: "video", kind: "social_video", channel: "facebook", title: `Video ${i}`, body: "Caption", status: "approved", asset_id: `a${i}` });
      schedulePublish(B, ci.id, { channelIds: [FB] });
    }
    const at = q.all<Row>("SELECT scheduled_at FROM publish_job WHERE channel_id = ? AND status = 'scheduled' ORDER BY scheduled_at", FB).map((r) => vn(String(r.scheduled_at)));
    expect(at).toEqual(["11-10 08:00", "11-10 11:30", "11-10 20:00", "11-11 08:00", "11-11 11:30", "11-11 20:00"]);
  });

  it("Sếp đổi giờ đăng: dời cả job hàng đợi; để trống → khung giờ trống kế tiếp; giờ đã qua → báo lỗi", () => {
    const ci = insert("content_item", { biz_id: B, agent_key: "seo_web", kind: "seo_article", channel: "website", title: "Bài", body: "Thân bài.", status: "approved" });
    const pj = schedulePublish(B, ci.id)!;
    expect(vn(pj.scheduled_at)).toBe("11-10 08:00");
    const moved = reschedulePublishJob(B, pj.id, "2026-11-12T07:15:00.000Z", "ceo");
    expect(vn(moved.scheduled_at)).toBe("11-12 14:15");
    const run = q.get<Row>("SELECT run_at FROM job WHERE name = 'publish.run' AND status = 'queued' AND json_extract(payload, '$.publishJobId') = ?", pj.id)!;
    expect(run.run_at).toBe("2026-11-12T07:15:00.000Z");
    expect(q.scalar<number>("SELECT COUNT(*) FROM job WHERE name = 'publish.run'")).toBe(1);
    expect(vn(reschedulePublishJob(B, pj.id, null, "ceo").scheduled_at)).toBe("11-10 08:00");
    expect(() => reschedulePublishJob(B, pj.id, "2026-11-01T00:00:00.000Z", "ceo")).toThrowError(/đã qua/);
  });
});
