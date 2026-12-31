import {z} from 'zod';
import * as ai from './ai/forms.ts';

/**
 * 저장하는 모든 파일의 양식 (docs/11 5장). 모르는 칸은 거절한다.
 * AI 답의 칸은 src/ai/forms.ts의 것을 그대로 쓴다. AI의 phrase만 여기서는 scene(장면)이라고 부른다.
 */
export const VERSION = 1;

const v = z.literal(VERSION);
const Time = z.iso.datetime();
/** 만들 때 본 것의 지문 */
const Print = z.string().regex(/^[0-9a-f]{16}$/);
const By = z.enum(['ai', 'user']);
const Ratio = z.number().min(0).max(1);
const FileName = z.string().regex(/^[\w-]+(\.[\w-]+)*$/);
/** 폴더 이름과 같다. 주소로 들어온 번호는 모두 이것으로 검사하므로 다른 폴더로 나갈 수 없다 */
export const ProjectId = z.string().regex(/^\d{8}-[a-z0-9]{4}$/);

/* ───────── 영상 하나 ───────── */

export const Format = z.enum(['long', 'short']);
export type Format = z.infer<typeof Format>;
export const LENGTHS: Record<Format, readonly number[]> = {long: [30, 300, 600, 960], short: [30, 45, 60]};

const TransitionKind = z.enum(['cut', 'dis', 'fade']);
const Transition = z.strictObject({kind: TransitionKind, seconds: z.literal([0.3, 0.5, 0.8, 1])});

export const Voice = z.strictObject({
  kind: z.literal('basic'),
  speaker: z.int().min(0).max(9),
  speed: z.number().min(0.9).max(1.1),
  pitch: z.number().min(-1).max(1).multipleOf(0.5),
  gap: z.literal([0.15, 0.3, 0.6]),
});

const Confirmed = z.strictObject({at: Time, from: Print}).nullable();
/** 전체 미리보기를 본 때. 그 뒤에 바뀐 장면을 알려 주려고 장면마다의 지문도 적는다 */
const Watched = z.strictObject({at: Time, from: Print, scenes: z.record(z.string(), Print).default({})}).nullable();

const ProjectFields = z.strictObject({
  v,
  id: ProjectId,
  created: Time,
  updated: Time,
  title: z.string().trim().min(1).max(100),
  topic: z.string(),
  detail: z.string(),
  original: z.strictObject({topic: z.string(), detail: z.string()}).nullable(),
  understood: z.strictObject({search: z.array(z.string()), opinions: z.array(z.string()), from: Print}).nullable(),
  suggestions: z.array(z.strictObject({
    field: z.enum(['topic', 'detail']), reason: z.string(), text: z.string(), request: z.string().nullable(), state: z.enum(['open', 'applied', 'skipped']),
    /** 적용하기 직전의 주제 */
    was: z.string().nullable().default(null),
  })),
  format: Format,
  target_seconds: z.int().positive(),
  style: z.strictObject({name: z.enum(['story', 'hist', 'case', 'know', 'brand']), pace: z.enum(['slow', 'mid', 'fast'])}),
  direction: z.string().nullable(),
  pasted: z.boolean(),
  voice: Voice,
  confirmed: z.strictObject({script: Confirmed, asks: Confirmed, watched: Watched}),
  publish: z.strictObject({
    description: z.string(), first: z.string(), title_fix: z.string().nullable(), title_reason: z.string().nullable(), by: By, from: Print,
  }).nullable(),
});
export const Project = ProjectFields.refine((p) => LENGTHS[p.format].includes(p.target_seconds), {path: ['target_seconds'], error: '이 형식에서 고를 수 없는 길이입니다'});
export type Project = z.infer<typeof Project>;

/** 화면이 보내는 것. 나머지 칸은 프로그램이 채운다 */
export const NewProject = ProjectFields.pick({topic: true, format: true});
export const ProjectPatch = ProjectFields.pick({title: true, topic: true, detail: true, format: true, target_seconds: true, style: true, direction: true, voice: true, publish: true}).partial();
export type ProjectPatch = z.infer<typeof ProjectPatch>;

