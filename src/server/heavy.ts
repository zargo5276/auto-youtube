import {AsyncLocalStorage} from 'node:async_hooks';
import {setTimeout as wait} from 'node:timers/promises';
import {account, SERVER_MODE} from './account.ts';
import {AppError} from './files.ts';

/**
 * 무거운 일(기본 목소리로 읽기, 영상 만들기, 올린 영상 바꾸기와 재기)은 서버 전체에서 하나만 돈다. 나머지는 온 차례대로 기다린다 (docs/36 4-5).
 * 이 PC에서 혼자 켰을 때는 줄을 세우지 않는다. 한 번에 한 작업만 하므로 전과 같다.
 */

type Turn = {who: string; signal?: AbortSignal; go: () => void; told: () => void};
const line: Turn[] = [];
let now: {who: string; signal?: AbortSignal} | null = null;
const inside = new AsyncLocalStorage<true>();

/** 영상 만들기가 빈 메모리를 미리 볼 때, 앞의 일이 쓰는 메모리 때문에 거절하지 않게 한다 */
export const isHeavyBusy = () => now !== null;
/** 나보다 앞에 있는 사람의 수. 누구인지는 알리지 않는다 */
const ahead = (turn: Turn) => new Set([now?.who ?? null, ...line.slice(0, line.indexOf(turn)).map((t) => t.who)].filter((who) => who !== null && who !== turn.who)).size;
function next() {
  const turn = line.shift();
  now = turn ? {who: turn.who, signal: turn.signal} : null;
  turn?.go();
  for (const t of line) t.told();
}

/** 그만둔 일은 곧 끝나므로 막지 않는다. 다시 시킨 것은 줄에서 그 끝을 기다린다 */
const held = (who: string) => (now?.who === who && !now.signal?.aborted) || line.some((t) => t.who === who);
const twice = () => new AppError('busy', '앞서 시작한 작업이 진행 중입니다', '그 작업이 끝나거나 중지한 뒤 다시 시도해 주세요.');
/** 검사에서 바꾸는 자리. 거절하기 전에 기다리는 밀리초 */
export const patience = {again: 500};
/** 취소하고 바로 다시 시키면 취소한 것이 서버에 조금 늦게 닿는다. 잠깐 기다려 보고 그래도 있으면 거절한다 */
export async function whenLetGo(isHeld: () => boolean, no: () => Error) { for (const end = Date.now() + patience.again; isHeld(); await wait(25)) if (Date.now() >= end) throw no(); }
/** 이 사람의 무거운 일이 이미 있으면 거절하는 확인. 큰 파일을 다 받은 뒤에 거절하지 않게 받기 전이나 받는 첫머리에 부른다. 누구인지는 만들 때 정한다 */
export function heavyGuard(): () => Promise<void> {
  if (!SERVER_MODE) return async () => {};
  const who = account().id;
  return () => whenLetGo(() => held(who), twice);
}

export type HeavyOptions = {
  signal?: AbortSignal;
  /** 기다리는 동안 앞에 있는 사람의 수가 바뀔 때마다 부른다 */
  onWait?: (ahead: number) => void;
  /** 이 사람의 무거운 일이 이미 있으면 기다리지 않고 거절한다. 혼자 줄을 채우지 못하게 한다. 이미 시작한 작업과 돈을 낸 것의 저장에는 쓰지 않는다 */
  once?: boolean;
};
/** 차례가 오면 work를 한다. 무거운 일 안에서 또 부르면 이미 차례이므로 바로 한다 */
export async function inHeavy<T>(work: () => Promise<T>, {signal, onWait, once}: HeavyOptions = {}): Promise<T> {
  if (!SERVER_MODE || inside.getStore()) return work();
  signal?.throwIfAborted();
  const who = account().id;
  // 함께 기다리던 둘이 같은 때에 지나가지 않게, 지나가기 바로 앞에서 다시 본다
  while (once && held(who)) await whenLetGo(() => held(who), twice);
  signal?.throwIfAborted();
  if (now === null) now = {who, signal};
  else await new Promise<void>((go, stop) => {
    let last = -1;
    // 앞사람의 일이 끝나며 부르므로, 기다리는 사람의 것으로 되돌려 부른다
    const tell = AsyncLocalStorage.bind((n: number) => onWait?.(n));
    const leave = () => { line.splice(line.indexOf(turn), 1); stop(signal!.reason as Error); for (const t of line) t.told(); };
    const turn: Turn = {
      who, signal, go: () => { signal?.removeEventListener('abort', leave); go(); },
      told: () => { const n = ahead(turn); if (n !== last) try { tell(last = n); } catch (e) { console.error(e); } },
    };
    line.push(turn);
    signal?.addEventListener('abort', leave, {once: true});
    turn.told();
  });
  try { return await inside.run(true, work); } finally { next(); }
}
