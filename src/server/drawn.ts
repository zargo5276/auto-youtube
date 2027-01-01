import fs from 'node:fs';
import path from 'node:path';
import {within} from '../ai/checks.ts';
import type {Media, Research} from '../schema.ts';
import {NOTE, routePlace, strokesOf} from '../video/graphic.ts';
import {assetOf, DIM, SIZE, type Asset, type AssetOf, type MapShape} from '../video/input.ts';
import {channelOf, SAFE} from '../video/template.ts';
import {editPart, projectDir, readProject, readEdit, sha256} from './files.ts';
import {sameAmount, amountIn} from './amount.ts';
import {locate, locateRoute, mapOf} from './map.ts';
import {nextId, type Item} from './media.ts';
import type {Scene} from './view.ts';

/** 프로그램이 직접 그리는 자료: 지도, 문서, 숫자. 근거를 확인할 수 있을 때만 그린다 */

type Drawn = NonNullable<Item['drawn']>;
type About = Pick<Item, 'kind' | 'title' | 'description' | 'license' | 'credit' | 'page_url'> & {drawn: Drawn};
/** 숫자 뒤에 깔 사진 */
type Back = Pick<Item, 'id' | 'credit' | 'license' | 'file' | 'sha256' | 'width' | 'height' | 'received' | 'thumb'>;

const escape = (text: string) => text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
/** AI가 옮긴 대목을 원문에서 글자 그대로 찾는다. 띄어쓰기가 다르면 원문의 것을 쓴다 */
const exact = (part: string, whole: string) => (within(part, whole) ? new RegExp(part.trim().split(/\s+/).map(escape).join('\\s*')).exec(whole)?.[0] ?? null : null);
const EARTH = {license: '퍼블릭 도메인(Natural Earth)', credit: '지도 자료 Natural Earth', page_url: 'https://www.naturalearthdata.com/'};

type Route = Extract<NonNullable<Scene['draw']>, {kind: 'route'}>;
/** 원문의 대목에 지나는 곳이 모두 나오고, 간 방향이 거꾸로가 아니다 */
function saysRoute({from, to, via}: Route, part: string) {
  const has = (x: Route['from']) => [x.place, x.label].filter((n) => n.trim()).find((n) => within(n.toLowerCase(), part.toLowerCase())), start = has(from), end = has(to);
  if (!start || !end || !via.every(has)) return false;
  const near = (before: string, name: string, after: string) => new RegExp(`${before}${escape(name)}${after}`, 'i').test(part);
  return !near('\\bto\\s+(?:the\\s+)?', start, '\\b') && !near('\\bfrom\\s+(?:the\\s+)?', end, '\\b') && !near('', start, '\\s*(?:으로|로|까지|에\\s*도착)') && !near('', end, '\\s*(?:에서\\s|을\\s*떠나|를\\s*떠나|부터)');
}

