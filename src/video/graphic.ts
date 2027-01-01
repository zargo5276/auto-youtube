import type {Mark} from '../schema.ts';
import {FPS, type AssetOf, type MapShape} from './input.ts';
import {measureWith} from './measure.ts';
import type {Box} from './template.ts';
import {MARK_AT, POINT_AT, type Scene} from './timeline.ts';

/** 사진 위 표시와 지도 경로가 놓이는 자리, 그린 것이 나타나는 때. 그리지 않고 계산만 한다. 그리기(Picture), 겹침 검사(overlap), 효과음(sound)이 함께 쓴다 */

type Size = {width: number; height: number};
type Point = readonly [number, number];
const plain = (text: string) => text.normalize('NFC').replace(/[^\p{L}\p{N}]/gu, '');

/* ───────── 나타나는 때 ───────── */

/** at은 장면이 시작한 뒤 나타나기 시작하는 초다. still이면 장면이 짧아 처음부터 끝난 모습이다 */
export type When = {at: number; still: boolean};
/** 한 화면에서 말하는 글과 그때. from은 화면이 시작한 뒤 초다 */
type Said = {text: string; from: number; seconds: number}[];
/** 화면이 나오는 동안의 장면들. from과 frames는 영상 전체에서의 장이다 */
export const saidIn = (scenes: Scene[], from: number, frames: number): Said => scenes.filter((s) => s.from < from + frames && s.from + s.frames > from).map((s) => ({text: s.text, from: (s.said.from - from) / FPS, seconds: s.said.frames / FPS}));
/** 이 말을 하기 시작하는 초. 낱말마다의 시각이 없어 글자 수의 비율로 어림한다. 그 말이 없으면 null이다 */
export function timeOfWord(said: Said, word: string): number | null {
  const want = plain(word);
  for (const {text, from, seconds} of want ? said : []) { const all = plain(text), at = all.indexOf(want); if (at >= 0) return from + (seconds * at) / all.length; }
  return null;
}
/** 대사의 낱말 가운데 칠할 대목에 처음 나오는 것을 말하는 때. 조사가 달라도 찾게 낱말의 앞부분으로 견준다 */
function timeOfPassage(said: Said, passage: string): number | null {
  const all = plain(passage);
  for (const s of said) for (const word of s.text.split(/\s+/)) { const w = plain(word), stem = w.slice(0, Math.max(2, Math.ceil(w.length * 0.6))); if (stem.length > 1 && all.includes(stem)) return timeOfWord([s], word); }
  return null;
}
/** 다 나타난 모습이 적어도 이만큼(초) 남아야 한다 */
const REST = 1;
/** 말하는 때에 시작하되, 다 나타나고 1초가 남게 당긴다. 그만큼도 안 되는 짧은 장면이면 움직이지 않는다 */
const settle = (at: number, length: number, seconds: number, least: number, shortest: number): When => (seconds < shortest || seconds - REST - length < least ? {at: 0, still: true} : {at: Math.min(Math.max(at, least), seconds - REST - length), still: false});
/** 지도의 지점. 지도는 지점보다 0.7초 먼저 다가가기 시작해 0.6초 뒤에 멈춘다 */
export const AHEAD = 0.7;
export const pointWhen = (word: string | undefined, said: Said, seconds: number): When => (word === undefined ? {at: POINT_AT, still: false} : settle(timeOfWord(said, word) ?? POINT_AT, 0.6, seconds, 0.4, 2.5));
/** 문서의 형광 칠 */
export const paintWhen = (passage: string | undefined, said: Said, seconds: number): When => (passage === undefined ? {at: seconds * MARK_AT, still: false} : settle(timeOfPassage(said, passage) ?? seconds * MARK_AT, 0.6, seconds, 0.4, 2.5));
/** 표시는 선이 0.35초, 이름이 0.2초다 */
export const DRAW = 0.35, NAME = 0.2;
export const markWhen = ({name}: Pick<Mark, 'name'>, said: Said, seconds: number): When => settle(timeOfWord(said, name) ?? seconds * MARK_AT, DRAW + NAME, seconds, 0.2, 2.5);
/** 경로는 출발점 0.3초, 선 0.9초, 도착점 0.3초다 */
export const STOP = 0.3, GO = 0.9;
export type RouteWhen = {/** 출발점 */ from: number; /** 선이 뻗기 시작한다 */ line: number; /** 도착점 */ to: number; still: boolean};
export function routeWhen(stops: {text: string}[], said: Said, seconds: number): RouteWhen {
  const last = seconds - REST - STOP - GO, first = timeOfWord(said, stops[0]!.text), end = timeOfWord(said, stops.at(-1)!.text);
  if (seconds < 3.5 || last < STOP + 0.2) return {from: 0, line: 0, to: 0, still: true};
  const from = Math.min(Math.max(first ?? 0.3, 0.2), last - STOP), line = Math.min(Math.max((end ?? from + STOP + GO) - GO, from + STOP), last);
  return {from, line, to: line + GO, still: false};
}

