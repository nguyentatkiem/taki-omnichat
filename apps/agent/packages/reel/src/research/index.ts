import path from 'node:path';
import type { Research } from '../schema.ts';
import { log, pool, today, writeJson } from '../util.ts';
import { pageAssets, readmeAssets } from './assets.ts';
import { getRepo, parseRepoRef, type TrendingRepo, trending } from './github.ts';

/** Nghiên cứu 1 repo: thông tin + README + ảnh minh hoạ. */
export async function researchRepo(ref: string, dir: string, extra?: Partial<TrendingRepo>): Promise<Research> {
  const full = parseRepoRef(ref);
  log.step(`Nghiên cứu ${full}`);
  const { info, readme } = await getRepo(full);
  let gained = extra?.gained;
  let period = extra?.period;
  if (gained == null) {
    // có trong trending tuần này không?
    const t = await trending('weekly').catch(() => [] as TrendingRepo[]);
    const hit = t.find((x) => x.full_name.toLowerCase() === info.full_name.toLowerCase());
    if (hit) {
      gained = hit.gained;
      period = 'weekly';
    }
  }
  if (gained) {
    info.gained = gained;
    info.gained_period = period ?? 'weekly';
  }
  log.info(`★ ${info.stars}${info.gained ? ` (+${info.gained} ${info.gained_period})` : ''} · ${info.language ?? '?'} · ${info.license ?? 'no license'}`);
  const [pages, imgs] = await Promise.all([
    pageAssets(info, dir),
    readme ? readmeAssets(readme, info, dir) : Promise.resolve([]),
  ]);
  const research: Research = {
    kind: 'repo',
    created: today(),
    topic: info.full_name,
    repos: [info],
    assets: [...pages, ...imgs],
  };
  writeJson(path.join(dir, 'research.json'), research);
  log.ok(`${research.assets.length} asset: ${research.assets.map((a) => a.id).join(', ')}`);
  return research;
}

/** Top N repo trending (ít ảnh hơn mỗi repo để video gọn). */
export async function researchTop(list: TrendingRepo[], dir: string): Promise<Research> {
  log.step(`Nghiên cứu ${list.length} repo cho video Top`);
  const parts = await pool(list, 3, async (t, i) => {
    const prefix = `r${i + 1}-`;
    const { info, readme } = await getRepo(t.full_name);
    info.gained = t.gained;
    info.gained_period = t.period;
    info.readme = info.readme.slice(0, 5000);
    const [pages, imgs] = await Promise.all([
      pageAssets(info, dir, prefix, { readme: false, home: false }),
      readme ? readmeAssets(readme, info, dir, prefix, 2) : Promise.resolve([]),
    ]);
    log.info(`${prefix} ${info.full_name} ★${info.stars} +${t.gained}`);
    return { info, assets: [...pages, ...imgs] };
  });
  const research: Research = {
    kind: 'top',
    created: today(),
    topic: `Top ${list.length} GitHub trending`,
    repos: parts.map((p) => p.info),
    assets: parts.flatMap((p) => p.assets),
  };
  writeJson(path.join(dir, 'research.json'), research);
  log.ok(`${research.assets.length} asset`);
  return research;
}

/** Video không gắn repo (gói câu lệnh, mẹo): chỉ có chủ đề + ghi chú. */
export function researchTopic(topic: string, dir: string, notes?: string): Research {
  const research: Research = { kind: 'topic', created: today(), topic, repos: [], assets: [], notes };
  writeJson(path.join(dir, 'research.json'), research);
  return research;
}
