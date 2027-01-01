import {randomBytes} from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import {setTimeout as wait} from 'node:timers/promises';
import {blockOf, clipSeconds, KIND, orderText, withJosa, type Kind} from '../order.ts';
import {castOf} from '../real.ts';
import {MAKE, MAKE_LIMITS, NAME, usdOfMade, usdToMake, type MadeTokens} from '../models.ts';
import type {Side} from '../look.ts';
import type {Makes} from '../schema.ts';
import {assertPaid} from './connect/ask.ts';
import {pause} from './connect/found.ts';
import {askClip, Ended, makeImage, takeClip, Unreceived, type Made} from './connect/gemini-make.ts';
import {keyOf} from './connect/keys.ts';
import {Trouble, type Kind as Why} from './connect/reply.ts';
import {own} from './account.ts';
import {AppError, editPart, isFull, projectDir, readPart, readProject} from './files.ts';
import {CLOSING, isClosing, tell, whileWriting} from './jobs.ts';
import {keepFile, nextId} from './media.ts';
import {aboutScene} from './orders.ts';
import {record} from './usage.ts';

/**
 * 유료 AI로 장면의 이미지와 영상 클립을 만든다. 만든 것은 그 장면의 후보로만 들어가고 고른 자료를 바꾸지 않는다.
 * 몇 분이 걸려도 다른 화면을 쓸 수 있게 오래 걸리는 일(jobs.ts)과 따로 돈다. 보내기 전과 번호를 받은 순간을 makes.json에 적어, 앱을 껐다 켜도 이미 시킨 것을 잃지 않는다.
 */

type Make = Makes['makes'][number];
type Failure = NonNullable<Make['error']>;
/** 지금 이 프로그램이 돌보는 작업. 여기에 없는데 끝나지 않은 것은 앱이 꺼졌던 것이다 */
const live = new Map<string, AbortController>();
/** 보냈지만 결과도 작업 번호도 받지 못한 것. 지금 끊으면 돈만 나가고 되찾을 수 없다 */
const sent = new Set<string>();
const keyFor = (project: string, id: string) => `${own(project)} ${id}`;

/* ───────── 까닭 ───────── */

const again = '잠시 뒤 다시 만들어 주세요.';
/** 처음부터 받지 않은 요청에는 돈이 나가지 않는다. 받은 뒤에 끊기거나 거절된 것은 그 회사만 안다 */
const WHY: Record<Why, [string, string, Failure['paid']]> = {
  refused: ['AI가 이 내용을 만들지 않겠다고 했습니다', '주문 글에서 사람, 상표, 폭력적인 내용을 빼고 다시 만들어 주세요.', 'maybe'], cut: ['만드는 일이 중간에 멈췄습니다', again, 'maybe'],
  minute: ['1분 사용 한도에 걸렸습니다', '1~2분 뒤 다시 만들어 주세요.', 'no'], day: ['오늘 사용 한도가 모두 찼습니다', '내일 다시 만들거나 그 회사 사이트에서 한도를 확인해 주세요.', 'no'], month: ['이번 달 사용 한도가 모두 찼습니다', '그 회사 사이트에서 한도를 확인해 주세요.', 'no'],
  money: ['잔액이 부족합니다', '그 회사 사이트의 결제 화면에서 잔액을 확인해 주세요.', 'no'], key: ['API 키가 올바르지 않습니다', '설정에서 Gemini 유료 키를 다시 넣어 주세요.', 'no'], denied: ['이 API 키로는 만들 수 없습니다', '그 회사 사이트에서 결제 설정과 키의 권한을 확인해 주세요.', 'no'],
  model: ['만드는 모델을 찾을 수 없습니다', '모델이 없어졌거나 이름이 바뀌었을 수 있습니다.', 'no'], request: ['요청을 받지 않았습니다', '주문 글을 줄이거나 바꿔 다시 만들어 주세요.', 'no'],
  busy: ['그 회사의 서버에 문제가 생겼습니다', again, 'maybe'], late: ['너무 오래 걸려 기다리기를 멈췄습니다', again, 'maybe'], offline: ['연결이 끊겨 결과를 받지 못했습니다', '인터넷 연결을 확인하고 다시 만들어 주세요.', 'maybe'],
};
/** 이 까닭이면 남은 것도 똑같이 실패한다. 더 보내지 않는다 */
const ALL: readonly Why[] = ['minute', 'day', 'month', 'money', 'key', 'denied', 'model'];
const failure = (kind: Why): Failure => { const [message, next, paid] = WHY[kind]; return {message, next, paid}; };
/** 번호를 받은 작업은 그 회사가 만들고 있거나 이미 만들었다. 받지 못한 까닭이 무엇이든 번호를 남기고, 요금이 나가지 않았다고 하지 않는다 */
function waitingFor(e: Trouble): Failure {
  if (e instanceof Unreceived) return {message: e.why === 'big' ? `만든 파일이 ${MAKE_LIMITS.file}MB보다 커서 받지 않았습니다` : '만든 파일이 모르는 주소에 있어 받지 않았습니다', next: '이어서 받아도 같으면 닫고 새로 만들 수 있습니다. 새로 만들면 요금이 또 나갑니다.', paid: 'yes'};
  if (['key', 'denied', 'model'].includes(e.kind)) return {message: '지금 API 키로는 시킨 작업을 찾을 수 없습니다', next: '작업을 시킨 키를 설정에 다시 넣고 이어서 받아 주세요.', paid: 'maybe'};
  return {message: WHY[e.kind][0], next: '잠시 뒤 이어서 받아 주세요. 이어서 받는 데는 추가 요금이 없습니다.', paid: 'maybe'};
}
const LOST: Failure = {message: '결과를 받기 전에 작업실이 꺼졌습니다', next: '다시 만들 수 있습니다. 앞의 것은 요금이 나갔을 수 있습니다.', paid: 'maybe'};

