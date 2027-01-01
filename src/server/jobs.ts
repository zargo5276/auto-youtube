import {VERSION, type Job, type JobKind, type JobOptions} from '../schema.ts';
import {AppError, FULL, isFull, listProjects, readJob, writeJob} from './files.ts';

/** 오래 걸리는 일은 서버 전체에서 하나만 돈다 */

export type Work = {
  project: string;
  options: JobOptions;
  /** 멈추기를 누르면 끊긴다. 바깥 요청과 프로그램에 넘겨 함께 끝낸다 */
  signal: AbortSignal;
  step(name: string, done?: number, total?: number): void;
  log(text: string): void;
  /** 여기서 멈추면 다음에는 이 일부터 한다 */
  resume(kind: JobKind, options: JobOptions): void;
};
export type Runner = (work: Work) => Promise<void>;

let current: {project: string; job: Job; stop: AbortController; end: Promise<void>} | null = null;

/* ───────── 알림 ───────── */

/** 지금 도는 일과, 지난 알림 뒤에 바뀐 영상의 번호 */
export type News = {job: (Job & {project: string}) | null; changed: string[]};
const listeners = new Set<(news: News) => void>();
const changed = new Set<string>();
let resting: NodeJS.Timeout | null = null, late = false;

export const news = (): News => ({job: current && {...current.job, project: current.project}, changed: [...changed]});

/** 바뀐 것을 알린다. 1초에 한 번까지만 보내고, 그 사이에 바뀐 것은 모아서 보낸다 */
export function tell(project: string) {
  changed.add(project);
  if (resting) return void (late = true);
  for (const listener of listeners) listener(news());
  changed.clear();
  resting = setTimeout(() => {
    resting = null;
    if (late) tell(project);
  }, 1000);
  resting.unref();
  late = false;
}
export function listen(listener: (news: News) => void) {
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
  current?.stop.abort();
  await current?.end;
}

/** 일 밖에서 폴더에 파일을 쓰는 중인 영상과 그 수 */
const writing = new Map<string, number>();
export async function whileWriting<T>(project: string, work: () => Promise<T>): Promise<T> {
  writing.set(project, (writing.get(project) ?? 0) + 1);
  try {
    return await work();
  } finally {
    writing.set(project, writing.get(project)! - 1);
  }
}
export const isWriting = () => [...writing.values()].some((n) => n > 0);
export function assertNoJob(project: string) {
  if (current?.project === project) throw busy();
}
/** 폴더를 옮기거나 통째로 바꾸기 전에 부른다 */
export function assertIdle(project: string) {
  assertNoJob(project);
  if (writing.get(project)) throw busy();
}
export const busy = () => new AppError('busy', '이 영상의 작업이 진행 중입니다', '작업이 끝나거나 중지한 뒤 다시 시도해 주세요.');

export function startJob(project: string, kind: JobKind, run: Runner, options: JobOptions = {}) {
  if (closing) throw CLOSING;
  if (current) throw new AppError('busy', '다른 작업이 진행 중입니다', '지금 작업이 끝나면 할 수 있습니다.');
  const at = () => new Date().toISOString(), stop = new AbortController();
  const job: Job = {v: VERSION, kind, state: 'running', step: '', done: 0, total: 0, log: [], started: at(), updated: at(), resets_at: null, resume: {kind, options}, error: null};
  const save = () => {
    job.updated = at();
    writeJob(project, job);
    tell(project);
  };
  writeJob(project, job);
  const work: Work = {
    project, options, signal: stop.signal,
    step(name, done = 0, total = 0) { Object.assign(job, {step: name, done, total}); save(); },
    resume(next, rest) { job.resume = {kind: next, options: rest}; save(); },
    log(text) { job.log = [...job.log, {at: at(), text}].slice(-50); save(); },
  };
  const finish = (change: Partial<Job>) => {
    Object.assign(job, change);
    current = null;
    save();
  };
  const end = Promise.resolve().then(() => run(work)).then(
    () => finish({state: stop.signal.aborted ? (closing ? 'interrupted' : 'canceled') : 'done'}),
    (e: unknown) => {
      if (stop.signal.aborted) return finish({state: closing ? 'interrupted' : 'canceled'});
      if (isFull(e)) return finish({state: 'failed', error: FULL.body});
      if (e instanceof AppError) return finish({state: e.code === 'claude_limit' || e.code === 'ai_limit' ? 'limited' : 'failed', error: e.body, resets_at: e.resetsAt});
      console.error(e);
      finish({state: 'failed', error: {code: 'broken', message: '작업 중에 오류가 났습니다', next: '끝난 부분은 저장되어 있습니다. 다시 시작해 주세요.'}});
    },
    // 도는 사이에 폴더가 없어지면 마지막 기록을 쓸 수 없다
  ).catch((e: unknown) => console.error(e));
  current = {project, job, stop, end};
  tell(project);
}

export async function stopJob(project: string) {
  if (current?.project !== project) return;
  current.stop.abort();
  await current.end;
}

/** 서버가 꺼질 때 돌던 일을 "중단됨"으로 바꾼다. 저절로 다시 시작하지 않는다 */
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
