import type {Task} from './ai/forms.ts';

/**
 * 고를 수 있는 글 AI와 값. 화면과 서버가 함께 쓴다. 값은 100만 토큰당 달러이고 2026-12-31에 공식 가격표에서 확인했다 (근거: docs/27, 30).
 * 값이 바뀌면 여기만 고친다.
 */

export const MAKERS = ['claude', 'gemini', 'gemini_paid', 'openai', 'anthropic', 'custom'] as const;
export type Maker = (typeof MAKERS)[number];
/** 키를 넣는 곳. 검색(Tavily)은 글 AI가 아니라 따로 둔다 */
export const KEYS = ['gemini', 'tavily', 'gemini_paid', 'openai', 'anthropic', 'custom', 'qwen', 'elevenlabs'] as const;
export type KeyName = (typeof KEYS)[number];
/** 설정에서 키를 나눠 보이는 묶음. Pixabay는 확인하는 방법이 달라 화면에서 따로 붙인다 */
export const KEY_GROUPS: {title: string; about: string; keys: KeyName[]}[] = [
  {title: 'AI API 키', about: '글, 이미지, 영상 클립', keys: ['gemini', 'gemini_paid', 'openai', 'anthropic', 'custom']},
  {title: '음성 API 키', about: '내 목소리 더빙', keys: ['qwen', 'elevenlabs']},
  {title: '검색과 자료 API 키', about: '웹 검색, 무료 사진과 영상', keys: ['tavily']},
];
/** 내 목소리로 읽는 회사. 글 AI와 따로 고른다 */
export const SPEAKERS = ['qwen', 'elevenlabs'] as const;
export type Speaker = (typeof SPEAKERS)[number];
export const NAME: Record<Maker | 'tavily' | Speaker, string> = {claude: 'Claude 구독', gemini: 'Gemini 무료', gemini_paid: 'Gemini 유료', openai: 'GPT', anthropic: 'Claude API', custom: '직접 입력', tavily: 'Tavily', qwen: 'Qwen', elevenlabs: 'ElevenLabs'};

/** read는 캐시에서 읽은 입력, write는 캐시에 쓴 입력. 없으면 입력과 같은 값으로 센다 */
export type Price = {input: number; output: number; read?: number; write?: number};
export type Model = {id: string; name: string; note: string; price: Price; /** 입력이 이보다 길면 요청 전체가 이 값이다 */ long?: {over: number; price: Price}};
/** 3.8 Flash는 2026년 12월 31일까지 반값이다. 그 뒤의 값을 적었다 */
const HELIUM = {input: 1.5, output: 7.5}, OPUS = {input: 4, output: 20, read: 0.2, write: 5}, SONNET = {input: 2, output: 10, read: 0.1, write: 2.5}, HAIKU = {input: 0.1, output: 0.5, read: 0.01, write: 0.125};
const FREE: Model[] = [
  {id: 'gemini-helium', name: 'Gemini Helium', note: '무료 가운데 점수가 가장 높음', price: HELIUM},
  {id: 'gemini-4-hydrogen', name: 'Gemini 4 Hydrogen', note: '가벼운 일에 알맞음', price: HELIUM},
  {id: 'gemini-3.8-flash', name: 'Gemini 3.8 Flash', note: '위의 두 모델이 한도에 걸렸을 때', price: HELIUM},
];
const CLAUDE: Model[] = [
  {id: 'claude-opus-5-6', name: 'Claude Opus 5.6', note: '지금까지 시험한 모델', price: OPUS},
  {id: 'claude-sonnet-5-6', name: 'Claude Sonnet 5.6', note: 'Opus의 절반 값', price: SONNET},
  {id: 'claude-haiku-5-5', name: 'Claude Haiku 5.5', note: '가벼운 일에 알맞음', price: HAIKU, long: {over: 100_000, price: {input: 0.5, output: 2.5, read: 0.05, write: 0.625}}},
];
/** 먼저 보이는 추천 모델. 첫째가 주로 쓸 모델의 추천이다. 그 밖의 모델은 이름을 직접 고른다 */
export const MODELS: Record<Maker, Model[]> = {
  claude: CLAUDE, gemini: FREE, anthropic: CLAUDE,
  gemini_paid: [FREE[0]!, {id: 'gemini-4-carbon', name: 'Gemini 4 Carbon', note: '더 비싼 모델', price: {input: 4, output: 20}}, {id: 'gemini-3.5-flash-lite', name: 'Gemini 3.5 Flash-Lite', note: '가벼운 일에 알맞음', price: {input: 0.3, output: 2.5}}],
  openai: [
    {id: 'gpt-6.2-sol', name: 'GPT-6.2 Sol', note: '대본과 사실 확인에 추천', price: {input: 2, output: 10, read: 0.1}},
    {id: 'gpt-6.1-terra', name: 'GPT-6.1 Terra', note: 'Sol의 절반 값', price: {input: 1, output: 5, read: 0.05}},
    {id: 'gpt-6-luna', name: 'GPT-6 Luna', note: '가벼운 일에 알맞음', price: {input: 0.1, output: 0.5, read: 0.01}},
  ],
  custom: [],
};

