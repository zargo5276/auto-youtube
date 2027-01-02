import {useEffect, useRef, useState, type ComponentType, type CSSProperties, type ReactNode} from 'react';
import {Link} from 'wouter';
import {useAbout} from './about.ts';
import {END, EXAMPLE, film, plain, poster} from './example.ts';
import {EXAMPLE_ID} from '../example/id.ts';
import css from './landing.module.css';
import {LINKS} from './links.ts';
import mark from './mark.svg';
import {isCalm, isPhone} from './media.ts';
import {Button, clock, cx, Icon, ui} from './ui.tsx';

/** 로그인 전의 첫 화면. 제목, 로그인, 예시 영상을 먼저 그리고, 아래의 이어지는 내용(more.tsx)은 그다음에 받는다 */
export const LOOK = `/p/${EXAMPLE_ID}/script`;
export function Landing({children}: {children: ReactNode}) {
  const [More, setMore] = useState<ComponentType | null>(null);
  useEffect(() => {
    let gone = false;
    const get = () => void import('./more.tsx').then((m) => { if (!gone) setMore(() => m.More); }, () => { /* 아래쪽을 받지 못해도 로그인은 할 수 있다 */ });
    // 첫 그림을 다 그린 뒤에 받는다
    const wait = setTimeout(get, 300);
    return () => { gone = true; clearTimeout(wait); };
  }, []);
  return (
    <div className={css.land}>
      <header className={css.top}><a className={css.brand} href="/"><img src={mark} alt="" width={28} height={28} />영상 작업실</a>
        <nav aria-label="사이트 메뉴"><a href={LOOK}>둘러보기</a>{LINKS.filter((l) => l.top).map((l) => <Link key={l.to} href={l.to}>{l.name}</Link>)}</nav></header>
      <section className={css.hero}>
        <h1>출처를 확인하며 만드는 <br />해설 영상</h1>
        <div>
          <p className={css.say}>주제를 적으면 AI가 조사하고 대본을 씁니다. 실제 사진과 영상을 찾아 얹고, 대사마다 어디에서 나온 내용인지 보여 줍니다.</p>
          <div className={css.acts}><a className={cx(ui.button, ui.primary, ui.large)} href={LOOK}>예시로 둘러보기</a>{children}</div>
          <p className={css.small}>사이트 이용은 무료이고, 새 영상을 만들려면 AI 회사의 API 키가 필요합니다. <a href="#need">무엇이 필요한가요?</a></p>
        </div>
      </section>
      <Example />
      {More && <More />}
      <footer className={css.foot}>
        <div><p>영상 작업실은 개인이 만든 포트폴리오 시연 서비스입니다. 판매하는 상품이 없습니다. 미리 알리고 멈추거나 끝낼 수 있습니다.</p>
          <Maker />
          <p>대본과 음성은 AI로 만듭니다. 예시 영상의 사진과 영상은 NASA, 지도는 Natural Earth 자료입니다. NASA가 이 서비스를 추천하거나 보증하지 않습니다.</p></div>
        {LINKS.length > 0 && <nav aria-label="아래 메뉴">{LINKS.map((l) => <Link key={l.to} href={l.to} className={l.to === '/privacy' ? css.strong : undefined}>{l.name}</Link>)}</nav>}
      </footer>
    </div>
  );
}

/** 운영자가 적은 것만 보인다. 적지 않았으면 아무것도 보이지 않는다 */
function Maker() {
  const {operator, contact} = useAbout();
  return operator || contact ? <p>{operator && <>만든 사람: {operator} </>}{contact && <>문의: <a href={`mailto:${contact}`}>{contact}</a></>}</p> : null;
}

type Mode = /** 아직 누르지도 재생되지도 않은 때 */ 'ready' | 'playing' | 'paused' | 'ended';
const sceneAt = (time: number) => Math.max(0, EXAMPLE.findLastIndex((s) => time >= s.from - 0.02));