/* ───────── 자리 ───────── */

/** 사진을 네모에 가득 채울 때의 배율과 왼쪽 위. focus가 눈길이 가는 자리에 온다. 자막이 아래에 있으면 가운데보다 조금 위다 */
export function coverOf({width: w, height: h}: Size, box: Size, portrait: boolean, [x, y]: Point, zoom = 1) {
  const k = Math.max(box.width / w, box.height / h) * zoom, target = portrait ? 0.38 : 0.45;
  const at = (size: number, full: number, focus: number, target: number) => Math.min(0, Math.max(size - full * k, size * target - focus * full * k));
  return {k, left: at(box.width, w, x, 0.5), top: at(box.height, h, y, target)};
}
/** 따로 정하지 않았을 때 눈길이 가는 자리 */
export const FOCUS = [0.5, 0.42] as const;

const crosses = (a: Box, b: Box, room = 0) => Math.min(a.x + a.width, b.x + b.width) - Math.max(a.x, b.x) > -room && Math.min(a.y + a.height, b.y + b.height) - Math.max(a.y, b.y) > -room;
const box = (x: number, y: number, width: number, height: number): Box => ({x, y, width, height});
type Area = {left: number; top: number; right: number; bottom: number};
/** 글자가 놓일 수 있는 곳(safe)에서 다른 글(taken)과 가리키는 것(object)을 피하는 첫 자리. 좁으면 글만 피하고, 그것도 안 되면 첫 자리이며 겹친다는 것은 overlap이 알린다 */
function freeBox(tries: Box[], safe: Area, taken: Box[], object: Box[] = []): Box {
  const inside = tries.map((b) => ({...b, x: Math.min(Math.max(b.x, safe.left), safe.right - b.width), y: Math.min(Math.max(b.y, safe.top), safe.bottom - b.height)}));
  // 안전한 자리로 많이 당겨진 것은 가리키는 것에서 멀어진 것이라 뒤로 미룬다
  const order = inside.map((b, i) => ({b, far: Math.abs(b.x - tries[i]!.x) + Math.abs(b.y - tries[i]!.y)})).sort((a, b) => a.far - b.far).map(({b}) => b);
  const clear = (from: Box[]) => order.find((b) => !from.some((t) => crosses(b, t, 10)));
  return clear([...taken, ...object]) ?? clear(taken) ?? order[0]!;
}
/** 서버가 그리는 작은 그림에는 글자를 잴 화면이 없어 한글의 폭으로 어림한다 */
const wideOf = (text: string, size: number, weight: 600 | 700) => Math.ceil((typeof document === 'undefined' ? text.length * 0.9 : measureWith('Pretendard', weight)(text)) * size) + 4;

