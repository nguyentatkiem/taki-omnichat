/**
 * lock.ts — "khoá eval" (GĐ3 bước 12): lần eval CHÍNH THỨC gần nhất đạt ≥ 85% ghi dấu vân tay của prompt + model + skill
 * vào evals/omnichat/eval-lock.json (có trong git). Test lock.test.ts so dấu hiện tại với khoá: đổi prompt / model / skill
 * mà chưa chạy lại eval → test đỏ. Thực hiện luật "mọi lần đổi prompt hoặc model phải chạy eval trước" của kế hoạch.
 */
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { z } from "zod";
import type { SuiteReport } from "./harness.ts";

export const LOCK_FILE = new URL("./eval-lock.json", import.meta.url);

export const lockSchema = z.object({
  fingerprint: z.string().regex(/^[0-9a-f]{16}$/),
  score: z.number().min(0).max(1),
  passed: z.number().int().nonnegative(),
  total: z.number().int().positive(),
  ranAt: z.string(),
  models: z.object({ router: z.string(), reply: z.string(), judge: z.string().nullable() }),
  withHistory: z.boolean(),
});
export type EvalLock = z.infer<typeof lockSchema>;

export function readLock(file: URL = LOCK_FILE): EvalLock | null {
  if (!existsSync(file)) return null;
  return lockSchema.parse(JSON.parse(readFileSync(file, "utf8")));
}

export function writeLock(r: SuiteReport, file: URL = LOCK_FILE): EvalLock {
  const lock: EvalLock = {
    fingerprint: r.fingerprint, score: r.score, passed: r.passed, total: r.total, ranAt: r.ranAt, models: r.models, withHistory: r.withHistory,
  };
  writeFileSync(file, `${JSON.stringify(lock, null, 2)}\n`);
  return lock;
}
