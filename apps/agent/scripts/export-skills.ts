// Đóng gói skill Phòng Marketing từ ~/.claude vào repo (assets/claude) — chạy sau khi sửa skill: `pnpm skills:export`
// Chỉ chép đúng những skill hệ thống dùng (DNA, luật phòng, skill của từng nhân viên + skill bổ sung),
// để mọi máy cài từ GitHub chạy cùng một bộ playbook.
import { cpSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, statSync } from "node:fs";
import { homedir, tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { DEPT_SKILL, DNA_SKILL, TEAM } from "@dotaka/skills";

const SRC = process.env.SKILLS_SRC ?? join(homedir(), ".claude");
const OUT = resolve("assets/claude");
const MAX_FILE = 5 * 1024 * 1024;

const staffSkills = (file: string) => [...readFileSync(file, "utf8").matchAll(/^- `([a-z0-9-]+)`/gm)].map((m) => m[1]);
const names = new Set<string>([DNA_SKILL, DEPT_SKILL]);
const staff: string[] = [];
for (const m of TEAM) {
  if (m.employee) {
    const f = join(SRC, "agents", `${m.employee}.md`);
    if (existsSync(f)) { staff.push(m.employee); staffSkills(f).forEach((s) => names.add(s)); }
    else console.warn(`! thiếu nhân viên ${m.employee}`);
  }
  (m.extraSkills ?? []).forEach((s) => names.add(s));
}

// Skill chỉ có trong repo (chưa có trong ~/.claude, VD ntk-blog-image) giữ nguyên bản đã đóng gói thay vì bị xoá khi đóng gói lại.
const KEEP = mkdtempSync(join(tmpdir(), "taki-skills-keep-"));
if (existsSync(join(OUT, "skills"))) cpSync(join(OUT, "skills"), KEEP, { recursive: true });
rmSync(OUT, { recursive: true, force: true });
mkdirSync(join(OUT, "skills"), { recursive: true });
mkdirSync(join(OUT, "agents"), { recursive: true });
const missing: string[] = [];
const kept: string[] = [];
for (const n of [...names].sort()) {
  let dir = join(SRC, "skills", n);
  if (!existsSync(join(dir, "SKILL.md"))) {
    dir = join(KEEP, n);
    if (!existsSync(join(dir, "SKILL.md"))) { missing.push(n); continue; }
    kept.push(n);
  }
  cpSync(dir, join(OUT, "skills", n), {
    recursive: true, dereference: true,
    filter: (p) => !/(^|\/)(\.git|node_modules|__pycache__|\.DS_Store)(\/|$)/.test(p) && (statSync(p).isDirectory() || statSync(p).size <= MAX_FILE),
  });
}
for (const e of staff) cpSync(join(SRC, "agents", `${e}.md`), join(OUT, "agents", `${e}.md`));
rmSync(KEEP, { recursive: true, force: true });
console.log(`✓ Đóng gói ${names.size - missing.length} skill + ${staff.length} nhân viên vào assets/claude${kept.length ? ` (giữ bản trong repo: ${kept.join(", ")})` : ""}${missing.length ? ` (thiếu: ${missing.join(", ")})` : ""}`);