export type Label = {text: string; size: number; box: Box};
export type MarkPlace = {kind: Mark['kind']; /** 가운데와 반지름(px) */ x: number; y: number; rx: number; ry: number; /** 가리키는 선의 시작. 이름 쪽이다 */ from: Point | null; name: Label | null; /** 표시가 차지하는 자리 */ box: Box};
/** 사진 위 표시의 자리. 사진과 같은 계산으로 옮긴다. 잘려 나가면 null이고 표시를 그리지 않는다 */
export function markPlace(mark: Mark, photo: Size, focus: Point | null, {screen, portrait, safe, taken}: {screen: Size; portrait: boolean; safe: Area; taken: Box[]}): MarkPlace | null {
  const {k, left, top} = coverOf(photo, screen, portrait, focus ?? FOCUS), x = left + mark.at[0] * photo.width * k, y = top + mark.at[1] * photo.height * k;
  const rx = Math.max(24, (mark.size[0] * photo.width * k) / 2), ry = Math.max(mark.kind === 'ring' ? 24 : 0, (mark.size[1] * photo.height * k) / 2), edge = 8;
  const area = mark.kind === 'underline' ? box(x - rx, y + ry - edge, rx * 2, edge * 2) : mark.kind === 'line' ? box(x - 12, y - 12, 24, 24) : box(x - rx - edge, y - ry - edge, (rx + edge) * 2, (ry + edge) * 2);
  if (area.x < 0 || area.y < 0 || area.x + area.width > screen.width || area.y + area.height > screen.height) return null;
  // 표시가 둘러싼 대상은 이름으로 가리지 않는다
  const object = box(x - rx, y - ry, rx * 2, ry * 2), base = {kind: mark.kind, x, y, rx, ry, from: null, name: null, box: area}, text = mark.name.trim();
  if (!text) return mark.kind === 'line' ? null : base;
  const size = portrait ? 56 : 52, w = wideOf(text, size, 700), h = size * 1.2, gap = mark.kind === 'line' ? 90 : 18, right = x + rx + gap, before = x - rx - gap - w, over = y - ry - gap - h, under = y + ry + gap;
  const tries = [...(mark.kind === 'underline' ? [box(x - w / 2, under, w, h)] : []), box(x - w / 2, over, w, h), box(right, y - h / 2, w, h), box(before, y - h / 2, w, h), box(x - w / 2, under, w, h), box(right, over, w, h), box(before, over, w, h), box(right, under, w, h), box(before, under, w, h)];
  const at = freeBox(tries, safe, taken, [object, area]);
  if (mark.kind !== 'line') return {...base, name: {text, size, box: at}};
  // 선은 이름의 가장 가까운 변에서 대상까지 곧게 간다
  const cx = Math.min(Math.max(x, at.x), at.x + at.width), cy = Math.min(Math.max(y, at.y), at.y + at.height), from: Point = [cx === x ? x : cx + (cx < x ? 12 : -12), cy === y ? y : cy + (cy < y ? 8 : -8)];
  return {...base, from, name: {text, size, box: at}, box: box(Math.min(x - 12, from[0]), Math.min(y - 12, from[1]), Math.abs(x - from[0]) + 24, Math.abs(y - from[1]) + 24)};
}

