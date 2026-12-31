import {Player, type PlayerRef} from '@remotion/player';
import {useQueries} from '@tanstack/react-query';
import {useEffect, useMemo, useRef, useState, type ReactNode, type RefObject} from 'react';
import type {FilmProps} from '../video/Film.tsx';
import {assetOf, FPS, type Asset, type MapShape} from '../video/input.ts';
import {channelOf} from '../video/template.ts';
import {buildTimeline, type SceneIn} from '../video/timeline.ts';
import {read, server, type ProjectData} from './api.ts';
import {film, logoOf, sizeOf, useFonts} from './film.tsx';
import css from './player.module.css';
import type {SceneChange} from './project.tsx';

/** 저장한 장면으로 영상을 화면에서 바로 재생한다. 완성 영상과 같은 틀(Film)과 편집표를 쓴다 */

/** 끌거나 견주는 동안만 바꿔 보이는 값 */
export type Draft = SceneChange | null;

export function useFilm({project, view, script, scenes, media, research, template}: ProjectData, draft: Draft = null) {
  const orientation = project.format === 'short' ? 'portrait' as const : 'landscape' as const, channel = useMemo(() => channelOf(template, orientation), [template, orientation]);
  const timeline = useMemo(() => {
    const saved = new Map(scenes.scenes.map((s) => [s.id, s])), text = new Map(script.lines.map((l) => [l.id, l.text]));
    const rows = view.board.map(({id, line_id, text: said}): SceneIn => ({
      line_id, text: said, pick: null, motion: 'none', transition: {kind: 'cut', seconds: 0.5}, shift: 0, start: 0, focus: null, insert: null, caption: {text: null, split: null, breaks: [null, null]}, ...saved.get(id), ...(draft?.id === id && draft), id,
    }));
    return buildTimeline(view.lines.map(({id, start, seconds}) => ({id, text: text.get(id) ?? '', start, seconds})), view.total, rows);
  }, [view.board, view.lines, view.total, script.lines, scenes, draft]);
  const used = useMemo(() => { const ids = new Set(timeline.scenes.flatMap((s) => [s.pick, s.insert?.media])); return media.media.filter((m) => ids.has(m.id)); }, [timeline, media]);
  const maps = useQueries({
    queries: used.filter((m) => m.kind === 'map').map((m) => ({queryKey: ['map', project.id, m.id], staleTime: Infinity, queryFn: () => read(server.projects[':p'].maps[':m'].$get({param: {p: project.id, m: m.id}})).then((r) => ({id: m.id, shape: r.shape}))})),
    combine: (all): Record<string, MapShape> => Object.fromEntries(all.flatMap(({data}) => (data?.shape ? [[data.id, data.shape]] : []))),
  });
  const props = useMemo((): FilmProps => {
    const at = `/api/media/${project.id}`, assets: Record<string, Asset> = {};
    for (const m of used) {
      // 아직 받지 않은 후보는 작은 그림으로 견준다
      const asset = assetOf(m, research.materials, () => `${at}/asset/${m.id}`) ?? (m.thumb ? {kind: 'photo' as const, credit: m.credit, src: `${at}/thumb/${m.id}`, width: m.width, height: m.height} : null);
      if (asset) assets[m.id] = asset;
    }
    const narration = view.lines.filter((l) => l.voice !== 'none').map((l) => ({src: `${at}/voice/${l.id}?v=${view.sounds[l.id]}`, from: Math.round(l.start * FPS)}));
    return {channel, orientation, timeline, assets, maps, narration, logo: logoOf(template, project.id)};
  }, [channel, orientation, timeline, used, maps, view.lines, view.sounds, research.materials, project.id, template]);
  return props;
}

/** 재생기. 미리보기(Player)와 완성 영상(video)을 같은 버튼과 타임라인으로 움직인다. 시각은 초다 */
export type Control = {
  playing: boolean; now: () => number; seek: (at: number) => void; toggle: () => void;
  /** from부터 to까지만 재생한다 */
  play: (from: number, to: number) => void;
  /** 시각이 바뀔 때마다 부른다. 화면을 다시 그리지 않고 표시만 옮긴다 */
  watch: (tell: (at: number) => void) => () => void;
};

/** 듣는 쪽을 모아 두고, 재생기가 바뀌어도 그대로 잇는다 */
function useWatchers() {
  const all = useRef(new Set<(at: number) => void>()), last = useRef(0);
  return useMemo(() => ({
    tell: (at: number) => { last.current = at; for (const w of all.current) w(at); },
    now: () => last.current,
    watch: (w: (at: number) => void) => { all.current.add(w); w(last.current); return () => void all.current.delete(w); },
  }), []);
}

