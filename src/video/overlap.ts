import type {Spot as Place9} from '../schema.ts';
import {COLUMNS, ROWS} from '../look.ts';
import {FPS, isTold, shownCredit, SIZE, type AssetOf, type MapShape, type Orientation} from './input.ts';
import {measureWith} from './measure.ts';
import type {FilmProps} from './Film.tsx';
import {captionBox, LINE, SAFE, type Box, type Channel, type Spot} from './template.ts';
import {captionsOf, runsOf, type CaptionPart, type Scene} from './timeline.ts';
import {markPlace, markWhen, paintWhen, pointWhen, routePlace, routeWhen, saidIn, type MarkPlace, type RoutePlace, type RouteWhen, type When} from './graphic.ts';

/** 화면에 있는 글자의 자리를 그리지 않고 계산한다. 자막과 겹치는 장면을 알리는 데 쓴다. 완성 검사는 실제로 그려진 자리를 따로 잰다 */

const mix = (a: number, b: number, p: number) => a + (b - a) * p;
type Size = {width: number; height: number};

/** 지도의 이름이 놓이는 자리. near는 다가간 정도(0~1)다. 그리는 쪽(Picture)도 이것을 쓴다 */
export function mapLabels({region, point, from, to}: AssetOf<'map'>, shape: MapShape, box: Size, portrait: boolean, left0: number, near: number) {
  const squeeze = Math.cos((from[1] * Math.PI) / 180);
  // 처음에는 말하는 곳이 다 보이고, 지점이 있으면 그쪽으로 다가간다
  const start = Math.min((box.width * (portrait ? 0.8 : 0.56)) / (shape.span[0] * squeeze), (box.height * (portrait ? 0.36 : 0.66)) / shape.span[1]);
  const scale = start * mix(1, point ? 1.5 : 1.12, near), origin = {x: box.width * (point && !portrait ? 0.56 : 0.5), y: portrait ? 760 : box.height * 0.47};
  const center = [mix(from[0], to[0], near), mix(from[1], to[1], near)] as const;
  const at = ([lon, lat]: readonly [number, number]) => [origin.x + (lon - center[0]) * scale * squeeze, origin.y - (lat - center[1]) * scale] as const;
  const [px, py] = point ? at(point.at) : [0, 0], [rx, ry] = at(region.at), size = portrait ? 64 : 60, wide = point ? measureWith('Pretendard', 700)(point.text) * size : 0, safeEnd = portrait ? 888 - left0 : box.width - 60;
  // 지점의 이름은 왼쪽에 적고, 왼쪽이 모자라면 오른쪽에 적는다
  const left = px - 36 - wide > 48 ? px - 36 - wide : Math.min(px + 36, safeEnd - wide);
  const labelWide = measureWith('Pretendard', 600)(region.text) * 40, labelAt = Math.min(Math.max(48, rx - labelWide / 2), safeEnd - labelWide);
  // 지점과 지역의 이름이 겹치면 지역의 이름을 아래로 내린다
  const crossing = point && labelAt < left + wide + 16 && labelAt + labelWide > left - 16 && Math.abs(ry - py) < 64, labelTop = (crossing ? py + 64 : ry) - 24;
  return {at, px, py, size, left, wide, labelAt, labelTop, labelWide};
}

