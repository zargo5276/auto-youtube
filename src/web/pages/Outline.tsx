import {useState} from 'react';
import {averageSeconds} from '../../style.ts';
import {useTemplates} from '../api.ts';
import {ProjectFrame, EmptyStrip, Strip} from '../frame.tsx';
import {MonitorSlot} from '../monitor.tsx';
import {AiNote, Bare, Bones, part, Planned, plannedText, Radio, Todo} from '../parts.tsx';
import {useCurrent, type SentSection} from '../project.tsx';
import {ReferenceBox} from '../reference.tsx';
import {Button, clock, cx, Icon, IconButton, Notice, Segmented, Spinner, toast, ui} from '../ui.tsx';
import {Alike, MyAngle} from './Alike.tsx';
import {Lacking, Rewrite} from './Directions.tsx';
import {OutlineSample} from './Sample.tsx';
import css from './Outline.module.css';

const LEAST = 4;

/** 제목과 구성 */
export function Outline() {
  const t = useCurrent(), {script, research, view} = t.data, [asking, setAsking] = useState(false), [dragged, setDragged] = useState<string | null>(null), [over, setOver] = useState<string | null>(null);
  if (t.running === 'outline') return <Writing />;

  const write = async (again: boolean) => { if (await t.run('script', again ? {again} : {})) t.go('script'); };
  const {sections} = script, total = sections.reduce((n, s) => n + s.seconds, 0), direction = research.directions.find((d) => d.id === t.project.direction), busy = t.running !== null;
  let at = 0;
  const placed = sections.map((s) => { const start = at; at += s.seconds; return {...s, start}; });
  const change = (id: string, patch: Partial<SentSection>) => t.editSections((all) => all.map((s) => (s.id === id ? {...s, ...patch} : s)));
  const move = (id: string, to: number) => t.editSections((all) => { const rest = all.filter((s) => s.id !== id); return rest.toSpliced(to, 0, all.find((s) => s.id === id)!); });
  const remove = async (id: string) => { if (await t.editSections((all) => all.filter((s) => s.id !== id))) toast('구간을 삭제했습니다', t.undo); };
  const add = async () => {
    const ok = await t.editSections((all) => [...all, {id: `s${Math.max(0, /* 지운 구간의 번호를 다시 쓰면 그 구간의 문장과 음악이 새 구간에 붙는다 */ ...[...all.map((s) => s.id), ...t.now().script.lines.map((l) => l.section_id), ...t.now().edit.music.flatMap((m) => m.sections ?? [])].map((s) => Number(s.slice(1)) || 0)) + 1}`, name: '새 구간', content: '이 구간에서 다룰 내용을 적어 주세요.', seconds: 6, source_ids: [], shows: []}]);
    if (ok) toast('구간을 추가했습니다', t.undo);
  };
  const clips = placed.flatMap((s) => { const shows = s.shows.length ? s.shows : ['']; return shows.map((label, i) => ({id: `${s.id}-${i}`, start: s.start + (s.seconds * i) / shows.length, seconds: s.seconds / shows.length, label, text: plannedText()})); });
  return (
    <ProjectFrame plan={<Strip sections={placed} clips={clips} total={total} />} action={script.lines.length
      ? <Button look="warn" disabled={busy} onClick={() => setAsking(true)}>대본 다시 작성</Button>
      : <Button look="primary" disabled={busy} onClick={() => write(false)}>대본 작성</Button>}>
      <div className={css.two}>
        <div className={cx(part.pane, part.left)}>
          <div className={part.head}><h2>제목</h2><span className={ui.gap} />{t.busy === 'titles' ? <Spinner /> : <Button look="ghost" size="small" icon="redo" disabled={!direction || busy || t.busy !== null} onClick={() => t.help('titles', {task: 'titles'})}>다른 제목 추천</Button>}</div>
          <MonitorSlot />
          <div className={part.scroll}>
            <div role="radiogroup" aria-label="제목">{script.titles.map((x) => <Radio key={x.text} checked={t.project.title === x.text} onPick={() => t.change({title: x.text}, 0)}><b>{x.text}</b></Radio>)}</div>
            <label className={part.field} style={{marginTop: 14}}><b>직접 수정</b><textarea className={ui.input} rows={2} maxLength={100} value={t.project.title} onChange={(e) => t.change({title: e.target.value.replace(/\n/g, ' ')})} onBlur={t.keepTitle} /></label>
            <p className={ui.s} style={{marginTop: 6}}>{t.project.title.length}자. 40자 이하면 잘리지 않습니다.</p>
            {direction && <div className={part.box}><h3>고른 방향</h3><p className={ui.m} style={{marginTop: 2}}>{direction.title}</p><div style={{marginTop: 8}}><Button size="small" icon="cl" onClick={() => t.go('directions')}>방향 다시 선택</Button></div></div>}
            <ReferenceBox />
            <Shape />
          </div>
        </div>
        <div className={part.work}>
          <div className={css.head}><h2>구성</h2>{sections.some((s) => s.by === 'ai') && <AiNote>고른 방향과 근거 {research.materials.length}개를 바탕으로 AI가 작성</AiNote>}<span className={ui.gap} /><Button size="small" icon="plus" disabled={busy} onClick={add}>구간 추가</Button></div>
          <p className={cx(ui.s, css.about)}>구간마다 다룰 내용과 보여 줄 화면입니다. 대사는 아직 없고, 다음 단계에서 이 구성에 맞춰 작성합니다. 왼쪽 손잡이를 끌면 순서가 바뀝니다.</p>
          {research.status === 'need_material' && <div className={css.notice}><Lacking what="구성이나 대본을" /></div>}
          {view.stale.outline && <div className={css.notice}><Notice tone="ask" icon="warn" title={t.project.brief ? '방향이나 세부 항목이 바뀌었습니다' : '다른 방향을 골랐습니다'}>이 구성은 {t.project.brief ? '바뀌기 전의 내용으로' : '앞에서 고른 방향으로'} 만들었습니다. 이야기 방향 화면에서 구성을 다시 만들 수 있습니다.</Notice></div>}
          {t.project.brief && !script.lines.length && research.status === 'ok' && script.missing.length > 0 && <div className={css.notice}><Notice tone="ask" icon="warn" title="구성에 넣지 못한 내용이 있습니다">{script.missing.join(' ')}</Notice></div>}
          <Alike />
          <MyAngle />
          {script.lines.length > 0 && <div className={css.notice}><Notice tone="ask" icon="warn" title="이미 작성한 대본이 있습니다">여기서 바꾼 순서, 이름, 길이는 대본을 다시 작성해야 반영됩니다. 다시 작성하면 더빙도 처음부터 다시 정합니다.</Notice></div>}
          {Math.abs(total - t.project.target_seconds) > t.project.target_seconds * 0.15 && <p className={cx(ui.s, css.about)}>구간 길이의 합은 {clock(total)}이고 처음에 고른 길이는 {clock(t.project.target_seconds)}입니다. 대본의 길이는 처음에 고른 길이에 맞춥니다.</p>}
          {sections.length > 0 && <div className={cx(css.row, css.columns)}><span /><span>예상 시각</span><span>내용</span><span>화면</span></div>}
          {placed.map((s, i) => (
            <section key={s.id} aria-label={s.name} className={cx(css.row, dragged === s.id && css.dragged, over === s.id && dragged !== s.id && css.over)}
              onDragOver={(e) => { if (dragged) { e.preventDefault(); setOver(s.id); } }} onDrop={(e) => { e.preventDefault(); if (dragged && dragged !== s.id) void move(dragged, i); }}>
              <span className={css.handle} draggable title="끌어서 순서 변경" onDragStart={(e) => { e.dataTransfer.effectAllowed = 'move'; setDragged(s.id); }} onDragEnd={() => { setDragged(null); setOver(null); }}><Icon name="drag" /></span>
              <div><b>{clock(s.start)}</b> ~ {clock(s.start + s.seconds)}<br /><span className={ui.s}>약 {Math.round(s.seconds)}초</span>
                <div className={css.length}><button type="button" className={ui.iconButton} aria-label={`${s.name} 줄이기`} disabled={s.seconds <= LEAST} onClick={() => change(s.id, {seconds: Math.max(LEAST, s.seconds - 1)})}>−</button><button type="button" className={ui.iconButton} aria-label={`${s.name} 늘리기`} onClick={() => change(s.id, {seconds: s.seconds + 1})}>+</button></div></div>
              <div>
                <Bare big label="구간 이름" value={s.name} onCommit={(name) => change(s.id, {name: name.slice(0, 60)})} onLeave={(name) => t.leaveSection(s.id, {name: name.slice(0, 60)})} />
                <Bare label="구간 내용" value={s.content} onCommit={(content) => change(s.id, {content: content.slice(0, 1000)})} onLeave={(content) => t.leaveSection(s.id, {content: content.slice(0, 1000)})} />
                <div className={css.actions}>
                  {t.busy === s.id ? <Spinner /> : <Button look="ghost" size="small" disabled={!direction || busy || t.busy !== null} onClick={async () => { if (await t.help(s.id, {task: 'section', id: s.id})) toast('이 구간만 AI가 다시 썼습니다', t.undo); }}>AI로 다시 쓰기</Button>}
                  <IconButton icon="cl" label={`${s.name} 위로`} className={css.up} disabled={!i} onClick={() => move(s.id, i - 1)} /><IconButton icon="cr" label={`${s.name} 아래로`} className={css.up} disabled={i === sections.length - 1} onClick={() => move(s.id, i + 1)} />
                  <IconButton icon="trash" label={`${s.name} 삭제`} disabled={sections.length <= 2} onClick={() => remove(s.id)} />
                </div>
              </div>
              <div className={css.shows}>{s.shows.map((show, n) => <span key={n}><Planned /><span><b>{clock(s.start + (s.seconds * n) / s.shows.length)}</b> {show}</span></span>)}{!s.shows.length && <p className={ui.s}>대본을 쓸 때 정합니다</p>}</div>
            </section>
          ))}
          {sections.length < 2 && <div className={css.notice}><OutlineSample /></div>}
        </div>
      </div>
      {asking && <Rewrite onClose={() => setAsking(false)} onYes={() => write(true)} />}
    </ProjectFrame>
  );
}

