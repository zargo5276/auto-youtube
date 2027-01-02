import {useEffect, useMemo, useRef, useState, type DragEvent, type ReactNode} from 'react';
import {FPS} from '../../video/input.ts';
import {LIMITS} from '../../look.ts';
import type {Try} from '../../video/rows.ts';
import {act, server, upload} from '../api.ts';
import {canPlay, Extend, groupsOf, mediaOf, NextAction, LeftToCheck, readAgain, toCheck, type Row, type Scene} from '../board.tsx';
import {ProjectFrame} from '../frame.tsx';
import {usePlayKeys} from '../keys.tsx';
import {AiMark, KINDS, part, RELATIONS, SOURCES, Thumb, useDraft, usePlaces} from '../parts.tsx';
import {LiveClip, Loop} from '../picture.tsx';
import {stage, useFilm, useStage, type Draft} from '../player.tsx';
import {useCurrent, type Media} from '../project.tsx';
import {FilmStrip} from '../timeline.tsx';
import {Button, clock, cx, Dialog, Icon, IconButton, Notice, Segmented, Spinner, toast, ui} from '../ui.tsx';
import {MadeFacts, MakeTab} from './MakeTab.tsx';
import {PhotoMark} from './PhotoMark.tsx';
import css from './Material.module.css';

