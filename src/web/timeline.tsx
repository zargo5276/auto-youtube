import {useQuery} from '@tanstack/react-query';
import {memo, useEffect, useMemo, useRef, useState, type KeyboardEvent, type PointerEvent} from 'react';
import type {FilmProps} from '../video/Film.tsx';
import {FPS} from '../video/input.ts';
import {measureWith} from '../video/measure.ts';
import {captionsOf, type CaptionPart} from '../video/timeline.ts';
import {read, server} from './api.ts';
import {groupsOf, mediaOf} from './board.tsx';
import css from './frame.module.css';
import type {Control, Draft} from './player.tsx';
import {useCurrent} from './project.tsx';
import {clock, cx, Icon, ui} from './ui.tsx';

/** 편집과 미리보기의 타임라인: 장면, 자막, 음성, 지금 자리. 경계를 끌거나 방향키로 옮긴다 */

type Scenes = FilmProps['timeline']['scenes'];
/** 장면이 이보다 많으면 칸을 좁히지 않고 옆으로 넘긴다 */
const MANY = 40, NARROW = 46;
const SHORT = 0.8;

export function FilmStrip({props, control, at, full, dark, still, fonts = false, onPick, onDraft, onCommit}: {
  props: FilmProps; control: Control; /** 고른 장면 */ at?: string; /** 자막과 음성, 경계까지 보인다 */ full?: boolean; dark?: boolean; /** 재생할 화면이 없다 */ still?: boolean; fonts?: boolean; onPick: (id: string) => void;
  onDraft?: (draft: Draft) => void; onCommit?: (change: NonNullable<Draft>) => void;
}) {
  const {data} = useCurrent(), {scenes, frames} = props.timeline, total = frames / FPS, many = scenes.length > MANY, track = useRef<HTMLDivElement>(null);
  const captions = useMemo(() => (full && fonts ? captionsOf(props.timeline, props.channel.caption, measureWith(props.channel.font.family, props.channel.font.weight)) : []), [full, fonts, props.timeline, props.channel]);
  const left = (seconds: number) => `${(seconds / total) * 100}%`, wide = (seconds: number) => `calc(${(seconds / total) * 100}% - 2px)`;
  useEffect(() => { if (many && at) track.current?.querySelector('[aria-current=true]')?.scrollIntoView({inline: 'center', block: 'nearest'}); }, [at, many]);
  return (
    <div className={cx(css.bar, full && css.full, dark && css.dark)}>
      <div className={css.player}><button type="button" className={css.play} aria-label={control.playing ? '일시 정지' : '재생'} title={still ? undefined : 'Space'} disabled={still} onClick={control.toggle}><Icon name={control.playing ? 'pause' : 'play'} /></button><span><Now control={control} /><span className={ui.s}> / {clock(total)}</span></span></div>
      <div ref={track} className={cx(css.track, many && css.wide)}><div className={css.inside} style={many ? {width: scenes.length * NARROW} : undefined}>
        <div className={css.sections}>{groupsOf(data).map((g) => <span key={g.key} style={{left: left(g.start), width: left(g.seconds)}}><b>{clock(g.start)}</b> {g.name}</span>)}</div>
        <Cells {...{scenes, at, left, wide, onPick}} />
        {full && <Captions {...{captions, scenes, at, left, wide}} />}
        {full && <Wave total={total} />}
        {full && onDraft && onCommit && <Edges {...{scenes, total, track, onDraft, onCommit}} />}
        <Head control={control} total={total} />
      </div></div>
    </div>
  );
}

