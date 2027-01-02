import {VERSION} from './version.ts';
import {z} from 'zod';
import * as ai from './ai/forms.ts';
import {LIMITS} from './look.ts';
import {EFFECT_IDS, LICENSE_IDS} from './sound.ts';
import {FIELDS, ITEMS} from './brief.ts';
import {CHAPTER} from './chapters.ts';
import {LAYOUTS, SPOTS, THUMB} from './thumbnail.ts';
import {FIRST_AI, MAKERS, SPEAKERS} from './models.ts';

/**
 * 저장하는 모든 파일의 양식 (docs/11 5장). 모르는 칸은 거절한다.
 * AI 답의 칸은 src/ai/forms.ts의 것을 그대로 쓴다. AI의 phrase만 여기서는 scene(장면)이라고 부른다.
 */
export {VERSION};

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
export type Transition = z.infer<typeof Transition>;
export const Move = z.enum(['none', 'in', 'out', 'pan', 'down']);
export type Move = z.infer<typeof Move>;

/* ───────── 영상의 모양 ───────── */

export const Hex = z.string().regex(/^#[0-9A-F]{6}$/);
/** 로고와 자막 배경 이미지의 이름. 지문과 크기가 들어 있다 */
export const ImageName = z.string().regex(/^[0-9a-f]{16}-\d+x\d+\.(png|jpg)$/);
/** 자막이 놓이는 자리 안의 비율. 정렬은 가로의 자리에서 정해진다. 계산은 src/video/template.ts */
export const Spot = z.strictObject({x: Ratio, y: Ratio});
export type Spot = z.infer<typeof Spot>;
const Side = z.enum(['landscape', 'portrait']);
export const Font = z.enum(['pretendard', 'batang', 'dodum']);
export const Tone = z.enum(['film', 'warm', 'mono', 'none']);
/** 범위는 화면과 함께 쓴다(look.ts의 LIMITS) */
const within = ([low, high]: readonly [number, number]) => z.number().min(low).max(high);
const Logo = z.strictObject({
  kind: z.enum(['none', 'text', 'image']), text: z.string().max(LIMITS.logoText), file: ImageName.nullable(), corner: z.enum(['tl', 'tr', 'bl', 'br']),
  width: within(LIMITS.logoWidth), opacity: within(LIMITS.logoOpacity),
});
/** 템플릿과 영상이 함께 쓰는 모양 (docs/28 10장). 배경의 칸은 고른 종류가 쓰지 않아도 남겨, 종류를 바꿨다 돌아와도 고른 색이 그대로다 */
export const Look = z.strictObject({
  caption: z.strictObject({
    place: z.record(Side, Spot), font: Font, size: within(LIMITS.size), color: Hex,
    /** 두께는 처음 값의 몇 배인가 */
    outline: z.strictObject({color: Hex, size: within(LIMITS.outline)}),
    back: z.strictObject({
      kind: z.enum(['none', 'shadow', 'band', 'box', 'line', 'image']), color: Hex, opacity: within(LIMITS.opacity), pad: within(LIMITS.pad), round: within(LIMITS.round),
      side: z.enum(['under', 'left']), line: Hex, thick: within(LIMITS.thick), file: ImageName.nullable(), fit: z.enum(['ends', 'stretch']),
    }),
    mark: z.strictObject({numbers: z.boolean(), color: Hex}),
  }),
  logo: Logo, move: Move, power: within(LIMITS.power),
  /** scene은 보통 장면, section은 구간이 바뀔 때 */
  transition: z.strictObject({scene: Transition, section: Transition}),
  tone: Tone, grain: z.boolean(), credit: z.boolean(),
});
export type Look = z.infer<typeof Look>;
/** 바뀐 칸만 담은 모양. 화면은 이것을 보내고 서버가 저장한 값에 얹는다 */
const {caption} = Look.shape;
export const LookPatch = Look.extend({
  caption: caption.extend({place: z.partialRecord(Side, Spot), outline: caption.shape.outline.partial(), back: caption.shape.back.partial(), mark: caption.shape.mark.partial()}).partial(),
  logo: Logo.partial(), transition: Look.shape.transition.extend({scene: Transition.partial(), section: Transition.partial()}).partial(),
}).partial();
export type LookPatch = z.infer<typeof LookPatch>;

/* ───────── 음악과 효과음 ───────── */

/** 올린 음원의 번호. 음악은 구간에, 효과음은 장면에 묶어 두어 대사의 길이가 바뀌어도 제자리에서 난다 */
const SoundId = z.string().regex(/^s\d{1,6}$/), SceneId = z.string().regex(/^[\w-]{1,60}$/);
/** 넣은 음악 하나. sections가 null이면 영상 전체다 */
export const Song = z.strictObject({
  id: SoundId, sections: z.array(z.string().max(60)).max(200).nullable(), /** 곡의 몇 초부터 트는가 */ start: z.number().min(0).max(LIMITS.song[1]),
  below: within(LIMITS.below), fade_in: within(LIMITS.fade), fade_out: within(LIMITS.fade), /** 말이 없는 긴 곳에서 키우기. 말하는 동안의 크기는 below 그대로다 */ duck: z.boolean(),
});
export type Song = z.infer<typeof Song>;
/** 효과음 하나. start는 장면이 시작할 때, reveal은 숫자나 지점, 형광 칠이 나타날 때다. 한 자리에 하나다 */
export const Effect = z.strictObject({sound: z.union([z.enum(EFFECT_IDS), SoundId]), scene: SceneId, at: z.enum(['start', 'reveal']), below: within(LIMITS.effectBelow)});
export type Effect = z.infer<typeof Effect>;
/** 화면이 보내는 것. 바뀐 칸만 담고, row가 null이면 뺀다 */
export const MusicPatch = z.array(z.strictObject({id: SoundId, row: Song.omit({id: true}).partial().nullable()})).max(50);
export const EffectPatch = z.array(z.strictObject({scene: SceneId, at: Effect.shape.at, row: Effect.pick({sound: true, below: true}).partial().nullable()})).max(2000);
export type EditPatches = {music?: z.infer<typeof MusicPatch>; effects?: z.infer<typeof EffectPatch>};

const TemplateId = z.string().regex(/^[a-z0-9]{4,12}$/);
/** 영상 폴더의 edit.json. 없으면 1.0의 파일로 계산한다(files.ts의 readEdit) */
export const Edit = z.strictObject({
  v, template: z.strictObject({id: TemplateId, name: z.string()}).nullable(),
  /** 고른 때의 템플릿 값. 템플릿을 고치거나 지워도 견주고 되돌릴 수 있다 */
  base: Look,
  look: Look,
  /** 1.0에서 만든 영상의 지문을 잇는 값. 그때의 기본 전환이고, 바꾸지 않는다 */
  first: Transition,
  /** 이 두 칸이 없던 파일은 소리를 넣지 않은 것이다 */
  music: z.array(Song).default([]), effects: z.array(Effect).default([]),
});
export type Edit = z.infer<typeof Edit>;
/** 장면마다 다르게 정한 자막. 글(caption)과 따로 두어, 글을 고쳐도 모양은 전체를 따른다 */
const SceneLook = z.strictObject({place: z.record(Side, Spot.nullable()), hidden: z.boolean(), marks: z.array(z.string().min(1).max(LIMITS.mark)).max(LIMITS.marks)});
export type SceneLook = z.infer<typeof SceneLook>;
export const SceneLookPatch = SceneLook.extend({place: z.partialRecord(Side, Spot.nullable())}).partial();
export type SceneLookPatch = z.infer<typeof SceneLookPatch>;

/* ───────── 내 목소리: data/voices/<번호>/voice.json ───────── */

export const MyVoiceId = z.string().regex(/^v[0-9a-f]{8}$/);
/** 녹음에서 잰 값. 통과인지는 볼 때마다 my-voice.ts가 정한다. null이면 잴 수 없었다 */
export const Measured = z.strictObject({seconds: z.number().min(0), /** 쉰 시간을 뺀 말한 길이 */ spoken: z.number().min(0), rate: z.int().min(1), lufs: z.number().nullable(), peak: z.number().nullable(), /** 끝까지 찬 소리가 이어진 곳 */ clips: z.int().min(0), /** 말소리와 조용한 곳의 차이(dB) */ noise: z.number().nullable()});
export type Measured = z.infer<typeof Measured>;
/** 회사에 만든 복제 목소리. asked인데 remote가 없으면 보낸 뒤 답을 받지 못해, 그쪽에 있는지 모른다. lost는 찾아보았지만 찾지 못한 것이다. 다른 계정에 남아 있을 수 있어 기록을 지울지는 이용자가 정한다 */
const Clone = z.strictObject({maker: z.enum(SPEAKERS), /** 정해진 모델에서만 쓰는 회사만 적는다 */ model: z.string().nullable(), state: z.enum(['asked', 'waiting', 'verify', 'ready', 'lost']), remote: z.string().max(200).nullable(), /** 만들 때 쓴 API 키의 지문. 키로 되돌릴 수 없다. 이 칸이 없던 때의 기록은 null */ account: Print.nullable().default(null), /** 보낸 샘플의 길이(초) */ seconds: z.number().min(0), /** 어디로 무엇이 가는지 보고 허락한 때 */ agreed: Time, at: Time});
export type Clone = z.infer<typeof Clone>;
export const MyVoice = z.strictObject({
  v, id: MyVoiceId, name: z.string().trim().min(1).max(30), made: Time, owner: z.enum(['self', 'allowed']), /** 내 목소리이거나 허락받았다고 확인한 때 */ agreed: Time,
  source: z.enum(['record', 'file']), script: z.enum(['one', 'three', 'free']), /** 올린 그대로의 파일. 이 PC에서 지웠으면 null이다 */ original: z.string().regex(/^original\.(wav|mp3|m4a|aac|ogg)$/).nullable(), measured: Measured, clones: z.array(Clone).max(4),
});
export type MyVoice = z.infer<typeof MyVoice>;

export const Voice = z.strictObject({
  kind: z.literal('basic'),
  speaker: z.int().min(0).max(9),
  speed: z.number().min(0.9).max(1.1),
  pitch: z.number().min(-1).max(1).multipleOf(0.5),
  gap: z.literal([0.15, 0.3, 0.6]),
  /** 내 목소리로 읽는다. null이면 기본 목소리(speaker)다. owner는 목소리를 지운 뒤에도 유튜브 안내를 맞게 적으려고 둔다 */
  mine: z.strictObject({id: MyVoiceId, maker: z.enum(SPEAKERS), model: z.string().min(1).max(80), owner: z.enum(['self', 'allowed'])}).nullable().default(null),
});
export type Voice = z.infer<typeof Voice>;

const Confirmed = z.strictObject({at: Time, from: Print}).nullable();
/** 전체 미리보기를 본 때. 그 뒤에 바뀐 장면을 알려 주려고 장면마다의 지문도 적는다 */
const Watched = z.strictObject({at: Time, from: Print, scenes: z.record(z.string(), Print).default({})}).nullable();

/** 세부 항목 하나. options는 추천받은 보기이고, 잠근 항목은 AI가 답을 바꿔 보내도 서버가 그대로 둔다 */
const Said = z.string().trim().min(1).max(LIMITS.brief), Options = z.array(Said).max(LIMITS.parts);
export const BriefText = z.strictObject({value: Said, options: Options, by: By, locked: z.boolean()});
/** 여러 개를 두는 항목. 추천한 것 가운데 뺀 것도 options에 남아 다시 넣을 수 있다 */
export const BriefList = z.strictObject({value: z.array(Said).max(LIMITS.parts), options: Options, by: By, locked: z.boolean()});
export const Brief = z.strictObject({
  /** 추천받을 때의 주제와 상세 내용의 지문. 다르면 앞의 주제로 받은 것이다 */
  from: Print,
  /** 앞의 주제의 것이 그대로 남은 항목. 고치거나 그대로 쓰겠다고 하면 뺀다 */
  old: z.array(z.enum(ITEMS)).default([]),
  /** 말로 부탁해 바뀐 항목. 이용자의 말이 섞일 수 있어 웹 검색에 넘기기 전에 의견과 가른다 */
  asked: z.array(z.enum(ITEMS)).default([]),
  viewer: BriefText, angle: BriefText, parts: BriefList.refine((x) => x.value.length > 0), leave_out: BriefList, question: BriefText, ending: BriefText, tone: BriefText,
});
export type Brief = z.infer<typeof Brief>;
/** 화면이 바꾼 칸만 보낸다. seen은 화면이 본 잠금이다. 그 사이 다른 창에서 잠근 항목의 값은 바꾸지 않는다 */
const seen = {seen: z.boolean().optional()}, TextPatch = BriefText.partial().extend(seen), ListPatch = BriefList.partial().extend(seen);
export const BriefPatch = z.strictObject({viewer: TextPatch, angle: TextPatch, parts: ListPatch, leave_out: ListPatch, question: TextPatch, ending: TextPatch, tone: TextPatch}).partial();
export type BriefPatch = z.infer<typeof BriefPatch>;
/** 추천 주제 하나 */
export const Idea = z.strictObject({
  topic: z.string().min(1), question: z.string(), shows: z.string(),
  /** 무엇에서 골랐는지. 예: "우주 분야" */
  from: z.string(),
  /** 자료처마다 실제로 검색한 개수. 많음, 보통, 적음은 저장하지 않고 이것으로 계산한다 */
  looks: z.array(z.strictObject({source: ai.Source, q: z.string(), found: z.int().min(0).nullable(), total: z.int().min(0).nullable().default(null), state: z.enum(['wait', 'ok', 'no_key', 'busy', 'failed'])})),
  thumb: FileName.nullable(),
  /** "관심 없음"을 누른 것. 보이지 않고, 다음 추천에서도 뺀다 */
  hidden: z.boolean(),
  /** 남은 여분. "관심 없음"의 빈자리를 채울 때 꺼낸다 */
  spare: z.boolean().default(false),
});
export type Idea = z.infer<typeof Idea>;

const Reference = z.strictObject({url: z.url(), title: z.string().trim().min(1).max(200), at: Time, lessons: z.array(z.strictObject({part: z.enum(['opening', 'structure', 'pace', 'voice']), text: z.string().trim().min(1).max(LIMITS.lesson)})).min(1).max(LIMITS.lessons)});
const Chapters = z.strictObject({text: z.string().max(CHAPTER.most), times: z.string().max(4000)});
/** 썸네일에서 고친 것. 손대지 않은 배치와 칸은 비어 있고 처음 값을 쓴다 */
const ThumbLook = z.strictObject({media: z.string().max(80).nullable(), spot: z.enum(SPOTS), focus: z.number().min(0).max(100).nullable()});
const Thumbnail = z.strictObject({layout: z.enum(LAYOUTS), text: z.string().max(THUMB.most).nullable(), looks: z.strictObject({full: ThumbLook.optional(), half: ThumbLook.optional(), band: ThumbLook.optional()})});
const ProjectFields = z.strictObject({
  v,
  id: ProjectId,
  created: Time,
  updated: Time,
  title: z.string().trim().min(1).max(100),
  topic: z.string(),
  detail: z.string(),
  original: z.strictObject({topic: z.string(), detail: z.string()}).nullable(),
  understood: z.strictObject({search: z.array(z.string()), opinions: z.array(z.string()), /** 검색에서 거를 것 */ avoid: z.array(z.string()).default([]), from: Print}).nullable(),
  /** 1.0의 "AI와 다듬기". original과 함께 그때의 파일을 읽으려고 남겨 둔다 */
  suggestions: z.array(z.strictObject({
    field: z.enum(['topic', 'detail']), reason: z.string(), text: z.string(), request: z.string().nullable(), state: z.enum(['open', 'applied', 'skipped']),
    /** 적용하기 직전의 주제 */
    was: z.string().nullable().default(null),
  })),
  ideas: z.array(Idea).default([]),
  /** 세부 정하기. 1.0의 영상에는 없다 */
  brief: Brief.nullable().default(null),
  format: Format,
  target_seconds: z.int().positive(),
  /** name은 1.0의 영상 스타일이다. 새 영상은 쓰지 않는다. pace는 장면 길이의 길게, 보통, 짧게 */
  style: z.strictObject({name: z.enum(['story', 'hist', 'case', 'know', 'brand']), pace: z.enum(['slow', 'mid', 'fast'])}),
  /** 템플릿이 정한 장면의 평균 길이(초). null이면 style로 계산한다 */
  pace_seconds: within(LIMITS.pace).nullable().default(null),
  direction: z.string().nullable(),
  /** 참고 유튜브 영상에서 배울 점. 이용자가 고른 것만 구성과 대본의 요청에 넣고, 장면 전환 속도는 장면을 나눌 때도 넣는다 */
  reference: Reference.nullable().default(null),
  pasted: z.boolean(),
  /** 롱폼에서 만든 쇼츠가 어느 영상의 어느 문장에서 왔는가. 문장의 번호는 원본과 같고, text는 그때 원본의 글, no는 원본의 몇 번째 문장인가다. recheck는 판정할 때 본 앞 문장이 빠지거나 바뀌어 사실 확인 결과를 옮기지 않은 문장이다. people은 원본의 장면들에 적혀 있던 실제 인물이다. 원본을 지워도 남는다 */
  origin: z.strictObject({project: ProjectId, title: z.string(), at: Time, lines: z.array(z.strictObject({id: z.string(), no: z.int().positive(), text: z.string()})).min(1), recheck: z.array(z.string()).default([]), people: z.array(z.string()).default([])}).nullable().default(null),
  voice: Voice,
  confirmed: z.strictObject({script: Confirmed, asks: Confirmed, watched: Watched}),
  publish: z.strictObject({
    description: z.string(), first: z.string(), title_fix: z.string().nullable(), title_reason: z.string().nullable(), by: By, from: Print,
  }).nullable(),
  /** 직접 고친 유튜브 챕터. 비우면 넣지 않는다. times는 고칠 때의 구간 시각이라, 뒤에 시각이 바뀌었는지 안다. null이면 구간으로 저절로 만든다 */
  chapters: Chapters.nullable().default(null),
  /** 썸네일. 1.3까지의 영상에는 없다 */
  thumbnail: Thumbnail.nullable().default(null),
});
export const Project = ProjectFields.refine((p) => LENGTHS[p.format].includes(p.target_seconds), {path: ['target_seconds'], error: '이 형식에서 고를 수 없는 길이입니다'});
export type Project = z.infer<typeof Project>;

/** 화면이 보내는 것. 나머지 칸은 프로그램이 채운다 */
export const NewProject = ProjectFields.pick({topic: true, format: true});
export const ProjectPatch = ProjectFields.pick({title: true, topic: true, detail: true, format: true, target_seconds: true, style: true, direction: true, voice: true, publish: true}).partial()
  // 기본값이 있는 칸을 그대로 쓰면, 다른 칸만 보내도 기본값이 채워져 저장한 것을 지운다
  .extend({reference: Reference.nullable().optional(), chapters: Chapters.nullable().optional(), thumbnail: Thumbnail.nullable().optional()});
export type ProjectPatch = z.infer<typeof ProjectPatch>;

export const Research = z.strictObject({
  v,
  from: Print.nullable(),
  status: ai.Search.shape.status,
  premise: ai.Search.shape.premise.nullable(),
  /** 조사할 때 본 "다룰 부분". 여기에 없는 부분이 생기면 다시 조사한다. null이면 세부 항목 없이 조사했다 */
  parts: z.array(z.string()).nullable().default(null),
  /** 조사한 사실과 어긋난 잠근 항목. value는 그때의 글이라, 항목을 고치면 더 보이지 않는다 */
  conflicts: z.array(z.strictObject({item: z.enum(ITEMS), value: z.string(), note: z.string()})).default([]),
  pages: z.array(z.strictObject({id: z.string(), url: z.url().nullable(), title: z.string(), why: z.string(), text: z.string().nullable(), by: By, state: z.enum(['ok', 'failed'])})),
  searches: z.array(z.strictObject({source: ai.Source, q: z.string(), looking_for: z.string().nullable(), /** state가 ok가 아니면 0개가 아니라 찾아보지 못한 것이다. no_key는 API 키가 없음, busy는 바빠서 거절함 */
    found: z.int().min(0), state: z.enum(['ok', 'no_key', 'busy', 'failed']), by: By, at: Time})),
  /** kept는 앞의 조사에서 온 카드다. 지금 대본의 근거로만 남아 있고 새 구성에는 쓰지 않는다 */
  materials: z.array(ai.Cards.shape.materials.element.extend({verified: z.boolean(), by: By, kept: z.boolean().default(false)})),
  /** 지금까지 붙인 카드 번호의 끝. 지운 카드의 번호를 다시 쓰지 않는다 */
  last_card: z.int().min(0).default(0),
  directions: z.array(ai.Directions.shape.directions.element.extend({supply: z.enum(['many', 'some', 'few']), /** 이 칸이 없던 때의 방향은 빈 글 */ angle: z.string().default(''), ending: z.string().default('')})),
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
    /** “구간 사이에서 쉬기”로 늘리기 전에 직접 정해 둔 간격. 끄면 이 값으로 돌아간다 */
    gap_was: z.number().min(0).max(2).optional(),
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
  /** 대본을 새로 써서 붙을 곳이 없어진 요청. 저절로 쓰지 않고, 이용자가 장면이나 구간을 골라 다시 붙인다. place는 있던 자리의 글이다 */
  old: z.array(z.strictObject({id: z.string().regex(/^o\d{1,6}$/), scope: z.enum(['section', 'phrase']), place: z.string(), raw: z.string(), exclude: z.string(), must: z.boolean()})).default([]),
});
export type Asks = z.infer<typeof Asks>;

/** 직접 고친 주문 글. base는 고칠 때의 자동 글이라, 달라지면 장면이 바뀐 것이다 */
const Written = z.strictObject({text: z.string().trim().min(1).max(LIMITS.order), base: z.string().max(LIMITS.order * 2)}).nullable();
const Order = z.strictObject({/** 이 장면에서 더 원하는 것. 실제 인물이나 사건의 장면에서는 대신 보여 줄 것 */ wish: z.string().max(LIMITS.wish), /** 영상의 분위기를 함께 보낸다 */ mood: z.boolean(), image: Written, clip: Written});
const candidate = ai.Pick.shape.picks.element.shape.candidates.element.shape;
const Break = z.int().positive().nullable();
/** 사진 위 표시. ring 고리, underline 밑줄, line 가리키는 선. 자리와 크기는 사진에서의 비율이다. ok는 사람이 자리를 확인했다는 뜻이고, 그 전에는 영상에 나오지 않는다 */
export const Mark = z.strictObject({
  kind: z.enum(['ring', 'underline', 'line']), /** 자리를 정한 사진. 사진이 바뀌면 이 표시는 쓰지 않는다 */ media: z.string(),
  at: z.tuple([Ratio, Ratio]), size: z.tuple([z.number().min(0.01).max(1), z.number().min(0.01).max(1)]),
  name: z.string().trim().max(LIMITS.markName), /** 이름이 적힌 자료 설명의 대목. 직접 적은 이름이면 비어 있다 */ evidence: z.string().max(500), by: By, ok: z.boolean(),
});
export type Mark = z.infer<typeof Mark>;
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
    /** 움직임, 전환, 자막의 모양은 null이면 영상 전체의 값(Look)을 따른다 */
    motion: Move.nullable(),
    transition: Transition.nullable(),
    look: SceneLook.nullable().default(null),
    /** 이 장면이 시작하는 경계를 음성에서 옮긴 초 */
    shift: z.number().min(-0.5).max(0.5),
    /** 영상 클립의 시작 지점(초) */
    start: z.number().min(0),
    focus: z.tuple([Ratio, Ratio]).nullable(),
    /** 사진 위에 그리는 표시. 이 칸이 없던 때의 장면은 null */
    mark: Mark.nullable().default(null),
    insert: z.strictObject({media: z.string(), at: z.number().min(0)}).nullable(),
    /** AI 이미지 주문. null이면 장면의 조건으로 만든 글을 그대로 쓴다 */
    order: Order.nullable().default(null),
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
  text: z.string().trim().min(1).max(LIMITS.caption),
  motion: scene.motion, transition: scene.transition, look: SceneLook.nullable(), shift: scene.shift, start: scene.start, focus: scene.focus, mark: Mark.nullable(), insert: scene.insert, caption: scene.caption, order: Order.nullable(),
}).partial();
export type ScenePatch = z.infer<typeof ScenePatch>;

