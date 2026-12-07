#!/usr/bin/env node
// Mang phiên đăng nhập của các Chrome riêng (Chrome Facebook #1..N, Chrome Flow) sang máy khác.
// Cookie trong thư mục hồ sơ Chrome bị mã hóa theo máy/người dùng (Windows DPAPI, macOS Keychain) nên chép thư mục không dùng được:
// máy cũ đọc cookie đã giải mã qua DevTools (Storage.getCookies), máy mới ghi lại vào hồ sơ trống (Storage.setCookies).
//   node scripts/macos/browser-sessions.mjs export <thư-mục-ra>    (máy cũ — Chrome đang mở thì đọc thẳng, chưa mở thì bật ẩn rồi tắt)
//   node scripts/macos/browser-sessions.mjs import <thư-mục-vào>   (máy mới — tạo data/<hồ sơ> và nạp cookie)
import { spawn } from "node:child_process";
import { existsSync, mkdirSync, readFileSync, readdirSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { join, resolve } from "node:path";

const ROOT = resolve(import.meta.dirname, "../..");
const DATA = join(ROOT, "data");
const FLOW = { dirName: "flow-chrome", port: 9333, label: "Chrome Flow" };

function profiles() {
  const list = [];
  try {
    for (const b of JSON.parse(readFileSync(join(DATA, "fb-chrome-boxes.json"), "utf8")).boxes ?? []) list.push({ dirName: b.dirName, port: b.port, label: b.label });
  } catch { /* chưa có hộp Chrome Facebook nào */ }
  list.push(FLOW);
  // Hồ sơ fb-chrome* còn trên đĩa nhưng không còn trong danh sách hộp: vẫn mang cookie (bật ẩn rồi tắt) để không mất phiên nào.
  try {
    for (const d of readdirSync(DATA)) if (/^fb-chrome(-\d+)?$/.test(d) && !list.some((x) => x.dirName === d)) list.push({ dirName: d, port: 0, label: `${d} (ngoài danh sách)` });
  } catch { /* ignore */ }
  return list;
}

function chromeExe() {
  if (process.env.CHROME_BIN && existsSync(process.env.CHROME_BIN)) return process.env.CHROME_BIN;
  const c = process.platform === "win32"
    ? [process.env.PROGRAMFILES, process.env["PROGRAMFILES(X86)"], process.env.LOCALAPPDATA].filter(Boolean).map((d) => join(d, "Google/Chrome/Application/chrome.exe"))
    : process.platform === "darwin"
      ? ["/Applications/Google Chrome.app/Contents/MacOS/Google Chrome", join(homedir(), "Applications/Google Chrome.app/Contents/MacOS/Google Chrome")]
      : ["/usr/bin/google-chrome", "/usr/bin/chromium"];
  return c.find((p) => existsSync(p)) ?? null;
}

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

async function browserWs(port) {
  try {
    const r = await fetch(`http://127.0.0.1:${port}/json/version`, { signal: AbortSignal.timeout(1500) });
    return (await r.json()).webSocketDebuggerUrl ?? null;
  } catch { return null; }
}

async function cdp(wsUrl) {
  const ws = new WebSocket(wsUrl);
  await new Promise((ok, no) => { ws.onopen = ok; ws.onerror = () => no(new Error("không nối được DevTools")); });
  let seq = 0;
  const pending = new Map();
  ws.onmessage = (e) => {
    const m = JSON.parse(e.data);
    const p = pending.get(m.id);
    if (!p) return;
    pending.delete(m.id);
    if (m.error) p.no(new Error(m.error.message));
    else p.ok(m.result);
  };
  return {
    send: (method, params = {}) => new Promise((ok, no) => { const id = ++seq; pending.set(id, { ok, no }); ws.send(JSON.stringify({ id, method, params })); }),
    close: () => ws.close(),
  };
}

/** Bật Chrome ẩn trên hồ sơ `dir` ở cổng `port`; trả về tiến trình + địa chỉ DevTools. */
async function launchHeadless(exe, dir, port) {
  const p = spawn(exe, [`--user-data-dir=${dir}`, `--remote-debugging-port=${port}`, "--remote-debugging-address=127.0.0.1",
    "--headless=new", "--no-first-run", "--no-default-browser-check", "--disable-sync", "about:blank"], { stdio: "ignore", windowsHide: true });
  let exited = false;
  p.on("exit", () => { exited = true; });
  for (let i = 0; i < 60 && !exited; i++) {
    const ws = await browserWs(port);
    if (ws) return { proc: p, ws };
    await sleep(500);
  }
  p.kill();
  throw new Error("Chrome không khởi động được trên hồ sơ này (hồ sơ đang mở bởi một Chrome khác?)");
}

async function closeBrowser(client, proc) {
  await client.send("Browser.close").catch(() => {});
  client.close();
  for (let i = 0; i < 40 && proc.exitCode === null && proc.signalCode === null; i++) await sleep(250);
  if (proc.exitCode === null && proc.signalCode === null) proc.kill();
}

async function exportAll(outDir) {
  mkdirSync(outDir, { recursive: true });
  const exe = chromeExe();
  const result = [];
  let tmpPort = 9450;
  for (const prof of profiles()) {
    const dir = join(DATA, prof.dirName);
    if (!existsSync(join(dir, "Default"))) { result.push({ ...prof, skipped: "chưa có hồ sơ" }); continue; }
    let ws = await browserWs(prof.port);
    let launched = null;
    try {
      if (!ws) {
        if (!exe) throw new Error("không tìm thấy Google Chrome");
        launched = await launchHeadless(exe, dir, tmpPort++);
        ws = launched.ws;
      }
      const client = await cdp(ws);
      const { cookies } = await client.send("Storage.getCookies");
      if (launched) await closeBrowser(client, launched.proc);
      else client.close();
      writeFileSync(join(outDir, `${prof.dirName}.cookies.json`), JSON.stringify({ dirName: prof.dirName, label: prof.label, exportedAt: new Date().toISOString(), cookies }));
      const fbUid = cookies.find((c) => c.name === "c_user" && c.domain.endsWith("facebook.com"))?.value ?? null;
      const google = cookies.some((c) => c.name === "SID" && c.domain.endsWith("google.com"));
      result.push({ ...prof, cookies: cookies.length, facebookUid: fbUid, googleSignedIn: google, source: launched ? "headless" : "đang chạy" });
    } catch (e) {
      if (launched) launched.proc.kill();
      result.push({ ...prof, error: e.message });
    }
  }
  writeFileSync(join(outDir, "sessions.json"), JSON.stringify(result, null, 2));
  return result;
}

/** CookieParam hợp lệ cho Storage.setCookies từ Cookie mà Storage.getCookies trả về. */
function toParam(c) {
  const p = { name: c.name, value: c.value, domain: c.domain, path: c.path, secure: c.secure, httpOnly: c.httpOnly };
  if (c.sameSite) p.sameSite = c.sameSite;
  if (!c.session && c.expires > 0) p.expires = c.expires;
  if (c.priority) p.priority = c.priority;
  if (c.sourceScheme) p.sourceScheme = c.sourceScheme;
  if (c.sourcePort) p.sourcePort = c.sourcePort;
  if (c.partitionKey && typeof c.partitionKey === "object") p.partitionKey = c.partitionKey;
  return p;
}

async function importAll(inDir) {
  const exe = chromeExe();
  if (!exe) throw new Error("Chưa có Google Chrome — cài Chrome rồi chạy lại");
  const result = [];
  let tmpPort = 9450;
  for (const f of readdirSync(inDir).filter((n) => n.endsWith(".cookies.json"))) {
    const { dirName, label, cookies } = JSON.parse(readFileSync(join(inDir, f), "utf8"));
    const dir = join(DATA, dirName);
    mkdirSync(dir, { recursive: true });
    let launched = null;
    try {
      launched = await launchHeadless(exe, dir, tmpPort++);
      const client = await cdp(launched.ws);
      const params = cookies.map(toParam);
      let failed = 0;
      try { await client.send("Storage.setCookies", { cookies: params }); }
      catch {
        for (const c of params) await client.send("Storage.setCookies", { cookies: [c] }).catch(() => { failed++; });
      }
      const { cookies: now } = await client.send("Storage.getCookies");
      await closeBrowser(client, launched.proc);
      const fbUid = now.find((c) => c.name === "c_user" && c.domain.endsWith("facebook.com"))?.value ?? null;
      result.push({ dirName, label, imported: params.length - failed, failed, facebookUid: fbUid, googleSignedIn: now.some((c) => c.name === "SID" && c.domain.endsWith("google.com")) });
    } catch (e) {
      if (launched) launched.proc.kill();
      result.push({ dirName, label, error: e.message });
    }
  }
  return result;
}

const [cmd, dir] = process.argv.slice(2);
if (!["export", "import"].includes(cmd) || !dir) {
  console.error("Dùng: node scripts/macos/browser-sessions.mjs export|import <thư-mục>");
  process.exit(1);
}
const rows = cmd === "export" ? await exportAll(resolve(dir)) : await importAll(resolve(dir));
for (const r of rows) {
  const what = r.error ? `LỖI: ${r.error}` : r.skipped ? `bỏ qua (${r.skipped})`
    : `${r.cookies ?? r.imported} cookie${r.failed ? ` (${r.failed} lỗi)` : ""}${r.facebookUid ? ` · Facebook uid ${r.facebookUid}` : ""}${r.googleSignedIn ? " · Google đã đăng nhập" : ""}`;
  console.log(`  ${r.error ? "!" : "✓"} ${r.label ?? r.dirName}: ${what}`);
}
