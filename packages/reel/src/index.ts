/** @dotaka/reel — bộ máy dựng reel 9:16 (repo GitHub / tool AI / gói câu lệnh), dùng qua lệnh taki-reel của Edit video AI. */
export { PATHS as REEL_PATHS, loadBrand as loadReelBrand } from './config.ts';
export { discover as discoverRepos, type Candidate as RepoCandidate } from './discover.ts';
export { parseRepoRef } from './research/github.ts';
export { lintScript, ScriptSchema, type Script as ReelScript } from './schema.ts';
/** File chạy lệnh taki-reel (bọc trong data/bin bởi ensureVideoBins). */
export const REEL_BIN = new URL('../bin/taki-reel.mjs', import.meta.url).pathname;
