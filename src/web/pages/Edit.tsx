import {useEffect, useMemo, useRef, useState, type KeyboardEvent, type PointerEvent, type CSSProperties} from 'react';
import {useSearch} from 'wouter';
import {BACKS, COLUMNS, isOwn, lookDiff, mergeLook, MOVES, ROWS, sideOf, spotName, TRANSITIONS, type Side} from '../../look.ts';
import type {LookPatch} from '../../schema.ts';
import {FPS, SIZE} from '../../video/input.ts';
import {boxOf, measureOf} from '../../video/overlap.ts';
import type {Try} from '../../video/rows.ts';
import {spotFrom} from '../../video/template.ts';
import {captionsOf} from '../../video/timeline.ts';
import {useTemplates, type Template} from '../api.ts';
import {groupsOf, NextAction, Unsearched} from '../board.tsx';
import {templateImages, videoImages} from '../film.tsx';
import {ProjectFrame} from '../frame.tsx';
import {useKeys} from '../keys.tsx';
import {part} from '../parts.tsx';
import {stage, useFilm, useStage} from '../player.tsx';
import {changeFrom, useCurrent} from '../project.tsx';
import {FilmStrip} from '../timeline.tsx';
import {Button, cx, Icon, IconButton, Segmented, ui, type IconName} from '../ui.tsx';
import css from './Edit.module.css';
import {AskPanel, Compare, useAsk} from './EditAsk.tsx';
import {CaptionPanel, placed} from './EditCaption.tsx';
import {SoundAdding, SoundPanel, type Adding} from './EditSound.tsx';
import {TemplatePanel} from './EditTemplate.tsx';
import {ViewPanel} from './EditView.tsx';
import type {Editing} from './editing.tsx';

type Menu = 'template' | 'caption' | 'view' | 'sound' | 'ask';
const MENU: {id: Menu; name: string; icon: IconName}[] = [{id: 'template', name: '템플릿', icon: 'frame'}, {id: 'caption', name: '자막', icon: 'text'}, {id: 'view', name: '화면', icon: 'photo'}, {id: 'sound', name: '소리', icon: 'note'}, {id: 'ask', name: 'AI 요청', icon: 'chat'}];
const ORIENTATIONS = [{value: 'landscape', text: '가로', icon: 'land'}, {value: 'portrait', text: '세로', icon: 'port'}] as const;

