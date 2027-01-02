import {useState, type CSSProperties} from 'react';
import {Extend, groupsOf, mediaOf, NextAction, openScene, LeftToCheck, toCheck, type Row} from '../board.tsx';
import {ProjectFrame} from '../frame.tsx';
import {act, server} from '../api.ts';
import {morphFrom} from '../morph.ts';
import {Later, useUsual} from '../later.tsx';
import {MonitorSlot} from '../monitor.tsx';
import {LiveClip, picture} from '../picture.tsx';
import {AiMark, FileDialog, KINDS, part, Planned, RELATIONS, Thumb} from '../parts.tsx';
import {useCurrent, type Media} from '../project.tsx';
import {Button, clock, cx, Icon, Notice, Segmented, Spinner, timeText, ui} from '../ui.tsx';
import asked from './Ask.module.css';
import {MakeMany} from './MakeTab.tsx';
import css from './Scenes.module.css';

const MANY = 40;

/** 장면마다 찾은 자료. 찾는 동안 채워지는 것을 보고, 못 찾은 장면은 대신 쓸 것을 고른다 */
export function Scenes() {
  const t = useCurrent(), {view, job, scenes, media} = t.data, finding = t.running === 'find', stopped = job?.kind === 'find' && ['limited', 'failed', 'interrupted'].includes(job.state);
  const total = view.board.length, waiting = view.board.filter((b) => !b.searched), missing = view.board.filter((b) => b.searched && !mediaOf(t.data, b).picked);
  const [picked, setPicked] = useState<string | null>(null), [choice, setChoice] = useState<string | null>(null), [busy, setBusy] = useState(false);
  const row = missing.find((b) => b.id === picked) ?? missing[0], asking = !finding && !stopped && !waiting.length && row;
  const open = (id: string) => openScene(t, id), show = (id: string) => { if (!missing.some((b) => b.id === id)) return open(id); setPicked(id); setChoice(null); document.getElementById(`cell-${id}`)?.scrollIntoView({block: 'nearest'}); };
  const put = async (id: string, m: string) => { setBusy(true); await act(server.projects[':p'].scenes[':s'].pick.$post({param: {p: t.id, s: id}, json: {media: m}})); await t.refresh(); setBusy(false); setChoice(null); };
  /** 못 찾은 장면에 대신 쓸 만한 것. AI가 본 후보 가운데 틀리지 않은 것만 */
  const options = (asking ? scenes.scenes.find((s) => s.id === asking.id)?.candidates ?? [] : []).filter((c) => c.verdict !== 'wrong' && c.relation !== 'off' && !c.problem && !scenes.scenes.some((s) => s.pick === c.media))
    .sort((a, b) => Number(b.verdict === 'fit') - Number(a.verdict === 'fit')).flatMap((c) => { const m = media.media.find((x) => x.id === c.media); return m ? [{c, m}] : []; }).slice(0, 3);
  const action = asking && options.length ? <Button look="primary" icon="check" disabled={!choice || busy || t.running !== null} onClick={() => put(asking.id, choice!)}>선택한 자료 사용</Button>
    : !finding && !stopped && waiting.length ? <Button look="primary" icon="search" disabled={t.running !== null} onClick={t.search}>이어서 검색</Button>
    : finding || stopped || asking ? <Button look="primary" disabled>장면 확인</Button> : <NextAction />;
  // 모두 찾은 뒤에는 확인할 장면부터 하나씩 본다
  if (!finding && !stopped && !waiting.length && !asking) return (
    <ProjectFrame onPick={open} action={action}><div className={css.review}><Queue /><Wall onPick={open} /></div></ProjectFrame>
  );
  return (
    <ProjectFrame quiet={stopped} at={asking ? asking.id : undefined} onPick={asking ? show : undefined} action={action}>
      <div className={cx(css.find, finding && css.filling)}>
        <Wall title={finding ? '장면마다 자료를 채우고 있습니다' : missing.length + waiting.length ? `${total}개 장면 중 ${total - missing.length - waiting.length}개를 찾았습니다` : `${total}개 장면의 자료를 모두 찾았습니다`} at={asking ? asking.id : undefined} onPick={asking ? show : undefined} />
        <aside className={cx(part.pane, part.right)}>
          <MonitorSlot />
          {finding ? <Finding /> : stopped ? <Stopped left={waiting.length} found={total - waiting.length} /> : asking ? <Instead row={asking} count={missing.length} {...{options, choice, setChoice}} onAdded={(m) => put(asking.id, m)} /> : <Rest waiting={waiting.length} />}
        </aside>
      </div>
    </ProjectFrame>
  );
}

