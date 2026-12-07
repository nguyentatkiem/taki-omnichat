// Điều khiển trực tiếp Meta Business Suite (https://business.facebook.com/latest) trong từng hộp "Chrome Facebook"
// bằng Playwright/CDP — port nguyên bản từ post-ai-studio/lib/fb-browser.js và mở rộng cho:
// 1. Kiểm tra đăng nhập, quét danh sách Page, chọn Page đọc mã asset_id (không cần Graph API)
// 2. Đăng Reel & Đăng bài viết Ảnh/Chữ (publish / schedule / draft) + xác minh bài trong Business Suite
// 3. Quét & trả lời Bình luận + Gửi tin nhắn riêng (Private Reply) trong Business Suite Inbox (/latest/inbox/facebook)
// 4. Quét & trả lời Tin nhắn Messenger trong Business Suite Inbox (/latest/inbox/messenger)
import { mkdirSync } from "node:fs";
import { basename, join, resolve } from "node:path";
import type { Browser, Locator, Page } from "playwright-core";
import { audit, byId, insert, q, update, type Row } from "@dotaka/db";
import { AppError, logger, nowIso } from "@dotaka/shared";
import { getFbChromeBox, mutateFbBoxMeta, type FbBrowserPageRef } from "./fb-chrome.ts";

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
export const BS = "https://business.facebook.com/latest";
const UPLOADS_DIR = () => join(resolve(process.cwd(), "data"), "uploads");

/** Tái sử dụng đúng 1 tab duy nhất trong hộp Chrome để tránh gọi Target.createTarget (gây bung/nháy cửa sổ trên Windows). */
async function reusePage(b: Browser, boxLabel = "Chrome Facebook"): Promise<Page> {
  const ctx = b.contexts()[0];
  // Hộp chưa đăng nhập Facebook: KHÔNG đụng vào tab (không đóng tab, không điều hướng) — nếu không, các tác vụ
  // chạy ngầm (đồng bộ Messenger, rep comment, đăng bài) cứ vài chục giây lại kéo trang đăng nhập đi chỗ khác,
  // người dùng đang gõ đăng nhập thì trang tự "load lại" và không bao giờ đăng nhập được.
  const cookies = await ctx.cookies(["https://www.facebook.com", "https://business.facebook.com"]).catch(() => []);
  if (!cookies.some((c) => c.name === "c_user" && c.value)) {
    throw new AppError("BROWSER_NOT_READY", `${boxLabel} chưa đăng nhập Facebook — hãy đăng nhập trong cửa sổ ${boxLabel} (hệ thống sẽ không tự chuyển trang cho tới khi đăng nhập xong)`);
  }
  const pages = ctx.pages();
  for (let i = 1; i < pages.length; i++) await pages[i].close().catch(() => {});
  return pages[0] || (await ctx.newPage());
}

/** Chrome Facebook bị đóng / crash / mất kết nối CDP giữa chừng (Playwright báo "Target page, context or browser has been closed"…). */
export function isBrowserGoneError(e: unknown): boolean {
  const m = String((e as { message?: unknown })?.message ?? e);
  return /Target (page, context or browser )?(has been )?closed|Browser has been closed|browser has disconnected|Browser closed|Connection closed|WebSocket (is not open|closed)|Session closed|has been disconnected/i.test(m);
}

/** Số lần mở lại Chrome Facebook và làm lại từ đầu khi Chrome bị đóng TRƯỚC lúc bấm Đăng. */
export const FB_RELAUNCH_TRIES = 2;

/**
 * Chạy 1 lượt đăng; Chrome bị đóng TRƯỚC khi bấm nút đăng cuối (lỗi "BROWSER_GONE") → chưa có gì lên Facebook,
 * mở lại Chrome (box.ensure trong lượt sau) và làm lại từ đầu, tối đa FB_RELAUNCH_TRIES lần.
 * Bị đóng SAU khi bấm thì lượt đăng tự ném OUTCOME_UNKNOWN (→ "cần kiểm tra"), không bao giờ làm lại ở đây.
 */
export async function withFbRelaunch<T>(label: string, log: (m: string) => void, once: () => Promise<T>, waitMs = 5000): Promise<T> {
  for (let attempt = 0; ; attempt++) {
    try {
      return await once();
    } catch (e) {
      if (!(e instanceof AppError && e.code === "BROWSER_GONE")) throw e;
      if (attempt >= FB_RELAUNCH_TRIES) {
        throw new AppError("BROWSER_PUBLISH_FAILED", `${label} bị đóng giữa chừng (chưa bấm Đăng, bài chưa lên) — đã tự mở lại ${FB_RELAUNCH_TRIES} lần vẫn lỗi: ${e.message}`);
      }
      logger.warn("fb_browser.relaunch_retry", { label, attempt: attempt + 1, error: e.message });
      log(`${label} bị đóng giữa chừng (chưa bấm Đăng) — mở lại và làm lại từ đầu (lần ${attempt + 1}/${FB_RELAUNCH_TRIES})…`);
      await sleep(waitMs);
    }
  }
}

/**
 * Lỗi của một lượt đăng → AppError đúng loại:
 * - đã bấm nút đăng cuối mà lỗi không rõ (Chrome đóng, mạng…) → OUTCOME_UNKNOWN: bài CÓ THỂ đã lên → "cần kiểm tra", không tự đăng lại;
 * - chưa bấm mà Chrome bị đóng → BROWSER_GONE (withFbRelaunch mở lại và làm lại);
 * - còn lại giữ nguyên mã (AppError) hoặc BROWSER_PUBLISH_FAILED.
 */
export function classifyPublishError(e: unknown, clicked: boolean, label: string, shotNote: string): AppError {
  const first = String((e as { message?: unknown })?.message ?? e).split("\n")[0];
  if (e instanceof AppError) {
    if (clicked && e.code === "BROWSER_PUBLISH_FAILED" && !/^Business Suite báo/.test(e.message)) {
      return new AppError("OUTCOME_UNKNOWN", `Đã bấm Đăng rồi gặp lỗi: ${first}${shotNote} — mở Business Suite kiểm tra bài đã lên chưa`);
    }
    return new AppError(e.code, `${first}${shotNote}`, e.status);
  }
  if (clicked) return new AppError("OUTCOME_UNKNOWN", `Đã bấm Đăng thì ${isBrowserGoneError(e) ? `${label} bị đóng` : "gặp lỗi"}: ${first}${shotNote} — mở Business Suite kiểm tra bài đã lên chưa`);
  if (isBrowserGoneError(e)) return new AppError("BROWSER_GONE", `${label} bị đóng / mất kết nối: ${first}`);
  return new AppError("BROWSER_PUBLISH_FAILED", `${first}${shotNote}`);
}

/** Đã đăng nhập Facebook chưa, và (nếu có pageId) Business Suite có mở được Page đó không. (Port từ fb-browser.js) */
export async function checkFbLogin(boxId = "fb-1", pageId?: string | null) {
  const { box, meta } = getFbChromeBox(boxId);
  return box.runExclusive(async () => {
    await box.ensure({ allowBlankProfile: true });
    const b = await box.connect();
    try {
      const ctx = b.contexts()[0];
      const cookies = await ctx.cookies(["https://www.facebook.com", "https://business.facebook.com"]);
      const uid = cookies.find((c) => c.name === "c_user")?.value ?? null;
      if (!uid) {
        mutateFbBoxMeta(boxId, (m) => { m.uid = null; m.lastCheckedAt = nowIso(); });
        return {
          ok: false,
          loggedIn: false,
          uid: null,
          reason: `${box.label} chưa đăng nhập Facebook — cửa sổ ${box.label} đã được mở sẵn trên màn hình, bạn hãy đăng nhập Facebook trong cửa sổ đó (chỉ cần đăng nhập 1 lần)`,
        };
      }
      if (!pageId) {
        mutateFbBoxMeta(boxId, (m) => { m.uid = uid; m.lastCheckedAt = nowIso(); });
        return {
          ok: true,
          loggedIn: true,
          uid,
          pageId: meta.selectedPage?.id ?? null,
          pageName: meta.selectedPage?.name ?? null,
        };
      }
      const page = await reusePage(b, box.label);
      await page.goto(`${BS}/home?asset_id=${pageId}`, { waitUntil: "domcontentloaded", timeout: 60_000 });
      await page.waitForTimeout(6000);
      const url = page.url();
      if (/loginpage|login\.php|checkpoint/.test(url)) {
        return { ok: false, loggedIn: false, uid, reason: `Business Suite đòi đăng nhập lại (${url.split("?")[0]})` };
      }
      mutateFbBoxMeta(boxId, (m) => { m.uid = uid; m.lastCheckedAt = nowIso(); });
      return {
        ok: true,
        loggedIn: true,
        uid,
        url,
        pageId: meta.selectedPage?.id ?? pageId,
        pageName: meta.selectedPage?.name ?? null,
      };
    } finally {
      await b.close().catch(() => {});
    }
  });
}

