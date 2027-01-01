import {madeName} from '../order.ts';
import type {Media, Research} from '../schema.ts';

/** Film이 받는 값. 저장하지 않고 저장한 자료(../schema.ts)에서 만든다 */

export type Orientation = 'landscape' | 'portrait';
export const SIZE = {landscape: {width: 1920, height: 1080}, portrait: {width: 1080, height: 1920}} as const;
export const FPS = 30;

type LonLat = [number, number];
type Pictured = {credit: string; /** AI로 만들었다는 표시다. 출처를 숨겨도 보인다 */ notice?: true; src: string; width: number; height: number};
export type Asset =
  | ({kind: 'photo'} & Pictured)
  | ({kind: 'clip'; seconds: number} & Pictured)
  | {kind: 'map'; credit: string; region: {text: string; at: LonLat}; point: {text: string; at: LonLat} | null; from: LonLat; to: LonLat; /** 이 말을 할 때 지점이 나타난다. 없으면 전에 만든 화면이다 */ said?: string}
  | {kind: 'route'; credit: string; stops: {text: string; at: LonLat}[]; /** 거짓이면 실제 길을 몰라 점선이다 */ solid: boolean}
  | {kind: 'document'; credit: string; heading: string; before: string; highlight: string; after: string; /** 우리말로 옮겨 보일 때의 원문 */ original: string | null; said?: string}
  | {kind: 'number'; credit: string; label: string; value: string; /** 견줄 대상 */ versus?: {label: string; value: string}; /** 뒤에 깐 사진 */ back?: {src: string; width: number; height: number}};
/** 숫자 뒤의 사진을 어둡게 하는 만큼. 가장 밝은 사진에서도 흰 글자의 명암비가 4.5를 넘는다 */
export const DIM = 0.72;
export type AssetOf<K extends Asset['kind']> = Extract<Asset, {kind: K}>;

/** 지도의 모양. on은 말하는 곳이고 span은 그곳이 차지하는 경도와 위도의 폭이다 */
export type MapShape = {shapes: {on: boolean; rings: LonLat[][]}[]; span: LonLat};

/** 문서 화면에 칠할 대목의 앞뒤를 이만큼만 보인다 */
const AROUND = 90;

/** 자료 표의 한 줄을 화면에 그릴 값으로. 아직 받지 않아 보일 수 없으면 null */
export function assetOf(m: Media['media'][number], materials: Research['materials'], srcOf: (m: Media['media'][number]) => string): Asset | null {
  const {drawn, width, height} = m, credit = !m.ai ? m.credit : m.ai.label ? madeName(m.kind) : '', notice = m.ai?.label ? {notice: true as const} : {};
  if (m.kind === 'photo') return m.file ? {kind: 'photo', credit, ...notice, src: srcOf(m), width, height} : null;
  if (m.kind === 'clip') return m.file && m.seconds ? {kind: 'clip', credit, ...notice, src: srcOf(m), width, height, seconds: m.seconds} : null;
  if (!drawn) return null;
  if ('region_at' in drawn) return {kind: 'map', credit, region: {text: drawn.region_label, at: drawn.region_at}, point: drawn.point_at && {text: drawn.place_label, at: drawn.point_at}, from: drawn.from, to: drawn.to, ...(drawn.said !== undefined && {said: drawn.said})};
  if ('stops' in drawn) return {kind: 'route', credit, stops: drawn.stops.map(({label, at}) => ({text: label, at})), solid: drawn.solid};
  if ('value' in drawn) return {kind: 'number', credit, label: drawn.label, value: drawn.value, ...(drawn.versus && {versus: drawn.versus}), ...(m.file && {back: {src: srcOf(m), width, height}})};
  const card = materials.find((x) => x.id === drawn.source_id), korean = drawn.translation || card?.quote_ko, said = drawn.said === undefined ? {} : {said: drawn.said};
  // 외국어 원문은 우리말로 옮긴 것을 크게 보이고 원문을 작게 적는다
  if (korean && !/[가-힣]/.test(drawn.highlight)) return {kind: 'document', credit, heading: drawn.heading, before: '', highlight: korean, after: '', original: drawn.highlight, ...said};
  const quote = card?.quote ?? drawn.highlight, at = Math.max(0, quote.indexOf(drawn.highlight));
  // 칠한 대목 뒤의 마침표는 함께 칠한다. 따로 두면 혼자 다음 줄로 내려갈 수 있다
  const before = quote.slice(0, at), rest = quote.slice(at + drawn.highlight.length), mark = /^[^\s\p{L}\p{N}]+/u.exec(rest)?.[0] ?? '', after = rest.slice(mark.length);
  return {
    kind: 'document', credit, heading: drawn.heading, highlight: drawn.highlight + mark, original: null, ...said,
    before: before.length > AROUND ? `… ${before.slice(-AROUND).replace(/^\S*\s/, '')}` : before, after: after.length > AROUND ? `${after.slice(0, AROUND).replace(/\s\S*$/, '')} …` : after,
  };
}

/** 이 자료의 출처나 AI 표시를 화면에 적는가 */
export const isTold = (asset: Asset | undefined, credit: boolean) => Boolean(asset?.credit && (credit || ('notice' in asset && asset.notice)));
/** 화면에 적을 출처. 만든 사람의 이름이 길면 이름을 줄여, 받은 곳과 이용 조건이 잘리지 않게 한다. 전체 이름은 출처 목록에 있다 */
export function shownCredit(credit: string, lines: number) {
  const [, by, rest] = /^(.+?)(, Wikimedia Commons, .+)$/.exec(credit) ?? [], most = lines > 1 ? 34 : 16;
  if (!by) return credit;
  const name = by.replace(/^(.+?) \1$/, '$1').replace(/^unknown( author)?$/i, '작가 모름');
  return `${name.length > most ? `${name.slice(0, most - 1).replace(/[\s.,(]+$/, '')}…` : name}${rest}`;
}