/* ───────── 장면 벽 ───────── */

/** 영상 안에서의 움직임을 벽에서도 비슷하게 보인다 */
const MOVES: Record<string, string> = {none: 'still', out: 'out', pan: 'pan', down: 'pan'};
/** 벽을 처음 연 때에만 장면이 차례로 밝아진다 */
let dawned = false;
type Filter = 'all' | 'check' | 'changed';
/** 제목이 없으면 장면을 골라 볼 수 있다 */
function Wall({title, at, onPick}: {title?: string; at?: string; onPick?: (id: string) => void}) {
  const t = useCurrent(), [size, setSize] = useState(232), tall = t.data.project.format === 'short', [filter, setFilter] = useState<Filter>('all'), [making, setMaking] = useState(false), {board} = t.data.view, moved = (row: Row) => { const {scene} = mediaOf(t.data, row); return Boolean(scene && (scene.pick !== scene.first_pick || scene.insert)); }, shown = (row: Row) => filter === 'all' || (filter === 'check' ? row.why !== null : moved(row));
  const groups = groupsOf(t.data).map((g) => ({...g, rows: g.rows.filter(({row}) => shown(row))})).filter((g) => g.rows.length), tiny = size < 120, plain = !tiny && groups.length > 1 && t.data.view.board.length <= MANY, [dawn] = useState(() => { const first = !dawned && !title && board.length <= MANY; dawned = true; return first; });
  const cell = (row: Row, number: number) => <Cell key={row.id} row={row} number={number} tall={tall} current={row.id === at} onPick={onPick} />;
  return (
    <div className={cx(css.board, dawn && css.dawn)} data-sheet="">
      <div className={css.bar}>{title ? <h2>{title}</h2> : <Segmented label="보일 장면" value={filter} options={[{value: 'all', text: `전체 ${board.length}`}, {value: 'check', text: `확인 필요 ${toCheck(t.data).length}`}, {value: 'changed', text: `변경함 ${board.filter(moved).length}`}]} onChange={setFilter} />}<span className={ui.gap} />{!title && <><Button size="small" icon="photo" disabled={t.running !== null} onClick={() => setMaking(true)}>AI로 만들기</Button><Button size="small" icon="pen" disabled={t.running !== null} onClick={() => t.go('ask')}>자료 요청 수정</Button></>}<label className={part.row}><Icon name="photo" size={14} /><input type="range" min={58} max={340} value={size} aria-label="미리보기 크기" onChange={(e) => setSize(Number(e.target.value))} /><Icon name="photo" /></label></div>
      <div className={cx(css.wall, tiny && css.tiny)} style={{'--side': `${tall ? Math.round(size * 0.62) : size}px`} as CSSProperties}>
        {!groups.length ? <div className={css.nothing}><div><Icon name="check" size={32} /><h2>{filter === 'check' ? '확인할 장면이 없습니다' : '변경한 장면이 없습니다'}</h2><Button onClick={() => setFilter('all')}>전체 보기</Button></div></div> : plain
          ? <div className={cx(css.cells, css.flow)}>{groups.flatMap((g) => g.rows.map(({row, at: n}, i) => <div key={row.id} className={css.column}>{i ? <i className={css.gap} /> : <h3><span>{g.name}</span><span className={ui.s}>{clock(g.start)}</span></h3>}{cell(row, n + 1)}</div>))}</div>
          : groups.map((g) => <section key={g.key}><h3 className={css.sticky}>{g.name}<span className={ui.s}>{clock(g.start)}, {g.rows.length}개 장면</span></h3><div className={css.cells}>{g.rows.map(({row, at: n}) => cell(row, n + 1))}</div></section>)}
      </div>
      {making && <MakeMany onClose={() => setMaking(false)} />}
    </div>
  );
}

