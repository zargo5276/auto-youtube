import {useEffect, useLayoutEffect, useRef, useState} from 'react';
import {Link} from 'wouter';
import {CHAPTER, chapterText, chapterTrouble} from '../../chapters.ts';
import {moneyText} from '../../models.ts';
import {VOICE_NOTE, voiceIn} from '../../my-voice.ts';
import {LIMITS} from '../../look.ts';
import {claimWarning} from '../../shorts.ts';
import {act, aiNotice, filmLeft, server, useHome, useSettings} from '../api.ts';
import {makeFilm, mediaOf, NextAction, staleLines, Unsearched} from '../board.tsx';
import {download} from '../draw.ts';
import {DrawNote} from '../drawing.tsx';
import {ProjectFrame} from '../frame.tsx';
import {usePlayKeys} from '../keys.tsx';
import {isCalm} from '../media.ts';
import {AiNote, part, SOURCES, Tabs, Thumb, Todo} from '../parts.tsx';
import {Fit, nextRate, stage, useFilm, useStage, useVideo} from '../player.tsx';
import {useCurrent} from '../project.tsx';
import {DRAWS, SITE} from '../site.ts';
import {FilmStrip} from '../timeline.tsx';
import {isTour, viewOnly} from '../tour.tsx';
import {alarm, Button, clock, cx, dayText, Icon, Notice, sizeText, Spinner, toast, ui} from '../ui.tsx';
import css from './Done.module.css';
import {ShareButton} from './Share.tsx';
import {Thumbnail} from './Thumbnail.tsx';

/** 만드는 중, 멈춤, 완성 */
export function Done() {
  const t = useCurrent(), {job, film} = t.data, made = useRef(false);
  // 만드는 것을 지켜보던 사람에게만 완성 영상이 나타나는 움직임을 보인다
  if (t.running === 'render') { made.current = true; return <Making />; }
  if (job?.kind === 'render' && ['failed', 'interrupted', 'limited'].includes(job.state)) return <Making stopped />;
  return film ? <Finished film={film} just={made.current} /> : null;
}

/* ───────── 만드는 중과 멈춤 ───────── */

const STEPS = ['장면을 영상 템플릿에 넣기', '자막과 음성 맞추기', '영상 점검', '설명 작성'], NAMES = ['장면 합성', '자막과 음성 맞추기', '영상 점검', '설명 작성'];
function Making({stopped}: {stopped?: boolean}) {
  const t = useCurrent(), {data} = t, {job, project, view} = data, total = view.board.length, done = Math.min(total, job?.total ? job.done : 0), row = view.board[Math.min(total - 1, done)]!, {picked} = mediaOf(data, row), props = useFilm(data), {control} = useStage(props), ahead = stopped ? null : job?.ahead ?? null;
  const {message, next} = job?.error ?? {message: DRAWS ? '영상 만들기가 중간에 멈췄습니다' : '작업실이 꺼져 영상 만들기가 중간에 멈췄습니다', next: '이어서 만들 수 있습니다.'};
  return (
    <ProjectFrame quiet strip={<FilmStrip {...{props, control}} still at={row.id} onPick={() => {}} />} action={stopped ? <Button look="primary" icon="play" disabled={t.running !== null} onClick={() => makeFilm(t)}>이어서 만들기</Button> : <Button look="primary" icon="down" disabled>다운로드</Button>}>
      <div className={css.done}>
        <section data-sheet="" className={stage.stage}><div className={stage.bar}><b>{project.title}</b></div><Fit tall={project.format === 'short'}>{picked?.thumb && <img className={cx(css.still, stopped && css.dim)} src={`/api/media/${t.id}/thumb/${picked.id}`} alt="" />}</Fit></section>
        <aside className={cx(part.pane, part.right)}>
          <div className={part.head}><h2>{stopped ? '영상 만들기가 멈췄습니다' : ahead !== null ? '차례를 기다리고 있습니다' : '영상을 만들고 있습니다'}</h2><span className={ui.gap} />{!stopped && <Spinner told />}</div>
          <div className={part.scroll}>
            {stopped && <Notice tone="bad" icon="warn" title={message}>{next} 완료한 장면과 선택한 자료는 그대로 있습니다.</Notice>}
            {ahead !== null && <div style={{marginBottom: 14}}><Notice icon="clock" title={`앞에 ${ahead}명이 있습니다`}>서버는 더빙과 영상 만들기를 한 번에 하나씩 합니다. 차례가 되면 저절로 시작합니다.</Notice></div>}
            {ahead === null && <><p style={{marginTop: stopped ? 14 : 0}}><b>{total}개 장면 중 {done}개 완료</b></p>
            <div className={part.progress} style={{marginBottom: 14}}><i style={{width: `${(done / total) * 100}%`}} /></div></>}
            {stopped ? <><h3 style={{marginTop: 18}}>해결 방법</h3><ol className={part.todo}>{[DRAWS ? 'PC의 Chrome이나 Edge에서 이 화면을 엽니다' : '다른 프로그램을 닫습니다', '이어서 만들기를 누릅니다', ...(DRAWS ? ['끝날 때까지 창을 열어 둡니다'] : [])].map((x, i) => <li key={x} className={part.now}><em>{i + 1}</em><span>{x}</span></li>)}</ol></>
              : <><Todo steps={data.project.publish ? STEPS.slice(0, 3) : STEPS} at={ahead !== null ? -1 : Math.max(0, NAMES.indexOf(job?.step ?? ''))} />{job?.log.map((l) => <p key={l.at} className={ui.s}>{l.text}</p>)}<DrawNote /></>}
          </div>
          <div className={part.foot}>{stopped ? <><Button look="primary" icon="play" disabled={t.running !== null} onClick={() => makeFilm(t)}>이어서 만들기</Button><Button onClick={() => t.go('scenes')}>장면 보기</Button></> : <Button size="small" icon="x" onClick={t.stop}>중지</Button>}</div>
        </aside>
      </div>
    </ProjectFrame>
  );
}