/** 예시 영상. 1.2초 뒤에 소리 없이 한 번만 재생하고, 장면마다 대사와 근거에서 견줄 곳을 칠한다 */
function Example() {
  const video = useRef<HTMLVideoElement>(null), head = useRef<HTMLElement>(null), strip = useRef<HTMLDivElement>(null);
  const [mode, setMode] = useState<Mode>('ready'), [at, setAt] = useState(0), [sound, setSound] = useState(false), playing = mode === 'playing', scene = EXAMPLE[at]!;

  const play = async (loud: boolean, from?: number) => {
    const el = video.current;
    if (!el) return;
    el.muted = !loud;
    if (from !== undefined) el.currentTime = from;
    // 브라우저가 막으면 첫 장면과 재생 버튼이 그대로 남는다
    try { await el.play(); } catch { return; }
    setSound(loud);
  };
  /** 누른 장면으로 간다. 움직임을 줄였으면 그 장면에서 멈춘다 */
  const go = async (i: number) => {
    const el = video.current!;
    setAt(i);
    if (!el.readyState) { el.preload = 'auto'; el.load(); await new Promise((done) => el.addEventListener('loadedmetadata', done, {once: true})); }
    el.currentTime = EXAMPLE[i]!.from + 0.05;
    if (isCalm()) { el.pause(); setMode('paused'); } else void play(sound);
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
      head.current!.style.left = `${(now / END) * 100}%`;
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
    <section className={cx(css.reel, mode === 'ready' && css.fresh)} data-sheet="" aria-label="예시 영상, 우주로 간 샌드위치">
      <div className={css.up}>
        <video ref={video} className={css.film} src={film} poster={poster} width={1280} height={720} preload="none" muted playsInline tabIndex={-1} aria-label="예시 영상"
          onPlay={() => setMode('playing')} onPause={() => { if (!video.current!.ended) setMode('paused'); }} onEnded={() => setMode('ended')}
          onSeeked={() => { head.current!.style.left = `${(video.current!.currentTime / END) * 100}%`; }} />
        <div className={css.slip} data-paper="">
          {/* 장면이 바뀌면 새로 그려, 대사와 근거를 차례로 칠한다 */}
          <div key={at}><p className={css.line}><Marked text={scene.say} /></p><p className={css.quote}><Marked text={scene.why} second /></p>
            <dl className={css.from}><div><dt>원문</dt><dd>{scene.source}</dd></div><div><dt>화면</dt><dd>{scene.shown}</dd></div></dl></div>
          <div className={css.controls}>
            {mode === 'ended' ? <Button icon="again" onClick={() => void play(true, 0)}>소리와 함께 다시 보기</Button>
              : <><Button icon={playing ? 'pause' : 'play'} onClick={() => (playing ? video.current!.pause() : void play(sound))}>{playing ? '멈추기' : mode === 'paused' ? '이어서 보기' : '재생'}</Button>
                <Button icon="sound" aria-pressed={sound} onClick={() => { const next = !sound; setSound(next); video.current!.muted = !next; }}>{sound ? '소리 끄기' : '소리 켜기'}</Button></>}
            <span aria-label={`${at + 1}번 장면, 모두 ${EXAMPLE.length}개`}>{at + 1} / {EXAMPLE.length}</span>
          </div>
        </div>
      </div>
      <div ref={strip} className={css.strip} role="group" aria-label="예시 영상의 장면"><div>
        {EXAMPLE.map((s, i) => <button key={i} type="button" style={{'--count': s.seconds} as CSSProperties} aria-pressed={i === at} aria-label={`${clock(s.from)}, ${plain(s.say)}`} onClick={() => void go(i)}><img src={s.picture} alt="" width={240} height={135} />{i === at && <i className={css.box} />}</button>)}
        <i ref={head} className={css.head} />
      </div></div>
    </section>
  );
}

export function Marked({text, second}: {text: string; second?: boolean}) {
  const [before, marked, after] = text.split('*');
  return <>{before}{marked !== undefined && <mark className={cx(css.mark, second && css.second)}>{marked}</mark>}{after}</>;
}
export {css as land, Icon};
