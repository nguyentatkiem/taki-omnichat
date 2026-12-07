import { execFileSync, spawn } from "node:child_process";
import { existsSync, readFileSync, readdirSync, rmSync } from "node:fs";
import { homedir, platform } from "node:os";
import { join } from "node:path";
import type { CDPSession, Page } from "playwright-core";
import { AppError } from "@dotaka/shared";

/**
 * Local Chrome profiles (every profile the CEO created), read from each browser's "Local State".
 * The CEO picks the profile logged into Flow; its login is copied into "Chrome Flow" (flow-browser.ts),
 * the dedicated Chrome the Flow agent drives.
 */
export const CLAUDE_EXTENSION_ID = "fcoeoabgfenejglbffodgkkbkcdhcgfn";
export const CLAUDE_EXTENSION_URL = `https://chromewebstore.google.com/detail/${CLAUDE_EXTENSION_ID}`;
export const FLOW_URL = "https://flow.google.com"; // skills đều mở Flow qua địa chỉ này (chuyển tới labs.google/fx/tools/flow)

type Channel = { key: string; name: string; dir: string; macApp: string; linuxBin: string };
/** Windows: user-data dir under %LOCALAPPDATA%, executable in Program Files (or the per-user install). */
function winExe(...rel: string[]) {
  const roots = [process.env.PROGRAMFILES, process.env["PROGRAMFILES(X86)"], process.env.LOCALAPPDATA].filter(Boolean) as string[];
  return roots.map((r) => join(r, ...rel)).find((p) => existsSync(p)) ?? join(roots[0] ?? "C:\\Program Files", ...rel);
}
function channels(): Channel[] {
  const h = homedir();
  if (platform() === "win32") {
    const la = process.env.LOCALAPPDATA ?? join(h, "AppData", "Local");
    return [
      { key: "chrome", name: "Google Chrome", dir: process.env.CHROME_USER_DATA_DIR || join(la, "Google", "Chrome", "User Data"), macApp: "", linuxBin: winExe("Google", "Chrome", "Application", "chrome.exe") },
      { key: "chrome-beta", name: "Chrome Beta", dir: join(la, "Google", "Chrome Beta", "User Data"), macApp: "", linuxBin: winExe("Google", "Chrome Beta", "Application", "chrome.exe") },
      { key: "chromium", name: "Chromium", dir: join(la, "Chromium", "User Data"), macApp: "", linuxBin: winExe("Chromium", "Application", "chrome.exe") },
      { key: "edge", name: "Microsoft Edge", dir: join(la, "Microsoft", "Edge", "User Data"), macApp: "", linuxBin: winExe("Microsoft", "Edge", "Application", "msedge.exe") },
    ];
  }
  if (platform() === "darwin") {
    const as = join(h, "Library/Application Support");
    return [
      { key: "chrome", name: "Google Chrome", dir: process.env.CHROME_USER_DATA_DIR || join(as, "Google/Chrome"), macApp: "Google Chrome", linuxBin: "" },
      { key: "chrome-beta", name: "Chrome Beta", dir: join(as, "Google/Chrome Beta"), macApp: "Google Chrome Beta", linuxBin: "" },
      { key: "chrome-canary", name: "Chrome Canary", dir: join(as, "Google/Chrome Canary"), macApp: "Google Chrome Canary", linuxBin: "" },
      { key: "chromium", name: "Chromium", dir: join(as, "Chromium"), macApp: "Chromium", linuxBin: "" },
    ];
  }
  const cfg = join(h, ".config");
  return [
    { key: "chrome", name: "Google Chrome", dir: process.env.CHROME_USER_DATA_DIR || join(cfg, "google-chrome"), macApp: "", linuxBin: "google-chrome" },
    { key: "chrome-beta", name: "Chrome Beta", dir: join(cfg, "google-chrome-beta"), macApp: "", linuxBin: "google-chrome-beta" },
    { key: "chromium", name: "Chromium", dir: join(cfg, "chromium"), macApp: "", linuxBin: "chromium" },
  ];
}

/** Folder ("user data dir") + executable of an installed Chrome channel. */
/**
 * Chrome riêng của hệ thống (Chrome Flow, Chrome Facebook #n). Chạy ngầm (show=false) trên macOS mở bằng `open -g`
 * để cửa sổ mới không giành focus, không nhảy lên trên việc Sếp đang làm.
 */
/** "[[dd-]hh:]mm:ss" (ps etime) → giây. */
function etimeSeconds(s: string): number {
  const [d, rest] = s.includes("-") ? s.split("-") : ["0", s];
  return rest.split(":").map(Number).reduce((a, n) => a * 60 + n, 0) + Number(d) * 86400;
}

