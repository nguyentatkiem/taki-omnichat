import fs from 'node:fs';
import path from 'node:path';
import { type Brand, PATHS } from '../config.ts';
import type { Script, Timeline } from '../schema.ts';
import { log, must } from '../util.ts';
import { TYPE_DUR } from './scenes.ts';

/**
 * Âm thanh của reel: giọng (TTS hoặc clip người dẫn) + nhạc nền + hiệu ứng (SFX).
 * Quy tắc mức / nhịp học từ skill sound-design của EditAtlas (Apache-2.0, chỉ lấy số đo và cách làm, KHÔNG dùng kho âm thanh
 * của họ vì kho đó không có giấy phép): mỗi loại âm có mức đỉnh riêng (impact −6, whoosh −12, riser −14, pop −16, gõ phím −18 dBFS),
 * âm "đập" đặt đỉnh đúng khung hình, riser kết thúc đúng lúc bung ý, video có giọng nói chỉ 1,5–8 hiệu ứng / 10 giây.
 * Mọi hiệu ứng tự tổng hợp bằng ffmpeg (không bản quyền), lưu trong assets/sfx.
 */

export type SfxKind = 'whoosh' | 'pop' | 'hit' | 'riser' | 'ding' | 'type';
/** Mức đỉnh theo vai trò (dBFS, trước khi cả bus SFX được đặt dưới giọng). */
const ROLE_DB: Record<SfxKind, number> = { hit: -6, whoosh: -12, riser: -14, ding: -15, pop: -16, type: -18 };
/** Âm đặt theo điểm to nhất (giây kể từ đầu file) — để đỉnh rơi đúng khung hình. */
const PEAK_AT: Partial<Record<SfxKind, number>> = { whoosh: 0.36, hit: 0.01 };
/** Riser: đặt theo điểm kết thúc. */
const RISER_LEN = 1.2;

async function ensureSfx(): Promise<Record<SfxKind, string>> {
  const f = (n: string) => path.join(PATHS.sfx, `${n}.wav`);
  const make = async (name: string, src: string, af?: string) => {
    if (fs.existsSync(f(name))) return;
    await must('ffmpeg', ['-v', 'error', '-y', '-f', 'lavfi', '-i', src, ...(af ? ['-af', af] : []), '-ac', '2', '-ar', '48000', f(name)]);
  };
  await make('whoosh', 'anoisesrc=d=0.55:c=pink:r=48000:a=0.9', 'highpass=f=350,lowpass=f=4200,afade=t=in:st=0:d=0.36:curve=exp,afade=t=out:st=0.36:d=0.19,volume=0.9');
  await make('pop', "aevalsrc='0.55*sin(2*PI*(420+1300*exp(-t*28))*t)*exp(-t*20)':s=48000:d=0.22");
  // impact: sóng sin rơi 140 → 38 Hz (phần "thịch") + tiếng nổ ngắn ở đầu
  await make('hit', "aevalsrc='0.95*sin(2*PI*(38+110*exp(-t*16))*t)*exp(-t*5.5)+0.35*(random(0)*2-1)*exp(-t*55)':s=48000:d=0.7", 'lowpass=f=5000,afade=t=out:st=0.5:d=0.2');
  // riser: nhiễu qua lọc quét lên + nốt cao dần, to dần đến cuối
  await make('riser', `aevalsrc='(0.5*(random(0)*2-1)+0.3*sin(2*PI*(220+880*t*t)*t))*pow(t/${RISER_LEN},2.2)':s=48000:d=${RISER_LEN}`, `highpass=f=500,afade=t=out:st=${RISER_LEN - 0.04}:d=0.04`);
  // ding: 2 nốt chuông ngắn (tick xanh, thành công)
  await make('ding', "aevalsrc='0.5*(sin(2*PI*1318.5*t)+0.6*sin(2*PI*1975.5*t)+0.25*sin(2*PI*2637*t))*exp(-t*9)':s=48000:d=0.5");
  // gõ phím: chuỗi tiếng click cách nhau ~0,07 s, độ to lệch nhẹ cho tự nhiên (cắt theo độ dài cần)
  await make('type', "aevalsrc='(random(0)*2-1)*exp(-mod(t,0.071)*300)*(0.6+0.4*sin(t*37))':s=48000:d=1.6", 'highpass=f=1800,lowpass=f=9000');
  return { whoosh: f('whoosh'), pop: f('pop'), hit: f('hit'), riser: f('riser'), ding: f('ding'), type: f('type') };
}

