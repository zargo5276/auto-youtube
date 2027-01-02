import {useQuery} from '@tanstack/react-query';
import {memo, useEffect, useMemo, useRef, useState, type CSSProperties, type KeyboardEvent, type PointerEvent, type RefObject} from 'react';
import type {FilmProps} from '../video/Film.tsx';
import {FPS} from '../video/input.ts';
import {isOwn, LIMITS} from '../look.ts';
import {effectName} from '../sound.ts';
import {hintsOf} from '../video/sound.ts';
import {measureOf} from '../video/overlap.ts';
import {shiftText} from '../video/rows.ts';
import {captionsOf, type CaptionPart} from '../video/timeline.ts';
import {read, server} from './api.ts';
import {groupsOf, mediaOf} from './board.tsx';
import css from './frame.module.css';
import type {Control, Draft} from './player.tsx';
import {plannedText} from './parts.tsx';
import {useCurrent} from './project.tsx';
import {resizeStrip, CLIP, useStripSize} from './strip-size.ts';
import {clock, cx, Icon, ui} from './ui.tsx';

/** 자료가 생긴 뒤의 타임라인: 장면, 자막, 음성, 지금 자리. 눈금이나 빈 곳을 누르거나 끌면 그 시각으로 가고, 장면 칸은 짧게 누르면 고르고 끌면 시각을 옮긴다 */

type Scenes = FilmProps['timeline']['scenes'];
/** 장면이 이보다 많으면 칸을 좁히지 않고 옆으로 넘긴다 */
const MANY = 40, NARROW = 46;
const SHORT = 0.8;
/** 이만큼(px) 움직이면 누른 것이 아니라 끄는 것이다 */
const DRAG = 4;

