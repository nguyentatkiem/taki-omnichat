import fs from 'node:fs';
import path from 'node:path';
import { PATHS } from './config.ts';
import { searchNewHot, type TrendingRepo, trending } from './research/github.ts';
import { log, readJson, today, writeJson } from './util.ts';

export type HistoryItem = { id: string; date: string; dir: string; format: string; title?: string };
/** Repo đã làm video (để không làm trùng): data/reel/history.json ở gốc repo TAKI (thư mục data/ không đưa lên git). */
const DATA = path.resolve(PATHS.pkg, '..', '..', 'data', 'reel');
const HIST = path.join(DATA, 'history.json');

export function loadHistory(): HistoryItem[] {
  return fs.existsSync(HIST) ? readJson<HistoryItem[]>(HIST) : [];
}
export function addHistory(item: HistoryItem) {
  const h = loadHistory().filter((x) => !(x.id === item.id && x.dir === item.dir));
  h.push(item);
  writeJson(HIST, h);
}
export function usedRecently(id: string, days = 90): boolean {
  const cutoff = Date.now() - days * 86400000;
  return loadHistory().some((x) => x.id.toLowerCase() === id.toLowerCase() && new Date(x.date).getTime() >= cutoff);
}

/** Từ khoá hợp với khán giả "tool AI / làm việc nhanh hơn". */
const HOT = /\b(ai|llm|agent|agents|agentic|gpt|claude|gemini|openai|anthropic|mcp|rag|prompt|chat|copilot|cursor|codex|vibe|automation|automate|workflow|no-?code|browser|scrap|video|image|voice|tts|speech|transcri|ocr|pdf|notion|obsidian|note|productivity|memory|skill|skills|design|ui|deepseek|qwen|ollama|local|self-host|assistant|bot|generat)/i;
const MEH = /\b(awesome|interview|leetcode|course|tutorial|roadmap|cheat-?sheet|homework|dotfiles|config|wallpaper|crack|keygen|cheat|proxy|vpn|airdrop|crypto|blockchain|web3|nft|trading)\b/i;

export type Candidate = TrendingRepo & { score: number; used: boolean; why: string };

export async function discover(opts: { since?: 'daily' | 'weekly' | 'monthly'; limit?: number; lang?: string } = {}): Promise<Candidate[]> {
  const since = opts.since ?? 'weekly';
  let list: TrendingRepo[] = [];
  try {
    list = await trending(since, opts.lang ?? '');
  } catch (e) {
    log.warn(`Không đọc được GitHub Trending (${(e as Error).message}) → dùng tìm kiếm repo mới nhiều sao.`);
  }
  if (list.length < 5) list = [...list, ...(await searchNewHot(30))];
  const seen = new Set<string>();
  const cands: Candidate[] = [];
  for (const r of list) {
    const key = r.full_name.toLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);
    const text = `${r.full_name} ${r.description}`;
    const hot = HOT.test(text);
    const meh = MEH.test(text);
    // ưu tiên sao tăng; nhân hệ số độ hợp chủ đề; repo mô tả toàn chữ Trung giảm nhẹ (khó nghiên cứu)
    const cjk = /[一-鿿]/.test(r.description) && !/[a-z]{4}/i.test(r.description) ? 0.6 : 1;
    const base = r.gained || r.stars / 20;
    const score = Math.round(base * (hot ? 1.8 : 1) * (meh ? 0.35 : 1) * cjk);
    cands.push({ ...r, score, used: usedRecently(r.full_name), why: [hot && 'hợp chủ đề AI/tool', meh && 'chủ đề kém hợp', cjk < 1 && 'mô tả tiếng Trung'].filter(Boolean).join(', ') });
  }
  cands.sort((a, b) => Number(a.used) - Number(b.used) || b.score - a.score);
  const out = cands.slice(0, opts.limit ?? 25);
  writeJson(path.join(DATA, 'candidates.json'), { date: today(), since, candidates: out });
  return out;
}
