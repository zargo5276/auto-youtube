import {Readable} from 'node:stream';
import {crc32, deflateSync} from 'node:zlib';
import {RenderInternals} from '@remotion/renderer';
import type {Look} from '../src/schema.ts';

/**
 * 값을 미리 아는 시험 영상을 코드로 그린다. 장면마다 다른 무늬 위에 한글처럼 생긴 획으로 자막을 얹는다.
 * 실제 글꼴이 아니라서, 진짜 글자로 만든 완성 영상은 따로 재어 본다.
 */
export type Plan = {
  w: number; h: number; /** 장면마다의 길이(초) */ scenes: number[]; /** 몇 번째 장면으로 넘어갈 때 어떻게 */ turn?: (i: number) => 'cut' | 'dis' | 'fade';
  move?: Look['move']; mono?: boolean; border?: number; logo?: boolean; /** 장면마다 멈춘 사진이 아니라 물건이 움직인다 */ busy?: boolean;
  caption?: {/** 글자 가운데의 세로 자리 */ y: number; align: 'left' | 'center' | 'right'; /** 글자 크기(px) */ size: number; lines?: number; color: number[]; outline?: number[]; back?: {kind: 'band' | 'box'; color: number[]; opacity: number}} | null;
  sound?: {/** 문장 사이의 쉼 */ gap: number; music: boolean} | null;
  /** 컷이 아닌데 화면이 확 바뀌는 곳: 하얗게 번쩍이거나, 큰 물체가 앞을 지나간다 */ events?: {at: number; seconds: number; kind: 'flash' | 'pass'}[]; /** 겹치거나 어두워지는 길이(초) */ blend?: number;
  /** 늘 떠 있는 제목 */ title?: boolean; /** ffmpeg에 더 넘길 것 */ args?: string[];
};
const FPS = 20;
/** 씨앗이 같으면 같은 수를 낸다 */
export const dice = (seed: number) => () => { seed = (seed + 0x6d2b79f5) | 0; let t = Math.imul(seed ^ (seed >>> 15), 1 | seed); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };

/** 사진처럼 큰 덩어리와 잔무늬가 섞인 그림. u, v는 0~1이고 조금 넘어가도 된다 */
function photo(seed: number, mono: boolean) {
  const r = dice(seed * 7919 + 13), N = 64, noise = Float32Array.from({length: N * N}, r), tint = [r(), r(), r()].map((x) => 60 + x * 130), blobs = Array.from({length: 7}, () => ({x: r(), y: r(), s: 0.06 + r() * 0.2, c: [r(), r(), r()].map((x) => (x - 0.5) * 210)}));
  const at = (x: number, y: number) => { const i = Math.floor(x), j = Math.floor(y), a = x - i, b = y - j, n = (p: number, q: number) => noise[(((q % N) + N) % N) * N + (((p % N) + N) % N)]!; return (n(i, j) * (1 - a) + n(i + 1, j) * a) * (1 - b) + (n(i, j + 1) * (1 - a) + n(i + 1, j + 1) * a) * b; };
  return (u: number, v: number): number[] => {
    const g = (at(u * 9, v * 9) - 0.5) * 90 + (at(u * 34, v * 34) - 0.5) * 70, c = tint.map((t) => t + g);
    for (const b of blobs) if ((u - b.x) ** 2 + (v - b.y) ** 2 < b.s ** 2) for (let k = 0; k < 3; k++) c[k]! += b.c[k]!;
    if (!mono) return c;
    const l = 0.3 * c[0]! + 0.59 * c[1]! + 0.11 * c[2]!;
    return [l, l, l];
  };
}
/** 글자 하나의 획. 10×10 칸 */
function glyph(r: () => number) {
  const g = new Uint8Array(100), bar = (x: number, y: number, w: number, h: number) => { for (let j = y; j < y + h; j++) for (let i = x; i < x + w; i++) g[j * 10 + i] = 1; };
  bar(0, 0, 5, 1); bar(r() < 0.5 ? 0 : 4, 0, 1, 5); if (r() < 0.6) bar(0, 4, 5, 1);
  bar(7, 0, 1, 6); if (r() < 0.6) bar(8, 2, 2, 1);
  bar(1, 7, 7, 1); if (r() < 0.7) bar(1, 9, 7, 1); bar(r() < 0.5 ? 1 : 7, 7, 1, 3);
  return g;
}