export function FilmStrip({props, control, at, full: whole, sound, still, fonts = false, onPick, onScrub, onDraft, onCommit, range = null}: {
  props: FilmProps; control: Control; /** 고른 장면 */ at?: string; /** 자막과 음성, 경계까지 보인다 */ full?: boolean; /** 음악과 효과음을 누를 때. 있으면 소리가 없어도 두 줄을 보인다 */ sound?: (scene: string | null) => void; /** 재생할 화면이 없다 */ still?: boolean; fonts?: boolean; onPick: (id: string) => void; /** 시각을 옮기기 시작할 때 */ onScrub?: () => void;
  onDraft?: (draft: Draft) => void; onCommit?: (change: NonNullable<Draft>) => void; /** 이 구간만 밝게 두고 나머지는 어둡게 덮는다(초) */ range?: {start: number; end: number} | null;
}) {
  const {data} = useCurrent(), {scenes, frames} = props.timeline, total = frames / FPS, many = scenes.length > MANY, track = useRef<HTMLDivElement>(null), [scrubbing, setScrubbing] = useState(false), dragged = useRef(false);
  const {folded, height} = useStripSize(), full = whole && !folded, body = useRef<HTMLDivElement>(null);
  const heard = full && (sound !== undefined || (props.sounds?.length ?? 0) > 0);
  const captions = useMemo(() => (full && fonts ? captionsOf(props.timeline, props.channel.caption, measureOf(props.channel.caption)) : []), [full, fonts, props.timeline, props.channel]);
  const left = (seconds: number) => `${(seconds / total) * 100}%`, wide = (seconds: number) => `calc(${(seconds / total) * 100}% - 2px)`;
  useEffect(() => { if (many && at) track.current?.querySelector('[aria-current=true]')?.scrollIntoView({inline: 'center', block: 'nearest'}); }, [at, many]);
  // 장면이 많아 옆으로 넘기는 타임라인은 재생 위치를 따라간다. 재생 중에 손으로 다른 곳을 보고 있으면 끌고 오지 않는다
  const {watch, playing} = control, width = scenes.length * NARROW, before = useRef<number | null>(null);
  useEffect(() => {
    if (!many) return;
    const outer = track.current!, pad = outer.firstElementChild!.getBoundingClientRect().left - outer.getBoundingClientRect().left + outer.scrollLeft;
    let first = true;
    const off = watch((at) => {
      const box = track.current, x = pad + (at / total) * width, was = before.current;
      before.current = x;
      // 처음 이을 때 오는 것은 옮긴 것이 아니다. 재생을 누른 때에는 보이는 곳으로 온다
      const moved = !first || playing;
      if (!box || !moved) return;
      const {scrollLeft: left, clientWidth: view} = box, sees = (n: number) => n >= left && n <= left + view, step = was === null ? Infinity : Math.abs(x - was);
      if (sees(x) || (playing && !first && step < NARROW && !sees(was!))) return;
      box.scrollLeft = playing ? x - 40 : x < left ? x - 8 : x - view + 8;
    });
    first = false;
    return off;
  }, [many, watch, playing, total, width]);
  const scrub = (e: PointerEvent<HTMLDivElement>) => {
    if (still || e.button !== 0) return;
    const box = e.currentTarget, from = e.clientX, playing = control.playing, onCell = (e.target as Element).closest('button') !== null;
    let moving = false;
    dragged.current = false;
    const seek = (x: number) => { const {left, width} = box.getBoundingClientRect(); control.seek(Math.min(1, Math.max(0, (x - left) / width)) * total); };
    const begin = () => { moving = dragged.current = true; box.setPointerCapture(e.pointerId); control.pause(); setScrubbing(true); onScrub?.(); };
    const move = (m: globalThis.PointerEvent) => { if (!moving && Math.abs(m.clientX - from) < DRAG) return; if (!moving) begin(); seek(m.clientX); };
    const end = () => { removeEventListener('pointermove', move); removeEventListener('pointerup', end); removeEventListener('pointercancel', end); setScrubbing(false); /* 끝까지 끌었으면 멈춰 둔다. 끝에서 재생하면 처음부터 다시 나온다 */ if (moving && playing && control.now() < total - 1.5 / FPS) control.toggle(); };
    addEventListener('pointermove', move); addEventListener('pointerup', end); addEventListener('pointercancel', end);
    if (!onCell) { begin(); seek(from); }
  };
  return (
    <div ref={body} className={cx(css.bar, full && css.full)} data-sheet="" style={full && height ? {'--tall': `${height}px`} as CSSProperties : undefined}>
      {full && <Size body={body} />}
      <div className={css.player}><button type="button" className={css.play} aria-label={control.playing ? '일시 정지' : '재생'} title={still ? undefined : 'Space'} disabled={still} onClick={control.toggle}><Icon name={control.playing ? 'pause' : 'play'} /></button><span><Now control={control} /><span className={ui.s}> / {data.view.guess && '약 '}{clock(total)}</span></span>{whole && <button type="button" className={css.fold} aria-expanded={!folded} onClick={() => resizeStrip({folded: !folded})}><Icon name={folded ? 'cu' : 'cd'} />{folded ? '타임라인 펼치기' : '타임라인 접기'}</button>}</div>
      <div ref={track} className={cx(css.track, many && css.wide)}><div className={cx(css.inside, !still && css.scrub)} onPointerDown={scrub} onClickCapture={(e) => { if (dragged.current) { dragged.current = false; e.stopPropagation(); } }} style={many ? {width} : undefined}>
        <div className={css.sections}>{groupsOf(data).map((g) => <span key={g.key} style={{left: left(g.start), width: left(g.seconds)}}><b>{clock(g.start)}</b> {g.name}</span>)}</div>
        <Cells {...{scenes, at, left, wide, onPick}} own={full} />
        {full && <Captions {...{captions, scenes, at, left, wide}} />}
        {full && <Wave total={total} />}
        {heard && <Heard {...{props, total, left, onPick: sound}} />}
        {full && onDraft && onCommit && <Edges {...{scenes, total, track, onDraft, onCommit}} />}
        {range && <><i className={css.outside} style={{left: 0, width: left(range.start)}} /><i className={css.outside} style={{left: left(range.end), right: 0}} /></>}
        <Head {...{control, total, still, scrubbing}} onMove={onScrub} />
      </div></div>
    </div>
  );
}

