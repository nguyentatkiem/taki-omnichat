/**
 * skills.ts — đọc DNA + skill cho bộ AI chat khách, THẲNG từ thư mục skill (assets/claude/skills/<tên>/SKILL.md
 * + references/*). Không qua DB của Agentic AI: bộ AI là process riêng, không mở SQLite của hệ thống nội bộ.
 *
 * Nội dung đọc một lần rồi giữ trong bộ nhớ: phần này nằm trong phần prompt được CACHE, phải giống từng byte giữa
 * các lượt (thứ tự tệp cố định, xuống dòng LF). Sửa skill → khởi động lại bộ AI.
 */
import { existsSync, readdirSync, readFileSync, statSync } from "node:fs";
import { join, relative } from "node:path";
import { fileURLToPath } from "node:url";

export const DEFAULT_SKILLS_DIR = process.env.OMNICHAT_SKILLS_DIR ?? fileURLToPath(new URL("../../../assets/claude/skills/", import.meta.url));
export const DNA_SKILL = "taki-dna";
/** Trần ký tự mỗi skill (gồm tài liệu kèm) — giữ chi phí cache trong tầm. */
export const MAX_SKILL_CHARS = 50_000;

export interface LoadedSkill {
  name: string;
  text: string;
  chars: number;
  truncated: boolean;
}

const lf = (s: string) => s.replace(/\r\n?/g, "\n");

export function stripFrontmatter(text: string): string {
  const t = lf(text);
  const m = t.match(/^---\n[\s\S]*?\n---(?:\n|$)/);
  return (m ? t.slice(m[0].length) : t).trim();
}

export class SkillLibrary {
  private readonly cache = new Map<string, LoadedSkill | null>();
  constructor(private readonly dir = DEFAULT_SKILLS_DIR, private readonly maxChars = MAX_SKILL_CHARS) {}

  get(name: string): LoadedSkill | null {
    if (this.cache.has(name)) return this.cache.get(name)!;
    const v = this.read(name);
    this.cache.set(name, v);
    return v;
  }

  private read(name: string): LoadedSkill | null {
    if (!/^[a-z0-9][a-z0-9-]{0,80}$/.test(name)) return null;
    const dir = join(this.dir, name);
    const file = join(dir, "SKILL.md");
    if (!existsSync(file)) return null;
    const parts = [`# Tài liệu: ${name}\n\n${stripFrontmatter(readFileSync(file, "utf8"))}`];
    const refs: string[] = [];
    const walk = (d: string) => {
      for (const f of readdirSync(d).sort()) {
        const p = join(d, f);
        if (statSync(p).isDirectory()) { if (!/^(node_modules|__pycache__|\..+)$/.test(f)) walk(p); }
        else if (p !== file && /\.(md|txt)$/i.test(f)) refs.push(p);
      }
    };
    walk(dir);
    for (const p of refs) parts.push(`## ${name} / ${relative(dir, p).replace(/\\/g, "/")}\n\n${lf(readFileSync(p, "utf8")).trim()}`);
    let text = parts.join("\n\n");
    const truncated = text.length > this.maxChars;
    if (truncated) text = `${text.slice(0, this.maxChars)}\n\n[…đã cắt bớt]`;
    return { name, text, chars: text.length, truncated };
  }
}