// ---------- Page để đăng (lấy từ bảng chuyển tài sản của Business Suite, không cần Graph API) ----------
async function openSwitcher(page: Page, boxLabel: string) {
  await page.goto(`${BS}/home`, { waitUntil: "domcontentloaded", timeout: 60_000 });
  await sleep(3000);
  if (/loginpage|login\.php|checkpoint/.test(page.url())) {
    throw new AppError("BROWSER_NOT_READY", `${boxLabel} chưa đăng nhập Facebook — hãy đăng nhập trong cửa sổ ${boxLabel} vừa mở trên màn hình`);
  }
  const btn = page.locator('[aria-haspopup="listbox"], [aria-label*="Chuyển"], [aria-label*="Switch"]').locator("visible=true").first();
  if (await btn.isVisible({ timeout: 25_000 }).catch(() => false)) {
    await btn.click().catch(() => {});
    await page.locator('input[type="radio"]').first().waitFor({ timeout: 12_000 }).catch(() => {});
    await sleep(800);
  }
}

const radioRows = (page: Page) =>
  page.evaluate(() =>
    [...document.querySelectorAll<HTMLInputElement>('input[type="radio"]')]
      .map((r) => {
        let row: HTMLElement | null = r;
        for (let k = 0; k < 8 && row?.parentElement && !/Trang Facebook|Facebook Page/.test(row.innerText); k++) {
          row = row.parentElement;
        }
        const text = row?.innerText ?? "";
        const lines = text.split("\n").map((x) => x.trim()).filter(Boolean);
        return /Trang Facebook|Facebook Page/.test(text) && lines[0]
          ? { name: lines[0], category: lines[1] || "Trang Facebook", checked: r.checked }
          : null;
      })
      .filter((x): x is { name: string; category: string; checked: boolean } => Boolean(x)),
  );

/** Danh sách Page tài khoản trong hộp Chrome Facebook quản lý (tên), kèm Page đang mở. (Port từ fb-browser.js) */
export async function listFbPagesInBox(boxId = "fb-1") {
  const { box } = getFbChromeBox(boxId);
  return box.runExclusive(async () => {
    await box.ensure({ allowBlankProfile: true });
    const b = await box.connect();
    const ctx = b.contexts()[0];
    const cookies = await ctx.cookies(["https://www.facebook.com", "https://business.facebook.com"]);
    const uid = cookies.find((c) => c.name === "c_user")?.value ?? null;
    if (!uid) {
      await b.close().catch(() => {});
      await box.setWindow("normal", `${BS}/home`).catch(() => {});
      return {
        ok: false,
        error: `${box.label} chưa đăng nhập Facebook — cửa sổ ${box.label} vừa được mở trên màn hình, bạn hãy đăng nhập Facebook trong cửa sổ đó (chỉ cần đăng nhập 1 lần)`,
        pages: [],
        activePageId: "",
        activeName: "",
      };
    }
    const page = await reusePage(b, box.label);
    try {
      await openSwitcher(page, box.label);
      const seen = new Map<string, { name: string; category: string; checked: boolean }>();
      for (let k = 0, stable = 0; k < 40 && stable < 3; k++) {
        const before = seen.size;
        for (const r of await radioRows(page)) if (!seen.has(r.name)) seen.set(r.name, r);
        stable = seen.size === before ? stable + 1 : 0;
        if (seen.size === 0) break;
        // Cuộn khung danh sách (phần tử cuộn được gần nút chọn cuối cùng); danh sách chỉ hiện 20 Page đầu, nút "Xem thêm" ở cuối nạp tiếp.
        await page.locator('input[type="radio"]').last().scrollIntoViewIfNeeded().catch(() => {});
        const more = page.getByRole("button", { name: /^(Xem thêm|See more|Show more)$/ }).locator("visible=true");
        let clicked = false;
        for (let i = 0; i < (await more.count()) && !clicked; i++) {
          const bb = await more.nth(i).boundingBox();
          const lastBb = await page.locator('input[type="radio"]').last().boundingBox().catch(() => null);
          if (bb && lastBb && bb.y > lastBb.y && bb.y - lastBb.y < 200) {
            await more.nth(i).click();
            clicked = true;
          }
        }
        if (!clicked && stable >= 1) stable = 3;
        await sleep(700);
      }
      const currentId = page.url().match(/asset_id=(\d+)/)?.[1] || null;
      let currentName = [...seen.values()].find((x) => x.checked)?.name || null;
      if (!currentName && currentId) {
        const switcherText = await page.locator('[aria-haspopup="listbox"]').first().innerText().catch(() => "");
        currentName = switcherText.split("\n").map((s) => s.trim()).filter(Boolean)[0] || `Fanpage ${currentId}`;
      }
      if (seen.size === 0 && currentId && currentName) {
        seen.set(currentName, { name: currentName, category: "Trang Facebook đang mở", checked: true });
      }
      const pagesList = [...seen.values()].map((x) => ({
        name: x.name,
        category: x.category || "Trang Facebook",
        active: x.checked,
      }));
      const pagesNames = pagesList.map((x) => x.name);
      mutateFbBoxMeta(boxId, (m) => {
        m.uid = uid;
        const existingMap = new Map((m.pages ?? []).map((p) => [p.name, p.id]));
        if (currentId && currentName) existingMap.set(currentName, currentId);
        m.pages = pagesNames.map((name) => ({ id: existingMap.get(name) ?? "", name }));
        if (currentId && currentName && !m.selectedPage) m.selectedPage = { id: currentId, name: currentName };
      });
      await box.setWindow("background").catch(() => {});
      return {
        ok: true,
        pages: pagesList,
        pageNames: pagesNames,
        current: { id: currentId, name: currentName },
        activePageId: currentId || "",
        activeName: currentName || "",
      };
    } catch (e: any) {
      return {
        ok: false,
        error: e?.message || `Chưa đọc được danh sách Page trong ${box.label}`,
        pages: [],
        activePageId: "",
        activeName: "",
      };
    } finally {
      await b.close().catch(() => {});
    }
  });
}

/**
 * Chọn Page theo tên trong bảng chuyển tài sản -> đọc asset_id trên URL -> lưu làm Page để đăng
 * và tự động đồng bộ vào bảng `channel` của hệ thống Taki Agentic AI.
 */