/** 타임라인의 위쪽 끝. 끌거나 위아래 방향키로 장면 그림의 높이를 바꾼다 */
function Size({body}: {body: RefObject<HTMLDivElement | null>}) {
  const now = () => body.current!.querySelector(`.${css.clips}`)!.clientHeight, [value, setValue] = useState<number>();
  const {height} = useStripSize();
  useEffect(() => setValue(now()), [height]);
  const drag = (e: PointerEvent<HTMLElement>) => {
    if (e.button !== 0) return;
    const el = e.currentTarget, from = e.clientY, was = now();
    el.setPointerCapture(e.pointerId);
    const move = (m: globalThis.PointerEvent) => resizeStrip({height: was + from - m.clientY}), end = () => { el.removeEventListener('pointermove', move); el.removeEventListener('lostpointercapture', end); };
    el.addEventListener('pointermove', move); el.addEventListener('lostpointercapture', end);
  };
  const key = (e: KeyboardEvent) => { const by = {ArrowUp: 8, ArrowDown: -8}[e.key]; if (by) { e.preventDefault(); e.stopPropagation(); resizeStrip({height: now() + by}); } };
  return <i className={css.size} role="separator" aria-orientation="horizontal" aria-label="타임라인 높이" aria-valuemin={CLIP[0]} aria-valuemax={CLIP[1]} aria-valuenow={value} tabIndex={0} title="끌어서 높이를 바꿉니다" onPointerDown={drag} onKeyDown={key} onDoubleClick={() => resizeStrip({height: null})} />;
}

type Place = {left: (seconds: number) => string; wide: (seconds: number) => string};
function Cells({scenes, at, left, wide, onPick, own}: Place & {/** 모양을 따로 정한 장면에 연필을 그린다 */ own?: boolean; scenes: Scenes; at?: string; onPick: (id: string) => void}) {
  const {id, data, running} = useCurrent();
  return <div className={css.clips} data-clips="">{data.view.board.map((row, i) => {
    const {scene, picked, near} = mediaOf(data, row), s = scenes[i], shown = picked ?? (row.searched || running === 'find' ? undefined : near);
    if (!s) return null;
    const text = shown?.thumb ? null : row.old ? ['자료', '다시 찾기'] : row.searched ? null : running === 'find' ? null : plannedText(scene?.draw?.kind, scene?.media === 'clip');
    return (
      <button key={row.id} type="button" className={cx(shown?.thumb ? css.image : row.old || row.searched ? css.empty : running === 'find' && css.waiting, !picked && shown && css.near, (row.why !== null || row.old) && css.flag, row.why !== null && !picked && css.bad)} style={{left: left(s.from / FPS), width: wide(s.frames / FPS)}} aria-current={row.id === at} aria-label={`${i + 1}번 장면, ${clock(s.from / FPS)}${row.old ? ', 자료 다시 찾기 필요' : row.why === null ? '' : picked ? ', 확인 필요' : ', 자료 없음'}${own && scene && isOwn(scene) ? ', 따로 정한 모양 있음' : ''}`} title={row.old ? `${row.text}\n대사를 바꿔 자료를 다시 찾아야 합니다` : !picked && shown ? `${row.text}\n조사하면서 찾은 그림. 아직 고르지 않았습니다` : row.text} onClick={() => onPick(row.id)}>
        {shown?.thumb && <img src={`/api/media/${id}/thumb/${shown.id}`} alt="" loading="lazy" draggable={false} />}{text && <span>{text[0]}<br />{text[1]}</span>}{(row.why !== null || row.old) && <i className={css.mark}><Icon name={row.why !== null && !picked ? 'warn' : 'flag'} /></i>}{own && scene && isOwn(scene) && <i className={css.own} title="따로 정한 장면"><Icon name="pen" /></i>}{s.enter && <i className={css.enter}><Icon name="swap" /></i>}
      </button>
    );
  })}</div>;
}
const Captions = ({captions, scenes, at, left, wide}: Place & {captions: CaptionPart[]; scenes: Scenes; at?: string}) => (
  <div className={css.captions}>{captions.map((c) => <span key={c.id} className={at && c.scene === at ? css.on : undefined} style={{left: left(c.from / FPS), width: wide(c.frames / FPS)}}>{scenes.find((s) => s.id === c.scene)?.look?.hidden ? '숨김' : c.lines.join(' ')}</span>)}</div>
);

