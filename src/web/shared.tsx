import './fonts/studio.css';
import {useQuery} from '@tanstack/react-query';
import {useEffect, useRef, useState} from 'react';
import {Link} from 'wouter';
import type {SharedPage} from '../server/share.ts';
import {call} from './about.ts';
import {Info} from './info/Info.tsx';
import mark from './mark.svg';
import css from './shared.module.css';
import {useTitle} from './title.ts';
import {clock, Spinner} from './ui.tsx';

/** 보기 전용 공유 페이지. 로그인하지 않은 사람이 완성 영상과 문장별 근거, 자료 출처를 본다. 고치는 것도, 작업실로 가는 길도 없다 */
type Line = SharedPage['lines'][number];
type Source = Line['sources'][number];

export function Shared({token}: {token: string}) {
  const {data, error, isPending} = useQuery({queryKey: ['shared', token], queryFn: () => call<SharedPage>(`/api/shared/${token}`), retry: false, staleTime: 0, refetchOnWindowFocus: true});
  if (isPending) return <main className={css.wait}><Spinner /></main>;
  return error || !data ? <Info at="missing" /> : <Page page={data} film={`/api/shared/${token}/film`} />;
}

function Page({page, film}: {page: SharedPage; film: string}) {
  useTitle(page.title);
  const video = useRef<HTMLVideoElement>(null), [at, setAt] = useState(0), [lost, setLost] = useState<string | null>(null), line = page.lines[at];
  useEffect(() => {
    const el = video.current; if (!el) return; const look = () => setAt(Math.max(0, page.lines.findLastIndex((l) => l.start <= el.currentTime + 0.05)));
    for (const e of ['timeupdate', 'seeked']) el.addEventListener(e, look);
    return () => { for (const e of ['timeupdate', 'seeked']) el.removeEventListener(e, look); };
  }, [page]);
  /** 영상 칸은 까닭을 알려 주지 않는다. 한 바이트만 물어 서버가 적은 말을 보인다 */
  const why = async () => {
    const said = await fetch(film, {headers: {range: 'bytes=0-0'}}).then((r) => (r.ok ? null : r.json())).catch(() => null) as {error?: {message: string; next: string}} | null;
    setLost(said?.error ? `${said.error.message}. ${said.error.next}` : '영상을 열 수 없습니다. 인터넷 연결을 확인하고 화면을 새로 고쳐 주세요.');
  };
  const go = (to: Line) => { const el = video.current; if (!el) return; el.currentTime = to.start + 0.01; void el.play().catch(() => {}); el.scrollIntoView({block: 'nearest'}); };
  const based = page.lines.filter((l) => l.sources.length).length;
  return (
    <div className={css.page} tabIndex={-1}>
      <header className={css.top}><Link href="/"><img src={mark} alt="" width={28} height={28} />영상 작업실</Link><span>보기 전용</span></header>
      <main>
        <div className={css.stage} data-sheet="" data-tall={page.format === 'short' || undefined}>
          <div className={css.film}>{lost ? <p role="status">{lost}</p> : <video ref={video} src={film} controls playsInline preload="metadata" controlsList="nodownload" aria-label={`영상: ${page.title}`} onError={() => void why()} />}</div>
          <div className={css.now}>
            <h1>{page.title}</h1>
            {line && <div key={at} className={css.say}><span>{clock(line.start)}{line.section && ` ${line.section}`}</span><p>{line.text}</p>{line.sources[0] ? <From source={line.sources[0]} /> : <p className={css.none}>이야기를 잇는 문장이라 따로 둔 근거가 없습니다.</p>}</div>}
          </div>
        </div>
        <section className={css.lines} aria-labelledby="lines">
          <h2 id="lines">문장별 근거</h2>
          <p>{page.lines.length}문장 가운데 {based}문장에 근거를 연결했습니다. 시각을 누르면 그 문장부터 재생합니다.</p>
          <ol>{page.lines.map((l, i) => (
            <li key={i} aria-current={i === at ? 'true' : undefined}>
              <button type="button" aria-label={`${clock(l.start)}부터 재생`} onClick={() => go(l)}>{clock(l.start)}</button>
              <p><mark>{l.text}</mark></p>
              <div>{l.sources.map((s, n) => <From key={n} source={s} />)}</div>
            </li>
          ))}</ol>
        </section>
        <section className={css.credits} aria-labelledby="credits">
          <h2 id="credits">자료 출처</h2>
          <ul>{page.credits.map((c, i) => <li key={i}><b>{c.title}</b><span>{[c.by, c.license_url ? null : c.license, c.ai && 'AI로 만듦'].filter(Boolean).join(', ')}{c.license_url && <>{c.by && ', '}<a href={c.license_url} target="_blank" rel="noreferrer">{c.license}</a></>}</span>{c.url && <a href={c.url} target="_blank" rel="noreferrer">원본 페이지</a>}<i>{c.starts.map(clock).join(', ')}</i></li>)}</ul>
          {page.notes.map((n) => <p key={n}>{n}</p>)}
        </section>
      </main>
      <footer className={css.foot}><p>출처를 확인하며 만드는 해설 영상, 영상 작업실에서 만들었습니다.</p><nav aria-label="아래 메뉴"><Link href="/contact">이 영상에 문제가 있다면 문의</Link><Link href="/">첫 화면</Link></nav></footer>
    </div>
  );
}

const From = ({source: s}: {source: Source}) => (
  <figure className={css.from}>
    {(s.ko ?? s.quote) && <blockquote>{s.ko ?? s.quote}</blockquote>}
    {s.ko && s.quote && <blockquote className={css.original} lang="en">{s.quote}</blockquote>}
    <figcaption>{s.url ? <a href={s.url} target="_blank" rel="noreferrer">{s.title?.startsWith(s.name) ? s.title : [s.name, s.title].filter(Boolean).join(', ')}</a> : s.name}</figcaption>
  </figure>
);
