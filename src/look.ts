import type {Edit, Look, LookPatch, Move, OldTemplate, Project, SceneLook, SceneLookPatch, Scenes, Spot, Template, Transition} from './schema.ts';
import {VERSION} from './version.ts';

/** 영상의 모양을 정하는 값의 세 층: 템플릿(base) → 이 영상(look) → 이 장면. 화면과 서버가 함께 쓴다 (docs/28 5장) */

export type Side = 'landscape' | 'portrait';
type Saved = Scenes['scenes'][number];
export const sideOf = ({format}: Pick<Project, 'format'>): Side => (format === 'short' ? 'portrait' : 'landscape');

/** 고를 수 있는 가장 작은 값과 큰 값. 화면의 슬라이더와 글자 칸, 저장하는 양식(schema.ts)이 함께 쓴다. 화면은 비율을 퍼센트로 보인다 */
export const LIMITS = {
  size: [0.8, 1.3], outline: [0, 1.5], opacity: [0.4, 1], pad: [6, 40], round: [0, 40], thick: [3, 20], power: [0, 2],
  /** 화면 폭의 퍼센트와, 불투명도의 퍼센트 */ logoWidth: [4, 20], logoOpacity: [20, 100],
  /** 글자 수 */ logoText: 16, name: 30, caption: 400, mark: 40, marks: 20, /** 사진 위 표시의 이름 */ markName: 10, request: 500, /** 장면의 평균 길이(초) */ pace: [1.5, 10],
  /** 주제 단계: 세부 항목 하나의 글자 수, 다룰 부분과 뺄 부분의 개수, 화면에 두는 추천 주제의 수, 추천할 때 참고하는 관심 분야의 수, 다른 영상에서 최근에 보여 준 주제를 피하는 수 */ brief: 120, parts: 8, ideas: 24, interests: 8, recent: 60,
  /** 음악: 말보다 몇 LU 낮게, 점점 커지고 작아지는 초, 곡의 길이(초). 효과음: 말보다 몇 LU 낮게, 길이(초), 1분에 제안하는 개수 */ below: [10, 30], fade: [0, 8], song: [5, 1200], effectBelow: [4, 20], effect: [0.05, 2], perMinute: 4,
  /** 음원 하나의 크기와 증명 파일의 크기(MB), 제목과 만든 사람의 글자 수 */ soundSize: 200, proofSize: 10, soundText: 120,
  /** 템플릿을 만들 때 올리는 영상: 길이(초), 크기(MB), 앞에서부터 재는 길이(초), 셀 수 있는 가장 짧은 장면(초) */ video: [6, 7200], videoSize: 2000, watch: 600, shortest: 0.3,
  /** 참고 영상에서 배울 점: 개수와 글자 수, 볼 구간의 시작(분) */ lessons: 8, lesson: 160, tubeStart: 600,
  /** 롱폼에서 만드는 쇼츠(초와 개수). 권하는 길이, 유튜브 쇼츠의 최대 길이, 이보다 길면 저작권 주장이 걸린 음악 때문에 차단될 수 있는 길이, 롱폼 하나에서 권하는 개수, 음악의 끝을 줄이는 최소 시간 (근거: docs/09 8장) */ shorts: [45, 60], shortsMost: 180, shortsClaim: 60, shortsCount: 3, shortsFade: 2,
  /** AI로 만들기: 장면에서 더 원하는 것, 주문 글, 도구 이름의 글자 수. 한 번에 만드는 개수, 만드는 영상 클립의 길이(초) */ wish: 300, order: 4000, tool: 40, makes: 30, madeClip: [3, 15],
  /** 내 목소리: 녹음 파일의 크기(MB)와 길이(초), 저장하는 개수. 받은 음성 하나의 크기(MB), 한 글자를 읽는 시간의 짧은 끝과 긴 끝(초) */ voiceFile: 200, voiceSeconds: 600, voices: 20, spokenSize: 60, perLetter: [0.04, 1.2],
  /** 녹음 검사의 문턱. 앞은 이만큼이면 통과, 뒤는 이에 못 미치면 다시 녹음이다: 말한 길이(초. 1분 대본을 제대로 읽으면 쉰 시간을 빼고 49초쯤이다), 표본율(Hz), 평균 크기(LUFS)와 너무 큰 쪽, 가장 큰 소리(dBFS)와 너무 큰 쪽, 말소리와 조용한 곳의 차이(dB). 깨진 곳은 뒤의 수부터 다시 녹음이다 */
  voiceLength: [45, 10], voiceRate: [24000, 16000], voiceLoud: [-30, -35], voiceLoudest: -16, voicePeak: [-12, -20], voicePeakMost: -1, voiceNoise: [30, 20], voiceClips: 3, /** 대본을 읽은 속도(1초의 글자 수)가 이 사이면 빠뜨리지 않은 것으로 본다 */ voicePace: [3, 9.5],
} as const satisfies Record<string, number | readonly [number, number]>;

