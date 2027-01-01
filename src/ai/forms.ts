import {z} from 'zod';
import {ITEMS} from '../brief.ts';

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

/** 추천 주제. search는 프로그램이 자료의 양을 셀 검색어다 */
export const Ideas = z.strictObject({ideas: z.array(z.strictObject({
  topic: z.string(), question: z.string(), shows: z.string(), search: z.strictObject({commons: z.string(), nasa: z.string().nullable(), pixabay: z.string().nullable()}),
}))});

/** 세부 정하기. 첫 보기가 추천값이다. said는 상세 내용에서 그 항목을 정한 대목이다 */
export const Brief = z.strictObject({
  items: z.array(z.strictObject({item: z.enum(ITEMS), options: z.array(z.string()), said: z.string().nullable()})),
  conflicts: z.array(z.strictObject({item: z.enum(ITEMS), note: z.string()})),
  say: z.string().nullable(),
});

/** 주제 이해. 검색해도 되는 내용과 이용자의 의견을 가른다 */
export const Topic = z.strictObject({
  understood: z.strictObject({search: z.array(z.string()), opinions: z.array(z.string()), avoid: z.array(z.string())}),
});

/** 조사. 웹 검색을 쓴다 */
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
    id, title: z.string(), question: z.string(), summary: z.string(), reason: z.string(), angle: z.string(), ending: z.string(),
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
const City = z.strictObject({country: z.string(), region: z.string(), place: z.string(), label: z.string()});
const Draw = z.discriminatedUnion('kind', [
  /** 두 곳 사이의 길. path는 들른 곳을 아는가(stops), 간 방향만 아는가(direction) */
  z.strictObject({kind: z.literal('route'), source_id: z.string(), quote_part: z.string(), from: City, to: City, via: z.array(City), path: z.enum(['stops', 'direction'])}),
  z.strictObject({kind: z.literal('map'), country: z.string(), region: z.string(), place: z.string(), region_label: z.string(), place_label: z.string()}),
  z.strictObject({kind: z.literal('document'), source_id: z.string(), highlight: z.string(), translation: z.string()}),
  z.strictObject({kind: z.literal('number'), source_id: z.string(), label: z.string(), value: z.string(), quote_part: z.string(),
    /** 견줄 대상. 이것이 없으면 그리지 않는다. 이 칸이 없던 때의 장면은 null */ versus: z.strictObject({source_id: z.string(), label: z.string(), value: z.string(), quote_part: z.string()}).nullable().default(null)}),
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
    /** 이 장면에 나오는 실제 인물의 이름. "존 영(John Young)"처럼 영어 표기를 함께 적는다. 이 칸이 없던 때의 장면은 비어 있다 */ people: z.array(z.string()).default([]),
    /** 실제로 있었던 사건의 순간을 말하는 장면인가. null이면 이 칸이 없던 때의 장면이다 */ event: z.boolean().nullable().default(null),
    ask_ids: ids,
  })),
  notes: z.array(z.string()),
});

