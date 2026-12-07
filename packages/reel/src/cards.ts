import fs from 'node:fs';
import path from 'node:path';
import { type Brand, VIDEO } from './config.ts';
import { captureStills } from './render/capture.ts';
import { compose } from './render/compose.ts';
import { cueCount, type Research, type Scene, type SceneTiming, type Script, type Timeline } from './schema.ts';
import { ensureDir, fmtNum, log } from './util.ts';

/**
 * Skill 3 — "tạo hình ảnh": mỗi cảnh thành 1 ảnh PNG 1080×1920 (trạng thái cuối, đủ chữ).
 * Có script.json → ảnh theo kịch bản; chưa có → bộ thẻ mặc định từ dữ liệu repo (tên, mô tả, số sao, ảnh chụp).
 */
export function autoCardScript(r: Research): Script {
  const repo = r.repos[0];
  if (!repo) throw new Error('Chưa có dữ liệu repo — chạy `reel repo <link>` trước, hoặc viết script.json.');
  const scenes: Scene[] = [
    { type: 'hook', kicker: 'GitHub', headline: repo.name, highlight: null, narration: '.' } as Scene,
    { type: 'repo', tagline: repo.description || repo.full_name, narration: '.' } as Scene,
  ];
  if (repo.gained) {
    scenes.push({ type: 'stat', value: `+${fmtNum(repo.gained)}`, label: repo.gained_period === 'daily' ? 'sao hôm nay' : 'sao tuần này', sub: `Tổng ${fmtNum(repo.stars)} sao trên GitHub`, icon: 'trending-up', narration: '.' } as Scene);
  }
  for (const id of ['img1', 'img2', 'home', 'page']) {
    if (r.assets.some((a) => a.id === id)) scenes.push({ type: 'image', asset: id, narration: '.' } as Scene);
  }
  return { format: 'repo', topic: repo.full_name, title: repo.full_name, caption: '', hashtags: [], presenter: false, scenes } as Script;
}

function stillCues(sc: Scene, start: number): number[] {
  const n = cueCount(sc);
  return Array.from({ length: n }, (_, k) => +(start + 0.3 + k * 0.45).toFixed(2));
}

export async function renderCards(dir: string, research: Research, brand: Brand, script?: Script | null): Promise<string[]> {
  const sc: Script = { ...(script ?? autoCardScript(research)), presenter: false };
  const D = 4;
  const scenes: SceneTiming[] = sc.scenes.map((s, i) => ({
    index: i,
    type: s.type,
    start: i * D,
    end: i * D + D,
    speechEnd: i * D + D - 0.5,
    audio: '',
    cues: stillCues(s, i * D),
  }));
  const tl: Timeline = { width: VIDEO.width, height: VIDEO.height, fps: VIDEO.fps, duration: sc.scenes.length * D, scenes, words: [], chunks: [] };
  const html = path.join(dir, 'cards.html');
  fs.writeFileSync(html, await compose(dir, sc, research, tl, brand, { stills: true }));
  const cdir = ensureDir(path.join(dir, 'cards'));
  for (const f of fs.readdirSync(cdir)) if (f.endsWith('.png')) fs.rmSync(path.join(cdir, f));
  const shots = scenes.map((s, i) => ({ t: s.end - 0.15, file: path.join(cdir, `${String(i + 1).padStart(2, '0')}-${s.type}.png`) }));
  const warnings = await captureStills(html, shots);
  for (const w of warnings) log.warn(w);
  fs.rmSync(html, { force: true });
  log.ok(`${shots.length} ảnh thẻ → ${cdir}`);
  return shots.map((s) => s.file);
}