/* ───────── 완성 ───────── */

type Film = NonNullable<ReturnType<typeof useCurrent>['data']['film']>;
/** 복사하면 버튼의 그림이 2초 동안 체크로 바뀐다 */
function Copy({text, done, look, children}: {text: string; done: string; look?: 'primary'; children: string}) {
  const [copied, setCopied] = useState(0);
  useEffect(() => { if (!copied) return; const timer = setTimeout(() => setCopied(0), 2000); return () => clearTimeout(timer); }, [copied]);
  const copy = async () => { try { await navigator.clipboard.writeText(text); setCopied(Date.now()); toast(done); } catch { alarm('복사하지 못했습니다. 글을 선택해 Ctrl+C를 눌러 주세요'); } };
  return <Button look={look} className={copied ? css.copied : undefined} icon={copied ? 'check' : 'copy'} onClick={copy}>{children}</Button>;
}
/** 유튜브 설명의 글자 수 한도 */
const LIMIT = 5000;

function Finished({film, just}: {film: Film; just: boolean}) {
  const t = useCurrent(), {data} = t, left = filmLeft(data), notice = aiNotice(data), fresh = data.state.status === 'done', [tab, setTab] = useState<'up' | 'thumb' | 'src' | 'file'>('up'), info = useRef<HTMLElement>(null), link = (what: string, save = '') => `/api/media/${t.id}/film/${what}?${save}v=${encodeURIComponent(film.made)}`;
  const props = useFilm(data), ref = useRef<HTMLVideoElement>(null), draft = useStage(props, 0, fresh), video = useVideo(ref, fresh ? link('mp4') : null), control = fresh ? video : draft.control, [rate, setRate] = useState(1);
  const save = (what: string) => download(link(what, 'save=1&')), {title} = t.project, publish = t.project.publish, chapters = data.project.format === 'short' ? '' : chapterText(t.project.chapters, data.chapters, film.seconds), all = [publish?.description, chapters, VOICE_NOTE[voiceIn(film, t.project.voice)], notice?.scenes.length && `${notice.scenes.map((n) => `${n}번`).join(', ')} 장면의 그림은 AI로 만들었습니다.`, data.credit_text].filter(Boolean).join('\n\n');
  const [keeping, setKeeping] = useState(false);
  /** 폴더를 지금 영상에 맞춘 뒤 열거나 하나로 묶어 받는다 */
  const keep = async (open: boolean) => { setKeeping(true); await t.settle(); const made = await act(server.projects[':p'].keep.$post({param: {p: t.id}, json: {open}})); await t.refresh(); setKeeping(false); if (made && !open) download(`/api/media/${t.id}/keep.zip`); };
  const speed = () => { const next = nextRate(rate); setRate(next); draft.setRate(next); if (ref.current) ref.current.playbackRate = next; };
  usePlayKeys(control);
  // 지켜보던 사람에게는 타임라인의 장면이 차례로 밝아진다
  useLayoutEffect(() => { if (just && !isCalm()) document.querySelectorAll('footer [data-clips]>*').forEach((el, i) => el.animate([{opacity: 0}, {opacity: 1}], {duration: 320, delay: 700 + Math.min(i, 40) * 45, easing: 'ease-out', fill: 'backwards'})); }, []);
  const busy = keeping || t.running !== null;
  const copyAll = (look?: 'primary') => <Copy look={look} text={`${title}\n\n${all}`} done="제목, 설명, 출처를 복사했습니다">제목과 설명 복사</Copy>, copyCredits = <Copy text={data.credit_text} done={fresh ? '출처를 복사했습니다' : '수정 전 영상의 출처를 복사했습니다'}>출처 복사</Copy>;
  const collect = fresh ? <Button icon={SITE ? 'down' : 'fold'} disabled={busy} onClick={() => keep(!SITE)}>{SITE ? '모두 다운로드(ZIP)' : '저장 폴더 열기'}</Button> : <Button icon="down" onClick={() => save('mp4')}>수정 전 영상 다운로드</Button>;
  return (
    <ProjectFrame action={fresh ? <Button look="primary" icon="down" onClick={() => save('mp4')}>다운로드</Button> : <NextAction />} strip={<FilmStrip {...{props, control}} fonts={draft.fonts} onPick={(id) => { const row = data.view.board.find((b) => b.id === id); if (row) control.seek(row.start); }} />}>
      <div className={cx(css.finished, just && css.just)} data-stack>
        <div className={css.top} data-sheet="">
          <section className={stage.stage} aria-label="완성 영상">{fresh ? <Fit tall={data.project.format === 'short'}><video ref={ref} poster={isTour(t.id) ? undefined : `/api/media/${t.id}/poster?v=${encodeURIComponent(film.made)}`} src={link('mp4')} preload="auto" playsInline aria-label={`완성 영상: ${title}`} onClick={control.toggle} /></Fit> : draft.stage}</section>
          <div className={css.about}>
            {!fresh && <span className={cx(ui.tag, ui.tagAsk)}>수정한 내용의 미리보기</span>}
            <h2><mark>{title}</mark></h2>
            <p>{clock(film.seconds)}, {data.view.board.length}장면, {data.project.format === 'short' ? '1080×1920' : '1920×1080'}, {sizeText(film.size)} <Button size="small" look="ghost" aria-label={`재생 속도 ${rate}배속`} onClick={speed}>{rate}배속</Button></p>
            {left && <p>서버에서 지우는 날: {dayText(left.until)}, {left.days_left}일 남음</p>}
            {/* 휴대전화에서는 아래에 붙어 있는 줄이 이 일을 한다 */}
            <div className={cx(css.acts, css.pc)} role="group" aria-label="올릴 때 쓰는 것">
              <h3>올릴 때 쓰는 것</h3>
              {copyAll('primary')}
              {copyCredits}
              <Button icon="list" onClick={() => save('srt')}>자막 다운로드(SRT)</Button>
              {/* 아래의 “파일”을 열면 같은 버튼이 설명과 함께 있다 */}
              <span className={cx(css.collect, fresh && tab === 'file' && css.away)}>{collect}</span>
            </div>
            <div className={cx(css.acts, css.pc)} role="group" aria-label="이어서 하기">
              <h3>이어서 하기</h3>
              {fresh && data.project.format === 'long' && <Button icon="port" disabled={t.running !== null} onClick={() => (isTour(t.id) ? viewOnly() : t.go('shorts'))}>쇼츠로 바꾸기</Button>}
              <ShareButton {...{fresh, busy}} />
              <Button icon="cl" onClick={() => t.go('edit')}>편집으로 돌아가기</Button>
            </div>
          </div>
        </div>
        <aside ref={info} className={css.info}>
          <Tabs value={tab} options={[{value: 'up', text: '업로드 정보', icon: 'up'}, {value: 'thumb', text: '썸네일', icon: 'photo'}, {value: 'src', text: '출처', icon: 'link'}, {value: 'file', text: '파일', icon: 'file'}]} onChange={(to) => { setTab(to); /* 썸네일은 크다. 그림과 다운로드 버튼이 함께 보이게 올린다 */ if (to === 'thumb') info.current?.scrollIntoView({block: 'start', behavior: isCalm() ? 'auto' : 'smooth'}); }} />
          <p className={css.note}>자막과 자료 편집은 PC에서 열어 주세요.</p>
          <div className={part.scroll} key={tab}>{tab === 'up' && notice && <p className={css.ai}>{notice.text}</p>}{data.kept?.error && <div style={{marginBottom: 14}}><Notice tone="bad" icon="warn" title={data.kept.error.message}>{data.kept.error.next} 만든 영상은 그대로 있고, 아래의 다운로드도 됩니다.<div className={part.row} style={{marginTop: 8}}><Button size="small" icon="redo" disabled={keeping || t.running !== null} onClick={() => keep(!SITE)}>{SITE ? '다시 모아 다운로드(ZIP)' : '다시 모으기'}</Button>{keeping && <Spinner />}</div></Notice></div>}{tab === 'up' ? <Upload {...{film, fresh}} length={all.length} /> : tab === 'thumb' ? <Thumbnail seconds={film.seconds} /> : tab === 'src' ? <Sources fresh={fresh} /> : <Files {...{film, fresh, save, keep, keeping}} />}</div>
          <div className={part.foot}>
            {tab === 'src' ? copyCredits : copyAll()}
            {(!fresh || tab !== 'file') && collect}
          </div>
        </aside>
      </div>
    </ProjectFrame>
  );
}

