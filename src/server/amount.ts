/**
 * 화면에 적을 숫자가 근거의 숫자와 같은지 본다. 수와 자릿수, 단위, "넘게"와 "약" 같은 말까지 같아야 한다.
 * 표에 없는 단위나 읽는 법이 둘인 글은 모르는 것으로 두고 통과시키지 않는다 (docs/39 4장)
 */

/** 같은 kind끼리만 견준다. size는 그 안에서 가장 작은 단위의 몇 배인가 */
type Unit = {kind: string; size: number};
type Words = [kind: string, size: number, korean: string[], english: string[]];
const TABLE: Words[] = [
  ['사람', 1, ['명', '인', '사람'], ['people', 'persons', 'person', 'men', 'man', 'women', 'woman', 'astronauts', 'astronaut', 'passengers', 'passenger', 'soldiers', 'soldier', 'workers', 'worker', 'residents', 'inhabitants', 'employees', 'visitors', 'students', 'children', 'deaths', 'casualties', 'survivors', 'members', 'crew members']],
  ['시간', 1, ['초'], ['seconds', 'second', 'secs', 'sec']], ['시간', 60, ['분'], ['minutes', 'minute', 'mins', 'min']], ['시간', 3600, ['시간'], ['hours', 'hour', 'hrs', 'hr']], ['시간', 86400, ['일'], ['days', 'day']], ['시간', 604800, ['주일', '주'], ['weeks', 'week']],
  // 달과 해는 날수가 일정하지 않아 날과 바꾸지 않는다
  ['달', 1, ['개월', '달'], ['months', 'month']], ['달', 12, ['년'], ['years', 'year']],
  ['길이', 1, ['밀리미터', 'mm'], ['millimeters', 'millimetres', 'mm']], ['길이', 10, ['센티미터', 'cm'], ['centimeters', 'centimetres', 'centimeter', 'centimetre', 'cm']], ['길이', 1000, ['미터', 'm'], ['meters', 'metres', 'meter', 'metre', 'm']], ['길이', 1e6, ['킬로미터', 'km'], ['kilometers', 'kilometres', 'kilometer', 'kilometre', 'km']],
  ['마일', 1, ['마일'], ['miles', 'mile', 'mi']], ['피트', 1, ['피트'], ['feet', 'foot', 'ft']], ['인치', 1, ['인치'], ['inches', 'inch']],
  ['무게', 1, ['그램', 'g'], ['grams', 'gram', 'g']], ['무게', 1000, ['킬로그램', 'kg'], ['kilograms', 'kilogram', 'kg']],
  // 미국의 톤과 미터법의 톤이 달라 킬로그램과 바꾸지 않는다
  ['톤', 1, ['톤'], ['tons', 'ton', 'tonnes', 'tonne']], ['파운드', 1, ['파운드'], ['pounds', 'pound', 'lbs', 'lb']], ['온스', 1, ['온스'], ['ounces', 'ounce', 'oz']],
  ['비율', 1, ['퍼센트', '%'], ['percent', 'per cent', '%']],
  ['달러', 1, ['달러'], ['dollars', 'dollar']], ['원', 1, ['원'], ['won']], ['엔', 1, ['엔'], ['yen']], ['유로', 1, ['유로'], ['euros', 'euro']],
  ['횟수', 1, ['번', '회', '차례'], ['times']], ['나무', 1, ['그루'], ['trees', 'tree']], ['권', 1, ['권'], ['books', 'book', 'volumes']], ['대', 1, ['대'], ['cars', 'car', 'vehicles', 'aircraft', 'airplanes', 'planes']], ['척', 1, ['척'], ['ships', 'ship', 'boats', 'vessels']], ['나라', 1, ['개국', '개 나라'], ['countries', 'nations']],
  ['개수', 1, ['개'], []],
];
const MONEY: Record<string, string> = {$: '달러', '₩': '원', '¥': '엔', '€': '유로'};
const list = (at: 2 | 3) => TABLE.flatMap((row) => row[at].map((word) => ({word, kind: row[0], size: row[1]}))).sort((a, b) => b.word.length - a.word.length);
const KOREAN = list(2), ENGLISH = list(3);

const BIG: Record<string, number> = {조: 1e12, 억: 1e8, 만: 1e4}, SMALL: Record<string, number> = {천: 1e3, 백: 1e2, 십: 10}, ENGLISH_BIG: Record<string, number> = {hundred: 1e2, thousand: 1e3, million: 1e6, billion: 1e9, trillion: 1e12};
const DIGITS = /^(?:\d{1,3}(?:,\d{3})+(?![\d,])|\d+)(?:\.\d+)?/;

