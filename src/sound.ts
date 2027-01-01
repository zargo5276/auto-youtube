import table from './effects/table.json' with {type: 'json'};
import type {EditPatches, Effect, Song, Sound} from './schema.ts';

/** 음악과 효과음의 값과 이름. 화면과 서버가 함께 쓴다. 언제 얼마나 크게 나는지는 src/video/sound.ts가 계산한다 (docs/28 7장) */

/* ───────── 기본 효과음: src/effects/make.ts가 만든다 ───────── */

const EFFECT = {tok: {name: '톡', say: '작은 “톡”'}, dung: {name: '둥', say: '낮은 “둥”'}, pen: {name: '펜', say: '펜 소리'}, whoosh: {name: '휙', say: '부드러운 “휙”'}} as const;
export type EffectId = keyof typeof EFFECT;
export const EFFECT_IDS = Object.keys(EFFECT) as [EffectId, ...EffectId[]];
export const isBasic = (id: string): id is EffectId => id in EFFECT;
/** 크기를 맞추는 데 드는 것. 음악은 전체의, 효과음은 가장 크게 들리는 0.4초의 크기다 */
export type Loud = {id: string; seconds: number; lufs: number};
export const loudOf = (sounds: Sound[], id: string): Loud | null => (isBasic(id) ? {id, ...table[id]} : sounds.find((s) => s.id === id) ?? null);
/** 화면에 적을 이름 */
export const effectName = (sounds: Sound[], id: string) => (isBasic(id) ? EFFECT[id].name : sounds.find((s) => s.id === id)?.title ?? '없어진 효과음');
export const effectSay = (sounds: Sound[], id: string) => (isBasic(id) ? EFFECT[id].say : `“${effectName(sounds, id)}”`);

/* ───────── 이용 조건 ───────── */

type Terms = {name: string; url: string | null; /** 만든 사람과 주소를 꼭 적어야 한다 */ credit?: true; /** 받지 않는 까닭 */ no?: string};
/** 고를 수 있는 이용 조건. no가 있는 것은 까닭을 보이고 받지 않는다 */
export const LICENSES = {
  own: {name: '직접 만듦', url: null},
  youtube: {name: '유튜브 오디오 보관함 라이선스', url: null},
  'cc-by-4.0': {name: 'CC BY 4.0', url: 'https://creativecommons.org/licenses/by/4.0/', credit: true},
  'cc-by-3.0': {name: 'CC BY 3.0', url: 'https://creativecommons.org/licenses/by/3.0/', credit: true},
  cc0: {name: 'CC0', url: 'https://creativecommons.org/publicdomain/zero/1.0/'},
  pixabay: {name: 'Pixabay 콘텐츠 라이선스', url: 'https://pixabay.com/service/license-summary/'},
  other: {name: '그 밖의 조건으로 허락받음', url: null},
  'cc-nc': {name: 'CC BY-NC (비영리만)', url: null, no: '비영리로만 쓸 수 있는 조건입니다. 광고가 붙는 영상에는 쓸 수 없습니다.'},
  'cc-nd': {name: 'CC BY-ND (변경 금지)', url: null, no: '바꿀 수 없는 조건입니다. 음악을 영상에 맞춰 넣는 것도 바꾸는 것으로 봅니다.'},
  'cc-sa': {name: 'CC BY-SA (같은 조건으로 공개)', url: null, no: '완성한 영상도 같은 조건으로 공개해야 할 수 있어 받지 않습니다.'},
} as const satisfies Record<string, Terms>;
export type LicenseId = keyof typeof LICENSES;
export const termsOf = (id: LicenseId): Terms => LICENSES[id];
export const LICENSE_IDS = Object.keys(LICENSES) as [LicenseId, ...LicenseId[]];
/** 상업과 비상업을 나란히 적어 둘 다 된다고 하는 말. 비영리라는 낱말만 보고 막지 않게 먼저 뺀다 */
const NON = '비(?:상업|영리)', FOR = '(?<!비)(?:상업|영리)', AND = String.raw`(?:적|용)?\s*(?:인|으로)?\s*(?:이용|사용|용도|목적)?\s*(?:[,/·ㆍ]|및|와|과|이?나|이?든|또는|\s)+\s*`;
const BOTH = new RegExp(`${NON}${AND}${FOR}|${FOR}${AND}${NON}|${NON}\\S*\\s*뿐\\s*만?\\s*아니라|commercial\\s*(?:and|or|&|/|,)\\s*non-?\\s?commercial|non-?\\s?commercial\\s*(?:and|or|&|/|,)\\s*commercial`, 'gi');
/** 뒤에 안 된다는 말이 가까이 오면. 쉼표나 "가능"을 건너가면 다른 이야기다(상업적 이용 가능, 재배포 금지) */
const NOT = String.raw`(?:(?!가능|허용|허락)[^.,;/()\n]){0,14}(?:금지|불가|안\s*[되됨돼]|수\s*없|허용하지|허락하지|불허)`;
/** "그 밖의 조건"에 적은 글이 받지 않는 조건인가 */
const REFUSED = [
  /\bBY[-\s]?(NC|ND|SA)\b|\b(NC|ND|SA)\b|non-?\s?commercial|\bno[nt]?\b[^.,;]{0,12}\bcommercial|commercial[^.,;]{0,12}\b(not|prohibited|forbidden)\b|personal\s+(use|purposes?)\s+only|only\s+(for\s+)?personal|no-?\s?(deriv|modif|remix)|share-?\s?alike/i,
  /비영리|비상업|동일\s*조건|같은\s*조건/, new RegExp(`(상업|영리|수익)${NOT}`), new RegExp(`(수정|변경|변형|편집|가공|개작|리믹스|2차\\s*적?\\s*(저작|창작))${NOT}`),
  /(개인|교육|학습|학술)[^.,;\n]{0,10}((?<!\d)만(?=$|[\s.,;)])|한정|한함|한해)/,
];
const isRefused = (terms: string) => { const rest = terms.replace(BOTH, ''); return REFUSED.some((r) => r.test(rest)) || new RegExp(`(상업|영리)${NOT}`).test(terms); };
export type Told = Pick<Sound, 'title' | 'author' | 'license' | 'terms' | 'page_url'>;
/** 이 조건으로는 받을 수 없는 까닭. 없으면 null이다. 화면과 서버가 같은 것을 본다 */
export function refusal({title, author, license, terms, page_url}: Told): {message: string; next: string} | null {
  const t = termsOf(license);
  if (t.no) return {message: `${t.name} 음원은 넣을 수 없습니다`, next: t.no};
  if (!title.trim()) return {message: '제목이 비어 있습니다', next: '출처에 적을 제목을 적어 주세요.'};
  if (license === 'other' && !terms.trim()) return {message: '이용 조건이 비어 있습니다', next: '어떤 조건으로 허락받았는지 적어 주세요.'};
  if (license === 'other' && isRefused(terms)) return {message: '비영리나 개인용, 변경 금지, 같은 조건으로 공개해야 하는 음원은 넣을 수 없습니다', next: '다른 음원을 골라 주세요. 쓸 수 있는 음원이면 조건을 짧고 분명하게 적어 주세요.'};
  if (t.credit && (!author.trim() || !page_url)) return {message: `${t.name}은 만든 사람과 주소를 꼭 적어야 합니다`, next: '음원을 받은 페이지에서 확인해 적어 주세요.'};
  return null;
}
export const licenseText = ({license, terms}: Pick<Sound, 'license' | 'terms'>) => (license === 'other' ? terms.trim() : LICENSES[license].name);