/** 확인 완료로 넘길 수 없는 까닭 */
const SHORT = '영상 클립이 장면보다 짧습니다';
/** 장면 하나의 자료를 고른다. 모양은 편집 단계에서 정한다 */
export function Material() {
  const t = useCurrent(), {data} = t, {board} = data.view, left = toCheck(data), at = Math.max(0, board.findIndex((b) => b.id === (t.scene ?? left[0]?.id))), row = board[at]!;
  const [draft, setDraft] = useState<Draft>(null), [hover, setHover] = useState<string | null>(null), [asking, setAsking] = useState<Media | null>(null);
  const change = useMemo((): Try | null => (hover ? {scenes: [{id: row.id, pick: hover, insert: null, focus: null, start: 0}]} : draft && {scenes: [draft]}), [hover, draft, row.id]), props = useFilm(data, change), now = props.timeline.scenes[at]!, middle = (now.from + now.frames * 0.45) / FPS, {control, stage: picture, fonts} = useStage(props, middle);
  const {scene, picked} = mediaOf(data, row), locked = t.running !== null || t.busy !== null, choices = choicesOf(data, row, scene);

  // 다른 장면을 고르면 그 장면의 가운데를 보인다
  const shown = useRef(row.id);
  useEffect(() => { if (shown.current !== row.id) { shown.current = row.id; setHover(null); setDraft(null); control.seek(middle); } }, [row.id]);
  useEffect(() => { t.setScene(row.id); }, []);

  const open = (n: number) => { const next = board[n]; if (next) t.setScene(next.id); };
  const pick = async (m: Media, insertAt?: number) => {
    if (locked) return;
    if (m.use === 'ask' && !m.allowed) return setAsking(m);
    setHover(null);
    if (await t.pickMedia(row.id, m.id, insertAt)) control.seek(insertAt === undefined ? middle : now.from / FPS + insertAt + 0.2);
  };
  const commit = async (change: NonNullable<Draft>) => { await t.editScenes([change]); setDraft(null); };
  /** 확인을 마치고 다음으로 간다. 남은 것이 있으면 그 장면으로 간다 */
  const keep = async () => {
    if (locked || !picked) return;
    if (picked.use === 'ask' && !picked.allowed) return setAsking(picked);
    if (row.why === SHORT) return toast('클립의 시작 지점을 당기거나 다른 자료를 골라 주세요');
    if (row.why && !(await t.editScenes([{id: row.id, kept: row.print, sure: true}]))) return;
    const rest = left.filter((b) => b.id !== row.id), next = row.why ? rest.find((b) => b.start > row.start) ?? rest[0] : board[at + 1];
    if (next) return t.setScene(next.id);
    if (row.why) toast('모든 장면을 확인했습니다');
    t.go('scenes');
  };
  usePlayKeys(control, {
    ArrowLeft: () => open(at - 1), ArrowRight: () => open(at + 1), Enter: () => void keep(), Escape: () => t.go('scenes'),
    ...Object.fromEntries(choices.slice(0, 9).map(({m}, i) => [`Digit${i + 1}`, () => void pick(m)])),
  });
  const others = left.length - (row.why ? 1 : 0), before = board[at - 1], after = board[at + 1];
  return (
    <ProjectFrame action={<NextAction />} strip={<FilmStrip {...{props, control, fonts}} full at={row.id} onPick={t.setScene} onDraft={setDraft} onCommit={commit} />}>
      <div className={css.edit}>
        <Map at={row.id} onPick={t.setScene} />
        <section data-sheet="" className={stage.stage} aria-label="미리보기">
          <div className={stage.bar}>
            <b>{at + 1}번 장면</b><span className={stage.quiet}>{clock(now.from / FPS)}, {(now.frames / FPS).toFixed(1)}초</span>{hover && <span className={cx(ui.tag, ui.tagAsk)}>비교 중</span>}{t.busy?.startsWith('pick-') && <><Spinner told /><span className={stage.quiet}>자료를 받는 중</span></>}<span className={ui.gap} />
            <IconButton icon="prev" label="이전 장면 ←" disabled={!before} onClick={() => open(at - 1)} /><IconButton icon="next" label="다음 장면 →" disabled={!after} onClick={() => open(at + 1)} />
            <Button size="small" icon="play" onClick={() => control.play(before?.start ?? row.start, after ? after.start + after.seconds : data.view.total)}>앞뒤 장면과 재생</Button>
          </div>
          {picture}
          <div className={css.lines}>
            {before && <button type="button" onClick={() => open(at - 1)}><span>{clock(before.start)}</span> {before.text}</button>}
            <Said key={row.id} row={row} />
            {after && <button type="button" onClick={() => open(at + 1)}><span>{clock(after.start)}</span> {after.text}</button>}
          </div>
        </section>
        <aside className={cx(part.pane, part.right)}>
          <div className={part.head}><h2>자료</h2><span className={ui.gap} /><Button size="small" icon="frame" disabled={!canPlay(data)} onClick={() => t.go('edit')}>편집에서 열기</Button></div>
          <div className={part.scroll} key={row.id}>
            <MediaTab {...{row, at, choices, pick, setHover, locked}} onDraft={(next) => { setDraft(next); if (next) control.seek((now.from + now.frames * 0.92) / FPS); }} seconds={now.frames / FPS} />
          </div>
          <div className={part.foot}>
            {scene?.first_pick && scene.pick !== scene.first_pick && <IconButton icon="undo" label="처음 자료로 되돌리기" disabled={locked} onClick={() => t.editScenes([{id: row.id, pick: scene.first_pick, pick_by: 'ai', pick_from: row.picked, reviewed: null, focus: null, start: 0, kept: null}])} />}
            <Button look="primary" icon="check" style={{flex: 1}} disabled={!picked || locked} onClick={keep}>{!picked ? '자료를 선택해 주세요' : row.why ? (others ? '확인 완료, 다음 장면' : '확인 완료') : '다음 장면'}<kbd>Enter</kbd></Button>
          </div>
        </aside>
      </div>
      {asking && <Terms of={asking} onClose={() => setAsking(null)} onAgree={async () => { const m = asking; setAsking(null); if (await act(server.projects[':p'].media[':m'].$patch({param: {p: t.id, m: m.id}, json: {allowed: true}}))) await t.pickMedia(row.id, m.id); }} />}
    </ProjectFrame>
  );
}

/* ───────── 왼쪽: 장면 전체 ───────── */