export type Choice = {maker: Maker; model: string};
/** price가 null이면 값을 모르는 것이다. 0이라고 짐작하지 않는다 */
export type Custom = {url: string; model: string; price: {input: number; output: number} | null};
export type Ai = {/** 조사, 대본, 자료 고르기, 검토 */ main: Choice; /** 짧은 일 */ light: Choice; custom: Custom | null};
export const FIRST_AI: Ai = {main: {maker: 'claude', model: 'claude-opus-5-6'}, light: {maker: 'claude', model: 'claude-opus-5-6'}, custom: null};
/** 무료로 쓰기 묶음 */
export const FREE_AI = {main: {maker: 'gemini', model: 'gemini-helium'}, light: {maker: 'gemini', model: 'gemini-4-hydrogen'}} as const satisfies Omit<Ai, 'custom'>;

/** 틀려도 다시 받기 쉬운 짧은 일. 나머지는 모두 주로 쓸 모델이 한다 (docs/30 4-5) */
const LIGHT: readonly Task[] = ['ideas', 'topic', 'line', 'asks', 'order', 'publish'];
export const isLight = (task: Task) => LIGHT.includes(task);
/** 유튜브 주소를 읽는 것은 Gemini뿐이고, 무료 키로만 부른다. 고른 AI와 관계없이 이것을 쓴다 (docs/27 5장) */
export const TUBE: Choice = {maker: 'gemini', model: 'gemini-helium'};
export const choiceFor = (ai: Ai, task: Task) => (task === 'reference' ? TUBE : isLight(task) ? ai.light : ai.main);

/** Claude 구독이 있어야 하는가 */
export const usesClaude = ({main, light}: Pick<Ai, 'main' | 'light'>) => [main, light].some((c) => c.maker === 'claude');

const modelOf = ({maker, model}: Choice) => MODELS[maker].find((m) => m.id === model);
export const nameOf = (c: Choice) => modelOf(c)?.name ?? c.model;
/** 금액을 물을 때의 이름. "GPT GPT-6.2 Sol"처럼 겹치면 모델 이름만 쓴다 */
export const fullName = (c: Choice) => (nameOf(c).startsWith(NAME[c.maker]) ? nameOf(c) : `${NAME[c.maker]} ${nameOf(c)}`);
/** 부를 때마다 돈이 나가는가. 구독과 무료는 아니다. 값을 모르면 나가는 것으로 본다 */
export const isPaid = (c: Choice, custom: Custom | null) => (c.maker === 'custom' ? !(custom?.price && custom.price.input === 0 && custom.price.output === 0) : !['claude', 'gemini'].includes(c.maker));