export type RoutePlace = {at: (p: Point) => Point; /** 지점과 이름. 출발부터 도착의 차례다 */ stops: {x: number; y: number; name: Label; /** 출발부터 여기까지의 길이가 전체의 얼마인가 */ part: number}[]; /** "실제 길이 아님". 아는 길이면 null */ note: Label | null; length: number};
export const NOTE = '실제 길이 아님';
/** 지도 경로의 자리. 모든 지점이 보이게 맞추고 그 뒤로 지도는 움직이지 않는다 */
export function routePlace({stops, solid}: AssetOf<'route'>, {span}: MapShape, {screen, portrait, safe, taken}: {screen: Size; portrait: boolean; safe: Area; taken: Box[]}): RoutePlace {
  const xs = stops.map((s) => s.at[0]), ys = stops.map((s) => s.at[1]), center = [(Math.min(...xs) + Math.max(...xs)) / 2, (Math.min(...ys) + Math.max(...ys)) / 2] as const, squeeze = Math.cos((center[1] * Math.PI) / 180);
  const origin = portrait ? {x: 468, y: 760} : {x: screen.width / 2, y: screen.height * 0.46}, scale = Math.min((screen.width * (portrait ? 0.56 : 0.6)) / (span[0] * squeeze), (screen.height * (portrait ? 0.24 : 0.4)) / span[1]);
  const at = ([lon, lat]: Point): Point => [origin.x + (lon - center[0]) * scale * squeeze, origin.y - (lat - center[1]) * scale], spots = stops.map((s) => at(s.at));
  const legs = spots.slice(1).map((p, i) => Math.hypot(p[0] - spots[i]![0], p[1] - spots[i]![1])), length = legs.reduce((n, x) => n + x, 0);
  // 선과 점을 작은 네모로 나눠, 이름이 그 위에 놓이지 않게 한다
  const line = legs.flatMap((long, i) => { const n = Math.max(1, Math.ceil(long / 24)), [a, b] = [spots[i]!, spots[i + 1]!]; return Array.from({length: n + 1}, (_, j) => box(a[0] + ((b[0] - a[0]) * j) / n - 10, a[1] + ((b[1] - a[1]) * j) / n - 10, 20, 20)); });
  const held = [...taken], path = [...line, ...spots.map(([x, y]) => box(x - 24, y - 24, 48, 48))], most = portrait ? 60 : 56;
  let used = 0;
  const placed = stops.map((s, i) => {
    const [x, y] = spots[i]!, end = i === 0 || i === stops.length - 1, size = end ? most : Math.round(most * 0.75), w = wideOf(s.text, size, 700), h = size * 1.2, away = i === stops.length - 1 ? spots[i - 1]! : spots[i + 1]!, left = box(x - 34 - w, y - h / 2, w, h), right = box(x + 34, y - h / 2, w, h), over = box(x - w / 2, y - 34 - h, w, h), under = box(x - w / 2, y + 34, w, h), corners = [left, right].flatMap((b) => [{...b, y: y - 24 - h}, {...b, y: y + 24}]);
    // 선이 뻗는 반대쪽에 먼저 적는다
    const sides = away[0] > x ? [left, right] : [right, left], levels = away[1] > y ? [over, under] : [under, over], flat = Math.abs(away[0] - x) > Math.abs(away[1] - y), name = {text: s.text, size, box: freeBox([...(flat ? [sides[0]!, ...levels, sides[1]!] : [levels[0]!, ...sides, levels[1]!]), ...corners], safe, held, path)};
    held.push(name.box);
    used += i ? legs[i - 1]! : 0;
    return {x, y, name, part: length ? used / length : 1};
  });
  if (solid) return {at, stops: placed, note: null, length};
  const longest = legs.indexOf(Math.max(...legs)), [a, b] = [spots[longest]!, spots[longest + 1]!], size = portrait ? 36 : 32, w = wideOf(NOTE, size, 600), h = size * 1.2, [mx, my] = [(a[0] + b[0]) / 2, (a[1] + b[1]) / 2];
  const ring = [20, 60, 110].flatMap((d) => [box(mx - w / 2, my + d, w, h), box(mx - w / 2, my - d - h, w, h), box(mx + d, my - h / 2, w, h), box(mx - d - w, my - h / 2, w, h), box(mx + d, my + d, w, h), box(mx - d - w, my + d, w, h), box(mx + d, my - d - h, w, h), box(mx - d - w, my - d - h, w, h)]);
  return {at, stops: placed, note: {text: NOTE, size, box: freeBox(ring, safe, held, path)}, length};
}
/** 0부터 upto까지 그린 선. 점선이면 한 칸씩 따로 준다. 꺾이는 곳에서도 칸의 길이가 이어진다 */
export function strokesOf(points: Point[], upto: number, dash: [on: number, off: number] | null): Point[][] {
  const out: Point[][] = [], legs = points.slice(1).map((b, i) => ({a: points[i]!, b, long: Math.hypot(b[0] - points[i]![0], b[1] - points[i]![1])})), cut = (from: number, to: number): Point[] => {
    const line: Point[] = [];
    let used = 0;
    for (const {a, b, long} of legs) {
      const s = Math.max(0, from - used), e = Math.min(long, to - used), on = (d: number): Point => [a[0] + ((b[0] - a[0]) * d) / long, a[1] + ((b[1] - a[1]) * d) / long];
      if (e > s) { if (!line.length) line.push(on(s)); line.push(on(e)); }
      used += long;
    }
    return line;
  };
  if (!dash) return upto > 0 ? [cut(0, upto)] : [];
  for (let from = 0; from < upto; from += dash[0] + dash[1]) out.push(cut(from, Math.min(upto, from + dash[0])));
  return out.filter((x) => x.length);
}