/** 음성의 소리 크기. 문장마다 재서 시각에 맞춰 놓는다 */
const Wave = memo(({total}: {total: number}) => {
  const {id, data: {view}} = useCurrent(), {data} = useQuery({queryKey: ['waves', id, JSON.stringify(view.sounds)], queryFn: () => read(server.projects[':p'].waves.$get({param: {p: id}})), staleTime: Infinity, placeholderData: (old) => old});
  const path = useMemo(() => (data?.lines ?? []).flatMap(({line, levels}) => { const start = view.lines.find((l) => l.id === line)?.start; return start === undefined ? [] : levels.map((v, i) => { const x = (((start + i / 20) / total) * 1000).toFixed(2), h = Math.max(1, v * 46); return `M${x} ${(50 - h).toFixed(1)}V${(50 + h).toFixed(1)}`; }); }).join(''), [data, view.lines, total]);
  return <svg className={css.wave} viewBox="0 0 1000 100" preserveAspectRatio="none" aria-hidden="true"><path d={path} vectorEffect="non-scaling-stroke" /></svg>;
});

/** 음악은 크기 곡선으로, 효과음은 나는 자리에 이름으로 보인다 */
function Heard({props: {sounds = [], timeline, orientation: _}, total, left, onPick}: Pick<Place, 'left'> & {props: FilmProps; total: number; onPick?: (scene: string | null) => void}) {
  const {data} = useCurrent(), music = useMemo(() => sounds.filter((p) => p.kind === 'music'), [sounds]), hits = sounds.filter((p) => p.kind === 'effect'), hints = useMemo(() => (onPick && !hits.length ? hintsOf({timeline, media: data.media, script: data.script}, LIMITS.perMinute).length : 0), [onPick, hits.length, timeline, data.media, data.script]);
  /** 긴 쉼에서 올라온 크기가 줄의 끝에 닿는다 */
  const shapes = useMemo(() => music.map((p) => { const n = Math.min(160, Math.max(12, Math.ceil(p.frames / 15))); return Array.from({length: n + 1}, (_, i) => { const f = (p.frames * i) / n; return `${(((p.from + f) / FPS / total) * 1000).toFixed(2)},${(22 - 20 * Math.min(1, p.gain(f) / p.level / 2)).toFixed(1)}`; }).join(' '); }), [music, total]);
  const name = (id: string) => data.sounds.find((s) => s.id === id)?.title ?? '', starts = music.filter((p, i) => music[i - 1]?.sound !== p.sound || music[i - 1]!.from + music[i - 1]!.frames < p.from), Tag = onPick ? 'button' : 'span';
  return (
    <>
      <div className={css.music}>
        <svg viewBox="0 0 1000 22" preserveAspectRatio="none" aria-hidden="true">{shapes.map((d, i) => <polygon key={music[i]!.key} points={`${d.split(',')[0]},22 ${d} ${d.slice(d.lastIndexOf(' ') + 1).split(',')[0]},22`} />)}</svg>
        {starts.map((p) => <Tag key={p.key} {...(onPick && {type: 'button', onClick: () => onPick(null)})} style={{left: left(p.from / FPS)}}>{name(p.sound)}</Tag>)}
        {!music.length && <Tag {...(onPick && {type: 'button', onClick: () => onPick(null)})} className={css.none}>{onPick ? '음악 없음. 눌러서 넣기' : '음악 없음'}</Tag>}
      </div>
      <div className={css.effects}>
        {hits.map((p) => { const at = p.from / FPS, scene = p.key.replace(/-(start|reveal)$/, ''), text = effectName(data.sounds, p.sound); return <Tag key={p.key} {...(onPick && {type: 'button', onClick: () => onPick(scene)})} title={`${clock(at)} ${text}`} style={{left: left(at)}}>{text}</Tag>; })}
        {!hits.length && <Tag {...(onPick && {type: 'button', onClick: () => onPick(null)})} className={css.none}>{hints ? `효과음 없음. 제안 ${hints}개 보기` : '효과음 없음'}</Tag>}
      </div>
    </>
  );
}

