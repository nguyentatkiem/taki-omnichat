import { execFileSync, spawn, type ChildProcess } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { homedir, tmpdir } from "node:os";
import { delimiter, join } from "node:path";
import { AppError } from "@dotaka/shared";
import type { AgentRunResult, CliResult } from "./cli.ts";

/**
 * Google Antigravity CLI (lệnh `agy`, bản Go một tệp, thay Gemini CLI từ 2026). Cài: `brew install --cask antigravity-cli`
 * hoặc `curl -fsSL https://antigravity.google/cli/install.sh | bash`.
 *
 * Chạy không tương tác: `agy -p <prompt> --output-format json` in 1 đối tượng JSON
 * `{ status, response, error, usage: { input_tokens, output_tokens, cache_read_tokens, … }, finished_reason }`, thoát mã 1 khi lỗi.
 * Đăng nhập chỉ làm được bằng tay (chạy `agy` trong Terminal rồi đăng nhập Google): thông tin lưu ở credentials.enc, hoặc dùng
 * biến ANTIGRAVITY_API_KEY. Hệ thống chạy ở chế độ `--mode plan` trong thư mục tạm rỗng: agent chỉ trả lời văn bản, không sửa tệp
 * và không chạy lệnh trên máy.
 */
export function antigravityHome(): string {
  return process.env.ANTIGRAVITY_HOME?.trim() || join(homedir(), ".gemini", "antigravity-cli");
}

export function antigravityCommand(): string {
  const configured = process.env.ANTIGRAVITY_CLI_PATH?.trim();
  if (configured && existsSync(configured)) return configured;
  const names = process.platform === "win32" ? ["agy.exe", "agy.cmd"] : ["agy"];
  const dirs = [...(process.env.PATH ?? "").split(delimiter), "/opt/homebrew/bin", "/usr/local/bin", join(homedir(), ".local", "bin")];
  for (const dir of dirs) {
    if (!dir) continue;
    for (const name of names) if (existsSync(join(dir, name))) return join(dir, name);
  }
  return configured || "agy";
}

export function antigravityEnv(): NodeJS.ProcessEnv {
  const env = { ...process.env };
  delete env.ANTHROPIC_API_KEY;
  delete env.ANTHROPIC_AUTH_TOKEN;
  delete env.CLAUDECODE;
  return env;
}

export function stopAntigravity(child: ChildProcess) {
  if (!child.pid) return;
  if (process.platform === "win32") {
    const killer = spawn("taskkill.exe", ["/PID", String(child.pid), "/T", "/F"], { windowsHide: true, stdio: "ignore" });
    killer.on("error", () => child.kill());
  } else child.kill("SIGTERM");
}

export const ANTIGRAVITY_LOGIN_HINT = "Antigravity CLI chưa đăng nhập: mở Terminal, chạy lệnh `agy` rồi đăng nhập tài khoản Google (hoặc đặt ANTIGRAVITY_API_KEY).";

/** Model của gói Google AI hiện có (`agy models`, kiểm bằng tài khoản thật ngày 06/11/2026). Danh sách thật của tài khoản lấy lại mỗi lần kiểm tra. */
export const ANTIGRAVITY_MODELS = [
  { id: "default", label: "Mặc định của tài khoản Antigravity", note: "agy tự chọn model theo gói của tài khoản: khuyên dùng" },
  { id: "gemini-4-argon-medium", label: "Gemini 4 Argon (Medium)", note: "Mạnh, cân bằng" },
  { id: "gemini-4-argon-high", label: "Gemini 4 Argon (High)", note: "Mạnh nhất, suy luận sâu, chậm hơn" },
  { id: "gemini-4-argon-low", label: "Gemini 4 Argon (Low)", note: "Mạnh, suy luận ít" },
  { id: "gemini-3.8-flash-medium", label: "Gemini 3.8 Flash (Medium)", note: "Nhanh, rẻ" },
  { id: "gemini-3.8-flash-high", label: "Gemini 3.8 Flash (High)", note: "Nhanh, suy luận sâu hơn" },
  { id: "gemini-3.8-flash-low", label: "Gemini 3.8 Flash (Low)", note: "Nhanh nhất" },
  { id: "claude-sonnet-4-6", label: "Claude Sonnet 4.6 (Thinking)", note: "Cần gói Pro hoặc Ultra, Google báo ngừng với gói thường từ 18/11/2026" },
  { id: "claude-opus-4-6-thinking", label: "Claude Opus 4.6 (Thinking)", note: "Cần gói Pro hoặc Ultra, Google báo ngừng với gói thường từ 18/11/2026" },
  { id: "gpt-oss-120b-medium", label: "GPT-OSS 120B (Medium)", note: "Model mở của OpenAI chạy trên Antigravity" },
] as const;

