import {randomBytes} from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import {Readable, Transform} from 'node:stream';
import {pipeline} from 'node:stream/promises';
import type {ReadableStream} from 'node:stream/web';
import type {FromVideo, Reading, Told} from '../draft.ts';
import {LIMITS, MOVES, spotAt, spotName, spotOf, TONES, TRANSITIONS, type Side} from '../look.ts';
import type {Look, LookPatch, Transition} from '../schema.ts';
import {LAYOUT, LINE} from '../video/template.ts';
import {ff, ffStream, TooSlow} from './ffmpeg.ts';
import {account, SERVER_MODE} from './account.ts';
import {AppError, isFull, TEMP} from './files.ts';
import {heavyGuard, inHeavy, whenLetGo} from './heavy.ts';
import {assertDisk, assertTurns, spendTurn} from './limits.ts';
import {integrated, measureWav} from './loudness.ts';
import {kindOf, limits} from './media.ts';

/**
 * 올린 영상을 이 PC에서 재어 템플릿 값의 후보를 낸다. AI를 부르지 않고 밖으로 보내지 않는다. 받은 파일과 풀어 놓은 화면은 끝나거나 멈추면 지운다.
 * Remotion에 든 FFmpeg에는 장면을 찾는 거르개가 없어, 화면을 작게 풀어 여기서 센다. 재는 법과 한계는 docs/11에 있다.
 */

/* ───────── 화면 읽기 ───────── */

/** 가로와 세로를 정한 RGB 화면. 한 점이 세 바이트다 */
type Size = {w: number; h: number};
type Frame = Buffer;
const RATE = 10, SMALL = 256, LARGE = 960, STILLS = 100, /** 움직임을 재려고 남기는 화면의 간격(장) */ KEEP = 5, /** 겹치며 넘어가는 것을 볼 때 앞뒤로 떨어진 장수 */ SPAN = 5;
const luma = (b: Buffer, i: number) => 0.299 * b[i]! + 0.587 * b[i + 1]! + 0.114 * b[i + 2]!;
const mean = (all: number[]) => (all.length ? all.reduce((n, x) => n + x, 0) / all.length : 0);
const middle = (all: number[]) => { const s = [...all].sort((a, b) => a - b); return s.length ? (s[(s.length - 1) >> 1]! + s[s.length >> 1]!) / 2 : 0; };
const spread = (all: number[]) => { const m = mean(all); return Math.sqrt(mean(all.map((x) => (x - m) ** 2))); };
const clip = (n: number, [low, high]: readonly [number, number]) => Math.min(high, Math.max(low, n));
const round = (n: number, step: number) => Math.round(Math.round(n / step) * step * 1000) / 1000;
const second = (n: number) => Math.round(n * 10) / 10;

/** 한 화면을 16×9 칸으로 나눈 평균 색. 장면이 바뀐 곳은 이것으로 찾는다. 자막처럼 작은 것이 바뀌어도 거의 흔들리지 않는다 */
const GRID = {w: 16, h: 9};
function cellsOf(f: Frame, {w, h}: Size): Float32Array {
  const out = new Float32Array(GRID.w * GRID.h * 3), n = new Float32Array(GRID.w * GRID.h);
  for (let y = 0, i = 0; y < h; y++) { const row = Math.floor((y * GRID.h) / h) * GRID.w; for (let x = 0; x < w; x++, i += 3) { const at = row + Math.floor((x * GRID.w) / w); out[at * 3]! += f[i]!; out[at * 3 + 1]! += f[i + 1]!; out[at * 3 + 2]! += f[i + 2]!; n[at]!++; } }
  for (let i = 0; i < out.length; i++) out[i]! /= n[Math.floor(i / 3)]!;
  return out;
}
const far = (a: Float32Array, b: Float32Array) => { let n = 0; for (let i = 0; i < a.length; i++) n += Math.abs(a[i]! - b[i]!); return n / a.length; };

/* ───────── 장면이 바뀌는 곳 ───────── */

export type Turn = {/** 초 */ at: number; kind: Transition['kind']};
/** 빠르거나 흐려서 자신할 수 없는 곳의 수. missed는 확 바뀌었지만 세지 못한 곳, vague는 컷인지 앞을 가린 것인지 가르지 못한 곳 */
export type Turns = {turns: Turn[]; missed: number; vague: number};
const JUMP = 9, /** 셀 수 있는 가장 짧은 장면(장) */ LEAST = Math.round(LIMITS.shortest * RATE);
/** 자막도 무늬도 없는 한 가지 색의 화면 */
const isFlat = (c: Float32Array) => spread(Array.from({length: c.length / 3}, (_, i) => 0.299 * c[i * 3]! + 0.587 * c[i * 3 + 1]! + 0.114 * c[i * 3 + 2]!)) < 8;
/** 확 바뀌었다가 0.8초 안에 제자리로 돌아온 곳. 플래시나 앞을 지나간 물체이고, 짧게 끼운 장면(shot)일 수도 있다. from부터 to 앞까지가 다른 화면이다 */
function visitsIn(cells: Float32Array[], step: number[]): {from: number; to: number; kind: 'flash' | 'pass' | 'shot'}[] {
  const out: ReturnType<typeof visitsIn> = [];
  for (let i = 1; i < cells.length; i++) {
    if (step[i]! <= JUMP) continue;
    const was = cells[i - 1]!;
    for (let to = i + 1, peak = step[i]!; to < cells.length && to <= i + RATE * 0.8; to++) {
      // 카메라가 움직이던 화면은 돌아와도 그만큼 달라져 있다
      const d = far(was, cells[to]!), same = Math.min(peak * 0.25, JUMP + Math.min(JUMP, far(was, cells[Math.max(0, i - 1 - (to - i + 1))]!)));
      peak = Math.max(peak, d);
      if (d >= same || (cells[to + 1] && far(was, cells[to + 1]!) >= same * 1.5)) continue;
      const inside = cells.slice(i, to), still = inside.every((c, k) => !k || far(c, inside[k - 1]!) < peak * 0.3);
      out.push({from: i, to, kind: inside.every(isFlat) ? 'flash' : still && inside.length >= LEAST ? 'shot' : 'pass'});
      i = to - (out.at(-1)!.kind === 'shot' ? 1 : 0);
      break;
    }
  }
  return out;
}
/** cells는 RATE마다 한 장이다 */
export function turnsIn(cells: Float32Array[]): Turns {
  const n = cells.length, step = cells.map((c, i) => (i ? far(c, cells[i - 1]!) : 0)), /** 자막이 남아 있어도 검은 화면을 알아보게 가운데 값을 쓴다 */ bright = cells.map((c) => middle([...c])), out: (Turn & {i: number})[] = [], visits = visitsIn(cells, step), /** 컷이 아닌 것으로 가린 곳 */ hidden = (i: number) => visits.some((v) => v.kind !== 'shot' && i >= v.from && i <= v.to);
  // 검은 화면을 지나 넘어간 곳
  for (let i = 1; i < n - 1; i++) {
    if (bright[i]! > bright[i - 1]! || bright[i]! > bright[i + 1]! || out.some((t) => i - t.i < RATE)) continue;
    const before = Math.max(...bright.slice(Math.max(0, i - RATE), i)), after = Math.max(...bright.slice(i + 1, i + 1 + RATE));
    // 잠깐 어두워졌다가 같은 화면으로 돌아오면 넘어간 것이 아니다
    const a = cells[Math.max(0, i - 6)]!, b = cells[Math.min(n - 1, i + 6)]!;
    if (far(a, b) < Math.min(JUMP, far(a, cells[i]!) * 0.25)) continue;
    if (before > 22 && after > 22 && bright[i]! < Math.max(6, 0.24 * Math.min(before, after))) out.push({i, at: i / RATE, kind: 'fade'});
  }
  /** 검은 화면은 어두워지고 밝아지는 동안도 크게 바뀐다 */
  const near = (i: number, by: number) => out.some((t) => Math.abs(t.i - i) < (t.kind === 'fade' ? Math.max(by, RATE * 0.8) : by)), jumps: number[] = [];
  // 한 장 사이에 확 바뀐 곳. 둘레도 크게 움직이면 영상 속의 움직임이다
  for (let i = 1; i < n; i++) {
    const around = [i - 4, i - 3, i - 2, i + 2, i + 3, i + 4].filter((j) => j > 0 && j < n).map((j) => step[j]!);
    if (step[i]! <= JUMP || step[i]! < step[i - 1]! || step[i]! <= (step[i + 1] ?? 0) || hidden(i)) continue;
    // 하얀 화면을 잠깐 지나 넘어간 것은 한 번이다
    const last = out.findLast((t) => t.kind === 'cut' && t.i < i), through = last && i - last.i <= SPAN && cells.slice(last.i, i).every(isFlat);
    if (step[i]! > 3 * middle(around) + 2 && !near(i, LEAST) && !through) out.push({i, at: i / RATE, kind: 'cut'}); else if (!through) jumps.push(i);
  }
  // 두 화면이 겹치며 넘어간 곳: 앞뒤는 다르고, 가운데는 둘을 반씩 섞은 것과 같다
  const wide = (i: number) => (i >= SPAN && i + SPAN < n ? far(cells[i - SPAN]!, cells[i + SPAN]!) : 0);
  for (let i = SPAN * 2; i < n - SPAN * 2; i++) {
    const d = wide(i);
    if (d < 12 || d < wide(i - 1) || d <= wide(i + 1) || near(i, SPAN * 2)) continue;
    const a = cells[i - SPAN]!, b = cells[i + SPAN]!, half = a.map((v, j) => (v + b[j]!) / 2), /* 겹치는 때가 짧으면 한가운데를 조금 비켜 잡을 수 있다 */ blend = Math.min(...[-3, -2, -1, 0, 1, 2, 3].map((k) => far(cells[i + k]!, half))), still = Math.max(far(cells[i - SPAN]!, cells[i - SPAN * 2]!), far(cells[i + SPAN]!, cells[i + SPAN * 2]!));
    if (blend < d * 0.2 && still < d * 0.4) out.push({i, at: i / RATE, kind: 'dis'});
  }
  return {turns: out.sort((a, b) => a.i - b.i).map(({at, kind}) => ({at, kind})), missed: jumps.filter((i) => !out.some((t) => t.kind !== 'cut' && Math.abs(t.i - i) <= RATE)).length, vague: visits.filter((v) => v.kind !== 'flash').length};
}

