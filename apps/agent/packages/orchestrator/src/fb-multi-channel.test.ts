import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { rmSync } from "node:fs";
import { join } from "node:path";
import { DEFAULT_SETTINGS, byId, closeDb, insert, openDb, q, type Row } from "@dotaka/db";
import {
  addFbChromeBox,
  browserReady,
  channelPublishInfo,
  ensureBizSchedules,
  getFbChromeBox,
  listFbChromeBoxesStatus,
  liveMessengerConnector,
  nurtureFunnel,
  publishChannelsFor,
  publishRoute,
  readFbBoxesRegistry,
  removeFbChromeBox,
  schedulePublish,
  setChannelBotToggles,
  setChannelFbChromeBox,
  upsertFbChromeChannel,
} from "./index.ts";

let bizId = "";

beforeAll(() => {
  process.env.DB_PATH = ":memory:";
  openDb(":memory:");
  const biz = insert("biz", {
    name: "Doanh nghiệp Đa Kênh FB",
    settings: { ...DEFAULT_SETTINGS, llm: { provider: "sandbox" } },
  });
  bizId = biz.id;
  // Danh sách hộp sạch cho mỗi lần chạy (tệp ở data/ của gói test) → fb-1 mặc định thuộc doanh nghiệp test.
  rmSync(join(process.env.FB_CHROME_DATA_DIR || join(process.cwd(), "data"), "fb-chrome-boxes.json"), { force: true });
});

afterAll(() => {
  closeDb();
});