export const Research = z.strictObject({
  v,
  from: Print.nullable(),
  status: ai.Search.shape.status,
  premise: ai.Search.shape.premise.nullable(),
  pages: z.array(z.strictObject({id: z.string(), url: z.url().nullable(), title: z.string(), why: z.string(), text: z.string().nullable(), by: By, state: z.enum(['ok', 'failed'])})),
  searches: z.array(z.strictObject({source: ai.Source, q: z.string(), looking_for: z.string().nullable(), /** state가 ok가 아니면 0개가 아니라 찾아보지 못한 것이다. no_key는 API 키가 없음, busy는 바빠서 거절함 */
    found: z.int().min(0), state: z.enum(['ok', 'no_key', 'busy', 'failed']), by: By, at: Time})),
  /** kept는 앞의 조사에서 온 카드다. 지금 대본의 근거로만 남아 있고 새 구성에는 쓰지 않는다 */
  materials: z.array(ai.Cards.shape.materials.element.extend({verified: z.boolean(), by: By, kept: z.boolean().default(false)})),
  /** 지금까지 붙인 카드 번호의 끝. 지운 카드의 번호를 다시 쓰지 않는다 */
  last_card: z.int().min(0).default(0),
  directions: z.array(ai.Directions.shape.directions.element.extend({supply: z.enum(['many', 'some', 'few'])})),
  missing: z.array(z.string()),
  notes: z.array(z.string()),
});
export type Research = z.infer<typeof Research>;

export const Script = z.strictObject({
  v,
  titles: ai.Outline.shape.titles,
  promise: z.string(),
  outline_from: Print.nullable(),
  /** 쓰지 않는다. 전에 만든 파일을 읽으려고 남겨 둔다 */
  from: Print.nullable().default(null),
  sections: z.array(ai.Outline.shape.sections.element.extend({by: By})),
  template: z.strictObject({kind: z.enum(['time', 'ask', 'why', 'vs', 'text', 'video']), text: z.string().nullable(), project: ProjectId.nullable()}).nullable(),
  lines: z.array(ai.Script.shape.lines.element.extend({
    by: z.enum(['ai', 'user', 'pasted']),
    /** 사실 확인을 누른 때의 지문 */
    checked: Print.nullable(),
    /** 이 문장만의 읽기용 글 */
    read_as: z.string().nullable(),
    /** null이면 project.voice.gap */
    gap: z.number().min(0).max(2).nullable(),
  })),
  /** 지금까지 붙인 문장 번호의 끝. 지운 문장의 번호를 다시 쓰지 않는다 */
  last_line: z.int().min(0).default(0),
  missing: z.array(z.string()),
  notes: z.array(z.string()),
});
export type Script = z.infer<typeof Script>;

const RefinedAsk = ai.Asks.shape.asks.element.omit({id: true}).extend({from: Print});
export const Asks = z.strictObject({
  v,
  sources: z.union([z.literal('auto'), z.array(ai.Source)]),
  reference_ok: z.boolean(),
  keep_picked: z.boolean(),
  asks: z.array(z.strictObject({
    id: z.string(), scope: z.enum(['video', 'section', 'phrase']), target: z.string().nullable(), raw: z.string(), exclude: z.string(), must: z.boolean(),
    refined: RefinedAsk.nullable(), use: z.enum(['refined', 'edited', 'raw']), edited: z.string().nullable(),
  })),
  questions: z.array(ai.Asks.shape.questions.element.extend({id: z.string(), answer: z.string().nullable()})),
});
export type Asks = z.infer<typeof Asks>;

const candidate = ai.Pick.shape.picks.element.shape.candidates.element.shape;
const Break = z.int().positive().nullable();
export const Scenes = z.strictObject({
  v,
  scenes: z.array(ai.Shots.shape.phrases.element.extend({
    from: Print, by: By,
    /** 찾을 것에 반영한 요청의 지문. 요청을 넘긴 적이 없으면 null */
    asked: Print.nullable().default(null),
    candidates: z.array(z.strictObject({media: z.string(), relation: candidate.relation, verdict: candidate.verdict, sees: candidate.sees, problem: candidate.problem})),
    pick: z.string().nullable(), first_pick: z.string().nullable(), pick_by: By.nullable(), pick_from: Print.nullable(),
    sure: z.boolean(), reason: z.string(), kept: Print.nullable(),
    /** 화면 검토를 받은 때의 지문 */
    reviewed: Print.nullable().default(null),
    motion: z.enum(['none', 'in', 'out', 'pan']),
    transition: Transition,
    /** 이 장면이 시작하는 경계를 음성에서 옮긴 초 */
    shift: z.number().min(-0.5).max(0.5),
    /** 영상 클립의 시작 지점(초) */
    start: z.number().min(0),
    focus: z.tuple([Ratio, Ratio]).nullable(),
    insert: z.strictObject({media: z.string(), at: z.number().min(0)}).nullable(),
    /** split은 나누는 글자 자리다. null이면 자동, 0이면 나누지 않음 */
    caption: z.strictObject({text: z.string().nullable(), split: z.int().min(0).nullable(), breaks: z.tuple([Break, Break])}),
  })),
});
export type Scenes = z.infer<typeof Scenes>;
/** 장면 편집에서 고칠 수 있는 칸. 되돌리기도 같은 칸으로 보낸다 */
const scene = Scenes.shape.scenes.element.shape;
export const ScenePatch = z.strictObject({
  pick: scene.pick, pick_by: scene.pick_by, pick_from: scene.pick_from, sure: scene.sure, reason: scene.reason, kept: scene.kept, reviewed: Print.nullable(),
  /** 대사. 바꾸면 대본의 문장도 함께 바뀌고 음성을 다시 만들어야 한다 */
  text: z.string().trim().min(1).max(400),
  motion: scene.motion, transition: scene.transition, shift: scene.shift, start: scene.start, focus: scene.focus, insert: scene.insert, caption: scene.caption,
}).partial();
export type ScenePatch = z.infer<typeof ScenePatch>;

