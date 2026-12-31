import {z} from 'zod';

/**
 * 제작 담당 AI가 돌려주는 답의 양식. 일마다 같은 이름의 지침(.md)이 있다.
 * 개수와 글자 수는 여기서 막지 않고 checks.ts가 센다 (까닭: docs/08 2장).
 */

const id = z.string();
const ids = z.array(z.string());
/** 자료의 구분. real 실제 자료, related 관련 자료, reference 참고 화면, off 주제와 무관 */
export const Relation = z.enum(['real', 'related', 'reference', 'off']);
export const Source = z.enum(['commons', 'nasa', 'pixabay']);
const Status = z.enum(['ok', 'need_material']);
const Query = z.strictObject({source: Source, q: z.string()});

/** 추천 주제 3개 */
export const Ideas = z.strictObject({ideas: z.array(z.strictObject({topic: z.string(), reason: z.string()}))});

/** AI와 다듬기 */
export const Topic = z.strictObject({
  understood: z.strictObject({search: z.array(z.string()), opinions: z.array(z.string())}),
  suggestions: z.array(z.strictObject({field: z.enum(['topic', 'detail']), reason: z.string(), text: z.string()})),
});

/** 조사. 웹 검색을 쓰는 유일한 일 */
export const Search = z.strictObject({
  status: Status,
  premise: z.strictObject({ok: z.boolean(), note: z.string()}),
  pages: z.array(z.strictObject({url: z.string(), title: z.string(), why: z.string()})),
  media: z.array(z.strictObject({source: Source, q: z.string(), looking_for: z.string()})),
  missing: z.array(z.string()),
  notes: z.array(z.string()),
});

/** 자료 카드. url은 프로그램이 page_id로 채운다 */
export const Cards = z.strictObject({
  materials: z.array(z.strictObject({
    id, page_id: z.string(), claim: z.string(), quote: z.string(), quote_ko: z.string().nullable(),
    publisher: z.string(), published: z.string().nullable(),
    source_type: z.enum(['official', 'research', 'company', 'news', 'other']),
  })),
  notes: z.array(z.string()),
});

/** 방향 3개와, 찾은 사진·영상의 구분 */
export const Directions = z.strictObject({
  status: Status,
  directions: z.array(z.strictObject({
    id, title: z.string(), question: z.string(), summary: z.string(), reason: z.string(),
    source_ids: ids, media_ids: ids, needs: z.array(z.string()),
  })),
  media: z.array(z.strictObject({id, relation: Relation, reason: z.string()})),
  missing: z.array(z.string()),
  notes: z.array(z.string()),
});

/** 제목 3개와 구성. 대사는 없다 */
export const Outline = z.strictObject({
  status: Status,
  titles: z.array(z.strictObject({text: z.string(), source_ids: ids})),
  promise: z.string(),
  sections: z.array(z.strictObject({
    id, name: z.string(), content: z.string(), seconds: z.number(), source_ids: ids, shows: z.array(z.string()),
  })),
  missing: z.array(z.string()),
  notes: z.array(z.string()),
});

/** 대본 */
export const LineKind = z.enum(['fact', 'opinion', 'link']);
export const Script = z.strictObject({
  status: Status,
  lines: z.array(z.strictObject({id, section_id: z.string(), kind: LineKind, text: z.string(), source_ids: ids})),
  missing: z.array(z.string()),
  notes: z.array(z.string()),
});

/** 문장별 AI 도움. 적용하기 전에는 대본이 바뀌지 않는다 */
export const Line = z.strictObject({
  options: z.array(z.strictObject({text: z.string(), kind: LineKind, source_ids: ids})),
  note: z.string().nullable(),
});

/** 장면 나누기와 장면마다 찾을 것 */
const Draw = z.discriminatedUnion('kind', [
  z.strictObject({kind: z.literal('map'), country: z.string(), region: z.string(), place: z.string(), region_label: z.string(), place_label: z.string()}),
  z.strictObject({kind: z.literal('document'), source_id: z.string(), highlight: z.string(), translation: z.string()}),
  z.strictObject({kind: z.literal('number'), source_id: z.string(), label: z.string(), value: z.string(), quote_part: z.string()}),
]);
export const Shots = z.strictObject({
  phrases: z.array(z.strictObject({
    id, line_id: z.string(), text: z.string(),
    method: z.enum(['find', 'draw']),
    want: z.enum(['real', 'reference']),
    shows: z.string(),
    must_match: z.array(z.string()), prefer: z.array(z.string()), avoid: z.array(z.string()),
    media: z.enum(['photo', 'clip', 'any']),
    queries: z.array(Query),
    draw: Draw.nullable(),
    hard: z.string().nullable(),
    ask_ids: ids,
  })),
  notes: z.array(z.string()),
});