/** 문서 종이의 자리와 글자 크기 */
export function paperOf({before, highlight, after, original}: AssetOf<'document'>, box: Size, portrait: boolean) {
  const long = (before + highlight + after).length + (original?.length ?? 0) / 2, base = portrait ? 42 : Math.round(box.width / 36), size = Math.max(portrait ? 30 : 32, base * (long > 330 ? 0.72 : long > 210 ? 0.85 : 1));
  return portrait ? {size, left: 48, width: box.width - 48, top: 470, pad: {top: 32, right: 192, bottom: 36, left: 28}}
    : {size, left: box.width * 0.07, width: box.width * 0.86, top: box.height * 0.13, pad: {top: box.height * 0.045, right: box.width * 0.05, bottom: box.height * 0.055, left: box.width * 0.05}};
}
const BIG: [string, number][] = [['조', 1e12], ['억', 1e8], ['만', 1e4]], SMALL: [string, number][] = [['천', 1e3], ['백', 1e2], ['십', 10]];
const DIGITS = '(?:\\d{1,3}(?:,\\d{3})+|\\d+)(?:\\.\\d+)?', numberIn = (t: string) => Number(t.replaceAll(',', ''));
/** 1만보다 작은 자리: "3천 5백", "7,551", "천", "2.5천" */
const LOW = `(?:(?:${DIGITS})?\\s*[천백십]\\s*)*(?:${DIGITS})?`, WHOLE = new RegExp(`^${LOW}\\s*(?:조\\s*${LOW})?\\s*(?:억\\s*${LOW})?\\s*(?:만\\s*${LOW})?`);
/** 아랫자리의 값. 자리의 차례가 틀리거나 위의 자리를 넘으면 null이다 */
function low(text: string): number | null {
  let sum = 0, last = Infinity;
  for (const [, n, unit] of text.matchAll(new RegExp(`(${DIGITS})?\\s*([천백십])?`, 'g'))) {
    if (n === undefined && unit === undefined) continue;
    const size = SMALL.find(([name]) => name === unit)?.[1] ?? 1, value = (n === undefined ? 1 : numberIn(n)) * size;
    if (size >= last || value >= last || (last !== Infinity && !Number.isInteger(sum / last))) return null;
    sum += value;
    last = size;
  }
  return sum;
}
/** 차례나 때, 온도는 길이로 견주면 뜻이 달라진다. "분의"와 "반"은 수가 더 있다는 뜻이다 */
const NOT_LENGTH = /^(?:위|등|등급|급|호|호선|번째|세기|시|월|도|℃|°C|°F|학년)$|분의|반$/;
/** "1억 5천만 원"의 값과 단위. 하나의 수로 확실히 읽을 수 없으면 null이다. 음수, 범위, 분수, "1시간 20분"이 그렇다 */
export function amountOf(text: string): {n: number; unit: string} | null {
  const [, money = '', body = ''] = /^(?:약\s*)?([$€£¥₩]?)\s*(.*)$/s.exec(text.normalize('NFC').trim()) ?? [], found = splitUnits(body);
  if (!found || /^\d{4}\s*년$/.test(body)) return null;
  const unit = body.slice(found.length).trim().replace(/^여\s*/, '');
  return /^(?:[\p{L}%‰°℃²³]+(?:\/[\p{L}²³]+)?)?$/u.test(unit) && !NOT_LENGTH.test(unit) ? {n: found.n, unit: money + unit} : null;
}
function splitUnits(body: string): {n: number; length: number} | null {
  // 큰 단위마다 앞의 글을 값으로 읽는다. 단위가 없는 마지막 글은 1의 자리다
  const whole = WHOLE.exec(body)![0], parts = whole.split(/([조억만])/);
  let sum = 0, last = Infinity;
  for (let i = 0; i < parts.length; i += 2) {
    const said = parts[i]!.trim(), size = BIG.find(([name]) => name === parts[i + 1])?.[1] ?? 1, value = said ? low(said) : size > 1 ? 1 : 0;
    // "만 20세"의 만은 수가 아니고, "1.5억 3천만"은 읽는 법이 둘이다
    if (value === null || (last !== Infinity && value * size >= last) || (!said && size > 1 && parts.slice(i + 2).join('').trim()) || (last !== Infinity && value > 0 && !Number.isInteger(sum / last))) return null;
    sum += value * size;
    last = size;
  }
  return /[\d조억만천백십]/.test(whole) ? {n: sum, length: whole.length} : null;
}
/** 견주는 두 막대의 길이(가장 긴 것이 1). 단위가 다르거나 읽을 수 없으면 막대를 그리지 않는다 */
export function barsOf(value: string, versus: string): [number, number] | null {
  const a = amountOf(value), b = amountOf(versus), most = Math.max(a?.n ?? 0, b?.n ?? 0);
  return a && b && a.unit === b.unit && most > 0 ? [a.n / most, b.n / most] : null;
}
/** 큰 숫자의 자리와 글자 크기 */
export function numberOf({value, versus}: Pick<AssetOf<'number'>, 'value' | 'versus'>, box: Size, portrait: boolean, left0: number, /** 견주는 화면은 템플릿의 자막 글꼴을 쓴다 */ {family, weight}: Channel['caption']['font']) {
  const side = portrait ? 64 : 110, width = (portrait ? 888 - left0 : box.width - side) - side;
  return {side, width, label: portrait ? 46 : 50, size: Math.min(portrait ? (versus ? 190 : 230) : versus ? 220 : 270, width / (versus ? measureWith(family, weight) : measureWith('Pretendard', 700))(value)), middle: portrait ? 720 : box.height * 0.46};
}

