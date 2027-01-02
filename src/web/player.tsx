import {Player, type PlayerRef} from '@remotion/player';
import {useQueries, useQuery} from '@tanstack/react-query';
import {useEffect, useMemo, useRef, useState, type ReactNode, type RefObject} from 'react';
import type {FilmProps} from '../video/Film.tsx';
import {assetOf, FPS, type Asset, type MapShape, type Orientation} from '../video/input.ts';
import {channelOf} from '../video/template.ts';
import {piecesOf, soundUrl} from '../video/sound.ts';
import {timelineWith, type SceneTry, type Try} from '../video/rows.ts';
import {sideOf} from '../look.ts';
import {read, server, type ProjectData} from './api.ts';
import {film, imagesOf, sizeOf, useCame, useFonts, videoImages} from './film.tsx';
import {lightUrl} from './picture.tsx';
import css from './player.module.css';
import {useCurrent} from './project.tsx';
import {ui} from './ui.tsx';

/** 저장한 장면으로 영상을 화면에서 바로 재생한다. 완성 영상과 같은 틀(Film)과 편집표를 쓴다 */

/** 끌거나 견주는 동안만 바꿔 보이는 값 */
export type Draft = SceneTry | null;

/** 화면을 만드는 데 드는 것을 한데 모은다 */
function assemble({project, view, media, research, script, sounds}: ProjectData, {look, timeline, heard, lines}: ReturnType<typeof timelineWith>, orientation: Orientation, maps: Record<string, MapShape>, images: string, voice: number | null = null): FilmProps {
  const at = `/api/media/${project.id}`, assets: Record<string, Asset> = {}, ids = new Set(timeline.scenes.flatMap((s) => [s.pick, s.insert?.media]));
  for (const m of media.media) {
    if (!ids.has(m.id)) continue;
    // 아직 받지 않은 후보는 작은 그림으로 견준다
    const asset = assetOf(m, research.materials, () => `${at}/asset/${m.id}`) ?? (m.thumb ? {kind: 'photo' as const, credit: m.ai && !m.ai.label ? '' : m.credit, src: `${at}/thumb/${m.id}`, width: m.width, height: m.height} : null);
    if (asset) assets[m.id] = asset;
  }
  const starts = new Map(lines.map((l) => [l.id, l.start])), narration = view.lines.filter((l) => l.voice !== 'none').map((l) => ({src: `${at}/voice/${l.id}?v=${view.sounds[l.id]}`, from: Math.round(starts.get(l.id)! * FPS)}));
  const pieces = piecesOf({edit: heard, sounds, script, media, lines, timeline, voice}).map((p) => ({...p, src: soundUrl(project.id, p.sound, sounds.find((s) => s.id === p.sound)?.sha256)}));
  return {channel: channelOf(look, orientation), orientation, timeline, assets, maps, narration, sounds: pieces, ...imagesOf(look, images)};
}
/** 아직 저장하지 않은 모양을 멈춘 그림으로 견줄 때. 지도는 이미 받은 것을 넘긴다 */
export const filmWith = (data: ProjectData, change: Try, maps: Record<string, MapShape>, images = videoImages(data.project.id)) => assemble(data, timelineWith(data, change), change.side ?? sideOf(data.project), maps, images);

/** 음성 전체의 크기. 음악과 효과음의 크기를 여기에 맞춘다. 재는 동안에는 보통 크기로 본다 */
const useVoiceLoudness = ({project, view}: ProjectData, needed: boolean) => useQuery({queryKey: ['loudness', project.id, JSON.stringify(view.sounds)], queryFn: () => read(server.projects[':p'].loudness.$get({param: {p: project.id}})), staleTime: Infinity, enabled: needed, placeholderData: (old) => old}).data?.lufs ?? null;