/* ───────── 값과 이름 ───────── */

const CUT: Transition = {kind: 'cut', seconds: 0.5};
export const FIRST_LOOK: Look = {
  caption: {
    place: {landscape: {x: 0.5, y: 1}, portrait: {x: 0.5, y: 0.874}}, font: 'pretendard', size: 1, color: '#FFFFFF', outline: {color: '#10131C', size: 1},
    back: {kind: 'none', color: '#10131C', opacity: 0.7, pad: 14, round: 8, side: 'under', line: '#F4D35E', thick: 7, file: null, fit: 'ends'}, mark: {numbers: false, color: '#F4D35E'},
  },
  logo: {kind: 'none', text: '', file: null, corner: 'tl', width: 9, opacity: 100}, move: 'in', power: 1, transition: {scene: CUT, section: CUT}, tone: 'film', grain: true, credit: true,
};
export const FIRST_OLD: OldTemplate = {v: VERSION, layout: 'full', logo: FIRST_LOOK.logo, caption_size: 1, motion: 1, transition: CUT, grade: true, grain: true, credit: true};

export const MOVES: Record<Move, string> = {none: '정지', in: '확대', out: '축소', pan: '이동', down: '훑기'};
export const TRANSITIONS: Record<Transition['kind'], string> = {cut: '컷', dis: '디졸브', fade: '검은 화면'};
export const TONES: Record<Look['tone'], string> = {film: '차분한 필름', warm: '따뜻하게', mono: '흑백', none: '원래 색'};
export const BACKS: Record<Look['caption']['back']['kind'], string> = {none: '없음', shadow: '그림자', band: '반투명 띠', box: '상자', line: '선', image: '내 이미지'};

/** 9곳. 가로와 세로의 위 줄은 로고와 출처 바로 아래, 세로의 아래 줄은 쇼츠의 설명에 가리지 않는 자리다 */
export const COLUMNS = [0, 0.5, 1] as const, ROWS: Record<Side, readonly [number, number, number]> = {landscape: [0.1, 0.5, 1], portrait: [0.18, 0.5, 0.874]};
const near = (a: number, b: number) => Math.abs(a - b) < 0.004;
/** 9곳 가운데 몇 번째인가. 직접 옮긴 자리면 -1 */
export const spotAt = ({x, y}: Spot, side: Side) => { const column = COLUMNS.findIndex((c) => near(c, x)), row = ROWS[side].findIndex((r) => near(r, y)); return column < 0 || row < 0 ? -1 : row * 3 + column; };
export const SPOTS = ['위 왼쪽', '위 가운데', '위 오른쪽', '가운데 왼쪽', '한가운데', '가운데 오른쪽', '아래 왼쪽', '아래 가운데', '아래 오른쪽'] as const;
export const spotOf = (at: number, side: Side): Spot => ({x: COLUMNS[at % 3]!, y: ROWS[side][Math.floor(at / 3)]!});
export const spotName = (spot: Spot, side: Side) => SPOTS[spotAt(spot, side)] ?? '직접 옮긴 자리';