/** 바뀐 자료 요청의 전후 비교. 고른 장면만 옮기기 전에는 장면 파일을 바꾸지 않는다. 영상 폴더의 trials.json */
const element = Scenes.shape.scenes.element;
export const Trials = z.strictObject({
  v, /** 비교할 때의 요청의 지문. 그 뒤에 요청을 고치면 맞지 않는다 */ from: Print.nullable(),
  scenes: z.array(z.strictObject({id: SceneId, /** 비교할 때 장면의 조건과 자료의 지문 */ was: Print, /** 새 조건과 새로 찾은 자료를 담은 장면 */ draft: element, /** 새 자료를 찾아보았다 */ found: z.boolean()})),
  /** 마지막에 바꾼 장면의 앞 모습과 바꾼 뒤의 지문. 한 번에 되돌린다 */ undo: z.array(z.strictObject({before: element, after: Print})),
  /** 비교하면서 새로 받은 자료. 비교가 끝나면 쓰지 않는 것의 파일을 지운다 */ got: z.array(z.string()).default([]),
});
export type Trials = z.infer<typeof Trials>;

const LonLat = z.tuple([z.number(), z.number()]);
/** 이 말을 하는 때에 지점이나 형광 칠이 나타난다. 없는 것은 1.1까지 만든 화면이고, 그때처럼 정한 때에 나타난다 */
const SaidWord = z.string().optional();
const Drawn = z.union([
  z.strictObject({region_label: z.string(), place_label: z.string(), highlight: z.string(), region_at: LonLat, point_at: LonLat.nullable(), from: LonLat, to: LonLat, said: SaidWord}),
  /** 지도 경로. 출발, 들른 곳, 도착의 차례다. solid가 거짓이면 실제 길을 몰라 점선으로 그린다 */
  z.strictObject({stops: z.array(z.strictObject({label: z.string(), highlight: z.string(), at: LonLat})).min(2).max(4), solid: z.boolean(), quote_part: z.string(), source_id: z.string()}),
  z.strictObject({heading: z.string(), highlight: z.string(), translation: z.string(), source_id: z.string(), said: SaidWord}),
  z.strictObject({label: z.string(), value: z.string(), quote_part: z.string(), source_id: z.string(), /** 견줄 대상. 이 둘이 없는 것은 1.1 전에 만든 화면이고 그때 모양 그대로 그린다 */ versus: z.strictObject({label: z.string(), value: z.string()}).nullable().default(null), /** 뒤에 깐 사진의 번호 */ back: z.string().nullable().default(null)}),
]);
/** AI로 만든 것의 기록. label은 완성 영상의 화면에 "AI로 만든 이미지"를 적는가 */
/** 제어 글자를 뺀다. 파일 정보처럼 바깥 프로그램에 넘기는 글에 들어 있으면 그 프로그램이 켜지지 않는다 */
export const plain = (text: string) => text.replace(/\p{Cc}+/gu, ' ').trim();
/** 이용자가 적은 도구의 이름. 저장한 것을 읽을 때는 거절하지 않는다 */
export const ToolName = z.string().overwrite(plain).min(1).max(LIMITS.tool);
export const AiMade = z.strictObject({tool: z.string().trim().min(1).max(LIMITS.tool), model: z.string().nullable(), prompt: z.string().max(LIMITS.order), /** 어느 장면을 위해 만들었는가 */ scene: SceneId.nullable(), made: z.iso.date(), label: z.boolean()});
export type AiMade = z.infer<typeof AiMade>;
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
    /** AI로 만들지 않았으면 null. 이 칸이 없던 파일도 그렇다 */
    ai: AiMade.nullable().default(null),
  })),
});
export type Media = z.infer<typeof Media>;

