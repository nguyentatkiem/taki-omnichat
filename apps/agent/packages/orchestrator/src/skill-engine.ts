import { execFileSync } from "node:child_process";
import { chmodSync, existsSync, mkdirSync, writeFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { customSkillsDir, SKILLS_DIR, VIDEO_EDITOR_AGENT } from "@dotaka/skills";
import { AppError } from "@dotaka/shared";
import { chromeExe } from "./post-image.ts";
import { ensureVideoBins, runProcess } from "./video-ai.ts";

/**
 * ENGINE CỦA SKILL — skill edit mang theo bộ dựng riêng (vd. video-edit-ai-hype-cam, video-edit-ai-tutorial-bubble):
 *   scripts/render.mjs + engine/index.html (Chrome chạy ẩn chụp từng khung → ffmpeg) và các script Python (whisper, rembg, trộn âm).
 * Agent Edit video không được gọi node / python trực tiếp, nên mọi script của skill đi qua 1 lệnh tắt:
 *   taki-skill <tên-skill> <script.py|.mjs> [tham số…]
 * Python dùng 1 môi trường chung data/skill-engine/.venv (thư viện ghim phiên bản bên dưới); gói npm (puppeteer-core) cài
 * trong scripts/ của từng skill theo package-lock.json của skill. Cài tự động ở lượt dựng đầu tiên, chạy lại an toàn.
 */
export const SKILL_ENGINE_DIR = resolve(process.env.SKILL_ENGINE_DIR ?? "data/skill-engine");
export const SKILL_CMD = "taki-skill";
const IS_WIN = process.platform === "win32";
const VENV = join(SKILL_ENGINE_DIR, ".venv");
const enginePython = () => (IS_WIN ? join(VENV, "Scripts", "python.exe") : join(VENV, "bin", "python"));
/** Thư viện Python của engine skill (setup.sh của skill: faster-whisper, numpy, scipy, pillow, rembg) — ghim để mọi máy giống nhau. */
export const ENGINE_PY_PKGS = ["faster-whisper==1.2.1", "numpy==2.4.6", "scipy==1.17.1", "pillow==13.0.0", "rembg[cpu]==2.0.86", "onnxruntime==1.31.1"];

/** Thư mục skill có bộ dựng riêng: scripts/render.mjs + engine/index.html. */
export const isEngineSkillDir = (dir: string | null | undefined) => !!dir && existsSync(join(dir, "scripts", "render.mjs")) && existsSync(join(dir, "engine", "index.html"));

let uvOk: boolean | null = null;
export function skillEngineStatus() {
  if (uvOk === null) { try { execFileSync("uv", ["--version"], { stdio: "ignore", timeout: 15_000 }); uvOk = true; } catch { uvOk = false; } }
  const chrome = chromeExe();
  const python = existsSync(enginePython());
  return { chrome: !!chrome, python, uv: uvOk, ready: !!chrome && (python || uvOk) };
}

/** Lệnh tắt taki-skill trong data/bin (cạnh các lệnh taki-* khác). Chỉ chạy script nằm trong scripts/ của skill edit đã cài. */
export function ensureSkillEngineBin(): string {
  const dir = ensureVideoBins();
  const roots = [join(customSkillsDir(), VIDEO_EDITOR_AGENT), SKILLS_DIR].map((r) => resolve(r).replace(/\\/g, "/"));
  const chrome = chromeExe();
  const fwd = (s: string) => s.replace(/\\/g, "/");
  const body = [
    "#!/bin/sh",
    `# TAKI Agentic AI (${resolve(".")}): ${SKILL_CMD} <tên-skill> <script.py|.mjs> [tham số…] — chạy script trong thư mục scripts/ của skill edit`,
    `[ $# -ge 2 ] || { echo "Dùng: ${SKILL_CMD} <tên-skill> <script.py|.mjs> [tham số…]" >&2; exit 2; }`,
    `k="$1"; f="$2"; shift 2`,
    `case "$k" in ""|*[!a-z0-9-]*) echo "${SKILL_CMD}: tên skill không hợp lệ: $k" >&2; exit 2;; esac`,
    `case "$f" in ""|.*|*[!A-Za-z0-9_.-]*) echo "${SKILL_CMD}: tên script không hợp lệ: $f" >&2; exit 2;; esac`,
    `d=""`,
    `for r in ${roots.map((r) => `"${r}"`).join(" ")}; do if [ -f "$r/$k/scripts/$f" ]; then d="$r/$k"; break; fi; done`,
    `[ -n "$d" ] || { echo "${SKILL_CMD}: không thấy scripts/$f trong skill $k" >&2; exit 2; }`,
    ...(chrome && /[\\/]/.test(chrome) ? [`[ -n "$CHROME_PATH" ] || CHROME_PATH="${fwd(chrome)}"; export CHROME_PATH`] : []),
    IS_WIN ? "export PYTHONUTF8=1 PYTHONIOENCODING=utf-8" : "",
    `case "$f" in`,
    `  *.py) exec "${fwd(enginePython())}" "$d/scripts/$f" "$@";;`,
    `  *.mjs|*.js) exec "${fwd(process.execPath)}" "$d/scripts/$f" "$@";;`,
    `  *) echo "${SKILL_CMD}: chỉ chạy script .py / .mjs (không chạy $f)" >&2; exit 2;;`,
    `esac`,
  ].filter(Boolean).join("\n");
  const p = join(dir, SKILL_CMD);
  writeFileSync(p, `${body}\n`);
  chmodSync(p, 0o755);
  return dir;
}

/** Cài môi trường cho engine của các skill sẽ dùng (lần đầu vài phút, các lần sau bỏ qua ngay). */
export async function ensureSkillEngine(skillDirs: string[], say: (t: string) => void = () => {}, signal?: AbortSignal) {
  const st = skillEngineStatus();
  if (!st.chrome) throw new AppError("NOT_INSTALLED", "Engine của skill cần Google Chrome (hoặc Edge / Chromium) để dựng từng khung hình — cài Chrome rồi thử lại");
  if (!st.python) {
    if (!st.uv) throw new AppError("NOT_INSTALLED", "Engine của skill cần uv để dựng môi trường Python (macOS: brew install uv)");
    say("Cài môi trường Python cho engine của skill (whisper, tách nền) — lần đầu vài phút");
    mkdirSync(SKILL_ENGINE_DIR, { recursive: true });
    const env = { VIRTUAL_ENV: VENV };
    if (!existsSync(VENV)) await mustRun("uv", ["venv", "-q", "--python", "3.11", VENV], { signal });
    await mustRun("uv", ["pip", "install", "-q", ...ENGINE_PY_PKGS], { env, signal });
  }
  for (const d of skillDirs) {
    const scripts = join(d, "scripts");
    if (!existsSync(join(scripts, "package.json")) || existsSync(join(scripts, "node_modules", "puppeteer-core"))) continue;
    say(`Cài gói npm cho engine của skill (${d.split(/[\\/]/).pop()})`);
    const npm = [existsSync(join(scripts, "package-lock.json")) ? "ci" : "install", "--no-audit", "--no-fund", "--silent"];
    await mustRun(IS_WIN ? "cmd" : "npm", IS_WIN ? ["/c", "npm", ...npm] : npm, { cwd: scripts, signal }); // npm trên Windows là shim .cmd
  }
  return ensureSkillEngineBin();
}

async function mustRun(cmd: string, args: string[], opts: { cwd?: string; env?: NodeJS.ProcessEnv; signal?: AbortSignal }) {
  const r = await runProcess(cmd, args, { cwd: opts.cwd, env: opts.env, signal: opts.signal, timeoutMs: 20 * 60_000 });
  if (r.code !== 0) throw new AppError("ENGINE_SETUP", `Cài engine của skill lỗi (${cmd} ${args[0]}): ${r.out.trim().split("\n").slice(-3).join(" ").slice(0, 300)}`);
}