/* ───────── 처음부터 있는 템플릿. 설명에는 실제로 작동하는 것만 적는다 ───────── */

const like = (caption: Partial<Omit<Look['caption'], 'back'>> & {back?: Partial<Look['caption']['back']>}, rest: Partial<Look>): Look => ({...FIRST_LOOK, ...rest, caption: {...FIRST_LOOK.caption, ...caption, back: {...FIRST_LOOK.caption.back, ...caption.back}}});
const then = (kind: Transition['kind']) => ({scene: CUT, section: {kind, seconds: 0.5} as Transition});
export const BASIC: readonly (Template & {say: string})[] = [
  {v: VERSION, id: 'tale', name: '이야기 해설', pace_seconds: 3.2, say: '천천히 확대하고, 구간이 바뀔 때 두 화면이 겹칩니다. 자막은 윤곽선', look: like({}, {transition: then('dis')})},
  {v: VERSION, id: 'hist', name: '역사 다큐', pace_seconds: 4.5, say: '따뜻한 색감에 반투명 띠 자막. 구간이 바뀔 때 검은 화면', look: like({back: {kind: 'band'}}, {tone: 'warm', power: 0.6, transition: then('fade')})},
  {v: VERSION, id: 'case', name: '사건 기록', pace_seconds: 4, say: '흑백 화면을 위에서 아래로 훑습니다. 자막은 왼쪽에 세로선을 세워 붙입니다', look: like({place: {landscape: {x: 0, y: 1}, portrait: {x: 0, y: 0.874}}, back: {kind: 'line', side: 'left'}}, {tone: 'mono', move: 'down', transition: then('fade')})},
  {v: VERSION, id: 'know', name: '지식 설명', pace_seconds: 3, say: '원래 색 그대로, 움직임 없이. 상자 자막에 숫자를 강조합니다', look: like({back: {kind: 'box', opacity: 0.85}, mark: {numbers: true, color: '#F4D35E'}}, {tone: 'none', grain: false, move: 'none'})},
  {v: VERSION, id: 'prod', name: '제품 이야기', pace_seconds: 3, say: '원래 색 그대로 화면을 옆으로 움직입니다. 큰 글자에 그림자', look: like({size: 1.12, back: {kind: 'shadow'}}, {tone: 'none', grain: false, move: 'pan', transition: then('dis')})},
];

/* ───────── 1.0에서 이어받기 ───────── */

const same = (a: unknown, b: unknown) => JSON.stringify(a) === JSON.stringify(b);
/** 1.0은 장면을 나눌 때 움직임을 스타일에서, 전환을 템플릿에서 장면마다 베꼈다 */
const MOTION = {story: 'in', hist: 'in', case: 'none', know: 'none', brand: 'pan'} as const;
export function lookFromOld(t: OldTemplate, style: Project['style']['name'] = 'story'): Look {
  return {...FIRST_LOOK, caption: {...FIRST_LOOK.caption, size: t.caption_size}, logo: t.logo, move: MOTION[style], power: t.motion, transition: {scene: t.transition, section: t.transition}, tone: t.grade ? 'film' : 'none', grain: t.grain, credit: t.credit};
}
/** edit.json이 없는 영상의 모양. 모든 장면이 같은 값으로 바뀌어 있으면 그것을 영상 전체의 값으로 본다 */
export function editFromOld(t: OldTemplate, style: Project['style']['name'], scenes: Pick<Saved, 'motion' | 'transition'>[]): Edit {
  const base = lookFromOld(t, style), all = <T>(values: (T | null)[], first: T): T => (values.length && values[0] !== null && values.every((x) => same(x, values[0])) ? values[0]! : first);
  const cut = all(scenes.map((s) => s.transition), t.transition);
  return {v: VERSION, template: null, base, look: {...base, move: all(scenes.map((s) => s.motion), base.move), transition: same(cut, t.transition) ? base.transition : {scene: cut, section: cut}}, first: t.transition, music: [], effects: []};
}
/** 장면마다 베껴 둔 값이 영상 전체의 값과 같으면 비워, 뒤에 전체를 바꾸면 따라오게 한다. 화면은 똑같다 */
export const loosen = <T extends Pick<Saved, 'motion' | 'transition'>>(scenes: T[], look: Look): T[] => scenes.map((s) => ({...s, motion: s.motion === look.move ? null : s.motion, transition: same(s.transition, look.transition.scene) ? null : s.transition}));