export type SfxEvent = { t: number; kind: SfxKind; gain?: number; len?: number };

/** Danh sách hiệu ứng theo đúng những gì hiện trên hình (khớp mốc trong scenes.ts / runtime.js). */
export function sfxEvents(script: Script, tl: Timeline): SfxEvent[] {
  const ev: SfxEvent[] = [];
  tl.scenes.forEach((s, i) => {
    const sc = script.scenes[i];
    const at = (dt: number) => s.start + dt;
    if (i > 0) ev.push({ t: s.start, kind: 'whoosh' }); // đổi cảnh: đỉnh whoosh đúng khung cắt
    switch (sc.type) {
      case 'hook':
        ev.push({ t: at(i === 0 ? 0 : 0.05), kind: 'hit' }); // chữ to đập vào
        if (sc.tag) ev.push({ t: at(i === 0 ? 0.14 : 0.28), kind: 'pop', gain: -2 });
        break;
      case 'stat':
      case 'quote':
        ev.push({ t: at(0.12), kind: 'hit', gain: -3 });
        break;
      case 'repo':
        ev.push({ t: at(0.55), kind: 'pop' });
        break;
      case 'tasks':
      case 'chat': {
        const n = sc.type === 'tasks' ? sc.items.length : sc.messages.length;
        s.cues.forEach((c, k) => ev.push(k < n ? { t: c, kind: 'pop' } : { t: c, kind: 'hit' })); // dấu đỏ đóng xuống = impact
        break;
      }
      case 'bullets':
        s.cues.forEach((c) => {
          ev.push({ t: c, kind: 'pop', gain: -2 });
          ev.push({ t: c + 0.3, kind: 'ding', gain: -3 });
        });
        break;
      case 'terminal':
        sc.lines.forEach((l, k) => {
          if (l.cmd && s.cues[k] != null) ev.push({ t: s.cues[k], kind: 'type', len: TYPE_DUR.terminal(l.cmd) });
        });
        break;
      case 'contrast': {
        const c1 = s.cues[0];
        if (c1 != null) {
          ev.push({ t: c1, kind: 'type', len: TYPE_DUR.contrast(sc.yes) });
          ev.push({ t: c1 + TYPE_DUR.contrast(sc.yes) + 0.1, kind: 'ding' });
        }
        break;
      }
      case 'cta': {
        const kw = (sc.keyword || '').trim() || 'TOOL';
        ev.push({ t: at(0.15), kind: 'pop' });
        ev.push({ t: at(0.5), kind: 'type', len: TYPE_DUR.cta(kw) });
        if (sc.sub) ev.push({ t: at(0.5 + TYPE_DUR.cta(kw) + 0.15), kind: 'ding', gain: -2 });
        break;
      }
      default:
        s.cues.forEach((c) => ev.push({ t: c, kind: 'pop' }));
    }
  });
  // riser dồn lên, kết thúc đúng lúc bung lời hứa ("1 REPO" — hook thứ 2) và lúc vào CTA
  const payoffs = tl.scenes.filter((s, i) => i > 0 && (script.scenes[i].type === 'cta' || (script.scenes[i].type === 'hook' && i <= 2)));
  for (const p of payoffs) if (p.start >= RISER_LEN) ev.push({ t: p.start, kind: 'riser', gain: -2 });
  ev.sort((a, b) => a.t - b.t);
  // ≤ 80 ms một cụm: giữ âm to hơn (tránh dồn tiếng), như quy tắc "gesture" của sound-design
  const out: SfxEvent[] = [];
  let last = -1; // vị trí âm (không phải riser) gần nhất trong out
  for (const e of ev) {
    if (e.kind === 'riser') {
      out.push(e);
      continue;
    }
    const prev = last >= 0 ? out[last] : null;
    if (prev && e.t - prev.t < 0.08) {
      if (ROLE_DB[e.kind] > ROLE_DB[prev.kind]) out[last] = e;
      continue;
    }
    out.push(e);
    last = out.length - 1;
  }
  return out.filter((e) => e.t >= 0 && e.t < tl.duration);
}

/**
 * Nhạc beat tự tạo bằng ffmpeg (không bản quyền) khi thư viện nhạc trống: 120 BPM, kick 4/4, hi-hat, bass, hợp âm
 * Am–F–C–G (4 ô nhịp lặp) + giai điệu rải nốt; nhạc "nén" sau mỗi kick cho cảm giác bốc như nhạc reel; 2 kênh lệch nhẹ cho rộng.
 */