/** 그릴 수 없으면 null이다. 좌표를 찾지 못한 지도, 원문에 없는 대목, 수나 단위가 원문과 다르거나 확실히 읽을 수 없는 숫자가 그렇다 */
export function planDrawn(draw: Scene['draw'], {materials, pages}: Research): About | null {
  if (!draw) return null;
  if (draw.kind === 'map') {
    const drawn = locate(draw);
    return drawn && {kind: 'map', title: [drawn.region_label, drawn.place_label].filter(Boolean).join(' '), description: '지도 자료로 직접 그린 지도', ...EARTH, drawn: {...drawn, said: drawn.place_label}};
  }
  const card = materials.find((m) => m.id === draw.source_id), page_url = pages.find((p) => p.id === card?.page_id)?.url ?? null;
  if (!card) return null;
  if (draw.kind === 'route') {
    const part = exact(draw.quote_part, card.quote), stops = part !== null && draw.via.length <= 2 && saysRoute(draw, part) ? locateRoute([draw.from, ...draw.via, draw.to]) : null;
    // 들른 곳까지 알아야 실선이다. 방향만 알면 점선으로 그리고 실제 길이 아니라고 적는다
    return stops && {kind: 'map', title: `${stops[0]!.label}에서 ${stops.at(-1)!.label}까지`, description: card.quote, ...EARTH, drawn: {stops, solid: draw.path === 'stops' && draw.via.length > 0, quote_part: part!, source_id: card.id}};
  }
  const same = {description: card.quote, license: '직접 제작', credit: card.publisher, page_url};
  if (draw.kind === 'document') {
    const highlight = exact(draw.highlight, card.quote);
    return highlight === null ? null : {...same, kind: 'document', title: `${card.publisher}의 한 대목`, drawn: {heading: card.publisher, highlight, translation: draw.translation, source_id: card.id, said: [draw.translation || card.quote_ko, highlight].filter(Boolean).join(' ')}};
  }
  const quote_part = exact(draw.quote_part, card.quote);
  // 견줄 것이 없는 숫자는 자막을 되풀이할 뿐이라 그리지 않는다
  const {versus} = draw, other = versus && materials.find((m) => m.id === versus.source_id), part = versus && other ? exact(versus.quote_part, other.quote) : null;
  if (quote_part === null || !versus || part === null || !sameAmount(draw.value, card.quote, quote_part) || !sameAmount(versus.value, other!.quote, part) || amountIn(draw.value)!.kind !== amountIn(versus.value)!.kind) return null;
  return {...same, kind: 'number', title: `${draw.label} ${draw.value}, ${versus.label} ${versus.value}`, credit: [...new Set([card.publisher, other!.publisher])].join(', '), drawn: {label: draw.label, value: draw.value, quote_part, source_id: card.id, versus: {label: versus.label, value: versus.value}, back: null}};
}
/** 숫자를 사진 위에 얹는다. 사진의 파일과 크기를 그대로 쓰고 출처를 함께 적는다 */
export const withBack = (about: About, {id, credit}: Back): About => ({...about, credit: `${about.credit}, 사진 ${credit}`, drawn: {...about.drawn, back: id} as Drawn});

/** 그린 것을 자료 표에 넣고 번호를 돌려준다. 같은 것이 있으면 그것을 쓴다 */
export function addDrawn(project: string, about: About, materials: Research['materials'], back?: Back): string {
  const {format} = readProject(project), {width, height} = SIZE[format === 'long' ? 'landscape' : 'portrait'];
  let id = '';
  editPart(project, 'media', ({media}) => {
    const old = media.find((m) => m.drawn && JSON.stringify(m.drawn) === JSON.stringify(about.drawn));
    id = old?.id ?? nextId('m', media)();
    if (old) return {media};
    const made: Item = {
      ...about, id, source: 'made', source_id: null, date: null, author: null, use: 'ok', file_url: null, thumb: null, width, height, seconds: null,
      file: null, sha256: null, received: new Date().toISOString().slice(0, 10), relation: null, relation_reason: null, keep: false, allowed: false, ai: null, ...(back && {file: back.file, sha256: back.sha256, width: back.width, height: back.height, received: back.received}),
    };
    return {media: [...media, {...made, thumb: saveSvg(project, svgOf(project, made, materials, format === 'short', back?.thumb ?? null))}]};
  });
  return id;
}
/** 화면에 적힌 글. 검토 AI가 원문과 견준다 */
export function wordsOf(m: Item, materials: Research['materials']) {
  const {drawn} = m;
  if (!drawn) return null;
  if ('region_at' in drawn) return {screen: [drawn.region_label, drawn.place_label].filter(Boolean), source: null};
  const source = materials.find((x) => x.id === drawn.source_id)?.quote ?? null;
  if ('stops' in drawn) return {screen: [...drawn.stops.map((s) => s.label), ...(drawn.solid ? [] : [NOTE])], source};
  return {screen: 'value' in drawn ? [drawn.label, drawn.value, ...(drawn.versus ? [drawn.versus.label, drawn.versus.value] : [])] : [drawn.heading, drawn.highlight, drawn.translation], source};
}