export function useStage(props: FilmProps, first = 0) {
  const fonts = useFonts(), ref = useRef<PlayerRef>(null), [playing, setPlaying] = useState(false), [rate, setRate] = useState(1), until = useRef<number | null>(null), watchers = useWatchers(), start = useRef(Math.round(first * FPS));
  useEffect(() => {
    const p = ref.current;
    if (!p) return;
    const on = () => setPlaying(true), off = () => { setPlaying(false); until.current = null; };
    const move = ({detail: {frame}}: {detail: {frame: number}}) => { watchers.tell(frame / FPS); if (until.current !== null && frame >= until.current) p.pause(); };
    p.addEventListener('play', on); p.addEventListener('pause', off); p.addEventListener('ended', off); p.addEventListener('frameupdate', move);
    watchers.tell(p.getCurrentFrame() / FPS);
    return () => { p.removeEventListener('play', on); p.removeEventListener('pause', off); p.removeEventListener('ended', off); p.removeEventListener('frameupdate', move); };
  }, [fonts, watchers]);
  // 글꼴을 읽는 사이에 장면을 옮겼으면 그 장면에서 시작한다
  if (!fonts) start.current = Math.round(first * FPS);
  const last = props.timeline.frames - 1, control: Control = {
    playing, now: watchers.now, watch: watchers.watch,
    seek: (at) => { until.current = null; ref.current?.seekTo(Math.min(last, Math.max(0, Math.round(at * FPS)))); },
    toggle: () => { const p = ref.current; if (!p) return; if (p.isPlaying()) return p.pause(); until.current = null; if (p.getCurrentFrame() >= last) p.seekTo(0); p.play(); },
    play: (from, to) => { const p = ref.current; if (!p) return; p.pause(); p.seekTo(Math.max(0, Math.round(from * FPS))); until.current = Math.min(last, Math.round(to * FPS)); p.play(); },
  };
  const stage = (
    <Fit tall={props.orientation === 'portrait'}>{fonts && <Player ref={ref} {...film} {...sizeOf(props.orientation)} inputProps={props} durationInFrames={Math.max(1, props.timeline.frames)} initialFrame={Math.min(last, start.current)} playbackRate={rate} acknowledgeRemotionLicense style={{width: '100%', height: '100%'}} />}</Fit>
  );
  return {control, stage, rate, setRate, fonts};
}

/** 완성한 영상 파일 */
export function useVideo(ref: RefObject<HTMLVideoElement | null>, src: string | null) {
  const [playing, setPlaying] = useState(false), watchers = useWatchers(), until = useRef<number | null>(null);
  useEffect(() => {
    const v = ref.current;
    if (!v) return;
    const say = () => { watchers.tell(v.currentTime); setPlaying(!v.paused); if (until.current !== null && v.currentTime >= until.current) { until.current = null; v.pause(); } };
    // timeupdate는 1초에 네 번쯤만 온다
    let turn = 0;
    const loop = () => { say(); turn = requestAnimationFrame(loop); }, stop = () => { cancelAnimationFrame(turn); say(); }, go = () => { cancelAnimationFrame(turn); loop(); };
    v.addEventListener('play', go); v.addEventListener('pause', stop); v.addEventListener('ended', stop); v.addEventListener('seeked', say);
    return () => { cancelAnimationFrame(turn); v.removeEventListener('play', go); v.removeEventListener('pause', stop); v.removeEventListener('ended', stop); v.removeEventListener('seeked', say); };
  }, [src, watchers]);
  const control: Control = {
    playing, now: watchers.now, watch: watchers.watch, seek: (at) => { if (ref.current) ref.current.currentTime = at; },
    toggle: () => { const v = ref.current; if (v) void (v.paused ? v.play() : v.pause()); },
    play: (from, to) => { const v = ref.current; if (!v) return; v.currentTime = from; until.current = to; void v.play(); },
  };
  return control;
}

/** 남은 자리에 영상의 비율대로 가장 크게 놓는다 */
export const Fit = ({tall, children}: {tall: boolean; children: ReactNode}) => <div className={css.fit}><div data-film className={tall ? css.portrait : undefined}>{children}</div></div>;
export const nextRate = (rate: number) => (rate === 1 ? 1.5 : rate === 1.5 ? 2 : 1);
export {css as stage};