/** 유료 AI에 시킨 이미지와 영상 클립. 영상 폴더의 makes.json */
export const Makes = z.strictObject({
  v, makes: z.array(z.strictObject({
    id: z.string().regex(/^k\d{1,6}$/), /** null이면 대본을 새로 써서 그 장면이 없어졌다 */ scene: SceneId.nullable(), kind: z.enum(['image', 'clip']), model: z.string(), prompt: z.string().max(LIMITS.order), /** 영상 클립의 초 */ seconds: z.int().positive().nullable(),
    /** asked 보냈고 답을 기다림, working 그 회사가 만드는 중(번호가 있다), done 후보에 넣음, failed 실패 */
    state: z.enum(['asked', 'working', 'done', 'failed']),
    /** 그 회사의 작업 번호. 이것이 있으면 앱을 껐다 켜도 결과를 받을 수 있다 */ remote: z.string().max(300).nullable(),
    media: z.string().nullable(),
    /** paid는 실패했을 때 요금이 나갔는가. maybe는 그 회사만 안다 */
    error: z.strictObject({message: z.string(), next: z.string(), paid: z.enum(['no', 'maybe', 'yes'])}).nullable(),
    /** 화면에서 닫은 실패 */ hidden: z.boolean(), at: Time,
  })),
});
export type Makes = z.infer<typeof Makes>;
/** 화면이 보내는 것 */
export const MakeAsk = z.strictObject({scene: SceneId, kind: z.enum(['image', 'clip'])});

