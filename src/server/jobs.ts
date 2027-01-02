import {VERSION, type Job, type JobKind, type JobOptions} from '../schema.ts';
import {account, inAccount, own, type Account} from './account.ts';
import {AppError, FULL, isFull, listProjects, readJob, writeJob} from './files.ts';
import {inHeavy} from './heavy.ts';
import {spendTurn} from './limits.ts';
import {count} from './stats.ts';

/** 오래 걸리는 일은 한 사람에게 하나만 돈다. 이 PC에서 혼자 켜면 전체에서 하나다. 여러 사람의 무거운 일이 겹치지 않게 세우는 줄은 heavy.ts에 있다 */

export type Work = {
  project: string;
  options: JobOptions;
  /** 멈추기를 누르면 끊긴다. 바깥 요청과 프로그램에 넘겨 함께 끝낸다 */
  signal: AbortSignal;
  step(name: string, done?: number, total?: number): void;
  log(text: string): void;
  /** 차례를 기다리는 동안 앞에 있는 사람의 수. 차례가 오면 null */
  wait(ahead: number | null): void;
  /** 여기서 멈추면 다음에는 이 일부터 한다 */
  resume(kind: JobKind, options: JobOptions): void;
};
export type Runner = (work: Work) => Promise<void>;

/** 사람마다 지금 도는 일 */
const current = new Map<string, {project: string; job: Job; stop: AbortController; end: Promise<void>}>();
const mine = () => current.get(account().id);

/* ───────── 알림 ───────── */

/** 지금 도는 일과, 지난 알림 뒤에 바뀐 영상의 번호 */
export type News = {job: (Job & {project: string}) | null; changed: string[]};
/** 사람마다 하나. 듣는 화면도, 모아 둔 번호도, 쉬는 시간도 따로라 남의 것이 섞일 자리가 없다 */
type Board = {listeners: Set<(news: News) => void>; changed: Set<string>; resting: NodeJS.Timeout | null; late: boolean};
const boards = new Map<string, Board>();
const boardOf = ({id}: Account) => { let b = boards.get(id); if (!b) boards.set(id, b = {listeners: new Set(), changed: new Set(), resting: null, late: false}); return b; };

/** 1초 뒤에 모아 보내는 것은 누구의 요청에서 불렸는지 알 수 없다. 그래서 받을 사람을 직접 적는다 */
export function news(who: Account): News {
  const now = current.get(who.id);
  return {job: now ? {...now.job, project: now.project} : null, changed: [...boardOf(who).changed]};
}

/** 바뀐 것을 그 사람에게 알린다. 1초에 한 번까지만 보내고, 그 사이에 바뀐 것은 모아서 보낸다 */
export function tell(project: string, who: Account = account()) {
  const b = boardOf(who);
  b.changed.add(project);
  if (b.resting) return void (b.late = true);
  for (const listener of b.listeners) listener(news(who));
  b.changed.clear();
  b.resting = setTimeout(() => {
    b.resting = null;
    if (b.late) tell(project, who);
    else if (!b.listeners.size) boards.delete(who.id);
  }, 1000);
  b.resting.unref();
  b.late = false;
}
export function listen(who: Account, listener: (news: News) => void) {
  const {listeners} = boardOf(who);
  listeners.add(listener);
  return () => void listeners.delete(listener);
}

/* ───────── 켜기와 멈추기 ───────── */

/** 서버가 꺼지는 중이다. 새 일을 받지 않고, 멈춘 일은 "중단됨"으로 적어 이어서 할 수 있게 한다 */
let closing = false;
export const isClosing = () => closing;
export const CLOSING = new AppError('busy', '서버를 다시 시작하는 중입니다', '1분쯤 뒤에 다시 시도해 주세요.');
export async function closeJobs() {
  closing = true;
  const all = [...current.values()];
  for (const {stop} of all) stop.abort();
  await Promise.all(all.map(({end}) => end));
}

/**
 * 일 밖에서 폴더에 파일을 쓰는 중인 영상과 그 수. 받거나 바꾸기를 기다렸다가 쓰는 일은 모두 whileWriting으로 감싼다.
 * 그 사이에 폴더를 옮기면 앞의 자리에 껍데기가 생겨 되돌릴 수 없다
 */
const writing = new Map<string, number>();
export async function whileWriting<T>(project: string, work: () => Promise<T>): Promise<T> {
  const key = own(project);
  writing.set(key, (writing.get(key) ?? 0) + 1);
  try {
    return await work();
  } finally {
    const left = writing.get(key)! - 1;
    if (left) writing.set(key, left); else writing.delete(key);
  }
}
export const isWriting = () => writing.size > 0;
const hasJob = (project: string) => mine()?.project === project;
/** 작업이 돌거나 파일을 쓰는 중인 영상인가 */
export const isBusy = (project: string) => hasJob(project) || writing.has(own(project));
export function assertNoJob(project: string) {
  if (hasJob(project)) throw busy();
}
/** 폴더를 옮기거나 통째로 바꾸기 전에 부른다 */
export function assertIdle(project: string) {
  if (isBusy(project)) throw busy();
}
export const busy = () => new AppError('busy', '이 영상의 작업이 진행 중입니다', '작업이 끝나거나 중지한 뒤 다시 시도해 주세요.');

