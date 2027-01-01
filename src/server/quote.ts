import {randomUUID} from 'node:crypto';
import {costOf, factPlan, isPaid, MAKE, fullName, NAME, readerName, usdToMake, usdToSpeak, type Planned, type Reader} from '../models.ts';
import type {JobKind, JobOptions} from '../schema.ts';
import {setTimeout as wait} from 'node:timers/promises';
import {ending, inRun, type Run} from './connect/ask.ts';
import {account} from './account.ts';
import {AppError, print, readPart, readProject, readSettings} from './files.ts';
import {CLOSING} from './jobs.ts';
import {printScript, scenesOf} from './view.ts';

/**
 * 돈이 나가는 AI를 고른 동안에는 누를 때마다 어림 금액을 먼저 보이고, 확인한 요청만 시작한다 (사용자 결정: 한도는 두지 않고 확인을 받는다).
 * 확인 없이 온 요청은 여기서 멈추고 금액과 번호를 돌려준다. 그 번호를 붙여 다시 보낸 같은 요청 하나만 통과한다. 구독과 무료는 묻지 않는다.
 */

export type Quote = {id: string; items: {name: string; calls: number; /** 횟수 대신 적을 양. 예: "3장" */ amount?: string; /** null이면 값을 모른다 */ usd: number | null}[]; usd: number | null};
export class NeedsPay extends AppError {
  quote: Quote;
  constructor(quote: Quote) {
    super('pay', '금액을 확인해야 시작할 수 있습니다', '금액을 확인하고 시작해 주세요.');
    this.quote = quote;
  }
  override get body() { return {...super.body, quote: this.quote}; }
}

const FRESH = 30 * 60_000;
const waiting = new Map<string, {who: string; on: string; until: number}>();

/** what은 무엇을 시키는지다. 금액을 본 것과 다른 일에 번호를 쓰지 못한다 */
function permit(token: string | undefined, what: unknown, plan: Planned[], makes: ToMake[], says: ToSay | null): Run {
  const {ai} = readSettings(), costs = costOf(ai, plan).filter((c) => isPaid(c.choice, ai.custom)), kinds = (['image', 'clip'] as const).map((kind) => ({kind, all: makes.filter((m) => m.kind === kind)})).filter((k) => k.all.length);
  if (!costs.length && !kinds.length && !says?.lines) return {ai, paid: []};
  const on = print(what, ai, plan, makes, says), who = account().id, sent = token === undefined ? undefined : waiting.get(token), /** 남이 받은 번호는 없는 번호다. 쓸 수도, 지울 수도 없다 */ old = sent?.who === who ? sent : undefined, now = Date.now();
  if (old) waiting.delete(token!);
  if (old && old.on === on && old.until > now) return {ai, paid: [...costs.map((c) => c.choice), ...kinds.map(({kind}) => ({maker: MAKE[kind].maker, model: MAKE[kind].model})), ...(says?.lines ? [{maker: says.maker, model: says.model}] : [])]};
  for (const [id, q] of waiting) if (q.until <= now) waiting.delete(id);
  const items: Quote['items'] = [
    ...costs.map((c) => ({name: fullName(c.choice), calls: c.calls, usd: c.usd})),
    ...kinds.map(({kind, all}) => { const seconds = all.reduce((n, m) => n + (m.seconds ?? 0), 0); return {name: `${NAME[MAKE[kind].maker]} ${MAKE[kind].name}`, calls: all.length, amount: kind === 'image' ? `이미지 ${all.length}장` : `영상 ${all.length}개, ${seconds}초`, usd: all.reduce((n, m) => n + usdToMake(kind, m.seconds ?? undefined), 0)}; }),
    ...(says?.lines ? [{name: readerName(says), calls: says.lines, amount: `음성 ${says.lines}문장, ${says.chars.toLocaleString('ko')}자`, usd: usdToSpeak(says, says.chars)}] : []),
  ], id = randomUUID();
  waiting.set(id, {who, on, until: now + FRESH});
  throw new NeedsPay({id, items, usd: items.some((x) => x.usd === null) ? null : items.reduce((n, x) => n + x.usd!, 0)});
}
/** 화면이 답을 기다리는 짧은 일. 작업(jobs.ts)과 유료로 만들기(makes.ts)는 바로 돌아오고 저마다 따로 센다 */
const helping = new Set<Promise<unknown>>();
/** 확인을 거친 뒤에만 work를 부른다. work가 부르는 AI는 이 순간의 설정을 끝까지 쓴다 */
export function withPermit<T>(token: string | undefined, what: unknown, plan: Planned[], work: () => T, makes: ToMake[] = [], says: ToSay | null = null): T {
  const made = inRun(permit(token, what, plan, makes, says), work);
  if (made instanceof Promise) { const mine: Promise<unknown> = made.catch(() => {}).finally(() => { helping.delete(mine); }); helping.add(mine); }
  return made;
}
/** 서버를 끄기 전에 부른다. 도는 짧은 일이 끝나기를 기다리고, 늦으면 AI 요청을 끊어 "금액 모름"으로 적게 한다 */
export async function closeHelps(seconds: number) {
  await Promise.race([Promise.all(helping), wait(seconds * 1000, undefined, {ref: false})]);
  ending.abort(CLOSING);
  await Promise.race([Promise.all(helping), wait(3000, undefined, {ref: false})]);
}
/** 유료로 만들 이미지나 영상 클립 하나 */
export type ToMake = {kind: 'image' | 'clip'; seconds: number | null};
/** 회사가 읽을 문장의 수와 글자 수. 이 PC의 기본 목소리로 읽으면 null이다 */
export type ToSay = Reader & {lines: number; chars: number};