/** 영상 템플릿과 장면 길이. 자료를 찾고 나면 장면이 이미 나뉘어 길이는 바꿀 수 없다 */
function Shape() {
  const t = useCurrent(), all = useTemplates().data?.templates ?? [], {edit: {template}, view} = t.data, {style} = t.project, off = t.running !== null, split = view.board.some((b) => b.searched), known = all.some((x) => x.id === template?.id);
  return (
    <div className={part.box}>
      <label><b className={ui.label}>영상 템플릿</b><select className={ui.input} disabled={off} value={known ? template!.id : ''} onChange={(e) => t.applyTemplate(e.target.value)}>{!known && <option value="" disabled>{template?.name ?? '직접 정한 모양'}</option>}{all.map((x) => <option key={x.id} value={x.id}>{x.name}</option>)}</select></label>
      <p className={ui.s} style={{marginTop: 6}}>자막, 움직임, 색감의 시작 값입니다. 편집 단계에서 보면서 바꿀 수 있습니다.</p>
      {!split && <><b className={ui.label} style={{marginTop: 14}}>장면 길이</b><Segmented wide label="장면 길이" value={style.pace} options={[{value: 'fast', text: '짧게'}, {value: 'mid', text: '보통'}, {value: 'slow', text: '길게'}]} onChange={(pace) => t.change({style: {...style, pace}}, 0)} /><p className={ui.s} style={{marginTop: 6}}>장면 하나에 평균 {averageSeconds(t.project).toFixed(1)}초</p></>}
    </div>
  );
}