/* ───────── 화면 움직임 ───────── */

type Gray = {at: number; px: Uint8Array};
/** 칸 하나가 옮겨 간 만큼. 무늬가 없으면 알 수 없어 null이다 */
function shiftOf(a: Uint8Array, b: Uint8Array, w: number, x0: number, y0: number, size: number, reach: number): [number, number] | null {
  let sum = 0, square = 0;
  for (let y = y0; y < y0 + size; y++) for (let x = x0; x < x0 + size; x++) { const v = a[y * w + x]!; sum += v; square += v * v; }
  if (square / size ** 2 - (sum / size ** 2) ** 2 < 60) return null;
  const cost = (dx: number, dy: number) => { let n = 0; for (let y = y0; y < y0 + size; y += 2) for (let x = x0; x < x0 + size; x += 2) n += Math.abs(a[y * w + x]! - b[(y + dy) * w + x + dx]!); return n; };
  let best = Infinity, bx = 0, by = 0;
  for (let dy = -reach; dy <= reach; dy++) for (let dx = -reach; dx <= reach; dx++) { const c = cost(dx, dy); if (c < best) { best = c; bx = dx; by = dy; } }
  if (best / (size / 2) ** 2 > 14 || Math.abs(bx) === reach || Math.abs(by) === reach) return null;
  // 둘레의 값으로 한 점보다 작은 자리를 어림한다
  const fine = (l: number, r: number) => { const d = l + r - 2 * best; return d > 0 ? clip((l - r) / (2 * d), [-0.5, 0.5]) : 0; };
  return [bx + fine(cost(bx - 1, by), cost(bx + 1, by)), by + fine(cost(bx, by - 1), cost(bx, by + 1))];
}
export type Moved = {move: Look['move']; /** 1초에 커지는 비율, 또는 화면 폭에서 옮겨 가는 비율 */ rate: number};
/** 한 장면 안의 두 화면에서 카메라의 움직임을 가른다. 사람이나 물건이 움직이는 영상이면 null이다 */
export function movedIn(a: Gray, b: Gray, {w, h}: Size, skip: [number, number] | null): Moved | null {
  const long = Math.max(w, h), size = Math.round(long / 9), reach = Math.round(long / 18), points: [number, number, number, number][] = [];
  for (let r = 0; r < 4; r++) for (let c = 0; c < 6; c++) {
    const x = Math.round(reach + ((w - size - 2 * reach) * c) / 5), y = Math.round(reach + ((h - size - 2 * reach) * r) / 3);
    if (skip && y + size > skip[0] && y < skip[1]) continue;
    const d = shiftOf(a.px, b.px, w, x, y, size, reach);
    if (d) points.push([x + size / 2 - w / 2, y + size / 2 - h / 2, ...d]);
  }
  if (points.length < 6) return null;
  // 크기와 옮김을 함께 맞추고, 크게 어긋난 칸은 빼고 다시 맞춘다
  let used = points, s = 0, tx = 0, ty = 0;
  const off = ([x, y, dx, dy]: (typeof points)[number]) => Math.hypot(dx - s * x - tx, dy - s * y - ty);
  for (let k = 0; k < 3; k++) {
    const [mx, my, mdx, mdy] = [0, 1, 2, 3].map((i) => mean(used.map((p) => p[i]!))) as [number, number, number, number], under = used.reduce((n, [x, y]) => n + (x - mx) ** 2 + (y - my) ** 2, 0);
    s = under ? used.reduce((n, [x, y, dx, dy]) => n + (x - mx) * (dx - mdx) + (y - my) * (dy - mdy), 0) / under : 0; tx = mdx - s * mx; ty = mdy - s * my;
    const rest = points.filter((p) => off(p) < 1);
    if (rest.length < 6) return null;
    used = rest;
  }
  if (used.length < points.length * 0.6) return null;
  const time = b.at - a.at, zoom = s / time, side = tx / w / time, down = ty / h / time, edge = Math.abs(zoom) * 0.35;
  if (Math.max(edge, Math.abs(side), Math.abs(down)) * w * time < 0.7) return {move: 'none', rate: 0};
  // 가장자리의 한 점을 잡고 키우면 한쪽으로 옮기는 것처럼도 보인다. 화면 안의 점을 잡은 만큼이면 확대로 본다
  if (edge * long * time >= 0.7 && Math.max(Math.abs(side), Math.abs(down)) <= Math.abs(zoom) * 0.65) return {move: zoom > 0 ? 'in' : 'out', rate: Math.abs(zoom)};
  // 위로 훑는 것은 우리에게 없어 옆으로 옮기는 것과 함께 어림으로 둔다
  return Math.abs(side) >= Math.abs(down) ? {move: 'pan', rate: Math.abs(side)} : down < 0 ? {move: 'down', rate: Math.abs(down)} : null;
}

/** 장면이 바뀌어도 그대로인 무늬가 화면에 뚜렷이 있는가: 늘 떠 있는 제목, 큰 로고. 움직임을 재는 네모에 섞이면 덜 움직인 것으로 나온다 */
export function hasFixed(frames: Gray[], {w, h}: Size, skip: [number, number] | null): boolean {
  const size = 8, all = Math.floor(w / size) * Math.floor(h / size);
  let fixed = 0;
  if (frames.length < 4) return false;
  for (let y = 0; y + size <= h; y += size) for (let x = 0; x + size <= w; x += size) {
    if (skip && y + size > skip[0] && y < skip[1]) continue;
    let same = 0;
    for (let k = 1; k < frames.length; k++) {
      const a = frames[k - 1]!.px, b = frames[k]!.px;
      let sum = 0, square = 0, off = 0;
      for (let j = y; j < y + size; j++) for (let i = x; i < x + size; i++) { const v = a[j * w + i]!; sum += v; square += v * v; off += Math.abs(v - b[j * w + i]!); }
      if (square / size ** 2 - (sum / size ** 2) ** 2 >= 60 && off / size ** 2 < 7) same++;
    }
    if (same >= (frames.length - 1) * 0.6) fixed++;
  }
  return fixed > all * 0.018;
}

