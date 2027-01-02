/**
 * 비슷한 영상 알림의 규칙. 이야기 순서, 시작 방식, 영상 템플릿이 최근 영상과 겹치는지 글자만 보고 계산한다. AI를 부르지 않는다.
 * 유튜브는 어디까지가 비슷한 것인지 공개하지 않았다. 그래서 겹치는 것만 말하고, 괜찮다거나 안 된다고 하지 않는다 (docs/37 4장).
 * 영상 템플릿은 겉모양이라 그것만 같을 때는 알리지 않는다. 다른 것이 겹칠 때 함께 적는다.
 */
export type Told = {id: string; title: string; sections: {name: string; content: string}[]; /** 첫 문장이나 시작 질문 */ opening: string; template: {id: string; name: string} | null};
export const ALIKE = {/** 견줄 영상이 이만큼 있어야 켠다. 지금 영상까지 네 편째부터다 */ least: 3, /** 최근 몇 편과 견주는가 */ recent: 5, /** 같은 순서로 본 구간의 비율 */ share: 0.75, /** 시작 방식만 겹칠 때는 이만큼 되풀이돼야 알린다 */ starts: 2} as const;

/* ───────── 이야기 순서 ───────── */

export type Role = 'ask' | 'after' | 'why' | 'versus' | 'first' | 'middle';
const ROLES: [Role, RegExp][] = [
  ['ask', /[?？]|(?:을까|ㄹ까|일까|할까|나요|는가|인가|까요)\s*$|^(?:왜|어떻게|누가|무엇)/],
  ['after', /그\s*(?:뒤|후|다음)|이후|결과|결말|마지막|남긴|남은|바뀐|달라진|오늘날|지금|끝/],
  ['why', /까닭|이유|원인|배경|때문|속사정/],
  ['versus', /비교|차이|반면|맞대결|\s대\s|\bvs\b/i],
  ['first', /처음|시작|첫|발단|전날|아침|등장|탄생/],
];
/** 구간의 이름으로 본 역할. 이름으로 알 수 없으면 middle이다 */
export const roleOf = (name: string): Role => ROLES.find(([, words]) => words.test(name.trim()))?.[0] ?? 'middle';
const pairs = (text: string) => { const t = text.replace(/[^\p{L}\p{N}]/gu, ''); return new Set(Array.from({length: Math.max(0, t.length - 1)}, (_, i) => t.slice(i, i + 2))); };
/** 이름이 거의 같은가. 두 글자씩 겹치는 비율로 본다 */
function near(a: string, b: string) { const [x, y] = [pairs(a), pairs(b)], both = [...x].filter((p) => y.has(p)).length; return x.size + y.size > 0 && (2 * both) / (x.size + y.size) >= 0.6; }
type Section = Told['sections'][number];
const same = (a: Section, b: Section) => near(a.name, b.name) || (roleOf(a.name) !== 'middle' && roleOf(a.name) === roleOf(b.name));
/** 순서가 겹치는 구간의 이름(지금 영상의 것). 첫 구간부터 다르면 다른 이야기로 본다 */
function orderOf(a: Section[], b: Section[]): string[] | null {
  if (a.length < 3 || b.length < 3 || !same(a[0]!, b[0]!)) return null;
  // 가장 긴 공통 순서
  const best: string[][][] = Array.from({length: a.length + 1}, () => Array.from({length: b.length + 1}, () => []));
  for (let i = a.length - 1; i >= 0; i--) for (let j = b.length - 1; j >= 0; j--) best[i]![j] = same(a[i]!, b[j]!) ? [a[i]!.name, ...best[i + 1]![j + 1]!] : best[i + 1]![j]!.length >= best[i]![j + 1]!.length ? best[i + 1]![j]! : best[i]![j + 1]!;
  const both = best[0]![0]!;
  return both.length / Math.max(a.length, b.length) >= ALIKE.share ? both : null;
}

/* ───────── 시작 방식 ───────── */

const ASKS: [RegExp, string][] = [[/왜|까닭|이유/, '“왜”를 묻는 질문으로'], [/누가|누구/, '“누구”를 묻는 질문으로'], [/어떻게/, '“어떻게”를 묻는 질문으로'], [/얼마|몇/, '“얼마나”를 묻는 질문으로'], [/무엇|무슨|뭘|뭐/, '“무엇”을 묻는 질문으로']];
/** 첫 문장을 여는 방식. 흔한 방식에 들지 않으면 null이고, 그때는 견주지 않는다 */
export function startOf(opening: string): string | null {
  const text = opening.trim();
  if (/[?？]\s*$|(?:을까|일까|할까|났을까|었을까|나요|까요|는가|인가)[.\s]*$/.test(text)) return ASKS.find(([words]) => words.test(text))?.[1] ?? '질문으로';
  if (/^(?:약\s*)?(?:기원전\s*)?\d+(?:년|월|세기|시간|분|일)|^(?:어느\s*날|그날|옛날|발사\s)/.test(text)) return '날짜나 때를 말하며';
  if (/^(?:여러분|혹시|안녕)/.test(text)) return '시청자를 부르며';
  return null;
}

/* ───────── 알림 ───────── */

export type Alike = {
  /** 겹친 영상. 많이 겹친 것이 먼저다 */ with: {id: string; title: string; order: string[] | null; start: string | null; template: string | null}[];
  /** 권하는 이야기 순서 */ try: string;
  /** 마지막 구간을 맨 앞으로 옮기면 첫 구간이 달라진다 */ front: boolean;
};
const WAYS: [string, (roles: Role[]) => boolean, string][] = [
  ['why', (r) => r[0] === 'after', '결과를 먼저 보여 주고 까닭을 거슬러 올라가는 순서'],
  ['ask', (r) => r.filter((x) => x === 'ask').length * 2 >= r.length, '구간마다 질문을 던지고 답하는 순서'],
  ['versus', (r) => r.includes('versus'), '둘을 나란히 놓고 차이를 보여 주는 순서'],
  ['time', () => true, '일이 일어난 차례대로 이야기하는 순서'],
];
const wayOf = ({sections}: Pick<Told, 'sections'>) => { const roles = sections.map((s) => roleOf(s.name)); return WAYS.find(([, is]) => is(roles))![0]; };

/** others는 새것이 먼저다. 겹치는 것이 없으면 null */
export function alikeOf(me: Told, others: Told[]): Alike | null {
  if (others.length < ALIKE.least || !me.sections.length) return null;
  const start = startOf(me.opening), recent = others.slice(0, ALIKE.recent).map((o) => ({id: o.id, title: o.title, order: orderOf(me.sections, o.sections), start: start !== null && startOf(o.opening) === start ? start : null, template: me.template && o.template?.id === me.template.id ? me.template.name : null, way: wayOf(o)}));
  const repeated = recent.filter((r) => r.start).length >= ALIKE.starts, found = recent.filter((r) => r.order || (repeated && r.start)).toSorted((a, b) => Number(b.order !== null) * 2 + Number(b.start !== null) - Number(a.order !== null) * 2 - Number(a.start !== null));
  if (!found.length) return null;
  const used = new Set([wayOf(me), ...found.map((f) => f.way)]), last = me.sections.at(-1)!;
  return {with: found.slice(0, 3).map(({way: _, ...f}) => f), try: (WAYS.find(([way]) => !used.has(way)) ?? WAYS.find(([way]) => way !== wayOf(me))!)[2], front: found.some((f) => f.order) && roleOf(last.name) === 'after' && !same(last, me.sections[0]!)};
}
