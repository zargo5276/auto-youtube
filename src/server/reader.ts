import {fork, type ChildProcess} from 'node:child_process';
import os from 'node:os';
import path from 'node:path';
import {SERVER_MODE} from './account.ts';
import {quietEnv} from './env.ts';
import {AppError} from './files.ts';
import {freeMemory} from './memory.ts';
import type {FromChild, ToRead} from './reader-child.ts';

/**
 * 기본 목소리로 읽는 일꾼을 켜고 끈다. 음성 모델은 올려 두기만 해도 수백 MB를 쓰는데, 부품에는 내리는 길이 없다. 그래서 따로 켠 프로그램에 올리고 한동안 쓰지 않으면 끈다.
 * 메모리가 모자라 일꾼이 꺼져도 서버는 그대로 있다.
 */
const MB = 1024 * 1024;
/** 검사에서 바꾸는 자리 */
export const limits = {
  /** 이만큼 쓰지 않으면 끈다(초) */ idle: 60,
  /** 한 문장을 기다리는 한계(초). 글자마다 letter초를 더한다. 느린 서버에서도 넉넉하게 둔다. 답하지 않는 일꾼 하나가 모든 사람의 무거운 일을 막지 않게 한다 */ answer: 120, letter: 2,
  /** 새로 켠 일꾼의 첫 문장에 더하는 초. 모델을 올리는 시간이다 */ load: 240,
  /** 중지를 눌렀는데 이만큼 답이 없으면 끈다(초) */ stop: 5,
  /** 새로 켤 때 있어야 하는 빈 메모리. 일꾼이 가장 많이 쓴 양에 여유를 더했다 (docs/34 8장) */ memory: 420 * MB, free: () => freeMemory(),
  file: path.join(import.meta.dirname, 'reader-child.ts'),
};
type Heard = {samples: Float32Array; sampleRate: number};
let child: ChildProcess | null = null, /** 끄기 시작한 일꾼. 메모리를 돌려줄 때까지다 */ leaving: Promise<void> | null = null, /** 한 번이라도 답한 일꾼 */ proven: ChildProcess | null = null, resting: NodeJS.Timeout | null = null, count = 0;
const waiting = new Map<number, {done: (h: Heard) => void; fail: (e: Error) => void}>();
export const isReading = () => child !== null || leaving !== null;

const died = () => new AppError('broken', '음성을 만드는 프로그램이 멈췄습니다', SERVER_MODE ? '서버의 메모리가 모자랐을 수 있습니다. 1분쯤 뒤에 다시 시작해 주세요. 계속되면 설정에 음성 서비스의 API 키를 넣고 내 목소리로 더빙해 주세요.' : '다시 시작해 주세요. 계속되면 쓰지 않는 프로그램을 닫아 주세요.');
/** 서버에서만 본다. 모자란 채로 올리면 서버까지 꺼진다. 이 PC는 모자라면 디스크를 빌려 써서 느려질 뿐이다 */
export function assertRoomToRead() {
  if (!SERVER_MODE || isReading()) return;
  const free = limits.free(), mb = (n: number) => `${Math.floor(n / MB)}MB`;
  if (free < limits.memory) throw new AppError('not_ready', `서버의 메모리가 부족해 기본 목소리로 읽을 수 없습니다. 지금 ${mb(free)}, 필요한 양 ${mb(limits.memory)}`, '1분쯤 뒤에 다시 시도해 주세요. 계속되면 설정에 음성 서비스의 API 키를 넣고 내 목소리로 더빙해 주세요. 그러면 서버의 메모리를 쓰지 않습니다.');
}