/** 자료 요청 다듬기 */
export const Asks = z.strictObject({
  asks: z.array(z.strictObject({
    id, sentence: z.string(),
    must_match: z.array(z.string()), prefer: z.array(z.string()), avoid: z.array(z.string()),
    media: z.enum(['photo', 'clip', 'any']),
    affects: ids,
    kept: z.array(z.strictObject({raw_part: z.string(), as: z.string()})),
    assumed: z.array(z.string()),
    left_out: z.array(z.strictObject({raw_part: z.string(), why: z.string(), instead: z.string()})),
  })),
  questions: z.array(z.strictObject({
    ask_id: z.string(), text: z.string(),
    options: z.array(z.strictObject({label: z.string(), effect: z.string()})),
    recommended: z.string(),
  })),
  notes: z.array(z.string()),
});

/** 후보 고르기 */
export const Pick = z.strictObject({
  picks: z.array(z.strictObject({
    phrase_id: z.string(),
    candidates: z.array(z.strictObject({
      label: z.string(), sees: z.string(), relation: Relation,
      verdict: z.enum(['fit', 'weak', 'wrong']),
      problem: z.enum(['false_fact', 'person', 'avoid', 'brand', 'text', 'injected']).nullable(),
    })),
    choice: z.string().nullable(),
    /** 잘라 낼 때 남길 자리 [가로, 세로]. 0~1 */
    focus: z.array(z.number().min(0).max(1)).length(2).nullable(),
    sure: z.boolean(),
    reason: z.string(),
  })),
});

/** 검토. 대본용과 화면용이 같은 양식을 쓴다 */
export const Review = z.strictObject({
  results: z.array(z.strictObject({
    check_id: z.string(),
    evidence: z.array(z.strictObject({target_id: z.string(), quote: z.string(), source_id: z.string().nullable(), source_quote: z.string().nullable()})),
    verdict: z.enum(['met', 'not_met', 'cannot_tell']),
    reason: z.string(),
  })),
  issues: z.array(z.strictObject({target_id: z.string(), check_id: z.string(), severity: z.enum(['must_fix', 'suggest']), reason: z.string(), fix: z.string()})),
  for_human: z.array(z.strictObject({target_id: z.string(), reason: z.string()})),
});

/** 설명 글 */
export const Publish = z.strictObject({description: z.string(), title_fix: z.string().nullable(), title_reason: z.string().nullable()});

/** 일의 목록. 이름이 곧 지침 파일의 이름이다. seconds는 시간 제한, role은 사용량을 나눠 셀 때의 담당 */
export const TASKS = {
  ideas: {form: Ideas, role: '기획', tools: '', seconds: 120},
  topic: {form: Topic, role: '기획', tools: '', seconds: 120},
  search: {form: Search, role: '기획', tools: 'WebSearch', seconds: 420},
  cards: {form: Cards, role: '기획', tools: '', seconds: 420},
  directions: {form: Directions, role: '기획', tools: '', seconds: 240},
  outline: {form: Outline, role: '기획', tools: '', seconds: 240},
  script: {form: Script, role: '대본', tools: '', seconds: 900},
  line: {form: Line, role: '대본', tools: '', seconds: 120},
  shots: {form: Shots, role: '자료', tools: '', seconds: 420},
  asks: {form: Asks, role: '자료', tools: '', seconds: 240},
  pick: {form: Pick, role: '자료', tools: '', seconds: 240},
  'review-script': {form: Review, role: '검토', tools: '', seconds: 900},
  'review-scenes': {form: Review, role: '검토', tools: '', seconds: 240},
  publish: {form: Publish, role: '기획', tools: '', seconds: 120},
} as const;
export type Task = keyof typeof TASKS;