type Place = {left: (seconds: number) => string; wide: (seconds: number) => string};
function Cells({scenes, at, left, wide, onPick}: Place & {scenes: Scenes; at?: string; onPick: (id: string) => void}) {
  const {id, data} = useCurrent();
  return <div className={css.clips}>{data.view.board.map((row, i) => {
    const {picked} = mediaOf(data, row), s = scenes[i];
    if (!s) return null;
    return (
      <button key={row.id} type="button" className={cx(picked?.thumb ? css.image : css.empty, row.why !== null && css.flag, row.why !== null && !picked && css.bad)} style={{left: left(s.from / FPS), width: wide(s.frames / FPS)}} aria-current={row.id === at} aria-label={`${i + 1}번 장면, ${clock(s.from / FPS)}`} title={row.text} onClick={() => onPick(row.id)}>
        {picked?.thumb && <img src={`/api/media/${id}/thumb/${picked.id}`} alt="" loading="lazy" />}{s.enter && <i className={css.enter}><Icon name="swap" /></i>}
      </button>
    );
  })}</div>;
}
const Captions = ({captions, scenes, at, left, wide}: Place & {captions: CaptionPart[]; scenes: Scenes; at?: string}) => (
  <div className={css.captions}>{captions.map((c) => <span key={c.id} className={at && scenes.some((s) => s.id === at && c.id.startsWith(`${s.id}-`)) ? css.on : undefined} style={{left: left(c.from / FPS), width: wide(c.frames / FPS)}}>{c.lines.join(' ')}</span>)}</div>
);

/** 음성의 소리 크기. 문장마다 재서 시각에 맞춰 놓는다 */
const Wave = memo(({total}: {total: number}) => {
  const {id, data: {view}} = useCurrent(), {data} = useQuery({queryKey: ['waves', id, JSON.stringify(view.sounds)], queryFn: () => read(server.projects[':p'].waves.$get({param: {p: id}})), staleTime: Infinity, placeholderData: (old) => old});
  const path = useMemo(() => (data?.lines ?? []).flatMap(({line, levels}) => { const start = view.lines.find((l) => l.id === line)?.start; return start === undefined ? [] : levels.map((v, i) => { const x = (((start + i / 20) / total) * 1000).toFixed(2), h = Math.max(1, v * 46); return `M${x} ${(50 - h).toFixed(1)}V${(50 + h).toFixed(1)}`; }); }).join(''), [data, view.lines, total]);
  return <svg className={css.wave} viewBox="0 0 1000 100" preserveAspectRatio="none" aria-hidden="true"><path d={path} vectorEffect="non-scaling-stroke" /></svg>;
});

/* ───────── 지금 자리: 화면을 다시 그리지 않고 표시만 옮긴다 ───────── */

function Now({control: {watch}}: {control: Control}) {
  const ref = useRef<HTMLElement>(null);
  useEffect(() => watch((at) => { const text = clock(at); if (ref.current && ref.current.textContent !== text) ref.current.textContent = text; }), [watch]);
  return <b ref={ref}>0:00</b>;
}
function Head({control: {watch}, total}: {control: Control; total: number}) {
  const ref = useRef<HTMLElement>(null);
  useEffect(() => watch((at) => { if (ref.current) ref.current.style.left = `${Math.min(100, (at / total) * 100)}%`; }), [watch, total]);
  return <i ref={ref} className={css.head} />;
}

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
export const shiftText = (shift: number) => (Math.abs(shift) < 0.005 ? '대사와 동시에' : `대사보다 ${Math.abs(shift).toFixed(2).replace(/0$/, '')}초 ${shift < 0 ? '먼저' : '늦게'}`);
/** 0.1초씩 옮긴 값 */
export function nudge(scenes: Scenes, i: number, by: number) { const e = edgeOf(scenes, i); return round(Math.min(e.high, Math.max(e.low, e.now + by)) - e.said); }

