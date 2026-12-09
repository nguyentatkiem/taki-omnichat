/**
 * "Mọi lần đổi prompt hoặc model phải chạy eval trước" (GD3 bước 12): khi đã có eval-lock.json (lần eval chính thức gần nhất
 * đạt ≥ 85%), dấu vân tay hiện tại của prompt / model / skill / tình huống phải trùng khoá. Đổi mà chưa chạy lại
 * `pnpm eval:omnichat` (có key) → test này đỏ.
 */
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { pathToFileURL } from "node:url";
import { describe, expect, it } from "vitest";
import { SkillLibrary } from "../../src/index.ts";
import { EVAL_PASS, fingerprint, type SuiteReport } from "./harness.ts";
import { readLock, writeLock } from "./lock.ts";

const lock = readLock();

describe("khoá eval (eval-lock.json)", () => {
  it.runIf(lock)("prompt / model / skill chưa đổi kể từ lần eval chính thức gần nhất", () => {
    const now = fingerprint(new SkillLibrary(), lock!.models.judge);
    expect(now, "Prompt, model, skill hoặc tình huống eval đã đổi: chạy `pnpm eval:omnichat` (cần TAKI_CLAUDE_API_KEY) rồi commit eval-lock.json mới").toBe(lock!.fingerprint);
    expect(lock!.score).toBeGreaterThanOrEqual(EVAL_PASS);
  });

  it.runIf(!lock)("chưa có khoá — chưa có lần eval chính thức nào (cần TAKI_CLAUDE_API_KEY)", () => {
    expect(lock).toBeNull();
  });

  it("ghi / đọc khoá", () => {
    const file = pathToFileURL(join(mkdtempSync(join(tmpdir(), "omnichat-lock-")), "eval-lock.json"));
    const rep = {
      fingerprint: "0123456789abcdef", score: 0.9, passed: 27, total: 30, ranAt: "2027-01-05T03:00:00.000Z",
      models: { router: "claude-haiku-5-5", reply: "claude-opus-5-5", judge: "claude-opus-5-5" }, withHistory: true,
    } as SuiteReport;
    const w = writeLock(rep, file);
    expect(readLock(file)).toEqual(w);
    expect(w).toEqual({ fingerprint: "0123456789abcdef", score: 0.9, passed: 27, total: 30, ranAt: rep.ranAt, models: rep.models, withHistory: true });
  });
});