export function startJob(project: string, kind: JobKind, run: Runner, options: JobOptions = {}) {
  if (closing) throw CLOSING;
  const who = account();
  if (current.has(who.id)) throw new AppError('busy', '다른 작업이 진행 중입니다', '지금 작업이 끝나면 할 수 있습니다.');
  const at = () => new Date().toISOString(), stop = new AbortController();
  const job: Job = {v: VERSION, kind, state: 'running', step: '', done: 0, total: 0, log: [], started: at(), updated: at(), resets_at: null, ahead: null, resume: {kind, options}, error: null};
  // 숨은 화면의 알림이나 앞사람의 일이 끝날 때에도 불린다. 누가 불렀든 이 일의 주인에게 적는다
  const save = () => {
    job.updated = at();
    inAccount(who, () => writeJob(project, job));
    tell(project, who);
  };
  writeJob(project, job);
  const work: Work = {
    project, options, signal: stop.signal,
    step(name, done = 0, total = 0) { Object.assign(job, {step: name, done, total}); save(); },
    resume(next, rest) { job.resume = {kind: next, options: rest}; save(); },
    wait(ahead) { job.ahead = ahead; save(); },
    log(text) { job.log = [...job.log, {at: at(), text}].slice(-50); save(); },
  };
  const finish = (change: Partial<Job>) => {
    Object.assign(job, {ahead: null}, change);
    current.delete(who.id);
    save();
    if (change.state === 'failed') count(`failed.${kind}`);
  };
  const end = Promise.resolve().then(() => run(work)).then(
    () => finish({state: stop.signal.aborted ? (closing ? 'interrupted' : 'canceled') : 'done'}),
    (e: unknown) => {
      if (stop.signal.aborted) return finish({state: closing ? 'interrupted' : 'canceled'});
      if (isFull(e)) return finish({state: 'failed', error: FULL.body});
      if (e instanceof AppError && e.code === 'resting') return finish({state: 'interrupted', error: e.body});
      if (e instanceof AppError) return finish({state: e.code === 'claude_limit' || e.code === 'ai_limit' ? 'limited' : 'failed', error: e.body, resets_at: e.resetsAt});
      console.error(e);
      finish({state: 'failed', error: {code: 'broken', message: '작업 중에 오류가 났습니다', next: '끝난 부분은 저장되어 있습니다. 다시 시작해 주세요.'}});
    },
    // 도는 사이에 폴더가 없어지면 마지막 기록을 쓸 수 없다
  ).catch((e: unknown) => console.error(e));
  current.set(who.id, {project, job, stop, end});
  tell(project, who);
}

/** 계정을 지우기 전에. 이 사람의 작업을 멈추고, 파일에 쓰던 것이 끝나기를 기다린다 */
export async function stopMine() { const now = mine(); now?.stop.abort(); await now?.end; }
export const isMineWriting = () => [...writing.keys()].some((key) => key.startsWith(own('')));
export async function stopJob(project: string) {
  const now = mine();
  if (now?.project !== project) return;
  now.stop.abort();
  await now.end;
}

/** 작업 안의 무거운 일. 앞사람이 있으면 기다리며 몇 명 남았는지 알린다. 기다리다 멈추면 줄에서 빠진다 */
export const heavyPart = <T>(work: Work, task: string, run: () => Promise<T>, /** 하루 횟수를 센다. 한 작업에서 두 번째로 줄에 설 때는 세지 않는다 */ spend = true): Promise<T> => {
  let waited = false;
  return inHeavy(() => { if (waited) work.wait(null); if (spend) spendTurn(task, work.project); return run(); }, {signal: work.signal, onWait: (n) => {
    if (!waited) work.log('앞사람의 작업이 끝나면 저절로 시작합니다');
    waited = true;
    work.wait(n);
  }});
};

/** 서버를 켤 때 사람마다 한 번. 꺼질 때 돌던 일을 "중단됨"으로 바꾼다. 저절로 다시 시작하지 않는다 */
export function markInterrupted() {
  for (const id of listProjects()) {
    try {
      const job = readJob(id);
      if (job?.state === 'running') writeJob(id, {...job, state: 'interrupted', updated: new Date().toISOString()});
    } catch (e) {
      console.error(e); // 읽을 수 없는 영상 하나 때문에 서버가 켜지지 않으면 안 된다
    }
  }
}
