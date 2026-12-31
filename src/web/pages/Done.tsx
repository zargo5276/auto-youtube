import {useRef, useState} from 'react';
import {act, server} from '../api.ts';
import {makeFilm, mediaOf, NextAction, staleLines} from '../board.tsx';
import {ProjectFrame} from '../frame.tsx';
import {useKeys} from '../keys.tsx';
import {AiNote, part, SOURCES, Tabs, Thumb, Todo} from '../parts.tsx';
import {Fit, nextRate, stage, useFilm, useStage, useVideo} from '../player.tsx';
import {useCurrent} from '../project.tsx';
import {FilmStrip} from '../timeline.tsx';
import {Button, clock, cx, Icon, Notice, sizeText, Spinner, toast, ui} from '../ui.tsx';
import css from './Done.module.css';

/** 만드는 중, 멈춤, 완성 */
export function Done() {
  const t = useCurrent(), {job, film} = t.data;
  if (t.running === 'render') return <Making />;
  if (job?.kind === 'render' && ['failed', 'interrupted', 'limited'].includes(job.state)) return <Making stopped />;
  return film ? <Finished film={film} /> : null;
}

/* ───────── 만드는 중과 멈춤 ───────── */

const STEPS = ['장면을 영상 템플릿에 넣기', '자막과 음성 맞추기', '영상 점검', '설명 작성'], NAMES = ['장면 합성', '자막과 음성 맞추기', '영상 점검', '설명 작성'];
function Making({stopped}: {stopped?: boolean}) {
  const t = useCurrent(), {data} = t, {job, project, view} = data, total = view.board.length, done = Math.min(total, job?.total ? job.done : 0), row = view.board[Math.min(total - 1, done)]!, {picked} = mediaOf(data, row), props = useFilm(data), {control} = useStage(props);
  const {message, next} = job?.error ?? {message: '작업실이 꺼져 영상 만들기가 중간에 멈췄습니다', next: '이어서 만들 수 있습니다.'};
  return (
    <ProjectFrame quiet strip={<FilmStrip {...{props, control}} still at={row.id} onPick={() => {}} />} action={stopped ? <Button look="primary" icon="play" disabled={t.running !== null} onClick={() => makeFilm(t)}>이어서 만들기</Button> : <Button look="primary" icon="down" disabled>다운로드</Button>}>
      <div className={css.done}>
        <section className={stage.stage}><div className={stage.bar}><b>{project.title}</b></div><Fit tall={project.format === 'short'}>{picked?.thumb && <img className={cx(css.still, stopped && css.dim)} src={`/api/media/${t.id}/thumb/${picked.id}`} alt="" />}</Fit></section>
        <aside className={cx(part.pane, part.right)}>
          <div className={part.head}><h2>{stopped ? '영상 만들기가 멈췄습니다' : '영상을 만들고 있습니다'}</h2><span className={ui.gap} />{!stopped && <Spinner />}</div>
          <div className={part.scroll}>
            {stopped && <Notice tone="bad" icon="warn" title={message}>{next} 완료한 장면과 선택한 자료는 그대로 있습니다. 추가 비용은 없습니다.</Notice>}
            <p style={{marginTop: stopped ? 14 : 0}}><b>{total}개 장면 중 {done}개 완료</b></p>
            <div className={part.progress} style={{marginBottom: 14}}><i style={{width: `${(done / total) * 100}%`}} /></div>
            {stopped ? <><h3 style={{marginTop: 18}}>해결 방법</h3><ol className={part.todo}>{['다른 프로그램을 닫습니다', '이어서 만들기를 누릅니다'].map((x, i) => <li key={x} className={part.now}><em>{i + 1}</em><span>{x}</span></li>)}</ol></>
              : <><Todo steps={data.project.publish ? STEPS.slice(0, 3) : STEPS} at={Math.max(0, NAMES.indexOf(job?.step ?? ''))} />{job?.log.map((l) => <p key={l.at} className={ui.s}>{l.text}</p>)}<p className={ui.s} style={{marginTop: 14}}>창을 닫아도 계속 진행됩니다. 그동안 PC가 조금 느려질 수 있습니다.</p></>}
          </div>
          <div className={part.foot}>{stopped ? <><Button look="primary" icon="play" disabled={t.running !== null} onClick={() => makeFilm(t)}>이어서 만들기</Button><Button onClick={() => t.go('scenes')}>장면 보기</Button></> : <Button size="small" icon="x" onClick={t.stop}>중지</Button>}</div>
        </aside>
      </div>
    </ProjectFrame>
  );
}