/* ───────── 목록에 보일 작은 그림. 완성 영상에서는 src/video가 같은 값으로 그린다 ───────── */

const saveSvg = (project: string, svg: string) => {
  const name = `${sha256(svg).slice(0, 16)}.svg`, dir = path.join(projectDir(project), 'thumbs');
  fs.mkdirSync(dir, {recursive: true});
  fs.writeFileSync(path.join(dir, name), svg);
  return name;
};
const safe = (text: string) => text.replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);
type Look = {w: number; h: number; special: ReturnType<typeof channelOf>['special']; accent: string};

function svgOf(project: string, m: Media['media'][number], materials: Research['materials'], tall: boolean, back: string | null) {
  const w = tall ? 270 : 480, h = tall ? 480 : 270, {special, accent} = channelOf(readEdit(project).edit.look, tall ? 'portrait' : 'landscape'), look: Look = {w, h, special, accent};
  const asset = assetOf(m, materials, () => '')!;
  const inside = asset.kind === 'map' ? mapSvg(asset, mapOf(m), look) : asset.kind === 'route' ? routeSvg(asset, mapOf(m), look, tall) : asset.kind === 'number' ? numberSvg(asset, look, back && `data:image/${path.extname(back) === '.png' ? 'png' : 'jpeg'};base64,${fs.readFileSync(path.join(projectDir(project), 'thumbs', back)).toString('base64')}`) : documentSvg(asset as AssetOf<'document'>, look);
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${w} ${h}" width="${w}" height="${h}" font-family="Pretendard, 'Malgun Gothic', sans-serif">${inside}</svg>`;
}
const text = (x: number, y: number, size: number, fill: string, body: string, more = '') => `<text x="${x}" y="${y}" font-size="${size}" fill="${fill}" ${more}>${safe(body)}</text>`;