/* ───────── 지금 자리: 화면을 다시 그리지 않고 표시만 옮긴다 ───────── */

function Now({control: {watch}}: {control: Control}) {
  const ref = useRef<HTMLElement>(null);
  useEffect(() => watch((at) => { const text = clock(at); if (ref.current && ref.current.textContent !== text) ref.current.textContent = text; }), [watch]);
  return <b ref={ref}>0:00</b>;
}
/** 재생 위치. 방향키는 1초, Shift와 함께면 5초, Home과 End는 처음과 끝이다 */
function Head({control, total, still, scrubbing, onMove}: {control: Control; total: number; still?: boolean; scrubbing: boolean; onMove?: () => void}) {
  const {watch} = control, ref = useRef<HTMLElement>(null), tip = useRef<HTMLSpanElement>(null);
  useEffect(() => watch((at) => {
    const head = ref.current, now = String(Math.round(at));
    if (!head) return;
    head.style.left = `${Math.min(100, (at / total) * 100)}%`;
    if (tip.current) tip.current.textContent = tenths(at);
    if (head.ariaValueNow === now) return;
    head.ariaValueNow = now;
    head.ariaValueText = `${clock(at)}, 전체 ${clock(total)}`;
  }), [watch, total, scrubbing]);
  if (still) return <i ref={ref} className={css.head} />;
  const key = (e: KeyboardEvent) => {
    const by = {ArrowLeft: -1, ArrowDown: -1, ArrowRight: 1, ArrowUp: 1, PageDown: -5, PageUp: 5}[e.key], to = by ? control.now() + by * (e.shiftKey ? 5 : 1) : {Home: 0, End: total}[e.key];
    if (to === undefined && e.key !== ' ') return;
    e.preventDefault();
    if (to === undefined) return control.toggle();
    onMove?.();
    control.seek(Math.min(total, Math.max(0, to)));
  };
  return <i ref={ref} className={css.head} role="slider" tabIndex={0} aria-label="재생 위치" aria-valuemin={0} aria-valuemax={Math.round(total)} onKeyDown={key}>{scrubbing && <span ref={tip} className={css.tip} />}</i>;
}
/** 끄는 동안 보이는 시각. 0.1초까지 */
const tenths = (at: number) => `${clock(Math.floor(at))}.${Math.floor((at % 1) * 10)}`;

/* ───────── 경계 ───────── */