function open(): ChildProcess {
  assertRoomToRead();
  const made = fork(limits.file, [], {env: quietEnv(), serialization: 'advanced', execArgv: [], stdio: ['ignore', 'ignore', 'inherit', 'ipc'], windowsHide: true});
  // 읽는 일이 코어를 모두 쓰는 동안에도 다른 화면이 먼저 답한다
  try { os.setPriority(made.pid!, os.constants.priority.PRIORITY_BELOW_NORMAL); } catch { /* 막힌 곳에서도 읽기는 된다 */ }
  const gone = () => {
    if (child !== made) return;
    child = null;
    for (const {fail} of waiting.values()) fail(died());
    waiting.clear();
  };
  made.on('message', (m: FromChild) => { proven = made; const turn = waiting.get(m.id); waiting.delete(m.id); if (!turn) return; if ('error' in m) turn.fail(new Error(`음성 모델: ${m.error}`)); else turn.done(m); });
  made.once('exit', gone);
  made.once('error', (e) => { console.error(e); gone(); });
  return (child = made);
}
/** 일꾼을 끄고 메모리를 돌려줄 때까지 기다린다. 읽던 것이 있으면 실패한다 */
export async function closeReader() {
  if (resting) clearTimeout(resting);
  resting = null;
  const now = child;
  if (now) {
    // 끄기 시작하면 아무도 쓰지 않는다. 다음 문장은 끝난 뒤에 새로 켠다
    child = null;
    for (const {fail} of waiting.values()) fail(died());
    waiting.clear();
    if (now.exitCode === null && now.signalCode === null) {
      let late: NodeJS.Timeout;
      const ended = Promise.race([new Promise<void>((done) => { now.ref(); now.once('exit', () => done()); now.kill('SIGKILL'); }), new Promise<void>((done) => { late = setTimeout(done, 10_000); })]).then(() => { clearTimeout(late); if (leaving === ended) leaving = null; });
      leaving = ended;
    }
  }
  await leaving;
}
/** 메모리가 많이 드는 일을 시작하기 전에. 쉬고 있는 일꾼을 끄고 기다린다. 지금 읽고 있으면 그대로 둔다 */
export const restReader = async () => { if (!waiting.size) await closeReader(); };

/** 한 번에 하나씩 부른다(voice.ts의 inTurn). signal이 끊기면 읽기를 멈추게 하고, 일꾼은 다음 문장을 위해 남긴다 */
export async function hear(job: Omit<ToRead, 'id'>, signal?: AbortSignal): Promise<Heard> {
  if (resting) clearTimeout(resting);
  resting = null;
  while (leaving) await leaving;
  signal?.throwIfAborted();
  const now = child ?? open(), id = ++count;
  let late: NodeJS.Timeout;
  /** 이만큼 지나도 답이 없으면 일꾼을 끈다. 기다리던 문장은 오류로 끝난다 */
  const within = (seconds: number) => { clearTimeout(late); late = setTimeout(() => { console.error('음성 일꾼이 답하지 않아 껐습니다'); void closeReader(); }, seconds * 1000); };
  const stop = () => { if (now.connected) now.send({stop: id}, () => {}); within(limits.stop); };
  within(limits.answer + limits.letter * job.text.length + (proven === now ? 0 : limits.load));
  // 읽는 동안에는 이 프로그램이 먼저 끝나지 않게 하고, 쉬는 동안에는 일꾼 때문에 끝나지 못하는 일이 없게 한다
  now.ref(); now.channel?.ref();
  signal?.addEventListener('abort', stop, {once: true});
  try {
    return await new Promise<Heard>((done, fail) => { waiting.set(id, {done, fail}); now.send({...job, id}, (e) => { if (e && waiting.delete(id)) fail(died()); }); });
  } finally {
    clearTimeout(late!);
    signal?.removeEventListener('abort', stop);
    now.unref(); now.channel?.unref();
    if (child === now) { if (resting) clearTimeout(resting); resting = setTimeout(() => void closeReader(), limits.idle * 1000); resting.unref(); }
  }
}
/** 일꾼을 켜는 자리. 검사에서 가짜로 바꾼다 */
export const reader = {hear};