/* ───────── 완성 ───────── */

type Film = NonNullable<ReturnType<typeof useCurrent>['data']['film']>;
const copy = async (text: string, done: string) => { try { await navigator.clipboard.writeText(text); toast(done); } catch { toast('복사하지 못했습니다. 글을 선택해 Ctrl+C를 눌러 주세요'); } };
/** 유튜브 설명의 글자 수 한도 */
const LIMIT = 5000, VOICE = '음성은 AI로 만들었습니다.';

function Finished({film}: {film: Film}) {
  const t = useCurrent(), {data} = t, fresh = data.state.status === 'done', [tab, setTab] = useState<'up' | 'src' | 'file'>('up'), link = (what: string, save = '') => `/api/media/${t.id}/film/${what}?${save}v=${encodeURIComponent(film.made)}`;
  const props = useFilm(data), ref = useRef<HTMLVideoElement>(null), draft = useStage(props), video = useVideo(ref, fresh ? link('mp4') : null), control = fresh ? video : draft.control, [rate, setRate] = useState(1);
  const save = (what: string) => location.assign(link(what, 'save=1&')), {title} = t.project, publish = t.project.publish, all = [publish?.description, VOICE, data.credit_text].filter(Boolean).join('\n\n');
  const speed = () => { const next = nextRate(rate); setRate(next); draft.setRate(next); if (ref.current) ref.current.playbackRate = next; };
  useKeys({Space: control.toggle});
  return (
    <ProjectFrame action={fresh ? <Button look="primary" icon="down" onClick={() => save('mp4')}>다운로드</Button> : <NextAction />} strip={<FilmStrip {...{props, control}} fonts={draft.fonts} full dark onPick={(id) => { const row = data.view.board.find((b) => b.id === id); if (row) control.seek(row.start); }} />}>
      <div className={css.done}>
        <section className={stage.stage} aria-label="완성 영상">
          <div className={stage.bar}><b>{title}</b><span className={ui.gap} />{!fresh && <span className={cx(ui.tag, ui.tagAsk)}>수정한 내용의 미리보기</span>}<Button size="small" onClick={speed}>{rate}배속</Button></div>
          {fresh ? <Fit tall={data.project.format === 'short'}><video ref={ref} src={link('mp4')} preload="auto" onClick={control.toggle} /></Fit> : draft.stage}
        </section>
        <aside className={cx(part.pane, part.right)}>
          <Tabs value={tab} options={[{value: 'up', text: '업로드 정보', icon: 'up'}, {value: 'src', text: '출처', icon: 'link'}, {value: 'file', text: '파일', icon: 'file'}]} onChange={setTab} />
          <div className={part.scroll} key={tab}>{tab === 'up' ? <Upload {...{film, fresh}} length={all.length} /> : tab === 'src' ? <Sources fresh={fresh} /> : <Files {...{film, fresh, save}} />}</div>
          <div className={part.foot}>
            {tab === 'src' ? <Button icon="copy" onClick={() => copy(data.credit_text, fresh ? '출처를 복사했습니다' : '수정 전 영상의 출처를 복사했습니다')}>출처 복사</Button> : <Button icon="copy" onClick={() => copy(`${title}\n\n${all}`, '제목, 설명, 출처를 복사했습니다')}>제목과 설명 복사</Button>}
            {!fresh && <Button icon="down" onClick={() => save('mp4')}>수정 전 영상 다운로드</Button>}
          </div>
        </aside>
      </div>
    </ProjectFrame>
  );
}