export type Tokens = {input: number; output: number; cache_read: number; cache_write: number};
/** 어림 금액(달러). 무료와 구독은 0, 값을 모르면 null이다 */
export function usdOf(c: Choice, custom: Custom | null, {input, output, cache_read, cache_write}: Tokens): number | null {
  if (!isPaid(c, custom)) return 0;
  const model = modelOf(c), price: Price | null = c.maker === 'custom' ? custom?.price ?? null : model ? (model.long && input + cache_read + cache_write > model.long.over ? model.long.price : model.price) : null;
  return price && (input * price.input + output * price.output + cache_read * (price.read ?? price.input) + cache_write * (price.write ?? price.input)) / 1_000_000;
}

/* ───────── 이미지와 영상 클립 ───────── */

/** 유료 Gemini로 만드는 것. 값은 100만 토큰당 달러이고 made는 그림이나 영상의 토큰이다. 2026-12-31에 https://aistudio.google.com/docs/pricing 에서 확인했다. 이미지는 2K 한 장, 영상은 720p 1초의 토큰이다 */
export const MAKE = {
  image: {maker: 'gemini_paid', model: 'gemini-nano-banana-3', name: '나노바나나 3', price: {input: 1.5, text: 7.5, made: 30}, tokens: 1680},
  clip: {maker: 'gemini_paid', model: 'gemini-omni-1.2-flash', name: 'Gemini Omni 1.2 Flash', price: {input: 1.5, text: 9, made: 12}, tokens: 5792},
} as const satisfies Record<string, Choice & {name: string; price: Record<'input' | 'text' | 'made', number>; tokens: number}>;
/** 만들기의 한계. together는 함께 시키는 수, image는 이미지 하나를 기다리는 초(이보다 길면 Node가 연결을 끊는다), every와 clip은 영상의 상태를 다시 묻는 간격과 기다리는 끝(초), misses는 잇달아 묻지 못해도 참는 횟수, file은 받는 파일의 크기(MB)다 */
export const MAKE_LIMITS = {together: 2, image: 280, every: 5, clip: 20 * 60, misses: 12, file: 300} as const;
export type MadeTokens = {input: number; /** 생각과 글 */ text: number; made: number};
export const usdOfMade = (kind: keyof typeof MAKE, {input, text, made}: MadeTokens) => { const {price} = MAKE[kind]; return (input * price.input + text * price.text + made * price.made) / 1_000_000; };
/** 만들기 전의 어림. 주문 글과 생각하는 토큰을 1,000씩으로 넉넉히 센다 */
export const usdToMake = (kind: keyof typeof MAKE, seconds = 1) => usdOfMade(kind, {input: 1000, text: 1000, made: MAKE[kind].tokens * (kind === 'clip' ? seconds : 1)});

/* ───────── 내 목소리 ───────── */

type Speaking = {
  /** 첫째가 추천이다 */ models: {id: string; name: string; note: string}[];
  /** 복제한 목소리를 만든 모델에서만 쓸 수 있는가 */ bound: boolean;
  /** 보내는 샘플의 길이(초). 말한 길이가 앞의 값보다 짧으면 보내지 않는다 */ sample: readonly [number, number];
  /** 보내기 전에 보일 것 */ where: string; keeps: string; learns: string; needs: string; page: string;
};
/**
 * 2026-12-31에 공식 문서에서 확인했다.
 * Qwen: https://www.alibabacloud.com/help/en/model-studio/voice-cloning-user-guide (샘플 10~20초, 만들기 무료), https://www.alibabacloud.com/help/en/model-studio/model-pricing, https://www.alibabacloud.com/help/en/model-studio/data-retention-policy
 * ElevenLabs: https://elevenlabs.io/docs/eleven-creative/voices/voice-cloning/instant-voice-cloning (샘플 1~2분), https://elevenlabs.io/pricing/api, https://elevenlabs.io/privacy-policy
 */
