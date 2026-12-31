import type {z} from 'zod';
import type {Asks, Cards, Outline, Pick, Review, Script, Shots} from './forms.ts';

/** 양식으로 막지 못하는 것을 세고 비교한다. 찾은 문제를 글로 돌려주고, 없으면 빈 목록이다. */

type Of<T extends z.ZodType> = z.infer<T>;
/** 띄어쓰기와 따옴표, 줄표의 모양만 맞춘다 */
export const plain = (t: string) => t.normalize('NFC').replace(/[‘’´`]/g, "'").replace(/[“”]/g, '"').replace(/[–—]/g, '-').replace(/\s+/g, '');
export const within = (part: string, whole: string) => part.trim() !== '' && plain(whole).includes(plain(part));
/** 띄어쓰기를 뺀 글자 수 */
export const letters = (t: string) => t.replace(/\s/g, '').length;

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

export function checkShots(s: Of<typeof Shots>, lines: {id: string; text: string}[], cards: {id: string; quote: string}[]): string[] {
  const quote = (id: string) => cards.find((c) => c.id === id)?.quote ?? '';
  return [
    ...lines.filter((l) => s.phrases.filter((p) => p.line_id === l.id).map((p) => p.text).join('').replace(/\s/g, '') !== l.text.replace(/\s/g, '')).map((l) => `${l.id}: 나눈 글이 문장과 다르다`),
    ...s.phrases.flatMap((p) => p.queries.filter((q) => q.q.trim().split(/\s+/).length > 4).map((q) => `${p.id}: 검색어가 길다 "${q.q}"`)),
    ...s.phrases.filter((p) => p.queries.length === 0).map((p) => `${p.id}: 검색어가 없다`),
    ...s.phrases.filter((p) => p.method === 'draw' && !p.draw).map((p) => `${p.id}: 그릴 내용이 없다`),
    ...s.phrases.flatMap((p) => {
      if (p.draw?.kind === 'document' && !within(p.draw.highlight, quote(p.draw.source_id))) return [`${p.id}: 문서의 대목이 원문에 없다`];
      if (p.draw?.kind === 'number' && !within(p.draw.quote_part, quote(p.draw.source_id))) return [`${p.id}: 숫자의 대목이 원문에 없다`];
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