export type Word = {name: string; box: Box};
const spotBox = ({x, baseline, size, align, width, lines}: Spot, text: string): Box => {
  const full = measureWith('Pretendard', 600)(text) * size, wide = Math.min(width, full), rows = Math.min(lines, Math.ceil(full / width));
  return {x: align === 'left' ? x : x - wide, y: baseline - size * 0.86, width: wide, height: size * (0.86 + 0.2 + (rows - 1) * 1.2)};
};
/** 이 장면에 자막 말고 있는 글자 */
function wordsOf({channel, orientation, assets, maps}: FilmProps, pick: string | null, graphic: Graphic | null): Word[] {
  const asset = pick ? assets[pick] : undefined, portrait = orientation === 'portrait', {picture, logo, credit} = channel, out: Word[] = [], {mark, route} = graphic ?? {};
  if (mark) out.push({name: '사진 위 표시', box: mark.place.box}, ...(mark.place.name ? [{name: '사진 위 표시', box: mark.place.name.box}] : []));
  if (route) out.push(...[...route.place.stops.map((s) => s.name.box), ...(route.place.note ? [route.place.note.box] : [])].map((box) => ({name: '지도 이름', box})));
  if (logo) out.push({name: '로고', box: 'box' in logo ? logo.box : spotBox(logo.spot, logo.text)});
  const said = asset && isTold(asset, credit.shown) && shownCredit(asset.credit, credit.lines);
  if (said) out.push({name: '출처', box: spotBox(credit, said)});
  if (asset?.kind === 'map' && maps[pick!]) {
    const m = mapLabels(asset, maps[pick!]!, picture, portrait, picture.x, 1);
    out.push({name: '지도 이름', box: {x: m.labelAt, y: m.labelTop, width: m.labelWide, height: 48}});
    if (asset.point) out.push({name: '지도 이름', box: {x: m.left, y: m.py - m.size * 0.6, width: m.wide, height: m.size * 1.2}});
  }
  if (asset?.kind === 'number') {
    const n = numberOf(asset, picture, portrait, picture.x, channel.caption.font), wide = Math.max(measureWith('Pretendard', 600)(asset.label) * n.label, measureWith('Pretendard', 700)(asset.value) * n.size), rows = Math.ceil((measureWith('Pretendard', 600)(asset.label) * n.label) / n.width), height = rows * n.label * 1.3 + n.size * 1.2 + (asset.versus ? n.label * 1.3 + 124 : 32);
    out.push({name: '큰 숫자', box: {x: n.side, y: n.middle - height / 2, width: Math.min(n.width, wide), height}});
  }
  if (asset?.kind === 'document') {
    const p = paperOf(asset, picture, portrait), inner = p.width - p.pad.left - p.pad.right, rows = (text: string, size: number) => Math.ceil((measureWith('Pretendard', 600)(text) * size * 1.04) / inner);
    const body = rows(asset.before + asset.highlight + asset.after, p.size) * p.size, more = asset.original ? p.size * 0.5 + rows(`우리말로 옮김 원문: ${asset.original}`, p.size * 0.72) * p.size * 0.72 * 1.5 : 0;
    out.push({name: '문서 글', box: {x: p.left + p.pad.left, y: p.top + p.pad.top, width: inner, height: p.size * 0.8 * 1.5 + p.size * 0.3 + body * 1.5 + more}});
  }
  return out;
}

