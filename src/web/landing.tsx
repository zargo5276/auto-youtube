import {useEffect, useRef, useState, type CSSProperties, type ReactNode} from 'react';
import {END, EXAMPLE, film, plain, poster} from './example.ts';
import {EXAMPLE_ID} from '../example/id.ts';
import css from './landing.module.css';
import mark from './mark.svg';
import {isCalm, isPhone} from './media.ts';
import {Button, clock, cx, ui} from './ui.tsx';

/** 로그인 전의 첫 화면. 제목과 로그인은 처음부터 보이고, 예시 영상은 1.2초 뒤에 소리 없이 한 번만 재생한다 */
export function Landing({children}: {children: ReactNode}) {
  return (
    <div className={css.land}>
      <header className={css.head}><img src={mark} alt="" />영상 작업실</header>
      <section className={css.say}>
        <div><h1>출처를 확인하며 만드는 <br />해설 영상</h1><p>주제를 적으면 조사, 대본, 더빙, 편집을 AI와 프로그램이 먼저 채웁니다. 대사마다 어디에서 나온 내용인지 보고 고칠 수 있습니다.</p>
          <a className={css.look} href={`/p/${EXAMPLE_ID}/script`}>로그인하지 않고 아래 예시의 대본과 편집 화면 둘러보기</a></div>
        {children}
      </section>
      <Example />
      <footer className={css.foot}>예시 영상의 사진과 영상은 NASA, 지도는 Natural Earth 자료입니다.</footer>
    </div>
  );
}

type Mode = /** 아직 누르지도 재생되지도 않은 때 */ 'ready' | 'playing' | 'paused' | 'ended';
const sceneAt = (time: number) => Math.max(0, EXAMPLE.findLastIndex((s) => time >= s.from - 0.02));

