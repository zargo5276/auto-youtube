import {QueryClient, useQuery} from '@tanstack/react-query';
import {hc, type ClientResponse, type InferResponseType} from 'hono/client';
import {useSyncExternalStore} from 'react';
import type {FromVideo} from '../draft.ts';
import type {Sound, SoundInfo} from '../schema.ts';
import type {Api} from '../server/app.ts';
import type {News} from '../server/jobs.ts';
import type {Mine, NewVoice} from '../server/my-voices.ts';
import type {Quote} from '../server/quote.ts';
import {askPay} from './pay.tsx';
import {EXAMPLE_ID} from '../example/id.ts';
import {askSigned, isSigned, isStillMe, setSigned, SITE, useSigned} from './site.ts';
import {alarm} from './ui.tsx';

/** 서버의 오류. 무슨 일인지(message)와 다음에 할 일(next)이 들어 있다 */
export class ApiError extends Error {
  code: string;
  next: string;
  constructor({code, message, next, id}: {code: string; message: string; next: string; /** 서버의 기록과 같은 번호. 문의할 때 알려 준다 */ id?: string}) {
    super(message);
    this.code = code;
    // 오류를 보이는 모든 자리가 next를 함께 적으므로 번호도 여기에 붙인다
    this.next = SITE && id ? `${next} (문의 번호 ${id})` : next;
  }
}
const OFFLINE = SITE ? {code: 'offline', message: '서버에 연결하지 못했습니다', next: '인터넷 연결을 확인하고 잠시 뒤 다시 시도해 주세요.'} : {code: 'offline', message: '작업실이 꺼져 있습니다', next: '바탕의 검은 창이 닫혔다면 시작.cmd를 다시 실행해 주세요.'};

const MINE = new RegExp(`/api/(?:projects|media)/${EXAMPLE_ID}(?:/|$)`);
const get = async (input: RequestInfo | URL, init?: RequestInit): Promise<Response> => {
  // 예시 영상은 보기만 한다. 서버도 거절하지만 보내지도 않는다
  if ((init?.method ?? 'GET') !== 'GET' && MINE.test(String(input))) throw new ApiError({code: 'read_only', message: '예시 영상은 볼 수만 있습니다', next: '“내 영상으로 복사”를 누르면 복사본을 고칠 수 있습니다.'});
  // 읽기는 연결이 끊겨도 한 번 더 한다. 쓰기는 이미 처리됐을 수 있어 다시 보내지 않는다
  const res = await fetch(input, init).catch(() => (init?.method ?? 'GET') === 'GET' ? new Promise((done) => setTimeout(done, 500)).then(() => fetch(input, init)) : Promise.reject(new Error())).catch(() => { throw new ApiError(OFFLINE); });
  // 다른 탭에서 다른 사람으로 로그인했다. 이 답은 그 사람의 것이라 화면에 넣지 않는다
  if (SITE && !isStillMe(res.headers.get('x-who'))) return new Promise(() => {});
  if (res.ok) return res;
  const body = (await res.json().catch(() => null)) as {error?: typeof OFFLINE & {id?: string; quote?: Quote}} | null, quote = body?.error?.quote;
  // 돈이 나가는 요청은 금액을 보여 주고, 확인하면 같은 요청을 그 번호와 함께 다시 보낸다. 누르는 곳마다 따로 만들지 않아 빠지는 곳이 없다
  if (res.status === 402 && quote) {
    if (!(await askPay(quote))) throw new ApiError({code: 'canceled', message: '취소했습니다', next: '시작하지 않았고 요금은 나가지 않았습니다.'});
    const headers = new Headers(init?.headers);
    headers.set('x-pay', quote.id);
    return get(input, {...init, headers});
  }
  if (body?.error?.code === 'signed_out') setSigned(false);
  // 쓰는 동안 약관이 바뀌었다. 로그인을 다시 읽으면 확인 화면이 위에 덮인다 (login.tsx)
  if (body?.error?.code === 'confirm_first') void askSigned();
  throw new ApiError(body?.error ?? OFFLINE);
};
export const server = hc<Api>('/api', {headers: {'x-app': '1'}, fetch: get});
/** 답의 내용만 꺼낸다. 실패는 위에서 이미 ApiError가 되었다 */
export const read = async <T>(res: Promise<ClientResponse<T>>) => (await res).json() as Promise<T>;

export const client = new QueryClient({defaultOptions: {queries: {retry: false}}});