function Map({at, onPick}: {at: string; onPick: (id: string) => void}) {
  const t = useCurrent(), {data} = t, many = data.view.board.length > 40, box = useRef<HTMLDivElement>(null);
  useEffect(() => { box.current?.querySelector('[aria-current=true]')?.scrollIntoView({block: 'nearest'}); }, [at]);
  return (
    <aside className={cx(part.pane, part.left, css.side)} data-sheet="">
      <div className={css.all}><Button size="small" icon="grid" onClick={() => t.go('scenes')}>전체 장면</Button><span className={ui.s}>확인 필요 {toCheck(data).length}</span></div>
      <div ref={box} className={part.scroll} style={{padding: '4px 12px 12px'}}>
        {groupsOf(data).map((g) => <section key={g.key}><h3 className={css.group}>{g.name}</h3><div className={cx(css.map, data.project.format === 'short' && css.tall, many && css.many)}>{g.rows.map(({row, at: n}) => {
          const {picked} = mediaOf(data, row);
          return <button key={row.id} type="button" className={row.why === null ? undefined : picked ? css.flag : css.bad} aria-current={row.id === at} aria-label={`${n + 1}번 장면${row.why === null ? '' : picked ? ', 확인 필요' : ', 자료 없음'}`} title={`${n + 1}번. ${row.text}`} onClick={() => onPick(row.id)}>{picked ? <Thumb of={picked} bare /> : <span className={css.none}><Icon name="search" /></span>}{row.why !== null && <i className={css.mark}><Icon name={picked ? 'flag' : 'warn'} /></i>}</button>;
        })}</div></section>)}
      </div>
      <div className={part.foot} style={{display: 'block', padding: '11px 16px'}}><LeftToCheck /></div>
    </aside>
  );
}

/** 이 장면의 대사. 고치면 대본도 함께 바뀌고 음성을 다시 만들어야 한다 */
function Said({row}: {row: Row}) {
  const t = useCurrent(), line = t.data.view.lines.find((l) => l.id === row.line_id), stale = line?.voice === 'stale', need = line?.need ?? null, off = t.busy !== null || t.running !== null, sources = t.data.script.lines.find((l) => l.id === row.line_id)?.source_ids ?? [];
  const quotes = t.data.research.materials.filter((m) => sources.includes(m.id)).map((m) => m.quote).join(' / ');
  const {text, change, flush} = useDraft(row.text.trim(), async (next) => (!next.trim() || next.trim() === row.text.trim() ? true : t.editScenes([{id: row.id, text: next.trim()}])), (next) => { if (next.trim() && next.trim() !== row.text.trim()) void act(server.projects[':p'].scenes.$patch({param: {p: t.id}, json: [{id: row.id, text: next.trim()}]}, {init: {keepalive: true}})); });
  return (
    <>
      <textarea rows={1} aria-label="이 장면의 대사" value={text} maxLength={LIMITS.caption} disabled={t.running !== null} onChange={(e) => change(e.target.value.replace(/\n/g, ' '))} onBlur={flush} />
      {need === 'check' && <div className={css.stale}><span className={cx(ui.tag, ui.tagAsk)}>사실 확인 필요</span><span title={quotes}>근거: {quotes}</span><span className={ui.gap} /><Button size="small" icon="check" disabled={off} onClick={async () => { await flush(); await act(server.projects[':p'].lines[':l'].check.$post({param: {p: t.id, l: row.line_id}})); await t.refresh(); }}>사실 확인 완료</Button></div>}
      {(need === 'source' || need === 'fix') && <div className={css.stale}><span className={cx(ui.tag, ui.tagBad)}>{need === 'source' ? '근거 필요' : '수정 필요'}</span><span>대본에서 이 문장을 확인해 주세요</span><span className={ui.gap} /><Button size="small" onClick={async () => { await flush(); t.go('script'); }}>대본에서 보기</Button></div>}
      {stale && <div className={css.stale}><span className={cx(ui.tag, ui.tagAsk)}>음성 다시 만들기 필요</span><span>음성은 고치기 전 대사로 읽습니다</span><span className={ui.gap} /><Button size="small" icon="mic" disabled={off} onClick={async () => { await flush(); await readAgain(t, [row.line_id]); }}>음성 다시 만들기</Button></div>}
    </>
  );
}