/* ───────── 보이는 값 ───────── */

/** 구간이 바뀌는 문장. 첫 문장은 뺀다 */
export const turnsOf = (lines: {id: string; section_id: string}[]) => new Set(lines.filter((l, i) => i > 0 && l.section_id !== lines[i - 1]!.section_id).map((l) => l.id));
/** 장면의 값이 있으면 그것, 없으면 영상 전체의 값. 문장의 첫 장면이 구간을 연다 */
export function resolve<T extends Pick<Saved, 'line_id' | 'motion' | 'transition'>>(rows: T[], look: Look, turns: Set<string>): (T & {motion: Move; transition: Transition})[] {
  return rows.map((s, i) => ({...s, motion: s.motion ?? look.move, transition: s.transition ?? (turns.has(s.line_id) && rows[i - 1]?.line_id !== s.line_id ? look.transition.section : look.transition.scene)}));
}
const NO_LOOK: SceneLook = {place: {landscape: null, portrait: null}, hidden: false, marks: []};
/** 장면의 자막 모양을 고친다. 남은 것이 없으면 null이다 */
export function withLook(old: SceneLook | null, change: Partial<Omit<SceneLook, 'place'>> & {place?: Partial<SceneLook['place']>}): SceneLook | null {
  const next: SceneLook = {...(old ?? NO_LOOK), ...change, place: {...(old ?? NO_LOOK).place, ...change.place}};
  return same(next, NO_LOOK) ? null : next;
}

/* ───────── 바뀐 칸만 보내기 ───────── */

type Fields = Record<string, unknown>;
/** 자막 자리(x, y)는 한 값으로 본다 */
const isFields = (v: unknown): v is Fields => typeof v === 'object' && v !== null && !Array.isArray(v) && !('x' in v);
const diffOf = (from: Fields, to: Fields): Fields => Object.fromEntries(Object.entries(to).filter(([k, v]) => !same(from[k], v)).map(([k, v]) => { const old = from[k]; return [k, isFields(old) && isFields(v) ? diffOf(old, v) : v]; }));
const mergeOf = (old: Fields, change: Fields): Fields => ({...old, ...Object.fromEntries(Object.entries(change).filter(([, v]) => v !== undefined).map(([k, v]) => { const was = old[k]; return [k, isFields(was) && isFields(v) ? mergeOf(was, v) : v]; }))});
/** from을 to로 만드는 데 필요한 칸만. 통째로 보내면 그 사이 다른 창이나 앞의 저장이 바꾼 값을 덮는다 */
export const lookDiff = (from: Look, to: Look) => diffOf(from, to) as LookPatch;
export const mergeLook = (look: Look, change: LookPatch) => mergeOf(look, change) as Look;
export const sceneDiff = (from: SceneLook | null, to: SceneLook | null) => diffOf(from ?? NO_LOOK, to ?? NO_LOOK) as SceneLookPatch;

/** 영상 전체와 다르게 정할 수 있는 것 */
export type Own = 'motion' | 'transition' | 'place';
export const hasOwn = (s: Pick<Saved, 'motion' | 'transition' | 'look'>, what: Own, side: Side) => (what === 'place' ? Boolean(s.look?.place[side]) : s[what] !== null);
export const isOwn = (s: Pick<Saved, 'motion' | 'transition' | 'look'>) => s.motion !== null || s.transition !== null || s.look !== null;

/* ───────── 템플릿과 달라진 점 ───────── */

