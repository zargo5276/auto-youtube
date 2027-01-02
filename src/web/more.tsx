import {useEffect, useRef, useState, type CSSProperties} from 'react';
import {Link} from 'wouter';
import {END, EXAMPLE, film, plain} from './example.ts';
import {land, LOOK, Marked} from './landing.tsx';
import {LINKS} from './links.ts';
import {isCalm} from './media.ts';
import css from './more.module.css';
import {moveInto} from './morph.ts';
import {byMouse, LiveClip, Loop, picture} from './picture.tsx';
import rocket from './sample/clip-launch.mp4';
import {Button, cx, Icon, ui} from './ui.tsx';

/** 첫 화면의 아래쪽: 한 줄이 영상이 되는 이어지는 장면, 직접 표시해 보는 인화지, 맞는 분, 다른 점, 못하는 것, 필요한 것 */
const PHOTOS = import.meta.glob<string>('./sample/more/*.webp', {eager: true, import: 'default'}), photo = (name: string) => PHOTOS[`./sample/more/${name}.webp`]!;
export const More = () => <><Story /><Try /><Who /><Different /><Limit /><Need /></>;

/* ───────── 이어지는 장면 ───────── */

const STORY = [
  ['주제', '한 줄만 적으면 됩니다.', '비워 두면 AI가 주제를 추천합니다.'],
  ['대본', 'AI가 조사한 내용으로 대사를 씁니다.', '한 문장씩 고치거나 다시 쓸 수 있습니다.'],
  ['근거', '대사마다 원문을 나란히 놓습니다.', '“두 시간쯤 뒤”는 NASA 글의 “Nearly two hours into the flight”에서 왔습니다.'],
  ['자료', '찾아온 사진에서 하나를 고릅니다.', '헬멧 쓴 사진은 여섯 장이지만 세 장은 다른 사람입니다. 그래서 직접 보고 정합니다.'],
  ['편집', '자막과 움직임, 색감을 입힙니다.', '장면은 더빙 길이에 맞춰 타임라인에 놓입니다.'],
  ['완성', '그 한 줄이 영상의 17초 자리에 들어갔습니다.', '영상, 자막 파일, 자료 출처를 함께 받습니다.'],
] as const;
/** 이 이야기가 따라가는 대사 */
const MINE = 6, GRID = ['21881', '20604', '24721', '18733', '23485', '19228', '20605', '13391', '24719', '20632', '23489', '17337'], ORDER = [3, 7, 1, 9, 4, 0, 6, 10, 2, 8, 5, 11];