export async function selectFbPageInBox(
  boxId: string,
  name: string,
  opts: { save?: boolean; bizId?: string; actor?: string } = {},
): Promise<FbBrowserPageRef & { ok: boolean; pageId: string; pageName: string; channelId?: string }> {
  const { box } = getFbChromeBox(boxId);
  const sel = await box.runExclusive(async () => {
    await box.ensure({ allowBlankProfile: true });
    const b = await box.connect();
    const page = await reusePage(b, box.label);
    try {
      await openSwitcher(page, box.label);
      const before = page.url().match(/asset_id=(\d+)/)?.[1] || null;
      const search = page.locator('input[type="text"], input[type="search"]').locator("visible=true").first();
      if (await search.isVisible().catch(() => false)) {
        await search.fill(name);
        await sleep(1500);
      }
      const ok = await page.evaluate((want) => {
        for (const r of document.querySelectorAll<HTMLInputElement>('input[type="radio"]')) {
          let row: HTMLElement | null = r;
          for (let k = 0; k < 8 && row?.parentElement && !/Trang Facebook|Facebook Page/.test(row.innerText); k++) {
            row = row.parentElement;
          }
          if (row && row.innerText.split("\n").map((x) => x.trim()).filter(Boolean)[0] === want) {
            ((row.querySelector('[role="radio"], [role="button"]') as HTMLElement | null) || r).click();
            return true;
          }
        }
        return false;
      }, name);
      if (!ok && !before) throw new AppError("NOT_FOUND", `Không thấy Page "${name}" trong Business Suite của ${box.label}`, 404);
      let id: string | null = ok ? null : before;
      if (ok) {
        for (let k = 0; k < 30; k++) {
          await sleep(500);
          id = page.url().match(/asset_id=(\d+)/)?.[1] || null;
          if (id && (id !== before || k > 6)) break;
        }
      }
      if (!id) throw new AppError("ASSET_ID_READ_FAILED", "Chọn Page xong nhưng không đọc được mã Page (asset_id)");
      const out = { id, name };
      if (opts.save !== false) {
        mutateFbBoxMeta(boxId, (m) => {
          m.selectedPage = out;
          const list = m.pages ?? [];
          const idx = list.findIndex((p) => p.name === name || p.id === id);
          if (idx >= 0) list[idx] = out;
          else list.push(out);
          m.pages = list;
        });
      }
      await box.setWindow("background").catch(() => {});
      return out;
    } finally {
      await b.close().catch(() => {});
    }
  });

  if (opts.bizId) {
    const ch = upsertFbChromeChannel(opts.bizId, boxId, sel, opts.actor ?? "ceo");
    return { ...sel, ok: true, pageId: sel.id, pageName: sel.name, channelId: ch.id };
  }
  return { ...sel, ok: true, pageId: sel.id, pageName: sel.name };
}

/** Đồng bộ Page từ Chrome Facebook Business Suite vào bảng `channel` để đăng bài, rep comment, rep tin nhắn. */
export function upsertFbChromeChannel(bizId: string, boxId: string, page: FbBrowserPageRef, actor = "ceo"): Row {
  const { meta: boxMeta } = getFbChromeBox(boxId);
  const existing = q.get<Row>("SELECT * FROM channel WHERE biz_id = ? AND platform = 'facebook' AND external_id = ?", bizId, page.id);
  const hasDefault = Boolean(q.get("SELECT id FROM channel WHERE biz_id = ? AND platform = 'facebook' AND enabled = 1 AND json_extract(meta, '$.isDefault') = 1", bizId));
  const profileUrl = `${BS}/home?asset_id=${page.id}`;
  const prevMeta = (existing?.meta ?? {}) as Row;
  const meta: Row = {
    ...prevMeta,
    publishVia: prevMeta.publishVia ?? "browser",
    isDefault: prevMeta.isDefault ?? !hasDefault,
    autoPublish: prevMeta.autoPublish ?? true,
    nurtureEnabled: prevMeta.nurtureEnabled ?? true,
    messengerBotEnabled: prevMeta.messengerBotEnabled ?? true,
    fbChromeBoxId: boxId,
    fbChromeBoxLabel: boxMeta.label,
    profileUrl,
    browser: {
      ...(prevMeta.browser ?? {}),
      loggedIn: true,
      account: boxMeta.label,
      profileUrl,
      checkedAt: nowIso(),
      engine: "fb-chrome",
      fbChromeBoxId: boxId,
    },
  };
  delete meta.removedAt;

  let ch: Row;
  if (existing) {
    update("channel", existing.id, { name: page.name, enabled: 1, meta });
    ch = byId<Row>("channel", existing.id)!;
  } else {
    ch = insert("channel", {
      biz_id: bizId,
      platform: "facebook",
      kind: "page",
      name: page.name,
      external_id: page.id,
      connection_id: null,
      enabled: 1,
      whitelisted: 1,
      meta,
    });
  }
  audit(bizId, actor, "channel.fbchrome_bound", { type: "channel", id: ch.id }, { boxId, pageId: page.id, name: page.name });
  return ch;
}

// Nhãn nút theo tiếng Việt kèm tiếng Anh dự phòng (port từ fb-browser.js)
const L = {
  addVideo: /^(Thêm video|Add video)$/,
  addPhoto: /^(Thêm ảnh|Add photo|Thêm ảnh\/video|Add photo\/video)$/,
  next: /^(Tiếp|Next)$/,
  now: /^(Chia sẻ ngay|Share now|Đăng ngay|Publish now)$/,
  schedule: /^(Lên lịch|Schedule)$/,
  draft: /^(Lưu làm bản nháp|Save as draft|Lưu bản nháp|Save draft)$/,
  // "Đăng lên Facebook": Page có Instagram nhưng bài chỉ có chữ (Instagram bắt buộc có ảnh) nên chỉ đăng lên Facebook
  final: /^(Chia sẻ|Share|Đăng|Publish|Đăng lên Facebook|Publish to Facebook|Post to Facebook|Lên lịch|Schedule|Lưu|Save|Lưu bản nháp|Lưu làm bản nháp|Save draft|Save as draft)$/,
};

// Ô soạn nội dung: trước là role="textbox"; Business Suite đang chuyển dần sang role="combobox" (có gợi ý @/#) —
// gặp ở Page liên kết Instagram trước, rồi cả Page chỉ có Facebook.
const EDITOR = '[contenteditable="true"][role="textbox"], [contenteditable="true"][role="combobox"]';

async function bodyText(page: Page) {
  return page.evaluate(() => document.body.innerText).catch(() => "");
}

/**
 * Đóng các hộp thông báo che trình soạn (vd. "Có thay đổi với lựa chọn nơi đăng mặc định" → "Xong" ở Page có Instagram).
 * Chỉ bấm nút xác nhận trong hộp thoại KHÔNG chứa ô soạn — không bao giờ đóng chính trình soạn.
 */
async function dismissNotices(page: Page) {
  for (let k = 0; k < 3; k++) {
    const btn = page
      .locator('[role="dialog"]')
      .filter({ hasNot: page.locator('[contenteditable="true"]') })
      .getByRole("button", { name: /^(Xong|Done|Đã hiểu|Got it|OK)$/ })
      .locator("visible=true")
      .first();
    if (!(await btn.isVisible().catch(() => false))) return;
    await btn.click({ timeout: 5000 }).catch(() => {});
    await sleep(800);
  }
}

/** Nút đang hiện có tên khớp re, lấy cái thấp nhất trên màn hình (thanh nút dưới cùng của trình soạn). */
async function lowestButton(page: Page, re: RegExp): Promise<Locator | null> {
  const all = page.getByRole("button", { name: re }).locator("visible=true");
  let best: Locator | null = null;
  let bestY = -1;
  for (let i = 0; i < (await all.count()); i++) {
    const bb = await all.nth(i).boundingBox();
    if (bb && bb.y > bestY) {
      best = all.nth(i);
      bestY = bb.y;
    }
  }
  return best;
}

async function waitEnabled(loc: Locator | null, what: string, ms = 120_000) {
  const t0 = Date.now();
  while (Date.now() - t0 < ms) {
    if (loc && (await loc.getAttribute("aria-disabled").catch(() => "true")) !== "true") return;
    await sleep(1000);
  }
  throw new AppError("BROWSER_PUBLISH_FAILED", `Chờ quá lâu: ${what}`);
}

/** Ngày giờ theo múi giờ Business Suite đang hiện (vd. Asia/Ho_Chi_Minh). */
function partsIn(tz: string, unixSec: number) {
  const f = new Intl.DateTimeFormat("en-GB", {
    timeZone: tz,
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
    hourCycle: "h23",
  });
  const p = Object.fromEntries(f.formatToParts(new Date(unixSec * 1000)).map((x) => [x.type, x.value]));
  return { date: `${p.day}/${p.month}/${p.year}`, hh: p.hour, mm: p.minute };
}

async function typeMultiline(page: Page, box: Locator, text: string) {
  await box.click();
  const lines = text.replace(/\r/g, "").split("\n");
  for (let i = 0; i < lines.length; i++) {
    if (lines[i]) await page.keyboard.insertText(lines[i]);
    if (i < lines.length - 1) await page.keyboard.press("Shift+Enter");
  }
  await sleep(800); // gợi ý hashtag/@ hiện trễ một nhịp sau khi gõ
  await page.keyboard.press("Escape").catch(() => {}); // đóng gợi ý hashtag nếu có
}

/**
 * Đăng Reel qua Meta Business Suite. mode: 'publish' | 'schedule' | 'draft'. scheduledAt: unix giây (mode schedule).
 * Port nguyên bản từ `post-ai-studio/lib/fb-browser.js#postReel`.
 */