/** AI 이미지 주문 글. 실제 인물이나 사건의 장면이면 글 대신 보여 줄 것 셋을 제안한다 */
export const Order = z.strictObject({
  image: z.string().nullable(), clip: z.string().nullable(),
  instead: z.array(z.strictObject({kind: z.enum(['thing', 'place', 'symbol']), shows: z.string()})),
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
    /** 여럿 가운데 하나를 말할 때 그것을 가리키는 표시. 제안일 뿐이고 사람이 확인해야 영상에 나온다. 이 칸이 없던 때의 답은 null */
    mark: z.strictObject({kind: z.enum(['ring', 'underline', 'line']), at: z.array(z.number().min(0).max(1)).length(2), size: z.array(z.number().min(0).max(1)).length(2), name: z.string(), evidence: z.string()}).nullable().default(null),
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

/** 사실 확인. 웹 검색을 쓴다. 주소와 대목이 진짜인지는 프로그램이 본다 */
export const FactCheck = z.strictObject({
  lines: z.array(z.strictObject({
    id, verdict: z.enum(['right', 'wrong', 'unsure']), reason: z.string(), fix: z.string().nullable(),
    sources: z.array(z.strictObject({
      url: z.string(), title: z.string(), publisher: z.string(), kind: z.enum(['public', 'official', 'academic', 'encyclopedia', 'news', 'other']),
      quote: z.string(), quote_ko: z.string().nullable(),
    })),
  })),
  notes: z.array(z.string()),
});

/** 설명 글 */
export const Publish = z.strictObject({description: z.string(), title_fix: z.string().nullable(), title_reason: z.string().nullable()});

/** 편집 요청. 바꿀 값만 답한다. null은 그대로 둔다는 뜻이다. 범위는 proposal.ts가 본다 */
const Place = z.enum(['tl', 'tc', 'tr', 'ml', 'mc', 'mr', 'bl', 'bc', 'br']), Moving = z.enum(['none', 'in', 'out', 'pan', 'down']), Cut = z.enum(['cut', 'dis', 'fade']), Seconds = z.literal([0.3, 0.5, 0.8, 1]), number = z.number().nullable(), color = z.string().nullable();
export const Edit = z.strictObject({
  all: z.strictObject({
    place: Place.nullable(), font: z.enum(['pretendard', 'dodum', 'batang']).nullable(), size: number, color, outline_color: color, outline_size: number,
    back: z.enum(['none', 'shadow', 'band', 'box', 'line', 'image']).nullable(), back_color: color, back_opacity: number, back_pad: number, back_round: number, line_side: z.enum(['under', 'left']).nullable(), line_color: color, line_thick: number,
    mark_numbers: z.boolean().nullable(), mark_color: color,
    move: Moving.nullable(), power: number, scene_transition: Cut.nullable(), section_transition: Cut.nullable(), transition_seconds: Seconds.nullable(), tone: z.enum(['film', 'warm', 'mono', 'none']).nullable(), grain: z.boolean().nullable(), credit: z.boolean().nullable(),
  }).nullable(),
  scenes: z.array(z.strictObject({ids, place: Place.nullable(), hide: z.boolean().nullable(), marks: z.array(z.string()).nullable(), move: Moving.nullable(), transition: Cut.nullable(), transition_seconds: Seconds.nullable(), shift: number, gap: z.literal([0.15, 0.3, 0.6]).nullable()})),
  sound: z.strictObject({
    music: z.strictObject({on: z.boolean().nullable(), sections: z.array(z.string()).nullable(), song: z.string().nullable(), below: number, duck: z.boolean().nullable()}).nullable(),
    effects: z.array(z.strictObject({ids, sound: z.string().nullable(), at: z.enum(['start', 'reveal']).nullable(), below: number})),
  }).nullable(),
  say: z.string(),
  cannot: z.string().nullable(),
});

/** 말로 만드는 템플릿. 값의 칸은 편집 요청과 같다. 범위와 대비, 서로 다른지는 drafts.ts가 본다 */
export const TemplateOptions = z.strictObject({
  options: z.array(z.strictObject({name: z.string(), why: z.string(), all: Edit.shape.all.unwrap(), pace: z.number()})),
  cannot: z.string().nullable(),
});

/** 참고 유튜브 영상에서 읽은 모양과 배울 점. 알 수 없는 칸은 unknown이나 null이다 */
export const Reference = z.strictObject({
  look: z.strictObject({
    place: z.enum(['tl', 'tc', 'tr', 'ml', 'mc', 'mr', 'bl', 'bc', 'br', 'unknown']), back: z.enum(['none', 'shadow', 'band', 'box', 'line', 'unknown']), back_color: z.string().nullable(), back_opacity: z.number().nullable(),
    color: z.string().nullable(), size: z.enum(['small', 'normal', 'large', 'unknown']), font: z.enum(['pretendard', 'dodum', 'batang', 'unknown']), tone: z.enum(['film', 'warm', 'mono', 'none', 'unknown']), grain: z.enum(['yes', 'no', 'unknown']),
    pace: z.number().nullable(), move: z.enum(['none', 'in', 'out', 'pan', 'down', 'unknown']), scene_transition: z.enum(['cut', 'dis', 'fade', 'unknown']), section_transition: z.enum(['cut', 'dis', 'fade', 'unknown']),
  }),
  seen: z.array(z.strictObject({field: z.enum(['place', 'back', 'color', 'size', 'font', 'tone', 'grain', 'pace', 'move', 'transition']), at: z.array(z.string())})),
  lessons: z.array(z.strictObject({part: z.enum(['opening', 'structure', 'pace', 'voice']), text: z.string()})),
  problem: z.string().nullable(),
});

/** 완성한 롱폼에서 쇼츠로 만들 구간. from과 to는 문장의 번호다. 길이와 겹침은 shorts.ts가 본다 */
export const Shorts = z.strictObject({options: z.array(z.strictObject({from: z.string(), to: z.string(), title: z.string(), question: z.string(), why: z.string()})), note: z.string().nullable()});

/** 쇼츠의 첫 문장과 끝 문장의 새 후보. loose는 가운데 문장에서 앞이 잘려 뜻을 알 수 없게 된 말이다 */
const EndLine = z.strictObject({text: z.string(), kind: LineKind, source_ids: ids, why: z.string()});
export const ShortsEnds = z.strictObject({first: z.array(EndLine), last: z.array(EndLine), loose: z.array(z.strictObject({id, words: z.string()}))});

/** 일의 목록. 이름이 곧 지침 파일의 이름이다. seconds는 시간 제한, role은 사용량을 나눠 셀 때의 담당 */
export const TASKS = {
  ideas: {form: Ideas, role: '기획', tools: '', seconds: 120},
  brief: {form: Brief, role: '기획', tools: '', seconds: 180},
  topic: {form: Topic, role: '기획', tools: '', seconds: 120},
  search: {form: Search, role: '기획', tools: 'WebSearch', seconds: 420},
  cards: {form: Cards, role: '기획', tools: '', seconds: 420},
  directions: {form: Directions, role: '기획', tools: '', seconds: 240},
  outline: {form: Outline, role: '기획', tools: '', seconds: 240},
  script: {form: Script, role: '대본', tools: '', seconds: 900},
  line: {form: Line, role: '대본', tools: '', seconds: 120},
  shots: {form: Shots, role: '자료', tools: '', seconds: 420},
  order: {form: Order, role: '자료', tools: '', seconds: 180},
  asks: {form: Asks, role: '자료', tools: '', seconds: 240},
  pick: {form: Pick, role: '자료', tools: '', seconds: 240},
  'review-script': {form: Review, role: '검토', tools: '', seconds: 900},
  'review-scenes': {form: Review, role: '검토', tools: '', seconds: 240},
  'fact-check': {form: FactCheck, role: '검토', tools: 'WebSearch', seconds: 600},
  edit: {form: Edit, role: '자료', tools: '', seconds: 180},
  template: {form: TemplateOptions, role: '자료', tools: '', seconds: 240},
  reference: {form: Reference, role: '자료', tools: '', seconds: 420},
  shorts: {form: Shorts, role: '기획', tools: '', seconds: 240},
  'shorts-ends': {form: ShortsEnds, role: '대본', tools: '', seconds: 180},
  publish: {form: Publish, role: '기획', tools: '', seconds: 120},
} as const;
export type Task = keyof typeof TASKS;