const LonLat = z.tuple([z.number(), z.number()]);
const Drawn = z.union([
  z.strictObject({region_label: z.string(), place_label: z.string(), highlight: z.string(), region_at: LonLat, point_at: LonLat.nullable(), from: LonLat, to: LonLat}),
  z.strictObject({heading: z.string(), highlight: z.string(), translation: z.string(), source_id: z.string()}),
  z.strictObject({label: z.string(), value: z.string(), quote_part: z.string(), source_id: z.string()}),
]);
/** 찾은 것, 고른 것, 내 파일이 한 표에 있다. 고르면 같은 줄에 file이 채워진다 */
export const Media = z.strictObject({
  v,
  media: z.array(z.strictObject({
    id: z.string().regex(/^[\w-]+$/), kind: z.enum(['photo', 'clip', 'map', 'document', 'number']), source: z.enum([...ai.Source.options, 'mine', 'made']), source_id: z.string().nullable(),
    title: z.string(), description: z.string(), date: z.string().nullable(), author: z.string().nullable(), page_url: z.url().nullable(),
    license: z.string(), use: z.enum(['ok', 'credit', 'ask']), credit: z.string(),
    file_url: z.url().nullable(), thumb: FileName.nullable(), width: z.int().positive(), height: z.int().positive(), seconds: z.number().positive().nullable(),
    file: FileName.nullable(), sha256: z.string().length(64).nullable(), received: z.iso.date().nullable(),
    relation: ai.Relation.nullable(), relation_reason: z.string().nullable(), keep: z.boolean(),
    /** 내 파일을 써도 된다는 확인 */
    allowed: z.boolean(),
    drawn: Drawn.nullable(),
  })),
});
export type Media = z.infer<typeof Media>;

export const VoiceTakes = z.strictObject({
  v,
  lines: z.array(z.strictObject({
    line_id: z.string(),
    takes: z.array(z.strictObject({id: z.string(), file: FileName, seconds: z.number().positive(), from: Print, made: Time})).max(3),
    take: z.string(),
    /** 고른 음성에 속도와 높낮이를 적용한 파일. 길이는 이 값을 쓴다 */
    out: z.strictObject({file: FileName, seconds: z.number().positive(), from: Print}),
  })),
});
export type VoiceTakes = z.infer<typeof VoiceTakes>;

const Reviewed = z.strictObject({
  at: Time, from: Print, results: ai.Review.shape.results, for_human: ai.Review.shape.for_human,
  issues: z.array(ai.Review.shape.issues.element.extend({
    closed: z.string().nullable(),
    /** 지적할 때의 문장(화면 검토는 글과 고른 자료). 고쳤다가 이 글로 돌아오면 다시 연다 */
    seen: Print.nullable().default(null),
  })),
}).nullable();
export const Reviews = z.strictObject({v, script: Reviewed, scenes: Reviewed});
export type Reviews = z.infer<typeof Reviews>;

export const JobKind = z.enum(['research', 'more', 'outline', 'script', 'dub', 'refine', 'find', 'render']);
export type JobKind = z.infer<typeof JobKind>;
export const JobOptions = z.strictObject({
  /** 이미 만든 것이 있어도 다시 한다 */
  again: z.boolean(),
  /** 구성에서 멈추지 않고 대본까지 한다 */
  onward: z.boolean(),
  /** 더 찾을 내용. 쉼표로 나눈다 */
  q: z.string().max(200),
  template: Script.shape.template.unwrap(),
  /** 이 장면만 다시 찾는다 */
  scenes: z.array(z.string().max(20)).max(2000),
  /** 이번에는 찾지 않을 곳 */
  without: z.array(ai.Source),
}).partial();
export type JobOptions = z.infer<typeof JobOptions>;
/** 영상마다 마지막 일 하나 */
export const Job = z.strictObject({
  v,
  kind: JobKind,
  state: z.enum(['running', 'done', 'failed', 'canceled', 'interrupted', 'limited']),
  step: z.string(), done: z.int().min(0), total: z.int().min(0),
  log: z.array(z.strictObject({at: Time, text: z.string()})).max(50),
  started: Time, updated: Time, resets_at: Time.nullable(),
  /** 멈춘 뒤 "이어서 하기"가 시킬 일 */
  resume: z.strictObject({kind: JobKind, options: JobOptions}).nullable().default(null),
  error: z.strictObject({code: z.string(), message: z.string(), next: z.string()}).nullable(),
});
export type Job = z.infer<typeof Job>;

