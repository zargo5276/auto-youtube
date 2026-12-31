import {useEffect, useRef, useState} from 'react';
import {groupsOf, mediaOf, SceneStrip, type Row} from '../board.tsx';
import {ProjectFrame} from '../frame.tsx';
import {Bones, part, Planned, PlacesDialog, SOURCES, Thumb, Todo, useDraft, usePlaces} from '../parts.tsx';
import {askId, useCurrent, type SentAsk} from '../project.tsx';
import {Button, clock, cx, Icon, IconButton, Spinner, ui, type IconName} from '../ui.tsx';
import css from './Ask.module.css';

type Place = Pick<SentAsk, 'scope' | 'target'>;
const VIDEO: Place = {scope: 'video', target: null};
const QUICK: [string, IconName][] = [['사진 위주로', 'photo'], ['영상을 많이', 'video'], ['사람 얼굴은 적게', 'eye'], ['옛날 자료만', 'clock'], ['지도와 문서도', 'map']];
const useAsk = (place: Place) => useCurrent().data.asks.asks.find((a) => a.id === askId(place));

/** 장면별 자료 요청. 대본이 정해진 뒤에 적는다 */
export function Ask() {
  const t = useCurrent(), {job, asks, view} = t.data, refining = t.running === 'refine', known = useRef(job?.state === 'running' ? null : job?.started);
  // 요청을 다 정리하면 확인하는 화면으로 간다
  useEffect(() => { if (job?.kind === 'refine' && job.state === 'done' && job.started !== known.current && !asks.asks.some((a) => a.refined === null && a.use !== 'raw')) t.go('check'); }, [job?.state, job?.started]);
  const again = view.asked && view.board.every((b) => b.searched);
  return (
    <ProjectFrame strip={<SceneStrip onPick={refining ? undefined : (id) => document.getElementById(`scene-${id}`)?.scrollIntoView({block: 'center'})} />}
      action={again ? <Button look="primary" onClick={() => t.go('scenes')}>찾은 장면 보기</Button> : <Button look="primary" disabled={t.running !== null} onClick={() => t.run('refine')}>검색 내용 확인</Button>}>
      {refining ? <Refining /> : <Writing />}
    </ProjectFrame>
  );
}

/** 요청 한 칸. 적는 동안 저장한다 */
function useField(place: Place, field: 'raw' | 'exclude') {
  const t = useCurrent();
  return useDraft(useAsk(place)?.[field] ?? '', (text) => t.setAsk(place, {[field]: text}), (text) => t.leaveAsk(place, {[field]: text}));
}
function Field({place, field, label, placeholder, focus}: {place: Place; field: 'raw' | 'exclude'; label: string; placeholder: string; focus?: boolean}) {
  const {text, change, flush} = useField(place, field);
  return <input className={ui.input} aria-label={label} placeholder={placeholder} autoFocus={focus} maxLength={field === 'raw' ? 500 : 200} value={text} onChange={(e) => change(e.target.value)} onBlur={flush} />;
}
function Whole() {
  const {text, change, flush} = useField(VIDEO, 'raw');
  const toggle = (word: string) => { change(text.includes(word) ? text.replace(new RegExp(`,? ?${word}`), '').replace(/^, /, '') : text ? `${text}, ${word}` : word); void flush(); };
  return (
    <>
      <textarea className={css.whole} rows={3} aria-label="영상 전체 요청" placeholder="예: 사진 위주로, 사람 얼굴은 적게" maxLength={500} value={text} onChange={(e) => change(e.target.value)} onBlur={flush} />
      <div className={css.quick}>{QUICK.map(([word, icon]) => <button key={word} type="button" aria-pressed={text.includes(word)} onClick={() => toggle(word)}><Icon name={icon} />{word}</button>)}</div>
    </>
  );
}