/* ───────── 자막 ───────── */

type Rgb = [number, number, number];
export type Captioned = {
  /** 화면에서의 비율. 글자 상자의 가운데와 위, 왼쪽, 오른쪽 */ y: number; top: number; bottom: number; align: 'left' | 'center' | 'right'; /** 글자 높이의 비율 */ letter: number; lines: number;
  color: Rgb | null; back: {kind: 'band' | 'box'; color: Rgb; opacity: number} | null; outlined: boolean; /** 자막이 보인 화면의 비율 */ share: number; at: number[];
};
type Box = {i: number; left: number; right: number; top: number; bottom: number; letter: number; lines: number};
/** 세로 영상은 오른쪽의 쇼츠 버튼을 피해 가운데를 왼쪽으로 옮겨 둔 것이 많다 */
const SHORTS = (LAYOUT.portrait.caption.area.left + LAYOUT.portrait.caption.area.right) / 2 / 1080;
const EDGE = 55, CELL = 12;
/** 가장자리의 양쪽 색을 읽을 점. 경계의 섞인 색을 피해, 한 점 더 바깥까지 보고 더 밝거나 더 어두운 쪽을 고른다 */
function sides(px: Frame, k: number): [number, number] {
  const up = luma(px, k) > luma(px, k - 6), pick = (a: number, b: number, bright: boolean) => (b >= 0 && b + 2 < px.length && luma(px, b) > luma(px, a) === bright ? b : a);
  return [pick(k, k + 3, up), pick(k - 6, k - 9, !up)];
}
/** 색을 굵게 나눈 번호. 경계에 걸친 색을 놓치지 않게 반 칸 어긋난 두 벌로 센다 */
const TINTS = 512 + 729, tintA = (b: Buffer, i: number) => ((b[i]! >> 5) * 8 + (b[i + 1]! >> 5)) * 8 + (b[i + 2]! >> 5), tintB = (b: Buffer, i: number) => 512 + (((b[i]! + 16) >> 5) * 9 + ((b[i + 1]! + 16) >> 5)) * 9 + ((b[i + 2]! + 16) >> 5);
const gap = (a: Rgb, b: Rgb) => Math.hypot(a[0] - b[0], a[1] - b[1], a[2] - b[2]);