function Upload({film, fresh, length}: {film: Film; fresh: boolean; length: number}) {
  const t = useCurrent(), {data} = t, {title, publish} = t.project, stale = staleLines(data).length, [offer, setOffer] = useState<string | null>(null), writing = t.busy === 'publish';
  const set = (description: string, wait?: number) => t.change({publish: publish ? {...publish, description, by: 'user'} : {description, first: description, title_fix: null, title_reason: null, by: 'user', from: film.from}}, wait);
  const write = async () => { const had = publish !== null, made = await t.help('publish', {task: 'publish'}); if (had && made?.publish) setOffer(made.publish.description); };
  return (
    <>
      {!fresh ? <Notice tone="ask" icon="warn" title="영상을 다시 만들어야 합니다">{stale ? `대사를 고친 문장 ${stale}개의 음성을 먼저 만들어야 합니다.` : '완성한 뒤에 내용을 수정했습니다.'} 지금 다운로드할 수 있는 파일은 수정하기 전 영상입니다.</Notice>
        : film.problems.length ? <Notice tone="ask" icon="warn" title={`영상 점검에서 확인할 곳을 ${film.problems.length}개 찾았습니다`}><ul className={css.found}>{film.problems.slice(0, 8).map((p) => <li key={`${p.where}${p.message}`}>{p.where}: {p.message}</li>)}</ul>영상은 그대로 다운로드할 수 있습니다.</Notice>
        : <Notice icon="check" title="영상 점검을 마쳤습니다. 문제가 없습니다">음량, 자막 위치, 빈 화면을 확인했습니다.</Notice>}
      <label className={part.field}><b><span className={part.row}>제목 <span className={ui.s}>눌러서 수정</span><span className={ui.gap} /><span className={ui.s}>{title.length} / 100자</span></span></b><input className={ui.input} value={title} maxLength={100} onChange={(e) => t.change({title: e.target.value})} onBlur={t.keepTitle} /></label>
      {publish?.title_fix && publish.title_fix !== title && <Offer note="대본을 바탕으로 작성" onApply={() => t.change({title: publish.title_fix!, publish: {...publish, title_fix: null}}, 0)} onCancel={() => t.change({publish: {...publish, title_fix: null}}, 0)}><b>{publish.title_fix}</b><br /><span className={ui.s}>{publish.title_reason}</span></Offer>}
      <label className={part.field} style={{marginTop: 14}}><b><span className={part.row}>설명 <span className={ui.s}>눌러서 수정</span></span></b><textarea className={ui.input} rows={6} value={publish?.description ?? ''} placeholder="AI로 쓰기를 누르거나 직접 적어 주세요" maxLength={4000} onChange={(e) => set(e.target.value)} /></label>
      <div className={part.row} style={{gap: 6, marginTop: 8}}><Button size="small" icon="pen" disabled={t.busy !== null || t.running !== null} onClick={write}>{publish ? 'AI로 다시 쓰기' : 'AI로 쓰기'}</Button><Button size="small" icon="undo" disabled={!publish || publish.description === publish.first} onClick={() => set(publish!.first, 0)}>처음 내용으로</Button>{writing && <Spinner />}</div>
      {offer !== null && <Offer note="대본을 바탕으로 작성" onApply={() => { set(offer, 0); setOffer(null); }} onCancel={() => setOffer(null)}>{offer}</Offer>}
      <div className={part.box}><h3>설명 끝에 추가되는 내용</h3><p style={{marginTop: 4}}>{VOICE}</p><p className={ui.s}>자료 출처 {data.film_credits.length}개. 복사하면 {length.toLocaleString('ko')}자입니다.{length > LIMIT && ` 유튜브 설명은 ${LIMIT.toLocaleString('ko')}자까지라, 출처를 나눠 댓글에 붙여 주세요.`}</p><p className={ui.s} style={{marginTop: 8}}>유튜브에 올릴 때 “변경되거나 합성된 콘텐츠” 표시가 필요한지 확인해 주세요.</p></div>
    </>
  );
}
const Offer = ({note, children, onApply, onCancel}: {note: string; children: React.ReactNode; onApply: () => void; onCancel: () => void}) => (
  <div className={css.offer}><h3>AI 제안 <AiNote>{note}</AiNote></h3><p>{children}</p><div className={part.row} style={{gap: 6, marginTop: 8}}><Button size="small" look="primary" icon="check" onClick={onApply}>적용</Button><Button size="small" onClick={onCancel}>취소</Button></div></div>
);

