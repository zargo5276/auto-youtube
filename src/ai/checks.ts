import type {z} from 'zod';
import {isList, NAMES, type Item} from '../brief.ts';
import {LIMITS} from '../look.ts';
import {onlyHangul} from '../real.ts';
import type {Asks, Brief, Cards, Ideas, Outline, Pick, Review, Script, Shots} from './forms.ts';

/** 양식으로 막지 못하는 것을 세고 비교한다. 찾은 문제를 글로 돌려주고, 없으면 빈 목록이다. */

type Of<T extends z.ZodType> = z.infer<T>;
/** 띄어쓰기와 따옴표, 줄표의 모양만 맞춘다 */
export const plain = (t: string) => t.normalize('NFC').replace(/[‘’´`]/g, "'").replace(/[“”]/g, '"').replace(/[–—]/g, '-').replace(/\s+/g, '');
export const within = (part: string, whole: string) => part.trim() !== '' && plain(whole).includes(plain(part));
/** 띄어쓰기를 뺀 글자 수 */
export const letters = (t: string) => t.replace(/\s/g, '').length;

/** 누구나 쓰거나 고칠 수 있는 곳. AI가 백과사전이나 언론이라고 적어도 주소로 가린다 */
const OPEN_SITES = /(^|\.)(wikipedia|wikimedia|wikidata|wikiwand|namu|fandom|blogspot|wordpress|tistory|medium|substack|brunch|velog|quora|reddit|blog|cafe|kin|youtube)\./;
export const isWeak = ({url, kind}: {url: string | null; kind: string}) => kind === 'other' || (url !== null && URL.canParse(url) && OPEN_SITES.test(new URL(url).host));

/** 다른 낱말의 첫 글자일 수 있는 단위("만세", "배급표", "개발", "조종사")는 끝나거나 조사가 붙을 때만 단위로 본다 */
const TAIL = '(?![가-힣])|(?=(?:이나|이|가|은|는|을|를|의|에|로|으로|와|과|도|만|나|씩|째|쯤|정도|짜리|여|간|이상|이하|미만|동안|뒤|전|후|안|까지|부터|보다|마다|밖에|당|차|반|대|뿐|였|인|입|이었|이다)(?:[^가-힣]|[가-힣]{0,3}(?![가-힣])))';
const SCALE = {천: 1e3, 백: 1e2, 십: 10, 만: 1e4, 억: 1e8, 조: 1e12, thousand: 1e3, million: 1e6, billion: 1e9} as Record<string, number>;
/**
 * 단위가 붙은 숫자: 연도, 횟수, 크기. "아폴로 11호", "1차"처럼 이름에 든 숫자는 세지 않는다.
 * "B-29"처럼 영문에 이어진 숫자와 "3·1 만세"처럼 가운뎃점으로 이은 날짜의 뒤 숫자도 이름이다.
 */
const AMOUNT = new RegExp(`(?<![\\d,.]|[A-Za-z]-?|\\d·(?=\\d+\\s))\\d[\\d,.]*\\s*(?:여\\s*)?(?:천|백|십)?\\s*(?:(?:만|억|조)\\s*)?(?:년|세기|개월|월|일(?=[\\s,.)]|간|째|$)|명|퍼센트|%|킬로|km|kg|미터|m(?![a-z])|센티|톤|원|달러|시간|마리|도(?=[\\s,.)]|를|까지|$)|(?:천|백|만|억|조|배|개|번|회|분|초|층|살)(?:${TAIL}))`, 'g');
/** 글에 든 수. "1,700"과 "1700", "3만"과 "30,000"은 같은 수다 */
const numbersIn = (text: string) => new Set([...text.matchAll(/(\d[\d,]*(?:\.\d+)?)\s*(?:여\s*)?(천|백|십)?\s*(만|억|조|thousand\b|million\b|billion\b)?/gi)].flatMap(([, n, a, b]) => {
  const plain = Number(n!.replaceAll(',', '')), full = plain * (SCALE[a ?? ''] ?? 1) * (SCALE[(b ?? '').toLowerCase()] ?? 1);
  return full === plain ? [plain] : [full, plain];
}));
/** 조사하지 않고 적은 숫자. known은 이용자가 적은 글이나 조사한 자료다 */
export function madeUp(text: string, known: string): string[] {
  const all = numbersIn(known);
  return [...text.matchAll(AMOUNT)].map((m) => m[0].trim()).filter((x) => !all.has(Math.max(...numbersIn(x))));
}

const bare = (t: string) => t.normalize('NFC').toLowerCase().replace(/[^\p{L}\p{N}]/gu, '');
/** 두 주제가 같은 이야기인가. 띄어쓰기와 조사만 다른 것까지 가린다. 낱말이 다른 같은 이야기는 AI가 가린다 */
export function sameTopic(a: string, b: string): boolean {
  const x = bare(a), y = bare(b), pairs = (t: string) => new Set(Array.from({length: Math.max(0, t.length - 1)}, (_, i) => t.slice(i, i + 2)));
  if (!x || !y) return false;
  const [short, long] = x.length < y.length ? [x, y] : [y, x];
  if (x === y || (short.length >= 6 && long.includes(short))) return true;
  const p = pairs(x), q = pairs(y);
  return (2 * [...p].filter((t) => q.has(t)).length) / Math.max(1, p.size + q.size) >= 0.6;
}
type IdeaCard = Of<typeof Ideas>['ideas'][number];
/** 추천 주제 하나의 문제. 없으면 null */
export function ideaProblem(x: IdeaCard, before: IdeaCard[], {made, seen, known}: {made: string[]; seen: string[]; known: string}): string | null {
  const said = madeUp(`${x.topic} ${x.question} ${x.shows}`, known), of = (list: string[]) => list.find((t) => sameTopic(t, x.topic));
  if (!x.topic.trim() || x.topic.length > LIMITS.brief || !x.search.commons.trim()) return `빈칸이 있거나 주제가 길다: ${x.topic}`;
  if (of(made)) return `이미 만든 영상과 같다: ${x.topic}`;
  if (of(seen)) return `이미 보여 준 주제다: ${x.topic}`;
  if (of(before.map((b) => b.topic))) return `다른 카드와 겹친다: ${x.topic}`;
  return said.length ? `조사하지 않은 숫자가 있다: ${x.topic} (${said.join(', ')})` : null;
}

type BriefItem = Of<typeof Brief>['items'][number];
/** 한 항목의 보기에서 쓸 수 있는 것만. 길거나 조사하지 않은 숫자가 든 것은 뺀다 */
export function goodOptions({item, options}: BriefItem, known: string): string[] {
  const all = options.map((o) => o.trim()).filter((o, i, list) => o && o.length <= LIMITS.brief && list.indexOf(o) === i);
  // 시청자의 나이와 말투의 길이는 조사할 사실이 아니다
  return item === 'viewer' || item === 'tone' ? all : all.filter((o) => !madeUp(o, known).length);
}
/** wanted는 답해야 하는 항목. 부탁을 받아 고칠 때는 무엇을 고칠지 AI가 정하므로 null이다 */
export function checkBrief(b: Of<typeof Brief>, wanted: readonly Item[] | null, known: string, before: Partial<Record<Item, readonly string[]>> = {}): string[] {
  return [
    ...(wanted ?? []).filter((i) => !b.items.some((x) => x.item === i)).map((i) => `${NAMES[i]}(${i})의 답이 없다`),
    ...b.items.flatMap((x) => {
      const good = goodOptions(x, known), name = NAMES[x.item], few = x.item === 'leave_out' ? 0 : x.item === 'parts' ? 3 : 2;
      return [
        ...x.options.flatMap((o) => (x.item === 'viewer' || x.item === 'tone' ? [] : madeUp(o, known).map((n) => `${name}: 조사하지 않은 숫자 "${n}"`))),
        ...x.options.filter((o) => o.trim().length > LIMITS.brief).map(() => `${name}: 보기가 ${LIMITS.brief}자를 넘는다`),
        ...(wanted && good.length < few ? [`${name}: 쓸 수 있는 보기가 ${good.length}개뿐이다`] : []),
        ...(good.length > (isList(x.item) ? LIMITS.parts : 5) ? [`${name}: 보기가 너무 많다`] : []),
        ...(wanted && !isList(x.item) && good[0] && !x.said && before[x.item]?.includes(good[0]) ? [`${name}: 앞에서 추천한 것과 같다`] : []),
      ];
    }),
  ];
}

/** 원문에 없는 카드를 버린다 */
export function splitCards(cards: Of<typeof Cards>, pages: {id: string; text: string}[]) {
  const ok = (c: Of<typeof Cards>['materials'][number]) => {
    const page = pages.find((p) => p.id === c.page_id);
    return page !== undefined && within(c.quote, page.text);
  };
  return {kept: cards.materials.filter(ok), dropped: cards.materials.filter((c) => !ok(c))};
}

export function checkOutline(o: Of<typeof Outline>, seconds: number, cardIds: string[]): string[] {
  const sum = o.sections.reduce((a, s) => a + s.seconds, 0);
  return [
    ...(Math.abs(sum - seconds) > seconds * 0.05 ? [`길이의 합 ${sum}초가 ${seconds}초와 다르다`] : []),
    ...o.titles.filter((t) => t.text.length > 40).map((t) => `제목이 40자를 넘는다: ${t.text}`),
    ...[...o.titles, ...o.sections].flatMap((x) => x.source_ids).filter((i) => !cardIds.includes(i)).map((i) => `없는 카드 ${i}`),
  ];
}

export function checkScript(s: Of<typeof Script>, range: {min: number; max: number}, cardIds: string[]): string[] {
  const n = s.lines.reduce((a, l) => a + letters(l.text), 0);
  return [
    ...(n < range.min || n > range.max ? [`글자 수 ${n}자가 ${range.min}~${range.max}자를 벗어난다`] : []),
    ...s.lines.filter((l) => l.kind === 'fact' && l.source_ids.length === 0).map((l) => `${l.id}: 사실인데 출처가 없다`),
    ...s.lines.filter((l) => l.kind !== 'fact' && /\d/.test(l.text)).map((l) => `${l.id}: 숫자가 있는데 사실로 표시되지 않았다`),
    ...s.lines.flatMap((l) => l.source_ids.filter((i) => !cardIds.includes(i)).map((i) => `${l.id}: 없는 카드 ${i}`)),
  ];
}

/** 분위기를 찾을 조건으로 적은 것. 조건이 많아지면 맞는 자료가 없어진다. about(주제와 대사)에 나오는 낱말은 찾을 사실이다 */
export const isMood = (t: string, mood: string | undefined, about: string) => mood !== undefined && within(t, mood) && !within(t, about);
const piecesOf = (mood: string) => mood.split(/[,·/]/).map((x) => x.trim()).filter((x) => x.length > 1);
/** 검색어에 분위기가 통째로 들어 있는가 */
export const hasMood = (q: string, mood: string | undefined, about: string) => mood !== undefined && (isMood(q, mood, about) || piecesOf(mood).some((x) => within(x, q) && !within(x, about)));
/** 검색어에서 분위기를 나타내는 말만 뺀다. 남는 것이 없으면 빈 글이다 */
export const plainQuery = (q: string, mood: string | undefined, about: string) => (mood === undefined ? q : isMood(q, mood, about) ? '' : piecesOf(mood).reduce((t, x) => (within(x, about) ? t : t.replaceAll(x, ' ')), q).split(/\s+/).filter((w) => w.length < 2 || !isMood(w, mood, about)).join(' ').trim());
export function checkShots(s: Of<typeof Shots>, lines: {id: string; text: string}[], cards: {id: string; quote: string}[], mood?: string, topic = ''): string[] {
  const quote = (id: string) => cards.find((c) => c.id === id)?.quote ?? '';
  return [
    ...lines.filter((l) => s.phrases.filter((p) => p.line_id === l.id).map((p) => p.text).join('').replace(/\s/g, '') !== l.text.replace(/\s/g, '')).map((l) => `${l.id}: 나눈 글이 문장과 다르다`),
    ...s.phrases.flatMap((p) => p.queries.filter((q) => q.q.trim().split(/\s+/).length > 4).map((q) => `${p.id}: 검색어가 길다 "${q.q}"`)),
    ...s.phrases.flatMap((p) => { const about = `${topic}\n${lines.find((l) => l.id === p.line_id)?.text ?? ''}`; return [...p.must_match.filter((t) => isMood(t, mood, about)), ...p.queries.map((q) => q.q).filter((q) => hasMood(q, mood, about))].map((t) => `${p.id}: 분위기 "${t}"는 prefer에만 적는다`); }),
    ...s.phrases.flatMap((p) => p.people.filter(onlyHangul).map((name) => `${p.id}: 인물 "${name}"의 영어 표기가 없다`)),
    ...s.phrases.filter((p) => p.queries.length === 0).map((p) => `${p.id}: 검색어가 없다`),
    ...s.phrases.filter((p) => p.method === 'draw' && !p.draw).map((p) => `${p.id}: 그릴 내용이 없다`),
    ...s.phrases.flatMap((p) => {
      if (p.draw?.kind === 'document' && !within(p.draw.highlight, quote(p.draw.source_id))) return [`${p.id}: 문서의 대목이 원문에 없다`];
      if (p.draw?.kind === 'route' && !within(p.draw.quote_part, quote(p.draw.source_id))) return [`${p.id}: 경로의 대목이 원문에 없다`];
      if (p.draw?.kind === 'route' && p.draw.via.length > 2) return [`${p.id}: 들른 곳은 둘까지다`];
      if (p.draw?.kind === 'number' && !within(p.draw.quote_part, quote(p.draw.source_id))) return [`${p.id}: 숫자의 대목이 원문에 없다`];
      if (p.draw?.kind === 'number' && !p.draw.versus) return [`${p.id}: 견줄 대상이 없는 숫자다. 사진을 find로 찾는다`];
      if (p.draw?.kind === 'number' && !within(p.draw.versus!.quote_part, quote(p.draw.versus!.source_id))) return [`${p.id}: 견줄 숫자의 대목이 원문에 없다`];
      return [];
    }),
  ];
}

export function checkAsks(a: Of<typeof Asks>, asks: {id: string; raw: string; exclude?: string}[]): string[] {
  return [
    ...asks.filter((x) => !a.asks.some((y) => y.id === x.id)).map((x) => `${x.id}: 답이 없다`),
    ...a.asks.flatMap((y) => {
      const x = asks.find((i) => i.id === y.id);
      if (!x) return [`${y.id}: 없는 요청이다`];
      return [...y.kept, ...y.left_out].filter((k) => !within(k.raw_part, `${x.raw} ${x.exclude ?? ''}`)).map((k) => `${y.id}: 원문에 없는 대목 "${k.raw_part}"`);
    }),
    ...(a.questions.length > 3 ? ['질문이 3개를 넘는다'] : []),
    ...a.questions.filter((q) => !q.options.some((o) => o.label === q.recommended)).map((q) => `추천 보기가 보기에 없다: ${q.text}`),
  ];
}

export function checkPick(p: Of<typeof Pick>, phrases: {id: string; want: 'real' | 'reference'; labels: string[]}[]): string[] {
  return phrases.flatMap((ph) => {
    const got = p.picks.find((x) => x.phrase_id === ph.id);
    if (!got) return [`${ph.id}: 답이 없다`];
    const bad = ph.labels.filter((l) => !got.candidates.some((c) => c.label === l)).map((l) => `${ph.id}: 후보 ${l}의 판정이 없다`);
    if (got.choice === null) return bad;
    const c = got.candidates.find((x) => x.label === got.choice);
    if (!c || c.verdict !== 'fit') return [...bad, `${ph.id}: 맞지 않는 후보를 골랐다`];
    if (ph.want === 'real' && c.relation !== 'real') return [...bad, `${ph.id}: 실제 자료가 아닌 것을 골랐다`];
    return bad;
  });
}

/** 옮긴 문장이 진짜인지, 사실 문장을 빠뜨리지 않았는지 */
export function checkReview(r: Of<typeof Review>, lines: {id: string; kind: string; text: string}[], cards: {id: string; quote: string}[]): string[] {
  const facts = r.results.find((x) => x.check_id === 'C2')?.evidence ?? [];
  return [
    ...lines.filter((l) => l.kind === 'fact' && !facts.some((e) => e.target_id === l.id)).map((l) => `${l.id}: 사실 확인에서 빠졌다`),
    ...r.results.flatMap((x) => x.evidence.flatMap((e) => {
      const l = lines.find((i) => i.id === e.target_id);
      const c = cards.find((i) => i.id === e.source_id);
      return [
        ...(l && !within(e.quote, l.text) ? [`${x.check_id} ${e.target_id}: 대본에 없는 문장을 옮겼다`] : []),
        ...(e.source_quote && (!c || !within(e.source_quote, c.quote)) ? [`${x.check_id} ${e.target_id}: 카드에 없는 원문을 옮겼다`] : []),
      ];
    })),
  ];
}
