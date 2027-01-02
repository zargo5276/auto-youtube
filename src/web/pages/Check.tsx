import {useState} from 'react';
import {ProjectFrame} from '../frame.tsx';
import {MonitorSlot} from '../monitor.tsx';
import {part, PlacesDialog, SOURCES, usePlaces} from '../parts.tsx';
import {askId, useCurrent, type SentAsk} from '../project.tsx';
import {act, server, type ProjectData} from '../api.ts';
import {Button, cx, Icon, IconButton, Notice, ui, type IconName} from '../ui.tsx';
import css from './Ask.module.css';

type Place = Pick<SentAsk, 'scope' | 'target'>;
type Question = ProjectData['asks']['questions'][number];

/** 실제로 검색할 내용을 보고 고치는 화면 */
export function Check() {
  const t = useCurrent(), {asks, script, scenes, view} = t.data, [editing, setEditing] = useState<string | null>(null), {ids} = usePlaces(), [places, setPlaces] = useState(false);
  const now = view.board.flatMap((b, i) => { const scene = scenes.scenes.find((s) => s.id === b.id); return scene ? [{scene, number: i + 1}] : []; }), locked = now.filter(({scene: s}) => s.pick_by === 'user' || s.kept !== null);
  const apart = now.filter((n) => !locked.includes(n) && (n.scene.hard || asks.asks.some((a) => a.scope === 'phrase' && a.target === n.scene.id)));
  const done = view.asked && view.board.every((b) => b.searched), row = (place: Place, name: string, out: string, notes?: string[], big?: boolean) => <Pair key={askId(place)} {...{place, name, out, notes, big}} editing={editing === askId(place)} setEditing={(on) => setEditing(on ? askId(place) : null)} />;
  const showsOf = (section: string) => script.sections.find((s) => s.id === section)?.shows.join(', ');
  return (
    <ProjectFrame action={done ? <Button look="primary" onClick={() => t.go('scenes')}>찾은 장면 보기</Button> : <Button look="primary" icon="search" disabled={t.running !== null || !ids.length} onClick={t.search}>{view.board.some((b) => b.searched) && !view.asked ? '바뀔 장면 보기' : '자료 검색'}</Button>}>
      <div className={css.two}>
        <div className={part.work}>
          <div className={css.heading}><h2 className={part.title}>이 내용으로 검색합니다</h2><p className={ui.m}>왼쪽은 작성한 요청, 오른쪽은 실제로 검색할 내용입니다. 의도와 다르면 수정해 주세요.</p></div>
          {row({scope: 'video', target: null}, '영상 전체', '장면마다 어울리는 자료를 종류에 상관없이 찾습니다.', undefined, true)}
          {script.sections.map((s) => row({scope: 'section', target: s.id}, s.name, showsOf(s.id) || `${s.name} 구간의 대사에 맞는 자료`))}
          {apart.length > 0 && <div className={css.apart}><h2>따로 확인할 장면 {apart.length}개</h2><span className={ui.s}>요청을 적었거나 맞는 자료가 적은 장면입니다. 나머지 {view.board.length - apart.length}개는 구간의 내용을 따릅니다</span></div>}
          {apart.map(({scene, number}) => row({scope: 'phrase', target: scene.id}, `${number}번 장면`, scene.shows, scene.hard ? [scene.hard] : undefined))}
        </div>
        <aside className={cx(part.pane, part.right)}>
          <div className={part.head}><h2>{asks.questions.length ? `선택할 내용 ${asks.questions.length}개` : '더 선택할 내용이 없습니다'}</h2></div>
          <MonitorSlot />
          <div className={css.panel}>
            {locked.length > 0 && <div style={{padding: '14px 16px'}}><Notice icon="lock" title={`이미 고른 ${locked.length}개 장면은 그대로 둡니다`}>직접 바꾸거나 확인한 장면은 비교 화면에서 선택해야 바뀝니다.</Notice></div>}
            {asks.questions.map((q) => <Choose key={q.id} question={q} />)}
            <Objects rows={now} />
            <div className={css.group} style={{border: 0}}>
              <div className={part.row}><h3>찾을 곳</h3><span className={ui.gap} /><Button size="small" onClick={() => setPlaces(true)}>변경</Button></div>
              <div className={css.places}>{ids.map((id) => <span key={id} className={cx(ui.tag, ui.tagGood)}><Icon name="check" />{SOURCES[id]}</span>)}{!ids.length && <p className={ui.s}>찾을 곳을 하나 이상 골라 주세요.</p>}</div>
              <label className={css.reference}><span><b>참고 화면도 찾기</b><br /><span className={ui.s}>음식, 바닷가처럼 잠깐 보여 줄 일반 화면</span></span><input type="checkbox" className={part.switch} checked={asks.reference_ok} onChange={(e) => t.setPlaces({reference_ok: e.target.checked})} /></label>
            </div>
          </div>
          {asks.questions.length > 0 && <div className={cx(part.foot, ui.s)}>고르지 않으면 추천 항목을 사용합니다</div>}
        </aside>
      </div>
      {places && <PlacesDialog onClose={() => setPlaces(false)} />}
    </ProjectFrame>
  );
}