export const BEAT_BPM = 120;
export function beatExpr(ch: 0 | 1 = 0): string {
  const x = 'mod(t,0.5)';
  const sel = (a: number, b: number, c: number, d: number) => `if(lt(mod(t,8),2),${a},if(lt(mod(t,8),4),${b},if(lt(mod(t,8),6),${c},${d})))`;
  const kick = `0.9*sin(2*PI*(48+110*exp(-${x}*35))*${x})*exp(-${x}*8)`;
  const duck = `min(1,${x}*6)`;
  const bass = `0.42*sin(2*PI*${sel(55, 43.65, 65.41, 49)}*t)*(0.35+0.65*exp(-mod(t,0.25)*10))*${duck}`;
  const det = ch ? 1.004 : 0.996; // lệch cao độ trái/phải → âm rộng
  const tri = (k: number) => sel([220, 174.61, 261.63, 196][k], [261.63, 220, 329.63, 246.94][k], [329.63, 261.63, 392, 293.66][k], [440, 349.23, 523.25, 392][k]);
  const pad = `0.055*(sin(2*PI*${tri(0)}*${det}*t)+sin(2*PI*${tri(1)}*${det}*t)+sin(2*PI*${tri(2)}*${det}*t)+0.5*sin(2*PI*${tri(3)}*t))*(0.4+0.6*${duck})`;
  // giai điệu rải nốt 1/8: 4 nốt của hợp âm lên 1 quãng tám, mỗi nốt tắt nhanh như tiếng pluck
  const step = 'mod(floor(t*4),4)';
  const arpNote = `if(eq(${step},0),${tri(0)}*2,if(eq(${step},1),${tri(1)}*2,if(eq(${step},2),${tri(2)}*2,${tri(3)}*2)))`;
  const arp = `${ch ? 0.09 : 0.11}*sin(2*PI*${arpNote}*t)*exp(-mod(t,0.25)*14)`;
  return `${kick}+${bass}+${pad}+${arp}`;
}

async function ensureBeat(dir: string, dur: number): Promise<string> {
  const out = path.join(dir, 'nhac-tu-tao.wav');
  const d = (Math.ceil(dur) + 2).toFixed(0);
  await must('ffmpeg', [
    '-v', 'error', '-y',
    '-f', 'lavfi', '-i', `aevalsrc='${beatExpr(0)}|${beatExpr(1)}':s=44100:d=${d}`,
    '-f', 'lavfi', '-i', `anoisesrc=d=${d}:c=white:r=44100:a=0.5`,
    '-filter_complex',
    // hi-hat mono → 2 kênh bằng pan (aformat ở chỗ này làm ffmpeg 7.1 segfault khi amix với aevalsrc 2 kênh)
    `[1:a]highpass=f=6500,lowpass=f=12000,aeval='val(0)*0.32*exp(-mod(t+0.25,0.5)*45)+val(0)*0.08*exp(-mod(t,0.25)*90)':c=same,pan=stereo|c0=c0|c1=c0[hat];` +
      `[0:a][hat]amix=inputs=2:normalize=0,afade=t=in:d=0.4,loudnorm=I=-16:TP=-1.5,aformat=channel_layouts=stereo[out]`,
    '-map', '[out]', '-ar', '48000', out,
  ]);
  return out;
}

/** Nhạc nền = đúng 1 file (agent chọn trong music.json của phiên Edit video: --music <file>); "auto" = beat tự tạo; null = không nhạc. */
function pickMusic(file: string | null | undefined): string | null {
  if (!file) return null;
  if (file === 'auto') return 'auto';
  if (!fs.existsSync(file)) {
    log.warn(`Không thấy file nhạc ${file} — dựng không nhạc nền`);
    return null;
  }
  return file;
}