/**
 * Chrome riêng (Chrome Flow / Chrome Facebook) đang chạy trên `userDataDir` nhưng DevTools không trả lời = bị treo.
 * Không xử lý thì mỗi lần kiểm tra thấy "chưa mở" lại mở Chrome mới (`open -n`), Chrome mới đụng profile đang khoá
 * và tắt ngay → cửa sổ bật tắt liên tục, không đăng nhập được. Tắt hẳn Chrome treo (chỉ đúng thư mục này, đã chạy
 * quá `minAgeSec` để không giết Chrome vừa được lệnh khác mở và đang khởi động), xoá khoá profile cũ.
 * Trả về số tiến trình đã tắt.
 */
export async function killStaleChrome(userDataDir: string, minAgeSec = 30): Promise<number> {
  const flag = `--user-data-dir=${userDataDir}`;
  const pids: number[] = [];
  try {
    if (platform() === "win32") {
      const ps = `Get-CimInstance Win32_Process -Filter "Name='chrome.exe' OR Name='msedge.exe'" | ForEach-Object { "$($_.ProcessId)|$([int]((Get-Date) - $_.CreationDate).TotalSeconds)|$($_.CommandLine)" }`;
      const out = execFileSync("powershell", ["-NoProfile", "-NonInteractive", "-Command", ps], { encoding: "utf8", windowsHide: true });
      for (const line of out.split(/\r?\n/)) {
        const [pid, age, ...cmd] = line.split("|");
        const c = cmd.join("|");
        if (!c.includes("--type=") && (c.includes(`${flag} `) || c.includes(`"${flag}"`) || c.endsWith(flag)) && Number(age) >= minAgeSec) pids.push(Number(pid));
      }
    } else {
      const out = execFileSync("ps", ["-axo", "pid=,etime=,command="], { encoding: "utf8" });
      for (const line of out.split("\n")) {
        const m = line.trim().match(/^(\d+)\s+(\S+)\s+(.*)$/);
        if (!m || m[3].includes("--type=")) continue; // chỉ tiến trình chính, helper tự chết theo
        if ((m[3].includes(`${flag} `) || m[3].endsWith(flag)) && etimeSeconds(m[2]) >= minAgeSec) pids.push(Number(m[1]));
      }
    }
  } catch { return 0; }
  if (!pids.length) return 0;
  for (const pid of pids) try { process.kill(pid, "SIGTERM"); } catch { /* gone */ }
  const alive = (pid: number) => { try { process.kill(pid, 0); return true; } catch { return false; } };
  for (let i = 0; i < 10 && pids.some(alive); i++) await new Promise((r) => setTimeout(r, 500));
  for (const pid of pids.filter(alive)) try { process.kill(pid, "SIGKILL"); } catch { /* gone */ }
  await new Promise((r) => setTimeout(r, 500));
  for (const f of ["SingletonLock", "SingletonCookie", "SingletonSocket", "lockfile"]) try { rmSync(join(userDataDir, f), { force: true }); } catch { /* in use */ }
  return pids.length;
}