/** 다운로드할 영상의 출처. 그 뒤에 자료를 바꿔도 이 영상의 것이 나온다 */
function Sources({fresh}: {fresh: boolean}) {
  const {data} = useCurrent();
  return (
    <>
      {fresh ? <p className={ui.s}>설명 끝에 붙여넣으면 됩니다</p> : <Notice tone="ask" icon="warn" title="수정 전 영상의 출처입니다">지금 다운로드할 수 있는 영상에 맞는 출처입니다. 영상을 다시 만들면 바뀝니다.</Notice>}
      <table className={css.sources}><tbody>{data.film_credits.map((c) => { const m = data.media.media.find((x) => x.id === c.id); return (
        <tr key={c.id}><td>{m && <Thumb of={m} bare />}</td><td><b>{c.title}</b><span className={ui.s}>{[c.by, SOURCES[c.source], c.license === SOURCES[c.source] ? null : c.license].filter(Boolean).join(', ')}</span>{c.url && <a href={c.url} target="_blank" rel="noreferrer">원본 페이지</a>}</td><td className={ui.s}>{c.starts.map(clock).join(', ')}</td></tr>
      ); })}</tbody></table>
    </>
  );
}

function Files({film, fresh, save}: {film: Film; fresh: boolean; save: (what: string) => void}) {
  const t = useCurrent(), {data} = t, rows = [['mp4', 'film', '영상 파일', `MP4, ${data.project.format === 'short' ? '1080×1920' : '1920×1080'}, ${clock(film.seconds)}, ${sizeText(film.size)}`], ['srt', 'list', '자막 파일', 'SRT'], ['credits', 'link', '자료 출처', `TXT, ${data.film_credits.length}개`]] as const;
  return (
    <>
      {!fresh && <Notice tone="ask" icon="warn" title="수정 전 파일입니다">영상, 자막, 출처 모두 수정하기 전의 것입니다. 영상을 다시 만들면 바뀝니다.</Notice>}
      <table className={css.files}><tbody>{rows.map(([what, icon, name, about]) => <tr key={what}><td><Icon name={icon} /></td><td><b>{name}</b>{!fresh && <> <span className={cx(ui.tag, ui.tagAsk)}>수정 전</span></>}<br /><span className={ui.s}>{about}</span></td><td><Button size="small" icon="down" aria-label={`${name} 다운로드`} onClick={() => save(what)}>다운로드</Button></td></tr>)}</tbody></table>
      <dl className={ui.facts} style={{marginTop: 16}}><dt>사용 금액</dt><dd>0달러</dd><dt>만든 방식</dt><dd>{film.way === 'web' ? '기본 방식' : '예비 방식'}, {Math.round(film.took)}초 걸림</dd><dt>저장 위치</dt><dd>이 PC의 프로젝트 폴더</dd></dl>
      <div style={{marginTop: 12}}><Button size="small" icon="fold" onClick={() => act(server.projects[':p'].open.$post({param: {p: t.id}}))}>폴더 열기</Button></div>
    </>
  );
}