/* ───────── 오른쪽: 자료 ───────── */

type Choice = {m: Media; relation: keyof typeof RELATIONS | null};
/** AI가 본 후보 가운데 틀리지 않은 것과 지금 쓰는 것. 다른 장면이 쓰는 것은 뺀다 */
function choicesOf({media, scenes}: ReturnType<typeof useCurrent>['data'], row: Row, scene: Scene | undefined): Choice[] {
  const taken = new Set(scenes.scenes.filter((s) => s.id !== row.id).map((s) => s.pick)), seen = (scene?.candidates ?? []).filter((c) => c.verdict !== 'wrong' && !c.problem && !taken.has(c.media)).toSorted((a, b) => Number(b.verdict === 'fit') - Number(a.verdict === 'fit'));
  const ids = [...new Set([scene?.first_pick, ...seen.map((c) => c.media), ...media.media.filter((m) => m.ai?.scene === row.id && !taken.has(m.id)).map((m) => m.id), scene?.pick])];
  return ids.flatMap((id) => { const m = media.media.find((x) => x.id === id), c = scene?.candidates.find((x) => x.media === id)?.relation; return m ? [{m, relation: c === undefined || c === 'off' ? (m.relation === 'off' ? null : m.relation) : c}] : []; });
}

type Picking = {row: Row; at: number; seconds: number; choices: Choice[]; pick: (m: Media, at?: number) => void; setHover: (id: string | null) => void; onDraft: (draft: Draft) => void; locked: boolean};
function MediaTab(p: Picking) {
  const [from, setFrom] = useState<'found' | 'search' | 'make' | 'mine'>('found'), made = p.choices.filter((c) => c.m.ai), {picked} = mediaOf(useCurrent().data, p.row);
  return (
    <>
      <div style={{marginBottom: 12}}><Segmented wide label="자료 고르는 방법" value={from} options={[{value: 'found', text: '후보'}, {value: 'search', text: '검색'}, {value: 'make', text: 'AI로 만들기'}, {value: 'mine', text: '내 파일'}]} onChange={setFrom} /></div>
      {from === 'found' ? <Found {...p} onMake={() => setFrom('make')} /> : from === 'make' ? <MakeTab row={p.row} locked={p.locked} onSearch={() => setFrom('search')}>{made.length > 0 && <div><Cards label="이 장면에 만든 것" choices={made} p={p} />{picked?.ai && <MadeFacts of={picked} locked={p.locked} />}</div>}</MakeTab> : from === 'search' ? <Search {...p} /> : <Mine {...p} />}
    </>
  );
}