function Upload({film, fresh, length}: {film: Film; fresh: boolean; length: number}) {
  const t = useCurrent(), {data} = t, {title, publish} = t.project, voice = voiceIn(film, t.project.voice), stale = staleLines(data).length, [offer, setOffer] = useState<string | null>(null), writing = t.busy === 'publish';
  /** 이 영상에서 AI로 만든 것이 나오는 장면의 번호 */
  const ai = [...new Set(data.film_credits.filter((c) => c.ai).flatMap((c) => c.scenes))].toSorted((a, b) => a - b);
  /** 넣은 음악. AI로 만들었는지는 이용자가 적은 것이라 지금 값을 본다 */
  const songs = data.film_credits.filter((c) => c.source === 'music').map((c) => ({title: c.title, ai: data.sounds.find((s) => s.id === c.id)?.ai ?? 'unknown'})), titles = (ai: string) => songs.filter((s) => s.ai === ai).map((s) => `“${s.title}”`).join(', '), made = titles('yes'), unsure = titles('unknown');
  const set = (description: string, wait?: number) => t.change({publish: publish ? {...publish, description, by: 'user'} : {description, first: description, title_fix: null, title_reason: null, by: 'user', from: film.from}}, wait);
  const write = async () => { const had = publish !== null, made = await t.help('publish', {task: 'publish'}); if (had && made?.publish) setOffer(made.publish.description); };
  return (
    <>
      {!fresh ? <Notice tone="ask" icon="warn" title="영상을 다시 만들어야 합니다">{stale ? `대사를 고친 문장 ${stale}개의 음성을 먼저 만들어야 합니다.` : '완성한 뒤에 내용을 수정했습니다.'} 지금 다운로드할 수 있는 파일은 수정하기 전 영상입니다.</Notice>
        : film.from !== data.view.film.from ? <Notice icon="check" title="1.0의 화면 배치로 만든 영상입니다">이 영상을 만든 “신문”, “옆 자막” 배치는 없어졌습니다. 완성한 영상은 그대로 쓸 수 있고, 다시 만들면 꽉 찬 화면이 됩니다.</Notice>
        : film.problems.length ? <Notice tone="ask" icon="warn" title={`영상 점검에서 확인할 곳을 ${film.problems.length}개 찾았습니다`}><ul className={css.found}>{film.problems.slice(0, 8).map((p) => <li key={`${p.where}${p.message}`}>{p.where}: {p.message}</li>)}</ul>영상은 그대로 다운로드할 수 있습니다.</Notice>
        : <Notice icon="check" title="영상 점검을 마쳤습니다. 문제가 없습니다">음량, 자막 위치, 빈 화면을 확인했습니다.</Notice>}
      {(ai.length > 0 || made) && <div className={css.asks}><Notice tone="ask" icon="flag" title="유튜브에 올릴 때 AI 사용을 표시해 주세요">{ai.length > 0 && <>AI로 만든 것이 {ai.map((n) => `${n}번`).join(', ')} 장면에 있습니다. </>}{made && <>AI로 만든 음악이 있습니다: {made}. </>}업로드 화면의 ‘속성’에서 ‘AI 사용’을 ‘예’로 고르면 됩니다. 실제처럼 보이는 AI 장면{made && '과 AI 음악'}은 시청자에게 알려야 합니다. 표시만으로 노출이나 수익이 줄지는 않습니다. <a href="https://support.google.com/youtube/answer/14328491?hl=ko" target="_blank" rel="noreferrer">유튜브 안내</a></Notice></div>}
      {unsure && <p className={cx(ui.s, css.asks)}>AI로 만든 음악인지 적지 않은 곡이 있습니다: {unsure}. AI로 만들었다면 올릴 때 ‘AI 사용’을 ‘예’로 골라 주세요. 표시만으로 노출이나 수익이 줄지는 않습니다. 편집의 소리 메뉴에서 “출처 고치기”를 누르면 적어 둘 수 있습니다.</p>}
      {voice !== 'basic' && (voice === 'self' ? <p className={cx(ui.s, css.asks)}>해설에 내 목소리를 복제해 쓴 것은 유튜브가 AI 사용을 표시하지 않아도 되는 예로 듭니다. <a href="https://support.google.com/youtube/answer/14328491?hl=ko" target="_blank" rel="noreferrer">유튜브 안내</a></p> : <div className={css.asks}><Notice tone="ask" icon="flag" title="다른 사람의 목소리를 복제한 영상입니다">유튜브는 실제 인물이 하지 않은 말을 한 것처럼 보이면 알리라고 합니다. 허락을 받았어도 업로드 화면의 ‘AI 사용’을 ‘예’로 고르는 것이 안전합니다. <a href="https://support.google.com/youtube/answer/14328491?hl=ko" target="_blank" rel="noreferrer">유튜브 안내</a></Notice></div>)}
      <Unsearched className={css.asks} />
      {data.project.format === 'short' && film.seconds > LIMITS.shortsMost && <div style={{marginTop: 12}}><Notice tone="bad" icon="warn" title={`${LIMITS.shortsMost / 60}분을 넘어 쇼츠로 올릴 수 없습니다`}>지금 길이는 {clock(film.seconds)}입니다. 대본에서 문장을 빼고 영상을 다시 만들어 주세요.</Notice></div>}
      {data.project.format === 'short' && film.seconds <= LIMITS.shortsMost && claimWarning(film.seconds, data.film_credits.some((c) => c.source === 'music')).map((w) => <div key={w.title} style={{marginTop: 12}}><Notice tone="ask" icon="warn" title={w.title}>{w.text}</Notice></div>)}
      <label className={part.field}><b><span className={part.row}>제목 <span className={ui.s}>눌러서 수정</span><span className={ui.gap} /><span className={ui.s}>{title.length} / 100자</span></span></b><input className={ui.input} value={title} maxLength={100} onChange={(e) => t.change({title: e.target.value})} onBlur={t.keepTitle} /></label>
      {publish?.title_fix && publish.title_fix !== title && <Offer note="대본을 바탕으로 작성" onApply={() => t.change({title: publish.title_fix!, publish: {...publish, title_fix: null}}, 0)} onCancel={() => t.change({publish: {...publish, title_fix: null}}, 0)}><b>{publish.title_fix}</b><br /><span className={ui.s}>{publish.title_reason}</span></Offer>}
      <label className={part.field} style={{marginTop: 14}}><b><span className={part.row}>설명 <span className={ui.s}>눌러서 수정</span></span></b><textarea className={ui.input} rows={6} value={publish?.description ?? ''} placeholder="AI로 쓰기를 누르거나 직접 적어 주세요" maxLength={4000} onChange={(e) => set(e.target.value)} /></label>
      <div className={part.row} style={{gap: 6, marginTop: 8}}><Button size="small" icon="pen" disabled={t.busy !== null || t.running !== null} onClick={write}>{publish ? 'AI로 다시 쓰기' : 'AI로 쓰기'}</Button><Button size="small" icon="undo" disabled={!publish || publish.description === publish.first} onClick={() => set(publish!.first, 0)}>처음 내용으로</Button>{writing && <Spinner />}</div>
      {offer !== null && <Offer note="대본을 바탕으로 작성" onApply={() => { set(offer, 0); setOffer(null); }} onCancel={() => setOffer(null)}>{offer}</Offer>}
      {data.project.format === 'long' && <Chapters film={film} />}
      <div className={cx(part.box, css.add)}><h3>설명 끝에 추가되는 내용</h3><p style={{marginTop: 4}}>{VOICE_NOTE[voice]}</p><p className={ui.s}>자료 출처 {data.film_credits.length}개. 복사하면 {length.toLocaleString('ko')}자입니다.{length > LIMIT && ` 유튜브 설명은 ${LIMIT.toLocaleString('ko')}자까지라, 출처를 나눠 댓글에 붙여 주세요.`}</p>{!ai.length && <p className={ui.s} style={{marginTop: 8}}>AI가 만든 이미지나 영상은 이 영상에 없습니다. 실제처럼 바꾼 장면이 있으면 올릴 때 ‘AI 사용’에 표시해 주세요.</p>}</div>
      {data.project.origin && <Linking origin={data.project.origin} />}
    </>
  );
}
/** 유튜브 챕터. 구간의 이름과 시작 시각으로 프로그램이 쓰고, 이름이 결말을 미리 알리면 고칠 수 있다 */
function Chapters({film}: {film: Film}) {
  const t = useCurrent(), auto = t.data.chapters, own = t.project.chapters, text = own?.text ?? auto.text, trouble = text.trim() ? chapterTrouble(text.trim(), film.seconds) : null;
  const [note, wrong] = trouble ? [`${trouble}. 고칠 때까지 설명에 넣지 않습니다.`, true]
    : !text.trim() ? [own ? '챕터를 넣지 않습니다.' : `유튜브 챕터는 구간이 ${CHAPTER.least}개 이상이고 모두 ${CHAPTER.seconds}초 이상이어야 합니다. 이 영상은 맞지 않아 넣지 않습니다.`, false]
    : own && auto.times && own.times !== auto.times ? ['챕터를 고친 뒤에 구간의 시각이 바뀌었습니다. 시각을 맞추거나 처음 내용으로 되돌려 주세요.', true]
    : ['설명 아래에 함께 복사됩니다. 이름이 결말을 미리 알리면 고쳐 주세요. 모두 지우면 넣지 않습니다.', false];
  return (
    <div>
      <label className={part.field} style={{marginTop: 14}}><b><span className={part.row}>챕터 <span className={ui.s}>눌러서 수정</span></span></b><textarea className={ui.input} rows={Math.min(8, Math.max(2, text.split('\n').length))} value={text} placeholder="00:00 첫 구간의 이름" maxLength={CHAPTER.most} aria-invalid={trouble !== null} onChange={(e) => t.change({chapters: {text: e.target.value, times: auto.times}})} /></label>
      <p className={ui.s} style={{marginTop: 6, ...(wrong && {color: 'var(--bad)'})}} role={wrong ? 'status' : undefined}>{note}</p>
      <div className={part.row} style={{marginTop: 8}}><Button size="small" icon="undo" disabled={own === null} onClick={() => t.change({chapters: null}, 0)}>처음 내용으로</Button></div>
    </div>
  );
}
/** 쇼츠를 보던 사람이 원본으로 가는 길. 유튜브 스튜디오에서 직접 넣어야 한다 (docs/09 8장) */
function Linking({origin}: {origin: NonNullable<ReturnType<typeof useCurrent>['data']['project']['origin']>}) {
  const here = useHome().data?.videos.some((v) => v.id === origin.project), [first, last] = [origin.lines[0]!, origin.lines.at(-1)!];
  return (
    <div className={cx(part.box, css.add)}><h3>원본 영상과 연결하기</h3>
      <p style={{marginTop: 4}}>“{origin.title}”의 {first.no}번째부터 {last.no}번째 문장으로 만든 쇼츠입니다. {here ? <Link href={`/p/${origin.project}/open`}>원본 열기</Link> : '원본은 목록에 없지만 이 쇼츠는 그대로 쓸 수 있습니다.'}</p>
      <ol className={css.linking}><li>원본 영상을 먼저 공개나 일부 공개로 올립니다.</li><li>유튜브 스튜디오의 콘텐츠에서 이 쇼츠의 세부정보를 엽니다.</li><li>“관련 동영상”에서 원본을 고르고 저장합니다.</li></ol>
      <p className={ui.s}>유튜브의 고급 기능 권한이 있어야 “관련 동영상”을 고를 수 있습니다. <a href="https://support.google.com/youtube/answer/14075157?hl=ko" target="_blank" rel="noreferrer">유튜브 도움말</a></p>
    </div>
  );
}
const Offer = ({note, children, onApply, onCancel}: {note: string; children: React.ReactNode; onApply: () => void; onCancel: () => void}) => (
  <div className={css.offer}><h3>AI 제안 <AiNote>{note}</AiNote></h3><p>{children}</p><div className={part.row} style={{gap: 6, marginTop: 8}}><Button size="small" look="primary" icon="check" onClick={onApply}>적용</Button><Button size="small" onClick={onCancel}>취소</Button></div></div>
);

