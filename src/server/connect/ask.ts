import {AsyncLocalStorage} from 'node:async_hooks';
import fs from 'node:fs';
import path from 'node:path';
import {TASKS, type Task} from '../../ai/forms.ts';
import {message} from '../../ai/message.ts';
import {choiceFor, isPaid, NAME, nameOf, usdOf, type Ai, type Choice, type KeyName, type Maker} from '../../models.ts';
import {cached} from '../cache.ts';
import {account} from '../account.ts';
import {AppError, readSettings, ROOT} from '../files.ts';
import {record} from '../usage.ts';
import {callAnthropic} from './anthropic.ts';
import {addressOf, assertPlan, once, type Answer, type Content} from './claude.ts';
import {pause} from './found.ts';
import {callGemini} from './gemini.ts';
import {keyOf} from './keys.ts';
import {callCustom, callOpenAI} from './openai.ts';
import {Trouble, type Call, type Reply, type Video} from './reply.ts';
import {schemaFor} from './schema.ts';
import {searchWeb, shorten} from './tavily.ts';

/** 담당 AI에게 일을 시키는 한 곳. 차례, 다시 부르기, 양식 검사, 기록은 여기서 하고, 부르는 법만 회사별 파일에 있다 (docs/30 6-5) */

/* ───────── 이번 일에 쓸 AI ───────── */

/** 버튼을 누른 순간의 AI와, 금액을 확인한 유료 모델. 일하는 사이 설정을 바꿔도 확인받은 것과 다른 AI를 부르지 않는다 */
export type Run = {ai: Ai; paid: {maker: string; model: string}[]};
const store = new AsyncLocalStorage<Run>();
export const inRun = <T>(run: Run, work: () => T): T => store.run(run, work);

/** 금액을 확인하고 누른 일인가. 이미지, 영상, 내 목소리의 음성을 시키기 직전에 한 번 더 본다 */
export function assertPaid(choice: {maker: string; model: string}) {
  if (!store.getStore()?.paid.some((c) => c.maker === choice.maker && c.model === choice.model)) throw new AppError('pay', '금액을 확인하지 않은 요청입니다', '버튼을 다시 눌러 금액을 확인해 주세요.');
}

/** 서버가 꺼진다. 이 뒤로는 새로 보내지 않고, 보낸 것은 끊는다 */
export const ending = new AbortController();

const AT_ONCE = 2;
/** 사람마다의 줄. 남이 글 AI를 쓰는 동안 기다리지 않는다 */
const lines = new Map<string, {running: number; queue: (() => void)[]}>();
/** 한 사람이 한 번에 둘까지만 부른다 */
async function inTurn<T>(work: () => Promise<T>, signal?: AbortSignal) {
  signal?.throwIfAborted();
  const {id} = account(), line = lines.get(id) ?? {running: 0, queue: []}, {queue} = line;
  lines.set(id, line);
  if (line.running >= AT_ONCE) await new Promise<void>((go, stop) => {
    const start = () => { signal?.removeEventListener('abort', leave); go(); }, leave = () => { queue.splice(queue.indexOf(start), 1); stop(signal!.reason as Error); };
    queue.push(start);
    signal?.addEventListener('abort', leave, {once: true});
  });
  else line.running++;
  try {
    return await work();
  } finally {
    const next = queue.shift();
    if (next) next();
    else if (--line.running === 0) lines.delete(id);
  }
}

/* ───────── 일 시키기 ───────── */

