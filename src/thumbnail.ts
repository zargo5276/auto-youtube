import type {Credit, Media, Project} from './schema.ts';

/**
 * 썸네일의 규칙: 쓸 수 있는 사진, 처음에 넣는 짧은 제목, 줄 나누기와 글자 크기, 배치 셋의 자리. 화면과 서버가 함께 쓴다.
 * 그리는 일은 브라우저가 한다(src/web/thumbnail.ts). AI를 부르지 않는다.
 */
type Item = Media['media'][number];
type Side = Project['format'];
export const THUMB = {/** 유튜브 도움말의 옛 한도. 지금은 더 크게 받지만 어디에나 올릴 수 있게 지킨다 */ bytes: 2_000_000, /** 글의 길이 */ most: 40, /** 휴대폰 목록에서 보이는 폭 */ phone: 168, /** 그 폭에서 읽히는 가장 작은 글자 */ read: 11} as const;
export const SIZE = {long: {w: 1280, h: 720}, short: {w: 1080, h: 1920}} as const;

/* ───────── 배치 ───────── */

export const LAYOUTS = ['full', 'half', 'band'] as const;
export type Layout = (typeof LAYOUTS)[number];
export const LAYOUT_NAMES: Record<Layout, string> = {full: '사진 가득', half: '반으로 나누기', band: '종이 띠'};
export const SPOTS = ['a', 'b', 'c'] as const;
export type Spot = (typeof SPOTS)[number];
/** 첫째가 처음 자리다. 오른쪽 아래는 유튜브가 영상 길이를 적는 곳이라 글을 두지 않는다 */
export const spotsOf = (layout: Layout, side: Side): {value: Spot; text: string}[] => layout === 'full'
  ? side === 'short' ? [{value: 'a', text: '아래'}, {value: 'b', text: '위'}, {value: 'c', text: '가운데'}] : [{value: 'a', text: '왼쪽 아래'}, {value: 'b', text: '왼쪽 위'}, {value: 'c', text: '오른쪽 위'}]
  : layout === 'half' && side === 'long' ? [{value: 'a', text: '왼쪽'}, {value: 'b', text: '오른쪽'}] : layout === 'half' ? [{value: 'a', text: '위'}, {value: 'b', text: '아래'}] : [{value: 'a', text: '아래'}, {value: 'b', text: '위'}];

export type Box = {x: number; y: number; w: number; h: number};
/** 사진과 글이 놓이는 네모. full은 글 상자의 어느 쪽에 붙일지도 정한다 */
export function placesOf(layout: Layout, spot: Spot, side: Side): {photo: Box; text: Box; /** 글 뒤의 면. 사진 가득은 줄마다 따로 깐다 */ panel: Box | null; right: boolean; /** 글 상자 안에서의 세로 자리 */ stick: 'top' | 'mid' | 'end'; lines: number; most: number} {
  const {w, h} = SIZE[side], first = spot === 'a', tall = side === 'short';
  if (layout === 'full') {
    const photo = {x: 0, y: 0, w, h};
    return tall ? {photo, text: {x: 70, y: spot === 'b' ? 150 : spot === 'c' ? 560 : 950, w: w - 140, h: 700}, panel: null, right: false, stick: spot === 'b' ? 'top' : spot === 'c' ? 'mid' : 'end', lines: 4, most: 190}
      : {photo, text: {x: spot === 'c' ? w - 48 - 900 : 48, y: first ? h - 44 - 360 : 44, w: 900, h: 360}, panel: null, right: spot === 'c', stick: first ? 'end' : 'top', lines: 3, most: 140};
  }
  if (layout === 'half') {
    if (tall) { const at = 800, panel = {x: 0, y: first ? 0 : h - at, w, h: at}; return {photo: {x: 0, y: first ? at : 0, w, h: h - at}, panel, text: {x: 76, y: panel.y + 90, w: w - 152, h: at - 180}, right: false, stick: 'mid', lines: 4, most: 200}; }
    const at = 590, panel = {x: first ? 0 : w - at, y: 0, w: at, h};
    return {photo: {x: first ? at : 0, y: 0, w: w - at, h}, panel, text: {x: panel.x + 44, y: 64, w: at - 84, h: h - 128}, right: false, stick: 'mid', lines: 4, most: 170};
  }
  const rim = 24, at = tall ? 560 : 268, photo = {x: rim, y: first ? rim : at, w: w - rim * 2, h: h - at - rim};
  return {photo, panel: {x: 0, y: 0, w, h}, text: {x: tall ? 64 : 48, y: first ? h - at + 20 : 20, w: tall ? w - 128 : w - 48 - 170, h: at - 40}, right: false, stick: 'mid', lines: tall ? 3 : 2, most: tall ? 190 : 150};
}

/* ───────── 글 ───────── */