export const SPEAK: Record<Speaker, Speaking> = {
  qwen: {
    models: [{id: 'qwen-audio-3.1-tts-flash', name: 'Qwen-Audio 3.1 Flash', note: '10분에 약 0.02달러'}], bound: true, sample: [10, 20],
    where: '알리바바 클라우드의 싱가포르 서버', keeps: '복제한 목소리는 삭제할 때까지 남습니다. 보낸 글과 만든 음성은 보통 30일까지 보관합니다. 녹음을 언제까지 보관하는지는 안내에서 찾지 못했습니다.', learns: '허락 없이 AI 학습에 쓰지 않는다고 안내합니다.',
    needs: '목소리를 만드는 것은 무료이고, 읽을 때마다 요금이 나갑니다.', page: 'https://www.alibabacloud.com/help/en/model-studio/data-retention-policy',
  },
  elevenlabs: {
    models: [{id: 'eleven_v4', name: 'Eleven v4', note: '최신 모델'}, {id: 'eleven_multilingual_v2', name: 'Multilingual v2', note: '목소리 높이가 덜 달라졌다는 후기가 있음'}], bound: false, sample: [30, 120],
    where: '미국 ElevenLabs의 서버', keeps: '복제한 목소리는 삭제할 때까지 남고, 목소리 정보는 마지막으로 쓴 뒤 최대 3년까지 보관할 수 있습니다.', learns: '설정에서 끄지 않으면 AI 학습에 쓸 수 있습니다. 보내기 전에 ElevenLabs의 데이터 사용 설정을 꺼 주세요.',
    needs: '유료 요금제(Starter, 월 6달러)부터 됩니다. 읽은 글자만큼 요금제의 사용량이 줄어듭니다.', page: 'https://elevenlabs.io/privacy-policy',
  },
};
export type Reader = {maker: Speaker; model: string};
export const readerName = ({maker, model}: Reader) => { const name = SPEAK[maker].models.find((m) => m.id === model)?.name ?? model; return name.startsWith(NAME[maker]) ? name : `${NAME[maker]} ${name}`; };
/** Qwen은 토큰 100만 개에, ElevenLabs는 1,000자에 매긴 값(달러)이다 */
const QWEN = {input: 0.23, output: 1.87}, ELEVEN = 0.08;
export const usdOfSpoken = (input: number, output: number) => (input * QWEN.input + output * QWEN.output) / 1_000_000;
/** 읽기 전의 어림. 음성 1초의 토큰 수가 가격표에 없어, 알려진 12.5개의 두 배로 넉넉히 센다. 1초에 여섯 글자를 읽는다 */
export const usdToSpeak = ({maker}: Reader, chars: number) => (maker === 'elevenlabs' ? (chars / 1000) * ELEVEN : usdOfSpoken(chars, (chars / 6) * 25));

/* ───────── 시작하기 전의 어림 ───────── */

