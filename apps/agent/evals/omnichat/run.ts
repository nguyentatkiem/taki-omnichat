/**
 * Bộ eval đa kênh của bộ AI chat khách (GĐ3 bước 12, ADR 0014). Chạy:  pnpm eval:omnichat [tuỳ chọn]
 *
 *   --fake            model GIẢ (không tốn tiền, không cần key) — chỉ để kiểm khung chạy; kết quả KHÔNG bao giờ được ghi
 *   --no-judge        chỉ chấm quyết định (không gọi model chấm câu trả lời)
 *   --only a,b        chỉ chạy các tình huống này        --channel webchat|messenger|instagram|zalo_personal
 *   --no-history      bỏ tình huống lịch sử đã ẩn danh (data/omnichat-eval/cases/)
 *   --history-dir <thư mục>   đọc tình huống lịch sử từ thư mục khác (mặc định data/omnichat-eval/cases/)
 *   --max-usd 5       trần chi tiêu cả lần chạy (mặc định 5 USD) — hết trần thì dừng, kết quả "chưa đủ"
 *   --report --org <orgId>   gửi kết quả CHÍNH THỨC cho ZL CRM (trang Cài đặt AI) qua route nội bộ POST /api/internal/agent/evals
 *
 * Cần TAKI_CLAUDE_API_KEY (trừ --fake). Không chạm ZL CRM thật khi chạy tình huống (ZL CRM giả trong bộ nhớ), không gửi gì cho ai.
 * Kết quả chi tiết: data/omnichat-eval/results/ (không vào git — có thể chứa đoạn chat lịch sử đã ẩn danh).
 * Kết quả chính thức đạt ≥ 85% → ghi evals/omnichat/eval-lock.json (dấu vân tay prompt + model). Test sẽ báo lỗi khi prompt /
 * model / skill đổi mà chưa chạy lại eval.
 */