function Card({choice: {m, relation}, n, p}: {choice: Choice; n?: number; p: Picking}) {
  const {data} = useCurrent(), {scene} = mediaOf(data, p.row), on = scene?.pick === m.id, inserted = scene?.insert?.media === m.id, ask = m.use === 'ask' && !m.allowed;
  return (
    <div className={css.card}>
      <button type="button" role="radio" aria-checked={on} disabled={p.locked} title={m.title} onClick={() => p.pick(m)} onMouseEnter={() => { if (!on) p.setHover(m.id); }} onMouseLeave={() => p.setHover(null)}>
        <span className={css.photo}><Thumb of={m} bare>{m.kind === 'clip' && m.file && <LiveClip src={`/api/media/${data.project.id}/asset/${m.id}`} />}<span className={css.kind}>{KINDS[m.kind][0]}</span></Thumb>{on && <Loop seed={p.at} />}</span>
        <span className={css.about}><b>{n && <kbd>{n}</kbd>}{m.title}</b><span>{m.ai ? <AiMark of={m} /> : m.source === 'mine' ? <span className={cx(ui.tag, part.mine)}>내 자료</span> : m.drawn ? <span className={cx(ui.tag, ui.tagGood)}>직접 제작</span> : relation ? <span className={cx(ui.tag, part[relation])}>{RELATIONS[relation]}</span> : <span className={ui.tag}>{SOURCES[m.source]}</span>}{ask && <span className={cx(ui.tag, ui.tagAsk)}>조건 확인</span>}</span><small>{m.ai ? m.ai.tool : `무료, ${m.credit || m.title}`}</small></span>
      </button>
      {!on && !ask && scene?.pick && p.seconds >= 1.6 && <button type="button" className={css.insert} title="장면 뒷부분에 이 화면을 잠깐 보여 줍니다" disabled={p.locked || inserted} onClick={() => p.pick(m, Math.round(Math.min(p.seconds - 0.8, Math.max(0.8, p.seconds * 0.6)) * 10) / 10)}><Icon name={inserted ? 'check' : 'plus'} />{inserted ? '넣음' : '잠깐 넣기'}</button>}
    </div>
  );
}
const Cards = ({label, choices, numbered, p}: {label: string; choices: Choice[]; numbered?: boolean; p: Picking}) => <div className={css.cards} role="radiogroup" aria-label={label}>{choices.map((c, i) => <Card key={c.m.id} choice={c} n={numbered && i < 9 ? i + 1 : undefined} p={p} />)}</div>;

function Found({onMake, ...p}: Picking & {onMake: () => void}) {
  const t = useCurrent(), {data} = t, {scene, picked} = mediaOf(data, p.row), {row} = p, insert = data.media.media.find((m) => m.id === scene?.insert?.media), issue = data.reviews.scenes?.issues.find((i) => i.target_id === row.id && i.severity === 'must_fix' && i.closed === null);
  return (
    <>
      {!picked ? <><Notice tone="bad" icon="warn" title="맞는 자료를 찾지 못했습니다">{scene?.reason || '검색어를 바꿔 한 번 더 찾았습니다.'} 사용한 비용은 없습니다.</Notice><div className={part.row} style={{marginTop: 10, flexWrap: 'wrap'}}><Extend at={p.at} /><Button size="small" icon="photo" onClick={onMake}>AI로 만들기</Button></div></>
        : row.why && <Notice tone="ask" icon="flag" title={row.why}>{issue?.reason === row.why ? issue.fix : row.why === SHORT ? '아래에서 클립의 시작 지점을 당기거나 다른 자료를 골라 주세요.' : '그대로 써도 되면 확인 완료를, 아니면 다른 자료를 골라 주세요.'}</Notice>}
      {row.tips.map((tip) => <div key={tip.reason} style={{marginTop: row.why || !picked ? 8 : 0, marginBottom: 8}}><Notice icon="info" title="제안">{tip.reason}<br />{tip.fix}</Notice></div>)}
      <Cards label="사용할 자료" choices={p.choices} numbered p={p} />
      {insert && <div style={{marginTop: 12}}><Notice icon="split" title={`장면 뒷부분에 “${insert.title.slice(0, 40)}” 자료를 넣었습니다`}>타임라인의 안쪽 경계를 끌면 나오는 시점이 바뀝니다.<span style={{display: 'block', marginTop: 6}}><Button size="small" icon="x" disabled={p.locked} onClick={() => t.editScenes([{id: row.id, insert: null}])}>빼기</Button></span></Notice></div>}
      {picked && <Using of={picked} {...{row, p}} />}
    </>
  );
}