function Cell({row, number, tall, current, onPick}: {row: Row; number: number; tall: boolean; current: boolean; onPick?: (id: string) => void}) {
  const t = useCurrent(), {scene, picked} = mediaOf(t.data, row), missing = row.searched && !picked, making = t.data.makes.some((m) => m.scene === row.id && m.state !== 'failed' && !m.waiting), relation = scene?.candidates.find((c) => c.media === picked?.id)?.relation;
  const inside = (
    <>
      <span className={cx(css.picture, picture.moving, tall && css.tall)} data-move={picked?.kind === 'clip' ? 'still' : MOVES[scene?.motion ?? '']}>
        {picked ? <Thumb of={picked} bare>{picked.kind === 'clip' && picked.file && <LiveClip src={`/api/media/${t.id}/asset/${picked.id}`} from={scene?.start ?? 0} />}</Thumb> : missing ? <span className={css.none}><Icon name="search" /></span> : t.running === 'find' ? <span className={cx(part.thumb, part.waiting)} /> : <Planned method={scene?.draw?.kind} clip={scene?.media === 'clip'} />}
        {(missing || row.why || making) && <span className={css.top}>{making && <span className={cx(ui.tag, ui.tagDark)}><Icon name="clock" />AI로 만드는 중</span>}{missing ? <span className={cx(ui.tag, ui.tagBad)}><Icon name="warn" />자료 없음</span> : <span className={css.need}><Icon name="flag" />확인 필요</span>}</span>}
        {(missing || row.why) && <i className={css.mark}><Icon name={missing ? 'warn' : 'flag'} /></i>}
        {picked && <span className={css.bottom}>{picked.ai && <AiMark of={picked} />}{relation && relation !== 'off' && relation !== 'real' && <span className={cx(ui.tag, part[relation])}>{RELATIONS[relation]}</span>}<Kind of={picked} /></span>}
      </span>
      <p><time>{clock(row.start)}</time>{row.text}</p>
    </>
  );
  const look = cx(css.cell, missing && css.missing, picked && row.why && css.flag, current && css.current), label = `${number}번 장면${missing ? ', 자료 없음' : row.why ? ', 확인 필요' : ''}: ${row.text}`, title = [picked?.title, row.why].filter(Boolean).join('\n') || undefined;
  return onPick ? <button type="button" id={`cell-${row.id}`} className={look} style={{'--k': number} as CSSProperties} aria-label={label} title={title} onClick={(e) => { if (e.detail) morphFrom(e.currentTarget.querySelector('img')); onPick(row.id); }}>{inside}</button> : <div id={`cell-${row.id}`} className={look} role="group" aria-label={label} title={title}>{inside}</div>;
}
const Kind = ({of: m}: {of: Media}) => <span className={css.kind}>{KINDS[m.kind][0]}</span>;

/* ───────── 오른쪽: 찾는 동안, 멈췄을 때, 고를 때 ───────── */

function Log() {
  const t = useCurrent(), {job, view} = t.data;
  // 글의 앞에 장면 번호가 있다. 그 장면의 지금 상태로 표시를 정한다
  const icon = (text: string) => { const row = view.board[Number(/^(\d+)번/.exec(text)?.[1] ?? 0) - 1]; return !row ? 'search' : /하지 못했습니다|남겨 두었습니다/.test(text) || (row.searched && !mediaOf(t.data, row).picked) ? 'x' : row.why ? 'flag' : 'check'; };
  return <ul className={css.log}>{[...(job?.log ?? [])].reverse().map((l) => <li key={`${l.at}${l.text}`}><Icon name={icon(l.text)} /><span>{l.text}</span></li>)}</ul>;
}