const SoundText = z.string().trim().max(LIMITS.soundText);
const MadeByAi = z.enum(['no', 'yes', 'unknown']);
/** 이용자가 적는 출처와 이용 조건 */
export const SoundInfo = z.strictObject({
  title: SoundText, author: SoundText, page_url: z.url({protocol: /^https?$/}).max(2000).nullable(), license: z.enum(LICENSE_IDS), /** 조건이 "그 밖"일 때 적은 글 */ terms: SoundText,
  /** 유튜브의 저작권 확인 시스템에 등록된 곡인가 */ content_id: z.enum(['no', 'yes', 'unknown']), received: z.iso.date(),
  /** AI로 만든 음악인가. 유튜브는 AI 음악도 표시하라고 한다. 이 칸이 없던 때의 것은 모름이다 */ ai: MadeByAi.default('unknown'),
});
/** 일부만 고칠 때. 기본값이 있는 칸을 그대로 쓰면 다른 칸만 보내도 모름으로 바뀐다 */
export const SoundPatch = SoundInfo.partial().extend({ai: MadeByAi.optional()});
export type SoundInfo = z.infer<typeof SoundInfo>;
/** 영상 폴더의 sounds.json. 파일은 sounds 폴더에 있다. file은 미리보기와 완성본이 함께 읽는 WAV, original은 올린 그대로다 */
export const Sounds = z.strictObject({
  v, sounds: z.array(SoundInfo.extend({
    id: SoundId, kind: z.enum(['music', 'effect']), file: FileName, original: FileName, sha256: z.string().length(64), seconds: z.number().positive(), lufs: z.number(), /** 음악의 1초마다의 크기(LUFS). 쓰는 부분의 크기를 안다. 효과음은 비어 있다 */ levels: z.array(z.number()).max(LIMITS.song[1] + 10), proof: FileName.nullable(), allowed: z.literal(true),
  })),
  /** 마지막으로 쓴 번호. 지운 번호를 다시 쓰면 되돌릴 때 다른 곡이 들어간다 */ last_sound: z.int().min(0).default(0),
});
export type Sounds = z.infer<typeof Sounds>;
export type Sound = Sounds['sounds'][number];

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
/** 사실 확인 담당의 판정. from은 문장과 근거의 지문이라 고치면 다시 확인한다. verified는 프로그램이 그 주소의 글에서 대목을 찾았다는 뜻이다 */
const Fact = ai.FactCheck.shape.lines.element.omit({id: true}).extend({
  line_id: z.string(), from: Print, at: Time, sources: z.array(ai.FactCheck.shape.lines.element.shape.sources.element.extend({verified: z.boolean()})),
});
export type Fact = z.infer<typeof Fact>;
export const Reviews = z.strictObject({v, script: Reviewed, scenes: Reviewed, facts: z.array(Fact).default([])});
export type Reviews = z.infer<typeof Reviews>;

