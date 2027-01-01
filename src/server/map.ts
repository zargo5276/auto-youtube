import fs from 'node:fs';
import path from 'node:path';
import type {Media} from '../schema.ts';
import type {MapShape} from '../video/input.ts';

/** 지도 자료(Natural Earth)에서 나라, 주, 도시의 자리와 모양을 찾는다. 출처와 조건은 maps/출처.txt */

type LonLat = [number, number];
type Area = {name: string; names: string[]; rings: LonLat[][]};
type Country = Area & {code: string};
type State = Area & {country: string};
type Place = [name: string, others: string[], country: string, region: string, lon: number, lat: number, people: number];

const read = <T>(name: string) => JSON.parse(fs.readFileSync(path.join(import.meta.dirname, 'maps', `${name}.json`), 'utf8')) as T;
let loaded: {countries: Country[]; states: State[]; places: Place[]} | undefined;
const data = () => (loaded ??= {countries: read('countries'), states: read('states'), places: read('places')});

const plain = (name: string) => name.normalize('NFD').replace(/\p{M}/gu, '').toLowerCase().replace(/[^\p{L}\p{N}]/gu, '');
/** "Lyon City"처럼 붙은 말을 뗀 이름도 찾아본다 */
const short = (name: string) => name.replace(/\b(special |metropolitan |autonomous )*(city|province|state|region|prefecture|county)\b|^(state|city|province|region) of /gi, '').replace(/-(do|si|gun)$/i, '').trim();
const ALIAS: Record<string, string> = {usa: 'unitedstatesofamerica', us: 'unitedstatesofamerica', unitedstates: 'unitedstatesofamerica', uk: 'unitedkingdom', greatbritain: 'unitedkingdom', korea: 'southkorea'};
function named<T>(list: T[], names: (item: T) => string[], wanted: string): T[] {
  for (const name of [wanted, short(wanted)]) {
    const key = ALIAS[plain(name)] ?? plain(name), found = key ? list.filter((item) => names(item).some((n) => plain(n) === key)) : [];
    if (found.length) return found;
  }
  return [];
}

type Bounds = [left: number, bottom: number, right: number, top: number];
const boundsOf = (points: LonLat[]): Bounds => points.reduce<Bounds>(([l, b, r, t], [x, y]) => [Math.min(l, x), Math.min(b, y), Math.max(r, x), Math.max(t, y)], [180, 90, -180, -90]);
const sizeOf = ([l, b, r, t]: Bounds) => (r - l) * (t - b);
/** 멀리 떨어진 섬과 땅 때문에 본토가 작아지지 않게, 가장 큰 땅에서 이어지는 땅만으로 자리를 잡는다 */
function mainOf({rings}: Area, near: LonLat | null): Bounds {
  const all = rings.map(boundsOf).sort((a, b) => sizeOf(b) - sizeOf(a)), holds = near && all.find(([l, b, r, t]) => near[0] >= l && near[0] <= r && near[1] >= b && near[1] <= t);
  let main = holds ?? all[0]!, rest = all.filter((x) => x !== main && sizeOf(x) >= sizeOf(main) * 0.03);
  const reach = Math.max(main[2] - main[0], main[3] - main[1]) * 0.07;
  for (;;) {
    const close = rest.filter((x) => x[0] < main[2] + reach && x[2] > main[0] - reach && x[1] < main[3] + reach && x[3] > main[1] - reach);
    if (!close.length) return main;
    main = close.reduce<Bounds>((m, x) => [Math.min(m[0], x[0]), Math.min(m[1], x[1]), Math.max(m[2], x[2]), Math.max(m[3], x[3])], main);
    rest = rest.filter((x) => !close.includes(x));
  }
}
const middle = ([l, b, r, t]: Bounds): LonLat => [(l + r) / 2, (b + t) / 2];
const round = ([x, y]: LonLat): LonLat => [Math.round(x * 100) / 100, Math.round(y * 100) / 100];

/** 저장하는 이름. 주는 "나라/주"로 적는다. 조지아처럼 나라와 주의 이름이 같은 곳이 있다 */
function areaOf(highlight: string): Area | undefined {
  const [country, state] = highlight.split('/');
  return state ? data().states.find((s) => s.country === country && s.name === state) : data().countries.find((c) => c.name === country);
}

export type MapAsk = {country: string; region: string; place: string; region_label: string; place_label: string};
/** 지도에 그릴 자리. 하나라도 찾지 못하면 null이고, 그 장면은 사진을 찾는다. 틀린 곳을 가리키지 않는다 */
export function locate(ask: MapAsk) {
  const country = named(data().countries, (c) => c.names, ask.country)[0];
  if (!country) return null;
  const state = ask.region ? named(data().states.filter((s) => s.country === country.name), (s) => s.names, ask.region)[0] : undefined;
  let point: LonLat | null = null;
  if (ask.place.trim()) {
    const all = named(data().places.filter((p) => plain(p[2]) === plain(country.name)), (p) => [p[0], ...p[1]], ask.place);
    const here = ask.region ? all.filter((p) => [ask.region, short(ask.region)].some((r) => plain(p[3]) === plain(r))) : [];
    const found = (here.length ? here : all).sort((a, b) => b[6] - a[6])[0];
    // 같은 이름의 도시가 여럿인데 어느 것인지 뚜렷하지 않으면 고르지 않는다
    if (!found || (all.length > 1 && !here.length && (ask.region || found[6] < all.toSorted((a, b) => b[6] - a[6])[1]![6] * 5))) return null;
    point = [found[4], found[5]];
  } else if (ask.region.trim() && !state) return null;
  const area = state ?? country, bounds = mainOf(area, point), from = middle(bounds);
  // 주의 모양이 없으면 나라를 칠하므로 이름도 나라의 것을 적는다
  const label = ask.region.trim() && !state ? new Intl.DisplayNames('ko', {type: 'region'}).of(country.code) ?? country.name : ask.region_label;
  return {
    region_label: label, place_label: point ? ask.place_label : '', highlight: state ? `${country.name}/${state.name}` : country.name, region_at: round(from), point_at: point,
    from: round(from), to: round(point ? [(from[0] + point[0] * 2) / 3, (from[1] + point[1] * 2) / 3] : from),
  };
}

