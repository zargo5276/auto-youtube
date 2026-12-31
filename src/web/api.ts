import {QueryClient, useQuery} from '@tanstack/react-query';
import {hc, type ClientResponse, type InferResponseType} from 'hono/client';
import {useSyncExternalStore} from 'react';
import type {Api} from '../server/app.ts';
import type {News} from '../server/jobs.ts';
import {toast} from './ui.tsx';

/** 서버의 오류. 무슨 일인지(message)와 다음에 할 일(next)이 들어 있다 */
export class ApiError extends Error {
  code: string;
  next: string;
  constructor({code, message, next}: {code: string; message: string; next: string}) {
    super(message);
    this.code = code;
    this.next = next;
  }
}
const OFFLINE = {code: 'offline', message: '작업실이 꺼져 있습니다', next: '바탕의 검은 창이 닫혔다면 시작.cmd를 다시 실행해 주세요.'};

const get = async (input: RequestInfo | URL, init?: RequestInit) => {
  // 읽기는 연결이 끊겨도 한 번 더 한다. 쓰기는 이미 처리됐을 수 있어 다시 보내지 않는다
  const res = await fetch(input, init).catch(() => (init?.method ?? 'GET') === 'GET' ? new Promise((done) => setTimeout(done, 500)).then(() => fetch(input, init)) : Promise.reject(new Error())).catch(() => { throw new ApiError(OFFLINE); });
  if (res.ok) return res;
  const body = (await res.json().catch(() => null)) as {error?: typeof OFFLINE} | null;
  throw new ApiError(body?.error ?? OFFLINE);
};
export const server = hc<Api>('/api', {headers: {'x-app': '1'}, fetch: get});
/** 답의 내용만 꺼낸다. 실패는 위에서 이미 ApiError가 되었다 */
export const read = async <T>(res: Promise<ClientResponse<T>>) => (await res).json() as Promise<T>;

export const client = new QueryClient({defaultOptions: {queries: {retry: false}}});

export const sorry = (e: unknown) => {
  if (!(e instanceof ApiError)) throw e;
  toast(`${e.message}. ${e.next}`);
  return e.code;
};
/** 버튼이 시키는 일. 실패하면 까닭과 다음에 할 일을 알린다 */
export async function act<T>(res: Promise<ClientResponse<T>>): Promise<T | undefined> {
  try {
    return await read(res);
  } catch (e) { sorry(e); }
}

/* ───────── 화면이 읽는 자료 ───────── */

export type Home = InferResponseType<typeof server.home.$get>;
export type Video = Home['videos'][number];
export type ProjectData = InferResponseType<(typeof server.projects)[':p']['$get']>;
export type Plan = InferResponseType<typeof server.plan.$get>['plan'];

export const useHome = () => useQuery({queryKey: ['home'], queryFn: () => read(server.home.$get())});
export const useProject = (p: string) => useQuery({queryKey: ['project', p], queryFn: () => read(server.projects[':p'].$get({param: {p}}))});
export const useSettings = () => useQuery({queryKey: ['settings'], queryFn: () => read(server.settings.$get())});
export const useTemplate = () => useQuery({queryKey: ['template'], queryFn: () => read(server.template.$get()).then((r) => r.template)});
export const useUsage = (month: string | undefined) => useQuery({queryKey: ['usage', month], queryFn: () => read(server.usage.$get({query: {month}})), placeholderData: (old) => old});
export const usePlan = () => useQuery({queryKey: ['plan'], queryFn: () => read(server.plan.$get()).then((r) => r.plan)});

/** 답으로 받은 새 내용을 화면에 넣는다. 그 전에 떠난 읽기 요청의 옛 답이 덮지 않게 먼저 거둔다 */
export async function setProject(p: string, change: (old: ProjectData) => ProjectData) {
  await client.cancelQueries({queryKey: ['project', p]});
  client.setQueryData<ProjectData>(['project', p], (old) => old && change(old));
}

/** 파일은 바이트 그대로 보낸다. 받으면 자료의 번호가 온다 */
export async function upload(p: string, file: File, allowed: boolean, credit = ''): Promise<string | undefined> {
  try {
    const res = await get(`/api/projects/${p}/files?${new URLSearchParams({name: file.name.slice(0, 200), allowed: allowed ? '1' : '0', credit})}`, {method: 'PUT', headers: {'x-app': '1'}, body: file});
    return ((await res.json()) as {id: string}).id;
  } catch (e) {
    if (!(e instanceof ApiError)) throw e;
    toast(`${file.name}: ${e.message}. ${e.next}`);
  }
}

/** 로고 이미지. 받으면 저장한 파일의 이름이 온다 */
export async function uploadLogo(file: File): Promise<string | undefined> {
  try {
    const res = await get('/api/template/logo', {method: 'PUT', headers: {'x-app': '1'}, body: file});
    return ((await res.json()) as {file: string}).file;
  } catch (e) { sorry(e); }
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

/** 탭마다 연결 하나. 바뀌었다는 알림이 오면 그 자료를 다시 받는다 */
export function connect() {
  let events = new EventSource('/api/events'), lost = 0;
  const listen = () => {
    events.onopen = () => {
      clearTimeout(lost);
      lost = 0;
      // 처음 붙은 것이 아니면 끊긴 사이에 바뀐 것을 모두 다시 받는다
      if (joined++) void client.invalidateQueries();
      if (online) tellAll(); else setOnline(true);
    };
    // 끊기면 브라우저가 저절로 다시 붙는다. 잠깐 끊긴 것은 알리지 않는다
    events.onerror = () => {
      lost ||= window.setTimeout(() => setOnline(false), 3000);
      // 서버가 오류로 답하면 브라우저는 다시 붙지 않는다. 우리가 다시 붙인다
      if (events.readyState === EventSource.CLOSED) window.setTimeout(() => { events = new EventSource('/api/events'); listen(); }, 2000);
    };
    events.onmessage = ({data}: MessageEvent<string>) => {
      const {changed} = JSON.parse(data) as News;
      if (!changed.length) return;
      for (const p of changed) void client.invalidateQueries({queryKey: ['project', p]});
      for (const key of ['home', 'usage', 'settings']) void client.invalidateQueries({queryKey: [key]});
    };
  };
  listen();
}