/** 지금 쓰는 자료와 화면에 보일 자리 */
function Using({of: m, row, p}: {of: Media; row: Row; p: Picking}) {
  const {data} = useCurrent(), credit = data.credits.find((c) => c.id === m.id), relation = p.choices.find((c) => c.m.id === m.id)?.relation, head = data.scenes.scenes.find((s) => s.id === headOf(data, row).id);
  return (
    <div className={part.box}>
      <h3 style={{marginBottom: 8}}>사용 중인 자료</h3>
      {!m.drawn && <Focus key={m.id} of={m} row={row} locked={p.locked} />}
      {m.kind === 'photo' && !m.drawn && !m.ai && <PhotoMark key={`mark-${m.id}`} of={m} row={row} locked={p.locked} onDraft={p.onDraft} />}
      {m.kind === 'clip' && head && <Trim id={head.id} start={head.start} longest={Math.max(0, (m.seconds ?? 0) - p.seconds)} />}
      <dl className={ui.facts}><dt>이름</dt><dd className={css.long}>{m.title}</dd><dt>구분</dt><dd>{m.ai ? m.license : m.source === 'mine' ? '내 자료' : m.drawn ? '직접 제작' : relation ? RELATIONS[relation] : '구분 전'}</dd>{m.ai && <><dt>만든 날</dt><dd>{m.ai.made}</dd></>}{m.date && <><dt>날짜</dt><dd>{m.date.replace(/\s*date QS:.*/, '')}</dd></>}<dt>{m.ai ? '만든 도구' : '출처'}</dt><dd className={css.long}>{m.ai?.tool ?? credit?.by ?? m.credit}</dd></dl>
      {m.ai && <MadeFacts of={m} locked={p.locked} />}
      {!m.ai && <p className={ui.s} style={{marginTop: 8}}>{m.license}{m.page_url && <> <a href={m.page_url} target="_blank" rel="noreferrer">원본 페이지</a></>}</p>}
      {!row.why && <div style={{marginTop: 10}}><Extend at={p.at} /></div>}
    </div>
  );
}

/** 화면의 비율로 자를 때 남길 자리. 그림을 누르거나 방향키로 옮긴다 */
function Focus({of: m, row, locked}: {of: Media; row: Row; locked: boolean}) {
  const t = useCurrent(), {data} = t, head = headOf(data, row), scene = data.scenes.scenes.find((s) => s.id === head.id), saved = scene?.focus ?? [0.5, 0.42], [spot, setSpot] = useState<readonly number[] | null>(null), [x, y] = (spot ?? saved) as [number, number];
  const ratio = (data.project.format === 'short' ? 9 / 16 : 16 / 9) / (m.width / m.height), width = Math.min(1, ratio), height = Math.min(1, 1 / ratio), clip = (n: number) => Math.round(Math.min(1, Math.max(0, n)) * 100) / 100;
  const move = (next: [number, number], wait: number) => { const to: [number, number] = [clip(next[0]), clip(next[1])]; setSpot(to); t.hold(`focus-${head.id}`, {scenes: [{id: head.id, focus: to}]}, () => setSpot(null), wait); };
  const side = (at: number, size: number) => `${Math.min(1 - size, Math.max(0, at - size / 2)) * 100}%`, by: Record<string, [number, number]> = {ArrowLeft: [-0.02, 0], ArrowRight: [0.02, 0], ArrowUp: [0, -0.02], ArrowDown: [0, 0.02]};
  return (
    <>
      <div className={css.focus} role="slider" tabIndex={0} aria-label="화면에 보일 자리" aria-valuemin={0} aria-valuemax={100} aria-valuenow={Math.round(x * 100)} aria-valuetext={`왼쪽에서 ${Math.round(x * 100)}%, 위에서 ${Math.round(y * 100)}%`} aria-disabled={locked}
        onClick={(e) => { if (locked) return; const box = e.currentTarget.getBoundingClientRect(); move([(e.clientX - box.left) / box.width, (e.clientY - box.top) / box.height], 0); }}
        onKeyDown={(e) => { const step = by[e.key]; if (step && !locked) { e.preventDefault(); move([x + step[0], y + step[1]], 400); } }}>
        <img src={`/api/media/${t.id}/thumb/${m.id}`} alt="" /><i style={{left: side(x, width), top: side(y, height), width: `${width * 100}%`, height: `${height * 100}%`}} /><em style={{left: `${x * 100}%`, top: `${y * 100}%`}} />
      </div>
      <p className={ui.s} style={{margin: '6px 0 12px'}}>밝은 부분이 화면에 나옵니다. 보일 자리를 누르거나 방향키로 옮겨 주세요.</p>
    </>
  );
}
/** 영상 클립은 움직임을 넣지 않고 어디부터 보일지만 고른다 */
function Trim({id, start, longest}: {id: string; start: number; longest: number}) {
  const t = useCurrent();
  return longest < 0.1 ? <p className={ui.s} style={{marginBottom: 12}}>영상 클립을 처음부터 그대로 재생합니다.</p> : (
    <label className={css.length}><span>클립 시작 {start.toFixed(1)}초</span><input key={start} type="range" min={0} max={longest} step={0.1} defaultValue={Math.min(start, longest)} aria-label="영상 클립의 시작 지점" onPointerUp={(e) => t.editScenes([{id, start: Number(e.currentTarget.value)}])} onKeyUp={(e) => t.editScenes([{id, start: Number(e.currentTarget.value)}])} /></label>
  );
}
/** 이어 쓰는 장면은 맨 앞 장면의 설정을 따른다 */
export function headOf({view: {board}}: {view: {board: Row[]}}, row: Row) {
  let at = board.findIndex((b) => b.id === row.id);
  while (at > 0 && board[at]!.continues) at--;
  return board[at]!;
}