export async function postReelInBox(
  boxId: string,
  opts: Parameters<typeof postReelOnce>[1],
): Promise<{ ok: boolean; verified: boolean; url: string }> {
  const { box } = getFbChromeBox(boxId);
  return withFbRelaunch(box.label, opts.log ?? (() => {}), () => postReelOnce(boxId, opts));
}

async function postReelOnce(
  boxId: string,
  opts: {
    pageId: string;
    file: string;
    caption?: string;
    mode?: "publish" | "schedule" | "draft";
    scheduledAt?: number | null;
    log?: (msg: string) => void;
  },
): Promise<{ ok: boolean; verified: boolean; url: string }> {
  const { box } = getFbChromeBox(boxId);
  const { pageId, file, caption = "", mode = "publish", log = () => {} } = opts;
  let scheduledAt = opts.scheduledAt ?? null;

  return box.runExclusive(async () => {
    await box.ensure();
    const b = await box.connect();
    const page = await reusePage(b, box.label);
    let clicked = false; // đã bấm nút đăng cuối → từ đây lỗi nào cũng có thể là bài ĐÃ lên
    try {
      log(`Mở trình soạn thước phim của Business Suite (${box.label})…`);
      await page.goto(`${BS}/reels_composer/?asset_id=${pageId}`, { waitUntil: "domcontentloaded", timeout: 60_000 });
      const add = page.getByRole("button", { name: L.addVideo }).locator("visible=true").first();
      await add.waitFor({ timeout: 45_000 }).catch(() => {});
      if (/loginpage|login\.php|checkpoint/.test(page.url())) {
        throw new AppError("BROWSER_NOT_READY", `${box.label} chưa đăng nhập — vào Kênh đăng → ${box.label} → Hiện cửa sổ và đăng nhập`);
      }
      if (!(await add.isVisible().catch(() => false))) {
        throw new AppError("BROWSER_PUBLISH_FAILED", `Không mở được trình soạn thước phim (Page ${pageId} có đúng quyền quản trị với tài khoản trong ${box.label} không?)`);
      }

      log("Tải video lên…");
      const [chooser] = await Promise.all([page.waitForEvent("filechooser", { timeout: 20_000 }), add.click()]);
      await chooser.setFiles(file);
      const t0 = Date.now();
      while (!/\b100%/.test(await bodyText(page))) {
        if (Date.now() - t0 > 10 * 60 * 1000) throw new AppError("BROWSER_PUBLISH_FAILED", "Tải video lên Business Suite quá 10 phút");
        await sleep(2000);
      }

      if (caption.trim()) {
        log("Điền mô tả…");
        await dismissNotices(page);
        const textbox = page.locator(EDITOR).locator("visible=true").first();
        await textbox.waitFor({ timeout: 20_000 });
        await typeMultiline(page, textbox, caption);
      }

      // Bấm "Tiếp" tới khi thật sự ở bước Chia sẻ
      const atShare = async () => (await page.getByRole("button", { name: L.draft }).locator("visible=true").count()) > 0;
      for (let k = 0; k < 5 && !(await atShare()); k++) {
        const next = await lowestButton(page, L.next);
        if (!next) throw new AppError("BROWSER_PUBLISH_FAILED", 'Không thấy nút "Tiếp" để sang bước kế tiếp');
        await waitEnabled(next, 'nút "Tiếp" (Facebook còn xử lý video)');
        await next.click();
        for (let w = 0; w < 15 && !(await atShare()); w++) await sleep(1000);
        if (!(await atShare())) await sleep(1500);
      }
      if (!(await atShare())) throw new AppError("BROWSER_PUBLISH_FAILED", 'Không tới được bước "Chia sẻ" của trình soạn thước phim');

      log({ publish: 'Chọn "Chia sẻ ngay"…', schedule: 'Chọn "Lên lịch"…', draft: 'Chọn "Lưu làm bản nháp"…' }[mode]);
      const opt = page.getByRole("button", { name: { publish: L.now, schedule: L.schedule, draft: L.draft }[mode] }).locator("visible=true").first();
      await opt.click({ timeout: 20_000 });
      await sleep(1200);

      if (mode === "schedule") {
        scheduledAt = Math.max(Number(scheduledAt || 0), Math.floor(Date.now() / 1000) + 22 * 60);
        const text = await bodyText(page);
        const tz = text.match(/\b(?:Asia|Europe|America|Africa|Australia|Pacific|Etc)\/[A-Za-z_+-]+/)?.[0] || "Asia/Ho_Chi_Minh";
        const p = partsIn(tz, Number(scheduledAt));
        log(`Hẹn ${p.date} ${p.hh}:${p.mm} (${tz})…`);
        const date = page.locator('input[placeholder="dd/mm/yyyy"]').locator("visible=true").first();
        await date.click();
        await page.keyboard.press("Control+A");
        await page.keyboard.type(p.date);
        await page.keyboard.press("Enter");
        await sleep(500);
        for (const [label, v] of [["giờ", p.hh], ["phút", p.mm]] as const) {
          const inp = page.locator(`input[aria-label="${label}"], input[aria-label="${label === "giờ" ? "hours" : "minutes"}"]`).locator("visible=true").first();
          await inp.click();
          await page.keyboard.type(v);
        }
        await page.keyboard.press("Tab");
        await sleep(800);
        const got = await page.evaluate(() =>
          [...document.querySelectorAll<HTMLElement>('input[aria-label="giờ"],input[aria-label="phút"],input[aria-label="hours"],input[aria-label="minutes"]')]
            .filter((e) => e.offsetParent)
            .map((e) => Number(e.getAttribute("aria-valuenow"))),
        );
        if (got[0] !== Number(p.hh) || got[1] !== Number(p.mm)) {
          throw new AppError("BROWSER_PUBLISH_FAILED", `Không đặt được giờ hẹn (đọc lại ${got.join(":")}, cần ${p.hh}:${p.mm})`);
        }
      }

      const final = await lowestButton(page, L.final);
      if (!final) throw new AppError("BROWSER_PUBLISH_FAILED", "Không thấy nút đăng cuối cùng");
      await waitEnabled(final, "nút đăng (Facebook còn kiểm tra video, hoặc giờ hẹn quá sát / không hợp lệ)", 90_000);
      const label = (await final.innerText()).trim();
      log(`Bấm "${label}"…`);
      clicked = true;
      await final.click();

      const t1 = Date.now();
      while (Date.now() - t1 < 20_000) {
        await sleep(2000);
        if (!page.url().includes("reels_composer")) break;
        const err = (await bodyText(page)).match(/(Đã xảy ra lỗi[^\n]{0,160}|Không thể (đăng|lên lịch|lưu)[^\n]{0,160}|Something went wrong[^\n]{0,160})/i)?.[0];
        if (err) throw new AppError("BROWSER_PUBLISH_FAILED", `Business Suite báo: ${err}`);
      }
      const list = { publish: "published_posts", schedule: "scheduled_posts", draft: "draft_posts" }[mode];
      const tab = { publish: "Đã đăng", schedule: "Đã lên lịch", draft: "Bản nháp" }[mode];
      const head = caption.replace(/\s+/g, " ").trim().slice(0, 40);
      const fallbackUrl = `${BS}/posts/${list}?asset_id=${pageId}`;
      if (!head) return { ok: true, verified: false, url: fallbackUrl };
      log(`Kiểm tra bài trong mục "${tab}"…`);
      const check = page;
      for (let k = 0; k < 8; k++) {
        await check.goto(fallbackUrl, { waitUntil: "domcontentloaded", timeout: 60_000 });
        await check.waitForTimeout(7000);
        if ((await bodyText(check)).replace(/\s+/g, " ").includes(head)) {
          return { ok: true, verified: true, url: check.url() };
        }
        await sleep(15_000);
      }
      throw new AppError(" outcome_unknown", `Đã bấm "${label}" nhưng sau ~3 phút chưa thấy bài trong mục "${tab}" của Business Suite — mở Business Suite kiểm tra`);
    } catch (e: unknown) {
      // Chrome đã đóng thì không chụp được màn hình — khỏi ghi đường dẫn ảnh không tồn tại.
      let shotNote = "";
      if (!page.isClosed() && !isBrowserGoneError(e)) {
        mkdirSync(UPLOADS_DIR(), { recursive: true });
        const shot = join(UPLOADS_DIR(), `fb-loi-${Date.now()}.png`);
        if (await page.screenshot({ path: shot, timeout: 15_000 }).then(() => true, () => false)) shotNote = ` (ảnh màn hình: data/uploads/${basename(shot)})`;
      }
      throw classifyPublishError(e, clicked, box.label, shotNote);
    } finally {
      await b.close().catch(() => {});
    }
  });
}