/** 화면 한 장마다 숨을 돌린다. 몇 초 걸리는 셈이 다른 화면의 요청과 취소를 막지 않게 한다 */
const rest = async (signal?: AbortSignal) => { await new Promise(setImmediate); signal?.throwIfAborted(); };
/** 자막은 자리가 같고 글은 바뀐다. 여러 화면을 겹쳐 글자 같은 무늬가 늘 있는 줄을 찾는다. 바뀌지 않는 로고는 뺀다 */
export async function captionIn(frames: {at: number; px: Frame}[], {w, h}: Size, signal?: AbortSignal): Promise<Captioned | null> {
  const cw = Math.floor(w / CELL), ch = Math.floor(h / CELL), n = frames.length;
  if (n < 6) return null;
  /** 칸마다 글자 같은 무늬가 있는가 */
  const marks: Uint8Array[] = [];
  for (const {px} of frames) {
    await rest(signal);
    const count = new Uint16Array(cw * ch), cells = new Uint8Array(cw * ch);
    for (let y = 0; y < ch * CELL; y++) for (let x = 2, i = (y * w + 2) * 3; x < cw * CELL; x++, i += 3) if (Math.abs(luma(px, i) - luma(px, i - 6)) > EDGE) count[Math.floor(y / CELL) * cw + Math.floor(x / CELL)]!++;
    for (let i = 0; i < count.length; i++) if (count[i]! >= CELL * CELL * 0.14) cells[i] = 1;
    marks.push(cells);
  }
  // 로고나 늘 떠 있는 글: 무늬가 있고 앞뒤 화면의 색이 같다
  const still = new Uint8Array(cw * ch);
  for (let c = 0; c < still.length; c++) {
    let on = 0, same = 0;
    for (let k = 1; k < n; k++) {
      if (!marks[k]![c] || !marks[k - 1]![c]) continue;
      on++;
      let d = 0;
      for (let y = 0; y < CELL; y += 2) for (let x = 0; x < CELL; x += 2) { const i = ((Math.floor(c / cw) * CELL + y) * w + (c % cw) * CELL + x) * 3; d += Math.abs(luma(frames[k]!.px, i) - luma(frames[k - 1]!.px, i)); }
      if (d / 36 < 7) same++;
    }
    if (on > n * 0.6 && same > on * 0.85) still[c] = 1;
  }
  // 자막은 글자색도 늘 같다. 줄과 색마다, 그 색의 가장자리가 나온 화면을 센다. 배경 사진은 같은 줄에 같은 색이 되풀이되지 않는다
  const seen = Array.from({length: TINTS}, () => new Uint8Array(ch * n)), counts = new Uint16Array(TINTS * ch), much = new Float64Array(TINTS * ch);
  for (const [i, {px}] of frames.entries()) {
    await rest(signal);
    counts.fill(0);
    for (let y = 0; y < ch * CELL; y++) for (let x = 2, k = (y * w + 2) * 3, r = Math.floor(y / CELL); x < cw * CELL; x++, k += 3) {
      if (still[r * cw + Math.floor(x / CELL)] || Math.abs(luma(px, k) - luma(px, k - 6)) <= EDGE) continue;
      for (const o of sides(px, k)) { counts[tintA(px, o) * ch + r]!++; counts[tintB(px, o) * ch + r]!++; }
    }
    for (let t = 0; t < TINTS; t++) for (let r = 0; r < ch; r++) if (counts[t * ch + r]! >= 80) { seen[t]![r * n + i] = 1; much[t * ch + r]! += counts[t * ch + r]! / n; }
  }
  const picks = seen.flatMap((on, tint) => {
    // 한 줄과 두 줄이 섞이면 가운데 줄이 조금씩 옮겨 간다. 위아래 한 칸을 함께 센다
    const share = Array.from({length: ch}, (_, r) => { let k = 0; for (let i = 0; i < n; i++) if (on[r * n + i] || (r && on[(r - 1) * n + i]) || (r < ch - 1 && on[(r + 1) * n + i])) k++; return k / n; }), usual = middle(share);
    return share.flatMap((v, row) => (v >= 0.4 && v - usual >= 0.25 ? [{tint, row, /** 늘 나오면서 그 색의 가장자리가 많은 것부터 본다. 윤곽선이 번진 색은 적다 */ over: (v - usual) * Math.sqrt(much[tint * ch + row]!)}] : []));
  }).sort((a, b) => b.over - a.over), tried: typeof picks = [];
  for (const p of picks) if (tried.every((t) => Math.abs(t.row - p.row) > 4 || (t.tint !== p.tint && tried.filter((x) => Math.abs(x.row - p.row) <= 4).length < 5)) && tried.push(p) === 15) break;
  // 작은 출처 글도 같은 자리에 나온다. 자막은 더 크고 더 자주 보인다
  let found: {good: Box[]; letter: number; tint: number} | null = null;
  for (const {tint, row} of tried) { const boxes = await boxesAt(tint, row); if (boxes && (!found || scoreOf(boxes) > scoreOf(found))) found = {...boxes, tint}; }
  if (!found) return null;
  const {good, letter, tint} = found;
  // 바뀌지 않는 쪽이 정렬이다
  const lefts = good.map((b) => b.left / w), rights = good.map((b) => b.right / w), centers = good.map((b) => (b.left + b.right) / 2 / w), dev = (all: number[]) => { const m = middle(all); return middle(all.map((x) => Math.abs(x - m))); };
  const center = middle(centers), align = Math.abs(center - 0.5) < 0.04 || (h > w && Math.abs(center - SHORTS) < 0.03) ? 'center' as const : dev(lefts) <= dev(rights) ? (middle(lefts) < 0.4 ? 'left' as const : 'center' as const) : 'right' as const;
  return {...paintOf(frames, good, {w, h}, letter, tint), y: middle(good.map((b) => (b.top + b.bottom) / 2)) / h, top: middle(good.map((b) => b.top)) / h, bottom: middle(good.map((b) => b.bottom)) / h, align, letter: letter / h, lines: middle(good.map((b) => b.lines)), share: good.length / n, /** 근거는 처음, 가운데, 끝에서 하나씩 */ at: [0, good.length >> 1, good.length - 1].map((k) => second(frames[good[k]!.i]!.at))};

  function scoreOf({good, letter}: {good: Box[]; letter: number}) { return (good.length / n) * letter; }
  /** 그 색의 글자가 있는 상자를 화면마다 찾는다. 글자의 높이가 고르지 않으면 글이 아니라 무늬다 */
  async function boxesAt(tint: number, row: number): Promise<{good: Box[]; letter: number} | null> {
    const boxes: Box[] = [], of = tint < 512 ? tintA : tintB, edge = (px: Frame, k: number) => { if (Math.abs(luma(px, k) - luma(px, k - 6)) <= EDGE) return false; const [a, b] = sides(px, k); return of(px, a) === tint || of(px, b) === tint; };
    for (const [i, {px}] of frames.entries()) {
      if (i % 4 === 0) await rest(signal);
      const r0 = Math.max(0, row - 12), r1 = Math.min(ch, row + 13), cells = new Uint16Array(cw * ch);
      for (let y = r0 * CELL; y < r1 * CELL; y++) for (let x = 2, k = (y * w + 2) * 3; x < cw * CELL; x++, k += 3) if (edge(px, k)) cells[Math.floor(y / CELL) * cw + Math.floor(x / CELL)]!++;
      /** 그 줄에서 이어진 글자 칸의 처음과 끝. 낱말 사이 두 칸까지 잇는다 */
      const run = (r: number): [number, number] | null => {
        let best: [number, number] | null = null, from = -1, last = -9, filled = 0, most = 4;
        const end = () => { if (from >= 0 && filled > most && filled >= (last - from + 1) * 0.5) { most = filled; best = [from, last]; } };
        for (let c = 0; c < cw; c++) if (cells[r * cw + c]! >= CELL * CELL * 0.07 && !still[r * cw + c]) { if (c - last > 3) { end(); from = c; filled = 0; } filled++; last = c; }
        end();
        return best;
      };
      const runs = new Map(Array.from({length: r1 - r0}, (_, k) => [r0 + k, run(r0 + k)] as const)), hit = [row, row - 1, row + 1].find((r) => runs.get(r));
      if (hit === undefined) continue;
      let up = hit, low = hit, [left, right] = runs.get(hit)!;
      // 이어진 줄은 가로로 겹칠 때만 같은 자막이다
      const joins = (r: number) => { const x = runs.get(r); return x && x[0] <= right && x[1] >= left ? x : null; };
      for (let x; (x = joins(up - 1)); up--) { left = Math.min(left, x[0]); right = Math.max(right, x[1]); }
      for (let x; (x = joins(low + 1)); low++) { left = Math.min(left, x[0]); right = Math.max(right, x[1]); }
      // 칸보다 잘게: 글자의 가장자리가 있는 줄과 열만 남긴다
      const x0 = Math.max(2, (left - 1) * CELL), x1 = Math.min(w, (right + 2) * CELL), y0 = Math.max(0, (up - 1) * CELL), y1 = Math.min(h, (low + 2) * CELL), rows = new Uint16Array(y1 - y0), cols = new Uint16Array(x1 - x0);
      for (let y = y0; y < y1; y++) for (let x = x0, k = (y * w + x0) * 3; x < x1; x++, k += 3) if (edge(px, k)) { rows[y - y0]!++; cols[x - x0]!++; }
      const full = middle([...rows].filter((v) => v > 4)), parts: [number, number][] = [];
      rows.forEach((v, y) => { const p = parts.at(-1); if (v <= Math.max(3, full * 0.22)) return; if (p && y - p[1] <= Math.max(w, h) * 0.007) p[1] = y; else parts.push([y, y]); });
      const tall = Math.max(0, ...parts.map(([a, b]) => b - a + 1)), lines = parts.filter(([a, b]) => b - a + 1 > tall * 0.6), wide = [...cols].flatMap((v, x) => (v > 1 ? [x] : []));
      if (!lines.length || tall < h * 0.018 || tall > h * 0.14 || !wide.length) continue;
      boxes.push({i, left: x0 + wide[0]!, right: x0 + wide.at(-1)!, top: y0 + lines[0]![0], bottom: y0 + lines.at(-1)![1], letter: middle(lines.map(([a, b]) => b - a + 1)), lines: lines.length});
    }
    if (boxes.length < Math.max(4, n * 0.35)) return null;
    const letter = middle(boxes.map((b) => b.letter)), good = boxes.filter((b) => Math.abs(b.letter - letter) < letter * 0.25);
    return good.length < Math.max(4, boxes.length * 0.65, n * 0.3) ? null : {good, letter};
  }
}

