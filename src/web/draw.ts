import {useSyncExternalStore} from 'react';
import {read, server} from './api.ts';

/**
 * 서버 모드에서 영상의 그림은 이 브라우저가 그린다 (docs/34 4장). 이 파일은 로직이고 보이는 것은 drawing.tsx에 있다.
 * 그리는 일은 숨은 iframe(render.html)이 한다. 화면을 옮겨도 이어지고, 구간마다 새로 열어 메모리를 돌려준다.
 */

/** 창마다 다른 번호. 서버가 한 창에만 그리게 한다 */
const TAB = crypto.randomUUID();
/** 서버에 연락하는 간격 */
const EVERY = 3000;

/** mine은 이 창이, other는 다른 창이 그리는 중이다. unable은 이 기기가 그릴 수 없어 지켜보기만 한다 */
export type DrawState = 'none' | 'mine' | 'other' | 'unable';
let state: DrawState = 'none', why: Why | null = null;
const watchers = new Set<() => void>();
const watch = (watcher: () => void) => { watchers.add(watcher); return () => void watchers.delete(watcher); };
const tell = () => { for (const watcher of watchers) watcher(); };
const setState = (next: DrawState) => { if (next !== state) { state = next; tell(); } };
export const useDrawState = () => useSyncExternalStore(watch, () => state);

/* ───────── 그릴 수 있는 기기인가 ───────── */

export type Why = {title: string; text: string};
export const useWhy = () => useSyncExternalStore(watch, () => why);
export const closeWhy = () => { why = null; tell(); };
const isMobile = () => /Android|iPhone|iPad|iPod|Mobile/i.test(navigator.userAgent) || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);
let checked: Promise<Why | null> | null = null;
/** 그리지 못하는 까닭. 그릴 수 있으면 null이다 */
const reasonOf = () => (checked ??= (async () => {
  if (isMobile()) return {title: 'PC에서 만들어 주세요', text: '영상은 접속한 기기가 직접 만듭니다. 휴대폰과 태블릿은 도중에 멈추기 쉬워 지원하지 않습니다. PC의 Chrome이나 Edge로 같은 계정에 로그인하면 지금까지 한 것이 그대로 있습니다. 완성한 영상은 휴대폰에서도 볼 수 있습니다.'};
  const cannot = {title: '이 브라우저에서는 영상을 만들 수 없습니다', text: '영상은 접속한 브라우저가 직접 만드는데, 이 브라우저는 필요한 압축 기능(H.264)을 지원하지 않습니다. PC의 최신 Chrome이나 Edge로 같은 계정에 로그인해 다시 눌러 주세요. 지금까지 한 것은 그대로 있습니다.'};
  if (typeof VideoEncoder === 'undefined') return cannot;
  const {canRenderMediaOnWeb} = await import('@remotion/web-renderer');
  return (await canRenderMediaOnWeb({width: 1920, height: 1080, muted: true, container: 'mp4', videoCodec: 'h264', videoBitrate: 12_000_000})).canRender ? null : cannot;
})().catch(() => { checked = null; return {title: '이 브라우저를 확인하지 못했습니다', text: '인터넷 연결을 확인하고 화면을 새로 고친 뒤 다시 눌러 주세요.'}; }));
/** 영상 만들기를 누른 직후. 만들 수 없는 기기면 까닭을 보이고 거짓을 준다 */
export async function canDraw(): Promise<boolean> {
  why = await reasonOf();
  if (why) tell();
  return why === null;
}

/* ───────── 그리기 ───────── */

/** 이 창이 맡겠다고 한 번 알린다. 시작했거나 가져오기를 누른 창이 먼저다. 이때까지 알리지 못하면 그만둔다. 바로 실패한 일의 것이 다음 영상까지 남지 않게 한다 */
let wanted = 0, nudge = () => {};
export const takeOver = () => { wanted = Date.now() + 15_000; nudge(); };