export const measureOf = ({font}: Channel['caption']) => measureWith(font.family, font.weight);
/** 자막 하나의 상자. 화면에 그리는 것과 같은 계산이다 */
export function boxOf({caption}: Channel, spot: Place9, part: Pick<CaptionPart, 'lines'>): Box {
  const measure = measureOf(caption);
  return captionBox(caption, spot, part.lines.length, Math.min(caption.width, Math.max(...part.lines.map(measure)) * caption.size));
}
type Drawing = Pick<FilmProps, 'channel' | 'orientation' | 'timeline' | 'assets' | 'maps'>;
/** 화면 하나에 그릴 표시와 경로의 자리와 때. reveal은 지도의 지점이나 문서의 형광 칠이 나타나는 때다 */
export type Graphic = {mark: {place: MarkPlace; when: When} | null; route: {place: RoutePlace; when: RouteWhen} | null; reveal: When | null};
/** part는 이어지는 장면(run)의 한 조각이다. 이름은 그동안 나오는 자막과 로고, 출처를 피해 놓는다 */
export function graphicOf({channel, orientation, timeline, assets, maps}: Drawing, captions: CaptionPart[], run: Scene, part: {media: string | null; from: number; frames: number}, placeOf = (s: Scene): Place9 => s.look?.place[orientation] ?? channel.caption.place): Graphic {
  const asset = part.media ? assets[part.media] : undefined, from = run.from + part.from, seconds = part.frames / FPS, out: Graphic = {mark: null, route: null, reveal: null}, mark = part.from === 0 && asset?.kind === 'photo' ? run.mark : null;
  if (asset?.kind === 'map' || asset?.kind === 'document') { const said = saidIn(timeline.scenes, from, part.frames); return {...out, reveal: (asset.kind === 'map' ? pointWhen : paintWhen)(asset.said, said, seconds)}; }
  if (!asset || (!mark && asset.kind !== 'route')) return out;
  const said = saidIn(timeline.scenes, from, part.frames), {picture, logo, credit, caption} = channel, told = isTold(asset, credit.shown) && shownCredit(asset.credit, credit.lines), byId = new Map(timeline.scenes.map((s) => [s.id, s]));
  const taken = [
    ...captions.filter((c) => c.from < from + part.frames && c.from + c.frames > from && !byId.get(c.scene)!.look?.hidden).map((c) => { const b = boxOf(channel, placeOf(byId.get(c.scene)!), c); return caption.back.kind === 'band' ? {...b, x: 0, width: SIZE[orientation].width} : b; }),
    ...(logo ? ['box' in logo ? logo.box : spotBox(logo.spot, logo.text)] : []), ...(told ? [spotBox(credit, told)] : []),
  ], where = {screen: picture, portrait: orientation === 'portrait', safe: SAFE[orientation], taken};
  if (asset.kind === 'route') { const shape = maps[part.media!]; return shape ? {...out, route: {place: routePlace(asset, shape, where), when: routeWhen(asset.stops, said, seconds)}} : out; }
  const place = asset.kind === 'photo' && mark ? markPlace(mark, asset, run.focus, where) : null;
  return place ? {...out, mark: {place, when: markWhen(mark!, said, seconds)}} : out;
}
/** 장면의 자료. 잠깐 넣은 것은 그 시점부터 장면 끝까지 보인다 */
export function partsOf({pick, insert, frames, tail}: Scene) {
  const at = insert ? Math.round(insert.at * FPS) : frames;
  return insert && at > 0 && at < frames ? [{media: pick, from: 0, frames: at, tail: 0}, {media: insert.media, from: at, frames: frames - at, tail}] : [{media: pick, from: 0, frames, tail}];
}
const crosses = (a: Box, b: Box) => Math.min(a.x + a.width, b.x + b.width) - Math.max(a.x, b.x) > 2 && Math.min(a.y + a.height, b.y + b.height) - Math.max(a.y, b.y) > 2;

/** 자막이 다른 글자와 겹치는 장면. spot은 옮겨 볼 자리, only는 볼 장면 하나다 */
export function hitsOf(props: FilmProps, {spot, only}: {spot?: Place9; only?: string} = {}): Map<string, string[]> {
  const {timeline, channel, orientation} = props, {caption} = channel, parts = captionsOf(timeline, caption, measureOf(caption)), out = new Map<string, string[]>(), runs = runsOf(timeline.scenes);
  for (const s of timeline.scenes) {
    if (s.look?.hidden || (only && s.id !== only)) continue;
    // 띠는 화면 끝에서 끝까지 덮는다
    const place = spot ?? s.look?.place[orientation] ?? caption.place, boxes = parts.filter((p) => p.scene === s.id).map((p) => boxOf(channel, place, p)).map((b) => (caption.back.kind === 'band' ? {...b, x: 0, width: SIZE[orientation].width} : b));
    const run = runs.find((r) => r.from <= s.from && s.from < r.from + r.frames)!, graphics = partsOf(run).map((p) => graphicOf(props, parts, run, p, (x) => (spot && x.id === s.id ? spot : x.look?.place[orientation] ?? caption.place)));
    const words = [...wordsOf(props, s.pick, graphics[0]!), ...(s.insert ? wordsOf(props, s.insert.media, graphics[1] ?? null) : [])], names = [...new Set(words.filter((w) => boxes.some((b) => crosses(b, w.box))).map((w) => w.name))];
    if (names.length) out.set(s.id, names);
  }
  return out;
}

/** 겹치지 않는 가장 가까운 자리. 같은 열의 위아래를 먼저 본다. 없으면 null이다 */
export function freeSpot(props: FilmProps, id: string): Place9 | null {
  const {orientation, channel, timeline} = props, now = timeline.scenes.find((s) => s.id === id)?.look?.place[orientation] ?? channel.caption.place, far = (p: Place9) => Math.abs(p.x - now.x) * 10 + Math.abs(p.y - now.y);
  const all = ROWS[orientation].flatMap((y) => COLUMNS.map((x) => ({x, y}))).sort((a, b) => far(a) - far(b));
  return all.find((spot) => !hitsOf(props, {spot, only: id}).size) ?? null;
}