type Probe = { available: boolean; version?: string; loggedIn: boolean; models: { id: string; label: string }[]; checkedAt: number };
const POSITIVE_TTL_MS = 5 * 60_000; // đã đăng nhập: kiểm lại mỗi 5 phút
const NEGATIVE_TTL_MS = 20_000; // chưa đăng nhập / chưa cài: kiểm lại sau 20 giây để vừa đăng nhập xong là thấy ngay
let probe: Probe | null = null;
let refreshing = false;

/** `agy models` in "id<TAB>Tên" mỗi dòng sau dòng "Fetching…"; chưa đăng nhập thì thoát mã 1 kèm "Please sign in". */
export function parseAntigravityModels(out: string): { id: string; label: string }[] {
  return out.split("\n").map((l) => l.trim()).filter((l) => /^[a-z0-9][a-z0-9._-]*\t/i.test(l)).map((l) => { const [id, ...rest] = l.split("\t"); return { id, label: rest.join(" ").trim() || id }; });
}

function probeSync(): Probe {
  const cmd = antigravityCommand();
  const env = antigravityEnv();
  const opts = { encoding: "utf8" as const, env, windowsHide: true, stdio: ["ignore", "pipe", "ignore"] as ["ignore", "pipe", "ignore"] };
  let version: string | undefined;
  try { version = execFileSync(cmd, ["--version"], { ...opts, timeout: 2_500 }).trim().split("\n").at(-1)?.trim(); }
  catch { return { available: false, loggedIn: false, models: [], checkedAt: Date.now() }; }
  try {
    const models = parseAntigravityModels(execFileSync(cmd, ["models"], { ...opts, timeout: 12_000 }));
    return { available: true, version, loggedIn: models.length > 0, models, checkedAt: Date.now() };
  } catch {
    return { available: true, version, loggedIn: false, models: [], checkedAt: Date.now() };
  }
}

/** Lần đầu kiểm ngay (chặn tối đa vài giây); các lần sau trả kết quả đã nhớ và làm mới ở nền để không chặn máy chủ. */
function currentProbe(): Probe {
  if (!probe) { probe = probeSync(); return probe; }
  const ttl = probe.loggedIn ? POSITIVE_TTL_MS : NEGATIVE_TTL_MS;
  if (Date.now() - probe.checkedAt > ttl && !refreshing) {
    refreshing = true;
    setImmediate(() => { try { probe = probeSync(); } finally { refreshing = false; } });
  }
  return probe;
}

/** Sau mỗi lượt chạy thật: lượt thành công hoặc lỗi đăng nhập cập nhật ngay trạng thái đã nhớ. */
export function noteAntigravityAuth(loggedIn: boolean) {
  if (probe?.available) probe = { ...probe, loggedIn, checkedAt: Date.now() };
}

export function antigravityLoggedIn(): { loggedIn: boolean; authMode?: "api_key" | "oauth"; detail?: string } {
  const apiKey = process.env.ANTIGRAVITY_API_KEY?.trim();
  if (apiKey) return { loggedIn: true, authMode: "api_key", detail: `API Key (${apiKey.slice(0, 6)}…)` };
  if (currentProbe().loggedIn) return { loggedIn: true, authMode: "oauth", detail: "Tài khoản Google (Antigravity)" };
  return { loggedIn: false };
}

