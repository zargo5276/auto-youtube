import {useEffect, useRef, useState, type ReactNode} from 'react';
import {Link} from 'wouter';
import {useAbout} from '../about.ts';
import {LINKS} from '../links.ts';
import mark from '../mark.svg';
import {dateText} from '../numbers.ts';
import {SITE, useSigned} from '../site.ts';
import {useTitle} from '../title.ts';
import {cx, ui} from '../ui.tsx';
import css from './info.module.css';

/** 글 화면의 틀: 위의 메뉴, 큰 제목과 요약, 왼쪽의 목차, 아래 메뉴. 로그인했는지와 관계없이 보인다 */
export type Part = {id: string; name: string; body: ReactNode};

export function Frame({title, at, children}: {title: string; at?: string; children: ReactNode}) {
  const signed = useSigned(), heading = useRef<HTMLDivElement>(null);
  useTitle(title);
  // 다른 글로 옮기면 처음부터 보이고, 화면을 읽는 사람도 처음으로 온다
  useEffect(() => { if (!location.hash) { heading.current!.scrollTo(0, 0); heading.current!.focus({preventScroll: true}); } }, [title]);
  return (
    <div ref={heading} className={css.page} tabIndex={-1}>
      <a href="#text" className={css.skip}>본문으로 건너뛰기</a>
      <header className={css.top}>
        <Link href="/" className={css.brand} aria-label="영상 작업실, 처음으로"><img src={mark} alt="" width={28} height={28} />영상 작업실</Link>
        <nav aria-label="사이트 메뉴">{LINKS.filter((l) => l.top || !SITE).map((l) => <Link key={l.to} href={l.to} aria-current={l.to === at ? 'page' : undefined}><span>{l.name}</span></Link>)}</nav>
        <Link href="/" className={cx(ui.button, signed ? ui.primary : ui.line)}>{signed ? '내 영상으로' : '로그인'}</Link>
      </header>
      <main id="text">{children}</main>
      {SITE && <Foot />}
    </div>
  );
}

/** 누가 운영하는지와 아래 메뉴. 첫 화면도 같은 것을 쓴다 */
export function Foot() {
  return <footer className={css.foot}><Who /><nav aria-label="아래 메뉴">{LINKS.map((l) => <Link key={l.to} href={l.to} className={l.to === '/privacy' ? css.strong : undefined}>{l.name}</Link>)}</nav></footer>;
}
function Who() {
  const {operator, contact} = useAbout();
  return <p>영상 작업실은 개인이 만든 포트폴리오 시연 서비스입니다.{operator && <> 운영: {operator}.</>}{contact && <> 문의: <a href={`mailto:${contact}`}>{contact}</a></>}</p>;
}

/** 큰 제목과 한눈에 볼 요약. 요약의 첫 낱말에 형광펜을 긋는다 */
export const Head = ({title, say, points}: {title: string; say?: ReactNode; points?: readonly (readonly [string, string])[]}) => (
  <div className={css.head}>
    <h1>{title}</h1>
    {say && <p className={css.say}>{say}</p>}
    {points && <ul className={css.points}>{points.map(([mark, rest]) => <li key={mark}><mark>{mark}</mark><span>{rest}</span></li>)}</ul>}
  </div>
);

/** 목차가 붙은 긴 글. 읽고 있는 자리를 목차에 표시한다 */
export function Doc({parts}: {parts: readonly Part[]}) {
  const [now, setNow] = useState(parts[0]!.id), body = useRef<HTMLDivElement>(null);
  useEffect(() => {
    // 늦게 받은 글이라 주소의 자리로 직접 옮긴다
    if (location.hash) document.getElementById(decodeURIComponent(location.hash.slice(1)))?.scrollIntoView();
    const root = body.current!.closest(`.${css.page}`)!, all = [...body.current!.children] as HTMLElement[];
    const look = () => {
      const top = root.getBoundingClientRect().top, end = root.scrollTop + root.clientHeight >= root.scrollHeight - 4;
      setNow((end ? all.at(-1)! : all.findLast((el) => el.getBoundingClientRect().top - top < 160) ?? all[0]!).id);
    };
    look();
    root.addEventListener('scroll', look, {passive: true});
    return () => root.removeEventListener('scroll', look);
  }, []);
  return (
    <div className={css.doc}>
      <nav aria-label="목차" className={css.toc}>{parts.map((p) => <a key={p.id} href={`#${p.id}`} aria-current={p.id === now ? 'true' : undefined}><span>{p.name}</span></a>)}</nav>
      <div ref={body} className={css.body}>{parts.map((p) => <section key={p.id} id={p.id}><h2>{p.name}</h2>{p.body}</section>)}</div>
    </div>
  );
}

/** 운영자가 정해야 하는 값. 없으면 지어내지 않고 준비 중이라고 적는다 */
export function Mail({what = '문의 이메일'}: {what?: string}) {
  const {contact} = useAbout();
  return contact ? <a href={`mailto:${contact}`}>{contact}</a> : <>{what}(준비 중)</>;
}
export const Operator = () => <>{useAbout().operator ?? '(이름 준비 중)'}</>;
export function Starts({of}: {of: 'terms' | 'privacy'}) {
  const {starts, [of]: edition} = useAbout();
  return <p className={css.edition}>{edition}판. {starts ? `${dateText(starts)}부터 시행합니다.` : '시행일은 준비 중입니다. 정해지면 이 자리에 적습니다.'}</p>;
}
/** 넓은 표. 휴대전화에서는 줄마다 이름을 붙여 쌓는다 */
export const Table = ({head, rows}: {head: readonly string[]; rows: readonly (readonly ReactNode[])[]}) => (
  <table className={css.table}><thead><tr>{head.map((h) => <th key={h}>{h}</th>)}</tr></thead><tbody>{rows.map((r, i) => <tr key={i}>{r.map((c, k) => (k ? <td key={k} data-name={head[k]}>{c}</td> : <th key={k} scope="row">{c}</th>))}</tr>)}</tbody></table>
);
export const Out = ({to, children}: {to: string; children: ReactNode}) => <a href={to} target="_blank" rel="noreferrer">{children}</a>;