/** 영상에 쓴 자료 하나의 출처. scenes는 장면의 번호, starts는 그 장면이 나오는 초다 */
export const Credit = z.strictObject({
  id: z.string(), scenes: z.array(z.int()), starts: z.array(z.number()), title: z.string(), source: Media.shape.media.element.shape.source,
  license: z.string(), license_url: z.string().nullable(), by: z.string().nullable(), url: z.string().nullable(),
});
export type Credit = z.infer<typeof Credit>;

export const FilmFile = z.strictObject({
  v,
  from: Print, seconds: z.number().positive(), frames: z.int().positive(), size: z.int().positive(), made: Time,
  /** 만든 방식. web은 숨긴 브라우저, backup은 예비 방식이고 why는 예비 방식으로 넘어간 까닭이다 */
  way: z.enum(['web', 'backup']), why: z.string().nullable(),
  /** 만드는 데 걸린 초 */
  took: z.number().min(0),
  problems: z.array(z.strictObject({check: z.string(), where: z.string(), message: z.string()})), measured: z.record(z.string(), z.unknown()),
  /** 만들 때의 출처. 그 뒤에 자료를 바꿔도 이 영상과 함께 준다. 이 칸이 없던 때의 기록은 null */
  credits: z.array(Credit).nullable().default(null),
  parts: z.array(z.strictObject({from: Print, first: z.int().min(0), last: z.int().min(0), file: FileName})),
});
export type FilmFile = z.infer<typeof FilmFile>;

/** 대본을 통째로 바꾸기 전의 것. 되돌리면 함께 돌아온다 */
export const Before = z.strictObject({v, title: z.string(), confirmed: Confirmed, script: Script, scenes: Scenes, voice: VoiceTakes, reviews: Reviews});
export type Before = z.infer<typeof Before>;

/* ───────── data 바로 아래 ───────── */

export const Template = z.strictObject({
  v,
  layout: z.enum(['full', 'paper', 'side']),
  logo: z.strictObject({
    kind: z.enum(['none', 'text', 'image']), text: z.string().max(12), file: FileName.nullable(), corner: z.enum(['tl', 'tr', 'bl', 'br']),
    width: z.number().min(4).max(12), opacity: z.number().min(30).max(100),
  }),
  caption_size: z.number().min(0.85).max(1.15),
  motion: z.number().min(0).max(2),
  transition: Transition,
  grade: z.boolean(), grain: z.boolean(), credit: z.boolean(),
});
export type Template = z.infer<typeof Template>;
export const FIRST_TEMPLATE: Template = {
  v: VERSION, layout: 'full', logo: {kind: 'none', text: '', file: null, corner: 'tl', width: 9, opacity: 100},
  caption_size: 1, motion: 1, transition: {kind: 'cut', seconds: 0.5}, grade: true, grain: true, credit: true,
};

export const Settings = z.strictObject({v, voice: Voice, format: Format, readings: z.array(z.strictObject({from: z.string().min(1), to: z.string().min(1)}))});
export type Settings = z.infer<typeof Settings>;
export const SettingsPatch = Settings.omit({v: true}).partial();
export const FIRST_SETTINGS: Settings = {v: VERSION, voice: {kind: 'basic', speaker: 0, speed: 1, pitch: 0, gap: 0.3}, format: 'long', readings: []};

/** 폴더가 없어진 영상을 알아보는 데만 쓴다 */
export const Library = z.strictObject({v, videos: z.record(ProjectId, z.strictObject({title: z.string(), seen: Time}))});
export type Library = z.infer<typeof Library>;

const Count = z.int().min(0);
/** usage.jsonl의 한 줄 */
export const UsageLine = z.strictObject({
  v, at: Time, project: ProjectId.nullable(),
  tool: z.enum(['claude', 'voice', 'film', 'commons', 'nasa', 'pixabay']), task: z.string(), role: z.enum(['기획', '대본', '자료', '검토']).nullable(),
  /** 거짓이면 답이 오지 않은 호출이다 */
  ok: z.boolean(), count: Count,
  chars: Count.optional(), seconds: z.number().min(0).optional(), took: z.number().min(0).optional(),
  models: z.record(z.string(), z.strictObject({input: Count, output: Count, cache_read: Count, cache_write: Count})).optional(),
  web_searches: Count.optional(), est_usd: z.number().min(0).optional(),
});
export type UsageLine = z.infer<typeof UsageLine>;
