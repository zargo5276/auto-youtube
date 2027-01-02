import {useEffect, useRef, useState, type RefObject} from 'react';
import {EXAMPLE_ID} from '../example/id.ts';
import {isCalm} from './media.ts';
import css from './picture.module.css';
import {cx} from './ui.tsx';

/** 그림이 움직이는 방식: 색연필 선, 훑어보기, 마우스를 올린 장면의 재생. 키보드로 하는 일에는 움직임을 넣지 않는다 */
export {css as picture};

/** 큰 자리에 먼저 보일 그림의 주소. 원본은 1MB쯤이라 가로 960의 그림을 쓴다. 예시 영상은 읽기만 해서 이미 있는 작은 그림을 쓴다 */
export const lightUrl = (project: string, m: {id: string; file: string | null; drawn: unknown}) => `/api/media/${project}/${m.file && !m.drawn && project !== EXAMPLE_ID ? 'view' : 'thumb'}/${m.id}`;

/* ───────── 색연필 선 ───────── */

/** 모양 넷을 장면의 번호로 고르므로 볼 때마다 같다 */
const LOOPS = [
  'M4 5 C30 1.5 66 1 95.5 3.5 C98.6 17 98.8 38 96.5 53 C70 55.8 30 55.4 3.4 53.2 C1 38 1 18 3.2 2.6 C18 1.6 34 2.6 47 1.2',
  'M7 2.4 C34 4 68 1 97 4.6 C98 20 97 36 97.6 52 C66 54 34 55.6 4 53.6 C2.6 36 1.2 20 3 5 C13 1.4 27 .8 40 2.6',
  'M3 8 C2 22 2.4 40 4.6 53.6 C32 55.8 68 53.6 96.6 53 C98.4 37 97.8 17 96 3 C68 .6 34 3 2.6 3.6 C2.2 9 1.8 16 2 24',
  'M92 2.2 C64 3.6 32 .8 3.6 4 C1.4 20 2.8 38 3 52.6 C32 55.4 70 54.8 96 53.8 C98.8 36 98 20 97.4 5.4 C90 2.4 76 1 62 2.4',
];
const TALL = 'M5 3 C22 1 40 1.4 53 2.6 C55 34 55 66 53.4 97 C36 99 18 98.6 3 97.4 C1.4 64 1.2 32 2.8 4 C12 1.4 20 1 30 2';

/** 방금 무엇으로 눌렀는가. 마우스로 정한 것만 선을 긋는 움직임으로 보인다 */
let mouse = false, at = 0;
addEventListener('pointerdown', () => { mouse = true; at = Date.now(); }, true);
addEventListener('keydown', () => { mouse = false; }, true);
/** 마우스로 막 누른 것인가. 화면을 처음 열 때 이미 정해져 있던 것에는 긋지 않는다 */
export const byMouse = () => mouse && Date.now() - at < 900;

/** 고른 그림에 두르는 선. 그림을 담은 상자(position:relative)의 마지막에 둔다 */
export function Loop({seed = 0, tall}: {seed?: number; tall?: boolean}) {
  const [draw] = useState(byMouse), d = tall ? TALL : LOOPS[seed % LOOPS.length];
  return <svg className={cx(css.loop, draw && css.draw)} viewBox={tall ? '0 0 56.25 100' : '0 0 100 56.25'} preserveAspectRatio="none" aria-hidden="true" data-drawn=""><path className={css.under} pathLength="1" d={d} /><path pathLength="1" d={d} /></svg>;
}

/* ───────── 훑어보기 ───────── */

const hostOf = (el: HTMLElement) => el.closest<HTMLElement>('a, button') ?? el;