/**
 * Đăng bài viết thường (Ảnh hoặc Chữ) qua Meta Business Suite (`/latest/home?asset_id=...` -> Tạo bài viết).
 * Nếu file là video (.mp4/.mov/.webm) sẽ tự động chuyển sang `postReelInBox`.
 */
export async function postFeedInBox(
  boxId: string,
  opts: Parameters<typeof postFeedOnce>[1],
): Promise<{ ok: boolean; verified: boolean; url: string }> {
  if (opts.file && /\.(mp4|mov|webm)$/i.test(opts.file)) {
    return postReelInBox(boxId, { ...opts, file: opts.file });
  }
  const { box } = getFbChromeBox(boxId);
  return withFbRelaunch(box.label, opts.log ?? (() => {}), () => postFeedOnce(boxId, opts));
}

async function postFeedOnce(
  boxId: string,
  opts: {
    pageId: string;
    file?: string | null;
    caption: string;
    mode?: "publish" | "schedule" | "draft";
    scheduledAt?: number | null;
    log?: (msg: string) => void;
  },
): Promise<{ ok: boolean; verified: boolean; url: string }> {
  const { box } = getFbChromeBox(boxId);
  const { pageId, file, caption, mode = "publish", log = () => {} } = opts;

  return box.runExclusive(async () => {
    await box.ensure();
    const b = await box.connect();
    const page = await reusePage(b, box.label);
    let clicked = false; // đã bấm nút đăng cuối → từ đây lỗi nào cũng có thể là bài ĐÃ lên
    try {
      // Mở thẳng trình soạn bài: nút "Tạo bài viết" ở Trang chủ là liên kết tới đúng trang này nhưng hay bị lớp phủ che
      log(`Mở trình soạn bài viết Business Suite của Page ${pageId} (${box.label})…`);
      await page.goto(`${BS}/composer?asset_id=${pageId}`, { waitUntil: "domcontentloaded", timeout: 60_000 });
      await page.locator(EDITOR).locator("visible=true").first().waitFor({ timeout: 45_000 }).catch(() => {});
      if (/loginpage|login\.php|checkpoint/.test(page.url())) {
        throw new AppError("BROWSER_NOT_READY", `${box.label} chưa đăng nhập — vào Kênh đăng → ${box.label} → Hiện cửa sổ và đăng nhập`);
      }
      await sleep(2500); // chờ hộp thông báo (nếu có) kịp hiện để đóng
      await dismissNotices(page);

      if (file) {
        log("Tải ảnh đính kèm lên Business Suite…");
        const addPhotoBtn = page.getByRole("button", { name: L.addPhoto }).locator("visible=true").first();
        if (await addPhotoBtn.isVisible().catch(() => false)) {
          const [chooser] = await Promise.all([
            page.waitForEvent("filechooser", { timeout: 15_000 }).catch(() => null),
            addPhotoBtn.click(),
          ]);
          if (chooser) {
            await chooser.setFiles(file);
          } else {
            const fileInput = page.locator('input[type="file"]').first();
            await fileInput.setInputFiles(file);
          }
        } else {
          const fileInput = page.locator('input[type="file"]').first();
          await fileInput.setInputFiles(file);
        }
        await sleep(4000);
      }

      if (caption.trim()) {
        log("Điền nội dung bài viết…");
        await dismissNotices(page);
        const textbox = page.locator(EDITOR).locator("visible=true").first();
        await textbox.waitFor({ timeout: 45_000 }); // sau khi tải ảnh, trình soạn có lúc bận xử lý ảnh vài chục giây
        await typeMultiline(page, textbox, caption);
        await sleep(1000);
      }

      if (mode === "draft") {
        const draftCheckbox = page.getByRole("button", { name: L.draft }).locator("visible=true").first();
        if (await draftCheckbox.isVisible().catch(() => false)) await draftCheckbox.click();
      }

      const final = await lowestButton(page, L.final);
      if (!final) throw new AppError("BROWSER_PUBLISH_FAILED", "Không thấy nút Đăng / Lưu trên trình soạn thảo Business Suite");
      await waitEnabled(final, "nút Đăng bài viết", 60_000);
      const label = (await final.innerText()).trim();
      log(`Bấm "${label}"…`);
      clicked = true;
      await final.click();
      await sleep(6000);

      const list = { publish: "published_posts", schedule: "scheduled_posts", draft: "draft_posts" }[mode];
      const checkUrl = `${BS}/posts/${list}?asset_id=${pageId}`;
      const head = caption.replace(/\s+/g, " ").trim().slice(0, 40);
      if (!head) return { ok: true, verified: false, url: checkUrl };

      const check = page;
      for (let k = 0; k < 5; k++) {
        await check.goto(checkUrl, { waitUntil: "domcontentloaded", timeout: 60_000 });
        await check.waitForTimeout(6000);
        if ((await bodyText(check)).replace(/\s+/g, " ").includes(head)) {
          return { ok: true, verified: true, url: check.url() };
        }
        await sleep(8000);
      }
      return { ok: true, verified: false, url: checkUrl };
    } catch (e: unknown) {
      // Chrome đã đóng thì không chụp được màn hình — khỏi ghi đường dẫn ảnh không tồn tại.
      let shotNote = "";
      if (!page.isClosed() && !isBrowserGoneError(e)) {
        mkdirSync(UPLOADS_DIR(), { recursive: true });
        const shot = join(UPLOADS_DIR(), `fb-loi-${Date.now()}.png`);
        if (await page.screenshot({ path: shot, timeout: 15_000 }).then(() => true, () => false)) shotNote = ` (ảnh màn hình: data/uploads/${basename(shot)})`;
      }
      throw classifyPublishError(e, clicked, box.label, shotNote);
    } finally {
      await b.close().catch(() => {});
    }
  });
}

// ---------- 2b. Bình luận dưới bài của chính Trang (link sản phẩm + bình luận "tác giả") ----------
const foldName = (s: string) => s.normalize("NFC").replace(/\s+/g, " ").trim().toLowerCase();
const headOf = (s: string, n = 40) => s.replace(/\s+/g, " ").trim().slice(0, n);

/**
 * Mã bài (content_id) của bài vừa đăng: mở Nội dung › Đã đăng của Business Suite, bấm dòng có đầu chú thích khớp,
 * trang chi tiết có `content_id=` trên URL. facebook.com/<content_id> tự chuyển tới đúng bài / thước phim.
 */
export async function findPublishedPostIdInBox(boxId: string, opts: { pageId: string; caption: string; log?: (m: string) => void }): Promise<string | null> {
  const { box } = getFbChromeBox(boxId);
  const head = headOf(opts.caption, 40);
  if (!head) return null;
  return box.runExclusive(async () => {
    await box.ensure();
    const b = await box.connect();
    const page = await reusePage(b, box.label);
    try {
      for (let k = 0; k < 3; k++) {
        await page.goto(`${BS}/posts/published_posts?asset_id=${opts.pageId}`, { waitUntil: "domcontentloaded", timeout: 60_000 });
        await page.waitForTimeout(7000);
        await dismissNotices(page);
        const row = page.getByText(head, { exact: false }).locator("visible=true").first();
        if (await row.isVisible().catch(() => false)) {
          await row.click({ timeout: 10_000 });
          for (let w = 0; w < 15; w++) {
            const id = page.url().match(/[?&]content_id=(\d+)/)?.[1];
            if (id) return id;
            await sleep(1000);
          }
        }
        await sleep(10_000);
      }
      return null;
    } finally {
      await b.close().catch(() => {});
    }
  });
}

/**
 * Viết các bình luận dưới 1 bài, DƯỚI TÊN TRANG (chọn đúng Trang ở nút "Chuyển sang Trang hoặc trang cá nhân khác";
 * không chọn được đúng Trang thì dừng, không bao giờ bình luận bằng tên khác). Gửi lần lượt, cách nhau 20–40 giây.
 * `onSent(i)` gọi NGAY sau khi bình luận thứ i hiện trên bài (để bên gọi ghi nhận, không gửi trùng khi chạy lại).
 * Trả về số bình luận đã gửi; lỗi giữa chừng ném AppError kèm `sent`.
 */