export type AskOptions = {
  project: string | null; signal?: AbortSignal;
  /** 웹 검색 결과에 나온 주소를 여기에 담는다 */
  seen?: Set<string>;
  /** 도구를 끈다. 웹 글을 길게 읽힐 때 밖으로 나갈 길을 두지 않는다 */
  closed?: boolean;
  /** 스스로 검색하지 못하는 AI에 줄 검색어. Claude 구독은 직접 검색하므로 쓰지 않는다 */
  queries?: string[];
  /** 함께 볼 유튜브 영상. Gemini에만 보낸다 */
  video?: Video;
  /** 이 일에 맞는 오류의 글. null이면 늘 쓰는 글이다 */
  trouble?: (e: Trouble) => AppError | null;
};
/** 분당 한도는 잠깐 쉬면 풀린다. 거절된 요청에는 돈이 나가지 않는다. 몇 번째 쉬는지(waits)로 쉴지 정하고, 쉬지 않으면 거짓이다 */
async function rested(e: Trouble, waits: number, signal?: AbortSignal) {
  if (e.kind !== 'minute' || waits > 3 || (e.wait ?? 0) > 70) return false;
  await pause.wait(((e.wait ?? 20 * waits) + 1) * 1000, signal);
  return true;
}
/** 담당 AI에게 일을 하나 시키고 양식에 맞는 답을 받는다. 실패하면 한 번만 다시 부른다 */
export async function ask<T extends Task>(task: T, input: string | Content, options: AskOptions): Promise<Answer<T>> {
  const {signal} = options;
  return inTurn(async () => {
    signal?.throwIfAborted();
    const {ai, paid} = store.getStore() ?? {ai: readSettings().ai, paid: []}, choice = choiceFor(ai, task);
    // 확인 창을 빠뜨린 길이 있어도 돈이 나가지 않게 여기서 한 번 더 막는다
    if (isPaid(choice, ai.custom) && !paid.some((c) => c.maker === choice.maker && c.model === choice.model)) throw new AppError('pay', '금액을 확인하지 않은 요청입니다', '버튼을 다시 눌러 금액을 확인해 주세요.');
    const more = choice.maker === 'claude' ? null : await searched(task, options);
    let waits = 0;
    for (let left = 1; ; ) {
      let answer: Answer<T> | undefined;
      if (choice.maker === 'claude') {
        await assertPlan();
        answer = await once(task, input, choice.model, options);
      } else {
        try {
          answer = await onceBy(task, choice, ai, [...(more ? [{type: 'text' as const, text: more}] : []), ...(typeof input === 'string' ? [{type: 'text' as const, text: input}] : input)], options);
        } catch (e) {
          signal?.throwIfAborted();
          if (!(e instanceof Trouble)) throw e;
          if (await rested(e, ++waits, signal)) continue;
          if (!['busy', 'offline'].includes(e.kind) || left === 0) throw options.trouble?.(e) ?? errorOf(e, choice.maker, `${NAME[choice.maker]}(${nameOf(choice)})`);
        }
      }
      if (answer !== undefined) return answer;
      if (left-- === 0) throw new AppError('broken', `${choice.maker === 'claude' ? 'Claude' : nameOf(choice)}에게서 올바른 답을 받지 못했습니다`, choice.maker === 'claude' ? '잠시 뒤 다시 시도해 주세요.' : '다시 시도해도 같으면 설정에서 다른 모델을 골라 주세요.');
    }
  }, signal);
}

const CALL: Record<Exclude<Maker, 'claude' | 'custom'>, (call: Call) => Promise<Reply>> = {gemini: callGemini, gemini_paid: callGemini, openai: callOpenAI, anthropic: callAnthropic};
const guide = (name: string) => fs.readFileSync(path.join(ROOT, 'src/ai', `${name}.md`), 'utf8').trim();

/** 직접 입력은 주소도 바꿀 수 있다. 시작할 때의 곳과 지금 설정의 곳이 다르면 지금의 키는 그곳의 것이 아니다. 기다리지 않고 한 번에 견주고 읽어, 사이에 바뀔 틈이 없다 */
function keyFor(maker: Exclude<Maker, 'claude'>, custom: Ai['custom']) {
  const now = maker === 'custom' && custom ? readSettings().ai.custom : null;
  if (maker === 'custom' && custom && (!now || new URL(now.url).origin !== new URL(custom.url).origin)) throw new AppError('changed', '작업하는 사이 직접 입력한 AI의 주소가 바뀌었습니다', '앞의 주소로 더 보내지 않고 멈췄습니다. 이어서 하거나 다시 시작하면 지금 설정한 AI를 씁니다.');
  return keyOf(maker);
}