type Moves = {onDraft: (draft: Draft) => void; onCommit: (change: NonNullable<Draft>) => void};
function Edges({scenes, total, track, onDraft, onCommit}: Moves & {scenes: Scenes; total: number; track: React.RefObject<HTMLDivElement | null>}) {
  const [tip, setTip] = useState<{at: number; text: string} | null>(null), frozen = useRef<Scenes | null>(null), {data} = useCurrent();
  /** 끄는 동안은 처음의 편집표로 계산한다 */
  const place = (e: PointerEvent, scale: DOMRect) => ((e.clientX - scale.left) / scale.width) * total;
  const grab = (e: PointerEvent<HTMLElement>, aim: (at: number, fine: boolean) => {change: NonNullable<Draft>; at: number; text: string}) => {
    e.preventDefault();
    const handle = e.currentTarget, scale = track.current!.firstElementChild!.getBoundingClientRect();
    let last: NonNullable<Draft> | null = null;
    frozen.current = scenes;
    handle.focus();
    handle.setPointerCapture(e.pointerId);
    const move = (m: globalThis.PointerEvent) => { const {change, at, text} = aim(place(m as unknown as PointerEvent, scale), m.altKey); last = change; setTip({at, text}); onDraft(change); };
    const end = () => { handle.removeEventListener('pointermove', move); handle.removeEventListener('pointerup', end); handle.removeEventListener('pointercancel', end); frozen.current = null; setTip(null); if (last) onCommit(last); };
    handle.addEventListener('pointermove', move); handle.addEventListener('pointerup', end); handle.addEventListener('pointercancel', end);
  };
  const steps: Record<string, number> = {ArrowLeft: -1, ArrowDown: -1, ArrowRight: 1, ArrowUp: 1};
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
      const edge = edgeOf(scenes, i), next = by > 0 ? edge.stops.find((s) => s.at > edge.now + 0.02) : edge.stops.findLast((s) => s.at < edge.now - 0.02);
      onCommit({id: scenes[i]!.id, shift: e.altKey || !next ? nudge(scenes, i, by * 0.1) : round(next.at - edge.said)});
    };
    const e = edgeOf(scenes, i), shift = round(e.now - e.said);
    return <i key={scenes[i]!.id} className={css.edge} role="slider" tabIndex={0} aria-label={`${i}번과 ${i + 1}번 장면의 경계`} aria-valuemin={-50} aria-valuemax={50} aria-valuenow={Math.round(shift * 100)} aria-valuetext={shiftText(shift)} style={{left: `${(e.now / total) * 100}%`}} onPointerDown={(p) => grab(p, aim)} onKeyDown={key} />;
  };
  const inner = (i: number) => {
    const s = scenes[i]!, insert = s.insert!, start = s.from / FPS, length = s.frames / FPS, media = insert.media, cut = (at: number) => round(Math.min(Math.max(SHORT, length - SHORT), Math.max(SHORT, at)));
    const aim = (want: number, fine: boolean) => { const at = cut(fine ? Math.round((want - start) * 10) / 10 : want - start); return {change: {id: s.id, insert: {media, at}}, at: start + at, text: `장면 시작 ${at.toFixed(1)}초 뒤`}; };
    return <i key={`${s.id}-in`} className={cx(css.edge, css.inner)} role="slider" tabIndex={0} aria-label={`${i + 1}번 장면에 잠깐 넣은 화면이 나오는 때`} aria-valuemin={0} aria-valuemax={Math.round(length * 10)} aria-valuenow={Math.round(insert.at * 10)} aria-valuetext={`장면 시작 ${insert.at.toFixed(1)}초 뒤`} style={{left: `${((start + insert.at) / total) * 100}%`}}
      onPointerDown={(p) => grab(p, aim)} onKeyDown={(e) => { const by = steps[e.key]; if (by) { e.preventDefault(); onCommit({id: s.id, insert: {media, at: cut(insert.at + by * 0.1)}}); } }} />;
  };
  // 이어 쓰는 장면의 사이는 화면이 바뀌지 않아 옮길 것이 없다
  return <div className={css.edges}>{scenes.map((s, i) => (i && !data.view.board[i]?.continues ? boundary(i) : null))}{scenes.map((s, i) => (s.insert ? inner(i) : null))}{tip && <span className={css.tip} style={{left: `${(tip.at / total) * 100}%`}}>{tip.text}</span>}</div>;
}