/* ───────── 화면이 읽는 것 ───────── */

/** 끝난 것과 닫은 것은 뺀다. 파일은 고치지 않고, 꺼졌던 작업은 지금 상태로 바꿔 보인다 */
export function makesOf(project: string) {
  return readPart(project, 'makes').makes.filter((m) => m.state !== 'done' && !m.hidden).map((m) => {
    const running = live.has(keyFor(project, m.id)), lost = m.state === 'asked' && !running;
    return {id: m.id, scene: m.scene, kind: m.kind, at: m.at, seconds: m.seconds, state: lost ? ('failed' as const) : m.state, error: lost ? LOST : m.error, /** 시켜 두고 아직 받지 않았다. 이어서 받을 수 있다 */ waiting: m.state === 'working' && !running};
  });
}
const change = (project: string, id: string, next: Partial<Make>) => { editPart(project, 'makes', ({makes}) => ({makes: makes.map((m) => (m.id === id ? {...m, ...next} : m))})); tell(project); };
/** 알림을 닫는다. 기다리는 작업을 닫으면 더 묻지 않는다. 이미 시킨 것이라 요금은 나갔을 수 있고, 번호는 파일에 남는다 */
export const hideMake = (project: string, id: string) => {
  editPart(project, 'makes', ({makes}) => ({makes: makes.map((m) => (m.id === id && !live.has(keyFor(project, id)) ? {...m, hidden: true} : m))}));
};

/* ───────── 시키기 ───────── */

export type Ready = {scene: string; kind: Kind; prompt: string; seconds: number | null; side: Side};
/** 보내기 전에 모두 검사한다. 하나라도 안 되면 아무것도 보내지 않는다 */
export function readyMakes(project: string, asks: {scene: string; kind: Kind}[]): Ready[] {
  const {scenes} = readPart(project, 'scenes'), {makes} = readPart(project, 'makes');
  if (!keyOf('gemini_paid')) throw new AppError('not_ready', 'Gemini 유료 API 키가 없습니다', '설정의 AI에서 키를 넣거나, 주문 글을 복사해 Gemini 앱에서 만들어 주세요.');
  if (new Set(asks.map((a) => `${a.scene} ${a.kind}`)).size !== asks.length) throw new AppError('bad_input', '같은 장면이 두 번 들어 있습니다', '화면을 새로 고쳐 주세요.');
  return asks.map(({scene, kind}) => {
    const about = aboutScene(project, scene), {text} = orderText(kind, about), row = scenes.find((s) => s.id === scene)!, block = blockOf(row, text, castOf(readProject(project), scenes));
    if (block) throw new AppError('bad_input', block.title, block.why);
    if (makes.some((m) => m.scene === scene && m.kind === kind && (live.has(keyFor(project, m.id)) || (m.state === 'working' && !m.hidden)))) throw new AppError('busy', `이 장면의 ${withJosa(KIND[kind], ['을', '를'])} 이미 만들고 있습니다`, '끝난 뒤에 다시 만들어 주세요. 멈춘 작업이면 이어서 받거나 닫을 수 있습니다.');
    return {scene, kind, prompt: text, seconds: kind === 'clip' ? clipSeconds(about.seconds) : null, side: about.side};
  });
}