function Writing() {
  const t = useCurrent(), {job, view} = t.data;
  return (
    <ProjectFrame plan={<EmptyStrip seconds={t.project.target_seconds} count={view.scenes} started />} action={<Button look="primary" disabled>대본 작성</Button>}>
      <div className={css.two}>
        <div className={cx(part.pane, part.left)}>
          <div className={part.head}><h2>제목</h2><span className={ui.gap} /><Spinner /></div>
          <MonitorSlot />
          <div className={part.scroll}>{[0, 1, 2].map((i) => <span key={i} className={part.bone} style={{height: 38, marginBottom: 12}} />)}<div style={{marginTop: 18}}><Todo steps={['자료에서 사실 정리', '제목과 구간 작성']} at={job?.step === '자료에서 사실 정리' ? 0 : 1} /></div></div>
          <div className={part.foot}><Button size="small" icon="x" onClick={t.stop}>중지</Button><span className={ui.s}>창을 닫아도 계속 진행됩니다</span></div>
        </div>
        <div className={part.work}><div className={css.head}><h2>구성</h2></div>{[0, 1, 2, 3].map((i) => <div key={i} className={css.row}><span /><Bones widths={['100%']} /><div><Bones widths={['40%', '100%', '70%']} /></div><div className={css.shows}><span className={part.bone} style={{height: 64}} /></div></div>)}</div>
      </div>
    </ProjectFrame>
  );
}