/** 대사 한 줄이 스크롤을 따라 대본, 근거, 사진, 편집, 완성 영상이 된다. 기본 모습은 완성이고, 스크롤에 맞춘 움직임을 아는 브라우저에서만 앞의 모습을 거친다 */
function Story() {
  const end = useRef<HTMLVideoElement>(null), head = useRef<HTMLElement>(null), last = useRef<HTMLElement>(null), start = EXAMPLE[MINE]!.from + 0.12;
  useEffect(() => {
    const el = end.current!, live = !isCalm() && CSS.supports('animation-timeline:view()');
    let frame = 0;
    const follow = () => { if (head.current) head.current.style.left = `${((el.currentTime || start) / END) * 100}%`; if (!el.paused) frame = requestAnimationFrame(follow); };
    const ready = () => { if (el.currentTime === 0) el.currentTime = start; };
    el.addEventListener('play', follow); el.addEventListener('seeked', follow); el.addEventListener('loadedmetadata', ready);
    // 고른 한 줄이 들어간 자리부터 진짜 영상이 이어서 재생된다
    const near = new IntersectionObserver(([e]) => { if (e!.isIntersecting && el.preload !== 'auto') el.preload = 'auto'; });
    const done = new IntersectionObserver(([e]) => { if (e!.isIntersecting && live) void el.play().catch(() => {}); else el.pause(); }, {rootMargin: '-30% 0px -30%'});
    near.observe(el); done.observe(last.current!);
    return () => { cancelAnimationFrame(frame); near.disconnect(); done.disconnect(); };
  }, []);
  // 이 그림들은 내려 보지 않으면 쓰이지 않는다. 내리기 시작하거나 자리가 보이면 받는다
  const box = useRef<HTMLElement>(null), [seen, setSeen] = useState(false);
  useEffect(() => {
    const on = () => setSeen(true), shown = new IntersectionObserver(([e]) => { if (e!.isIntersecting) on(); });
    shown.observe(box.current!); addEventListener('scroll', on, {capture: true, once: true, passive: true});
    return () => { shown.disconnect(); removeEventListener('scroll', on, {capture: true}); };
  }, []);
  const later = (src: string) => (seen ? src : undefined);
  const again = () => { const el = end.current!; el.muted = false; el.currentTime = 0; void el.play(); };
  return (
    <section ref={box} className={css.story}>
      <div className={css.words}><h2>위 영상의 한&nbsp;줄은 이렇게 만들어졌습니다</h2>{STORY.map(([name, what, more], i) => <section key={name} ref={i === 5 ? last : undefined}><h3>{name}</h3><p>{what}</p><p>{more}</p></section>)}</div>
      <div className={css.stage} data-sheet=""><div className={css.board}>
        <div className={css.layer} aria-hidden="true">
          <div className={css.paper} />
          <p className={css.ask}>어떤 영상을 만들까요?</p><i className={css.rule} /><p className={css.given}><span>가로 영상</span><span>약 30초</span><span>더빙 포함</span></p>
          <p className={css.topic}>우주로 간 샌드위치</p>
          <ol className={css.list}>{EXAMPLE.map((s, i) => <li key={i} className={i === MINE ? css.gap : undefined}>{plain(s.say)}</li>)}</ol>
          <div className={css.proof}><b>NASA History, 제미니 3호 샌드위치 사건의 뒷이야기</b><Marked text={EXAMPLE[MINE]!.quote} /></div>
          <div className={css.photos}>{GRID.map((g, k) => <span key={g} className={g === '19228' ? css.mine : undefined} style={{'--k': ORDER[k]} as CSSProperties}><img src={later(photo(g))} alt="" loading="lazy" /></span>)}</div>
          <div className={css.hit}><img src={later(photo('19228-large'))} alt="" loading="lazy" /></div><div className={css.pick}><Loop /></div><div className={css.caption} />
          <p className={css.me}><Marked text={EXAMPLE[MINE]!.say} /></p>
          <div className={css.track}>{EXAMPLE.map((s, i) => <span key={i} style={{'--n': s.seconds, '--k': i} as CSSProperties}><img src={later(s.picture)} alt="" loading="lazy" /></span>)}<i ref={head} style={{left: `${(start / END) * 100}%`}} /></div>
        </div>
        <div className={cx(css.layer, css.front)}>
          <div className={css.final}><video ref={end} src={film} poster={later(photo('19228-large'))} muted playsInline preload="none" aria-label="완성된 예시 영상" onClick={() => (end.current!.paused ? void end.current!.play() : end.current!.pause())} /></div>
          <div className={css.out}><Button icon="sound" onClick={again}>소리와 함께 처음부터 보기</Button><span>MP4, 자막 SRT, 자료 출처 TXT</span></div>
        </div>
      </div></div>
    </section>
  );
}

/* ───────── 직접 표시해 보는 인화지 ───────── */