/** 네모 안의 평균 색과 밝기의 흔들림 */
function patch(px: Frame, {w, h}: Size, x0: number, x1: number, y0: number, y1: number): {c: Rgb; rough: number} | null {
  const a = Math.max(0, Math.round(x0)), b = Math.min(w, Math.round(x1)), t = Math.max(0, Math.round(y0)), e = Math.min(h, Math.round(y1));
  if (b - a < 2 || e - t < 1) return null;
  let r = 0, g = 0, bl = 0, l = 0, l2 = 0, n = 0;
  for (let y = t; y < e; y++) for (let x = a, i = (y * w + a) * 3; x < b; x++, i += 3) { r += px[i]!; g += px[i + 1]!; bl += px[i + 2]!; const v = luma(px, i); l += v; l2 += v * v; n++; }
  return {c: [r / n, g / n, bl / n], rough: Math.sqrt(Math.max(0, l2 / n - (l / n) ** 2))};
}
/** 글자색, 배경, 윤곽선. 반투명한 배경은 뒤의 화면이 바뀔 때 덜 흔들린다. 그 줄어든 만큼이 진하기다 */
function paintOf(frames: {px: Frame}[], boxes: Box[], size: Size, letter: number, tint: number): Pick<Captioned, 'color' | 'back' | 'outlined'> {
  const {w} = size, up = middle(boxes.map((b) => b.top)) > letter * 3.4;
  /** 글자에서 letter의 몇 배만큼 떨어진 띠. 자막이 화면 위에 붙어 있으면 아래쪽을 본다 */
  const strip = (from: number, to: number) => (b: Box): [number, number, number, number] => (up ? [b.left, b.right, b.top - letter * to, b.top - letter * from] : [b.left, b.right, b.bottom + letter * from, b.bottom + letter * to]);
  /** 바로 둘레와, 그보다 조금 위의 화면을 화면마다 견준다 */
  const compare = (near: (b: Box) => [number, number, number, number], away: (b: Box) => [number, number, number, number]) => {
    const pairs = boxes.flatMap((b) => { const px = frames[b.i]!.px, a = patch(px, size, ...near(b)), o = patch(px, size, ...away(b)); return a && o ? [{a, o}] : []; });
    if (pairs.length < 4) return null;
    const lum = (c: Rgb) => 0.299 * c[0] + 0.587 * c[1] + 0.114 * c[2], out = pairs.map((p) => lum(p.o.c)), inn = pairs.map((p) => lum(p.a.c)), mo = mean(out), mi = mean(inn), v = mean(out.map((x) => (x - mo) ** 2));
    // 화면마다의 밝기가 거의 같으면 이 방법으로 알 수 없다. 칸 안의 거친 정도로 본다
    const slope = v > 60 ? mean(out.map((x, i) => (x - mo) * (inn[i]! - mi))) / v : mean(pairs.map((p) => p.a.rough)) / Math.max(1, mean(pairs.map((p) => p.o.rough)));
    const a = [0, 1, 2].map((k) => mean(pairs.map((p) => p.a.c[k]!))) as Rgb, o = [0, 1, 2].map((k) => mean(pairs.map((p) => p.o.c[k]!))) as Rgb;
    return {through: clip(slope, [0, 1.2]), /** 배경이 덮으면 사진의 잔무늬도 같은 만큼 옅어진다 */ rough: mean(pairs.map((p) => p.a.rough)) / Math.max(1, mean(pairs.map((p) => p.o.rough))), a, o, known: v > 60 || mean(pairs.map((p) => p.o.rough)) > 6};
  };
  // 배경은 글자에서 조금 떨어진 곳까지 있다. 글자의 윤곽선을 피해 바로 위와 아래를 본다
  const above = compare(strip(0.16, 0.28), strip(1.1, 1.7));
  // 사진 아래를 서서히 어둡게 한 것도 뒤가 덜 비친다. 배경은 한곳에서 뚝 끊긴다
  const steps = Array.from({length: 6}, (_, k) => compare(strip(0.16 + k * 0.2, 0.32 + k * 0.2), strip(2.6, 3.2))?.through ?? NaN).filter(Number.isFinite), fall = Math.max(...steps) - (steps[0] ?? 0), jump = Math.max(0, ...steps.slice(2).map((s, k) => s - steps[k]!));
  const inside = above && above.known && above.through < 0.62 && above.rough < 0.72 && jump > fall * 0.6 ? above : null;
  let back: Captioned['back'] = null;
  if (inside) {
    const edge = compare((b) => [w * 0.012, w * 0.045, b.top, b.bottom], (b) => { const [, , y0, y1] = strip(1.1, 1.9)(b); return [w * 0.012, w * 0.045, y0, y1]; }), opacity = clip(1 - inside.through, [0.05, 1]);
    back = {kind: edge && edge.through < 0.62 && gap(edge.a, inside.a) < 60 ? 'band' : 'box', opacity, color: inside.a.map((v, k) => clip((v - (1 - opacity) * inside.o[k]!) / opacity, [0, 255])) as Rgb};
  }
  // 글자 자리에만 많은 색. 색을 8단계로 나눠 둘레와 견준다
  const bins = (of: (b: Box) => [number, number, number, number]) => { const all = new Map<number, {n: number; c: Rgb}>(); let total = 0; for (const b of boxes) { const [x0, x1, y0, y1] = of(b).map(Math.round) as [number, number, number, number], px = frames[b.i]!.px; for (let y = Math.max(0, y0); y < Math.min(size.h, y1); y++) for (let x = Math.max(0, x0), i = (y * w + x) * 3; x < Math.min(w, x1); x++, i += 3) { const r = px[i]!, g = px[i + 1]!, bl = px[i + 2]!, key = (r >> 5) * 64 + (g >> 5) * 8 + (bl >> 5), old = all.get(key) ?? {n: 0, c: [0, 0, 0] as Rgb}; old.n++; old.c[0] += r; old.c[1] += g; old.c[2] += bl; all.set(key, old); total++; } } return {all, total}; };
  const text = bins((b) => [b.left, b.right, b.top, b.bottom]), other = bins(strip(1.1, 1.7));
  const more = [...text.all].map(([key, {n, c}]) => ({c: c.map((v) => v / n) as Rgb, more: n / text.total - (other.all.get(key)?.n ?? 0) / Math.max(1, other.total)})).filter((x) => x.more > 0.02 && (!inside || gap(x.c, inside.a) > 90)).sort((a, b) => b.more - a.more);
  const light = (c: Rgb) => 0.299 * c[0] + 0.587 * c[1] + 0.114 * c[2], bright = more.find((x) => light(x.c) > 120), dark = more.find((x) => light(x.c) < 70), own = ownOf();
  // 자리를 찾게 해 준 색이 글자색이다. 다만 그것이 배경의 색이거나, 밝은 글자의 짙은 윤곽선일 수 있다
  const fill = inside ? (own && gap(own, inside.a) > 90 ? own : more[0]?.c) : own && light(own) > 120 ? own : bright && bright.more > (more[0]?.more ?? 0) * 0.12 ? bright.c : own;
  return {back, color: fill ?? null, outlined: !inside && Boolean(fill && light(fill) > 120 && dark)};

  function ownOf(): Rgb | null {
    const sum: Rgb = [0, 0, 0], of = tint < 512 ? tintA : tintB;
    let k = 0;
    for (const b of boxes) { const px = frames[b.i]!.px; for (let y = b.top; y <= b.bottom; y++) for (let x = b.left, i = (y * w + x) * 3; x <= b.right; x++, i += 3) if (of(px, i) === tint) { k++; for (const c of [0, 1, 2] as const) sum[c] += px[i + c]!; } }
    return k ? (sum.map((v) => v / k) as Rgb) : null;
  }
}

/* ───────── 색감 ───────── */

export type Color = {/** 채도 0~1 */ rich: number; /** 붉은 쪽으로 기운 정도 */ warm: number};
function colorOf(f: Frame, {w, h}: Size, skip: [number, number] | null): Color | null {
  let rich = 0, warm = 0, n = 0;
  for (let y = 0; y < h; y += 2) { if (skip && y >= skip[0] && y < skip[1]) continue; for (let x = 0, i = y * w * 3; x < w; x += 2, i += 6) { const r = f[i]!, g = f[i + 1]!, b = f[i + 2]!, most = Math.max(r, g, b); if (most < 40) continue; rich += (most - Math.min(r, g, b)) / most; warm += (r - b) / most; n++; } }
  return n > 50 ? {rich: rich / n, warm: warm / n} : null;
}

/* ───────── 소리 ───────── */

export type Sounds = {/** 문장 사이의 쉼(초). 재지 못했으면 null */ gap: number | null; at: number[]; /** 말이 쉬는 동안에도 소리가 깔려 있다. 알 수 없으면 null */ music: boolean | null};
/** 0.1초마다의 세기에서 쉬는 곳을 찾는다. 말과 음악을 가려 듣는 것이 아니라 크기만 본다 */
export function soundsIn(parts: number[]): Sounds | null {
  const all = integrated(parts);
  if (all === null) return null;
  const level = parts.map((e) => (e > 0 ? Math.max(-70, -0.691 + 10 * Math.log10(e)) : -70)), sorted = [...level].sort((a, b) => a - b), at = (p: number) => sorted[Math.floor(p * (sorted.length - 1))]!, floor = at(0.04), high = at(0.8);
  if (high - floor < 8) return {gap: null, at: [], music: null};
  const line = floor + (high - floor) * 0.35, rests: {at: number; seconds: number}[] = [];
  for (let i = 0; i < level.length; ) { if (level[i]! >= line) { i++; continue; } const from = i; while (i < level.length && level[i]! < line) i++; if (from > 0 && i < level.length && i - from >= 2 && i - from <= 25) rests.push({at: from / 10, seconds: (i - from) / 10}); }
  // 말 속의 짧은 쉼이 섞이지 않게 긴 쪽의 가운데를 본다
  const long = rests.filter((r) => r.seconds >= middle(rests.map((x) => x.seconds)));
  return {gap: long.length >= 4 ? middle(long.map((r) => r.seconds)) : null, at: long.slice(0, 3).map((r) => r.at), music: rests.length < 4 ? null : floor > all - 32 ? true : floor < all - 40 ? false : null};
}

/* ───────── 모두 재기 ───────── */

