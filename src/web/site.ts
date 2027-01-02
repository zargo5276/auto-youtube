import {useSyncExternalStore} from 'react';

/** 인터넷에 올린 서버가 준 화면인가. 서버가 index.html에 표시를 넣는다. 이 PC에서 켜면 언제나 거짓이다 */
export const SITE = document.querySelector('meta[name="site"]')?.getAttribute('content') === 'server';
/** 영상의 그림을 이 브라우저가 그리는가 (draw.tsx) */
export const DRAWS = document.querySelector('meta[name="film"]')?.getAttribute('content') === 'browser';
/** 자료가 있고 일을 하는 곳을 부르는 말 */
export const HERE = SITE ? '서버' : '이 PC';

/* ───────── 로그인 ───────── */

/** null은 아직 모르는 때다 */
let signed: boolean | null = SITE ? null : true;
export type Me = {name: string | null; email: string | null; /** 이 사이트의 운영자인가 */ owner: boolean; /** 가입할 때의 확인을 마쳤는가. again은 약관이 바뀌어 다시 확인받는 것이고, 서버가 적지 않으면 마친 것으로 본다 */ confirmed?: 'yes' | 'again' | 'no'};
/** 어떻게 들어오는 곳인지와 누구인지. 바뀔 때마다 새것으로 둔다 */
let door: {how: 'none' | 'password' | 'google'; me: Me | null} = {how: 'none', me: null};
const watchers = new Set<() => void>();
export const isSigned = () => signed;
export const watchSigned = (watcher: () => void) => { watchers.add(watcher); return () => void watchers.delete(watcher); };
/** 로그인했는가. 둘러보기에서는 거짓이라 자기 자료를 읽지 않는다 */
export const useSigned = () => useSyncExternalStore(watchSigned, isSigned) === true;
export const useMe = () => useSyncExternalStore(watchSigned, () => door);
export function setSigned(next: boolean) {
  if (signed === next) return;
  signed = next;
  for (const watcher of watchers) watcher();
}
/** 다른 사람이 되었다. 앞사람의 화면, 받아 둔 자료, 저장하지 못한 글이 남지 않게 처음부터 다시 연다 */
export function startOver(to = '/') { gone = true; location.replace(to); }
let gone = false;
/** 로그인이 남아 있는지 서버에 묻는다. 닿지 않으면 바꾸지 않고 거짓을 준다 */
export async function askSigned(): Promise<boolean> {
  const res = await fetch('/api/login').catch(() => null), body = res?.ok ? ((await res.json().catch(() => null)) as ({in?: unknown} & typeof door) | null) : null;
  if (typeof body?.in !== 'boolean' || gone) return false;
  const last = door.me;
  if (body.me && last && body.me.email !== last.email) { startOver(); return false; }
  // 로그인이 끝나도 누구였는지는 남겨, 다음에 들어온 사람과 견준다
  const next = {how: body.how, me: body.me ?? last};
  if (JSON.stringify(next) !== JSON.stringify(door)) { door = next; for (const watcher of watchers) watcher(); }
  setSigned(body.in);
  return true;
}
/** 서버의 답마다 붙는 표시. 다른 탭에서 다른 사람으로 바뀐 것을 여기에서 안다. 아니면 참이다 */
let who: string | null = null;
export function isStillMe(mark: string | null): boolean {
  if (gone || (mark && who && mark !== who)) { if (!gone) startOver(); return false; }
  who = mark ?? who;
  return true;
}