function mapSvg({region, point, to}: Extract<Asset, {kind: 'map'}>, shape: MapShape | undefined, {w, h, special}: Look) {
  const ground = `<rect width="${w}" height="${h}" fill="${special.sea}"/>`;
  if (!shape) return ground;
  const squeeze = Math.cos((to[1] * Math.PI) / 180), scale = Math.min((w * 0.7) / (shape.span[0] * squeeze), (h * 0.7) / shape.span[1]) * (point ? 1.3 : 1);
  const at = ([x, y]: readonly [number, number]) => [w / 2 + (x - to[0]) * scale * squeeze, h / 2 - (y - to[1]) * scale] as const;
  const paths = [false, true].flatMap((on) => shape.shapes.filter((s) => s.on === on).map((s) => `<path d="${s.rings.map((ring) => `M${ring.map((p) => at(p).map((n) => n.toFixed(1)).join(' ')).join('L')}Z`).join('')}" fill="${on ? special.land : special.other}" stroke="${special.sea}"/>`)).join('');
  const [px, py] = at(point?.at ?? region.at), name = point?.text ?? region.text;
  return `${ground}${paths}${point ? `<circle cx="${px}" cy="${py}" r="6" fill="#C2541B" stroke="#FFFFFF" stroke-width="2"/>` : ''}${text(px, py - 14, 20, special.place, name, `text-anchor="middle" font-weight="700" stroke="${special.sea}" stroke-width="4" paint-order="stroke"`)}`;
}
/** 영상과 같은 자리를 계산해 작게 줄인다 */
function routeSvg(asset: AssetOf<'route'>, shape: MapShape | undefined, {w, h, special, accent}: Look, tall: boolean) {
  const ground = `<rect width="${w}" height="${h}" fill="${special.sea}"/>`, screen = SIZE[tall ? 'portrait' : 'landscape'], k = w / screen.width;
  if (!shape) return ground;
  const {at, stops, length} = routePlace(asset, shape, {screen, portrait: tall, safe: SAFE[tall ? 'portrait' : 'landscape'], taken: []}), d = (points: (readonly [number, number])[]) => `M${points.map((p) => p.map((n) => (n * k).toFixed(1)).join(' ')).join('L')}`;
  const land = shape.shapes.map((s) => `<path d="${s.rings.map((ring) => `${d(ring.map(at))}Z`).join('')}" fill="${s.on ? special.land : special.other}" stroke="${special.sea}"/>`).join(''), line = strokesOf(stops.map(({x, y}) => [x, y] as const), length, asset.solid ? null : [56, 36]).map(d).join('');
  return `${ground}${land}<path d="${line}" fill="none" stroke="#10131C" stroke-width="7"/><path d="${line}" fill="none" stroke="${accent}" stroke-width="4"/>${stops.map(({x, y, name}) => `<circle cx="${x * k}" cy="${y * k}" r="6" fill="#C2541B" stroke="#FFFFFF" stroke-width="2"/>${text((name.box.x + name.box.width / 2) * k, (name.box.y + name.size * 0.95) * k, 18, special.place, name.text, `text-anchor="middle" font-weight="700" stroke="${special.sea}" stroke-width="4" paint-order="stroke"`)}`).join('')}`;
}
const numberSvg = ({label, value, versus}: AssetOf<'number'>, {w, h, special}: Look, back: string | null) => versus
  ? `<rect width="${w}" height="${h}" fill="${special.board}"/>${back ? `<image href="${back}" width="${w}" height="${h}" preserveAspectRatio="xMidYMid slice"/><rect width="${w}" height="${h}" fill="#0A0C10" opacity="${DIM}"/>` : ''}${text(24, h * 0.3, 17, special.ink, label, 'font-weight="600"')}${text(24, h * 0.3 + 56, Math.min(56, ((w - 48) / Math.max(1, value.length)) * 1.5), special.hot, value, 'font-weight="700"')}${text(24, h * 0.3 + 100, 17, special.ink, `${versus.label} ${versus.value}`, 'font-weight="600"')}`
  : `<rect width="${w}" height="${h}" fill="${special.board}"/>${text(24, h * 0.36, 17, special.ink, label, 'font-weight="600"')}${text(24, h * 0.36 + 62, Math.min(60, ((w - 48) / Math.max(1, value.length)) * 1.5), special.hot, value, 'font-weight="700"')}`;
function documentSvg({heading, before, highlight, after}: AssetOf<'document'>, {w, h, special, accent}: Look) {
  const size = 13, most = Math.floor((w - 76) / 7.2), rows: {body: string; on: boolean}[] = [];
  // 칠할 대목은 줄을 바꿔 적어 어디인지 보이게 한다
  for (const [body, on] of [[before, false], [highlight, true], [after, false]] as const) {
    let row = '';
    for (const word of body.trim().split(/\s+/).filter(Boolean)) { if (row && `${row} ${word}`.length > most) { rows.push({body: row, on}); row = word; } else row = row ? `${row} ${word}` : word; }
    if (row) rows.push({body: row, on});
  }
  const first = Math.max(0, rows.findIndex((r) => r.on) - 2), shown = rows.slice(first, first + Math.floor((h * 0.72 - 40) / 19));
  return `<rect width="${w}" height="${h}" fill="${special.desk}"/><rect x="24" y="${h * 0.12}" width="${w - 48}" height="${h * 0.76}" fill="#FFFFFF"/>${text(38, h * 0.12 + 24, 11, '#5F646E', heading.slice(0, 50))}${shown.map(({body, on}, i) => {
    const y = h * 0.12 + 48 + i * 19;
    return `${on ? `<rect x="36" y="${y - 13}" width="${Math.min(w - 74, body.length * 7)}" height="17" fill="${accent}"/>` : ''}${text(38, y, size, on ? '#1B2233' : '#5F646E', body, on ? 'font-weight="700"' : '')}`;
  }).join('')}`;
}