/* ───────── 할 일의 어림 ───────── */

/** 1분에 나오는 장면. 21~23장면이 나왔다 (docs/08 4장) */
const SCENES = 22;
const minutesOf = (p: string) => Math.max(0.5, readProject(p).target_seconds / 60);
/** 문장을 장면으로 나누거나 요청에 맞게 고친다. 한 번에 서른 장면쯤이다 */
const shotsPlan = (m: number, scenes = m * SCENES): Planned => ({task: 'shots', times: Math.ceil(scenes / 30), size: [18, Math.min(14, 8 * m)]});
/** 대본 하나를 쓰고, 검토하고, 고치고, 다시 검토하고, 장면으로 나눈다. 1분과 5분 대본에서 잰 값을 이었다 */
function scriptPlan(m: number): Planned[] {
  return [{task: 'script', size: [12 + m, 2.5 + 2.5 * m]}, {task: 'review-script', times: 2, size: [13 + m, 3.4 + m]}, {task: 'script', size: [12 + m, 1 + m / 2]}, shotsPlan(m)];
}
/** 이미 한 일은 뺀다. 빠뜨린 과제가 있으면 도중에 막히므로 있을 수 있는 일은 모두 넣는다 */
export function planOf(p: string, kind: JobKind, options: JobOptions): Planned[] {
  const project = readProject(p), m = minutesOf(p);
  if (kind === 'research') return readPart(p, 'research').directions.length ? [{task: 'directions'}, {task: 'topic'}, {task: 'search'}, {task: 'cards'}] : [{task: 'topic'}, {task: 'search'}, {task: 'cards'}, ...(project.brief ? [{task: 'brief' as const}] : []), {task: 'directions'}];
  if (kind === 'more') return [{task: 'directions'}];
  if (kind === 'outline') return [{task: 'outline'}, ...(options.onward ? scriptPlan(m) : [])];
  if (kind === 'script') return scriptPlan(m);
  if (kind === 'facts') return factPlan(options.lines?.length ?? readPart(p, 'script').lines.filter((l) => l.kind !== 'opinion').length);
  if (kind === 'refine') return [{task: 'asks'}, shotsPlan(m)];
  if (kind === 'compare') { const {scenes} = readPart(p, 'scenes'), n = options.scenes?.length ?? scenes.length; return options.scenes ? [{task: 'pick', times: Math.ceil(n / 4)}] : [shotsPlan(m, n)]; }
  if (kind === 'find') {
    const {scenes} = readPart(p, 'scenes'), count = options.scenes?.length ?? (scenes.filter((s) => !s.pick).length || Math.max(scenes.length, m * SCENES));
    return [{task: 'pick', times: Math.ceil(count / 4)}, {task: 'review-scenes', times: Math.ceil(count / 8)}, shotsPlan(m, Math.max(scenes.length, m * SCENES))];
  }
  // 바뀐 대본은 읽기 전에 다시 검토하고, 새 문장을 장면으로 나눈다. 읽는 값은 voice.ts가 센다
  if (kind === 'dub') {
    const {lines} = readPart(p, 'script'), {scenes} = readPart(p, 'scenes'), left = lines.filter((l) => !scenesOf(l, scenes)).length;
    return [...(readPart(p, 'reviews').script?.from === printScript(lines) ? [] : [{task: 'review-script' as const, times: 2, size: [13 + m, 3.4 + m] as [number, number]}]), ...(left ? [shotsPlan(m, Math.ceil((m * SCENES * left) / lines.length))] : [])];
  }
  // 영상을 만들 때 유튜브 설명 글이 없으면 함께 쓴다
  return kind === 'render' && !project.publish ? [{task: 'publish'}] : [];
}
/** 조사하기 전에 넣은 글은 저장만 하고 AI를 부르지 않는다 */
export const planOfSource = (p: string): Planned[] => (readPart(p, 'research').from || readProject(p).pasted ? [{task: 'cards', size: [10, 2]}] : []);
const HELP: Record<string, Planned[]> = {
  ideas: [{task: 'ideas'}], brief: [{task: 'brief'}], titles: [{task: 'outline', size: [10, 0.6]}], section: [{task: 'outline', size: [11, 1]}], line: [{task: 'line'}], publish: [{task: 'publish'}], template: [{task: 'template'}], reference: [{task: 'reference'}], shorts: [{task: 'shorts', times: 2}], ends: [{task: 'shorts-ends', times: 2}],
};
/** count는 자료의 수만 세고 AI를 부르지 않는다 */
export const planOfHelp = (task: string): Planned[] => HELP[task] ?? [];