/** 글의 맨 앞에 있는 수. "1만 7,551", "3천 5백만", "1.5 million"을 읽는다. 자릿수의 차례가 맞지 않으면 null이다 */
function numberAt(text: string): {n: number; length: number; /** 쉼표도 자릿수 낱말도 없는 네 자리 수. 연도일 수 있다 */ bare: boolean} | null {
  const first = DIGITS.exec(text);
  if (!first) return null;
  const english = /^\s*(hundred|thousand|million|billion|trillion)\b/i.exec(text.slice(first[0].length)), plain = Number(first[0].replaceAll(',', ''));
  if (english) return {n: plain * ENGLISH_BIG[english[1]!.toLowerCase()]!, length: first[0].length + english[0].length, bare: false};
  let at = 0, total = 0, group = 0, lastBig = Infinity, lastSmall = Infinity, words = false;
  for (;;) {
    const space = at ? /^\s*/.exec(text.slice(at))![0].length : 0, rest = text.slice(at + space), digits = DIGITS.exec(rest)?.[0] ?? '', after = rest.slice(digits.length), gap = /^\s*/.exec(after)![0].length, small = SMALL[after[gap] ?? ''], big = BIG[after[gap] ?? ''];
    if (digits) {
      const n = Number(digits.replaceAll(',', '')), size = small ?? 1;
      // "3 5명"처럼 자릿수 없이 이어진 수는 하나의 수가 아니다
      if (at && lastSmall === 1) return null;
      if (n * size >= lastSmall || (size >= lastSmall)) return null;
      group += n * size;
      lastSmall = size;
      at += space + digits.length + (small ? gap + 1 : 0);
      words ||= small !== undefined;
      if (small) continue;
    } else if (small && at) {
      // "3천백"의 백은 일백이다
      if (small >= lastSmall) return null;
      group += small;
      lastSmall = small;
      at += space + 1;
      continue;
    }
    const tail = text.slice(at), lead = /^\s*/.exec(tail)![0].length, unit = BIG[tail[lead] ?? ''];
    if (unit && group > 0) {
      if (unit >= lastBig || group * unit >= lastBig) return null;
      total += group * unit;
      group = 0;
      lastBig = unit;
      lastSmall = Infinity;
      words = true;
      at += lead + 1;
      if (/^\s*\d/.test(text.slice(at))) continue;
    } else if (big && !digits) return null;
    break;
  }
  if (group >= lastBig) return null;
  return {n: total + group, length: at, bare: !words && /^\d{4}$/.test(first[0])};
}

function unitAt(text: string): {unit: Unit; length: number; korean: boolean} | null {
  const space = /^[\s-]*/.exec(text)![0].length, body = text.slice(space);
  for (const {word, kind, size} of KOREAN) {
    if (!body.startsWith(word)) continue;
    const next = body.slice(word.length);
    if (word === '분' && /^의\s*\d/.test(next)) continue;
    // "일본"의 일이나 "인치"의 인을 단위로 읽지 않는다. 뒤에는 조사나 띄어쓰기만 온다
    if (/^[a-z%]/i.test(word) ? /^[a-z]/i.test(next) : !/^(?:$|[^\p{L}\p{N}]|(?:이|가|은|는|을|를|의|에|과|와|도|만|쯤|째|씩|간|동안|여|로|으로|까지|부터|보다|에서|이나|이었|였|입니|이다|이고|정도|이상|이하|미만|넘|초과)(?!분의))/u.test(next)) continue;
    return {unit: {kind, size}, length: space + word.length, korean: !/^[a-z%]/i.test(word)};
  }
  for (const {word, kind, size} of ENGLISH) if (body.toLowerCase().startsWith(word) && !/^[a-z]/i.test(body.slice(word.length))) return {unit: {kind, size}, length: space + word.length, korean: false};
  return null;
}

type Sense = 'about' | 'over' | 'under' | null;
/** 수 앞뒤의 "약", "넘게", "이하". 근거가 어림수면 화면에도 그렇게 적어야 한다 */
function senseOf(before: string, after: string): Sense {
  if (/(?:more than|over|at least|above|exceed(?:s|ed|ing)?|no fewer than|최소|적어도)\s*[$€¥₩]?$/i.test(before) || /^\s*(?:이상|초과|(?:을|를|이|가)?\s*넘|or more|and over|\+|여\s*(?:명|개))/i.test(after)) return 'over';
  if (/(?:less than|fewer than|under|at most|up to|below|no more than|최대|많아야)\s*[$€¥₩]?$/i.test(before) || /^\s*(?:이하|미만|or less|or fewer)/i.test(after)) return 'under';
  if (/(?:about|around|approximately|roughly|nearly|almost|some|an estimated|약|대략|거의)\s*[$€¥₩]?$/i.test(before) || /^\s*(?:쯤|정도|가량|안팎|or so)/i.test(after)) return 'about';
  return null;
}

