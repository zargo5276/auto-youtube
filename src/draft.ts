import {BACKS, FIRST_LOOK, hardToRead, mergeLook, MOVES, PALETTE, spotAt, spotName, TONES, TRANSITIONS} from './look.ts';
import type {Look, LookPatch} from './schema.ts';
import {FONTS} from './video/template.ts';

/** 저장하기 전의 템플릿. 말로 요청한 후보, 올린 영상에서 잰 값, 유튜브에서 읽은 값이 모두 이 모양이 된다. 화면과 서버가 함께 쓴다 (docs/28 9장) */

export const READ = {place: '자막 위치', back: '자막 배경', color: '글자색', size: '자막 크기', font: '글꼴', tone: '색감', grain: '필름 질감', pace: '장면 길이', move: '화면 움직임', transition: '전환'} as const;
export type Field = keyof typeof READ;
/** 영상에서 읽은 값 하나. change와 pace가 모두 null이면 읽지 못했거나 바꿀 것이 없는 것이다 */
export type Reading = {
  field: Field; /** 읽은 것을 글로 */ text: string; /** 근거가 된 때(초) */ at: number[];
  /** sure 잘 보임, guess 어림값, none 확인하지 못해 직접 골라야 함 */ sure: 'sure' | 'guess' | 'none';
  change: LookPatch | null; pace: number | null;
};
/** 템플릿에 넣지 않고 알려 주기만 하는 것 */
export type Told = {name: string; text: string};
export type Shape = {look: Look; pace: number};
export type Option = Shape & {name: string; why: string};
export type FromVideo = {readings: Reading[]; told: Told[]};

export const FIRST_SHAPE: Shape = {look: FIRST_LOOK, pace: 3.2};
/** 고른 값만 처음 모양에 얹는다 */
export const shapeFrom = (readings: Reading[], off: ReadonlySet<Field>): Shape => readings.filter((r) => !off.has(r.field)).reduce<Shape>((s, r) => ({look: r.change ? mergeLook(s.look, r.change) : s.look, pace: r.pace ?? s.pace}), FIRST_SHAPE);
/** 그 칸의 처음 값. 가져오지 않기로 하면 여기로 돌아간다 */
const plain = (field: Field): Pick<Reading, 'change' | 'pace'> => {
  const {look: {caption: {place, back, color, size, font}, tone, grain, move, power, transition}, pace} = FIRST_SHAPE, caption = {place: {place}, back: {back}, color: {color}, size: {size}, font: {font}};
  return field === 'pace' ? {change: null, pace} : {pace: null, change: field === 'tone' ? {tone} : field === 'grain' ? {grain} : field === 'move' ? {move, power} : field === 'transition' ? {transition} : {caption: caption[field]}};
};
/** 읽은 값 하나를 가져오거나 뺀다. 손으로 고친 다른 칸은 그대로다 */
export function take(shape: Shape, r: Reading, on: boolean): Shape {
  const {change, pace} = on ? r : plain(r.field);
  return {look: change ? mergeLook(shape.look, change) : shape.look, pace: pace ?? shape.pace};
}

/* ───────── 읽기 쉽게 ───────── */

const withCaption = (look: Look, change: Partial<Look['caption']>): Look => ({...look, caption: {...look.caption, ...change}});
/** 강조한 숫자도 글자다. 같은 기준으로 본다 */
const hardMark = (look: Look) => look.caption.mark.numbers && hardToRead(withCaption(look, {color: look.caption.mark.color})) !== null;
export const isHard = (look: Look) => hardToRead(look) !== null || hardMark(look);
/** 자막이 기준을 넘을 때까지 덜 눈에 띄는 것부터 고친다: 진하기, 윤곽선, 글자색, 강조색 */
export function readable(look: Look): Look {
  const {caption: c} = look, fits = (l: Look) => hardToRead(l) === null, dark = '#10131C', white = '#FFFFFF';
  const tries = [look, ...[0.7, 0.8, 0.9, 1].filter((o) => o > c.back.opacity).map((opacity) => withCaption(look, {back: {...c.back, opacity}})), ...[dark, white].map((color) => withCaption(look, {outline: {color, size: Math.max(0.8, c.outline.size)}}))];
  const more = tries.flatMap((l) => [white, '#1A1D21'].map((color) => withCaption(l, {color}))), found = [...tries, ...more].find(fits) ?? withCaption(look, {color: white, outline: {color: dark, size: 1}, back: {...FIRST_LOOK.caption.back}});
  if (!hardMark(found)) return found;
  const mark = [...PALETTE.mark, ...PALETTE.dark].find((color) => !hardMark(withCaption(found, {mark: {numbers: true, color}})));
  return withCaption(found, {mark: mark ? {numbers: true, color: mark} : {...found.caption.mark, numbers: false}});
}

/* ───────── 서로 다른가 ───────── */

const PARTS: ((s: Shape) => unknown)[] = [
  ({look: {caption: {place}}}) => spotName(place.landscape, 'landscape'), ({look: {caption: {back}}}) => back.kind, ({look: {caption: {font}}}) => font, ({look: {tone}}) => tone, ({look: {move}}) => move,
  ({look: {transition: {scene, section}}}) => `${scene.kind} ${section.kind}`, ({pace}) => Math.round(pace / 1.2),
];
/** 두 모양에서 눈에 띄게 다른 것의 수. 자막의 위치나 배경이 같으면 한눈에 다르게 보이지 않아 0이다 */
export const apart = (a: Shape, b: Shape) => { const different = PARTS.map((of) => of(a) !== of(b)); return different[0] || different[1] ? different.filter(Boolean).length : 0; };
export const APART = 3;

/* ───────── 글로 ───────── */

const placeText = ({landscape, portrait}: Look['caption']['place']) => { const a = spotName(landscape, 'landscape'), b = spotName(portrait, 'portrait'); return a === b && spotAt(landscape, 'landscape') >= 0 ? a : `가로 ${a}, 세로 ${b}`; };
/** 템플릿의 값을 읽을 수 있는 말로 */
export const rowsOf = ({caption: c, move, power, transition: {scene, section}, tone, grain, logo, credit}: Look): [string, string][] => [
  ['자막 위치', placeText(c.place)], ['자막 배경', BACKS[c.back.kind]], ['글자', `${FONTS[c.font].name}, ${Math.round(c.size * 100)}%`], ['숫자 강조', c.mark.numbers ? '자동' : '없음'],
  ['화면 움직임', move === 'none' ? MOVES.none : `${MOVES[move]}, 세기 ${Math.round(power * 100)}%`], ['전환', scene.kind === section.kind ? TRANSITIONS[scene.kind] : `보통 ${TRANSITIONS[scene.kind]}, 구간은 ${TRANSITIONS[section.kind]}`],
  ['색감', `${TONES[tone]}${grain ? ', 필름 질감' : ''}`], ['로고', logo.kind === 'none' ? '없음' : logo.kind === 'text' ? logo.text : '이미지'], ['출처 표시', credit ? '있음' : '없음'],
];
/** 후보 카드의 한 줄. AI의 말이 아니라 실제로 저장될 값에서 만든다 */
export const lineOf = ({look, pace}: Shape) => { const {caption: c, tone, move} = look; return `자막은 ${placeText(c.place)}, ${c.back.kind === 'none' ? '배경 없음' : BACKS[c.back.kind]}. ${FONTS[c.font].name}. ${TONES[tone]}, ${move === 'none' ? '움직임 없음' : MOVES[move]}. 장면마다 약 ${pace.toFixed(1)}초`; };