export async function commentOnPostInBox(
  boxId: string,
  opts: { postId: string; pageName: string; comments: string[]; beforeSend?: (i: number) => void; onSent?: (i: number) => void; log?: (m: string) => void; gapMs?: [number, number] },
): Promise<{ sent: number; url: string }> {
  const { box } = getFbChromeBox(boxId);
  const log = opts.log ?? (() => {});
  const want = foldName(opts.pageName);
  const [gMin, gMax] = opts.gapMs ?? [20_000, 40_000];
  return box.runExclusive(async () => {
    await box.ensure();
    const b = await box.connect();
    const page = await reusePage(b, box.label);
    let sent = 0;
    try {
      await page.goto(`https://www.facebook.com/${opts.postId}`, { waitUntil: "domcontentloaded", timeout: 60_000 });
      await page.waitForTimeout(6000);
      if (/loginpage|login\.php|checkpoint/.test(page.url())) throw new AppError("BROWSER_NOT_READY", `${box.label} chưa đăng nhập Facebook`);
      const url = page.url();
      const composer = () => page.locator('[contenteditable="true"][role="textbox"][aria-label^="Bình luận"], [contenteditable="true"][role="textbox"][aria-label^="Comment"], [contenteditable="true"][role="textbox"][aria-label^="Viết bình luận"]').locator("visible=true").first();
      if (!(await composer().isVisible().catch(() => false))) {
        // Thước phim: ô bình luận nằm trong khung bình luận, phải bấm nút Bình luận mới hiện.
        await page.locator('[role="button"][aria-label^="Bình luận"], [role="button"][aria-label^="Comment"]').locator("visible=true").first().click({ timeout: 15_000 }).catch(() => {});
        await composer().waitFor({ timeout: 20_000 }).catch(() => {});
      }
      if (!(await composer().isVisible().catch(() => false))) throw new AppError("BROWSER_PUBLISH_FAILED", `Không thấy ô bình luận trên bài ${url}`);
      const asWho = async () => foldName(String(await composer().getAttribute("aria-label").catch(() => "")).replace(/^(Bình luận dưới tên|Comment as|Viết bình luận dưới tên)\s*/i, ""));
      if ((await asWho()) !== want) {
        log(`Chuyển sang bình luận dưới tên Trang "${opts.pageName}"…`);
        await page.locator('[aria-label="Chuyển sang Trang hoặc trang cá nhân khác"], [aria-label^="Switch to another Page"]').locator("visible=true").first().click({ timeout: 15_000 });
        await sleep(2500);
        const dlg = page.locator('[role="dialog"]').locator("visible=true").last();
        const opts2 = dlg.locator('[role="button"][aria-label]');
        let picked = false;
        for (let i = 0; i < (await opts2.count()); i++) {
          const label = String(await opts2.nth(i).getAttribute("aria-label"));
          if (foldName(label.split(",")[0]) === want) { await opts2.nth(i).click({ timeout: 10_000 }); picked = true; break; }
        }
        if (!picked) {
          await page.keyboard.press("Escape").catch(() => {});
          throw new AppError("BROWSER_NOT_READY", `Tài khoản trong ${box.label} không có quyền bình luận dưới tên Trang "${opts.pageName}"`);
        }
        await sleep(3000);
        if ((await asWho()) !== want) throw new AppError("BROWSER_PUBLISH_FAILED", `Chưa chuyển được sang Trang "${opts.pageName}" (ô bình luận vẫn là "${await asWho()}") — không bình luận`);
      }
      for (let i = 0; i < opts.comments.length; i++) {
        const text = opts.comments[i].trim();
        if (!text) continue;
        if (i > 0) await sleep(gMin + Math.floor(Math.random() * Math.max(1, gMax - gMin)));
        log(`Bình luận ${i + 1}/${opts.comments.length}…`);
        const ed = composer();
        // Không dùng typeMultiline: nó bấm Escape cuối cùng — trong trình xem thước phim Escape đóng khung bình luận.
        await ed.click();
        const lines = text.replace(/\r/g, "").split("\n");
        for (let k = 0; k < lines.length; k++) {
          if (lines[k]) await page.keyboard.insertText(lines[k]);
          if (k < lines.length - 1) await page.keyboard.press("Shift+Enter");
        }
        await sleep(1500); // link → Facebook dựng khung xem trước
        opts.beforeSend?.(i);
        await ed.click().catch(() => {});
        await page.keyboard.press("Enter");
        // Xác nhận: đoạn đầu bình luận xuất hiện trong danh sách bình luận và ô soạn đã trống.
        const probe = headOf(text.split("\n")[0], 30);
        let ok = false;
        for (let w = 0; w < 20 && !ok; w++) {
          await sleep(1500);
          const empty = ((await composer().innerText().catch(() => "x")) || "").trim() === "";
          ok = empty && (await bodyText(page)).replace(/\s+/g, " ").includes(probe);
        }
        if (!ok) throw Object.assign(new AppError("COMMENT_UNKNOWN", `Đã bấm gửi bình luận ${i + 1} nhưng chưa thấy hiện trên bài ${url}`), { sent, unknown: true });
        sent++;
        opts.onSent?.(i);
      }
      return { sent, url };
    } catch (e: any) {
      mkdirSync(UPLOADS_DIR(), { recursive: true });
      const shot = join(UPLOADS_DIR(), `fb-cmt-loi-${Date.now()}.png`);
      await page.screenshot({ path: shot, timeout: 15_000 }).catch(() => {});
      const msg = `${String(e?.message || e).split("\n")[0]} (ảnh màn hình: data/uploads/${basename(shot)})`;
      const err = new AppError(e instanceof AppError ? e.code : "BROWSER_PUBLISH_FAILED", msg, e instanceof AppError ? e.status : undefined);
      throw Object.assign(err, { sent, unknown: Boolean(e?.unknown) });
    } finally {
      await b.close().catch(() => {});
    }
  });
}

// ---------- 3. Quét & Trả lời Comment + Nhắn Inbox riêng trên Meta Business Suite (/latest/inbox/facebook) ----------
export type ScrapedCommentItem = {
  externalId: string;
  authorName: string;
  commentText: string;
  postTitle: string;
  alreadyReplied: boolean;
};

/**
 * Mở mục Bình luận Facebook trong Meta Business Suite (`${BS}/inbox/facebook?asset_id=${pageId}`),
 * đọc các bình luận mới và gọi callback `onComment` để lấy nội dung trả lời công khai (`publicReply`)
 * hoặc nhắn tin riêng (`privateReply`), rồi tự động gõ và bấm gửi ngay trên giao diện Business Suite.
 */