/** 여러 장면을 한 칸에서 훑어본다. 누르는 것은 바깥의 링크나 버튼이고, 그 위에서 마우스를 옮기거나 좌우 방향키를 누르면 바로 바뀐다 */
export function Scrub({frames, tall, first = 0, at, rest, onShow, children}: {
  frames: string[]; tall?: boolean; /** 마우스를 올리지 않았을 때의 그림 */ first?: number; /** 바깥에서 고른 장면. 옆의 장면 줄을 훑을 때 쓴다 */ at?: number | null; /** 한 장면에 머물면 부른다. 떠나면 null이다 */ rest?: (at: number | null) => void; onShow?: (at: number | null) => void; children?: React.ReactNode;
}) {
  const ref = useRef<HTMLSpanElement>(null), pos = useRef<HTMLElement>(null), [now, setNow] = useState<number | null>(null), [near, setNear] = useState(false), call = useRef({rest, onShow});
  call.current = {rest, onShow};
  useEffect(() => {
    const el = ref.current!, host = hostOf(el), n = frames.length;
    if (n < 2) return;
    let ready = false, wait = 0, stay = 0, shown: number | null = null;
    const show = (i: number | null, x?: number) => {
      if (pos.current) pos.current.style.left = `${(x ?? ((i ?? 0) + 0.5) / n) * 100}%`;
      if (i === shown) return;
      shown = i;
      setNow(i);
      call.current.onShow?.(i);
      clearTimeout(stay);
      call.current.rest?.(null);
      if (i !== null && call.current.rest) stay = window.setTimeout(() => call.current.rest?.(i), 420);
    };
    const move = (e: PointerEvent) => { const {left, width} = el.getBoundingClientRect(), x = Math.min(0.9999, Math.max(0, (e.clientX - left) / width)); show(Math.floor(x * n), x); };
    const enter = (e: PointerEvent) => { if (e.pointerType === 'touch') return; setNear(true); wait = window.setTimeout(() => { ready = true; move(e); }, 80); };
    const moving = (e: PointerEvent) => { if (ready) move(e); }, leave = () => { clearTimeout(wait); ready = false; show(null); };
    const key = (e: KeyboardEvent) => { const by = {ArrowRight: 1, ArrowLeft: -1}[e.key]; if (!by) return; e.preventDefault(); setNear(true); show(Math.min(n - 1, Math.max(0, (shown ?? first) + by))); };
    host.addEventListener('pointerenter', enter); host.addEventListener('pointermove', moving); host.addEventListener('pointerleave', leave); host.addEventListener('keydown', key); host.addEventListener('blur', leave);
    // 그림의 목록을 마우스를 올린 뒤에 받은 때
    if (host.matches(':hover')) { setNear(true); ready = true; }
    return () => { clearTimeout(wait); clearTimeout(stay); host.removeEventListener('pointerenter', enter); host.removeEventListener('pointermove', moving); host.removeEventListener('pointerleave', leave); host.removeEventListener('keydown', key); host.removeEventListener('blur', leave); };
  }, [frames.length, first]);
  const on = now ?? at ?? first;
  // 처음에는 대표 그림만 받는다. 나머지는 마우스를 올렸을 때 받는다
  return (
    <span ref={ref} className={cx(css.scrub, tall && css.tall, now !== null && css.going)}>
      {frames.map((src, i) => (i === first || near || at != null) && <img key={i} src={src} alt="" draggable={false} decoding="async" className={i === on ? css.shown : undefined} />)}
      {children}<i ref={pos} className={css.pos} />
    </span>
  );
}

/* ───────── 장면의 재생 ───────── */

/** 마우스를 올린 동안만 영상 클립을 소리 없이 재생한다. 파일은 그때 받는다. 움직임을 줄였으면 재생하지 않는다 */
export function LiveClip({src, from = 0}: {src: string; from?: number}) {
  const [on, setOn] = useState(false), ref = useRef<HTMLElement>(null);
  useEffect(() => {
    const host = hostOf(ref.current!);
    if (isCalm()) return;
    const go = (e: Event) => { if (!('pointerType' in e) || e.pointerType !== 'touch') setOn(true); }, stop = () => setOn(false);
    host.addEventListener('pointerenter', go); host.addEventListener('pointerleave', stop);
    return () => { host.removeEventListener('pointerenter', go); host.removeEventListener('pointerleave', stop); };
  }, []);
  return <i ref={ref} style={{display: 'contents'}}>{on && <Clip {...{src, from}} />}</i>;
}
function Clip({src, from}: {src: string; from: number}) {
  const ref: RefObject<HTMLVideoElement | null> = useRef(null);
  return <video ref={ref} className={css.live} src={`${src}#t=${from}`} muted loop autoPlay playsInline onPlaying={() => ref.current?.setAttribute('data-on', '')} />;
}