/** 대사 안의 낱말이 시작하는 때. 글자 수의 비율로 어림한다 */
function wordsOf(s: Scenes[number]) {
  const words = s.text.trim().split(/\s+/), size = words.reduce((n, w) => n + w.length, 0);
  let used = 0;
  return words.map((word) => { const at = (s.said.from + (s.said.frames * used) / size) / FPS; used += word.length; return {word, at}; });
}
const round = (n: number) => Math.round(n * 100) / 100;
/** 장면 i가 시작할 수 있는 범위와 붙는 자리. 대사의 처음에서 0.5초 안이고, 옆 장면이 1초보다 짧아지지 않는다 */
function edgeOf(scenes: Scenes, i: number) {
  const before = scenes[i - 1]!, s = scenes[i]!, said = s.said.from / FPS, least = Math.min(1, before.frames / FPS, s.frames / FPS);
  const low = Math.max(said - 0.5, before.from / FPS + least), high = Math.min(said + 0.5, (s.from + s.frames) / FPS - least);
  const stops = [...wordsOf(before), ...wordsOf(s)].filter(({at}) => at >= low - 0.001 && at <= high + 0.001);
  return {said, low: Math.min(low, high), high: Math.max(low, high), stops, now: s.from / FPS};
}
type Moved = {id: string; shift: number} | {id: string; insert: {media: string; at: number}};
/**
 * 방향키와 버튼으로 경계를 조금씩 옮긴다. 저장이 돌아오기 전에 또 누르면 화면의 편집표는 아직 앞의 값이라, 바라는 자리를 따로 기억해 거기서부터 옮긴다.
 * 잇달아 누르면 먼저 보이기만 하고, 멈추면 한 번에 저장한다. 되돌리기와 화면 이동은 기다리던 것을 먼저 저장한다 (project.tsx의 hold)
 */
export function useNudge(onDraft: (draft: Draft) => void) {
  const t = useCurrent(), wanted = useRef<{key: string; at: number} | null>(null);
  const move = (key: string, now: number, to: (from: number) => {at: number; change: Moved}) => {
    const {at, change} = to(wanted.current?.key === key ? wanted.current.at : now), mine = wanted.current = {key, at};
    onDraft(change);
    t.hold(key, {scenes: [change]}, () => { if (wanted.current === mine) { wanted.current = null; onDraft(null); } });
  };
  return {
    /** 장면이 시작하는 때. 낱말이 시작하는 자리로 가고, fine이면 0.1초씩 간다 */
    edge: (scenes: Scenes, i: number, by: -1 | 1, fine: boolean) => {
      const e = edgeOf(scenes, i), {id} = scenes[i]!;
      move(`edge-${id}`, e.now, (from) => {
        const next = by > 0 ? e.stops.find((s) => s.at > from + 0.02) : e.stops.findLast((s) => s.at < from - 0.02), at = fine || !next ? Math.min(e.high, Math.max(e.low, from + by * 0.1)) : next.at, shift = round(at - e.said);
        return {at: e.said + shift, change: {id, shift}};
      });
    },
    /** 잠깐 넣은 화면이 나오는 때 */
    insert: ({id, insert}: Scenes[number], by: -1 | 1, cut: (at: number) => number) => move(`insert-${id}`, insert!.at, (from) => { const at = cut(from + by * 0.1); return {at, change: {id, insert: {media: insert!.media, at}}}; }),
  };
}

