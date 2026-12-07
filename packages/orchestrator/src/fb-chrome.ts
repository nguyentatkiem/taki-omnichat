// Hệ thống "Multi-Chrome Facebook" port nguyên bản từ post-ai-studio (lib/chrome-box.js & lib/fb-chrome.js):
// Mỗi hộp Chrome Facebook có thư mục dữ liệu riêng (data/fb-chrome-*) + cổng DevTools riêng (9335, 9336, 9337...),
// đăng nhập bằng cách CHÉP profile Chrome người dùng chọn 1 lần (hoặc đăng nhập trực tiếp trong cửa sổ đó);
// Chrome hằng ngày không bị đụng tới. Mở như Chrome thường (không cờ tự động hoá, không mẹo che giấu),
// cửa sổ hiển thị bình thường; khi chạy ngầm không đưa lên trước (không đè lên việc khác), chỉ kéo về màn hình nếu đang thu nhỏ.
import { execFileSync } from "node:child_process";
import { copyFileSync, existsSync, mkdirSync, readFileSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { isAbsolute, join, resolve } from "node:path";
import { chromium, type Browser } from "playwright-core";
import { q, type Row } from "@dotaka/db";
import { AppError, logger, nowIso } from "@dotaka/shared";
import { chromeChannel, killStaleChrome, listChromeProfiles, placeChromeWindow, spawnChrome, type ChromeProfile, type ChromeWindowState } from "./chrome-profiles.ts";

export const FB_BASE_CDP_PORT = Number(process.env.FB_CDP_PORT || 9335);
// Test đặt FB_CHROME_DATA_DIR sang thư mục tạm — không được xoá/ghi đè danh sách hộp Chrome Facebook thật trong data/.
const DATA_ROOT = () => process.env.FB_CHROME_DATA_DIR || resolve(process.cwd(), "data");
const BOXES_FILE = () => join(DATA_ROOT(), "fb-chrome-boxes.json");

// Bộ nhớ đệm, extension, phiên tab, lịch sử không cần (và làm chép chậm) — giữ nguyên từ post-ai-studio/lib/chrome-box.js
const SKIP = new Set([
  "Cache", "Code Cache", "GPUCache", "DawnGraphiteCache", "DawnWebGPUCache", "Extensions", "Sessions",
  "History", "History-journal", "Service Worker", "optimization_guide_model_store", "IndexedDB", "File System",
]);

export type FbChromeSource = {
  channel: string;
  dir: string;
  name: string;
  email: string | null;
  syncedAt: string;
};

export type FbBrowserPageRef = {
  id: string;
  name: string;
};

export type FbChromeBoxMeta = {
  id: string;
  label: string;
  dirName: string;
  port: number;
  lang?: string;
  selectedPage?: FbBrowserPageRef | null;
  pages?: FbBrowserPageRef[];
  uid?: string | null;
  lastCheckedAt?: string | null;
  createdAt: string;
  /** Doanh nghiệp sở hữu hộp — mỗi doanh nghiệp chỉ thấy / thêm / xoá / mở hộp của mình (thư mục đăng nhập riêng). */
  bizId?: string | null;
};

type BoxesRegistry = {
  boxes: FbChromeBoxMeta[];
};

function defaultRegistry(): BoxesRegistry {
  return {
    boxes: [
      {
        id: "fb-1",
        label: "Chrome Facebook #1",
        dirName: "fb-chrome",
        port: FB_BASE_CDP_PORT,
        lang: "vi",
        selectedPage: null,
        pages: [],
        uid: null,
        lastCheckedAt: null,
        createdAt: nowIso(),
      },
    ],
  };
}

export function readFbBoxesRegistry(): BoxesRegistry {
  try {
    const raw = JSON.parse(readFileSync(BOXES_FILE(), "utf8")) as BoxesRegistry;
    if (Array.isArray(raw?.boxes)) return raw; // danh sách rỗng hợp lệ (doanh nghiệp đã xoá hết hộp) — không tạo lại fb-1
  } catch { /* chưa có file */ }
  const def = defaultRegistry();
  mkdirSync(DATA_ROOT(), { recursive: true });
  writeFileSync(BOXES_FILE(), JSON.stringify(def, null, 2));
  return def;
}

export function writeFbBoxesRegistry(reg: BoxesRegistry) {
  mkdirSync(DATA_ROOT(), { recursive: true });
  writeFileSync(BOXES_FILE(), JSON.stringify(reg, null, 2));
}

export function mutateFbBoxMeta(boxId: string, fn: (box: FbChromeBoxMeta) => void): FbChromeBoxMeta {
  const reg = readFbBoxesRegistry();
  const box = reg.boxes.find((b) => b.id === boxId);
  if (!box) throw new AppError("NOT_FOUND", `Không tìm thấy hộp Chrome Facebook "${boxId}"`, 404);
  fn(box);
  writeFbBoxesRegistry(reg);
  return box;
}

/**
 * Hộp cũ (trước khi tách theo doanh nghiệp) chưa có chủ → gán cho doanh nghiệp có kênh đang dùng hộp đó; không kênh nào dùng
 * → doanh nghiệp tạo sớm nhất. Trước đây mọi doanh nghiệp dùng CHUNG danh sách hộp: xoá hộp ở REMIN.AI là mất luôn ở TAKI Group.
 */
export function claimUnownedFbBoxes(reg = readFbBoxesRegistry()): BoxesRegistry {
  if (reg.boxes.every((b) => b.bizId)) return reg;
  let first: string | undefined;
  try { first = q.get<Row>("SELECT id FROM biz ORDER BY created_at, id LIMIT 1")?.id; } catch { return reg; }
  for (const b of reg.boxes) {
    if (b.bizId) continue;
    const users = q.all<Row>(
      "SELECT DISTINCT biz_id FROM channel WHERE COALESCE(json_extract(meta, '$.fbChromeBoxId'), json_extract(meta, '$.browser.fbChromeBoxId')) = ?", b.id,
    ).map((r) => String(r.biz_id));
    b.bizId = users[0] ?? first ?? null;
  }
  if (reg.boxes.some((b) => b.bizId)) writeFbBoxesRegistry(reg);
  return reg;
}

/** Các hộp Chrome Facebook của MỘT doanh nghiệp. */
export function fbBoxesOfBiz(bizId: string): FbChromeBoxMeta[] {
  return claimUnownedFbBoxes().boxes.filter((b) => b.bizId === bizId);
}

/** Hộp phải thuộc doanh nghiệp đang thao tác — không cho REMIN.AI mở / xoá / quét hộp của TAKI Group và ngược lại. */
export function assertFbBoxOfBiz(bizId: string, boxId: string): FbChromeBoxMeta {
  const box = claimUnownedFbBoxes().boxes.find((b) => b.id === boxId);
  if (!box || box.bizId !== bizId) throw new AppError("NOT_FOUND", "Không tìm thấy hộp Chrome Facebook này trong doanh nghiệp đang chọn", 404);
  return box;
}

/** Danh sách các profile Chrome trên máy (tên + email) để chọn profile chép sang. */
export function listLocalChromeProfiles(): ChromeProfile[] {
  return listChromeProfiles();
}

function copyProfileDir(src: string, dst: string): string[] {
  const skipped: string[] = [];
  const walk = (s: string, d: string, top: boolean) => {
    mkdirSync(d, { recursive: true });
    for (const e of readdirSync(s, { withFileTypes: true })) {
      if (top && SKIP.has(e.name)) continue;
      const sp = join(s, e.name), dp = join(d, e.name);
      try {
        if (e.isDirectory()) walk(sp, dp, false);
        else if (e.isFile()) {
          try { copyFileSync(sp, dp); } catch { writeFileSync(dp, readFileSync(sp)); }
        }
      } catch { skipped.push(sp); }
    }
  };
  walk(src, dst, true);
  return skipped;
}

function copyCarriesLogin(localStatePath: string): boolean {
  if (process.platform !== "win32") return true;
  try { return !JSON.parse(readFileSync(localStatePath, "utf8"))?.os_crypt?.app_bound_encrypted_key; } catch { return true; }
}

export type ChromeBoxInstance = ReturnType<typeof makeChrome>;

// Bộ nhớ hàng đợi tuần tự trên từng hộp Chrome (khác hộp Chrome thì chạy song song 100%)
const boxQueues = new Map<string, Promise<unknown>>();

/**
 * Port nguyên bản hàm `makeChrome({ label, dirName, port, lang })` từ `post-ai-studio/lib/chrome-box.js`,
 * bổ sung hỗ trợ đa hệ điều hành (Windows / macOS / Linux) và hàng đợi riêng cho từng hộp Chrome.
 */
export function makeChrome({ id, label, dirName, port, lang = "vi" }: { id: string; label: string; dirName: string; port: number; lang?: string }) {
  const CDP_PORT = port;
  const CDP_URL = `http://127.0.0.1:${CDP_PORT}`;
  const DIR = () => join(DATA_ROOT(), dirName);
  const SOURCE = () => join(DIR(), ".post-ai-source.json");

  function source(): FbChromeSource | null {
    try { return JSON.parse(readFileSync(SOURCE(), "utf8")); } catch { return null; }
  }

  async function isUp(): Promise<boolean> {
    try { return (await fetch(`${CDP_URL}/json/version`, { signal: AbortSignal.timeout(350) })).ok; } catch { return false; }
  }

  /**
   * Đóng các tab không trả lời CDP sau 5s (vd. trang chào claude.ai/chrome/installed của tiện ích đi theo profile đã chép):
   * Playwright phải gắn vào mọi tab khi kết nối nên một tab treo làm hộp Chrome này không dùng được nữa.
   */
  async function closeHungTabs(): Promise<number> {
    try {
      const targets = (await (await fetch(`${CDP_URL}/json/list`, { signal: AbortSignal.timeout(3000) })).json()) as { id: string; type: string; url: string; webSocketDebuggerUrl?: string }[];
      const pages = targets.filter((t) => t.type === "page" && t.webSocketDebuggerUrl);
      const hung: typeof pages = [];
      for (const t of pages) {
        const alive = await new Promise<boolean>((done) => {
          const ws = new WebSocket(t.webSocketDebuggerUrl!);
          const timer = setTimeout(() => { ws.close(); done(false); }, 5000);
          ws.onopen = () => ws.send(JSON.stringify({ id: 1, method: "Runtime.evaluate", params: { expression: "1" } }));
          ws.onmessage = () => { clearTimeout(timer); ws.close(); done(true); };
          ws.onerror = () => { clearTimeout(timer); done(true); }; // không nối được ≠ tab treo: để yên
        });
        if (!alive) hung.push(t);
      }
      if (!hung.length) return 0;
      // Giữ lại ít nhất 1 tab để cửa sổ không bị đóng
      if (hung.length === pages.length) await fetch(`${CDP_URL}/json/new?about:blank`, { method: "PUT", signal: AbortSignal.timeout(5000) });
      for (const t of hung) await fetch(`${CDP_URL}/json/close/${t.id}`, { signal: AbortSignal.timeout(3000) }).catch(() => {});
      logger.warn("fb_chrome.hung_tabs_closed", { boxId: id, urls: hung.map((t) => t.url.slice(0, 120)) });
      return hung.length;
    } catch { return 0; }
  }

  async function connect(): Promise<Browser> {
    try {
      return await chromium.connectOverCDP(CDP_URL, { timeout: 15_000 });
    } catch (e) {
      if (!(await closeHungTabs())) throw e;
      return chromium.connectOverCDP(CDP_URL, { timeout: 15_000 });
    }
  }

  async function ensureWindow() {
    try {
      const targets = (await (await fetch(`${CDP_URL}/json/list`, { signal: AbortSignal.timeout(1500) })).json()) as { type: string }[];
      if (targets.some((t) => t.type === "page")) return;
      await fetch(`${CDP_URL}/json/new?${encodeURIComponent("https://business.facebook.com/latest/home")}`, { method: "PUT", signal: AbortSignal.timeout(5000) });
      await new Promise((r) => setTimeout(r, 1000));
    } catch { /* not up */ }
  }

  function chromePid(): number | null {
    if (process.platform === "win32") {
      try {
        const ps = `$c = Get-NetTCPConnection -LocalPort ${CDP_PORT} -State Listen -ErrorAction Stop | Select-Object -First 1; (Get-CimInstance Win32_Process -Filter "ProcessId=$($c.OwningProcess)").CommandLine; $c.OwningProcess`;
        const lines = execFileSync("powershell", ["-NoProfile", "-NonInteractive", "-Command", ps], { encoding: "utf8", windowsHide: true }).trim().split(/\r?\n/);
        const pid = Number(lines.at(-1));
        return pid && lines.slice(0, -1).join(" ").includes(`--user-data-dir=${DIR()}`) ? pid : null;
      } catch { return null; }
    }
    try {
      const pid = Number(execFileSync("lsof", ["-tnP", `-iTCP:${CDP_PORT}`, "-sTCP:LISTEN"], { encoding: "utf8" }).trim().split("\n")[0]);
      if (!pid) return null;
      const cmd = execFileSync("ps", ["-o", "command=", "-p", String(pid)], { encoding: "utf8" });
      return cmd.includes(`--user-data-dir=${DIR()}`) ? pid : null;
    } catch { return null; }
  }

  async function waitProfileUnlocked() {
    if (process.platform !== "win32") return;
    const lock = join(DIR(), "lockfile");
    for (let i = 0; i < 40 && existsSync(lock); i++) await new Promise((r) => setTimeout(r, 500));
  }

  async function close() {
    if (!(await isUp())) { await waitProfileUnlocked(); return; }
    await ensureWindow();
    const b = await connect().catch(() => null);
    if (b) {
      const s = await b.newBrowserCDPSession().catch(() => null);
      await s?.send("Browser.close").catch(() => {});
      await b.close().catch(() => {});
    }
    for (let i = 0; i < 20 && (await isUp()); i++) await new Promise((r) => setTimeout(r, 500));
    if (await isUp()) {
      const pid = chromePid();
      if (pid) {
        try { process.kill(pid, "SIGTERM"); } catch { /* gone */ }
        for (let i = 0; i < 20 && (await isUp()); i++) await new Promise((r) => setTimeout(r, 500));
        if (await isUp()) try { process.kill(pid, "SIGKILL"); } catch { /* gone */ }
      }
    }
    await waitProfileUnlocked();
  }

  /** Chép profile đã chọn (cookie = các phiên đăng nhập) sang thư mục riêng của Chrome này. */
  async function syncProfile(dir: string, channelKey = "chrome"): Promise<FbChromeSource & { appBoundCookies?: boolean; skippedCount?: number }> {
    const allProfiles = listChromeProfiles();
    const prof = allProfiles.find((p) => p.dir === dir && (!channelKey || p.channel === channelKey)) ?? allProfiles.find((p) => p.dir === dir);
    if (!prof) throw new AppError("NO_PROFILE", "Không thấy profile Chrome này trên máy");
    const ch = chromeChannel(prof.channel);
    if (!ch) throw new AppError("NO_BROWSER", "Không thấy trình duyệt Chrome này trên máy");

    const carriesLogin = copyCarriesLogin(join(ch.dir, "Local State"));
    // Trên Windows nếu cookie bị khoá app-bound và hộp Chrome này đã từng khởi tạo hoặc đang mở -> giữ nguyên thư mục Default để không mất phiên đăng nhập tay
    if (!carriesLogin && (existsSync(join(DIR(), "Default")) || (await isUp()))) {
      mkdirSync(join(DIR(), "Default"), { recursive: true });
      const s: FbChromeSource = { channel: prof.channel, dir: prof.dir, name: prof.name, email: prof.email, syncedAt: nowIso() };
      writeFileSync(SOURCE(), JSON.stringify(s, null, 2));
      return { ...s, appBoundCookies: true, skippedCount: 0 };
    }

    await close();
    rmSync(DIR(), { recursive: true, force: true });
    mkdirSync(DIR(), { recursive: true });
    const src = join(ch.dir, prof.dir);
    const skipped = copyProfileDir(src, join(DIR(), "Default"));
    if (skipped.length) logger.warn("fb_chrome.profile_copy_skipped", { boxId: id, count: skipped.length });
    const st = JSON.parse(readFileSync(join(ch.dir, "Local State"), "utf8"));
    const entry = st.profile?.info_cache?.[prof.dir] || {};
    st.profile = { ...st.profile, info_cache: { Default: { ...entry, name: `Post AI — ${label}` } }, last_used: "Default", last_active_profiles: ["Default"] };
    writeFileSync(join(DIR(), "Local State"), JSON.stringify(st));
    const s: FbChromeSource = { channel: prof.channel, dir: prof.dir, name: prof.name, email: prof.email, syncedAt: nowIso() };
    writeFileSync(SOURCE(), JSON.stringify(s, null, 2));
    return { ...s, appBoundCookies: !carriesLogin, skippedCount: skipped.length };
  }

  /**
   * Mở Chrome Facebook nếu chưa chạy.
   * show=false: cửa sổ chạy nền và không giành tiêu điểm.
   */
  async function ensure({ show = false, allowBlankProfile = false }: { show?: boolean; allowBlankProfile?: boolean } = {}) {
    const alreadyUp = await isUp();
    if (!alreadyUp) {
      if (!existsSync(join(DIR(), "Default"))) {
        if (allowBlankProfile || show) {
          mkdirSync(join(DIR(), "Default"), { recursive: true });
          if (!existsSync(SOURCE())) {
            writeFileSync(SOURCE(), JSON.stringify({ channel: "chrome", dir: "Default", name: label, email: null, syncedAt: nowIso() }, null, 2));
          }
        } else {
          throw new AppError("BROWSER_NOT_READY", `Chưa chuẩn bị ${label} — vào Kênh đăng → ${label} → chọn profile và bấm "Chép profile & mở"`);
        }
      }
      const ch = chromeChannel(source()?.channel ?? "chrome") ?? chromeChannel("chrome");
      const exe = process.env.CHROME_BIN || ch?.exe;
      if (!exe || (isAbsolute(exe) && !existsSync(exe))) {
        throw new AppError("NO_BROWSER", `Không thấy Google Chrome (${exe ?? "chrome"})`);
      }
      mkdirSync(DIR(), { recursive: true });
      const stale = await killStaleChrome(DIR());
      if (stale) logger.warn("fb_chrome.stale_killed", { boxId: id, count: stale });
      await waitProfileUnlocked();
      const startUrl = show ? "https://business.facebook.com/latest/home" : "about:blank";
      const p = spawnChrome(exe, [
        `--user-data-dir=${DIR()}`, `--remote-debugging-port=${CDP_PORT}`, "--remote-debugging-address=127.0.0.1",
        "--no-first-run", "--no-default-browser-check", `--lang=${lang}`, "--window-size=1440,1000",
        "--disable-backgrounding-occluded-windows", "--disable-renderer-backgrounding", "--disable-background-timer-throttling",
        startUrl,
      ], !!show);
      p.on("error", (e) => logger.warn("fb_chrome.spawn_failed", { boxId: id, error: e.message }));
      p.unref();
      let up = false;
      for (let i = 0; i < 40 && !(up = await isUp()); i++) await new Promise((r) => setTimeout(r, 500));
      if (!up) throw new AppError("BROWSER_START", `${label} (port ${CDP_PORT}) không khởi động được`);
    }
    await ensureWindow();
    await setWindow(
      show ? "normal" : "background",
      show ? "https://business.facebook.com/latest/home" : undefined,
    ).catch(() => {});
  }

  async function setWindow(state: ChromeWindowState, openUrlIfBlank?: string) {
    const b = await connect();
    try {
      const ctx = b.contexts()[0];
      const page = ctx.pages()[0] || (await ctx.newPage());
      await placeChromeWindow(await ctx.newCDPSession(page), page, state);
      if (openUrlIfBlank && (!page.url() || page.url() === "about:blank" || page.url().startsWith("chrome://"))) {
        await page.goto(openUrlIfBlank, { waitUntil: "domcontentloaded", timeout: 45_000 }).catch(() => {});
      }
      if (state === "normal") {
        await page.bringToFront().catch(() => {});
      }
    } finally {
      await b.close().catch(() => {});
    }
  }

  /** Chạy tuần tự các thao tác trên cùng 1 hộp Chrome; các hộp Chrome khác nhau chạy song song. */
  function runExclusive<T>(fn: () => Promise<T>): Promise<T> {
    const prev = boxQueues.get(id) ?? Promise.resolve();
    const next = prev.catch(() => {}).then(fn);
    boxQueues.set(id, next);
    return next;
  }

  return {
    id,
    label,
    dirName,
    CDP_PORT,
    CDP_URL,
    source,
    listProfiles: listLocalChromeProfiles,
    isUp,
    connect,
    close,
    syncProfile,
    ensure,
    setWindow,
    runExclusive,
  };
}

/** Lấy controller `makeChrome` của một hộp Chrome Facebook (mặc định: `fb-1`). */
export function getFbChromeBox(boxId = "fb-1") {
  const reg = readFbBoxesRegistry();
  // Không tự lấy hộp đầu danh sách khi không thấy: hộp đó có thể của doanh nghiệp khác (đăng nhầm tài khoản Facebook).
  const meta = reg.boxes.find((b) => b.id === boxId);
  if (!meta) throw new AppError("NOT_FOUND", `Không tìm thấy hộp Chrome Facebook "${boxId}"`, 404);
  return {
    meta,
    box: makeChrome({ id: meta.id, label: meta.label, dirName: meta.dirName, port: meta.port, lang: meta.lang ?? "vi" }),
  };
}

/** Thêm một hộp Chrome Facebook mới (ví dụ Chrome Facebook #2 ở cổng 9336, #3 ở cổng 9337, #4 ở cổng 9338...). */
export function addFbChromeBox(bizId: string, label?: string): FbChromeBoxMeta {
  const reg = claimUnownedFbBoxes();
  const own = reg.boxes.filter((b) => b.bizId === bizId).length;
  const usedIds = new Set(reg.boxes.map((b) => b.id));
  const usedPorts = new Set(reg.boxes.map((b) => b.port));
  let idx = reg.boxes.length + 1;
  while (usedIds.has(`fb-${idx}`)) idx++;
  let port = FB_BASE_CDP_PORT + (idx - 1);
  while (usedPorts.has(port) || port === 9333) port++; // tránh cổng 9333 của Chrome Flow
  const id = `fb-${idx}`;
  const meta: FbChromeBoxMeta = {
    id,
    label: label?.trim() || `Chrome Facebook #${own + 1}`,
    dirName: `fb-chrome-${idx}`,
    port,
    lang: "vi",
    selectedPage: null,
    pages: [],
    uid: null,
    lastCheckedAt: null,
    createdAt: nowIso(),
    bizId,
  };
  reg.boxes.push(meta);
  writeFbBoxesRegistry(reg);
  return meta;
}

/** Xoá một hộp Chrome Facebook của doanh nghiệp — chỉ hộp của chính doanh nghiệp đó, và không còn kênh đang bật nào dùng nó. */
export async function removeFbChromeBox(bizId: string, boxId: string) {
  const reg = claimUnownedFbBoxes();
  const found = reg.boxes.find((b) => b.id === boxId);
  if (!found || found.bizId !== bizId) throw new AppError("NOT_FOUND", "Không tìm thấy hộp Chrome Facebook này trong doanh nghiệp đang chọn", 404);
  const using = q.all<Row>(
    "SELECT name FROM channel WHERE biz_id = ? AND enabled = 1 AND COALESCE(json_extract(meta, '$.fbChromeBoxId'), json_extract(meta, '$.browser.fbChromeBoxId')) = ?", bizId, boxId,
  ).map((r) => String(r.name));
  if (using.length) throw new AppError("BOX_IN_USE", `Hộp này đang đăng cho kênh ${using.join(", ")} — đổi kênh sang hộp khác hoặc tắt kênh trước khi xoá`, 400);
  const { box } = getFbChromeBox(boxId);
  await box.close().catch(() => {});
  reg.boxes = reg.boxes.filter((b) => b.id !== boxId);
  writeFbBoxesRegistry(reg);
  return { ok: true };
}

/** Trạng thái các hộp Chrome Facebook CỦA doanh nghiệp để hiển thị trên giao diện. */
export async function listFbChromeBoxesStatus(bizId: string) {
  const profiles = listLocalChromeProfiles();
  const boxes = await Promise.all(
    fbBoxesOfBiz(bizId).map(async (m) => {
      const inst = makeChrome({ id: m.id, label: m.label, dirName: m.dirName, port: m.port, lang: m.lang ?? "vi" });
      const up = await inst.isUp();
      const source = inst.source();
      return {
        ...m,
        up,
        running: up,
        source,
        profile: source,
        pageId: m.selectedPage?.id ?? null,
        pageName: m.selectedPage?.name ?? null,
      };
    }),
  );
  return { boxes, profiles, localProfiles: profiles };
}

/** Khởi chạy sẵn tất cả hộp Chrome Facebook ở chế độ thu nhỏ dưới thanh Taskbar để chạy ngầm và Sếp bấm vào xem bất cứ lúc nào. */
export async function warmUpFbChromeBoxes() {
  const reg = readFbBoxesRegistry();
  for (const m of reg.boxes) {
    try {
      const inst = makeChrome({ id: m.id, label: m.label, dirName: m.dirName, port: m.port, lang: m.lang ?? "vi" });
      await inst.ensure({ show: false, allowBlankProfile: true });
    } catch (e) {
      logger.warn("fb_chrome.warmup_failed", { boxId: m.id, error: e instanceof Error ? e.message : String(e) });
    }
  }
}