/** 편집: 영상의 모양을 보면서 정한다. 자료와 대사는 여기서 바꾸지 않는다 */
export function Edit() {
  const /** 방금 추가한 템플릿. 이 영상에 먼저 대 본다 */ added = new URLSearchParams(useSearch()).get('template'), all = useTemplates().data?.templates, t = useCurrent(), {data} = t, {edit, view: {board}} = data, [side, setSide] = useState<Side>(sideOf(data.project)), [menu, setMenu] = useState<Menu>(added ? 'template' : 'caption'), [one, setOne] = useState(false), [guide, setGuide] = useState(false), [plain, setPlain] = useState(false), [trying, setTrying] = useState<Template | null>(null);
  /** peek은 잠깐 대 보는 것, draft는 끄는 중이거나 저장하는 중인 칸이다. 저장한 값 위에 얹는다 */
  const [peek, setPeek] = useState<Try | null>(null), [draft, setDraft] = useState<LookPatch | null>(null), look = useMemo(() => (draft ? mergeLook(edit.look, draft) : edit.look), [draft, edit.look]), saves = useRef(0);
  const clear = () => { if (saves.current || t.holding()) return; setDraft(null); setPeek(null); };
  // 되돌리기처럼 다른 길로 바뀌면 끌던 값을 버린다. 저장을 기다리는 칸은 남긴다
  useEffect(clear, [edit]);
  const change = useMemo((): Try => (plain ? {look: edit.base, plain: true, side} : {...(trying && {look: trying.look}), ...(draft && {look}), ...peek, side}), [plain, trying, draft, look, peek, side, edit.base]);
  const saved = useFilm(data, useMemo(() => ({side}), [side])), props = useFilm(data, change, trying && !plain ? templateImages(trying.id) : videoImages(t.id)), {scenes} = props.timeline;
  const [at, setAt] = useState(() => Math.max(0, board.findIndex((b) => b.id === t.scene))), row = board[Math.min(at, board.length - 1)]!, scene = row.old ? undefined : data.scenes.scenes.find((s) => s.id === row.id), middle = (n: number) => { const s = scenes[n]!; return (s.from + s.frames * 0.45) / FPS; };
  const off = t.running !== null || t.busy !== null, ask = useAsk(t, side, row.id), comparing = menu === 'ask' && ask.result !== null, {control, stageWith, fonts} = useStage(props, middle(Math.min(at, board.length - 1)), comparing);
  const keep = useRef<{from: number; to: number} | null>(null), [adding, setAdding] = useState<Adding | null>(null), [placing, setPlacing] = useState<string | null>(null);
  useEffect(() => control.watch((now) => { const k = keep.current; if (k && now >= k.from - 0.2 && now <= k.to + 0.2) return; keep.current = null; setAt(Math.max(0, scenes.findLastIndex((s) => s.from <= Math.round(now * FPS)))); }), [control.watch, scenes]);
  useEffect(() => { t.setScene(row.id); }, [row.id]);
  const tried = useRef(false), fresh = all?.find((x) => x.id === added);
  // 주소에 남아 있으면 적용한 뒤에 새로 고쳤을 때 또 뜬다
  useEffect(() => { if (tried.current || !fresh) return; tried.current = true; setTrying(fresh); history.replaceState(history.state, '', location.pathname); }, [fresh]);
  const open = (n: number) => { if (board[n]) { keep.current = null; control.pause(); control.seek(middle(n)); } };
  const e: Editing = {
    t, side, one, setOne, look, at, row, scene, props: saved, control, off, keep, open, show: setPeek, showLook: (next) => setDraft(lookDiff(edit.look, next)), clear,
    // 보이던 값에서 바뀐 칸만 보낸다. 이 화면이 모르는 사이에 바뀐 다른 칸을 덮지 않는다
    setLook: async (next) => { const change = lookDiff(edit.look, next); setPeek(null); setDraft(change); saves.current++; await t.editLook({look: change}); saves.current--; clear(); },
    setSound: async (change) => { saves.current++; const ok = await t.editLook(change); saves.current--; clear(); return ok; },
    setScenes: async (rows) => { saves.current++; await t.editLook(typeof rows === 'function' ? (now) => changeFrom(now, {scenes: rows(now)}) : changeFrom(data, {scenes: rows})); saves.current--; clear(); },
  };
  useKeys({Space: control.toggle, ArrowLeft: () => open(at - 1), ArrowRight: () => open(at + 1)});
  const own = data.scenes.scenes.filter(isOwn).length, scoped = menu === 'caption' || menu === 'view' || menu === 'sound', group = groupsOf(data).find((g) => g.rows.some((r) => r.row.id === row.id));
  const about: Record<Menu, string> = {template: edit.template?.name ?? '직접 정한 모양', caption: `${spotName(look.caption.place[side], side)}, ${look.caption.back.kind === 'none' ? '배경 없음' : BACKS[look.caption.back.kind]}`, view: `${MOVES[look.move]}, ${TRANSITIONS[look.transition.scene.kind]}`, sound: [edit.music.length ? '음악 있음' : '음악 없음', edit.effects.length && `효과음 ${edit.effects.length}개`].filter(Boolean).join(', '), ask: '말로 바꾸기'};
  const hold = {onPointerDown: () => setPlain(true), onPointerUp: () => setPlain(false), onPointerLeave: () => setPlain(false), onPointerCancel: () => setPlain(false), onBlur: () => setPlain(false), onKeyDown: (k: KeyboardEvent) => { if (k.key === ' ' || k.key === 'Enter') { k.preventDefault(); k.stopPropagation(); setPlain(true); } }, onKeyUp: () => setPlain(false)};
  return (
    <ProjectFrame action={<NextAction />} strip={<FilmStrip {...{props, control, fonts}} full sound={(scene) => { setMenu('sound'); setTrying(null); const n = board.findIndex((b) => b.id === scene); if (n >= 0) open(n); setOne(n >= 0); }} still={comparing} at={row.id} onPick={(id) => open(board.findIndex((b) => b.id === id))} onDraft={(d) => setPeek(d && {scenes: [d]})} onCommit={(d) => void ('insert' in d ? t.editScenes([d]).then(() => setPeek(null)) : e.setScenes([d]))} />}>
      <div className={css.edit}>
        <nav className={cx(part.pane, part.left)} aria-label="편집 메뉴">
          <div className={part.head}><h2>편집</h2></div>
          <div className={css.menu} style={{'--at': MENU.findIndex((m) => m.id === menu)} as CSSProperties}>{MENU.map((m) => <button key={m.id} type="button" aria-current={menu === m.id ? 'page' : undefined} onClick={() => { setMenu(m.id); setTrying(null); }}><Icon name={m.icon} /><span><b>{m.name}</b><small>{about[m.id]}</small></span></button>)}</div>
          <div className={css.own}>{own ? <><b>장면마다 따로 정한 것</b><p className={ui.s}>{own}개 장면. 타임라인에 연필로 표시됩니다.</p></> : <b>모든 장면이 같은 모양입니다</b>}<Unsearched className={css.asks} /></div>
        </nav>
        {comparing ? <Compare ask={ask} e={e} /> : (
          <section className={stage.stage} aria-label="미리보기">
            <div className={stage.bar}><b>{at + 1}번 장면</b><span className={stage.quiet}>{group?.name}</span>{trying && <span className={cx(ui.tag, ui.tagAsk)}>“{trying.name}” 비교 중</span>}<span className={ui.gap} /><IconButton icon="prev" label="이전 장면 ←" disabled={!at} onClick={() => open(at - 1)} /><IconButton icon="next" label="다음 장면 →" disabled={at === board.length - 1} onClick={() => open(at + 1)} /><Segmented label="화면 방향" value={side} options={ORIENTATIONS} onChange={setSide} /></div>
            {stageWith(fonts && <>{guide && <Area {...{props}} />}{!plain && !trying && <Handle {...{e, props}} onStart={() => setMenu('caption')} />}</>)}
            <div className={css.tools}><Button size="small" icon="play" onClick={() => control.play(0, data.view.total)}>처음부터 보기</Button><Button size="small" icon="swap" aria-pressed={plain} {...hold}>누르고 있으면 템플릿 모양</Button><span className={ui.gap} /><label><span>{side === 'portrait' ? '쇼츠에서 가려지는 영역' : '자막이 놓이는 범위'}</span><input type="checkbox" role="switch" className={part.switch} checked={guide} onChange={(x) => setGuide(x.target.checked)} /></label></div>
          </section>
        )}
        <aside className={cx(part.pane, part.right)} aria-label={`${MENU.find((m) => m.id === menu)!.name} 설정`}>
          <div className={part.head}>{scoped ? <div className={css.scope}><Segmented wide label="적용할 범위" value={one ? 'one' : 'all'} options={[{value: 'all', text: '영상 전체'}, {value: 'one', text: `이 장면만 (${at + 1}번)`}]} onChange={(v) => setOne(v === 'one')} /></div> : <h2>{MENU.find((m) => m.id === menu)!.name}</h2>}</div>
          <div className={part.scroll} key={`${menu}${one ? row.id : ''}`}>{menu === 'template' ? <TemplatePanel {...{e, trying, setTrying}} own={own} /> : menu === 'caption' ? <CaptionPanel e={e} /> : menu === 'view' ? <ViewPanel e={e} /> : menu === 'sound' ? <SoundPanel e={e} placing={adding ? null : placing} onPlaced={() => setPlacing(null)} onPlace={setPlacing} onAdd={(a) => { /* 창을 열어 둔 사이 장면이 넘어가지 않게 멈추고, 연 때의 장면에 넣는다 */ control.pause(); setAdding({...a, scene: row.id, n: at + 1}); }} /> : <AskPanel ask={ask} e={e} />}</div>
        </aside>
      </div>
      {adding && <SoundAdding e={e} adding={adding} onPlace={setPlacing} onClose={() => setAdding(null)} />}
    </ProjectFrame>
  );
}