function Finding() {
  const t = useCurrent(), usual = useUsual(), {job, view} = t.data, total = view.board.length, found = view.board.filter((b) => b.searched).length, resting = job?.step === 'Pixabay 대기';
  const without = async () => { await act(server.projects[':p'].job.$delete({param: {p: t.id}})); await t.run('find', {without: ['pixabay']}); };
  return (
    <>
      <div className={part.head}><h2>검색 기록</h2><span className={ui.gap} /><Spinner /></div>
      <div className={part.scroll}>
        {resting && <div style={{marginBottom: 14}}><Notice tone="bad" icon="warn" title="Pixabay 검색이 잠시 제한됐습니다">짧은 시간에 검색을 많이 해서 1분 정도 기다려야 합니다. 1분 뒤 자동으로 계속합니다. 찾은 {found}개 장면은 그대로 있습니다.</Notice><div style={{display: 'grid', marginTop: 8}}><Button icon="search" onClick={without}>Pixabay 없이 계속하기</Button></div></div>}
        <p><b>{found} / {total}장면</b> <span className={ui.s}>{job?.step}{job?.step !== '자료 검색' && !resting && job?.total ? ` ${job.done}/${job.total}` : ''}</span></p>
        <div className={part.progress}><i style={{width: `${(found / total) * 100}%`}} /></div>
        <p className={ui.s} style={{marginTop: 10}}>{usual}.</p><Later />
        <Log />
      </div>
      <div className={part.foot}><Button size="small" icon="x" onClick={t.stop}>중지</Button><span className={ui.s}>창을 닫아도 계속 진행됩니다</span></div>
    </>
  );
}

function Stopped({found, left}: {found: number; left: number}) {
  const t = useCurrent(), job = t.data.job!, limited = job.state === 'limited', {message, next} = job.error ?? {message: '작업실이 꺼져 검색이 중간에 멈췄습니다', next: '이어서 할 수 있습니다.'}, {kind, options} = job.resume ?? {kind: job.kind, options: {}};
  return (
    <>
      <div className={part.head}><h2>{limited ? '자료 고르기가 멈췄습니다' : '검색이 멈췄습니다'}</h2></div>
      <div className={part.scroll}>
        <Notice tone={limited ? 'ask' : 'bad'} icon={limited ? 'clock' : 'warn'} title={message}>{next}{job.resets_at && ` ${timeText(job.resets_at)}에 초기화됩니다.`}</Notice>
        <div style={{marginTop: 12}}><Notice icon="check" title="지금까지 작업은 저장했습니다">찾은 {found}개 장면은 그대로 있습니다. {left > 0 && `이어서 하면 남은 ${left}개만 찾습니다.`}</Notice></div>
        <div style={{display: 'grid', gap: 8, marginTop: 14}}><Button look="primary" icon="play" disabled={t.running !== null} onClick={() => t.run(kind, options)}>이어서 하기</Button></div>
        {job.error?.code === 'claude_limit' && <p className={ui.s} style={{marginTop: 12}}>Claude 앱과 Claude Code에서 쓴 양도 포함됩니다. 사용량은 위의 Claude 5시간을 누르면 볼 수 있습니다.</p>}
      </div>
    </>
  );
}