/** 리눅스에 든 ffmpeg는 BMP를 읽지 못해 PNG로 그린다 */
function part(name: string, data: Buffer) { const out = Buffer.alloc(data.length + 12); out.writeUInt32BE(data.length, 0); out.write(name, 4, 'latin1'); data.copy(out, 8); out.writeUInt32BE(crc32(out.subarray(4, data.length + 8)), data.length + 8); return out; }

export function* framesOf(p: Plan): Generator<Buffer> {
  const {w, h, scenes, turn = () => 'cut', move = 'none', caption: c} = p, starts = scenes.reduce<number[]>((s, n) => [...s, s.at(-1)! + n], [0]), total = Math.round(starts.at(-1)! * FPS), border = p.border ?? 0, half = (p.blend ?? 0.6) / 2, tw = Math.round(w * 1.3), th = Math.round(h * 1.3);
  /** 그림은 장면마다 한 번만 그려 두고 옮겨 읽는다. 둘레에 0.15씩 여유가 있다 */
  const photos = scenes.map((_, i) => { const of = photo(i + 1, p.mono ?? false), all = new Float32Array(tw * th * 3); for (let y = 0, o = 0; y < th; y++) for (let x = 0; x < tw; x++, o += 3) all.set(of((x / tw) * 1.3 - 0.15, (y / th) * 1.3 - 0.15), o); return all; });
  const layer = (i: number, t: number, to: Float32Array, a: number) => {
    const all = photos[i]!, k = (t - starts[i]!) / scenes[i]!, z = 1 + (move === 'in' ? 0.06 * k : move === 'out' ? 0.06 * (1 - k) : 0.08), side = move === 'pan' ? (k - 0.5) * 0.1 : 0, down = move === 'down' ? (k - 0.5) * 0.1 : 0;
    for (let y = 0, o = 0; y < h; y++) {
      const v = (((y / h - 0.5) / z + 0.5 + down + 0.15) / 1.3) * th, vy = Math.max(0, Math.min(th - 2, Math.floor(v))), fy = v - vy;
      for (let x = 0; x < w; x++, o += 3) {
        const u = (((x / w - 0.5) / z + 0.5 + side + 0.15) / 1.3) * tw, ux = Math.max(0, Math.min(tw - 2, Math.floor(u))), fx = u - ux, q = (vy * tw + ux) * 3, r = q + tw * 3;
        for (let c = 0; c < 3; c++) to[o + c]! += a * ((all[q + c]! * (1 - fx) + all[q + 3 + c]! * fx) * (1 - fy) + (all[r + c]! * (1 - fx) + all[r + 3 + c]! * fx) * fy);
      }
    }
  };
  const row = w * 3 + 1, size = Buffer.alloc(13);
  size.writeUInt32BE(w, 0); size.writeUInt32BE(h, 4); size[8] = 8; size[9] = 2;
  for (let f = 0; f < total; f++) {
    const t = f / FPS, i = Math.max(0, starts.findLastIndex((s) => s <= t + 1e-6)), at = Math.min(i, scenes.length - 1), px = new Float32Array(w * h * 3), next = at + 1 < scenes.length ? turn(at + 1) : 'cut', here = at ? turn(at) : 'cut', left = starts[at + 1]! - t, into = t - starts[at]!;
    // 겹치기와 검은 화면은 경계의 앞뒤에 반씩 걸친다
    const mix = next === 'dis' && left < half ? {other: at + 1, k: 0.5 - left / half / 2} : here === 'dis' && into < half ? {other: at - 1, k: 0.5 - into / half / 2} : null, shade = next === 'fade' && left < half ? left / half : here === 'fade' && into < half ? into / half : 1;
    layer(at, t, px, mix ? 1 - mix.k : 1);
    if (mix) layer(mix.other, t, px, mix.k);
    if (border || p.busy || shade < 1) for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
      const o = (y * w + x) * 3;
      let q = [px[o]!, px[o + 1]!, px[o + 2]!];
      if (x < border || y < border || x >= w - border || y >= h - border) q = [0, 0, 0];
      else
        if (p.busy) { const bx = ((t * 0.5 + at * 0.3) % 1) * w; if (Math.abs(x - bx) < w * 0.14 && Math.abs(y - h * 0.4) < h * 0.3) q = [((x - bx) * 9) & 255, (y * 5) & 255, 90]; }
      for (let k = 0; k < 3; k++) px[o + k] = q[k]! * shade;
    }
    const put = (x: number, y: number, color: number[], a = 1) => { if (x < 0 || y < 0 || x >= w || y >= h) return; const o = (y * w + x) * 3; for (let k = 0; k < 3; k++) px[o + k] = px[o + k]! * (1 - a) + color[k]! * a; };
    const event = p.events?.find((e) => t >= e.at - 1e-6 && t < e.at + e.seconds - 1e-6);
    if (event?.kind === 'flash') px.fill(250);
    // 화면의 70%를 덮는 물체가 왼쪽에서 오른쪽으로 지나간다
    if (event?.kind === 'pass') { const x0 = Math.round(((t - event.at) / event.seconds) * 1.7 * w - 0.7 * w); for (let y = 0; y < h; y++) for (let x = Math.max(0, x0); x < Math.min(w, x0 + 0.7 * w); x++) put(x, y, [40 + ((x - x0) >> 3) % 40, 30, 60 + (y >> 2) % 40]); }
    if (p.title) for (let y = 0; y < h * 0.09; y++) for (let x = 0; x < w * 0.6; x++) put(Math.round(w * 0.2) + x, Math.round(h * 0.06) + y, ((x >> 3) + (y >> 3)) % 2 ? [255, 255, 255] : [20, 20, 20]);
    if (p.logo) for (let y = 0; y < h * 0.07; y++) for (let x = 0; x < w * 0.1; x++) put(Math.round(w * 0.87) + x, Math.round(h * 0.05) + y, ((x >> 2) + (y >> 3)) % 2 ? [230, 40, 40] : [255, 255, 255]);
    if (c) {
      // 글은 1.5초마다 바뀐다
      const r = dice(Math.floor(t / 1.5) * 131 + 5), lines = c.lines ?? 1, high = c.size * 1.36, unit = (c.size * 0.9) / 10, rows = Array.from({length: lines}, () => Array.from({length: 7 + Math.floor(r() * 7)}, (_, n) => (n && r() < 0.2 ? null : glyph(r)))), wide = Math.max(...rows.map((x) => x.length)) * c.size, x0 = c.align === 'left' ? w * 0.05 : c.align === 'right' ? w * 0.95 - wide : (w - wide) / 2, y0 = c.y * h - (lines * high) / 2, pad = c.size * 0.3;
      if (c.back) { const all = c.back.kind === 'band'; for (let y = Math.round(y0 - pad); y < y0 + lines * high + pad; y++) for (let x = all ? 0 : Math.round(x0 - pad); x < (all ? w : x0 + wide + pad); x++) put(x, y, c.back.color, c.back.opacity); }
      for (const [edge, color] of [[c.outline ? 2 : 0, c.outline], [0, c.color]] as const) if (color) rows.forEach((line, j) => { const from = c.align === 'left' ? x0 : c.align === 'right' ? x0 + wide - line.length * c.size : x0 + (wide - line.length * c.size) / 2, top = y0 + j * high + (high - c.size * 0.9) / 2; line.forEach((g, n) => { if (!g) return; for (let y = -edge; y < c.size * 0.9 + edge; y++) for (let x = -edge; x < c.size * 0.9 + edge; x++) { let on = false; for (const [dx, dy] of edge ? [[-edge, 0], [edge, 0], [0, -edge], [0, edge], [0, 0]] : [[0, 0]]) { const gx = Math.floor((x + dx!) / unit), gy = Math.floor((y + dy!) / unit); if (gx >= 0 && gy >= 0 && gx < 10 && gy < 10 && g[gy * 10 + gx]) on = true; } if (on) put(Math.round(from + n * c.size + x), Math.round(top + y), color as number[]); } }); });
    }
    // 줄마다 앞의 한 칸은 거르지 않는다는 표시(0)다
    const out = Buffer.alloc(row * h);
    for (let y = 0; y < h; y++) for (let x = 0, a = y * row + 1, b = y * w * 3; x < w * 3; x++) out[a + x] = Math.max(0, Math.min(255, px[b + x]!));
    yield Buffer.concat([Buffer.from('\x89PNG\r\n\x1a\n', 'latin1'), part('IHDR', size), part('IDAT', deflateSync(out, {level: 1})), part('IEND', Buffer.alloc(0))]);
  }
}
/** 말처럼 크기가 흔들리는 소리. 2초 말하고 gap만큼 쉰다 */
function soundOf(seconds: number, {gap, music}: NonNullable<Plan['sound']>) {
  const rate = 48_000, n = Math.round(seconds * rate), wav = Buffer.alloc(44 + n * 2);
  wav.write('RIFF', 0); wav.writeUInt32LE(36 + n * 2, 4); wav.write('WAVEfmt ', 8); wav.writeUInt32LE(16, 16); wav.writeUInt16LE(1, 20); wav.writeUInt16LE(1, 22); wav.writeUInt32LE(rate, 24); wav.writeUInt32LE(rate * 2, 28); wav.writeUInt16LE(2, 32); wav.writeUInt16LE(16, 34); wav.write('data', 36); wav.writeUInt32LE(n * 2, 40);
  for (let i = 0; i < n; i++) { const t = i / rate, on = t % (2 + gap) < 2, v = (on ? 0.22 * Math.sin(2 * Math.PI * 210 * t) * (0.75 + 0.25 * Math.sin(2 * Math.PI * 5 * t)) : 0) + (music ? 0.03 * Math.sin(2 * Math.PI * 330 * t) : 0); wav.writeInt16LE(Math.round(v * 32000), 44 + i * 2); }
  return wav;
}
/** 파일로. ext가 webm이면 VP8로 만든다 */
export async function makeClip(file: string, plan: Plan, fs: typeof import('node:fs')) {
  const seconds = plan.scenes.reduce((a, b) => a + b, 0), wav = `${file}.wav`, webm = file.endsWith('.webm');
  if (plan.sound) fs.writeFileSync(wav, soundOf(seconds, plan.sound));
  const task = RenderInternals.callFf({bin: 'ffmpeg', indent: false, logLevel: 'error', binariesDirectory: null, cancelSignal: undefined, options: {input: Readable.from(framesOf(plan))}, args: ['-y', '-v', 'error', '-f', 'image2pipe', '-framerate', String(FPS), '-c:v', 'png', '-i', 'pipe:0', ...(plan.sound ? ['-i', wav] : []), '-c:v', webm ? 'libvpx' : 'libx264', ...(webm ? ['-b:v', '2M', '-deadline', 'realtime', '-cpu-used', '8'] : ['-preset', 'veryfast', '-crf', '20']), '-pix_fmt', 'yuv420p', ...(plan.args ?? []), ...(plan.sound ? ['-c:a', webm ? 'libopus' : 'aac'] : []), file]});
  await task;
  fs.rmSync(wav, {force: true});
}