/** 다운로드할 영상의 출처. 그 뒤에 자료를 바꿔도 이 영상의 것이 나온다 */
function Sources({fresh}: {fresh: boolean}) {
  const {data} = useCurrent(), claimed = data.film_credits.flatMap((c) => (c.source === 'music' ? data.sounds.filter((s) => s.id === c.id && s.content_id === 'yes') : [])), proven = claimed.every((s) => s.proof !== null);
  return (
    <>
      {fresh ? <p className={ui.s}>설명 끝에 붙여넣으면 됩니다</p> : <Notice tone="ask" icon="warn" title="수정 전 영상의 출처입니다">지금 다운로드할 수 있는 영상에 맞는 출처입니다. 영상을 다시 만들면 바뀝니다.</Notice>}
      {claimed.length > 0 && <div style={{margin: '10px 0'}}><Notice tone="ask" icon="warn" title="올린 뒤 저작권 알림이 올 수 있습니다">유튜브에 등록된 곡을 썼습니다. {proven ? '저장 폴더에 출처와 이용 허락 파일을 함께 모으니, 알림이 오면 이의를 낼 때 쓰세요.' : '이용 허락을 보여 주는 파일이 없는 곡이 있습니다. 편집의 소리 메뉴에서 “출처 고치기”를 눌러 넣어 두면, 알림이 왔을 때 이의를 낼 수 있습니다.'}</Notice></div>}
      <table className={css.sources}><tbody>{data.film_credits.map((c) => { const m = data.media.media.find((x) => x.id === c.id); return (
        <tr key={c.id}><td>{m ? <Thumb of={m} bare /> : (c.source === 'music' || c.source === 'effect') && <span className={css.heard}><Icon name={c.source === 'music' ? 'note' : 'sound'} /></span>}</td><td><b>{c.title}</b><span className={ui.s}>{(c.ai ? [c.by] : [c.by, SOURCES[c.source], c.license === SOURCES[c.source] ? null : c.license]).filter(Boolean).join(', ')}</span>{c.url && <a href={c.url} target="_blank" rel="noreferrer">원본 페이지</a>}</td><td className={ui.s}>{c.starts.map(clock).join(', ')}</td></tr>
      ); })}</tbody></table>
    </>
  );
}