/* ───────── 미리보기 위: 자막 끌기 ───────── */

type Film = ReturnType<typeof useFilm>;
const percent = (n: number, of: number) => `${(n / of) * 100}%`;
/** 자막이 놓일 수 있는 범위. 밖은 가려지거나 잘리는 자리다 */
const Area = ({props: {channel: {caption: {area}}, orientation}}: {props: Film}) => { const {width, height} = SIZE[orientation]; return <div className={css.area} style={{left: percent(area.left, width), top: percent(area.top, height), right: percent(width - area.right, width), bottom: percent(height - area.bottom, height)}} />; };

/** 이만큼(px) 가까우면 9곳이나 가운데 줄에 붙는다 */
const SNAP = 24, LINE_SNAP = 8, MOVED = 4;
const KEYS: Record<string, [number, number]> = {ArrowLeft: [-1, 0], ArrowRight: [1, 0], ArrowUp: [0, -1], ArrowDown: [0, 1]};
function Handle({e, props, onStart}: {e: Editing; props: Film; onStart: () => void}) {
  const {side, scene, control, look} = e, {channel, timeline} = props, {caption} = channel, {width, height} = SIZE[side], parts = useMemo(() => captionsOf(timeline, caption, measureOf(caption)), [timeline, caption]), [now, setNow] = useState(-1), [dragging, setDragging] = useState(false), wanted = useRef<{x: number; y: number} | null>(null);
  useEffect(() => control.watch((at) => { const f = Math.round(at * FPS); setNow(parts.findIndex((p) => p.from <= f && f < p.from + p.frames)); }), [control.watch, parts]);
  const shown = parts[now];
  if (!shown || e.off) return null;
  const mine = timeline.scenes.find((s) => s.id === shown.scene)?.look?.place[side], spot = mine ?? caption.place, box = boxOf(channel, spot, shown);
  // 따로 정한 장면의 자막을 끌면 그 장면만 옮긴다. 전체를 바꿔도 이 장면은 움직이지 않기 때문이다
  const one = e.one || Boolean(scene?.look?.place[side]), to = (next: {x: number; y: number}) => placed({one, scene, side}, look, next);
  const begin = () => { onStart(); if (one !== e.one) e.setOne(one); }, save = (next: {x: number; y: number}) => { const change = to(next); return 'look' in change ? e.setLook(change.look!) : e.setScenes(change.scenes!); };
  const drag = (p: PointerEvent<HTMLDivElement>) => {
    if (p.button !== 0) return;
    const el = p.currentTarget, scale = el.parentElement!.getBoundingClientRect().width / width, {clientX, clientY, pointerId} = p, {area} = caption;
    let last: {x: number; y: number} | null = null;
    control.pause();
    el.setPointerCapture(pointerId);
    const move = (m: globalThis.PointerEvent) => {
      const dx = m.clientX - clientX, dy = m.clientY - clientY;
      if (!last) { if (Math.hypot(dx, dy) < MOVED) return; begin(); setDragging(true); }
      const free = {...box, x: Math.min(area.right - box.width, Math.max(area.left, box.x + dx / scale)), y: Math.min(area.bottom - box.height, Math.max(area.top, box.y + dy / scale))};
      const near = m.altKey ? [] : ROWS[side].flatMap((y) => COLUMNS.map((x) => { const b = boxOf(channel, {x, y}, shown); return {x, y, far: Math.hypot(b.x - free.x, b.y - free.y) * scale}; })).filter((s) => s.far < SNAP).sort((a, b) => a.far - b.far);
      const loose = spotFrom(caption, free), center = Math.abs(free.x + box.width / 2 - (area.left + area.right) / 2) * scale < LINE_SNAP;
      last = near[0] ? {x: near[0].x, y: near[0].y} : {x: center && !m.altKey ? 0.5 : loose.x, y: loose.y};
      e.show(to(last));
    };
    const end = (m: globalThis.PointerEvent) => {
      el.removeEventListener('pointermove', move); el.removeEventListener('pointerup', end); el.removeEventListener('pointercancel', end);
      setDragging(false);
      if (last && m.type === 'pointerup') void save(last); else e.show(null);
    };
    el.addEventListener('pointermove', move); el.addEventListener('pointerup', end); el.addEventListener('pointercancel', end);
  };
  const key = (k: KeyboardEvent) => {
    const step = KEYS[k.key], by = k.shiftKey ? 0.05 : 0.01;
    if (!step) return;
    k.preventDefault(); k.stopPropagation();
    // 잇달아 누르면 한 번에 저장한다
    const name = `place-${side}-${one ? shown.scene : 'all'}`, going = e.t.holding(name), from = (going && wanted.current) || spotFrom(caption, box), clip = (n: number) => Math.round(Math.min(1, Math.max(0, n)) * 1000) / 1000, next = {x: clip(from.x + step[0] * by), y: clip(from.y + step[1] * by)};
    if (!going) begin();
    wanted.current = next;
    const change = to(next);
    if ('look' in change) e.showLook(change.look!); else e.show(change);
    e.t.hold(name, {edit: changeFrom(e.t.data, change)}, e.clear);
  };
  return (
    <>
      {dragging && <><Area props={props} />{spot.x === 0.5 && <i className={css.middle} style={{left: percent((caption.area.left + caption.area.right) / 2, width)}} />}</>}
      <div className={css.handle} role="slider" tabIndex={0} aria-label="자막 위치" aria-valuemin={0} aria-valuemax={100} aria-valuenow={Math.round(spot.y * 100)} aria-valuetext={spotName(spot, side)} title="끌어서 옮기기" onPointerDown={drag} onKeyDown={key}
        style={{left: percent(box.x, width), top: percent(box.y, height), width: percent(box.width, width), height: percent(box.height, height)}} />
    </>
  );
}