import { mkdirSync, writeFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { ClaudeChatApi, CLAUDE_API_KEY_ENV } from "@dotaka/llm-gateway/claude-api";
import { createFakeMessagesClient, SkillLibrary } from "@dotaka/omnichat";
import { EVAL_CHANNELS, loadCases } from "./cases.ts";
import { crmReport, loadKb, officialBlockers, runSuite, type SuiteReport } from "./harness.ts";
import { createFakeJudgeClient, DEFAULT_JUDGE_MODEL } from "./judge.ts";
import { LOCK_FILE, writeLock } from "./lock.ts";

const RESULTS_DIR = fileURLToPath(new URL("../../data/omnichat-eval/results/", import.meta.url));

function arg(name: string): string | undefined {
  const i = process.argv.indexOf(name);
  return i >= 0 ? process.argv[i + 1] : undefined;
}
const flag = (name: string) => process.argv.includes(name);
function fail(msg: string, code = 2): never {
  console.error(`❌ ${msg}`);
  process.exit(code);
}

const fake = flag("--fake");
const useJudge = !flag("--no-judge");
const maxUsd = Number(arg("--max-usd") ?? 5);
if (!Number.isFinite(maxUsd) || maxUsd <= 0 || maxUsd > 50) fail("--max-usd phải từ 0 đến 50");
const only = arg("--only")?.split(",").map((s) => s.trim()).filter(Boolean);
const channel = arg("--channel");
if (channel && !(EVAL_CHANNELS as readonly string[]).includes(channel)) fail(`--channel phải là ${EVAL_CHANNELS.join(" | ")}`);
const report = flag("--report");
const org = arg("--org");
if (report && !org) fail("--report cần --org <orgId của tổ chức trên ZL CRM>");

const historyDir = arg("--history-dir");
let cases = loadCases(flag("--no-history") ? { privateDir: null } : historyDir ? { privateDir: historyDir } : {});
if (only) {
  const missing = only.filter((id) => !cases.some((c) => c.id === id));
  if (missing.length) fail(`không có tình huống: ${missing.join(", ")}`);
  cases = cases.filter((c) => only.includes(c.id));
}
if (channel) cases = cases.filter((c) => c.channel === channel);
if (!cases.length) fail("không còn tình huống nào để chạy");

const claude = new ClaudeChatApi(fake ? { client: createFakeMessagesClient() } : {});
if (!claude.ready()) fail(`chưa có ${CLAUDE_API_KEY_ENV} trong apps/agent/.env (hoặc chạy --fake để thử khung chạy)`);
const judgeModel = process.env.OMNICHAT_EVAL_JUDGE_MODEL?.trim() || DEFAULT_JUDGE_MODEL;
const judge = useJudge ? new ClaudeChatApi({ models: { reply: judgeModel }, ...(fake ? { client: createFakeJudgeClient() } : {}) }) : null;

const history = cases.filter((c) => c.source === "lich_su").length;
console.log(`Bộ eval đa kênh — ${cases.length} tình huống (${cases.length - history} dựng tay, ${history} lịch sử ẩn danh) · model ${fake ? "GIẢ" : `${claude.modelFor("router")} / ${claude.modelFor("reply")}`} · chấm câu trả lời: ${judge ? (fake ? "GIẢ" : judgeModel) : "không"} · trần ${maxUsd} USD`);

const r = await runSuite(cases, {
  claude, judge, judgeModel: judge ? judgeModel : null, skills: new SkillLibrary(), kb: loadKb(), maxUsd, fake,
  filtered: !!(only || channel || flag("--no-history")), log: (l) => console.log(l),
});

const pct = (n: number) => `${Math.round(n * 1000) / 10}%`;
console.log("");
console.log(`Kết quả: ${r.passed}/${r.total} đạt = ${pct(r.score)} (ngưỡng ${pct(r.threshold)}) → ${r.ok ? "ĐẠT ✅" : "CHƯA ĐẠT ❌"}`);
console.log(`  Quyết định đạt ${r.decisionPassed}/${r.ran} · câu trả lời được chấm ${r.judged}, đạt ${r.qualityPassed}${r.avgQuality !== null ? `, điểm trung bình ${r.avgQuality}/5` : ""}`);
console.log(`  Theo kênh: ${Object.entries(r.byChannel).map(([k, v]) => `${k} ${v.passed}/${v.total}`).join(" · ")}`);
console.log(`  Chi phí lần chạy: ${r.costUsd.toFixed(4)} USD${r.complete ? "" : " · DỪNG GIỮA CHỪNG (hết trần) — kết quả chưa đủ"}`);
console.log(`  Dấu vân tay: ${r.fingerprint}`);

mkdirSync(RESULTS_DIR, { recursive: true });
const file = `${RESULTS_DIR}${r.ranAt.replace(/[:.]/g, "-")}${r.fake ? "-gia" : ""}.json`;
writeFileSync(file, JSON.stringify(r, null, 2));
console.log(`  Chi tiết: ${file}`);

const blockers = officialBlockers(r);
if (blockers.length) {
  console.log(`  Không phải kết quả chính thức (${blockers.join("; ")}) → không ghi khoá, không gửi ZL CRM.`);
} else {
  if (r.ok) {
    writeLock(r);
    console.log(`  Đã ghi ${fileURLToPath(LOCK_FILE)} (commit tệp này cùng thay đổi prompt / model).`);
  }
  if (report) await sendToCrm(r, org!);
}
process.exit(r.ok ? 0 : 1);

async function sendToCrm(rep: SuiteReport, orgId: string) {
  const base = (process.env.CRM_INTERNAL_URL?.trim() || "http://127.0.0.1:3000").replace(/\/+$/, "");
  const token = process.env.OPC_INTERNAL_TOKEN?.trim();
  if (!token) fail("--report cần OPC_INTERNAL_TOKEN (giống Gateway / ZL CRM)");
  const body = crmReport(rep, orgId);
  const res = await fetch(`${base}/api/internal/agent/evals`, {
    method: "POST", headers: { "x-opc-internal-token": token, "content-type": "application/json" }, body: JSON.stringify(body), signal: AbortSignal.timeout(10_000),
  }).catch((e: Error) => fail(`không gửi được kết quả cho ZL CRM: ${e.message}`, 1));
  if (res.status !== 201) fail(`ZL CRM từ chối kết quả eval (HTTP ${res.status}): ${(await res.text()).slice(0, 200)}`, 1);
  console.log("  Đã gửi kết quả cho ZL CRM (trang Cài đặt AI → Chất lượng AI).");
}