export function antigravityInfo() {
  const p = currentProbe();
  const auth = antigravityLoggedIn();
  const loggedIn = p.available ? auth.loggedIn : false;
  return {
    available: p.available,
    version: p.version,
    checkedAt: p.checkedAt,
    loggedIn,
    authMode: auth.authMode ?? null,
    authMethod: auth.authMode ?? null,
    authDetail: auth.detail ?? null,
    authError: !p.available ? "Chưa cài Antigravity CLI (brew install --cask antigravity-cli)" : !loggedIn ? ANTIGRAVITY_LOGIN_HINT : undefined,
  };
}

/** Danh sách model của UI: mặc định + model thật của tài khoản (nếu đã đăng nhập) hoặc danh sách đã kiểm chứng. */
export function antigravityModelCatalog(): { id: string; label: string; note: string }[] {
  const live = probe?.loggedIn ? probe.models : [];
  if (!live.length) return [...ANTIGRAVITY_MODELS];
  const known = new Map<string, string>(ANTIGRAVITY_MODELS.map((m) => [m.id, m.note]));
  return [ANTIGRAVITY_MODELS[0], ...live.map((m) => ({ id: m.id, label: m.label, note: known.get(m.id) ?? "Model của tài khoản Antigravity" }))];
}
/** Chỉ dùng cho test. */
export const resetAntigravityInfoCache = () => { probe = null; refreshing = false; };

export type AntigravityRunOptions = {
  prompt: string;
  system: string;
  model: string;
  jsonSchema?: object;
  timeoutMs?: number;
  signal?: AbortSignal;
  onStep?: (step: { at: string; kind: "tool" | "text"; text: string; id?: string; ok?: boolean }) => void;
};

function extractJsonObject(raw: string): unknown {
  const trimmed = raw.trim().replace(/^```(?:json)?\s*/i, "").replace(/\s*```$/, "").trim();
  try { return JSON.parse(trimmed); } catch { /* tiếp */ }
  const first = trimmed.indexOf("{");
  const last = trimmed.lastIndexOf("}");
  if (first >= 0 && last > first) {
    try { return JSON.parse(trimmed.slice(first, last + 1)); } catch { /* bỏ */ }
  }
  return null;
}

/** Đọc đầu ra `--output-format json` của agy. `error` có giá trị khi CLI báo lỗi; `text` là câu trả lời. */
export function parseAntigravityOutput(stdout: string): { text: string; error?: string; usage: { input: number; output: number; cached: number } } {
  const usage = { input: 0, output: 0, cached: 0 };
  const raw = stdout.trim();
  let parsed: any;
  try { parsed = JSON.parse(raw); } catch { return { text: raw, usage }; } // CLI đổi định dạng / in chữ thường: coi cả đầu ra là câu trả lời
  usage.input = Number(parsed?.usage?.input_tokens) || 0;
  usage.output = (Number(parsed?.usage?.output_tokens) || 0) + (Number(parsed?.usage?.thinking_tokens) || 0);
  usage.cached = Number(parsed?.usage?.cache_read_tokens) || 0;
  const failed = String(parsed?.status ?? "").toUpperCase() === "ERROR" || String(parsed?.finished_reason ?? "") === "error";
  const text = typeof parsed?.response === "string" ? parsed.response.trim() : "";
  const error = failed || (parsed?.error && !text) ? String(parsed?.error || "Antigravity CLI báo lỗi") : undefined;
  return { text, error, usage };
}

/** Cửa sổ lệnh Windows giới hạn ~32K ký tự: prompt dài thì ghi ra tệp trong thư mục tạm và nhờ agent đọc. */
const ARG_LIMIT = process.platform === "win32" ? 20_000 : 400_000;