export type Measured = {seconds: number; /** 실제로 본 길이 */ watched: number; side: Side; /** 밝기를 적는 방식이 보통 영상과 달라 색을 읽을 수 없다 */ hdr: boolean; caption: Captioned | null; color: Color | null; moves: {at: number; moved: Moved | null}[]; sounds: Sounds | null; /** 화면 둘레에 늘 검은 자리가 있다 */ framed: boolean; /** 늘 떠 있는 무늬가 있다 */ fixed: boolean; /** 적힌 길이보다 화면이 뚜렷이 일찍 끝난다 */ broken: boolean} & Turns;
type Probe = {streams?: {codec_type?: string; width?: number; height?: number; sample_aspect_ratio?: string; color_transfer?: string; disposition?: {attached_pic?: number}; side_data_list?: {rotation?: number}[]}[]; format?: {duration?: string}};
const tooSlow = () => new AppError('bad_file', '영상을 분석하는 데 너무 오래 걸려 멈췄습니다', '짧게 자르거나, H.264로 저장한 MP4 파일로 다시 넣어 주세요.');
const notVideo = () => new AppError('bad_file', '사용할 수 없는 영상 파일입니다', 'MP4, MOV, WebM, MKV 파일을 넣어 주세요.');
const minutes = (s: number) => (s >= 60 ? `${Math.floor(s / 60)}분${Math.round(s % 60) ? ` ${Math.round(s % 60)}초` : ''}` : `${Math.round(s)}초`);

/** file은 우리가 지은 이름이다. 형식을 정해 열고, 파일이 가리키는 다른 주소로는 가지 않는다 */
export async function measureFile(file: string, kind: 'mp4' | 'webm', dir: string, signal: AbortSignal, tell: (done: number) => void = () => {}): Promise<Measured> {
  const open = ['-protocol_whitelist', 'file', '-f', kind === 'mp4' ? 'mov' : 'matroska'];
  const {stdout} = await ff('ffprobe', ['-v', 'error', ...open, '-show_entries', 'stream=codec_type,width,height,sample_aspect_ratio,color_transfer:stream_disposition=attached_pic:stream_side_data=rotation:format=duration', '-of', 'json', file], {signal, seconds: limits.probe}).catch((e: unknown) => { signal.throwIfAborted(); throw isFull(e) ? e : e instanceof TooSlow ? tooSlow() : notVideo(); });
  const probe = JSON.parse(stdout) as Probe, video = probe.streams?.find((s) => s.codec_type === 'video' && !s.disposition?.attached_pic), sound = probe.streams?.some((s) => s.codec_type === 'audio') ?? false, seconds = Number(probe.format?.duration), [least, most] = LIMITS.video;
  if (!video?.width || !video.height) throw notVideo();
  if (!(seconds > 0)) throw new AppError('bad_file', '영상의 길이를 알 수 없습니다', '파일이 깨졌을 수 있습니다. 다른 파일을 넣어 주세요.');
  if (seconds < least) throw new AppError('bad_file', '영상이 너무 짧습니다', `${least}초보다 긴 영상을 넣어 주세요. 짧으면 장면 길이를 알 수 없습니다.`);
  if (seconds > most) throw new AppError('bad_file', '영상이 너무 깁니다', `${minutes(most)}까지 넣을 수 있습니다. 잘라서 넣어 주세요.`);
  const [sw = 1, sh = 1] = (video.sample_aspect_ratio ?? '1:1').split(':').map(Number), turned = Math.abs(video.side_data_list?.find((x) => x.rotation !== undefined)?.rotation ?? 0) % 180 === 90, a = video.width * (sw && sh ? sw / sh : 1), b = video.height, [fw, fh] = turned ? [b, a] : [a, b];
  if (Math.max(fw, fh) / Math.min(fw, fh) > 4) throw notVideo();
  const even = (n: number) => Math.max(16, Math.round(n / 2) * 2), sized = (long: number): Size => (fw >= fh ? {w: long, h: even((long * fh) / fw)} : {w: even((long * fw) / fh), h: long}), small = sized(SMALL), large = sized(LARGE), watched = Math.min(seconds, LIMITS.watch), every = Math.max(0.5, watched / STILLS);
  const stills = path.join(dir, 'stills.raw'), times = path.join(dir, 'stills.txt'), wav = path.join(dir, 'sound.wav'), bytes = small.w * small.h * 3, cells: Float32Array[] = [], grays: Gray[] = [], colors: Color[] = [], frame = Buffer.alloc(bytes);
  let filled = 0, count = 0;
  const seen = () => {
    cells.push(cellsOf(frame, small));
    if (count % KEEP === 0) { const px = new Uint8Array(small.w * small.h); for (let i = 0; i < px.length; i++) px[i] = luma(frame, i * 3); grays.push({at: count / RATE, px}); }
    if (count % RATE === 0) { const c = colorOf(frame, small, null); if (c) colors.push(c); }
    if (++count % RATE === 0) tell(Math.min(0.85, (count / RATE / watched) * 0.85));
  };
  const raw = (size: Size, rate: string) => ['-map', '0:v:0', '-vf', `scale=${size.w}:${size.h},format=rgb24`, '-r', rate, '-f', 'image2pipe', '-c:v', 'rawvideo'];
  // 한 번 풀면서 셋을 함께 받는다: 장면을 찾을 작은 화면, 자막을 볼 큰 화면, 소리
  await ffStream(['-y', '-v', 'error', '-t', String(watched), /* 작은 서버에서는 화면을 둘씩만 푼다. 4K를 푸는 메모리가 절반 아래로 준다 (docs/34 8장) */ ...(SERVER_MODE ? ['-threads', '2'] : []), ...open, '-i', file, ...raw(small, String(RATE)), 'pipe:1', ...raw(large, String(1 / every)), '-stats_enc_pre', times, '-stats_enc_pre_fmt', '{n} {ti}', stills, ...(sound ? ['-map', '0:a:0', '-ac', '1', '-ar', '16000', '-c:a', 'pcm_s16le', wav] : [])], {signal, seconds: limits.watch}, (chunk) => {
    for (let at = 0; at < chunk.length; ) { const n = Math.min(bytes - filled, chunk.length - at); chunk.copy(frame, filled, at, at + n); filled += n; at += n; if (filled === bytes) { filled = 0; seen(); } }
  }).catch((e: unknown) => { if (signal.aborted || isFull(e)) throw e; if (e instanceof TooSlow) throw tooSlow(); console.error(e); throw new AppError('bad_file', '파일이 깨져 있어 끝까지 읽을 수 없습니다', '재생이 되는지 확인하고 다른 파일을 넣어 주세요.'); });
  if (count < least * RATE * 0.8) throw new AppError('bad_file', '파일이 중간에 끊겨 있습니다', '파일을 다시 받아 넣어 주세요.');
  tell(0.88);
  const shots = readStills(stills, large, readTimes(fs.readFileSync(times, 'utf8'), Math.ceil(watched / every) + 2)), shown = count / RATE, broken = shown < watched * 0.9 && watched - shown > 2;
  const caption = await captionIn(shots, large, signal);
  tell(0.95);
  await rest(signal);
  const found = turnsIn(cells), {turns} = found, skip: [number, number] | null = caption && [caption.top * small.h - 4, caption.bottom * small.h + 4], cuts = [0, ...turns.map((t) => t.at), shown], moves: Measured['moves'] = [];
  for (let i = 1; i < cuts.length && moves.length < 60; i++) {
    const inner = grays.filter((g) => g.at >= cuts[i - 1]! + 0.4 && g.at <= cuts[i]! - 0.4), one = inner[0], two = inner.findLast((g) => one && g.at - one.at <= 1.5);
    if (one && two && two.at - one.at >= 1) moves.push({at: one.at, moved: movedIn(one, two, small, skip)});
    await rest(signal);
  }
  signal.throwIfAborted();
  const heard = sound && fs.existsSync(wav) ? soundsIn((await measureWav(wav, signal)).parts) : null;
  tell(1);
  // 가장자리가 모든 화면에서 검으면 화면을 꽉 채우지 않은 배치다
  const dark = (x0: number, x1: number, y0: number, y1: number) => shots.filter(({px}) => { const p = patch(px, large, x0, x1, y0, y1); return p && luma(Buffer.from(p.c), 0) < 14 && p.rough < 8; }).length >= shots.length * 0.95, {w, h} = large;
  const framed = shots.length > 5 && ((dark(0, w, 0, h * 0.03) && dark(0, w, h * 0.97, h)) || (dark(0, w * 0.025, 0, h) && dark(w * 0.975, w, 0, h)));
  // 장면마다 한 장씩 견준다
  const each = cuts.slice(1).flatMap((end, i) => { const at = (cuts[i]! + end) / 2, g = grays.find((x) => x.at >= at && x.at < end); return g ? [g] : []; });
  return {seconds, watched: broken ? shown : watched, side: fw >= fh ? 'landscape' : 'portrait', hdr: video.color_transfer === 'smpte2084' || video.color_transfer === 'arib-std-b67', ...found, caption, color: colors.length ? {rich: mean(colors.map((c) => c.rich)), warm: mean(colors.map((c) => c.warm))} : null, moves, sounds: heard, framed, fixed: hasFixed(each, small, skip), broken};
}
/** FFmpeg가 적어 준, 장마다의 원래 때(초). 드물게 뽑으면 정해 둔 간격과 한 칸까지 어긋난다 */
export function readTimes(text: string, count: number): (number | null)[] {
  const all = new Map(text.split('\n').map((l) => l.trim().split(' ')).filter(([k, t]) => k && t && Number.isFinite(Number(t))).map(([k, t]) => [Number(k), Math.max(0, Number(t))] as const));
  return Array.from({length: count}, (_, k) => all.get(k) ?? null);
}
/** 때를 모르는 화면은 근거로 보일 수 없어 쓰지 않는다 */
function readStills(file: string, {w, h}: Size, times: (number | null)[]) {
  const bytes = w * h * 3, fd = fs.openSync(file, 'r'), out: {at: number; px: Frame}[] = [];
  try { for (let k = 0; ; k++) { const px = Buffer.allocUnsafe(bytes); if (fs.readSync(fd, px, 0, bytes, k * bytes) < bytes) return out; const at = times[k]; if (at != null) out.push({at, px}); } } finally { fs.closeSync(fd); }
}