/** 금액을 확인한 뒤에 부른다. 바로 돌아오고 뒤에서 만든다 */
export function startMakes(project: string, list: Ready[]) {
  if (isClosing()) throw CLOSING;
  for (const {kind} of list) assertPaid(MAKE[kind]);
  const rows: Make[] = [];
  editPart(project, 'makes', ({makes}) => {
    const next = nextId('k', makes);
    rows.push(...list.map(({scene, kind, prompt, seconds}): Make => ({id: next(), scene, kind, model: MAKE[kind].model, prompt, seconds, state: 'asked', remote: null, media: null, error: null, hidden: false, at: new Date().toISOString()})));
    // 다시 만드는 장면의 앞선 실패는 닫는다. 앱이 꺼져 답을 받지 못한 것도 실패다
    return {makes: [...makes.map((m) => ((m.state === 'failed' || (m.state === 'asked' && !live.has(keyFor(project, m.id)))) && list.some((l) => l.scene === m.scene && l.kind === m.kind) ? {...m, hidden: true} : m)), ...rows]};
  });
  return run(project, rows, new Map(rows.map((r, i) => [r.id, list[i]!.side])));
}
/** 앱을 끄거나 멈춘 사이에 이미 시켜 둔 것을 받는다. 새로 시키지 않으므로 요금이 더 나가지 않는다 */
export function resumeMakes(project: string) {
  if (isClosing()) throw CLOSING;
  if (!keyOf('gemini_paid')) throw new AppError('not_ready', 'Gemini 유료 API 키가 없습니다', '작업을 시킨 키를 설정에 다시 넣어 주세요.');
  return run(project, readPart(project, 'makes').makes.filter((m) => m.state === 'working' && !m.hidden && !live.has(keyFor(project, m.id))), new Map());
}
/** 더 보내지 않고 기다리기를 멈춘다. 이미 시킨 영상은 번호가 남아 나중에 받을 수 있다 */
export function stopMakes(project: string) {
  const mine = keyFor(project, '');
  for (const [key, stop] of live) if (key.startsWith(mine)) stop.abort();
}

/** 계정을 지우기 전에. 이 사람이 시킨 것을 모두 멈춘다 */
export function stopMyMakes() { for (const [key, stop] of live) if (key.startsWith(own(''))) stop.abort(); }

/** 서버를 끄기 전에 부른다. 이미 보낸 것은 결과나 작업 번호를 받을 때까지 기다리고, 나머지는 멈춘다. 번호를 받은 것은 다시 켠 뒤에 이어서 받는다 */
export async function closeMakes(seconds: number) {
  const until = Date.now() + seconds * 1000;
  while (sent.size && Date.now() < until) await wait(100);
  for (const stop of live.values()) stop.abort();
  for (let i = 0; i < 30 && live.size; i++) await wait(100);
}

function run(project: string, rows: Make[], sides: Map<string, Side>): Promise<void> {
  if (!rows.length) return Promise.resolve();
  const stop = new AbortController(), queue = [...rows];
  let over: Why | null = null;
  for (const r of rows) live.set(keyFor(project, r.id), stop);
  const worker = async () => {
    for (let m = queue.shift(); m; m = queue.shift()) {
      try {
        if (over && !m.remote) change(project, m.id, {state: 'failed', error: {...failure(over), paid: 'no'}});
        else if (isClosing() && !m.remote) change(project, m.id, {state: 'failed', error: {message: '서버가 다시 시작되어 보내지 않았습니다', next: '요금은 나가지 않았습니다. 다시 만들어 주세요.', paid: 'no'}});
        else if (stop.signal.aborted && !m.remote) change(project, m.id, {state: 'failed', hidden: true, error: {message: '보내기 전에 중지했습니다', next: '요금은 나가지 않았습니다.', paid: 'no'}});
        else if (!stop.signal.aborted) { over = (await one(project, m, sides.get(m.id) ?? 'landscape', stop.signal)) ?? over; }
      } catch (e) {
        // 기록할 수 없는 것(폴더가 없어짐, 디스크가 가득 참)이다. 다른 작업은 이어 간다
        console.error(`만들기: ${(e as Error).name}`);
      } finally {
        live.delete(keyFor(project, m.id));
        sent.delete(keyFor(project, m.id));
        tell(project);
      }
    }
  };
  tell(project);
  return whileWriting(project, async () => { await Promise.all(Array.from({length: Math.min(MAKE_LIMITS.together, rows.length)}, worker)); }).finally(() => tell(project));
}