export function useFilm(data: ProjectData, change: Try | null = null, images = videoImages(data.project.id)) {
  const {project, view, script, scenes, media, research, edit, sounds} = data, side = change?.side ?? sideOf(project);
  const made = useMemo(() => timelineWith(data, change ?? {}), [view.board, view.lines, view.total, script.lines, scenes, edit, change]), {timeline, heard} = made, voice = useVoiceLoudness(data, heard.music.length + heard.effects.length > 0);
  const drawn = useMemo(() => { const ids = new Set(timeline.scenes.flatMap((s) => [s.pick, s.insert?.media])); return media.media.filter((m) => m.kind === 'map' && ids.has(m.id)).map((m) => m.id); }, [timeline, media]);
  const maps = useQueries({
    queries: drawn.map((m) => ({queryKey: ['map', project.id, m], staleTime: Infinity, queryFn: () => read(server.projects[':p'].maps[':m'].$get({param: {p: project.id, m}})).then((r) => ({id: m, shape: r.shape}))})),
    combine: (all): Record<string, MapShape> => Object.fromEntries(all.flatMap(({data}) => (data?.shape ? [[data.id, data.shape]] : []))),
  });
  return useMemo(() => assemble(data, made, side, maps, images, voice), [made, side, maps, media, view.lines, view.sounds, research.materials, images, sounds, voice]);
}