/* ───────── 템플릿의 값으로 ───────── */

const hex = (c: Rgb) => `#${c.map((v) => Math.round(clip(v, [0, 255])).toString(16).padStart(2, '0')).join('').toUpperCase()}`;
const COLOR_NAMES: [string, Rgb][] = [['흰색', [255, 255, 255]], ['검은색', [16, 19, 28]], ['노란색', [244, 211, 94]], ['빨간색', [200, 50, 58]], ['파란색', [52, 90, 200]], ['초록색', [40, 150, 90]], ['회색', [128, 128, 128]]];
export const nameOf = (c: Rgb) => COLOR_NAMES.reduce((a, b) => (gap(c, a[1]) <= gap(c, b[1]) ? a : b))[0];
/** 압축하며 조금 흐려진 흰색과 검은색은 제 색으로 본다 */
const clean = (c: Rgb): Rgb => (c.every((v) => v > 226) ? [255, 255, 255] : c.every((v) => v < 60) ? [16, 19, 28] : c);
const NONE = '확인하지 못했습니다. 직접 골라 주세요', HDR = 'HDR 영상이라 실제 색과 다르게 읽힙니다. 직접 골라 주세요';
/** 우리 영상에서 자막이 놓이는 자리의 비율로 옮긴다. 9곳에 가까우면 그 자리로 둔다 */
export function placeFrom(c: Pick<Captioned, 'y' | 'top' | 'align'>, side: Side): Look['caption']['place'] {
  const {area} = LAYOUT[side].caption, full = side === 'landscape' ? 1080 : 1920, of = (y: number) => (y * full - area.top) / (area.bottom - area.top), x = {left: 0, center: 0.5, right: 1}[c.align], upper = of(c.y) < 0.4;
  // 우리의 아래 줄은 상자의 아래를 맞춘다. 그보다 더 내려간 자막도 아래 줄이다
  const y = clip(of(upper ? c.top : c.y), [0, 1]), rows = side === 'landscape' ? [0.1, 0.5, 1] : [0.18, 0.5, 0.874], at = rows.findIndex((r) => Math.abs(r - y) < 0.13);
  if (at < 0) { const row = upper ? 0 : y < 0.7 ? 1 : 2, other = side === 'landscape' ? 'portrait' : 'landscape'; return {[side]: {x, y: round(y, 0.001)}, [other]: spotOf(row * 3 + x * 2, other)} as Look['caption']['place']; }
  return {landscape: spotOf(at * 3 + x * 2, 'landscape'), portrait: spotOf(at * 3 + x * 2, 'portrait')};
}