/** 고른 배경이 실제로 쓰는 칸만 */
export function shownBack({kind, color, opacity, pad, round, side, line, thick, file, fit}: Look['caption']['back']) {
  return {kind, ...((kind === 'band' || kind === 'box') && {color, opacity, pad}), ...(kind === 'box' && {round}), ...(kind === 'line' && {side, line, thick, pad}), ...(kind === 'image' && {file, fit, pad})};
}
const shownLogo = ({kind, text, file, corner, width, opacity}: Look['logo']) => (kind === 'none' ? {kind} : kind === 'text' ? {kind, text: text.trim()} : {kind, file, corner, width, opacity});
const lengthOf = ({transition: {scene, section}}: Look) => [scene, section].map((t) => (t.kind === 'cut' ? t.kind : t));
const PARTS: [name: string, value: (look: Look) => unknown][] = [
  ['자막 위치', (l) => l.caption.place], ['자막 배경', (l) => shownBack(l.caption.back)], ['글꼴', (l) => l.caption.font], ['자막 크기', (l) => l.caption.size], ['자막 색', (l) => [l.caption.color, l.caption.outline]], ['강조', (l) => l.caption.mark],
  ['화면 움직임', (l) => [l.move, l.power]], ['전환', lengthOf], ['색감', (l) => l.tone], ['필름 질감', (l) => l.grain], ['로고', (l) => shownLogo(l.logo)], ['출처 표시', (l) => l.credit],
];
export const diffs = (a: Look, b: Look) => PARTS.filter(([, value]) => !same(value(a), value(b))).map(([name]) => name);

/* ───────── 고르는 색과 읽기 쉬움 ───────── */

export const PALETTE = {color: ['#FFFFFF', '#1A1D21', '#F4D35E', '#D8EFEA'], dark: ['#10131C', '#FFFFFF', '#12463F', '#8E2F24'], line: ['#F4D35E', '#FFFFFF', '#C8323A', '#7FDCCD'], mark: ['#F4D35E', '#7FDCCD', '#FF9F7A', '#FFFFFF']} as const;
const rgb = (hex: string) => [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16));
const light = (c: number[]) => { const [r, g, b] = c.map((v) => (v / 255 <= 0.03928 ? v / 255 / 12.92 : ((v / 255 + 0.055) / 1.055) ** 2.4)); return 0.2126 * r! + 0.7152 * g! + 0.0722 * b!; };
const contrast = (a: number[], b: number[]) => { const [x, y] = [light(a), light(b)]; return (Math.max(x, y) + 0.05) / (Math.min(x, y) + 0.05); };
/** 자막이 읽기 어려울 까닭. 없으면 null이다. image는 배경 이미지 가운데의 평균 색이다 */
export function hardToRead({caption: c}: Look, image: number[] | null = null): string | null {
  const text = rgb(c.color), {kind, color, opacity} = c.back;
  if (kind === 'image' && c.back.file) return image && contrast(text, image) < 3 ? '글자색과 배경 이미지의 밝기가 비슷해 읽기 어렵습니다' : null;
  if (kind === 'band' || kind === 'box') {
    if (contrast(text, rgb(color)) < 3) return '글자색과 배경색의 밝기가 비슷해 읽기 어렵습니다';
    const on = (photo: number) => contrast(text, rgb(color).map((v) => v * opacity + photo * (1 - opacity)));
    return on(255) < 4.5 || opacity < 0.6 ? '밝은 사진에서 읽기 어려울 수 있습니다' : on(0) < 4.5 ? '어두운 사진에서 읽기 어려울 수 있습니다' : null;
  }
  if (kind === 'shadow') return contrast(text, [0, 0, 0]) < 4.5 ? '글자색이 어두워 그림자와 구분되지 않습니다' : null;
  if (c.outline.size === 0) return '윤곽선이 없으면 밝은 사진에서 글자가 보이지 않습니다';
  return contrast(text, rgb(c.outline.color)) < 4.5 ? '글자색과 윤곽선 색의 밝기가 비슷해 읽기 어렵습니다' : null;
}
