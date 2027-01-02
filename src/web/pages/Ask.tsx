import {useEffect, useRef, useState} from 'react';
import {act, server} from '../api.ts';
import {groupsOf, mediaOf, type Row} from '../board.tsx';
import {ProjectFrame} from '../frame.tsx';
import {MonitorSlot} from '../monitor.tsx';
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
  const changed = view.board.some((b) => b.searched) && !view.asked, {ids} = usePlaces();
  /** 적은 요청이 없으면 확인할 것도 없어 바로 찾는다. 방금 적던 글이 있을 수 있어 저장을 마치고 다시 본다 */
  const start = async () => { await t.settle(); await (t.now().asks.asks.length ? t.run('refine') : t.search()); };
  const again = view.asked && view.board.every((b) => b.searched);
  return (
    <ProjectFrame onPick={refining ? undefined : (id) => document.getElementById(`scene-${id}`)?.scrollIntoView({block: 'center'})}
      action={again ? <Button look="primary" onClick={() => t.go('scenes')}>찾은 장면 보기</Button> : asks.asks.length ? <Button look="primary" disabled={t.running !== null} onClick={start}>검색 내용 확인</Button> : <Button look="primary" icon="search" disabled={t.running !== null || !ids.length} onClick={start}>{changed ? '바뀔 장면 보기' : '자료 검색'}</Button>}>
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
  const t = useCurrent(), {asks: {asks, old}, script, scenes, view} = t.data, [open, setOpen] = useState<string | null>(null), [places, setPlaces] = useState(false), {ids} = usePlaces();
  const own = asks.filter((a) => a.scope !== 'video'), detail = useAsk(VIDEO)?.exclude, number = (id: string | null) => view.board.findIndex((b) => b.id === id) + 1;
  const few = view.board.flatMap((b, i) => { const why = scenes.scenes.find((s) => s.id === b.id)?.hard; return why ? [{id: b.id, number: i + 1, why}] : []; });
  const remove = (place: Place) => t.setAsk(place, {raw: '', exclude: '', must: false});
  return (
    <div className={css.ask}>
      <div className={cx(part.pane, part.left)}>
        <div className={part.head}><h2>영상 전체 요청</h2><span className={ui.s}>선택</span></div>
        <MonitorSlot />
        <div className={part.scroll}>
          <Whole />
          <details style={{marginTop: 14}} open={detail ? true : undefined}><summary><b>세부 조건</b></summary>
            <label className={css.exclude}><span className={ui.s}>제외할 것</span><Field place={VIDEO} field="exclude" label="영상 전체에서 제외할 것" placeholder="예: 요즘 사진" /></label>
          </details>
          <div className={part.box}><div className={part.row}><h3>찾을 곳</h3><span className={ui.gap} /><Button size="small" aria-label="찾을 곳 변경" onClick={() => setPlaces(true)}>변경</Button></div>
            <p className={ui.s} style={{marginTop: 4}}>{ids.map((id) => SOURCES[id]).join(', ') || '찾을 곳을 하나 이상 골라 주세요'}</p>
            <label className={css.reference}><span><b>참고 화면도 찾기</b><br /><span className={ui.s}>음식, 바닷가처럼 잠깐 보여 줄 일반 화면</span></span><input type="checkbox" className={part.switch} checked={t.data.asks.reference_ok} onChange={(e) => t.setPlaces({reference_ok: e.target.checked})} /></label>
          </div>
          {few.length > 0 && <div className={part.box}><h3>자료가 적을 장면 {few.length}개</h3>{few.map(({id, number: n, why}) => <button key={id} type="button" className={css.few} onClick={() => document.getElementById(`scene-${id}`)?.scrollIntoView({block: 'center'})}><span className={ui.tag}>{n}번</span><span>{why}</span></button>)}</div>}
          <p className={ui.m} style={{marginTop: 14}}>짧게 적어도 됩니다. AI가 검색하기 좋은 문장으로 다듬어 먼저 보여 드립니다. 비워 두면 확인 없이 바로 찾습니다.</p>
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
          {old.length > 0 && <Old rows={old} />}
        </div>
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

/** 대본을 새로 써서 붙을 곳이 없어진 요청. 지우지 않고 두었다가 이용자가 자리를 골라 다시 붙인다 */
function Old({rows}: {rows: ReturnType<typeof useCurrent>['data']['asks']['old']}) {
  const t = useCurrent(), {data} = t, taken = new Set(data.asks.asks.map((a) => a.id)), off = t.busy !== null || t.running !== null;
  const move = async (id: string, to: {scope: 'section' | 'phrase'; target: string} | null) => { await t.settle(); await act(server.projects[':p'].asks.old[':o'].$post({param: {p: t.id, o: id}, json: {to}})); await t.refresh(); };
  const option = (scope: 'section' | 'phrase', target: string, name: string) => <option key={target} value={`${scope} ${target}`} disabled={taken.has(askId({scope, target}))}>{name}{taken.has(askId({scope, target})) ? ' (요청 있음)' : ''}</option>;
  return (
    <section className={part.box} aria-label="이전 대본의 요청"><h3>이전 대본의 요청 {rows.length}개</h3>
      <p className={ui.s} style={{marginTop: 4}}>대본이 바뀌어 사용하지 않습니다. 쓸 요청은 붙일 곳을 골라 주세요.</p>
      {rows.map((o) => (
        <div key={o.id} className={css.old}>
          <p>{o.raw}{o.exclude && <span className={ui.s}> 제외: {o.exclude}</span>}</p>
          {o.place && <p className={cx(ui.s, css.was)} title={o.place}>있던 곳: {o.place}</p>}
          <div className={part.row}>
            <select className={ui.input} aria-label={`“${o.raw || o.exclude}” 붙일 곳`} value="" disabled={off} onChange={(e) => { const [scope, target] = e.target.value.split(' '); if (target) void move(o.id, {scope: scope as 'section' | 'phrase', target}); }}>
              <option value="">붙일 곳 선택</option>
              <optgroup label="구간">{data.script.sections.map((s) => option('section', s.id, s.name))}</optgroup>
              <optgroup label="장면">{data.view.board.map((b, i) => option('phrase', b.id, `${i + 1}번 ${b.text.trim().slice(0, 30)}`))}</optgroup>
            </select>
            <IconButton icon="trash" label="이전 요청 삭제" disabled={off} onClick={() => move(o.id, null)} />
          </div>
        </div>
      ))}
    </section>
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
        <div className={css.heading}><h2 className={part.title}>요청을 검색 내용으로 정리하고 있습니다</h2><p className={ui.m}>대본과 비교해 빠진 정보를 채웁니다.</p></div>
        {rows.map(([name, place]) => { const raw = asks.find((a) => a.id === askId(place))?.raw; return <div key={askId(place)} className={css.pair}><b>{name}</b><p className={raw ? undefined : css.none}>{raw || '요청 없음'}</p>{raw ? <Spinner /> : <Icon name="cr" />}<div>{raw && <Bones widths={['92%', '58%']} />}</div><span /></div>; })}
      </div>
      <aside className={cx(part.pane, part.right)}>
        <div className={part.head}><h2>진행 상황</h2></div><MonitorSlot /><div className={part.scroll}><Todo steps={STEPS} at={1} /></div>
        <div className={part.foot}><Button size="small" icon="x" onClick={t.stop}>중지</Button><span className={ui.s}>창을 닫아도 계속 진행됩니다</span></div>
      </aside>
    </div>
  );
}