const LINE = EXAMPLE[5]!.say;
const TRY: {photo: string; clip?: boolean; name: string; about: string; credit: string}[] = [
  {photo: 'launch', clip: true, name: '제미니 3호 발사', about: '영상 클립. 제미니 3호가 떠오르는 순간입니다.', credit: 'NASA HD 049'},
  {photo: '21881', name: '발사대의 제미니 3호', about: '발사 전의 모습입니다. 아래에 촬영하는 사람이 서 있습니다.', credit: 'NASA S65-21881'},
  {photo: '21520', name: '멀리서 본 발사', about: '1965년 3월 23일 오전 9시 24분의 발사를 멀리서 찍은 사진입니다.', credit: 'NASA S65-21520'},
  {photo: '20994', name: '발사대로 걸어가는 승무원', about: '같은 날이지만 떠오르기 전입니다.', credit: 'NASA S65-20994'},
  {photo: '17337', name: '우주선과 로켓을 잇는 작업', about: '발사 한 달 전인 1965년 2월의 모습입니다.', credit: 'NASA S65-17337'},
  {photo: '21090', name: '출입문이 닫힌 우주선', about: '두 사람이 안에서 기다리는 모습입니다. 로켓은 보이지 않습니다.', credit: 'NASA S65-21090'},
];
function Try() {
  const [picked, pick] = useState<number | null>(null), [shown, show] = useState<number | null>(null), slot = useRef<HTMLDivElement>(null), wait = useRef(0), now = shown === null ? null : TRY[shown]!;
  useEffect(() => () => clearTimeout(wait.current), []);
  const choose = (i: number, cell: HTMLElement) => {
    pick(i);
    clearTimeout(wait.current);
    // 선을 다 그은 뒤에 그 사진이 대사 위로 들어간다. 키보드로 고르면 바로 들어간다
    if (byMouse() && !isCalm()) wait.current = window.setTimeout(() => moveInto(() => show(i), cell, () => slot.current), 400);
    else show(i);
  };
  return (
    <section className={css.try} data-sheet="">
      <h2>이 대사에 맞는 장면을 직접 골라 보세요</h2><p className={css.lead}>AI가 먼저 골라 두고, 사람이 확인해 바꿉니다. 여섯 가지 모두 NASA의 실제 자료입니다.</p>
      <div className={css.two}>
        <div><div ref={slot} className={cx(css.slot, !now && css.empty)}>{now ? <>
          <span key={shown} className={cx(css.going, shown! % 2 && css.pan)}><img src={photo(now.photo)} alt="" />{now.clip && !isCalm() && <video src={rocket} autoPlay muted loop playsInline />}</span>
          <i className={css.shade} /><span className={css.credit}>{now.credit}</span><span className={css.sub}>{plain(LINE)}</span></> : <span>고른 장면이 여기에 들어갑니다</span>}</div>
          <div className={css.note} data-paper="" aria-live="polite"><p className={land.line}>{now ? <Marked key={shown} text={LINE} /> : plain(LINE)}</p>{now ? <><p>{now.about}</p><p className={ui.s}>{now.name}, {now.credit}</p></> : <p className={ui.s}>사진을 하나 누르면 이 대사 위에 들어갑니다.</p>}</div></div>
        <div className={cx(css.picks, picked !== null && css.chosen)}>{TRY.map((t, i) => (
          <button key={t.photo} type="button" aria-pressed={i === picked} onClick={(e) => choose(i, e.currentTarget.firstElementChild as HTMLElement)}>
            <span className={cx(css.shot, !t.clip && picture.moving)} data-move={i % 2 ? 'in' : 'pan'}><img src={photo(t.photo)} alt="" loading="lazy" />{t.clip && <LiveClip src={rocket} />}</span><span className={css.name}>{t.name}</span>{i === picked && <Loop seed={i} />}
          </button>))}</div>
      </div>
    </section>
  );
}

/* ───────── 글로 말하는 곳 ───────── */

const Who = () => (
  <section className={css.who}><h2>역사, 과학, 사건을 해설하는 영상을 혼자 만드는 분께 맞습니다. 사진을 찾고, 사실을 확인하고, 출처를 적는 일이 오래 걸릴 때 쓰세요.</h2>
    <div><h3>이런 분께는 맞지 않습니다</h3><p>짧은 시간에 많은 영상을 찍어 내려는 분. 장면과 사실을 직접 확인해야 완성됩니다.</p></div></section>
);