export const sorry = (e: unknown) => {
  if (!(e instanceof ApiError)) throw e;
  // 로그인 화면이 이미 덮었다. 같은 말을 위에 또 띄우지 않는다
  if (e.code !== 'signed_out') alarm(`${e.message}. ${e.next}`);
  return e.code;
};
/** 버튼이 시키는 일. 실패하면 까닭과 다음에 할 일을 알린다. onFail을 주면 알리지 않고 그쪽에 맡긴다 */
export async function act<T>(res: Promise<ClientResponse<T>>, onFail?: (e: ApiError) => void): Promise<T | undefined> {
  try {
    return await read(res);
  } catch (e) { if (onFail && e instanceof ApiError) onFail(e); else sorry(e); }
}

/* ───────── 화면이 읽는 자료 ───────── */

export type Home = InferResponseType<typeof server.home.$get>;
export type Video = Home['videos'][number];
export type ProjectData = InferResponseType<(typeof server.projects)[':p']['$get']>;
export type Plan = InferResponseType<typeof server.plan.$get>['plan'];

export const useHome = () => useQuery({queryKey: ['home'], queryFn: () => read(server.home.$get()), enabled: useSigned()});
export const useProject = (p: string, enabled = true) => useQuery({queryKey: ['project', p], queryFn: () => read(server.projects[':p'].$get({param: {p}})), enabled});
export const useSettings = () => useQuery({queryKey: ['settings'], queryFn: () => read(server.settings.$get()), enabled: useSigned()});
export type SettingsData = InferResponseType<typeof server.settings.$get>;
export type Templates = InferResponseType<typeof server.templates.$get>;
export type Template = Templates['templates'][number];
export const useTemplates = () => useQuery({queryKey: ['templates'], queryFn: () => read(server.templates.$get()), enabled: useSigned()});
export const useUsage = (month: string | undefined) => useQuery({queryKey: ['usage', month], queryFn: () => read(server.usage.$get({query: {month}})), placeholderData: (old) => old, enabled: useSigned()});
export const usePlan = () => useQuery({queryKey: ['plan'], queryFn: () => read(server.plan.$get()).then((r) => r.plan), enabled: useSigned()});

/** 저절로 지워지는 때와 남은 날. 지우지 않는 것은 null이다. 서버가 아직 주지 않는 이름이라 형을 여기에 적는다. 합친 뒤에는 서버의 형을 쓴다 */
export type Left = {until: string; days_left: number} | null;
export const filmLeft = (x: object): Left => (x as {film_left?: Left}).film_left ?? null;
/** 완성 파일의 AI 표시. text는 올리는 사람에게 보이는 글이다 */
export const aiNotice = (x: object) => (x as {ai_notice?: {marked: boolean; scenes: number[]; text: string} | null}).ai_notice ?? null;

/** 답으로 받은 새 내용을 화면에 넣는다. 그 전에 떠난 읽기 요청의 옛 답이 덮지 않게 먼저 거둔다 */
export async function setProject(p: string, change: (old: ProjectData) => ProjectData) {
  await client.cancelQueries({queryKey: ['project', p]});
  client.setQueryData<ProjectData>(['project', p], (old) => old && change(old));
}

/** 파일은 바이트 그대로 보낸다. 받으면 자료의 번호가 온다 */
export async function upload(p: string, file: File, allowed: boolean, credit = '', /** 밖의 AI로 만들어 온 것 */ ai?: {tool: string; scene: string}, /** 끊으면 서버가 형식을 바꾸던 것도 멈춘다 */ signal?: AbortSignal): Promise<string | undefined> {
  try {
    const res = await get(`/api/projects/${p}/files?${new URLSearchParams({name: file.name.slice(0, 200), allowed: allowed ? '1' : '0', credit, ...ai})}`, {method: 'PUT', headers: {'x-app': '1'}, body: file, signal});
    return ((await res.json()) as {id: string}).id;
  } catch (e) {
    if (signal?.aborted) return;
    if (!(e instanceof ApiError)) throw e;
    alarm(`${file.name}: ${e.message}. ${e.next}`);
  }
}

/** 로고나 자막 배경의 이미지. 받으면 영상 폴더에 저장한 이름이 온다 */
export async function uploadImage(p: string, file: File): Promise<string | undefined> {
  try {
    const res = await get(`/api/projects/${p}/images`, {method: 'PUT', headers: {'x-app': '1'}, body: file});
    return ((await res.json()) as {file: string}).file;
  } catch (e) { sorry(e); }
}