/** 재생기. 미리보기(Player)와 완성 영상(video)을 같은 버튼과 타임라인으로 움직인다. 시각은 초다 */
export type Control = {
  playing: boolean; now: () => number; seek: (at: number) => void; toggle: () => void; pause: () => void;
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

/** idle이면 재생기를 아직 그리지 않는다. 그동안 옮긴 자리와 누른 재생은 그릴 때 이어받는다 */
export function useStage(props: FilmProps, first = 0, idle = false) {
  const fonts = useFonts(props.channel.caption.font.id, idle), [box, came] = useCame(fonts && !idle), {data} = useCurrent(), /** 첫 자리를 떠났다 */ [moved, setMoved] = useState(false), ref = useRef<PlayerRef>(null), [playing, setPlaying] = useState(false), [rate, setRate] = useState(1), until = useRef<number | null>(null), watchers = useWatchers(), start = useRef(Math.round(first * FPS)), wanted = useRef(false);
  useEffect(() => {
    const p = ref.current;
    if (!p) return;
    const on = () => setPlaying(true), off = () => { setPlaying(false); until.current = null; };
    const move = ({detail: {frame}}: {detail: {frame: number}}) => { watchers.tell(frame / FPS); if (frame !== start.current) setMoved(true); if (until.current !== null && frame >= until.current) p.pause(); };
    p.addEventListener('play', on); p.addEventListener('pause', off); p.addEventListener('ended', off); p.addEventListener('frameupdate', move);
    if (p.getCurrentFrame() !== start.current) p.seekTo(start.current);
    watchers.tell(start.current / FPS);
    if (wanted.current) { wanted.current = false; p.play(); }
    return () => { p.removeEventListener('play', on); p.removeEventListener('pause', off); p.removeEventListener('ended', off); p.removeEventListener('frameupdate', move); start.current = Math.round(watchers.now() * FPS); };
  }, [fonts, idle, watchers]);
  const last = props.timeline.frames - 1, control: Control = {
    playing, now: watchers.now, watch: watchers.watch,
    // 끄는 손을 바로 따라오게 재생기가 그리기 전에 먼저 알린다
    seek: (at) => { const frame = Math.min(last, Math.max(0, Math.round(at * FPS))); until.current = null; watchers.tell(frame / FPS); if (ref.current) ref.current.seekTo(frame); else start.current = frame; },
    pause: () => ref.current?.pause(),
    toggle: () => { const p = ref.current; if (!p) { wanted.current = true; return; } if (p.isPlaying()) return p.pause(); until.current = null; if (p.getCurrentFrame() >= last) p.seekTo(0); p.play(); },
    play: (from, to) => { const p = ref.current; if (!p) return; p.pause(); p.seekTo(Math.max(0, Math.round(from * FPS))); until.current = Math.min(last, Math.round(to * FPS)); p.play(); },
  };
  /** over는 화면 위에 겹쳐 놓을 것이다 */
  const stageWith = (over?: ReactNode) => (
    <Fit tall={props.orientation === 'portrait'}>{fonts && !idle && <div ref={box} aria-hidden="true" style={{display: 'contents'}}><Player ref={ref} {...film} {...sizeOf(props.orientation)} inputProps={props} durationInFrames={Math.max(1, props.timeline.frames)} initialFrame={Math.max(0, Math.min(last, start.current))} playbackRate={rate} acknowledgeRemotionLicense style={{width: '100%', height: '100%'}} /></div>}{!idle && !came && !moved && <First {...{data, props}} at={start.current} />}{over}</Fit>
  );
  return {control, stage: stageWith(), stageWith, rate, setRate, fonts};
}

/** 재생기가 그림을 받기 전에 덮는 것. 그 장면의 그림만 보이고 자막은 없다 */
function First({data, props, at}: {data: ProjectData; props: FilmProps; at: number}) {
  const s = props.timeline.scenes.findLast((x) => x.from <= at) ?? props.timeline.scenes[0], m = data.media.media.find((x) => x.id === s?.pick), [x, y] = s?.focus ?? [0.5, 0.5];
  return m?.thumb ? <img className={ui.first} src={lightUrl(data.project.id, m)} style={{objectPosition: `${x * 100}% ${y * 100}%`}} alt="" /> : null;
}

/** 완성한 영상 파일 */
export function useVideo(ref: RefObject<HTMLVideoElement | null>, src: string | null) {
  const [playing, setPlaying] = useState(false), watchers = useWatchers(), until = useRef<number | null>(null), next = useRef<number | null>(null);
  useEffect(() => {
    const v = ref.current;
    if (!v) return;
    const say = () => { if (next.current === null) watchers.tell(v.currentTime); setPlaying(!v.paused); if (until.current !== null && v.currentTime >= until.current) { until.current = null; v.pause(); } };
    // timeupdate는 1초에 네 번쯤만 온다
    let turn = 0;
    const loop = () => { say(); turn = requestAnimationFrame(loop); }, stop = () => { cancelAnimationFrame(turn); say(); }, go = () => { cancelAnimationFrame(turn); loop(); };
    const found = () => { if (next.current !== null) { v.currentTime = next.current; next.current = null; } else say(); };
    v.addEventListener('play', go); v.addEventListener('pause', stop); v.addEventListener('ended', stop); v.addEventListener('seeked', found);
    return () => { cancelAnimationFrame(turn); v.removeEventListener('play', go); v.removeEventListener('pause', stop); v.removeEventListener('ended', stop); v.removeEventListener('seeked', found); };
  }, [src, watchers]);
  const control: Control = {
    playing, now: watchers.now, watch: watchers.watch, pause: () => ref.current?.pause(),
    // 찾는 중에 다시 옮기면 앞의 화면이 나오지 않는다. 다 찾은 뒤에 마지막 자리로 간다
    seek: (at) => { const v = ref.current; if (!v) return; until.current = null; watchers.tell(at); if (v.seeking) next.current = at; else v.currentTime = at; },
    toggle: () => { const v = ref.current; if (v) void (v.paused ? v.play() : v.pause()); },
    play: (from, to) => { const v = ref.current; if (!v) return; next.current = null; v.currentTime = from; until.current = to; void v.play(); },
  };
  return control;
}

/** 남은 자리에 영상의 비율대로 가장 크게 놓는다 */
export const Fit = ({tall, children}: {tall: boolean; children: ReactNode}) => <div className={css.fit}><div data-film role="group" aria-label="영상 화면" className={tall ? css.portrait : undefined}>{children}</div></div>;
export const nextRate = (rate: number) => (rate === 1 ? 1.5 : rate === 1.5 ? 2 : 1);
export {css as stage};