const PAIRS = [6, 8, 10, 12], BILL = [[0, '20428', 'https://images.nasa.gov/details/s65-20428'], [5, 'launch', 'https://images.nasa.gov/'], [6, '19228', 'https://images.nasa.gov/details/s65-19228'], [9, '18713', 'https://images.nasa.gov/details/s65-18713']] as const;
function Different() {
  const [at, setAt] = useState(PAIRS[0]!), scene = EXAMPLE[at]!;
  return (
    <section className={css.diff}><h2>만든 뒤에도 어디에서 왔는지 말할 수 있습니다</h2>
      <div className={css.first}><div><h3>대사마다 근거가 붙습니다</h3><p>숫자와 이름이 든 문장은 원문과 함께 확인합니다. 근거가 없으면 다음 단계로 넘어가지 않습니다.</p></div>
        <div className={css.pair}><ul>{PAIRS.map((i) => <li key={i}><button type="button" aria-pressed={i === at} onClick={() => setAt(i)}>{plain(EXAMPLE[i]!.say)}</button></li>)}</ul>
          <div key={at} aria-live="polite"><p><Marked text={scene.why} /></p><p lang="en"><Marked text={scene.quote} second /></p><p className={ui.s}>{scene.source}</p></div></div></div>
      <div className={css.second}><ul className={css.bill}>{BILL.map(([i, name, url]) => { const [title, credit] = EXAMPLE[i]!.shown.split('. ')[0]!.split(', ').reduce<[string, string]>((all, part, n, {length}) => (n === length - 1 ? [all[0], part] : [[all[0], part].filter(Boolean).join(', '), '']), ['', '']); return <li key={name}><img src={photo(name)} alt="" loading="lazy" /><span><b>{title}</b><span className={ui.s}>{credit}, 출처 표시</span></span><a href={url} target="_blank" rel="noreferrer">원본 페이지</a></li>; })}</ul>
        <div><h3>사진마다 출처가 남습니다</h3><p>원래 주소, 만든 사람, 이용 조건을 완성 영상과 함께 받습니다. 설명 글에 바로 붙여 넣을 수 있습니다.</p></div></div>
    </section>
  );
}

const ASK = [3, 5, 8, 11, 14, 16, 18], NONE = [9, 15];
const Limit = () => (
  <section className={css.limit} data-sheet=""><div><h2>맞는 자료가 없으면 없다고 말합니다</h2><p>AI가 고른 사진이 대사와 맞지 않을 수 있습니다. 시험한 영상 한 편에서는 20장면 중 18장면에 자료를 찾았고, 그중 7장면은 확인이 필요하다고 표시했습니다. 그래서 완성하기 전에 직접 보게 합니다.</p></div>
    <div><div className={css.twenty} role="img" aria-label="20장면 가운데 11장면은 찾음, 7장면은 확인 필요, 2장면은 자료 없음">{Array.from({length: 20}, (_, i) => <i key={i} className={ASK.includes(i) ? css.unsure : NONE.includes(i) ? css.missing : undefined}>{ASK.includes(i) && <Icon name="flag" />}</i>)}</div>
      <p className={css.key}><span><i />찾음 11</span><span><i className={css.unsure} />확인 필요 7</span><span><i className={css.missing} />자료 없음 2</span></p></div></section>
);

const Need = () => (
  <section className={css.need} id="need"><h2>새 영상을 만들려면 API&nbsp;키 두&nbsp;개가 필요합니다</h2>
    <table><tbody>
      <tr><th scope="row">글을 쓸 AI</th><td>Gemini, OpenAI, Claude 가운데 하나의 API 키. 주소를 직접 넣어 다른 AI를 쓸 수도 있습니다. Gemini는 카드 없이 무료로 시작할 수 있지만 하루에 쓸 수 있는 양이 정해져 있습니다.</td><td>무료 또는 쓴 만큼</td></tr>
      <tr><th scope="row">웹 검색</th><td>근거를 찾을 때 쓰는 Tavily 키. 무료로 시작할 수 있습니다.</td><td>무료로 시작</td></tr>
      <tr><th scope="row">PC</th><td>대본, 자료, 편집은 PC에서 합니다. 휴대전화에서는 주제를 적고, 보고, 완성 영상을 받을 수 있습니다.</td><td /></tr>
      <tr><th scope="row">이 사이트</th><td>결제 기능이 없습니다. 기본 AI 음성과 영상 만들기, 저장은 무료입니다.</td><td>0원</td></tr>
    </tbody></table>
    <div className={css.end}><a className={cx(ui.button, ui.primary, ui.large)} href={LOOK}>예시로 둘러보기</a>{LINKS.filter((l) => l.to === '/pricing').map((l) => <Link key={l.to} className={cx(ui.button, ui.line, ui.large)} href={l.to}>{l.name} 보기</Link>)}</div></section>
);