export const JobKind = z.enum(['research', 'more', 'outline', 'script', 'facts', 'dub', 'refine', 'compare', 'find', 'render']);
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
  /** 이 문장만 사실을 다시 확인한다 */
  lines: z.array(z.string().max(20)).max(2000),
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
  /** 서버에서 차례를 기다리는 동안 앞에 있는 사람의 수. 기다리지 않으면 null이다 */
  ahead: z.int().min(0).nullable().default(null),
  /** 멈춘 뒤 "이어서 하기"가 시킬 일 */
  resume: z.strictObject({kind: JobKind, options: JobOptions}).nullable().default(null),
  error: z.strictObject({code: z.string(), message: z.string(), next: z.string()}).nullable(),
});
export type Job = z.infer<typeof Job>;

/** 영상에 쓴 자료 하나의 출처. scenes는 장면의 번호, starts는 그 장면이 나오는 초다 */
export const Credit = z.strictObject({
  id: z.string(), scenes: z.array(z.int()), starts: z.array(z.number()), title: z.string(), source: z.enum([...Media.shape.media.element.shape.source.options, 'music', 'effect']),
  license: z.string(), license_url: z.string().nullable(), by: z.string().nullable(), url: z.string().nullable(), /** AI로 만들었다. 유튜브에 올릴 때 알려야 한다 */ ai: z.boolean().default(false),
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
  /** 누구의 목소리로 만들었는가. 그 뒤에 목소리를 바꿔도 이 영상의 설명은 그대로다. 이 칸이 없던 때의 기록은 null */
  voice: z.enum(['basic', 'self', 'allowed']).nullable().default(null),
  /** 만들 때의 유튜브 챕터. 그 뒤에 대사를 고쳐도 이 영상의 시각은 그대로다. 이 칸이 없던 때의 기록은 null */
  chapters: Chapters.nullable().default(null),
  /** 파일의 정보에 AI로 만든 음성과 장면을 적었는가. 적지 않던 때에 만든 것은 거짓이다 */
  marked: z.boolean().default(false),
  parts: z.array(z.strictObject({from: Print, first: z.int().min(0), last: z.int().min(0), file: FileName})),
});
export type FilmFile = z.infer<typeof FilmFile>;