const long = (text: string) => text.replace(/\s/g, '').length;
/** 처음에 넣는 제목. 긴 제목은 쉼표나 물음표에서 끊고, 그래도 길면 낱말에서 끊는다. 사람이 고쳐 쓸 첫 글이다 */
export function shortTitle(title: string, others: string[] = [], most = 18): string {
  const clean = (t: string) => t.replace(/\s+/g, ' ').trim(), whole = clean(title);
  if (long(whole) <= most) return whole;
  const part = whole.split(/(?<=[?!])\s+|[,:|]\s+|\s[-–—]\s/).map(clean).find((t) => long(t) >= 5 && long(t) <= most);
  if (part) return part;
  const other = others.map(clean).find((t) => t && long(t) <= most);
  if (other) return other;
  const words = whole.split(' ');
  let text = words.shift()!;
  for (const word of words) { if (long(`${text}${word}`) > most) break; text += ` ${word}`; }
  return text.slice(0, THUMB.most);
}

/** measure는 100px로 쓴 줄의 폭이다 */
export type Fitted = {size: number; lines: string[]};
/** 줄과 줄 사이. 글자 크기의 몇 배인가 */
export const LEAD = 1.2;
/** 상자에 가장 크게 들어가는 줄 나누기. 줄을 직접 바꾼 글은 그대로 두고 크기만 맞춘다 */
export function fit(text: string, box: {w: number; h: number}, {lines, most}: {lines: number; most: number}, measure: (line: string) => number): Fitted {
  const typed = text.split('\n').map((l) => l.trim()).filter(Boolean), words = (typed[0] ?? '').split(/\s+/).filter(Boolean);
  if (!words.length) return {size: most, lines: []};
  const sizeOf = (rows: string[]) => Math.floor(Math.min(most, box.h / (rows.length * LEAD), (box.w / Math.max(...rows.map(measure), 1)) * 100));
  if (typed.length > 1) return {size: sizeOf(typed), lines: typed};
  let best: Fitted = {size: 0, lines: []};
  for (let n = 1; n <= Math.min(lines, words.length); n++) { const rows = balanced(words, n, measure), size = sizeOf(rows); if (size > best.size) best = {size, lines: rows}; }
  return best;
}
/** 낱말을 n줄로 나누는 길 가운데 가장 긴 줄이 가장 짧은 것 */
function balanced(words: string[], n: number, measure: (line: string) => number): string[] {
  let best: string[] = [], widest = Infinity;
  const walk = (from: number, rows: string[]) => {
    const left = n - rows.length;
    if (left === 1) { const all = [...rows, words.slice(from).join(' ')], w = Math.max(...all.map(measure)); if (w < widest) { widest = w; best = all; } return; }
    for (let to = from + 1; to <= words.length - left + 1; to++) { const row = words.slice(from, to).join(' '); if (measure(row) >= widest) break; walk(to, [...rows, row]); }
  };
  walk(0, []);
  return best;
}
/** 휴대폰 목록의 폭으로 줄이면 몇 px인가 */
export const phoneSize = (size: number, side: Side) => (size * THUMB.phone) / (side === 'long' ? SIZE.long.w : /* 쇼츠는 같은 폭의 칸에 선다 */ SIZE.short.w);

/* ───────── 사진 ───────── */