function Pair({place, name, out, notes = [], big, editing, setEditing}: {place: Place; name: string; out: string; notes?: string[]; big?: boolean; editing: boolean; setEditing: (on: boolean) => void}) {
  const t = useCurrent(), a = t.data.asks.asks.find((x) => x.id === askId(place)), refined = a?.refined, [draft, setDraft] = useState('');
  const text = !a ? out : a.use === 'edited' && a.edited ? a.edited : a.use === 'raw' || !refined ? a.raw : refined.sentence;
  const about: [IconName, string][] = [
    ...(a?.exclude ? [['x', `제외: ${a.exclude}`] as [IconName, string]] : []),
    ...(a?.use === 'raw' ? [['pen', '작성한 문장 그대로 검색합니다'] as [IconName, string]] : a?.use === 'edited' ? [['pen', '직접 수정했습니다'] as [IconName, string]] : [...(refined?.assumed ?? []), ...(refined?.left_out ?? []).map((l) => `“${l.raw_part}” ${l.why}${l.instead ? ` ${l.instead}` : ''}`)].map((x): [IconName, string] => ['info', x])),
    ...notes.map((x): [IconName, string] => ['info', x]),
  ];
  const edit = () => { setDraft(text); setEditing(true); };
  const save = async () => {
    const next = draft.trim();
    // 요청 없이 고친 글은 그대로 요청이 된다. 다듬은 적이 있는 요청은 원래 적은 말을 남긴다
    if (next && next !== text && !(await t.setAsk(place, refined ? {use: 'edited', edited: next} : {raw: next, use: 'raw'}))) return;
    setEditing(false);
  };
  return (
    <div className={cx(css.pair, big && css.big)}>
      <b>{name}{a?.must && <><br /><span className={cx(ui.tag, ui.tagGood)}>꼭 필요</span></>}</b>
      <p className={a?.raw ? undefined : css.none}>{a?.raw || '요청 없음'}</p><Icon name="cr" />
      <div>
        {editing ? <><textarea className={ui.input} rows={3} autoFocus aria-label="검색 내용 수정" maxLength={500} value={draft} onChange={(e) => setDraft(e.target.value)} /><div className={part.row} style={{marginTop: 8}}><Button look="primary" size="small" icon="check" disabled={!draft.trim()} onClick={save}>저장</Button><Button size="small" onClick={() => setEditing(false)}>취소</Button></div></>
          : <><p className={css.out}>{text}</p>{about.map(([icon, x]) => <p key={x} className={css.note}><Icon name={icon} /><span>{x}</span></p>)}</>}
      </div>
      <div className={css.buttons}>
        <IconButton icon="pen" label={`${name} 수정`} disabled={editing} onClick={edit} />
        {a?.raw && refined && <IconButton icon="undo" label={a.use === 'refined' ? '원래 문장 사용' : '다듬은 문장 사용'} disabled={editing} onClick={() => t.setAsk(place, {use: a.use === 'refined' ? 'raw' : 'refined', edited: null})} />}
      </div>
    </div>
  );
}

function Choose({question: q}: {question: Question}) {
  const t = useCurrent(), picked = q.answer ?? q.recommended;
  const answer = async (label: string) => { await act(server.projects[':p'].questions[':q'].$post({param: {p: t.id, q: q.id}, json: {answer: label}})); await t.refresh(); };
  return (
    <div className={css.group} role="radiogroup" aria-label={q.text}><b>{q.text}</b>
      {q.options.map((o) => <button key={o.label} type="button" role="radio" aria-checked={o.label === picked} className={css.option} onClick={() => answer(o.label)}><span><b>{o.label}</b>{o.label === q.recommended && <> <span className={cx(ui.tag, ui.tagGood)}>추천</span></>}<br /><span className={ui.s}>{o.effect}</span></span><span className={cx(part.dot, css.dot)} /></button>)}
    </div>
  );
}

/** 화면에 꼭 나와야 하는 사람, 장소, 물건과 그것이 나올 장면 */
function Objects({rows}: {rows: {scene: ProjectData['scenes']['scenes'][number]; number: number}[]}) {
  const found = new Map<string, number[]>();
  for (const {scene, number} of rows) for (const name of scene.must_match) found.set(name, [...(found.get(name) ?? []), number]);
  const list = [...found].sort((a, b) => b[1].length - a[1].length).slice(0, 6);
  if (!list.length) return null;
  return <div className={css.group}><h3>검색 대상</h3><table className={css.objects}><tbody>{list.map(([name, at]) => <tr key={name}><th>{name}</th><td>{at.length > 4 ? `${at.slice(0, 4).join(', ')}번 등 ${at.length}개 장면` : `${at.join(', ')}번 장면`}</td></tr>)}</tbody></table></div>;
}