/** 대본을 통째로 바꾸기 전의 것. 되돌리면 함께 돌아온다 */
export const Before = z.strictObject({v, title: z.string(), confirmed: Confirmed, script: Script, scenes: Scenes, voice: VoiceTakes, reviews: Reviews, /** 모양을 장면과 전체로 나눠 적은 뒤의 것 */ edited: z.boolean().default(false),
  /** 그 대본의 장면에 넣은 효과음과 그 구성의 구간에 넣은 음악. 이 칸이 없던 때의 것은 null */ heard: z.strictObject({music: z.array(Song.pick({id: true, sections: true})), effects: z.array(Effect)}).nullable().default(null),
  /** 그 대본의 장면과 구간에 적은 자료 요청. 이 칸이 없던 때의 것은 null */ asks: Asks.pick({asks: true, questions: true, old: true}).nullable().default(null),
  /** AI로 만들었거나 만드는 것이 어느 장면의 것인가 */ made: z.record(z.string(), SceneId).default({})});
export type Before = z.infer<typeof Before>;

/* ───────── data 바로 아래 ───────── */

/** 1.0의 template.json. 전에 만든 영상과 하나뿐이던 템플릿을 읽는 데만 쓴다 */
export const OldTemplate = z.strictObject({
  v,
  /** 배치는 꽉 찬 화면 하나다. 1.0에서 신문(paper)과 옆 자막(side)으로 저장한 파일도 꽉 찬 화면으로 연다 */
  layout: z.enum(['full', 'paper', 'side']).transform(() => 'full' as const),
  /** 그때는 이름의 모양을 보지 않고 저장했다. 우리가 붙인 이름이 아니면 찾을 수 없는 이미지라 로고 없이 연다 */
  logo: Logo.extend({file: FileName.nullable()}).transform((l): z.infer<typeof Logo> => (l.file === null || ImageName.safeParse(l.file).success ? l : {...l, file: null, kind: l.kind === 'image' ? 'none' : l.kind})),
  caption_size: z.number().min(0.85).max(1.15),
  motion: within(LIMITS.power),
  transition: Transition,
  grade: z.boolean(), grain: z.boolean(), credit: z.boolean(),
});
export type OldTemplate = z.infer<typeof OldTemplate>;
/** data/templates/<번호>/template.json. 로고와 배경 이미지도 그 폴더에 있다. 처음부터 있는 다섯은 파일이 없고 src/look.ts에 있다 */
export const Template = z.strictObject({v, id: TemplateId, name: z.string().trim().min(1).max(LIMITS.name), look: Look, pace_seconds: within(LIMITS.pace), /** 무엇으로 만들었는가. 영상의 편집 단계에서 저장한 것은 없다. text는 요청한 말이나 유튜브 주소다 */ from: z.strictObject({kind: z.enum(['words', 'video', 'youtube']), text: z.string().max(LIMITS.request)}).optional(), /** 저장한 때. 목록의 차례다. 이 칸이 없던 파일은 폴더를 만든 때로 본다 */ made: Time.optional()});
export type Template = z.infer<typeof Template>;