describe("Đa hộp Chrome Facebook (Post AI Studio) & Đa Fanpage", () => {
  it("quản lý danh sách hộp Chrome Facebook (fb-1..N) với cổng CDP riêng", async () => {
    const initial = readFbBoxesRegistry();
    expect(initial.boxes.length).toBeGreaterThanOrEqual(1);
    expect(initial.boxes[0].id).toBe("fb-1");
    expect(initial.boxes[0].port).toBe(9335);

    const added = addFbChromeBox(bizId, "Chrome Facebook Test");
    expect(added.port).toBeGreaterThan(9335);
    expect(getFbChromeBox(added.id).meta.label).toBe("Chrome Facebook Test");

    await removeFbChromeBox(bizId, added.id);
    const afterRemove = readFbBoxesRegistry();
    expect(afterRemove.boxes.some((b) => b.id === added.id)).toBe(false);
  });

  it("mỗi doanh nghiệp có hộp Chrome riêng: doanh nghiệp khác không thấy, không xoá được hộp của mình", async () => {
    const other = insert("biz", { name: "REMIN.AI", settings: { ...DEFAULT_SETTINGS, llm: { provider: "sandbox" } } }).id;
    expect((await listFbChromeBoxesStatus(other)).boxes).toHaveLength(0);
    await expect(removeFbChromeBox(other, "fb-1")).rejects.toThrow(/Không tìm thấy/);
    expect(readFbBoxesRegistry().boxes.some((b) => b.id === "fb-1")).toBe(true);

    const mine = addFbChromeBox(other);
    expect(mine.label).toBe("Chrome Facebook #1");
    expect(mine.dirName).not.toBe("fb-chrome");
    expect((await listFbChromeBoxesStatus(other)).boxes.map((b) => b.id)).toEqual([mine.id]);
    expect((await listFbChromeBoxesStatus(bizId)).boxes.some((b) => b.id === mine.id)).toBe(false);
    await expect(removeFbChromeBox(bizId, mine.id)).rejects.toThrow(/Không tìm thấy/);

    await removeFbChromeBox(other, mine.id);
    expect((await listFbChromeBoxesStatus(other)).boxes).toHaveLength(0);
    expect(readFbBoxesRegistry().boxes.some((b) => b.id === "fb-1")).toBe(true); // xoá hết hộp của REMIN không tạo lại / đụng fb-1 của TAKI
  });

  it("kênh trỏ vào hộp Chrome Facebook của doanh nghiệp khác thì không đăng qua hộp đó", () => {
    const other = insert("biz", { name: "REMIN.AI", settings: { ...DEFAULT_SETTINGS, llm: { provider: "sandbox" } } }).id;
    const ch = insert("channel", { biz_id: other, platform: "facebook", kind: "page", name: "Remin Cafe", external_id: "1460576030466799", enabled: 1,
      meta: { publishVia: "browser", fbChromeBoxId: "fb-1", browser: { engine: "fb-chrome", fbChromeBoxId: "fb-1", loggedIn: true } } });
    const ready = browserReady(byId<Row>("channel", ch.id)!);
    expect(ready.ok).toBe(false);
    expect(ready.reason).toMatch(/thuộc doanh nghiệp khác/);
  });

  it("gắn 2 Fanpage vào 2 hộp Chrome khác nhau (fb-1, fb-2) → sẵn sàng đăng qua fb-chrome không cần API hay Claude CLI", () => {
    expect(addFbChromeBox(bizId).id).toBe("fb-2");
    const ch1 = upsertFbChromeChannel(bizId, "fb-1", { id: "10000111111", name: "Fanpage Taki 1" }, "CEO");
    const ch2 = upsertFbChromeChannel(bizId, "fb-2", { id: "10000222222", name: "Fanpage Taki 2" }, "CEO");

    expect(publishRoute(ch1)).toBe("browser");
    expect(publishRoute(ch2)).toBe("browser");

    const info1 = channelPublishInfo(ch1);
    const info2 = channelPublishInfo(ch2);
    expect(info1.fbChromeBoxId).toBe("fb-1");
    expect(info2.fbChromeBoxId).toBe("fb-2");
    expect(info1.autoPublish).toBe(true);
    expect(info2.autoPublish).toBe(true);

    // Chuyển hộp Chrome và bật/tắt bot theo từng Trang
    const toggled = setChannelBotToggles(bizId, ch2.id, { nurtureEnabled: false, messengerBotEnabled: true }, "CEO");
    expect(toggled.nurtureEnabled).toBe(false);
    expect(toggled.messengerBotEnabled).toBe(true);

    expect(addFbChromeBox(bizId).id).toBe("fb-3");
    const rebound = setChannelFbChromeBox(bizId, ch2.id, "fb-3", "CEO");
    expect(rebound.fbChromeBoxId).toBe("fb-3");
    setChannelFbChromeBox(bizId, ch2.id, "fb-2", "CEO");
  });

  it("schedulePublish nhân bản lượt đăng (fan-out) ra tất cả Fanpage bật autoPublish hoặc theo channelIds", () => {
    const targets = publishChannelsFor(bizId, "facebook");
    expect(targets.length).toBe(2);

    const ci = insert("content_item", {
      biz_id: bizId,
      agent_key: "content",
      channel: "facebook",
      kind: "social_post",
      title: "Bài đăng đồng loạt 2 Fanpage",
      body: "Nội dung bài viết đăng đồng loạt lên nhiều Fanpage qua Meta Business Suite.",
      status: "approved",
    });

    schedulePublish(bizId, ci.id, { now: true });

    const jobs = q.all<Row>("SELECT * FROM publish_job WHERE content_item_id = ? ORDER BY created_at", ci.id);
    expect(jobs.length).toBe(2);
    const channelIds = new Set(jobs.map((j) => j.channel_id));
    expect(channelIds.size).toBe(2);
  });

  it("nurtureFunnel trả thống kê byChannel và liveMessengerConnector định tuyến đúng hộp Chrome của từng Fanpage", () => {
    const funnel = nurtureFunnel(bizId, 30);
    expect(Array.isArray(funnel.byChannel)).toBe(true);
    expect(funnel.byChannel.length).toBe(2);

    const conv = insert("conversation", {
      biz_id: bizId,
      channel: "messenger",
      external_id: "bs_psid_10000111111_thread1",
      customer_ref: "cust_1",
      customer_name: "Khách Fanpage 1",
      state: "new",
      tags: [],
      unread: 1,
      ext: { pageId: "10000111111", pageName: "Fanpage Taki 1", fbChromeBoxId: "fb-1", threadId: "thread1" },
    });

    const conn = liveMessengerConnector(conv);
    expect(conn).not.toBeNull();
    expect(conn?.mode).toBe("live");
  });

  it("đăng ký đầy đủ lịch chạy nền tự động (quét comment, chăm khách, đồng bộ Messenger, autopilot)", () => {
    ensureBizSchedules(bizId);
    const schedules = q.all<Row>("SELECT * FROM schedule WHERE biz_id = ?", bizId);
    const names = schedules.map((s) => s.name);
    expect(names).toContain("nurture.poll");
    expect(names).toContain("nurture.tick");
    expect(names).toContain("messenger.sync");
    expect(names).toContain("autopilot.tick");
  });

  it("quét được profile Chrome trên máy và khởi chạy thật hộp Chrome fb-1 qua Playwright CDP (port 9335)", async () => {
    const st = await listFbChromeBoxesStatus(bizId);
    expect(st.boxes.length).toBeGreaterThanOrEqual(1);
    expect(Array.isArray(st.profiles)).toBe(true);
    console.log("Local Chrome profiles found:", st.profiles.map((p) => `${p.channel}:${p.dir} (${p.name})`));

    const { box } = getFbChromeBox("fb-1");
    await box.ensure({ show: false, allowBlankProfile: true });
    try {
      const up = await box.isUp();
      expect(up).toBe(true);
      const browser = await box.connect();
      const ctx = browser.contexts()[0];
      expect(ctx).toBeDefined();
      await browser.close();
    } finally {
      await box.close();
    }
  }, 45_000);
});