async function onceBy<T extends Task>(task: T, choice: Choice, ai: Ai, content: Content, {project, signal: asked, closed, video}: AskOptions): Promise<Answer<T> | undefined> {
  ending.signal.throwIfAborted();
  const signal = asked ? AbortSignal.any([asked, ending.signal]) : ending.signal;
  const maker = choice.maker as Exclude<Maker, 'claude'>, {form, role, seconds, tools} = TASKS[task], {custom} = ai, key = keyFor(maker, custom), started = Date.now();
  if (!key && maker !== 'custom') throw new AppError('not_ready', `${NAME[maker]} API 키가 없습니다`, '설정에서 API 키를 넣거나 다른 AI를 골라 주세요.');
  if (maker === 'custom' && !custom) throw new AppError('not_ready', '직접 입력한 AI의 주소가 없습니다', '설정에서 주소를 넣거나 다른 AI를 골라 주세요.');
  const late = AbortSignal.timeout(seconds * 1000);
  const call: Call = {guide: [guide(task), guide('common'), ...(tools && !closed ? [guide('web')] : [])].join('\n\n'), content, schema: schemaFor(maker, form), model: choice.model, key, signal: AbortSignal.any([signal, late]), video};
  let reply: Reply | null = null, trouble: Trouble | null = null;
  try {
    reply = maker === 'custom' ? await callCustom(call, custom!.url) : await CALL[maker](call);
  } catch (e) {
    if (!(e instanceof Trouble)) throw e;
    trouble = late.aborted && !signal.aborted ? new Trouble('late') : e;
  }
  const tokens = reply?.tokens ?? trouble?.tokens ?? null, /* 무료는 끊겨도 0원이다 */ usd = !isPaid(choice, custom) ? 0 : tokens && usdOf(choice, custom, tokens);
  // 처음부터 받지 않은 요청에는 쓴 것이 없다. 중간에 끊긴 요청은 돈이 나갔을 수 있어 "집계되지 않은 호출"로 남긴다
  if (reply || tokens || signal.aborted || ['busy', 'offline', 'late'].includes(trouble!.kind)) record({
    project, tool: maker, task, role, ok: tokens !== null, count: 1, took: (Date.now() - started) / 1000, ...(tokens && {models: {[choice.model]: tokens}}), ...(usd !== null && {est_usd: usd}),
  });
  signal.throwIfAborted();
  if (trouble) {
    console.error(`${NAME[maker]} ${task}: ${trouble.kind}`);
    throw trouble;
  }
  const answer = form.safeParse(reply!.answer);
  return answer.success ? (answer.data as Answer<T>) : undefined;
}

/* ───────── 검색 ───────── */

/** 검색 하나. 끊기거나 바쁘면 한 번 더 하고, 분당 한도는 쉬었다 한다. 결과를 하루 동안 보관해, 멈췄다 이어서 해도 무료 횟수를 다시 쓰지 않는다 */
const searchOnce = (q: string, task: Task, {project, signal}: AskOptions) => cached(`tavily ${shorten(q)}`, async () => {
  for (let left = 1, waits = 0; ; ) {
    try {
      const results = await searchWeb(q, signal ?? new AbortController().signal);
      record({project, tool: 'tavily', task, role: TASKS[task].role, ok: true, count: 1});
      return results;
    } catch (e) {
      signal?.throwIfAborted();
      if (!(e instanceof Trouble)) throw e;
      if (await rested(e, ++waits, signal)) continue;
      if (!['busy', 'offline'].includes(e.kind) || left-- === 0) throw errorOf(e, 'tavily', NAME.tavily);
    }
  }
});
/** 스스로 검색하지 못하는 AI에 줄 결과. 남의 글이라 material로 감싼다 */
async function searched(task: Task, options: AskOptions) {
  const {seen, closed, queries = []} = options;
  if (!TASKS[task].tools || closed) return null;
  if (!keyOf('tavily')) throw new AppError('not_ready', '웹 검색에 쓸 Tavily API 키가 없습니다', '설정에서 Tavily 키를 넣어 주세요. 매달 1,000번까지 무료입니다.');
  const all = [...new Set(queries.map((q) => q.trim()).filter(Boolean))], web = [];
  for (const q of all) {
    const results = await searchOnce(q, task, options);
    for (const r of results) seen?.add(addressOf(r.url));
    web.push({query: q, results});
  }
  return message({}, {web}, '').trim();
}

/* ───────── 오류를 쉬운 말로 ───────── */

