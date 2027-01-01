/** 주제 추천과 세부 정하기에서 화면과 서버가 함께 쓰는 이름과 계산. 글자 수와 개수의 한도는 look.ts의 LIMITS에 있다 */

export const FIELDS = ['우주', '역사', '과학', '음식', '사건', '인물', '발명', '바다'] as const;
export type Field = (typeof FIELDS)[number];

/** 하나를 고르는 항목과 여러 개를 두는 항목. 이 순서로 보인다 */
export const ITEMS = ['viewer', 'angle', 'parts', 'leave_out', 'question', 'ending', 'tone'] as const;
export type Item = (typeof ITEMS)[number];
export const NAMES: Record<Item, string> = {viewer: '시청자', angle: '관점', parts: '다룰 부분', leave_out: '뺄 부분', question: '시작 질문', ending: '결말', tone: '말투와 분위기'};
export const isList = (item: Item): item is 'parts' | 'leave_out' => item === 'parts' || item === 'leave_out';
/** 값을 한 줄로 */
export const textOf = (value: string | readonly string[]) => (typeof value === 'string' ? value : value.join(', '));

export type Looked = {source: 'commons' | 'nasa' | 'pixabay'; q: string; /** 받아 본 것 가운데 쓸 수 있는 수. null이면 찾아보지 못했다 */ found: number | null; /** 쓸 수 있는 자료의 어림 수. null이면 아직 세지 못했다 */ total: number | null; state: 'wait' | 'ok' | 'no_key' | 'busy' | 'failed'};
export type Supply = 'many' | 'some' | 'few' | 'unknown';
/** 자료의 양을 가르는 기준: 필요한 장면 수의 몇 배인가. stock은 흔한 장면(Pixabay)을 더하는 상한이다. 음식이나 거리 사진만 많은 주제가 "많음"이 되지 않게 한다. 모두 우리가 정한 시작값이다 */
export const ENOUGH = {many: 5, some: 1.5, stock: 2} as const;
/** 전체 개수에 받아 본 것 가운데 쓸 수 있는 비율을 곱한다. 전체를 알려 주지 않으면 받아 본 수다 */
export const usableOf = (total: number | undefined, got: number, usable: number) => (total === undefined || !got ? usable : Math.max(usable, Math.round((total * usable) / got)));
/** 자료의 양은 실제로 검색한 개수로만 정한다. scenes는 필요한 장면 수. 찾아보지 못한 곳이 있으면, 그곳이 0개여도 결과가 같을 때(많음)만 말한다. API 키가 없는 곳은 처음부터 쓰지 않는 곳이라 세지 않는다 */
export function supplyOf(looks: readonly Looked[], scenes: number): {supply: Supply; found: number} {
  const used = looks.filter((l) => l.state !== 'no_key'), most = Math.round(scenes * ENOUGH.stock), found = used.reduce((n, l) => n + (l.source === 'pixabay' ? Math.min(most, l.total ?? 0) : l.total ?? 0), 0);
  if (found >= scenes * ENOUGH.many) return {supply: 'many', found};
  if (!used.length || used.some((l) => l.total === null)) return {supply: 'unknown', found};
  return {supply: found >= scenes * ENOUGH.some ? 'some' : 'few', found};
}

const same = (a: unknown, b: unknown) => JSON.stringify(a) === JSON.stringify(b);
type Values = Record<Item, {value: string | string[]; options: string[]; by: 'ai' | 'user'; locked: boolean}>;
type Changed = Partial<Record<Item, Partial<Values[Item]> & {seen?: boolean}>>;
/** 항목마다 정말 바뀐 칸(next)과 그 칸의 앞의 값(back). 바뀐 것이 없으면 null이다. seen은 그것을 보낼 때 잠겨 있어야 할 값이다. 되돌릴 때 seen이 거짓인데 잠겨 있으면 그 사이 다른 창에서 잠근 것이라 서버가 거절하고, 내가 잠근 것은 그대로 풀린다 */
export function briefStep(from: Values, to: Changed): {back: Changed; next: Changed} | null {
  const back: Changed = {}, next: Changed = {};
  for (const item of ITEMS) {
    const keys = (['value', 'options', 'by', 'locked'] as const).filter((k) => to[item]?.[k] !== undefined && !same(to[item][k], from[item][k])), of = (x: object) => Object.fromEntries(keys.map((k) => [k, x[k as keyof typeof x]]));
    if (keys.length) { back[item] = {...of(from[item]), seen: to[item]!.locked ?? from[item].locked}; next[item] = {...of(to[item]!), seen: from[item].locked}; }
  }
  return Object.keys(next).length ? {back, next} : null;
}
/** 다른 것을 고르거나 목록에서 빼도, 보기에 없던 것(직접 적은 것)은 보기에 남긴다. most는 보기의 최대 개수다 */
export function choose<T extends string | string[]>({value, options}: {value: T; options: string[]}, next: T, most: number): {value: T; options: string[]} {
  const lost = [value].flat().filter((x) => !options.includes(x) && ![next].flat().includes(x));
  return {value: next, options: lost.length ? [...lost, ...options].slice(0, most) : options};
}