/** 잘라 내고 글을 얹어도 되는 조건인가. 고치지 못하게 한 것(ND), 비상업(NC), 고친 것을 같은 조건으로 나눠야 하는 것(SA), 허락을 확인해야 하는 것은 뺀다 */
export const mayEdit = (m: Pick<Item, 'license' | 'use'>) => m.use !== 'ask' && !/\b(ND|NC|SA)\b|no[- ]?deriv|non[- ]?commercial|share[- ]?alike|변경\s*금지|비영리|동일\s*조건/i.test(m.license);
/** 완성 영상에 쓴 사진 가운데 썸네일에 쓸 수 있는 것과, 조건 때문에 뺀 수. 출처 목록에 있는 것만 보므로 설명 글에 출처가 반드시 있다 */
export function photosOf(credits: Pick<Credit, 'id'>[], media: Item[]): {photos: Item[]; held: number} {
  const used = credits.flatMap((c) => media.find((m) => m.id === c.id && m.kind === 'photo' && !m.drawn && m.file) ?? []), photos = used.filter(mayEdit);
  return {photos, held: used.length - photos.length};
}
/** 배치의 비율에 맞아 덜 잘리고 덜 늘어나는 사진을 고른다. 셋을 함께 견줘 가장 많이 잘리는 안부터 낫게 한다. 서로 다른 사진이 먼저지만, 세로 사진을 가로로 길게 자르느니 되풀이한다 */
export function firstPhotos(photos: Pick<Item, 'id' | 'width' | 'height'>[], side: Side, centers: Map<string, Center> = new Map()): Record<Layout, string | null> {
  const score = (layout: Layout, {width, height}: {width: number | null; height: number | null}) => { const {photo: {w, h}} = placesOf(layout, 'a', side), [a, b] = [width || w, height || h], scale = Math.max(w / a, h / b); return (w * h) / (a * b * scale * scale) / Math.max(1, scale); };
  /** 눈길 자리를 모르는 사진은 얼굴이 잘릴 수 있고, 그 자리가 낮은 사진은 사진 가득의 글에 가린다. 둘 다 뒤로 미룬다 */
  const safe = (layout: Layout, m: {id: string; width: number | null; height: number | null}) => {
    const center = centers.get(m.id), {photo} = placesOf(layout, 'a', side);
    if (!center) return centers.size ? 0.7 : 1;
    const size = {width: m.width || photo.w, height: m.height || photo.h}, c = cropOf(size, photo, null, center, aimOf(layout, 'a'));
    return layout === 'full' && (center[1] * size.height - c.y) / c.h > 0.48 ? 0.6 : 1;
  };
  // 배치마다 나은 여섯 장만 견준다
  const [full, half, band] = LAYOUTS.map((layout) => photos.map((m) => ({id: m.id, score: score(layout, m) * safe(layout, m)})).toSorted((a, b) => b.score - a.score).slice(0, 6)) as [Fit[], Fit[], Fit[]];
  let best: Record<Layout, string | null> = {full: null, half: null, band: null}, most = -Infinity;
  for (const f of full) for (const h of half) for (const b of band) {
    const all = [f.score, h.score, b.score], value = all.reduce((x, y) => x + y, 0) + Math.min(...all) - (3 - new Set([f.id, h.id, b.id]).size) * AGAIN;
    if (value > most + 1e-9) { most = value; best = {full: f.id, half: h.id, band: b.id}; }
  }
  return best;
}
type Fit = {id: string; score: number};
/** 같은 사진을 되풀이할 때 깎는 값 */
const AGAIN = 0.35;
/** 사진에서 눈길이 가는 곳. 장면에 저장된 focus(0~1)다 */
export type Center = readonly [x: number, y: number];
/** 사진에서 보일 네모. focus는 잘리는 쪽의 0~100이다. 정하지 않으면 center가 글을 피한 자리(aim)에 오고, 그것도 없으면 위아래는 사람의 얼굴이 있기 쉬운 위쪽, 좌우는 가운데다 */
export function cropOf(photo: {width: number; height: number}, {w, h}: {w: number; h: number}, focus: number | null, center: Center | null = null, /** 그 자리가 올 높이(0~1) */ aim = 0.45): Box & {/** 어느 쪽이 잘리는가 */ axis: 'x' | 'y' | null; focus: number} {
  const scale = Math.max(w / photo.width, h / photo.height), cw = w / scale, ch = h / scale, spare = {x: photo.width - cw, y: photo.height - ch}, axis = spare.x > 1 ? 'x' : spare.y > 1 ? 'y' : null,
    middle = center && axis && Math.min(100, Math.max(0, ((axis === 'x' ? center[0] * photo.width - cw / 2 : center[1] * photo.height - ch * aim) / spare[axis]) * 100)), at = focus ?? middle ?? (axis === 'y' ? 25 : 50);
  return {x: axis === 'x' ? (spare.x * at) / 100 : 0, y: axis === 'y' ? (spare.y * at) / 100 : 0, w: cw, h: ch, axis, focus: at};
}

/** 사진 가득은 글이 사진을 덮으므로 눈길이 가는 곳을 글의 반대쪽에 둔다 */
export const aimOf = (layout: Layout, spot: Spot) => (layout !== 'full' ? 0.45 : spot === 'a' ? 0.34 : 0.66);

/* ───────── 저장한 것과 처음 값을 합친 안 셋 ───────── */

export type Plan = {layout: Layout; text: string; media: string | null; spot: Spot; focus: number | null; center: Center | null};
export function plansOf(saved: Project['thumbnail'], {title, titles, photos, side, centers = new Map()}: {title: string; titles: string[]; photos: Item[]; side: Side; centers?: Map<string, Center>}): Plan[] {
  const first = firstPhotos(photos, side, centers), text = saved?.text ?? shortTitle(title, titles);
  return LAYOUTS.map((layout) => {
    const mine = saved?.looks[layout], media = mine?.media && photos.some((m) => m.id === mine.media) ? mine.media : first[layout], spot = spotsOf(layout, side).some((s) => s.value === mine?.spot) ? mine!.spot : 'a';
    return {layout, text, media, spot, focus: media === (mine?.media ?? first[layout]) ? (mine?.focus ?? null) : null, center: (media && centers.get(media)) || null};
  });
}
