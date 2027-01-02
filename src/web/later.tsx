import {useEffect, useRef, useState, useSyncExternalStore} from 'react';
import {navigate} from 'wouter/use-browser-location';
import {nowDoing, read, server, useDoing} from './api.ts';
import {leaving} from './leave.ts';
import {moveTo} from './morph.ts';
import {DRAWS} from './site.ts';
import {Button, ui} from './ui.tsx';

/** 오래 걸리는 일의 예상 시간과, 끝났을 때 오는 컴퓨터의 알림. 알림은 이 브라우저에서 켠 사람에게만 보낸다 */

const KEY = 'notify', CAN = 'Notification' in window && isSecureContext;
const watchers = new Set<() => void>();
const saved = () => { try { return localStorage.getItem(KEY) === 'on'; } catch { return false; } };
let on = saved();
const isOn = () => on && CAN && Notification.permission === 'granted';
function turn(next: boolean) {
  on = next;
  try { localStorage.setItem(KEY, next ? 'on' : 'off'); } catch { /* 저장하지 못해도 이 창에서는 켜진다 */ }
  for (const w of watchers) w();
}

/** "보통 3~5분 걸립니다". 기록이 모자라면 넓은 말로 한다 */
export function usualText(usual: readonly [number, number] | null | undefined) {
  if (!usual) return '보통 몇 분 걸립니다';
  const [low, high] = usual, step = high >= 20 * 60 ? 5 : 1;
  if (high <= 60) return '보통 1분 안에 끝납니다';
  const from = Math.max(1, Math.floor(low / 60 / step) * step), to = Math.ceil(high / 60 / step) * step;
  return `보통 ${from}~${Math.max(to, from + 1)}분 걸립니다`;
}
export const useUsual = () => usualText(useDoing()?.usual);

/** 끝나면 알림 받기. 누를 때만 브라우저가 허락을 묻는다 */
export function Later() {
  const active = useSyncExternalStore((w) => { watchers.add(w); return () => void watchers.delete(w); }, isOn), [no, setNo] = useState(false), kind = useDoing()?.kind, draws = DRAWS && kind === 'render';
  if (!CAN) return null;
  const ask = async () => {
    if (await Notification.requestPermission() === 'granted') { setNo(false); turn(true); } else setNo(true);
  };
  if (active) return <p className={ui.s} style={{marginTop: 10}}>끝나거나 멈추면 알림을 보냅니다. {draws ? '창을 닫으면 만들기와 알림이 모두 멈춥니다.' : '이 창을 열어 두어야 알림이 옵니다.'} <Button look="ghost" size="small" onClick={() => turn(false)}>알림 끄기</Button></p>;
  return <div style={{marginTop: 10}}><Button size="small" icon="clock" onClick={ask}>끝나면 알림 받기</Button>{no && <p className={ui.s} role="status" style={{marginTop: 6}}>브라우저에서 이 사이트의 알림이 꺼져 있습니다. 주소창 왼쪽의 사이트 설정에서 허용할 수 있습니다. 알림이 없어도 작업은 그대로 진행됩니다.</p>}</div>;
}

const DONE = {research: '자료 조사가 끝났습니다', more: '자료를 더 찾았습니다', outline: '구성이 나왔습니다', script: '대본이 나왔습니다', facts: '사실 확인이 끝났습니다', dub: '더빙이 끝났습니다', refine: '요청을 정리했습니다', compare: '바뀔 장면을 찾았습니다', find: '장면마다 자료를 찾았습니다', render: '영상이 완성됐습니다'};
type Going = NonNullable<ReturnType<typeof nowDoing>>;
async function tellEnd({project: p, started, kind}: Going) {
  // 여러 탭이 함께 보고 있어도 한 번만 알린다. 같은 tag의 알림은 겹치지 않고 바뀐다
  const tag = `${p} ${started}`;
  const {job, project, state} = await read(server.projects[':p'].$get({param: {p}}));
  // 직접 중지한 것은 알리지 않는다
  if (!isOn() || job?.started !== started || !['done', 'failed', 'limited', 'interrupted'].includes(job.state)) return;
  try { if (localStorage.getItem(`${KEY}-last`) === tag) return; localStorage.setItem(`${KEY}-last`, tag); } catch { /* tag가 겹치는 것을 막는다 */ }
  const ok = job.state === 'done', note = new Notification(ok ? DONE[kind] : job.error?.message ?? '작업이 중간에 멈췄습니다', {tag, body: ok ? project.title : `${project.title}. ${job.error?.next ?? '이어서 할 수 있습니다.'}`});
  note.onclick = () => { window.focus(); note.close(); if (!location.pathname.startsWith(`/p/${p}/`)) leaving(() => moveTo(() => navigate(`/p/${p}/${state.page}`))); };
}
/** 도는 일이 끝나는 것을 지켜본다. 어느 화면에서나 알리게 App에 하나만 둔다 */
export function Bell() {
  const now = useDoing(), was = useRef<Going | null>(null);
  useEffect(() => {
    const before = was.current;
    was.current = now;
    // 지운 영상이거나 그 사이 연결이 끊겼으면 알릴 수 없다. 휴대전화의 Chrome은 이 방법의 알림을 만들지 못한다
    if (before && before.started !== now?.started && isOn()) void tellEnd(before).catch(() => {});
  }, [now]);
  return null;
}