const Usd = z.number().min(0).max(10_000), AiModel = z.string().trim().regex(/^[\w./:@-]{1,120}$/), Choice = z.strictObject({maker: z.enum(MAKERS), model: AiModel});
export const AiCustom = z.strictObject({url: z.string().max(300), model: AiModel, price: z.strictObject({input: Usd, output: Usd}).nullable()});
export const AiChoice = z.strictObject({main: Choice, light: Choice, custom: AiCustom.nullable()});
export const Settings = z.strictObject({v, voice: Voice, format: Format, /** 새 영상의 기본 템플릿. null이면 내 템플릿, 그것도 없으면 이야기 해설 */ template: TemplateId.nullable().default(null), readings: z.array(z.strictObject({from: z.string().min(1), to: z.string().min(1)})), /** 빈칸으로 추천받을 때 참고할 관심 분야 */ interests: z.array(z.enum(FIELDS)).max(LIMITS.interests).default([]), /** 글을 쓰고 고르는 AI. 이 칸이 없던 파일은 Claude 구독이다 */ ai: AiChoice.default(FIRST_AI)});
export type Settings = z.infer<typeof Settings>;
/** 기본 템플릿은 템플릿 목록에서, AI는 키를 확인하는 길로만 바꾼다 */
export const SettingsPatch = Settings.omit({v: true, template: true, ai: true}).extend({/* partial은 기본값을 남긴다. 보내지 않은 칸이 기본값으로 덮이지 않게 뺀다 */ interests: Settings.shape.interests.unwrap()}).partial();
export const FIRST_SETTINGS: Settings = {v: VERSION, voice: {kind: 'basic', speaker: 0, speed: 1, pitch: 0, gap: 0.3, mine: null}, format: 'long', template: null, readings: [], interests: [], ai: FIRST_AI};

