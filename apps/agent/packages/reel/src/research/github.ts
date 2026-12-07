import type { RepoInfo } from '../schema.ts';
import { fetchWithTimeout, run } from '../util.ts';

let token: string | null | undefined;
async function ghToken(): Promise<string | null> {
  if (token !== undefined) return token;
  token = process.env.GITHUB_TOKEN || process.env.GH_TOKEN || null;
  if (!token) {
    const r = await run('gh', ['auth', 'token']).catch(() => null);
    token = r && r.code === 0 ? r.stdout.trim() || null : null;
  }
  return token;
}

export async function gh<T = unknown>(apiPath: string, accept = 'application/vnd.github+json'): Promise<T> {
  const t = await ghToken();
  const res = await fetchWithTimeout(`https://api.github.com${apiPath}`, {
    headers: {
      Accept: accept,
      'X-GitHub-Api-Version': '2022-11-28',
      'User-Agent': 'taki-reel',
      ...(t ? { Authorization: `Bearer ${t}` } : {}),
    },
  });
  if (!res.ok) throw new Error(`GitHub API ${apiPath} → HTTP ${res.status}: ${(await res.text()).slice(0, 200)}`);
  return (accept.includes('raw') ? await res.text() : await res.json()) as T;
}

/** "https://github.com/a/b/tree/main" | "a/b" → "a/b" */
export function parseRepoRef(ref: string): string {
  const m = ref.trim().match(/(?:github\.com\/)?([\w.-]+)\/([\w.-]+?)(?:\.git)?(?:[/#?].*)?$/i);
  if (!m) throw new Error(`Không hiểu repo "${ref}" — dùng dạng owner/repo hoặc link GitHub.`);
  return `${m[1]}/${m[2]}`;
}

type ApiRepo = {
  full_name: string; name: string; owner: { login: string }; html_url: string; description: string | null;
  homepage: string | null; stargazers_count: number; forks_count: number; language: string | null;
  license: { spdx_id: string } | null; topics?: string[]; created_at: string; pushed_at: string; default_branch: string;
  archived: boolean; fork: boolean;
};

export type ReadmeFile = { text: string; path: string; branch: string };

export async function getRepo(full: string): Promise<{ info: RepoInfo; readme: ReadmeFile | null; branch: string }> {
  const r = await gh<ApiRepo>(`/repos/${full}`);
  let readme: ReadmeFile | null = null;
  try {
    const j = await gh<{ content: string; encoding: string; path: string }>(`/repos/${r.full_name}/readme`);
    readme = { text: Buffer.from(j.content, 'base64').toString('utf8'), path: j.path, branch: r.default_branch };
  } catch {
    /* repo không có README */
  }
  const info: RepoInfo = {
    full_name: r.full_name,
    owner: r.owner.login,
    name: r.name,
    url: r.html_url,
    description: r.description ?? '',
    homepage: r.homepage || null,
    stars: r.stargazers_count,
    forks: r.forks_count,
    language: r.language,
    license: r.license?.spdx_id ?? null,
    topics: r.topics ?? [],
    created_at: r.created_at,
    pushed_at: r.pushed_at,
    readme: readme ? cleanReadme(readme.text) : '',
  };
  return { info, readme, branch: r.default_branch };
}

/** Bỏ badge, HTML rườm rà; giữ nội dung chữ để LLM đọc (tối đa ~14k ký tự). */
export function cleanReadme(md: string, max = 14000): string {
  const s = md
    .replace(/<!--[\s\S]*?-->/g, '')
    .replace(/\[!\[[^\]]*\]\([^)]*\)\]\([^)]*\)/g, '') // badge có link
    .replace(/!\[[^\]]*\]\([^)]*(shields\.io|badge|badgen)[^)]*\)/gi, '')
    .replace(/<img[^>]*>/gi, '[ảnh]')
    .replace(/<\/?(p|div|a|picture|source|br|span|sup|sub|b|strong|em|h\d|details|summary|table|tr|td|th|tbody|thead|center|kbd)[^>]*>/gi, ' ')
    .replace(/[ \t]+\n/g, '\n')
    .replace(/\n{3,}/g, '\n\n')
    .trim();
  return s.length > max ? `${s.slice(0, max)}\n…(cắt bớt)` : s;
}

export type TrendingRepo = { full_name: string; description: string; language: string | null; stars: number; gained: number; period: 'daily' | 'weekly' | 'monthly' };

const num = (s: string | undefined) => parseInt((s || '0').replace(/[^\d]/g, ''), 10) || 0;

/** Trang github.com/trending (không có API chính thức). */
export async function trending(since: 'daily' | 'weekly' | 'monthly' = 'weekly', language = ''): Promise<TrendingRepo[]> {
  const url = `https://github.com/trending${language ? `/${encodeURIComponent(language)}` : ''}?since=${since}`;
  const res = await fetchWithTimeout(url, { headers: { 'User-Agent': 'Mozilla/5.0 taki-reel', 'Accept-Language': 'en-US' } });
  if (!res.ok) throw new Error(`Trending HTTP ${res.status}`);
  return parseTrending(await res.text(), since);
}

const text = (html: string | undefined) =>
  (html ?? '')
    .replace(/<[^>]+>/g, ' ')
    .replace(/&amp;/g, '&')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&#39;|&#x27;/g, "'")
    .replace(/\s+/g, ' ')
    .trim();

/** Đọc bảng Trending từ HTML (mỗi repo một <article class="Box-row">). */
export function parseTrending(html: string, since: TrendingRepo['period']): TrendingRepo[] {
  const blocks = html.split(/<article\b[^>]*class="[^"]*Box-row[^"]*"[^>]*>/).slice(1).map((b) => b.split('</article>')[0]);
  return blocks.flatMap((a) => {
    const href = a.match(/<h2\b[\s\S]*?<a\b[^>]*href="([^"]+)"/)?.[1] ?? '';
    const full = href.replace(/^\//, '').trim();
    if (!/^[\w.-]+\/[\w.-]+$/.test(full)) return [];
    return [{
      full_name: full,
      description: text(a.match(/<p\b[^>]*>([\s\S]*?)<\/p>/)?.[1]),
      language: text(a.match(/itemprop="programmingLanguage"[^>]*>([\s\S]*?)</)?.[1]) || null,
      stars: num(text(a.match(/href="\/[^"]+\/stargazers"[^>]*>([\s\S]*?)<\/a>/)?.[1])),
      gained: num(text(a.match(/class="[^"]*float-sm-right[^"]*"[^>]*>([\s\S]*?)<\/span>/)?.[1])),
      period: since,
    }];
  });
}

/** Dự phòng khi trang trending đổi giao diện: repo mới tạo, nhiều sao. */
export async function searchNewHot(days = 30, minStars = 300): Promise<TrendingRepo[]> {
  const d = new Date(Date.now() - days * 86400000).toISOString().slice(0, 10);
  const j = await gh<{ items: ApiRepo[] }>(`/search/repositories?q=${encodeURIComponent(`created:>${d} stars:>${minStars}`)}&sort=stars&order=desc&per_page=30`);
  return j.items.map((r) => ({ full_name: r.full_name, description: r.description ?? '', language: r.language, stars: r.stargazers_count, gained: 0, period: 'monthly' as const }));
}