export type Amount = {n: number; kind: string; sense: Sense; /** 글에서 차지하는 자리 */ from: number; to: number};
/** 글에 있는 수량. 확실히 읽은 것만 넣는다. 차례, 범위, 분수, 나이, 연도, "하루에 몇"은 뺀다 */
export function amountsIn(text: string): Amount[] {
  const out: (Amount & {size: number})[] = [];
  for (let at = 0; at < text.length;) {
    if (!/\d/.test(text[at]!)) { at++; continue; }
    const number = numberAt(text.slice(at)), skip = /^[\d.,]+/.exec(text.slice(at))![0].length;
    if (!number) { at += skip; continue; }
    const before = text.slice(0, at), money = MONEY[/([$€¥₩])\s*$/.exec(before)?.[1] ?? ''], end = at + number.length, more = /^\s*여(?=\s*\p{L})/u.exec(text.slice(end))?.[0].length ?? 0, found = money ? {unit: {kind: money, size: 1}, length: 0, korean: false} : unitAt(text.slice(end + more)), to = end + (found ? more + found.length : 0), after = text.slice(to);
    const from = at;
    at = Math.max(to, at + skip);
    if (!found) continue;
    // 범위("30-40", "30 to 40"), 분수, 번호, 음수, 나이("30-year-old"), 한쪽에만 붙는 말("30 a day")
    const head = before.replace(/\s*[$€¥₩]?\s*$/, ''), close = head.length === before.length;
    if ((close && /[a-z제\-–−/:#.]$/i.test(head)) || /(?:\d\s*[-–~]|\d\s+to|between|between\s[^.]*\sand|\bno\.|제)$/i.test(head)) continue;
    if (/^\s*(?:[-–~]|to)\s*[$€¥₩]?\d/i.test(text.slice(end)) || /^\s*(?:[-–~]|to)\s*[$€¥₩]?\d/i.test(after) || /^[\s-]*old\b/i.test(after) || /^\s*(?:per\b|an?\b|each\b|every\b|\/|당\b|분의)/i.test(after)) continue;
    // "in 1950 people began"의 1950은 사람 수가 아니다. 우리말로 "1950명"이라고 붙여 적은 것만 수로 본다
    if (number.bare && !money && !(found.korean && found.unit.kind !== '달')) continue;
    const sense = more ? 'over' as const : senseOf(before, after), last = out.at(-1), between = last && text.slice(last.to, from);
    // "4 hours 52 minutes"는 하나의 길이다
    if (last && last.kind === found.unit.kind && found.unit.size < last.size && !sense && /^\s*(?:,|and|,\s*and)?\s*$/i.test(between!)) { last.n += number.n * found.unit.size; last.size = found.unit.size; last.to = to; continue; }
    out.push({n: number.n * found.unit.size, kind: found.unit.kind, sense, size: found.unit.size, from, to});
  }
  return out.map(({size: _, ...a}) => a);
}

/** 화면에 적을 값 하나. 값 말고 다른 글이 섞여 있으면 null이다 */
export function amountIn(value: string): Amount | null {
  const text = value.normalize('NFC').trim(), [one, ...rest] = amountsIn(text);
  if (!one || rest.length) return null;
  return /^(?:약|대략|거의|최소|최대|적어도)?\s*[$€¥₩]?$/.test(text.slice(0, one.from)) && /^\s*(?:이상|이하|미만|초과|쯤|정도|가량|안팎|(?:을|를|이|가)?\s*넘게)?$/.test(text.slice(one.to)) ? one : null;
}
/** 화면의 값이 근거의 그 대목(part)에 같은 수, 같은 단위로 적혀 있는가. part가 숫자만이면 원문(quote)에서 뒤의 단위까지 본다 */
export function sameAmount(value: string, quote: string, part: string): boolean {
  const shown = amountIn(value), at = quote.indexOf(part);
  if (!shown || at < 0) return false;
  const near = amountsIn(quote).filter((a) => a.from < at + part.length && a.to > at);
  return near.some((a) => a.kind === shown.kind && a.sense === shown.sense && Math.abs(a.n - shown.n) <= Math.abs(a.n) * 1e-9);
}
