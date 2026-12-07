import { normWord } from '../util.ts';

/**
 * Lời đọc trong script.json có 2 cú pháp phụ:
 *   [2]                 → mốc: ý/dòng thứ 2 của cảnh hiện ra đúng lúc đọc tới đây
 *   {Hiển thị|cách đọc} → phụ đề hiện "Hiển thị", TTS đọc "cách đọc"
 * Ngoài ra lexicon.json áp cho từng từ (vd "GitHub" → "Gít-hắp").
 */
export type Token = { display: string; spoken: string[] };
export type ParsedNarration = { tokens: Token[]; spokenText: string; cueTokens: Map<number, number> };

// [n] | {hiển thị|cách đọc}<dấu câu dính liền> | từ thường
const RE = /\[(\d+)\]|\{([^|{}]+)\|([^{}]+)\}([^\s[{\p{L}\p{N}]*)|(\S+)/gu;

export function parseNarration(src: string, lexicon: Record<string, string> = {}): ParsedNarration {
  const lex = new Map(Object.entries(lexicon).map(([k, v]) => [normWord(k), v]));
  const tokens: Token[] = [];
  const cueTokens = new Map<number, number>();
  const pending: number[] = [];
  for (const m of src.matchAll(RE)) {
    if (m[1]) {
      pending.push(parseInt(m[1], 10));
      continue;
    }
    let tok: Token;
    if (m[2]) {
      // dấu câu ngay sau "}" (vd "{Browser Use|Brao-xơ Diu},") gắn vào cụm, không thành 1 "từ" riêng trên phụ đề
      const tail = m[4] ?? '';
      const spoken = m[3].trim().split(/\s+/);
      spoken[spoken.length - 1] += tail;
      tok = { display: m[2].trim() + tail, spoken };
    } else {
      const w = m[5];
      // dấu câu đứng riêng (vd "từ , từ") → gắn vào từ trước
      if (!/[\p{L}\p{N}]/u.test(w) && tokens.length && !pending.length) {
        const prev = tokens[tokens.length - 1];
        prev.display += w;
        prev.spoken[prev.spoken.length - 1] += w;
        continue;
      }
      // tách dấu câu đầu/cuối để tra lexicon, rồi gắn lại
      const mm = w.match(/^([^\p{L}\p{N}]*)(.*?)([^\p{L}\p{N}]*)$/u)!;
      const hit = lex.get(normWord(mm[2]));
      tok = { display: w, spoken: hit ? `${mm[1]}${hit}${mm[3]}`.split(/\s+/) : [w] };
    }
    for (const c of pending.splice(0)) cueTokens.set(c, tokens.length);
    tokens.push(tok);
  }
  // mốc ở cuối câu (không còn từ phía sau) → gắn vào từ cuối
  for (const c of pending) cueTokens.set(c, Math.max(0, tokens.length - 1));
  return { tokens, spokenText: tokens.map((t) => t.spoken.join(' ')).join(' '), cueTokens };
}

export type TtsWord = { text: string; start: number; end: number };
export type TimedToken = { display: string; start: number; end: number };

/**
 * Ghép mốc thời gian TTS (theo chữ đã đọc) về từng token hiển thị.
 * So khớp theo chuỗi ký tự đã chuẩn hoá nên chịu được việc TTS tách/gộp từ khác cách mình tách.
 */
export function alignTokens(tokens: Token[], tts: TtsWord[]): TimedToken[] {
  // chuỗi ký tự của phần đọc + chỉ số token cho từng ký tự
  let S = '';
  const owner: number[] = [];
  tokens.forEach((t, i) => {
    const n = t.spoken.map(normWord).join('');
    S += n;
    for (let k = 0; k < n.length; k++) owner.push(i);
  });
  const start = new Array<number>(tokens.length).fill(NaN);
  const end = new Array<number>(tokens.length).fill(NaN);
  let ptr = 0;
  for (const w of tts) {
    const n = normWord(w.text);
    if (!n) continue;
    let q = S.indexOf(n, ptr);
    if (q < 0 || q - ptr > 40) {
      // thử khớp phần đầu (TTS đôi khi gộp/tách khác)
      const head = n.slice(0, Math.max(2, Math.ceil(n.length / 2)));
      q = S.indexOf(head, ptr);
      if (q < 0 || q - ptr > 40) continue;
    }
    const qEnd = Math.min(S.length, q + n.length);
    for (let k = q; k < qEnd; k++) {
      const i = owner[k];
      if (Number.isNaN(start[i]) || w.start < start[i]) start[i] = w.start;
      if (Number.isNaN(end[i]) || w.end > end[i]) end[i] = w.end;
    }
    ptr = qEnd;
  }
  // nội suy token không khớp được
  const out: TimedToken[] = tokens.map((t, i) => ({ display: t.display, start: start[i], end: end[i] }));
  for (let i = 0; i < out.length; i++) {
    if (!Number.isNaN(out[i].start)) continue;
    let a = i - 1;
    while (a >= 0 && Number.isNaN(out[a].start)) a--;
    let b = i + 1;
    while (b < out.length && Number.isNaN(out[b].start)) b++;
    const t0 = a >= 0 ? out[a].end : 0;
    const t1 = b < out.length ? out[b].start : (tts.at(-1)?.end ?? t0 + 0.4 * (b - a));
    const span = Math.max(0.05, t1 - t0);
    const k = b - a; // số khe
    out[i].start = t0 + (span * (i - a - 1 + 0.1)) / (k - 1 || 1);
    out[i].end = t0 + (span * (i - a)) / (k - 1 || 1);
  }
  for (const t of out) if (t.end < t.start) t.end = t.start + 0.05;
  return out;
}