export function readingsOf(m: Measured): FromVideo {
  const {caption: c, turns, color, side, hdr, missed, vague} = m, out: Reading[] = [], told: Told[] = [], add = (field: Reading['field'], sure: Reading['sure'], text: string, change: LookPatch | null = null, at: number[] = [], pace: number | null = null) => out.push({field, sure, text, at, change, pace});
  if (c) {
    const place = placeFrom(c, side), sure = c.share > 0.6 ? 'sure' as const : 'guess' as const, name = spotName(place[side], side), paint = c.color && clean(c.color), b = c.back;
    add('place', sure, spotAt(place[side], side) < 0 ? `위에서 ${Math.round(c.y * 100)}%인 곳` : name, {caption: {place}}, c.at);
    // HDR이면 있다는 것만 옮기고, 색과 진하기는 처음 값으로 둔다
    if (b && hdr) add('back', 'guess', `${b.kind === 'band' ? '띠' : '상자'}. HDR 영상이라 색과 진하기는 기본값으로 둠. 직접 골라 주세요`, {caption: {back: {kind: b.kind}}}, c.at);
    else if (b) { const opacity = round(clip(b.opacity > 0.93 ? 1 : b.opacity, LIMITS.opacity), 0.05), back = clean(b.color); add('back', sure, `${b.kind === 'band' ? '띠' : '상자'}, ${nameOf(back)}, 진하기 약 ${Math.round(opacity * 100)}%`, {caption: {back: {kind: b.kind, color: hex(back), opacity}}}, c.at); }
    else add('back', 'guess', c.outlined && !hdr ? '배경 없음, 글자 둘레에 짙은 윤곽선' : '배경이 뚜렷하지 않음', {caption: {back: {kind: 'none'}}}, c.at);
    if (hdr) add('color', 'none', HDR); else if (paint) add('color', sure, nameOf(paint), {caption: {color: hex(paint)}}, c.at); else add('color', 'none', NONE);
    const base = LAYOUT[side].caption.size / (side === 'landscape' ? 1080 : 1920), size = round(clip(c.letter / 0.88 / base, LIMITS.size), 0.05);
    add('size', 'guess', `${Math.round(size * 100)}%`, {caption: {size}}, c.at);
  } else for (const field of ['place', 'back', 'color', 'size'] as const) add(field, 'none', field === 'place' ? '같은 자리에 되풀이해 나오는 자막을 찾지 못했습니다. 직접 골라 주세요' : NONE);
  add('font', 'none', '글꼴은 알아낼 수 없습니다. 어울리는 것을 직접 골라 주세요');

  if (hdr) add('tone', 'none', HDR);
  else if (color && color.rich < 0.045) add('tone', 'sure', TONES.mono, {tone: 'mono'});
  else if (color) { const tone = color.warm > 0.2 && color.rich < 0.5 ? 'warm' as const : color.rich < 0.3 ? 'film' as const : 'none' as const; add('tone', 'guess', `${TONES[tone]}에 가까움`, {tone}); } else add('tone', 'none', NONE);
  add('grain', 'none', '압축된 영상에서는 알아보기 어렵습니다. 직접 골라 주세요');

  // 처음과 끝의 잘린 장면은 빼고 센다
  const lengths = turns.slice(1).map((t, i) => t.at - turns[i]!.at);
  const few = Math.max(0.5, turns.length * 0.05), /** 세지 못한 곳이 센 곳보다 많으면 평균이 뜻이 없다 */ lost = missed > turns.length, fast = missed > few || lengths.filter((n) => n < LIMITS.shortest + 0.15).length > lengths.length * 0.2, unsure = fast || vague > few;
  if (lengths.length >= 2 && !lost) {
    const pace = second(mean(lengths)), kept = clip(pace, LIMITS.pace), why = [fast && '실제로는 더 빠를 수 있음', vague > few && '화면이 잠깐 가려진 것과 짧은 장면이 섞여 실제와 다를 수 있음', kept !== pace && `${kept}초로 맞춤`].filter(Boolean);
    add('pace', lengths.length >= 5 && !unsure ? 'sure' : 'guess', [`평균 ${unsure ? '약 ' : ''}${pace}초 (짧으면 ${second(Math.min(...lengths))}초, 길면 ${second(Math.max(...lengths))}초, 장면 약 ${turns.length + 1}개)`, ...why].join('. '), null, turns.slice(0, 3).map((t) => t.at), kept);
  } else add('pace', 'none', missed ? '장면이 너무 빨리 바뀌거나 화면 속의 움직임이 커서 세지 못했습니다. 직접 골라 주세요' : '장면이 바뀌는 곳을 찾지 못했습니다. 직접 골라 주세요');

  const seen = m.moves.flatMap(({at, moved}) => (moved ? [{at, ...moved}] : [])), most = (['none', 'in', 'out', 'pan', 'down'] as const).map((move) => ({move, all: seen.filter((s) => s.move === move)})).sort((a, b) => b.all.length - a.all.length)[0]!;
  if (seen.length >= 3 && most.all.length >= seen.length * 0.5) {
    const pace = lengths.length ? mean(lengths) : 3.2, power = round(clip((middle(most.all.map((s) => s.rate)) * pace) / (most.move === 'in' || most.move === 'out' ? 0.06 : 0.1), [0.3, LIMITS.power[1]]), 0.1);
    const held = m.fixed || m.framed;
    add('move', most.all.length >= seen.length * 0.7 && seen.length >= 5 && !held && !unsure ? 'sure' : 'guess', `${most.move === 'none' ? '움직임 없음' : `${MOVES[most.move]}, 세기 약 ${Math.round(power * 100)}%`} (${seen.length}개 장면 가운데 ${most.all.length}개)${held ? '. 늘 떠 있는 글이나 검은 테두리가 있어 실제 움직임은 더 클 수 있음' : ''}`, {move: most.move, ...(most.move !== 'none' && {power})}, most.all.slice(0, 3).map((s) => second(s.at)));
  } else add('move', 'none', '카메라의 움직임과 화면 속의 움직임을 가르지 못했습니다. 직접 골라 주세요');

  if (turns.length >= 3 && !lost) {
    const of = (kind: Turn['kind']) => turns.filter((t) => t.kind === kind), kinds = (['cut', 'dis', 'fade'] as const).map((kind) => ({kind, all: of(kind)})).sort((a, b) => b.all.length - a.all.length), [usual, next] = kinds as [(typeof kinds)[number], (typeof kinds)[number]], section = next.all.length ? next.kind : usual.kind, text = kinds.filter((k) => k.all.length).map((k) => `${TRANSITIONS[k.kind]} 약 ${k.all.length}곳`).join(', ');
    add('transition', usual.kind === 'cut' && !next.all.length && !unsure ? 'sure' : 'guess', `${text}${next.all.length ? `. 보통 장면은 ${TRANSITIONS[usual.kind]}, 구간은 ${TRANSITIONS[section]}으로 둠` : ''}`, {transition: {scene: {kind: usual.kind}, section: {kind: section}}}, (next.all.length ? next : usual).all.slice(0, 3).map((t) => second(t.at)));
  } else add('transition', 'none', NONE);

  const s = m.sounds;
  told.push({name: '말 사이 간격', text: s?.gap == null ? '확인하지 못했습니다' : `약 ${second(s.gap)}초. 편집의 “대사 뒤 간격”에서는 “${s.gap < 0.23 ? '짧게' : s.gap < 0.45 ? '보통' : '길게'}”에 가깝습니다`});
  told.push({name: '음악', text: !s ? '소리가 없는 영상입니다' : s.music === null ? '알 수 없습니다. 직접 들어 보세요' : s.music ? '말이 쉬는 동안에도 소리가 깔려 있어 음악이 있는 것으로 보입니다' : '말이 쉬면 조용해져 음악이 없는 것으로 보입니다'});
  if (m.framed) told.push({name: '화면 배치', text: '둘레에 검은 자리가 있습니다. 배치는 가져오지 않고 화면을 꽉 채웁니다'});
  if (m.broken) told.push({name: '본 범위', text: `길이는 ${minutes(m.seconds)}로 적혀 있지만 화면은 앞의 ${minutes(m.watched)}까지만 나옵니다. 파일이 중간에 끊겼을 수 있습니다`});
  else if (m.watched < m.seconds) told.push({name: '본 범위', text: `전체 ${minutes(m.seconds)} 가운데 앞의 ${minutes(m.watched)}만 봤습니다`});
  return {readings: out, told};
}

/* ───────── 받기 ───────── */

type Now = {done: number; step: 'send' | 'measure'};
/** 사람마다 지금 재는 것 */
const now = new Map<string, Now>();
/** 화면이 물어보는 진행 정도. 자기 것만 안다 */
export const measuring = (): Now | null => now.get(account().id) ?? null;
const MB = 1024 * 1024;

/** 파일을 받아 재고 지운다. 한 사람이 한 번에 하나만 한다. 서버에서는 재는 동안 무거운 일의 줄에 선다 */
export async function measureVideo(body: ReadableStream<Uint8Array>, size: number | null, signal: AbortSignal): Promise<FromVideo> {
  const {id: who} = account(), at = (done: number, step: Now['step']) => void now.set(who, {done, step});
  const big = () => new AppError('bad_file', '파일이 너무 큽니다', `${LIMITS.videoSize / 1000}GB보다 작은 영상을 넣어 주세요.`), dir = path.join(TEMP, `measure-${randomBytes(6).toString('hex')}`), part = path.join(dir, 'video');
  if (size !== null && size > LIMITS.videoSize * MB) throw big();
  // 몇 GB를 다 받은 뒤에 거절하지 않는다
  await heavyGuard()();
  while (now.has(who)) await whenLetGo(() => now.has(who), () => new AppError('busy', '다른 영상을 분석하고 있습니다', '끝난 뒤 다시 넣어 주세요.'));
  assertTurns();
  assertDisk(size ?? 0);
  at(0, 'send');
  try {
    fs.mkdirSync(dir, {recursive: true});
    let got = 0;
    await pipeline(Readable.fromWeb(body), new Transform({transform(chunk: Buffer, _, next) { got += chunk.length; if (size) at(got / size, 'send'); next(got > LIMITS.videoSize * MB ? big() : null, chunk); }}), fs.createWriteStream(part), {signal});
    const head = Buffer.alloc(16), fd = fs.openSync(part, 'r');
    try { fs.readSync(fd, head, 0, 16, 0); } finally { fs.closeSync(fd); }
    const kind = got ? kindOf(head) : null;
    if (kind !== 'mp4' && kind !== 'webm') throw notVideo();
    at(0, 'measure');
    return readingsOf(await inHeavy(() => { spendTurn('measure', null); return measureFile(part, kind, dir, signal, (done) => at(done, 'measure')); }, {signal, once: true}));
  } catch (e) {
    if (signal.aborted) throw new AppError('changed', '영상 분석을 취소했습니다', '받은 파일은 지웠습니다.');
    throw e;
  } finally {
    now.delete(who);
    fs.rmSync(dir, {recursive: true, force: true, maxRetries: 5, retryDelay: 100});
  }
}