export function spawnChrome(exe: string, args: string[], show: boolean) {
  const app = platform() === "darwin" && !show ? exe.match(/^(.*\.app)\/Contents\/MacOS\//)?.[1] : undefined;
  if (app) return spawn("open", ["-g", "-n", "-a", app, "--args", ...args], { detached: true, stdio: "ignore" });
  return spawn(exe, args, { detached: true, stdio: "ignore", windowsHide: false });
}

/**
 * Cửa sổ Chrome riêng: luôn hiển thị bình thường trên màn hình (không còn đẩy ra mép phải).
 * - "background": để nguyên vị trí Sếp đặt, KHÔNG đưa lên trước. Chỉ kéo về màn hình khi đang thu nhỏ / nằm ngoài
 *   màn hình (cửa sổ thu nhỏ ngừng vẽ khung hình nên Playwright click / chụp sẽ treo).
 * - "normal": đưa về giữa màn hình để Sếp xem hoặc đăng nhập (người gọi tự bringToFront).
 */
export type ChromeWindowState = "background" | "normal";
export async function placeChromeWindow(s: CDPSession, page: Page, state: ChromeWindowState) {
  const { windowId } = await s.send("Browser.getWindowForTarget");
  const { bounds: cur } = await s.send("Browser.getWindowBounds", { windowId });
  const scr = (await page.evaluate("({ w: screen.availWidth, h: screen.availHeight, l: screen.availLeft || 0, t: screen.availTop || 0 })")) as { w: number; h: number; l: number; t: number };
  const offScreen = cur.windowState === "minimized" || (cur.left ?? 0) > scr.l + scr.w - 200 || (cur.left ?? 0) + (cur.width ?? 0) < scr.l + 200;
  if (state === "background" && !offScreen) return;
  // Thu nhỏ rồi mở lại = cách chắc chắn đưa cửa sổ lên trước trên macOS khi Sếp cần xem / đăng nhập.
  if (state === "normal") await s.send("Browser.setWindowBounds", { windowId, bounds: { windowState: "minimized" } }).catch(() => {});
  if (state === "normal" || cur.windowState !== "normal") await s.send("Browser.setWindowBounds", { windowId, bounds: { windowState: "normal" } });
  await s.send("Browser.setWindowBounds", { windowId, bounds: { left: scr.l + 40, top: scr.t + 20, width: Math.min(1440, scr.w - 80), height: Math.max(700, scr.h - 40) } });
}

export function chromeChannel(key: string) {
  const ch = channels().find((c) => c.key === key);
  if (!ch) return null;
  const exe = platform() === "darwin" ? `/Applications/${ch.macApp}.app/Contents/MacOS/${ch.macApp}` : ch.linuxBin;
  return { ...ch, exe };
}

function hasClaudeExtension(profileDir: string) {
  const dir = join(profileDir, "Extensions", CLAUDE_EXTENSION_ID);
  if (existsSync(dir)) return true;
  // Unpacked / renamed builds: look for any extension whose manifest name mentions Claude.
  try {
    for (const id of readdirSync(join(profileDir, "Extensions"))) {
      for (const ver of readdirSync(join(profileDir, "Extensions", id))) {
        const m = join(profileDir, "Extensions", id, ver, "manifest.json");
        if (existsSync(m) && /claude/i.test(JSON.parse(readFileSync(m, "utf8")).name ?? "")) return true;
      }
    }
  } catch { /* no Extensions folder */ }
  return false;
}

export type ChromeProfile = {
  channel: string; channelName: string; dir: string; name: string; email: string | null; googleName: string | null;
  lastUsed: boolean; activeAt: number | null; claudeExtension: boolean; hasAvatar: boolean;
};

let _profilesCache: { at: number; out: ChromeProfile[] } | null = null;
export function listChromeProfiles(): ChromeProfile[] {
  if (!process.env.CHROME_USER_DATA_DIR && _profilesCache && Date.now() - _profilesCache.at < 3_000) {
    return _profilesCache.out;
  }
  const out: ChromeProfile[] = [];
  for (const ch of channels()) {
    const ls = join(ch.dir, "Local State");
    if (!existsSync(ls)) continue;
    let state: any;
    try { state = JSON.parse(readFileSync(ls, "utf8")); } catch { continue; }
    const cache = state?.profile?.info_cache ?? {};
    for (const [dir, p] of Object.entries<any>(cache)) {
      const pdir = join(ch.dir, dir);
      if (!existsSync(pdir)) continue;
      out.push({
        channel: ch.key, channelName: ch.name, dir, name: p.name || dir, email: p.user_name || null, googleName: p.gaia_name || null,
        lastUsed: state?.profile?.last_used === dir, activeAt: p.active_time ? Math.round(p.active_time * 1000) : null,
        claudeExtension: hasClaudeExtension(pdir), hasAvatar: existsSync(join(pdir, "Google Profile Picture.png")),
      });
    }
  }
  // Profiles signed into Google first, then most recently used.
  const sorted = out.sort((a, b) => Number(b.channel === "chrome") - Number(a.channel === "chrome") || Number(!!b.email) - Number(!!a.email) || (b.activeAt ?? 0) - (a.activeAt ?? 0));
  if (!process.env.CHROME_USER_DATA_DIR) _profilesCache = { at: Date.now(), out: sorted };
  return sorted;
}

export function profileAvatarPath(channel: string, dir: string) {
  const ch = channels().find((c) => c.key === channel);
  if (!ch || dir.includes("..") || dir.includes("/")) return null;
  const p = join(ch.dir, dir, "Google Profile Picture.png");
  return existsSync(p) ? p : null;
}

/** Open a URL in a specific Chrome profile (Chrome hands off to the running instance if it is open). */
export function openInProfile(channel: string, dir: string, url: string) {
  const ch = channels().find((c) => c.key === channel);
  if (!ch) throw new AppError("NO_BROWSER", "Không thấy trình duyệt này trên máy");
  if (!listChromeProfiles().some((p) => p.channel === channel && p.dir === dir)) throw new AppError("NO_PROFILE", "Không thấy profile Chrome này");
  if (!/^https?:\/\//.test(url)) throw new AppError("INVALID", "URL không hợp lệ");
  const [cmd, args] = platform() === "darwin"
    ? ["open", ["-na", ch.macApp, "--args", `--profile-directory=${dir}`, url]]
    : [ch.linuxBin, [`--profile-directory=${dir}`, url]];
  const p = spawn(cmd as string, args as string[], { detached: true, stdio: "ignore" });
  p.on("error", () => { /* reported to the caller via the UI hint */ });
  p.unref();
}