function Files({film, fresh, save, keep, keeping}: {film: Film; fresh: boolean; save: (what: string) => void; keep: (open: boolean) => Promise<void>; keeping: boolean}) {
  const {data, running} = useCurrent(), days = useSettings().data?.limits?.film_days, busy = running !== null, rows = [['mp4', 'film', '영상 파일', `MP4, ${data.project.format === 'short' ? '1080×1920' : '1920×1080'}, ${clock(film.seconds)}, ${sizeText(film.size)}`], ['srt', 'list', '자막 파일', data.scenes.scenes.some((s) => s.look?.hidden) ? 'SRT, 화면에서 숨긴 자막도 들어 있음' : 'SRT'], ['credits', 'link', '자료 출처', `TXT, ${data.film_credits.length}개`]] as const;
  return (
    <>
      {!fresh && <Notice tone="ask" icon="warn" title="수정 전 파일입니다">아래의 파일{SITE ? '은' : '과 저장 폴더는'} 모두 수정하기 전의 것입니다. 영상을 다시 만들면 바뀝니다.</Notice>}
      <h3 style={fresh ? undefined : {marginTop: 16}}>{SITE ? '한 번에 다운로드' : '내 컴퓨터에 저장한 파일'}</h3>
      <p>영상, 자막, 대본, 장면 순서대로 번호를 붙인 자료, 음성, 음악, 자료 출처, 사실 확인 근거를 {SITE ? '압축 파일 하나로 받습니다. 받은 파일을 고쳐도 서버의 원본은 바뀌지 않습니다.' : '한 폴더에 복사해 둡니다. 여기 있는 파일은 편집해도 이 영상의 원본은 바뀌지 않습니다.'}{data.kept?.bytes != null && ` ${SITE ? '파일의' : '이 폴더의'} 크기는 ${sizeText(data.kept.bytes)}입니다.`}</p>
      {data.kept?.partial && <p className={ui.s} style={{marginTop: 6}}>완성한 뒤에 내용을 수정해 {SITE ? '여기' : '이 폴더'}에는 영상, 자막, 자료 출처만 있습니다. 영상을 다시 만들면 대본과 자료도 함께 모읍니다.</p>}
      <div className={part.row} style={{margin: '10px 0 22px', flexWrap: 'wrap'}}>{!SITE && <Button look="primary" icon="fold" disabled={keeping || busy} onClick={() => keep(true)}>저장 폴더 열기</Button>}<Button look={SITE ? 'primary' : undefined} icon="down" disabled={keeping || busy} onClick={() => keep(false)}>모두 다운로드(ZIP)</Button>{keeping && <Spinner />}</div>
      {days !== undefined && <p className={ui.s} style={{margin: '0 0 22px'}}>완성 영상 파일은 만든 지 {days}일이 지나면 서버에서 지웁니다. 그 전에 다운로드해 주세요.</p>}
      <h3>하나씩 다운로드</h3>
      <table className={css.files}><tbody>{rows.map(([what, icon, name, about]) => <tr key={what}><td><Icon name={icon} /></td><td><b>{name}</b>{!fresh && <> <span className={cx(ui.tag, ui.tagAsk)}>수정 전</span></>}<br /><span className={ui.s}>{about}</span></td><td><Button size="small" icon="down" aria-label={`${name} 다운로드`} onClick={() => save(what)}>다운로드</Button></td></tr>)}</tbody></table>
      <dl className={ui.facts} style={{marginTop: 16}}><dt>사용 금액</dt><dd>{moneyText(data.usage)}</dd><dt>만든 방식</dt><dd>{film.way === 'web' ? '기본 방식' : '예비 방식'}, {Math.round(film.took)}초 걸림</dd>{!SITE && <><dt>저장 위치</dt><dd>프로젝트 폴더 안의 “완성본”</dd></>}</dl>
    </>
  );
}