/** 화면에 그릴 모양. 말하는 곳과 화면에 들어오는 이웃만 넘긴다 */
export function shapeOf({highlight, point_at}: {highlight: string; point_at: LonLat | null}): MapShape | undefined {
  const area = areaOf(highlight);
  if (!area) return undefined;
  const {countries, states} = data(), bounds = mainOf(area, point_at), wide = bounds[2] - bounds[0], tall = bounds[3] - bounds[1], reach = Math.max(wide, tall, 1) * 1.6;
  const inView = (ring: LonLat[]) => { const [l, b, r, t] = boundsOf(ring); return l < bounds[2] + reach && r > bounds[0] - reach && b < bounds[3] + reach && t > bounds[1] - reach; };
  const owner = 'country' in area ? (area as State).country : null, all: Area[] = owner ? [...countries.filter((c) => c.name !== owner), ...states.filter((s) => s.country === owner)] : countries;
  const shapes = all.map((a) => ({on: a === area, rings: a.rings.filter(inView)})).filter((s) => s.rings.length);
  return {shapes, span: [Math.max(wide, 0.5), Math.max(tall, 0.5)]};
}

/* ───────── 지도 경로 ───────── */

type Ask = {country: string; region: string; place: string; label: string};
type Stop = {label: string; highlight: string; at: LonLat};
/** 두 도시 사이가 이보다 가까우면 도시 안의 이동이고(km), 이보다 넓으면 평면 지도의 모양이 크게 틀어진다(도) */
const NEAR = 30, WIDE = 100, HIGH = 70;
function distance([a, b]: LonLat, [c, d]: LonLat) {
  const r = Math.PI / 180, h = Math.sin(((d - b) * r) / 2) ** 2 + Math.cos(b * r) * Math.cos(d * r) * Math.sin(((c - a) * r) / 2) ** 2;
  return 12742 * Math.asin(Math.sqrt(h));
}
/** 출발, 들른 곳, 도착의 자리. 도시를 하나라도 찾지 못하거나 평면 지도로 그릴 수 없는 길이면 null이다 */
export function locateRoute(asks: Ask[]): Stop[] | null {
  const stops = asks.flatMap((ask): Stop[] => { const got = ask.place.trim() && ask.label.trim() ? locate({...ask, region_label: ask.label, place_label: ask.label}) : null; return got?.point_at ? [{label: ask.label.trim(), highlight: got.highlight, at: got.point_at}] : []; });
  if (stops.length !== asks.length || stops.length < 2 || stops.length > 4) return null;
  const xs = stops.map((s) => s.at[0]), ys = stops.map((s) => s.at[1]);
  // 날짜선을 넘는 길은 경도의 차이가 크게 나와 여기서 함께 걸린다
  if (Math.max(...xs) - Math.min(...xs) > WIDE || Math.max(...ys.map(Math.abs)) > HIGH) return null;
  return stops.slice(1).every((s, i) => distance(stops[i]!.at, s.at) >= NEAR) ? stops : null;
}
/** 경로의 지도. 두 끝이 있는 곳과 화면에 들어오는 이웃을 넘긴다. 지금의 국경이라 옛 나라처럼 보이지 않게 땅을 따로 칠하지 않는다 */
function routeShape(stops: Stop[]): MapShape {
  const {countries, states} = data(), [l, b, r, t] = boundsOf(stops.map((s) => s.at)), squeeze = Math.cos((((b + t) / 2) * Math.PI) / 180), span: LonLat = [Math.max(r - l, 0.3), Math.max(t - b, 0.3)], reach = Math.max(span[0], span[1] / squeeze) * 2.4;
  const inView = (ring: LonLat[]) => { const [x, y, x2, y2] = boundsOf(ring); return x < r + reach && x2 > l - reach && y < t + reach && y2 > b - reach; };
  // 한 나라 안의 길이면 주의 경계까지 그린다
  const owner = new Set(stops.map((s) => s.highlight.split('/')[0]!)), inside = owner.size === 1 ? states.filter((s) => owner.has(s.country)) : [], all: Area[] = inside.length ? [...countries.filter((c) => !owner.has(c.name)), ...inside] : countries;
  return {shapes: all.map((a) => ({on: 'country' in a || owner.has(a.name), rings: a.rings.filter(inView)})).filter((s) => s.rings.length), span};
}

/** 그린 자료가 지도면 화면에 그릴 모양. 지도가 아니거나 모양을 찾지 못하면 undefined다 */
export const mapOf = ({drawn}: Pick<Media['media'][number], 'drawn'>): MapShape | undefined => (!drawn ? undefined : 'region_at' in drawn ? shapeOf(drawn) : 'stops' in drawn ? routeShape(drawn.stops) : undefined);
/** 쓰는 자료 가운데 지도의 모양을 번호마다 */
export const mapsOf = (media: Pick<Media['media'][number], 'id' | 'drawn'>[]): Record<string, MapShape> => Object.fromEntries(media.flatMap((m) => { const shape = mapOf(m); return shape ? [[m.id, shape]] : []; }));