function Writing() {
  const t = useCurrent(), {asks: {asks}, script, view} = t.data, [open, setOpen] = useState<string | null>(null), [places, setPlaces] = useState(false), {ids} = usePlaces();
  const own = asks.filter((a) => a.scope !== 'video'), detail = useAsk(VIDEO)?.exclude, number = (id: string | null) => view.board.findIndex((b) => b.id === id) + 1;
  const remove = (place: Place) => t.setAsk(place, {raw: '', exclude: '', must: false});
  return (
    <div className={css.ask}>
      <div className={cx(part.pane, part.left)}>
        <div className={part.head}><h2>영상 전체 요청</h2><span className={ui.s}>선택</span></div>
        <div className={part.scroll}>
          <Whole />
          <details style={{marginTop: 14}} open={detail ? true : undefined}><summary><b>세부 조건</b></summary>
            <label className={css.exclude}><span className={ui.s}>제외할 것</span><Field place={VIDEO} field="exclude" label="영상 전체에서 제외할 것" placeholder="예: 요즘 사진" /></label>
            <p className={ui.s} style={{marginTop: 8}}>찾을 곳: {ids.map((id) => SOURCES[id]).join(', ') || '고르지 않음'}</p><div style={{marginTop: 6}}><Button size="small" icon="search" onClick={() => setPlaces(true)}>찾을 곳 변경</Button></div>
          </details>
          <p className={ui.m} style={{marginTop: 14}}>짧게 적어도 됩니다. AI가 검색하기 좋은 문장으로 다듬어 먼저 보여 드립니다. 비워 두면 AI가 알아서 찾습니다.</p>
          <div className={part.box}><h3>작성한 요청 {own.length}개</h3>
            {own.map((a) => (
              <div key={a.id} className={css.written}>
                <span className={ui.tag}>{a.scope === 'section' ? '구간' : number(a.target) ? `${number(a.target)}번` : '없어진 장면'}</span>
                <span>{a.raw}{a.must && <> <span className={cx(ui.tag, ui.tagGood)}>꼭 필요</span></>}{a.exclude && <><br /><span className={ui.s}>제외: {a.exclude}</span></>}</span>
                <IconButton icon="x" label="요청 삭제" className={css.tiny} onClick={() => remove(a)} />
              </div>
            ))}
            {!own.length && <p className={ui.s} style={{marginTop: 6}}>오른쪽에서 구간이나 장면을 골라 요청을 적을 수 있습니다.</p>}
          </div>
        </div>
        {!asks.length && <div className={part.foot}><Button size="small" disabled={t.running !== null || !ids.length} onClick={t.search}>요청 없이 AI에게 맡기기</Button></div>}
      </div>
      <div className={part.work}>
        <div className={css.title}><h2>장면별 요청</h2><span className={ui.s}>확정된 대사 {script.lines.length}문장입니다. 원하는 화면이 있는 장면만 적으면 됩니다.</span></div>
        {groupsOf(t.data).map((g) => (
          <section key={g.key} className={css.section}>
            <header><h2>{g.name} <span className={ui.s}>{clock(g.start)}</span></h2><Field place={{scope: 'section', target: g.id}} field="raw" label={`${g.name} 구간 요청`} placeholder="이 구간 전체에 원하는 화면" /></header>
            <div style={{marginTop: 8}}>{g.rows.map(({row, at}) => <SceneRow key={row.id} row={row} number={at + 1} open={open === row.id} onOpen={() => setOpen(row.id)} onClose={() => { setOpen(null); void remove({scope: 'phrase', target: row.id}); }} />)}</div>
          </section>
        ))}
      </div>
      {places && <PlacesDialog onClose={() => setPlaces(false)} />}
    </div>
  );
}

function SceneRow({row, number, open, onOpen, onClose}: {row: Row; number: number; open: boolean; onOpen: () => void; onClose: () => void}) {
  const t = useCurrent(), place: Place = {scope: 'phrase', target: row.id}, written = useAsk(place), {scene, picked, near} = mediaOf(t.data, row), media = picked ?? near;
  const picture = <span className={css.small}>{media ? <Thumb of={media} bare /> : <Planned method={scene?.draw?.kind} clip={scene?.media === 'clip'} />}</span>;
  if (!open && !written) return (
    <button type="button" id={`scene-${row.id}`} className={css.scene} onClick={onOpen}>
      <span className={ui.s}>{clock(row.start)}</span>{picture}<span>{row.text}<br /><span className={ui.s}>{picked ? '고른 자료가 있습니다' : near ? '조사하면서 찾은 자료가 있습니다' : '검색할 예정입니다'}</span></span><span className={cx(ui.tag, css.hover)}><Icon name="pen" />요청 추가</span>
    </button>
  );
  return (
    <div id={`scene-${row.id}`} className={cx(css.scene, css.open)}>
      <span className={ui.s}>{clock(row.start)}</span>{picture}
      <span><span>{row.text}</span><Field place={place} field="raw" label={`${number}번 장면 요청`} placeholder="예: 그 식당의 간판" focus={open && !written} />
        <span className={css.conditions}>
          <label className={css.exclude}><span className={ui.s}>제외할 것</span><Field place={place} field="exclude" label={`${number}번 장면에서 제외할 것`} placeholder="예: 요즘 사진" /></label>
          <label className={css.must}><input type="checkbox" disabled={!written} checked={written?.must ?? false} onChange={(e) => t.setAsk(place, {must: e.target.checked})} />꼭 필요한 자료</label>
        </span></span>
      <IconButton icon="x" label="이 장면의 요청 삭제" className={css.tiny} onClick={onClose} />
    </div>
  );
}

const STEPS = ['요청과 대본 비교', '검색하기 좋은 문장으로 정리', '확인할 내용 고르기'];
function Refining() {
  const t = useCurrent(), {asks: {asks}, script} = t.data, rows: [string, Place][] = [['영상 전체', VIDEO], ...script.sections.map((s): [string, Place] => [s.name, {scope: 'section', target: s.id}])];
  return (
    <div className={css.two}>
      <div className={part.work}>
        <div className={css.heading}><h1>요청을 검색 내용으로 정리하고 있습니다</h1><p className={ui.m}>대본과 비교해 빠진 정보를 채웁니다.</p></div>
        {rows.map(([name, place]) => { const raw = asks.find((a) => a.id === askId(place))?.raw; return <div key={askId(place)} className={css.pair}><b>{name}</b><p className={raw ? undefined : css.none}>{raw || '요청 없음'}</p>{raw ? <Spinner /> : <Icon name="cr" />}<div>{raw && <Bones widths={['92%', '58%']} />}</div><span /></div>; })}
      </div>
      <aside className={cx(part.pane, part.right)}>
        <div className={part.head}><h2>진행 상황</h2></div><div className={part.scroll}><Todo steps={STEPS} at={1} /></div>
        <div className={part.foot}><Button size="small" icon="x" onClick={t.stop}>중지</Button><span className={ui.s}>창을 닫아도 계속 진행됩니다</span></div>
      </aside>
    </div>
  );
}