/** 폴더가 없어진 영상을 알아보는 데만 쓴다 */
export const Library = z.strictObject({v, videos: z.record(ProjectId, z.strictObject({title: z.string(), seen: Time}))});
export type Library = z.infer<typeof Library>;

const Count = z.int().min(0);
/** usage.jsonl의 한 줄 */
export const UsageLine = z.strictObject({
  v, at: Time, project: ProjectId.nullable(),
  /** server는 회원의 하루 한도를 세는 줄이다. 쓴 양과 금액에는 들지 않는다 */ tool: z.enum(['claude', 'server', 'voice', 'film', 'commons', 'nasa', 'pixabay', 'gemini', 'gemini_paid', 'openai', 'anthropic', 'custom', 'tavily', 'qwen', 'elevenlabs']), task: z.string(), role: z.enum(['기획', '대본', '자료', '검토']).nullable(),
  /** 거짓이면 답이 오지 않은 호출이다 */
  ok: z.boolean(), count: Count,
  chars: Count.optional(), seconds: z.number().min(0).optional(), took: z.number().min(0).optional(),
  models: z.record(z.string(), z.strictObject({input: Count, output: Count, cache_read: Count, cache_write: Count})).optional(),
  web_searches: Count.optional(), est_usd: z.number().min(0).optional(),
  /** 시킬 때와 받을 때 두 번 적는 작업의 번호. 같은 번호는 마지막 줄만 센다 */ ref: z.string().optional(),
});
export type UsageLine = z.infer<typeof UsageLine>;