function Example() {
  const video = useRef<HTMLVideoElement>(null), head = useRef<HTMLElement>(null), strip = useRef<HTMLDivElement>(null);
  const [mode, setMode] = useState<Mode>('ready'), [at, setAt] = useState(0), [sound, setSound] = useState(false);
  // 재생을 시작한 장면의 근거는 장면이 바뀔 때까지 둔다. 읽는 중에 지우지 않는다
  const [began, setBegan] = useState(0), playing = mode === 'playing', whole = !playing || at === began, scene = EXAMPLE[at]!;

  const play = async (loud: boolean, from?: number) => {
    const el = video.current;
    if (!el) return;
    el.muted = !loud;
    if (from !== undefined) el.currentTime = from;
    // 브라우저가 막으면 첫 장면과 재생 버튼이 그대로 남는다
    try { await el.play(); } catch { return; }
    setSound(loud);
  };
  const go = async (i: number) => {
    const el = video.current!;
    setAt(i);
    setMode('paused');
    el.pause();
    if (!el.readyState) { el.preload = 'auto'; el.load(); await new Promise((done) => el.addEventListener('loadedmetadata', done, {once: true})); }
    el.currentTime = EXAMPLE[i]!.from + 0.05;
  };

  useEffect(() => {
    const el = video.current!;
    if (isCalm() || isPhone()) return;
    el.preload = 'auto';
    const timer = setTimeout(() => { if (el.paused && el.currentTime === 0 && !document.hidden) void play(false); }, 1200);
    return () => clearTimeout(timer);
  }, []);
  // 보이지 않는 곳에서 혼자 돌지 않는다
  useEffect(() => {
    const el = video.current!, hide = () => { if (document.hidden) el.pause(); }, seen = new IntersectionObserver(([e]) => { if (!e!.isIntersecting) el.pause(); });
    document.addEventListener('visibilitychange', hide);
    seen.observe(el);
    return () => { document.removeEventListener('visibilitychange', hide); seen.disconnect(); };
  }, []);
  useEffect(() => {
    if (!playing) return;
    let frame = 0;
    const step = () => {
      const now = video.current!.currentTime;
      head.current!.style.transform = `translateX(${(now / END) * 100}%)`;
      setAt(sceneAt(now));
      frame = requestAnimationFrame(step);
    };
    step();
    return () => cancelAnimationFrame(frame);
  }, [playing]);
  // 좁은 화면에서는 줄이 옆으로 길다. 지금 장면을 따라간다
  useEffect(() => {
    const el = strip.current!, cell = el.querySelector<HTMLElement>('[aria-pressed=true]');
    if (cell && el.scrollWidth > el.clientWidth) el.scrollTo({left: cell.offsetLeft - el.clientWidth / 2 + cell.offsetWidth / 2, behavior: isCalm() ? 'instant' : 'smooth'});
  }, [at]);

  return (
    <section className={cx(css.show, mode === 'ready' && css.fresh)} aria-label="예시 영상, 우주로 간 샌드위치">
      <video ref={video} className={css.film} src={film} poster={poster} width={1280} height={720} preload="none" muted playsInline tabIndex={-1}
        onPlay={() => { setBegan(sceneAt(video.current!.currentTime)); setMode('playing'); }} onPause={() => { if (!video.current!.ended) setMode('paused'); }} onEnded={() => setMode('ended')}
        onSeeked={() => { head.current!.style.transform = `translateX(${(video.current!.currentTime / END) * 100}%)`; }} />
      <div ref={strip} className={css.strip} role="group" aria-label="예시 영상의 장면">
        <div className={css.cells}>
          {EXAMPLE.map((s, i) => <button key={i} type="button" style={{'--count': s.seconds} as CSSProperties} aria-pressed={i === at} aria-label={`${clock(s.from)}, ${plain(s.say)}`} onClick={() => void go(i)}><img src={s.picture} alt="" width={240} height={135} /></button>)}
          <i className={css.chosen} style={{left: `${(scene.from / END) * 100}%`, width: `${(scene.seconds / END) * 100}%`}} />
          <i ref={head} className={css.playhead} />
        </div>
      </div>
      <div className={css.why}>
        {/* 멈추거나 장면을 고르면 새로 그려, 대사와 근거에 차례로 밑줄을 긋는다 */}
        <Told key={`${at} ${whole}`} swapped={mode !== 'ready'}>
          <p className={css.line}>{whole ? <Marked text={scene.say} /> : plain(scene.say)}</p>
          <dl>
            <div><dt>출처</dt><dd>{scene.source}</dd></div>
            {whole && <><div><dt>근거</dt><dd><Marked text={scene.why} second /></dd></div><div><dt>화면에 쓴 자료</dt><dd>{scene.shown}</dd></div></>}
          </dl>
          {!whole && <p className={css.later}>멈추면 이 장면의 근거와 화면에 쓴 자료가 나옵니다.</p>}
        </Told>
        <div className={css.controls}>
          {mode === 'ended' ? <Button icon="again" onClick={() => void play(true, 0)}>소리와 함께 다시 보기</Button>
            : <><Button icon={playing ? 'pause' : 'play'} onClick={() => (playing ? video.current!.pause() : void play(sound))}>{playing ? '멈추기' : mode === 'paused' ? '이어서 보기' : '재생'}</Button>
              <Button look="ghost" icon="sound" aria-pressed={sound} onClick={() => { const next = !sound; setSound(next); video.current!.muted = !next; }}>{sound ? '소리 끄기' : '소리 켜기'}</Button></>}
          <span className={ui.gap} /><span className={ui.s}>{at + 1}번 장면, 모두 {EXAMPLE.length}개</span>
        </div>
      </div>
    </section>
  );
}

function Marked({text, second}: {text: string; second?: boolean}) {
  const [before, marked, after] = text.split('*');
  return <>{before}<mark className={cx(css.mark, second && css.second)}>{marked}</mark>{after}</>;
}

/** 대사와 근거. 내용이 바뀔 때만 서서히 보인다 */
function Told({swapped, children}: {swapped: boolean; children: ReactNode}) {
  const [fade] = useState(swapped);
  return <div className={cx(css.told, fade && css.swapped)}>{children}</div>;
}