/* ───────── 검색 ───────── */

type Groups = {source: 'commons' | 'nasa' | 'pixabay'; state: string; ids: string[]}[];
function Search(p: Picking) {
  const t = useCurrent(), places = usePlaces(), [q, setQ] = useState(''), [groups, setGroups] = useState<Groups | null>(null), [busy, setBusy] = useState(false);
  const go = async () => {
    if (!q.trim() || busy) return;
    setBusy(true);
    const found = await act(server.projects[':p'].search.$post({param: {p: t.id}, json: {q: q.trim()}}));
    await t.refresh();
    setBusy(false);
    if (found) setGroups(found.groups);
  };
  return (
    <>
      <div className={css.search}>
        <textarea rows={2} aria-label="검색할 내용" placeholder="예: 그날 아침의 발사대" value={q} maxLength={100} onChange={(e) => setQ(e.target.value)} onKeyDown={(e) => { if (e.key === 'Enter' && !e.shiftKey && !e.nativeEvent.isComposing) { e.preventDefault(); void go(); } }} />
        <div><span className={ui.s}>{places.ids.map((s) => SOURCES[s]).join(', ') || '찾을 곳이 없습니다'}</span><span className={ui.gap} /><Button look="primary" size="small" icon="search" disabled={!q.trim() || busy || p.locked} onClick={go}>검색</Button></div>
      </div>
      {busy ? <div className={css.cards}>{Array.from({length: 4}, (_, i) => <span key={i} className={cx(part.thumb, part.waiting)} />)}</div>
        : groups ? groups.map((g) => {
          const found = g.ids.flatMap((id): Choice[] => { const m = t.data.media.media.find((x) => x.id === id); return m ? [{m, relation: null}] : []; });
          return <section key={g.source} style={{marginTop: 16}}><h3>{SOURCES[g.source]} {found.length}개</h3>{g.state === 'ok' ? !found.length && <p className={ui.s}>찾은 자료가 없습니다. 낱말을 줄이거나 영어로 바꿔 보세요.</p> : <p className={ui.s}>{g.state === 'busy' ? '검색이 잠시 제한됐습니다. 1분 뒤 다시 눌러 주세요.' : g.state === 'no_key' ? 'API 키가 없어 찾지 않았습니다.' : '지금은 검색할 수 없습니다. 잠시 뒤 다시 눌러 주세요.'}</p>}<Cards label={SOURCES[g.source]} choices={found} p={p} /></section>;
        }) : <p className={ui.s} style={{marginTop: 14}}>1~3낱말로 짧게 적으면 더 많이 찾습니다. 위키미디어는 영어로 적을 때 자료가 더 많습니다. 검색은 무료입니다.</p>}
    </>
  );
}