/* ───────── 음악: 구간마다 한 곡 ───────── */

/** 새로 넣은 음악의 처음 값 */
export const FIRST_SONG: Omit<Song, 'id'> = {sections: null, start: 0, below: 16, fade_in: 1, fade_out: 3, duck: true};
/** 음악의 크기 셋. 말보다 얼마나 낮은가 */
export const BELOW = [{value: 20, text: '작게'}, {value: 16, text: '보통'}, {value: 12, text: '크게'}] as const;
export const EFFECT_BELOW = 10;
/** 구간 사이에서 쉬는 길이이자, 음악이 올라오는 가장 짧은 쉼(초) */
export const REST = 1.5;

/** 이 구간에 나오는 곡. 겹치면 나중에 넣은 것이다 */
export const songIn = (music: Song[], section: string) => music.findLast((m) => m.sections === null || m.sections.includes(section)) ?? null;
/** 구간마다의 곡을 바꾼다. 달라진 곡의 구간만 돌려준다. 모든 구간에 나오는 곡은 null로 적어, 뒤에 더한 구간에도 나오게 한다 */
export function placeSongs(music: Song[], sections: string[], put: Record<string, string | null>): NonNullable<EditPatches['music']> {
  const now = new Map(sections.map((s) => [s, s in put ? put[s]! : songIn(music, s)?.id ?? null]));
  return music.flatMap((m) => {
    const mine = sections.filter((s) => now.get(s) === m.id), next = mine.length === sections.length ? null : mine;
    return JSON.stringify(next) === JSON.stringify(m.sections) ? [] : [{id: m.id, row: {sections: next}}];
  });
}

/** 곡을 이 구간들에 넣는다. 아직 넣지 않은 곡이면 처음 값과 함께 더한다 */
export function putSong(music: Song[], sections: string[], id: string, where: string[]): NonNullable<EditPatches['music']> {
  const old = music.find((m) => m.id === id), mine: Song = old ?? {...FIRST_SONG, id, sections: []}, {id: _, ...first} = mine, rows = placeSongs(old ? music : [...music, mine], sections, Object.fromEntries(where.map((s) => [s, id])));
  return old ? rows : [...rows.filter((r) => r.id !== id), {id, row: {...first, ...rows.find((r) => r.id === id)?.row}}];
}

/* ───────── 바뀐 칸만 얹기: 저장하는 서버, 되돌리기, 저장하기 전의 미리보기가 함께 쓴다 ───────── */

export const sameSpot = (a: Pick<Effect, 'scene' | 'at'>, b: Pick<Effect, 'scene' | 'at'>) => a.scene === b.scene && a.at === b.at;
/** row가 null이면 뺀다. 없는 것에 한두 칸만 얹으려 하면(그 사이 다른 창에서 뺐으면) missing이 참이다 */
export function mergeMusic(music: Song[], rows: EditPatches['music'] = []) {
  let missing = false;
  const next = rows.reduce((all, {id, row}) => {
    const old = all.find((m) => m.id === id);
    if (row === null) return all.filter((m) => m !== old);
    if (!old && Object.keys(FIRST_SONG).some((k) => !(k in row))) { missing = true; return all; }
    return old ? all.map((m) => (m === old ? {...m, ...row} : m)) : [...all, {...FIRST_SONG, ...row, id}];
  }, music);
  return {next, missing};
}
export function mergeEffects(effects: Effect[], rows: EditPatches['effects'] = []) {
  let missing = false;
  const next = rows.reduce((all, {scene, at, row}) => {
    const old = all.find((x) => sameSpot(x, {scene, at}));
    if (row === null) return all.filter((x) => x !== old);
    if (!old && !row.sound) { missing = true; return all; }
    return old ? all.map((x) => (x === old ? {...x, ...row} : x)) : [...all, {scene, at, sound: row.sound!, below: row.below ?? EFFECT_BELOW}];
  }, effects);
  return {next, missing};
}