/** 한 번에 읽히는 웹 글의 끝. 검색과 페이지를 받는 곳도 이 값을 쓴다: 조사의 검색어 수, 검색 하나의 결과 수와 글자 수, 한 번에 확인하는 문장 수, 열어 본 페이지 수와 글자 수 */
export const MOST = {searches: 8, hits: 6, hit: 1500, lines: 10, pages: 8, page: 30_000} as const;
/** 웹 글의 가장 많은 토큰(천). 한국어는 한 글자를 1토큰으로 넉넉히 세고, 결과마다 제목과 주소 150자를 더한다 */
const webOf = (searches: number) => (searches * MOST.hits * (MOST.hit + 150)) / 1000;
/** 일 하나에 드는 입력과 출력(천 토큰). docs/08 4장에서 잰 값의 가운데다. edit, template, reference는 재지 않아 어림했다. shorts와 shorts-ends는 17문장으로 한 번 잰 값(4.2와 0.9, 5.1과 1.4)을 10분 대본에 맞게 늘렸다. reference는 5분을 초당 300토큰으로 셌다. 웹을 읽는 둘은 Claude가 아닌 AI에 서버가 넘기는 가장 많은 양이다. Claude 구독에는 금액이 없다 */
const SIZE: Record<Task, [number, number]> = {
  ideas: [4, 1], brief: [4, 1], topic: [3, 0.5], search: [5 + webOf(MOST.searches), 2.5], cards: [33, 8], directions: [12, 4], outline: [11, 2], script: [13, 5], line: [12, 0.6], order: [4, 1], shots: [23, 8], asks: [10, 4], pick: [20, 2.2],
  'review-script': [14, 4.4], 'review-scenes': [7, 2.5], 'fact-check': [15 + webOf(MOST.lines), 4], edit: [6, 0.8], template: [4, 1.5], reference: [92, 2], publish: [3, 0.4], shorts: [9, 1.4], 'shorts-ends': [6, 1.6],
};
/** 할 일과 횟수. size가 있으면 재어 둔 값 대신 쓴다 */
export type Planned = {task: Task; times?: number; size?: [number, number]};
/** 사실 확인. 열 문장씩 검색 결과로 한 번, 믿을 만한 곳의 글을 받아 한 번 더 묻는다. 대본과 자료 카드와 지침이 15다 */
export const factPlan = (lines: number): Planned[] => Array.from({length: Math.ceil(lines / MOST.lines)}, (_, i) => Math.min(MOST.lines, lines - i * MOST.lines)).flatMap((n) => [{task: 'fact-check', size: [15 + webOf(n), 4]}, {task: 'fact-check', size: [15 + (Math.min(MOST.pages, n * 3) * MOST.page) / 1000, 4]}]);
/** 1분 영상 한 편. quote.ts가 단계마다 세는 것과 맞춘다. 문장 도움과 다시 찾기는 넣지 않았다 */
export const EPISODE: Planned[] = [{task: 'ideas'}, {task: 'brief', times: 2}, {task: 'topic'}, {task: 'search'}, {task: 'cards'}, {task: 'directions'}, {task: 'outline'}, {task: 'script'}, {task: 'review-script', times: 2}, {task: 'script', size: [13, 1.5]}, ...factPlan(20), {task: 'shots'}, {task: 'pick', times: 6}, {task: 'review-scenes', times: 3}, {task: 'publish'}];

export type Cost = {choice: Choice; calls: number; /** null이면 값을 모른다 */ usd: number | null};
/** 모델마다 부르는 횟수와 어림 금액 */
export function costOf(ai: Ai, plan: Planned[]): Cost[] {
  const all = new Map<string, Cost>();
  for (const {task, times = 1, size = SIZE[task]} of plan) {
    if (!times) continue;
    const choice = choiceFor(ai, task), key = `${choice.maker} ${choice.model}`, old = all.get(key) ?? {choice, calls: 0, usd: 0};
    const one = usdOf(choice, ai.custom, {input: size[0] * 1000, output: size[1] * 1000, cache_read: 0, cache_write: 0});
    all.set(key, {choice, calls: old.calls + times, usd: old.usd === null || one === null ? null : old.usd + one * times});
  }
  return [...all.values()];
}
/** 지금까지 쓴 돈. 금액을 모르는 호출이 있으면 숨기지 않는다 */
export const moneyText = ({usd, unknown}: {usd: number; unknown: number}) => [...(usd || !unknown ? [`${usd < 0.01 ? '' : '약 '}${usdText(usd)}`] : []), ...(unknown ? [`금액 모름 ${unknown}회`] : [])].join(', ');
/** 달러를 글로. 1센트가 안 되는 것을 0달러라고 하지 않는다 */
export const usdText = (usd: number) => (usd === 0 ? '0달러' : usd < 0.01 ? '0.01달러 미만' : `${usd.toFixed(2)}달러`);