const SAVED = '지금까지 작업은 저장되었습니다.', OTHER = '다른 AI로 저절로 바꾸지 않습니다.';
/** 그 나라의 자정이 다시 오는 때 */
function midnight(zone: string) {
  const now = Date.now(), at = (ms: number) => { const p = Object.fromEntries(new Intl.DateTimeFormat('en-US', {timeZone: zone, hourCycle: 'h23', hour: 'numeric', minute: 'numeric', second: 'numeric'}).formatToParts(ms).map((x) => [x.type, Number(x.value)])); return p.hour! * 3600 + p.minute! * 60 + p.second!; };
  // 여름 시간이 바뀌는 날은 한 시간 어긋나므로 도착한 곳에서 한 번 더 맞춘다
  const guess = now + (86_400 - at(now)) * 1000, off = at(guess);
  return new Date(Math.floor((guess + (off > 43_200 ? 86_400 - off : -off) * 1000) / 1000) * 1000).toISOString();
}
export function errorOf({kind, wait}: Trouble, maker: Maker | KeyName, name: string): AppError {
  const later = wait ? new Date(Date.now() + wait * 1000).toISOString() : null, google = maker === 'gemini' || maker === 'gemini_paid', change = maker === 'tavily' ? '' : ' 설정에서 다른 AI를 고를 수도 있습니다.';
  switch (kind) {
    case 'refused': return new AppError('broken', `${name}에서 이 내용에 답하지 않겠다고 했습니다`, '표현을 바꿔 다시 시도하거나 설정에서 다른 AI를 골라 주세요.');
    case 'cut': return new AppError('broken', `${name}의 답이 너무 길어 중간에 잘렸습니다`, '영상 길이를 줄이거나 설정에서 다른 모델을 골라 주세요.');
    case 'minute': return new AppError('ai_limit', `${name}의 1분 사용 한도에 걸렸습니다`, `몇 번 기다렸지만 풀리지 않았습니다. 1~2분 뒤 이어서 할 수 있습니다. 계속 같으면 하루 한도가 찬 것일 수 있습니다. ${SAVED}`, later);
    case 'day': return new AppError('ai_limit', `${name}의 오늘 사용 한도가 모두 찼습니다`, `한도가 초기화된 뒤 이어서 할 수 있습니다.${change} ${OTHER} ${SAVED}`, google ? midnight('America/Los_Angeles') : later);
    case 'month': return new AppError('ai_limit', `${name}의 이번 달 사용 한도가 모두 찼습니다`, `다음 달에 초기화된 뒤 이어서 하거나, ${maker === 'tavily' ? '스스로 검색하는 Claude 구독을 골라' : '설정에서 다른 AI를 골라'} 주세요. ${SAVED}`);
    case 'money': return new AppError('not_ready', `${name}의 잔액이 부족합니다`, '그 회사 사이트의 결제 화면에서 잔액을 확인하거나 설정에서 다른 AI를 골라 주세요.');
    case 'key': return new AppError('not_ready', `${name}의 API 키가 올바르지 않습니다`, '설정에서 API 키를 다시 넣어 주세요.');
    case 'denied': return new AppError('not_ready', maker === 'custom' ? '직접 입력한 AI가 연결을 허락하지 않았습니다' : `이 API 키로는 ${name}을(를) 쓸 수 없습니다`, maker === 'custom' ? '설정에서 주소와 API 키를 확인해 주세요. 집 안의 다른 기기 주소는 쓸 수 없습니다.' : '그 회사 사이트에서 키의 권한과 계정 확인이 끝났는지 봐 주세요.');
    case 'model': return new AppError('not_ready', `${name} 모델을 찾을 수 없습니다`, '모델이 없어졌거나 이름이 다를 수 있습니다. 설정에서 다른 모델을 골라 주세요.');
    case 'request': return new AppError('broken', `${name}에서 요청을 받지 않았습니다`, maker === 'tavily' ? '잠시 뒤 다시 시도해 주세요.' : '이 모델이 정해진 답 양식이나 긴 글을 지원하지 않을 수 있습니다. 설정에서 다른 모델을 골라 주세요.');
    case 'busy': return new AppError('broken', `${name}에 문제가 생겨 답을 받지 못했습니다`, `그 회사의 서버가 바쁘거나 고장 난 것입니다. 잠시 뒤 다시 시도해 주세요.${change}`);
    case 'late': return new AppError('broken', `${name}의 답이 너무 늦어 멈췄습니다`, `잠시 뒤 다시 시도해 주세요.${change}`);
    case 'offline': return new AppError('broken', `${name}에 연결하지 못했습니다`, maker === 'custom' ? '그 AI 프로그램이 켜져 있는지, 주소가 맞는지 확인해 주세요.' : '인터넷 연결을 확인하고 다시 시도해 주세요.');
  }
}