/* ───────── 내 파일 ───────── */

function Mine(p: Picking) {
  const t = useCurrent(), [file, setFile] = useState<File | null>(null), [credit, setCredit] = useState(''), [mine, setMine] = useState(false), [busy, setBusy] = useState(false), input = useRef<HTMLInputElement>(null), sending = useRef<AbortController | null>(null);
  const use = async () => {
    if (!file) return;
    sending.current = new AbortController();
    setBusy(true);
    const id = await upload(t.id, file, true, credit.trim(), undefined, sending.current.signal);
    sending.current = null;
    await t.refresh();
    if (id) await t.pickMedia(p.row.id, id);
    setBusy(false);
    if (id) setFile(null);
  };
  const drop = (e: DragEvent) => { e.preventDefault(); setFile(e.dataTransfer.files[0] ?? null); };
  return (
    <>
      <button type="button" className={css.drop} onClick={() => input.current?.click()} onDragOver={(e) => e.preventDefault()} onDrop={drop}><Icon name="up" size={24} /><b>{file ? file.name : '사진이나 영상 끌어다 놓기'}</b><span className={ui.s}>눌러서 선택해도 됩니다. JPG, PNG, MP4, MOV, WebM</span></button>
      <input ref={input} type="file" hidden accept="image/jpeg,image/png,video/mp4,video/quicktime,video/webm" onChange={(e) => setFile(e.target.files?.[0] ?? null)} />
      <label className={part.field}><b>출처</b><input className={ui.input} placeholder="예: 직접 촬영" value={credit} maxLength={120} onChange={(e) => setCredit(e.target.value)} /></label>
      <label className={part.checkbox} style={{marginTop: 10}}><input type="checkbox" checked={mine} onChange={(e) => setMine(e.target.checked)} /><span>직접 만들었거나 사용 허락을 받은 자료입니다</span></label>
      <div className={part.row} style={{marginTop: 12}}><Button look="primary" icon="check" disabled={!file || !mine || busy || p.locked} onClick={use}>이 장면에 사용</Button>{busy && <><Spinner />{/* 보내는 동안만. 장면에 넣기 시작한 뒤에는 금방 끝난다 */}<Button onClick={() => { if (sending.current) { sending.current.abort(); toast('파일 추가를 취소했습니다'); } }}>취소</Button></>}</div>
    </>
  );
}

const Terms = ({of: m, onClose, onAgree}: {of: Media; onClose: () => void; onAgree: () => void}): ReactNode => (
  <Dialog title="이용 조건을 확인해 주세요" onClose={onClose} foot={<><Button look="primary" icon="check" onClick={onAgree}>조건을 확인했고 사용합니다</Button><Button onClick={onClose}>취소</Button></>}>
    <p>이 자료의 이용 조건은 <b>{m.license}</b>입니다. {/SA/.test(m.license) ? '이 자료를 고쳐 만든 결과물도 같은 조건으로 공개해야 할 수 있습니다.' : '써도 되는지 프로그램이 알 수 없습니다.'}</p>
    <p style={{marginTop: 8}}>{m.credit}</p>{m.page_url && <p style={{marginTop: 8}}><a href={m.page_url} target="_blank" rel="noreferrer">원본 페이지에서 조건 보기</a></p>}
  </Dialog>
);