type Moves = {onDraft: (draft: Draft) => void; onCommit: (change: NonNullable<Draft>) => void};
function Edges({scenes, total, track, onDraft, onCommit}: Moves & {scenes: Scenes; total: number; track: React.RefObject<HTMLDivElement | null>}) {
  const [tip, setTip] = useState<{at: number; text: string} | null>(null), frozen = useRef<Scenes | null>(null), {data} = useCurrent(), move = useNudge(onDraft);
  /** 끄는 동안은 처음의 편집표로 계산한다 */
  const place = (e: PointerEvent, scale: DOMRect) => ((e.clientX - scale.left) / scale.width) * total;
  const grab = (e: PointerEvent<HTMLElement>, aim: (at: number, fine: boolean) => {change: NonNullable<Draft>; at: number; text: string}) => {
    e.preventDefault();
    e.stopPropagation();
    const handle = e.currentTarget, scale = track.current!.firstElementChild!.getBoundingClientRect();
    let last: NonNullable<Draft> | null = null;
    frozen.current = scenes;
    handle.focus();
    handle.setPointerCapture(e.pointerId);
    const move = (m: globalThis.PointerEvent) => { const {change, at, text} = aim(place(m as unknown as PointerEvent, scale), m.altKey); last = change; setTip({at, text}); onDraft(change); };
    const end = () => { handle.removeEventListener('pointermove', move); handle.removeEventListener('pointerup', end); handle.removeEventListener('pointercancel', end); frozen.current = null; setTip(null); if (last) onCommit(last); };
    handle.addEventListener('pointermove', move); handle.addEventListener('pointerup', end); handle.addEventListener('pointercancel', end);
  };
  const steps: Record<string, -1 | 1> = {ArrowLeft: -1, ArrowDown: -1, ArrowRight: 1, ArrowUp: 1};
  const boundary = (i: number) => {
    const aim = (want: number, fine: boolean) => {
      const e = edgeOf(frozen.current ?? scenes, i), at = Math.min(e.high, Math.max(e.low, want)), near = e.stops.toSorted((a, b) => Math.abs(a.at - at) - Math.abs(b.at - at))[0];
      const snap = !fine && near && Math.abs(near.at - at) <= 0.1 ? near : null, to = snap ? snap.at : fine ? e.said + Math.round((at - e.said) * 10) / 10 : at;
      const inside = Math.min(e.high, Math.max(e.low, to)), shift = round(inside - e.said);
      return {change: {id: scenes[i]!.id, shift}, at: inside, text: snap ? `“${snap.word}”에 맞춤` : shiftText(shift)};
    };
    const key = (e: KeyboardEvent) => {
      const by = steps[e.key];
      if (!by) return;
      e.preventDefault();
      move.edge(scenes, i, by, e.altKey);
    };
    const e = edgeOf(scenes, i), shift = round(e.now - e.said);
    return <i key={scenes[i]!.id} className={css.edge} role="slider" tabIndex={0} aria-label={`${i}번과 ${i + 1}번 장면의 경계`} aria-valuemin={-50} aria-valuemax={50} aria-valuenow={Math.round(shift * 100)} aria-valuetext={shiftText(shift)} style={{left: `${(e.now / total) * 100}%`}} onPointerDown={(p) => grab(p, aim)} onKeyDown={key} />;
  };
  const inner = (i: number) => {
    const s = scenes[i]!, insert = s.insert!, start = s.from / FPS, length = s.frames / FPS, media = insert.media, cut = (at: number) => round(Math.min(Math.max(SHORT, length - SHORT), Math.max(SHORT, at)));
    const aim = (want: number, fine: boolean) => { const at = cut(fine ? Math.round((want - start) * 10) / 10 : want - start); return {change: {id: s.id, insert: {media, at}}, at: start + at, text: `장면 시작 ${at.toFixed(1)}초 뒤`}; };
    return <i key={`${s.id}-in`} className={cx(css.edge, css.inner)} role="slider" tabIndex={0} aria-label={`${i + 1}번 장면에 잠깐 넣은 화면이 나오는 때`} aria-valuemin={0} aria-valuemax={Math.round(length * 10)} aria-valuenow={Math.round(insert.at * 10)} aria-valuetext={`장면 시작 ${insert.at.toFixed(1)}초 뒤`} style={{left: `${((start + insert.at) / total) * 100}%`}}
      onPointerDown={(p) => grab(p, aim)} onKeyDown={(e) => { const by = steps[e.key]; if (by) { e.preventDefault(); move.insert(s, by, cut); } }} />;
  };
  // 이어 쓰는 장면의 사이는 화면이 바뀌지 않아 옮길 것이 없다
  return <div className={css.edges}>{scenes.map((s, i) => (i && !data.view.board[i]?.continues ? boundary(i) : null))}{scenes.map((s, i) => (s.insert ? inner(i) : null))}{tip && <span className={css.tip} style={{left: `${(tip.at / total) * 100}%`}}>{tip.text}</span>}</div>;
}