export async function scrapeAndReplyCommentsInBox(
  boxId: string,
  opts: {
    pageId: string;
    pageName: string;
    maxThreads?: number;
    onComment: (item: ScrapedCommentItem) => Promise<{ publicReply?: string | null; privateReply?: string | null } | null>;
    log?: (msg: string) => void;
  },
): Promise<{ scanned: number; repliedPublic: number; repliedPrivate: number }> {
  const { box } = getFbChromeBox(boxId);
  const { pageId, pageName, maxThreads = 10, onComment, log = () => {} } = opts;

  return box.runExclusive(async () => {
    await box.ensure();
    const b = await box.connect();
    const page = await reusePage(b, box.label);
    let scanned = 0;
    let repliedPublic = 0;
    let repliedPrivate = 0;
    try {
      await page.setViewportSize({ width: 1600, height: 1000 });
      log(`Mở hộp thư Bình luận Business Suite của ${pageName} (${box.label})…`);
      await page.goto(`${BS}/inbox/facebook?asset_id=${pageId}`, { waitUntil: "domcontentloaded", timeout: 60_000 });
      await sleep(5000);
      if (/loginpage|login\.php|checkpoint/.test(page.url())) {
        throw new AppError("BROWSER_NOT_READY", `${box.label} chưa đăng nhập Business Suite`);
      }

      const items = page.locator('[role="listitem"], [role="row"], [data-testid*="inbox_thread"]').locator("visible=true");
      const count = Math.min(await items.count(), maxThreads);
      for (let i = 0; i < count; i++) {
        const item = items.nth(i);
        const previewText = (await item.innerText().catch(() => "")).trim();
        if (!previewText) continue;
        await item.click().catch(() => {});
        await sleep(1800);

        const detail = await page.evaluate((pName) => {
          const pane = (document.querySelector('[role="main"]') || document.body) as HTMLElement;
          const lines = (pane.innerText || "").split("\n").map((s: string) => s.trim()).filter(Boolean);
          // Tìm dòng bình luận của khách ở khung chi tiết
          const replyBtns = [...pane.querySelectorAll('div[role="button"], span, button')].filter((el) =>
            /^(Trả lời|Reply|Gửi tin nhắn|Send message|Thích|Like)$/i.test((el as HTMLElement).innerText?.trim() || ""),
          );
          const alreadyReplied = lines.some((l: string) => l === pName && lines.indexOf(l) > lines.length / 2);
          return {
            lines: lines.slice(0, 80),
            alreadyReplied,
            hasReplyAction: replyBtns.length > 0,
          };
        }, pageName);

        const previewLines = previewText.split("\n").map((s) => s.trim()).filter(Boolean);
        const authorName = previewLines[0] || "Khách hàng";
        const commentText = previewLines.slice(1).join(" ").slice(0, 500) || detail.lines.slice(-5).join(" ").slice(0, 500);
        if (!commentText) continue;
        const postTitle = detail.lines.slice(0, 3).join(" ").slice(0, 160) || `Bài viết trên ${pageName}`;
        const externalId = `bs_cmt_${pageId}_${Buffer.from(`${authorName}|${commentText.slice(0, 120)}`).toString("base64url").slice(0, 32)}`;

        scanned++;
        const action = await onComment({
          externalId,
          authorName,
          commentText,
          postTitle,
          alreadyReplied: detail.alreadyReplied,
        });

        if (!action) continue;

        if (action.publicReply && !detail.alreadyReplied) {
          const replyBox = page.locator('[contenteditable="true"][role="textbox"]').locator("visible=true").last();
          if (await replyBox.isVisible().catch(() => false)) {
            await typeMultiline(page, replyBox, action.publicReply);
            await page.keyboard.press("Enter");
            await sleep(2000);
            repliedPublic++;
          }
        }

        if (action.privateReply) {
          const msgBtn = page.getByRole("button", { name: /^(Gửi tin nhắn|Send message|Nhắn tin|Message)$/i }).locator("visible=true").first();
          if (await msgBtn.isVisible().catch(() => false)) {
            await msgBtn.click();
            await sleep(1500);
            const modalBox = page.locator('[role="dialog"] [contenteditable="true"][role="textbox"], [contenteditable="true"][role="textbox"]').locator("visible=true").last();
            if (await modalBox.isVisible().catch(() => false)) {
              await typeMultiline(page, modalBox, action.privateReply);
              const sendBtn = page.getByRole("button", { name: /^(Gửi|Send|Gửi tin nhắn|Send message)$/i }).locator("visible=true").last();
              if (await sendBtn.isVisible().catch(() => false)) await sendBtn.click();
              else await page.keyboard.press("Enter");
              await sleep(2000);
              repliedPrivate++;
            }
          }
        }
      }
      return { scanned, repliedPublic, repliedPrivate };
    } finally {
      await b.close().catch(() => {});
    }
  });
}

// ---------- Đọc bài đã có sẵn trên Page (cho "Quét định vị kênh") ----------
export type ScrapedPagePost = { text: string; date: string; reach: number; views: number; engagement: number; reactions: number; comments: number; shares: number };

// Chuỗi script (không phải hàm): tsx/esbuild gắn __name vào hàm con, trình duyệt không có hàm đó.
const NUM_JS = `function num(s) {
    var m = String(s || "").replace(/\\u2011|\\u2010/g, "-").match(/[\\d][\\d.,]*/);
    if (!m) return 0;
    var t = m[0], k = /\\b(K|N)\\b/i.test(s) ? 1000 : /\\b(M|Tr)\\b/i.test(s) ? 1e6 : 1;
    if (k > 1) return Math.round(parseFloat(t.replace(",", ".")) * k);
    return parseInt(t.replace(/[.,]/g, ""), 10) || 0;
  }`;
/** Bảng "Nội dung → Đã đăng" của Business Suite: tiêu đề + ngày + số liệu theo tên cột (cột có thể đổi thứ tự). */
const PUBLISHED_ROWS_JS = `(() => {
  ${NUM_JS}
  var rows = [...document.querySelectorAll("tr")];
  var head = rows.find(function (r) { return r.querySelector("th"); });
  if (!head) return [];
  var cols = [...head.querySelectorAll("th,td")].map(function (c) { return (c.innerText || "").replace(/[\\s\\u200b]+/g, " ").trim(); });
  var at = function (re) { return cols.findIndex(function (c) { return re.test(c); }); };
  var iTitle = at(/^(Tiêu đề|Title)$/i), iDate = at(/^(Ngày đăng|Date published)/i), iReach = at(/^(Số người tiếp cận|Reach)/i),
    iViews = at(/^(Lượt xem|Views)$/i), iEng = at(/^(Lượt tương tác|Interactions|Engagement)/i), iReact = at(/^(Lượt thích và cảm xúc|Reactions)/i),
    iCmt = at(/^(Bình luận|Comments)/i), iShare = at(/^(Lượt chia sẻ|Shares)/i);
  var out = [];
  rows.forEach(function (r) {
    if (r === head) return;
    var c = [...r.querySelectorAll("td")];
    if (!c.length || iTitle < 0 || !c[iTitle]) return;
    var lines = (c[iTitle].innerText || "").split("\\n").map(function (l) { return l.replace(/^\\d+:\\d+\\s*/, "").trim(); });
    // Dòng đầu = chú thích của bài; bài không có chữ hoặc chỉ là "đã cập nhật ảnh bìa / đại diện" thì bỏ.
    var text = lines.filter(function (l) { return l; })[0] || "";
    if (text.length < 15 || /không có văn bản|has no text|đã (cập nhật|thay đổi|thêm) (ảnh|một ảnh|video)|updated (their|its) (cover|profile)|added a new photo/i.test(text)) return;
    var v = function (i) { return i >= 0 && c[i] ? num(c[i].innerText) : 0; };
    out.push({ text: text.slice(0, 1500), date: iDate >= 0 && c[iDate] ? (c[iDate].innerText || "").trim() : "", reach: v(iReach), views: v(iViews),
      engagement: v(iEng), reactions: v(iReact), comments: v(iCmt), shares: v(iShare) });
  });
  return out;
})()`;
/** Dòng thời gian công khai của Page (khi không có mã tài sản Business Suite): chữ của bài + số liệu đọc được. */
const PAGE_FEED_JS = `(() => {
  ${NUM_JS}
  var out = [];
  document.querySelectorAll('[data-ad-rendering-role="story_message"], [data-ad-comet-preview="message"]').forEach(function (msg) {
    var text = (msg.innerText || "").replace(/…?\\s*(Xem thêm|See more)\\s*$/, "…").trim();
    if (text.length < 15) return;
    var box = msg.closest('[aria-posinset], [role="article"]') || msg.parentElement.parentElement.parentElement.parentElement;
    var all = (box && box.innerText) || "";
    var r = all.match(/(Tất cả cảm xúc|All reactions):\\s*([\\d.,]+\\s*[KNM]?)/i);
    var cm = all.match(/([\\d.,]+\\s*[KNM]?)\\s*(bình luận|comments?)/i);
    var sh = all.match(/([\\d.,]+\\s*[KNM]?)\\s*(lượt chia sẻ|shares?)/i);
    out.push({ text: text.slice(0, 1500), date: "", reach: 0, views: 0, engagement: 0, reactions: num(r && r[2]), comments: num(cm && cm[1]), shares: num(sh && sh[1]) });
  });
  return out;
})()`;

/**
 * Đọc các bài Page đã đăng (kể cả bài có từ trước khi nối vào hệ thống) trong hộp Chrome Facebook đã đăng nhập.
 * Có mã tài sản → bảng Nội dung › Đã đăng của Business Suite (90 ngày, có tiếp cận / lượt xem / tương tác).
 * Không có → dòng thời gian công khai của Page. CHỈ ĐỌC — không bấm nút nào, không đăng gì.
 */