/** 음악과 효과음. 거절되면 까닭을 창 안에 보인다 */
export async function uploadSound(p: string, file: File, kind: Sound['kind'], info: SoundInfo, onFail: (why: {message: string; next: string}) => void, /** 창을 닫으면 전송을 끊는다 */ signal: AbortSignal): Promise<{id: string; unsure: boolean} | undefined> {
  try {
    const res = await get(`/api/projects/${p}/sounds?${new URLSearchParams({kind, allowed: '1', info: JSON.stringify(info)})}`, {method: 'PUT', headers: {'x-app': '1'}, body: file, signal});
    return (await res.json()) as {id: string; unsure: boolean};
  } catch (e) { if (signal.aborted) return; if (!(e instanceof ApiError)) throw e; onFail(e); }
}
/** 템플릿을 만들 영상을 재고 그 값을 받는다. 파일은 다 재면 서버가 지운다 */
export async function measure(file: File, signal: AbortSignal, onFail: (why: {message: string; next: string}) => void): Promise<FromVideo | undefined> {
  try {
    return (await (await get('/api/templates/video?allowed=1', {method: 'PUT', headers: {'x-app': '1'}, body: file, signal})).json()) as FromVideo;
  } catch (e) { if (signal.aborted) return; if (!(e instanceof ApiError)) throw e; onFail(e); }
}
export async function uploadProof(p: string, sound: string, file: File, signal: AbortSignal) {
  try { await get(`/api/projects/${p}/sounds/${sound}/proof`, {method: 'PUT', headers: {'x-app': '1'}, body: file, signal}); } catch (e) { if (!signal.aborted) sorry(e); }
}

export type {Mine};
/** 내 목소리의 녹음. 이 PC의 서버로만 보낸다 */
export async function uploadVoice(file: File, about: NewVoice, onFail: (why: {message: string; next: string}) => void, signal: AbortSignal): Promise<Mine | undefined> {
  try {
    const res = await get(`/api/my-voices?${new URLSearchParams({...about, agreed: '1'})}`, {method: 'PUT', headers: {'x-app': '1'}, body: file, signal});
    return (await res.json()) as Mine;
  } catch (e) { if (signal.aborted) return; if (!(e instanceof ApiError)) throw e; onFail(e); }
}

/* ───────── 알림(SSE) ───────── */

let online = true, joined = 0;
const watchers = new Set<() => void>();
const tellAll = () => { for (const watcher of watchers) watcher(); };
const setOnline = (next: boolean) => { online = next; tellAll(); };
const watch = (watcher: () => void) => { watchers.add(watcher); return () => void watchers.delete(watcher); };
/** 서버와 이어져 있는가 */
export const useOnline = () => useSyncExternalStore(watch, () => online);
/** 서버와 이어진 횟수. 늘면 저장하지 못한 글을 다시 보낼 때다 */
export const useJoined = () => useSyncExternalStore(watch, () => joined);

/** 서버가 지금 하는 내 일. 어느 영상의 화면에 있든 안다 */
let doing: News['job'] = null;
export const nowDoing = () => doing;
export const watchDoing = watch;
export const useDoing = () => useSyncExternalStore(watch, nowDoing);

/** 탭마다 연결 하나. 바뀌었다는 알림이 오면 그 자료를 다시 받는다 */
export function connect() {
  let events = new EventSource('/api/events'), lost = 0;
  const listen = () => {
    events.onopen = () => {
      clearTimeout(lost);
      lost = 0;
      // 처음 붙은 것이 아니면 끊긴 사이에 바뀐 것을 모두 다시 받는다
      if (joined++) { void client.invalidateQueries(); if (SITE) void askSigned(); }
      if (online) tellAll(); else setOnline(true);
    };
    // 끊기면 브라우저가 저절로 다시 붙는다. 잠깐 끊긴 것은 알리지 않는다
    events.onerror = () => {
      lost ||= window.setTimeout(() => setOnline(false), 3000);
      // 서버가 오류로 답하면 브라우저는 다시 붙지 않는다. 우리가 다시 붙인다
      if (events.readyState !== EventSource.CLOSED) return;
      const again = () => window.setTimeout(() => { if (!isSigned()) return void again(); events = new EventSource('/api/events'); listen(); }, 2000);
      // 서버 모드에서는 로그인이 끝나서 끊긴 것일 수 있다
      if (SITE) void askSigned().then(again); else again();
    };
    events.onmessage = ({data}: MessageEvent<string>) => {
      const {job, changed} = JSON.parse(data) as News;
      if (JSON.stringify(job) !== JSON.stringify(doing)) { doing = job; tellAll(); }
      if (!changed.length) return;
      for (const p of changed) void client.invalidateQueries({queryKey: ['project', p]});
      for (const key of ['home', 'usage', 'settings', 'templates']) void client.invalidateQueries({queryKey: [key]});
    };
  };
  listen();
}