type Inside = Window & typeof globalThis;
/** 영상 한 편을 그리는 동안. open은 그릴 구간이 바뀔 때마다 부른다. 멈추는 함수를 돌려준다 */
export function startDrawing(project: string, open: (key: string | null) => void): () => void {
  let over = false, /** 창이 닫히는 중이다. 뒤로 가기로 되살아나면 거짓이 된다 */ gone = false, asking = false, last = 0, key: string | null = null, frame = 0, failed: string | null = null;
  const param = {p: project};
  async function beat() {
    if (over || gone || asking) return;
    asking = true; last = Date.now();
    const sent = {key, failed}, take = Date.now() < wanted;
    try {
      const answer = await read(server.projects[':p'].draw.$post({param, json: {tab: TAB, key, frame, hidden: document.hidden, failed, take}}));
      if (over) return;
      if (take) wanted = 0;
      if (sent.failed !== null) failed = null;
      setState(answer.state);
      const next = answer.state === 'mine' ? answer.key : null;
      // 연락하는 사이에 바뀐 것이 아닐 때만 따른다
      if (key === sent.key && next !== key) { key = next; frame = 0; open(key); }
    } catch { /* 끊긴 것은 다음 연락 때 다시 한다. 그동안에도 그리던 것은 계속한다 */ } finally { asking = false; }
  }
  const go = async () => { const reason = await reasonOf(); if (over) return; if (reason) setState('unable'); else { void beat(); timer = window.setInterval(() => void beat(), EVERY); } };
  let timer = 0;
  nudge = () => void beat();
  // 닫힐 때는 가려졌다는 알림도 함께 온다. 자리를 놓은 뒤에 또 연락하면 닫힌 창이 자리를 다시 잡는다
  const back = (e: PageTransitionEvent) => { if (e.persisted && gone) { gone = false; void beat(); } };
  const leave = () => { gone = true; if (last) void fetch(`/api/projects/${project}/draw?tab=${TAB}`, {method: 'DELETE', headers: {'x-app': '1'}, keepalive: true}).catch(() => {}); };
  const shown = () => void beat();
  window.addEventListener('pagehide', leave);
  window.addEventListener('pageshow', back);
  document.addEventListener('visibilitychange', shown);
  void go();
  begin = async (mine, inside) => {
    const layout: unknown[] = [], captions = new Map<string, {id: string}>(), log = inside.console.log.bind(inside.console), current = () => !over && key === mine;
    if (!current()) return;
    // 그리는 부품은 글자의 자리와 나뉜 자막을 기록으로 낸다 (LayoutProbe.tsx)
    inside.console.log = (...all: unknown[]) => {
      const text = String(all[0]);
      if (text.startsWith('layout:')) layout.push(JSON.parse(text.slice(7)));
      else if (text.startsWith('captions:')) for (const c of JSON.parse(text.slice(9)) as {id: string}[]) captions.set(JSON.stringify(c), c);
      else log(...all);
    };
    // 가려진 창에서는 이 화면의 시계가 1분에 한 번까지 느려진다. 그릴 때마다 보고 연락한다 (clock.ts)
    inside.onFrame = (n) => { if (!current()) return; frame = n; if (Date.now() - last > EVERY) void beat(); };
    try {
      await inside.makePart();
      await finish(mine, JSON.stringify({layout, captions: [...captions.values()]}), current);
    } catch (e) { if (current()) failed = String(e instanceof Error ? e.message : e).slice(0, 300); }
    if (current()) await beat();
  };
  return () => { over = true; clearInterval(timer); window.removeEventListener('pagehide', leave); window.removeEventListener('pageshow', back); document.removeEventListener('visibilitychange', shown); begin = async () => {}; nudge = () => {}; wanted = 0; setState('none'); };
}
/** 숨은 화면이 다 열렸다 */
export let begin: (key: string, inside: Inside) => Promise<void> = async () => {};

/** 구간을 다 보냈다고 알린다. 잠깐 끊기면 다시 알린다. 서버가 이미 받았거나 거절한 것은 다음 연락 때 안다 */
async function finish(key: string, body: string, current: () => boolean) {
  for (const end = Date.now() + 60_000; current() && Date.now() < end; await new Promise((done) => setTimeout(done, 2000))) {
    const res = await fetch(`/api/render/${key}/done`, {method: 'POST', headers: {'x-app': '1', 'content-type': 'application/json'}, body}).catch(() => null);
    if (res && res.status < 500) return;
  }
}

/** 파일을 받는다. 화면을 옮기는 방식으로 받으면 그리는 동안 "나가시겠습니까"를 묻는다 */
export function download(url: string) {
  const a = document.createElement('a');
  a.href = url; a.download = '';
  a.click();
}