export async function scrapePagePostsInBox(
  boxId: string,
  opts: { assetId?: string | null; pageUrl?: string | null; limit?: number; log?: (msg: string) => void },
): Promise<ScrapedPagePost[]> {
  const { box } = getFbChromeBox(boxId);
  const { assetId, pageUrl, limit = 30, log = () => {} } = opts;
  if (!assetId && !pageUrl) throw new AppError("BAD_INPUT", "Thiếu mã Page để đọc bài");
  const url = assetId ? `${BS}/posts/published_posts?asset_id=${encodeURIComponent(assetId)}` : pageUrl!;
  return box.runExclusive(async () => {
    await box.ensure();
    const b = await box.connect();
    const page = await b.contexts()[0].newPage();
    try {
      await page.setViewportSize({ width: 1600, height: 1000 });
      log(`Mở ${url} (${box.label})…`);
      await page.goto(url, { waitUntil: "domcontentloaded", timeout: 60_000 });
      await sleep(6000);
      if (/loginpage|login\.php|checkpoint/.test(page.url())) throw new AppError("BROWSER_NOT_READY", `${box.label} chưa đăng nhập Facebook`);
      if (assetId && !page.url().includes(assetId)) throw new AppError("BROWSER_NOT_READY", `${box.label} không mở được Page này trong Business Suite (tài khoản đang đăng nhập chưa quản lý Page?)`);
      const seen = new Map<string, ScrapedPagePost>();
      let stale = 0;
      for (let round = 0; round < 15 && seen.size < limit && stale < 3; round++) {
        const before = seen.size;
        for (const p of await page.evaluate<ScrapedPagePost[]>(assetId ? PUBLISHED_ROWS_JS : PAGE_FEED_JS)) {
          const k = p.text.slice(0, 120);
          if (!seen.has(k)) seen.set(k, p);
        }
        stale = seen.size === before ? stale + 1 : 0;
        await page.mouse.move(900, 700);
        await page.mouse.wheel(0, 2400);
        await sleep(1800);
      }
      log(`Đọc được ${seen.size} bài`);
      return [...seen.values()].slice(0, limit);
    } finally {
      await page.close().catch(() => {});
      await b.close().catch(() => {});
    }
  });
}

// ---------- 4. Quét & Trả lời Tin nhắn Messenger trên Meta Business Suite (/latest/inbox/messenger) ----------
export type ScrapedMessengerThread = {
  externalThreadId: string;
  customerName: string;
  lastMessageText: string;
  lastFromCustomer: boolean;
};

/**
 * Mở hộp thư Messenger trong Meta Business Suite (`${BS}/inbox/messenger?asset_id=${pageId}`),
 * đọc các hội thoại ở cột trái, chuyển tin nhắn mới của khách vào `onThread`, và nếu `onThread` trả về `replyText`
 * thì tự động gõ và gửi tin nhắn trả lời ngay trên giao diện Business Suite.
 */
export async function syncAndReplyMessengerInBox(
  boxId: string,
  opts: {
    pageId: string;
    pageName: string;
    maxThreads?: number;
    onThread: (thread: ScrapedMessengerThread) => Promise<{ replyText?: string | null } | null>;
    log?: (msg: string) => void;
  },
): Promise<{ synced: number; replied: number }> {
  const { box } = getFbChromeBox(boxId);
  const { pageId, pageName, maxThreads = 10, onThread, log = () => {} } = opts;

  return box.runExclusive(async () => {
    await box.ensure();
    const b = await box.connect();
    const page = await reusePage(b, box.label);
    let synced = 0;
    let replied = 0;
    try {
      await page.setViewportSize({ width: 1600, height: 1000 });
      log(`Mở hộp thư Messenger Business Suite của ${pageName} (${box.label})…`);
      await page.goto(`${BS}/inbox/messenger?asset_id=${pageId}`, { waitUntil: "domcontentloaded", timeout: 60_000 });
      await sleep(5000);
      if (/loginpage|login\.php|checkpoint/.test(page.url())) {
        throw new AppError("BROWSER_NOT_READY", `${box.label} chưa đăng nhập Business Suite`);
      }

      const items = page.locator('[role="listitem"], [role="row"]').locator("visible=true");
      const count = Math.min(await items.count(), maxThreads);
      for (let i = 0; i < count; i++) {
        const item = items.nth(i);
        const raw = (await item.innerText().catch(() => "")).trim();
        if (!raw) continue;
        const lines = raw.split("\n").map((s) => s.trim()).filter(Boolean);
        const customerName = lines[0] || "Khách hàng";
        const previewSnippet = lines.slice(1).find((l) => !/^\d+\s*(phút|giờ|ngày|tuần|giây|m|h|d|w)/i.test(l)) || lines[1] || "";
        if (!previewSnippet) continue;
        // Nếu dòng preview bắt đầu bằng "Bạn:" / "You:" nghĩa là Page đã nhắn câu cuối
        const lastFromCustomer = !/^(Bạn:|You:|Tin nhắn tự động)/i.test(previewSnippet);

        await item.click().catch(() => {});
        await sleep(1600);

        const urlThreadId = page.url().match(/(?:selected_item_id|thread_id)=(\w+)/)?.[1];
        const externalThreadId = urlThreadId || `bs_msg_${pageId}_${Buffer.from(customerName).toString("base64url").slice(0, 24)}`;

        synced++;
        const decision = await onThread({
          externalThreadId,
          customerName,
          lastMessageText: previewSnippet,
          lastFromCustomer,
        });

        if (decision?.replyText && lastFromCustomer) {
          const composer = page.locator('[contenteditable="true"][role="textbox"]').locator("visible=true").last();
          if (await composer.isVisible().catch(() => false)) {
            await typeMultiline(page, composer, decision.replyText);
            await page.keyboard.press("Enter");
            await sleep(2000);
            replied++;
          }
        }
      }
      return { synced, replied };
    } finally {
      await b.close().catch(() => {});
    }
  });
}

/** Gửi tin nhắn trực tiếp từ khung Chat (/chat) qua Meta Business Suite của hộp Chrome tương ứng. */
export async function sendMessengerReplyInBox(
  boxId: string,
  opts: { pageId: string; customerName: string; externalThreadId?: string; text: string },
): Promise<{ externalMessageId: string }> {
  const { box } = getFbChromeBox(boxId);
  return box.runExclusive(async () => {
    await box.ensure();
    const b = await box.connect();
    const page = await reusePage(b, box.label);
    try {
      await page.setViewportSize({ width: 1600, height: 1000 });
      const targetUrl = opts.externalThreadId && !opts.externalThreadId.startsWith("bs_msg_")
        ? `${BS}/inbox/messenger?asset_id=${opts.pageId}&selected_item_id=${opts.externalThreadId}`
        : `${BS}/inbox/messenger?asset_id=${opts.pageId}`;
      await page.goto(targetUrl, { waitUntil: "domcontentloaded", timeout: 60_000 });
      await sleep(4500);
      if (/loginpage|login\.php|checkpoint/.test(page.url())) {
        throw new AppError("BROWSER_NOT_READY", `${box.label} chưa đăng nhập Business Suite`);
      }

      if (!opts.externalThreadId || opts.externalThreadId.startsWith("bs_msg_")) {
        // Tìm hội thoại theo tên khách ở cột trái
        const rows = page.locator('[role="listitem"], [role="row"]').locator("visible=true");
        for (let i = 0; i < Math.min(await rows.count(), 25); i++) {
          const t = await rows.nth(i).innerText().catch(() => "");
          if (t.split("\n")[0]?.trim() === opts.customerName) {
            await rows.nth(i).click();
            await sleep(1500);
            break;
          }
        }
      }

      const composer = page.locator('[contenteditable="true"][role="textbox"]').locator("visible=true").last();
      await composer.waitFor({ timeout: 20_000 });
      await typeMultiline(page, composer, opts.text);
      await page.keyboard.press("Enter");
      await sleep(2000);
      return { externalMessageId: `bs_sent_${Date.now()}` };
    } catch (e: any) {
      logger.warn("fb_browser.messenger_send_failed", { boxId, pageId: opts.pageId, error: String(e?.message || e) });
      throw e;
    } finally {
      await b.close().catch(() => {});
    }
  });
}