/** 하나를 만든다. 남은 것도 똑같이 실패할 까닭이면 돌려준다. 돈이 나갔을 수 있는 것은 보내기 전에 "금액 모름"으로 적고, 결과를 알면 같은 번호로 고쳐 적는다. 그래서 몇 번을 이어 받아도 한 번만 센다 */
async function one(project: string, m: Make, side: Side, signal: AbortSignal): Promise<Why | null> {
  const key = keyOf('gemini_paid'), started = Date.now(), {model} = MAKE[m.kind];
  const count = (ok: boolean, more: {count?: number; tokens?: MadeTokens | null; usd?: number} = {}) => record({project, tool: 'gemini_paid', task: m.kind, role: '자료', ok, count: more.count ?? 1, took: (Date.now() - started) / 1000, ref: m.id, ...(more.tokens && {models: {[model]: {input: more.tokens.input, output: more.tokens.text + more.tokens.made, cache_read: 0, cache_write: 0}}}), ...(more.usd !== undefined && {est_usd: more.usd})});
  /** 만들어진 것의 금액. 적지 못해도 받은 것을 잃지 않는다. 그때는 "금액 모름"으로 남는다 */
  const spent = (tokens: MadeTokens | null) => { try { count(true, {tokens, usd: tokens ? usdOfMade(m.kind, tokens) : usdToMake(m.kind, m.seconds ?? undefined)}); } catch (e) { console.error(`사용량: ${(e as Error).name}`); } };
  let made: Made | null, {remote} = m;
  if (!key) { change(project, m.id, remote ? {error: waitingFor(new Trouble('key'))} : {state: 'failed', error: failure('key')}); return remote ? null : 'key'; }
  if (!remote) { sent.add(keyFor(project, m.id)); count(false); }
  for (let waits = 0; ; ) {
    try {
      if (m.kind === 'image') made = await makeImage({prompt: m.prompt, side, key, signal});
      else {
        // 번호를 파일에 적지 못해도 기다리던 것은 이어서 받는다
        remote ??= await askClip({prompt: m.prompt, side, seconds: m.seconds!, key, signal}, (id) => { remote = id; sent.delete(keyFor(project, m.id)); try { change(project, m.id, {state: 'working', remote: id}); } catch (e) { console.error(`작업 번호: ${(e as Error).name}`); } });
        made = await takeClip(remote, key, signal);
      }
      break;
    } catch (e) {
      // 멈췄거나 앱이 꺼진다. 번호가 있으면 그대로 두어 나중에 받는다
      if (signal.aborted) { if (!remote) change(project, m.id, {state: 'failed', error: {message: '결과를 받기 전에 중지했습니다', next: '이미 보낸 요청이라 요금이 나갔을 수 있습니다.', paid: 'maybe'}}); return null; }
      if (!(e instanceof Trouble)) throw e;
      if (e.kind === 'minute' && !remote && waits++ < 2 && (e.wait ?? 30) <= 70) { await pause.wait(((e.wait ?? 30) + 1) * 1000, signal).catch(() => {}); if (!signal.aborted) continue; }
      console.error(`${NAME.gemini_paid} ${m.kind}: ${e.kind}`);
      if (remote && !(e instanceof Ended)) {
        if (e instanceof Unreceived) spent(e.made);
        change(project, m.id, {state: 'working', remote, error: waitingFor(e)});
        return null;
      }
      const error = failure(e.kind);
      if (remote && error.paid === 'no') error.paid = 'maybe';
      if (error.paid === 'no') count(false, {count: 0});
      change(project, m.id, {state: 'failed', remote, error});
      return ALL.includes(e.kind) ? e.kind : null;
    }
  }
  // 아직 만들고 있다. 번호가 남아 있어 다음에 다시 묻는다
  if (!made) { change(project, m.id, {state: 'working', remote, error: null}); return null; }
  spent(made.tokens);
  try {
    const media = await save(project, m, made.bytes);
    change(project, m.id, {state: 'done', remote, media, error: null});
  } catch (e) {
    // 열 수 없는 파일은 다시 받아도 같다. 저장하지 못한 것은 번호가 있으면 다시 받는다
    const full = isFull(e), broken = !full && e instanceof AppError && e.code === 'bad_file', again = remote !== null && !broken;
    change(project, m.id, {state: again ? 'working' : 'failed', remote, error: {message: broken ? '받은 파일을 열 수 없습니다' : full ? '저장할 공간이 부족해 만든 것을 저장하지 못했습니다' : '만든 것을 저장하지 못했습니다', next: again ? `${full ? '공간을 비우고 ' : ''}이어서 받아 주세요. 이어서 받는 데는 추가 요금이 없습니다.` : '다시 만들면 요금이 또 나갑니다.', paid: 'yes'}});
    if (!(e instanceof AppError) && !full) throw e;
  }
  return null;
}
async function save(project: string, m: Make, bytes: Buffer): Promise<string> {
  const dir = path.join(projectDir(project), 'assets'), part = path.join(dir, `${randomBytes(8).toString('hex')}.part`), {name} = MAKE[m.kind];
  fs.mkdirSync(dir, {recursive: true});
  try {
    fs.writeFileSync(part, bytes);
    return (await keepFile(project, part, {title: '', allowed: true, credit: '', page_url: null, ai: () => ({tool: name, model: m.model, prompt: m.prompt, /** 만드는 사이에 대본을 새로 썼으면 이 장면은 없어졌다 */ scene: readPart(project, 'makes').makes.find((x) => x.id === m.id)?.scene ?? null, made: new Date().toISOString().slice(0, 10), label: true})})).id;
  } finally {
    fs.rmSync(part, {force: true});
  }
}