export async function runAntigravityAgent(opts: AntigravityRunOptions): Promise<AgentRunResult & { text: string }> {
  if (opts.signal?.aborted) throw new AppError("CANCELLED", "Đã dừng lượt gọi AI", 409);
  const base = join(tmpdir(), "taki-antigravity-runs");
  mkdirSync(base, { recursive: true });
  const work = mkdtempSync(join(base, "run-"));
  try {
    const schemaInstruction = opts.jsonSchema
      ? `\n\nĐỊNH DẠNG ĐẦU RA BẮT BUỘC: Chỉ trả về DUY NHẤT một đối tượng JSON hợp lệ khớp JSON Schema sau (không markdown, không giải thích thêm):\n${JSON.stringify(opts.jsonSchema)}`
      : "";
    const fullPrompt = `${opts.system ? `[HƯỚNG DẪN HỆ THỐNG]\n${opts.system}\n\n` : ""}[YÊU CẦU]\n${opts.prompt}${schemaInstruction}`;
    let promptArg = fullPrompt;
    if (fullPrompt.length > ARG_LIMIT) {
      writeFileSync(join(work, "prompt.md"), fullPrompt, "utf8");
      promptArg = "Đọc tệp prompt.md trong thư mục hiện tại và thực hiện đúng mọi yêu cầu trong đó. Chỉ trả về kết quả cuối cùng theo đúng định dạng tệp yêu cầu, không giải thích thêm.";
    }
    const model = opts.model && opts.model !== "default" ? opts.model : "";
    const args = ["-p", promptArg, "--output-format", "json", "--mode", "plan", ...(model ? ["--model", model] : [])];
    const start = Date.now();
    return await new Promise((done, reject) => {
      const child = spawn(antigravityCommand(), args, { cwd: work, env: antigravityEnv(), windowsHide: true, stdio: ["ignore", "pipe", "pipe"] });
      let out = "";
      let err = "";
      let stopped = false;
      const cancel = () => { stopped = true; stopAntigravity(child); };
      const timer = setTimeout(cancel, opts.timeoutMs ?? 240_000);
      opts.signal?.addEventListener("abort", cancel, { once: true });
      child.stdout.on("data", (d) => { out += d; });
      child.stderr.on("data", (d) => { err = (err + d).slice(-16_000); });
      const clean = () => { clearTimeout(timer); opts.signal?.removeEventListener("abort", cancel); };
      child.once("error", () => { clean(); reject(new AppError("ANTIGRAVITY_MISSING", "Không chạy được Antigravity CLI. Cài bằng `brew install --cask antigravity-cli` hoặc kiểm tra ANTIGRAVITY_CLI_PATH.", 503)); });
      child.once("close", (code) => {
        clean();
        if (stopped) return reject(new AppError(opts.signal?.aborted ? "CANCELLED" : "ANTIGRAVITY_TIMEOUT", opts.signal?.aborted ? "Đã dừng lượt gọi AI" : "Antigravity phản hồi quá thời gian cho phép", opts.signal?.aborted ? 409 : 504));
        const parsed = parseAntigravityOutput(out);
        if (code !== 0 || parsed.error || !parsed.text) {
          const rawErr = `${parsed.error ?? ""}\n${err}`.trim();
          if (/authentication|sign in|log in|đăng nhập/i.test(rawErr)) { noteAntigravityAuth(false); return reject(new AppError("ANTIGRAVITY_AUTH", ANTIGRAVITY_LOGIN_HINT, 401)); }
          return reject(new AppError("ANTIGRAVITY_FAILED", `Antigravity CLI lỗi: ${rawErr.slice(0, 280) || "Không có phản hồi"}`, 502));
        }
        noteAntigravityAuth(true);
        opts.onStep?.({ at: new Date().toISOString(), kind: "text", text: parsed.text });
        const structured = opts.jsonSchema ? extractJsonObject(parsed.text) : parsed.text;
        done({ text: parsed.text, structured, model: model || "antigravity-default", usage: parsed.usage, costMicros: 0, durationMs: Date.now() - start, turns: 1, denials: [] });
      });
    });
  } finally {
    rmSync(work, { recursive: true, force: true });
  }
}

export const runAntigravityCli = (opts: AntigravityRunOptions): Promise<CliResult> => runAntigravityAgent(opts);