export async function mixAudio(dir: string, tl: Timeline, brand: Brand, opts: { music?: string | null; script?: Script | null } = {}): Promise<string> {
  const out = path.join(dir, 'mix.m4a');
  const D = tl.duration;
  const args: string[] = ['-v', 'error', '-y'];
  const filters: string[] = [];
  const voiceLabels: string[] = [];
  let inIdx = 0;

  for (const s of tl.scenes) {
    args.push('-i', path.join(dir, s.audio));
    const ms = Math.round(s.start * 1000);
    const len = (s.end - s.start + 0.05).toFixed(3);
    filters.push(`[${inIdx}:a]aresample=48000,aformat=channel_layouts=stereo,atrim=0:${len},adelay=${ms}:all=1[v${inIdx}]`);
    voiceLabels.push(`[v${inIdx}]`);
    inIdx++;
  }
  // giọng chuẩn −16 LUFS trước khi trộn → nhạc / SFX đặt được theo số LU dưới giọng
  filters.push(`${voiceLabels.join('')}amix=inputs=${voiceLabels.length}:normalize=0:duration=longest,apad=whole_dur=${D.toFixed(3)},loudnorm=I=-16:TP=-2:LRA=11[voice]`);

  const buses = ['[vmain]'];
  const picked = pickMusic(opts.music === undefined ? brand.music.file : opts.music);
  const useMusicPath = picked === 'auto' ? await ensureBeat(dir, D) : picked;
  filters.push(useMusicPath ? '[voice]asplit=2[vmain][vside]' : '[voice]anull[vmain]');

  if (brand.sfx && opts.script) {
    const sfx = await ensureSfx();
    const ev = sfxEvents(opts.script, tl);
    if (ev.length) {
      const labels: string[] = [];
      ev.forEach((e, k) => {
        args.push('-i', sfx[e.kind]);
        // đặt theo đỉnh (whoosh/hit), theo điểm kết thúc (riser), còn lại theo lúc bắt đầu
        const start = e.kind === 'riser' ? e.t - RISER_LEN : e.t - (PEAK_AT[e.kind] ?? 0);
        const skip = Math.max(0, -start);
        const trim = e.len ? `atrim=${skip.toFixed(3)}:${(skip + e.len).toFixed(3)},afade=t=out:st=${Math.max(0, skip + e.len - 0.05).toFixed(3)}:d=0.05,` : skip ? `atrim=${skip.toFixed(3)},` : '';
        const db = ROLE_DB[e.kind] + (e.gain ?? 0);
        filters.push(`[${inIdx}:a]${trim}asetpts=PTS-STARTPTS,volume=${db}dB,adelay=${Math.round(Math.max(0, start) * 1000)}:all=1[x${k}]`);
        labels.push(`[x${k}]`);
        inIdx++;
      });
      // cả bus SFX nằm dưới giọng (giọng mang video) — mức theo vai trò giữ tương quan giữa các âm
      filters.push(`${labels.join('')}amix=inputs=${labels.length}:normalize=0:duration=longest,volume=${brand.sfx_db}dB[sfx]`);
      buses.push('[sfx]');
      const per10 = (ev.length / Math.max(1, D)) * 10;
      log.info(`Hiệu ứng: ${ev.length} âm (${per10.toFixed(1)} / 10 giây${per10 > 8 ? ' — dày, video có giọng nên ≤ 8' : ''})`);
    }
  }

  if (useMusicPath) {
    args.push('-stream_loop', '-1', '-i', useMusicPath);
    const fo = Math.max(0, D - 1.6).toFixed(2);
    // nhạc bất kỳ → chuẩn −16 LUFS, rồi đặt bed_db dưới giọng; khi đang nói chỉ hạ thêm vài dB (vẫn nghe rõ nhạc)
    filters.push(
      `[${inIdx}:a]aresample=48000,aformat=channel_layouts=stereo,atrim=0:${(D + 0.5).toFixed(3)},loudnorm=I=-16:TP=-2,afade=t=in:st=0:d=0.6,afade=t=out:st=${fo}:d=1.6,volume=${brand.music.bed_db}dB[mraw]`,
      `[mraw][vside]sidechaincompress=threshold=0.06:ratio=3:attack=20:release=350[music]`,
    );
    buses.push('[music]');
    inIdx++;
    log.info(`Nhạc nền: ${picked === 'auto' ? `beat tự tạo ${BEAT_BPM} BPM (không bản quyền)` : path.basename(useMusicPath)} — ${brand.music.bed_db} LU dưới giọng`);
  }

  filters.push(`${buses.join('')}amix=inputs=${buses.length}:normalize=0:duration=first,loudnorm=I=-14:TP=-1.5:LRA=11,aresample=48000[out]`);
  args.push('-filter_complex', filters.join(';'), '-map', '[out]', '-t', D.toFixed(3), '-c:a', 'aac', '-b:a', '192k', out);
  await must('ffmpeg', args);
  return out;
}