type Option = {c: {media: string; sees: string; relation: keyof typeof RELATIONS | 'off'}; m: Media};
function Instead({row, count, options, choice, setChoice, onAdded}: {row: Row; count: number; options: Option[]; choice: string | null; setChoice: (id: string) => void; onAdded: (media: string) => void}) {
  const t = useCurrent(), [file, setFile] = useState(false), number = t.data.view.board.findIndex((b) => b.id === row.id) + 1, {scene} = mediaOf(t.data, row);
  const request = t.data.asks.asks.find((a) => a.id === `phrase-${row.id}`)?.raw;
  return (
    <>
      <div className={part.head}><h2>{count === 1 ? '한 가지만 선택해 주세요' : `자료를 정할 장면 ${count}개`}</h2></div>
      <div className={asked.panel}>
        <div style={{padding: '14px 16px 0'}}>
          <Notice tone="ask" icon="search" title={`${number}번 장면에 맞는 자료를 찾지 못했습니다`}>검색어를 바꿔 한 번 더 찾았습니다. 요청한 조건을 임의로 바꾸지 않고 여쭤봅니다.</Notice>
          <p style={{marginTop: 12}}><span className={ui.s}>대사</span><br />{row.text}</p>
          <p style={{marginTop: 6}}><span className={ui.s}>작성한 요청</span><br />{request || '요청 없음'}</p>
          {scene?.reason && <p style={{marginTop: 6}}><span className={ui.s}>찾은 결과</span><br />{scene.reason}</p>}
        </div>
        {options.length > 0 && <div className={asked.group} role="radiogroup" aria-label="대신 무엇을 사용할까요?"><b>대신 무엇을 사용할까요?</b>{options.map(({c, m}) => (
          <button key={m.id} type="button" role="radio" aria-checked={choice === m.id} className={cx(asked.option, asked.pictured)} onClick={() => setChoice(m.id)}><Thumb of={m} bare /><span><b>{c.sees}</b><br /><span className={ui.s}>{c.relation !== 'off' && RELATIONS[c.relation]}, {m.credit}</span></span><span className={cx(part.dot, asked.dot)} /></button>
        ))}</div>}
        <div style={{padding: '14px 16px 0'}}><Extend at={number - 1} /></div>
        <div className={part.row} style={{padding: '14px 16px', flexWrap: 'wrap'}}><Button icon="search" onClick={() => openScene(t, row.id)}>직접 검색</Button><Button icon="up" onClick={() => setFile(true)}>내 사진 추가</Button><Button icon="pen" onClick={() => t.go('ask')}>요청 수정</Button></div>
      </div>
      {file && <FileDialog onClose={() => setFile(false)} onAdded={onAdded} />}
    </>
  );
}

/** 확인할 장면과 까닭, 영상을 만들 때까지의 순서 */
function Queue() {
  const t = useCurrent(), {view} = t.data, list = view.board.map((row, i) => ({row, number: i + 1})).filter(({row}) => row.why);
  return (
    <aside className={cx(part.pane, part.left)}>
      <div className={part.head}><h2>확인할 장면</h2><span className={cx(ui.tag, list.length ? ui.tagAsk : ui.tagGood)}>{list.length}</span></div>
      <MonitorSlot />
      <div className={part.scroll} style={{padding: '10px 12px'}}>
        {t.data.trials.undo > 0 && <div style={{marginBottom: 10}}><Notice icon="undo" title={`요청에 맞춰 ${t.data.trials.undo}개 장면을 바꿨습니다`}><Button size="small" disabled={t.running !== null} onClick={async () => { await act(server.projects[':p'].trials.undo.$post({param: {p: t.id}})); await t.refresh(); }}>한 번에 되돌리기</Button></Notice></div>}
        {!list.length && <Notice icon="check" title="모두 확인했습니다">장면을 누르면 언제든 바꿀 수 있습니다.</Notice>}
        {list.map(({row, number}) => { const {picked} = mediaOf(t.data, row); return <button key={row.id} type="button" className={css.check} onClick={() => openScene(t, row.id)}>{picked ? <Thumb of={picked} bare /> : <span className={css.none}><Icon name="search" /></span>}<b>{number}번. {row.why}</b><span className={ui.s}>{row.text}</span></button>; })}
        <details style={{marginTop: 14}}><summary><b>검색 기록</b></summary><Log /></details>
      </div>
      <div className={part.foot} style={{display: 'block', padding: '11px 16px'}}><LeftToCheck /></div>
    </aside>
  );
}

/** 아직 찾지 않은 장면이 남은 때 */
function Rest({waiting}: {waiting: number}) {
  const t = useCurrent();
  return (
    <>
      <div className={part.head}><h2>검색 기록</h2></div>
      <div className={part.scroll}><Notice tone="ask" icon="warn" title={`자료를 찾지 않은 장면이 ${waiting}개 있습니다`}>이어서 검색을 누르면 남은 장면만 찾습니다.</Notice><Log /></div>
      <div className={part.foot}><Button size="small" icon="pen" disabled={t.running !== null} onClick={() => t.go('ask')}>자료 요청 수정</Button></div>
    </>
  );
}
