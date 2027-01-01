import type {Edit, Effect, Media, Script, Sound} from '../schema.ts';
import {LIMITS} from '../look.ts';
import {isBasic, loudOf, REST, songIn, type EffectId} from '../sound.ts';
import {FPS} from './input.ts';
import {markWhen, paintWhen, pointWhen, routeWhen, saidIn} from './graphic.ts';
import {runsOf, type Scene, type Timeline} from './timeline.ts';

/**
 * 음악과 효과음이 언제 얼마나 크게 나는지. 미리보기(Film)와 완성본(server/mix.ts)이 이 목록을 그대로 쓴다. 저장하지 않는다.
 * 크기는 음성의 크기를 기준으로 정하므로, 완성본에서 전체를 -14 LUFS로 맞춰도 음성과의 차이는 그대로다 (docs/28 7장)
 */

/** 소리 한 조각. 모두 장(1초에 30장)으로 센다. gain은 조각의 frame번째 장에서 원래 소리에 곱할 값이다 */
export type Piece = {key: string; sound: string; kind: 'music' | 'effect'; from: number; frames: number; /** 파일의 몇 번째 장부터 트는가 */ trim: number; gain: (frame: number) => number; /** 커지고 작아지는 것을 뺀 값과, 말보다 얼마나 낮게 정했는가 */ level: number; below: number};
export type SoundIn = {
  edit: Pick<Edit, 'music' | 'effects'>; sounds: Sound[]; script: Pick<Script, 'lines'>; media: Media; lines: {id: string; start: number; seconds: number}[]; timeline: Timeline;
  /** 음성 전체의 크기(LUFS). 아직 모르면 null */ voice: number | null;
};

/** 우리 성우 음성의 보통 크기. 재기 전에만 쓴다 */
const USUAL_VOICE = -22;
/** 긴 쉼에서 올라오는 크기(dB), 말이 시작하기 전에 내리는 초, 말이 끝난 뒤 올리는 초, 이음새를 겹치는 초 */
const LIFT = 6, DOWN = 0.3, UP = 0.8, SEAM = 1;
/** 아주 작은 녹음을 잡음까지 키우지 않는다 */
const LOUDEST_GAIN = 10;
const ratio = (db: number) => 10 ** (db / 20), clamp = (x: number) => Math.min(1, Math.max(0, x));
const gainFor = (voice: number | null, below: number, lufs: number) => Math.min(LOUDEST_GAIN, ratio((voice ?? USUAL_VOICE) - below - lufs));

/** 말이 없는 긴 곳. 문장 사이의 짧은 쉼에서는 음악이 오르내리지 않는다 */
export const restsOf = (lines: SoundIn['lines']) => lines.slice(1).flatMap((l, i) => { const from = lines[i]!.start + lines[i]!.seconds; return l.start - from >= REST - 0.01 ? [{from, to: l.start}] : []; });
/** 쉬는 곳에서 음악이 올라온 정도(0~1) */
const liftAt = (rests: {from: number; to: number}[], t: number) => { const r = rests.find((x) => t > x.from && t < x.to); return r ? clamp(Math.min((t - r.from) / UP, (r.to - t) / DOWN)) : 0; };

/** 이 초들에서 들리는 크기. 노래의 조용한 앞부분만 쓰면 전체의 크기로는 맞지 않는다 */
function levelOf(sound: Sound, seconds: number[]) {
  const all = seconds.flatMap((s) => { const x = sound.levels[s]; return x !== undefined && x > -70 ? [x] : []; }), mean = (list: number[]) => 10 * Math.log10(list.reduce((n, x) => n + 10 ** (x / 10), 0) / list.length);
  if (!all.length) return sound.lufs;
  const gate = mean(all) - 10;
  return mean(all.filter((x) => x > gate));
}

type Block = {song: Edit['music'][number]; from: number; to: number};
/** 같은 곡이 이어지는 구간들. 시각은 장이다 */
function blocksOf({edit, script, lines, timeline}: SoundIn): Block[] {
  const at = new Map(script.lines.map((l) => [l.id, l.section_id])), out: (Block | null)[] = [];
  lines.forEach((l, i) => {
    const song = songIn(edit.music, at.get(l.id) ?? ''), last = out.at(-1), to = i + 1 < lines.length ? Math.round(lines[i + 1]!.start * FPS) : timeline.frames;
    if (last && song && last.song.id === song.id) last.to = to;
    else out.push(song && {song, from: Math.round(l.start * FPS), to});
  });
  return out.filter((b) => b !== null);
}

function musicOf(given: SoundIn): Piece[] {
  const rests = restsOf(given.lines), spoken = given.lines.map((l) => [l.start, l.start + l.seconds] as const), all = blocksOf(given).flatMap((block, b) => {
    const sound = given.sounds.find((s) => s.id === block.song.id && s.kind === 'music');
    if (!sound) return [];
    const {song} = block, whole = Math.floor(sound.seconds * FPS), trim = Math.min(Math.round(song.start * FPS), Math.max(0, whole - LIMITS.song[0] * FPS)), long = whole - trim, seam = Math.min(SEAM * FPS, Math.floor(long / 2)), frames = block.to - block.from;
    // 곡이 짧으면 처음부터 다시 튼다. 이음새에서 앞의 끝과 뒤의 처음을 겹친다
    const turns = frames <= long ? 1 : Math.ceil((frames - seam) / (long - seam));
    return Array.from({length: turns}, (_, n) => ({key: `${song.id}-${b}-${n}`, block, sound, trim, from: block.from + n * (long - seam), frames: Math.min(long, frames - n * (long - seam)), head: n ? seam : 0, tail: n < turns - 1 ? seam : 0}));
  });
  /** 말하는 동안 나오는 곳만 재어 곡마다 한 번 크기를 정한다 */
  const levels = new Map([...new Set(all.map((p) => p.sound))].map((s) => [s.id, levelOf(s, all.filter((p) => p.sound === s).flatMap((p) => Array.from({length: Math.ceil(p.frames / FPS)}, (_, i) => i).filter((i) => { const t = p.from / FPS + i; return spoken.some(([from, to]) => from < t + 1 && to > t); }).map((i) => Math.floor(p.trim / FPS) + i)))]));
  return all.map(({key, block: {song, from: start, to}, sound, trim, from, frames, head, tail}) => {
    const level = gainFor(given.voice, song.below, levels.get(sound.id)!), long = (to - start) / FPS, short = Math.min(1, long / Math.max(0.01, song.fade_in + song.fade_out)), up = song.fade_in * short, down = song.fade_out * short;
    const curve = (p: number) => Math.sin((clamp(p) * Math.PI) / 2);
    return {
      key, sound: sound.id, kind: 'music', from, frames, trim, level, below: song.below,
      gain: (frame) => {
        const t = (from + frame - start) / FPS, seam = (head ? curve(frame / head) : 1) * (tail ? curve((frames - frame) / tail) : 1);
        return level * seam * (up ? curve(t / up) : 1) * (down ? curve((long - t) / down) : 1) * (song.duck ? ratio(LIFT * liftAt(rests, start / FPS + t)) : 1);
      },
    };
  });
}

/* ───────── 효과음 ───────── */

type Item = Media['media'][number];
/** 장면이 시작한 뒤 지점, 형광 칠, 사진 위 표시, 경로의 도착점이 나타날 때까지의 장. 그런 것이 없으면 null */
function revealOf({insert, frames, from, mark}: Scene, m: Item | undefined, scenes: Scene[]) {
  if (!m?.drawn && !(mark && m?.kind === 'photo')) return null;
  const cut = insert ? Math.round(insert.at * FPS) : frames, shown = cut > 0 && cut < frames ? cut : frames;
  const said = saidIn(scenes, from, shown), seconds = shown / FPS, {drawn} = m, at = (s: number) => Math.round(s * FPS);
  if (!drawn) return at(markWhen(mark!, said, seconds).at);
  if ('region_at' in drawn) return drawn.point_at ? at(pointWhen(drawn.said, said, seconds).at) : null;
  if ('stops' in drawn) return at(routeWhen(drawn.stops.map((s) => ({text: s.label})), said, seconds).to);
  return 'value' in drawn ? null : at(paintWhen(drawn.said, said, seconds).at);
}
/** 장면마다 효과음을 놓을 수 있는 때. reveal은 나타나는 것이 있는 장면에만 있다 */
export function spotsOf({timeline, media}: Pick<SoundIn, 'timeline' | 'media'>) {
  const heads = new Map(runsOf(timeline.scenes).map((r) => [r.id, r])), byId = new Map(media.media.map((m) => [m.id, m]));
  return new Map(timeline.scenes.map((s) => { const head = heads.get(s.id), wait = head ? revealOf(head, byId.get(s.pick ?? ''), timeline.scenes) : null; return [s.id, {start: s.from, reveal: wait === null ? null : s.from + wait}] as const; }));
}
/** 효과음이 나는 장. 장면이 없어졌으면 null이고, 자료를 바꿔 나타나는 것이 없어졌으면 장면이 시작할 때다 */
export const timeOf = (spots: ReturnType<typeof spotsOf>, {scene, at}: Pick<Effect, 'scene' | 'at'>) => { const s = spots.get(scene); return s ? (at === 'reveal' ? s.reveal ?? s.start : s.start) : null; };

function effectsOf(given: SoundIn): Piece[] {
  const spots = spotsOf(given);
  return given.edit.effects.flatMap((x): Piece[] => {
    const from = timeOf(spots, x), sound = loudOf(given.sounds, x.sound);
    if (from === null || !sound || from >= given.timeline.frames) return [];
    const level = gainFor(given.voice, x.below, sound.lufs);
    return [{key: `${x.scene}-${x.at}`, sound: x.sound, kind: 'effect', from, frames: Math.min(Math.ceil(sound.seconds * FPS), given.timeline.frames - from), trim: 0, level, below: x.below, gain: () => level}];
  });
}
/** 음악이 먼저, 효과음이 뒤다. 파일이 없어진 것은 그것만 빠진다 */
export const piecesOf = (given: SoundIn): Piece[] => (given.lines.length ? [...musicOf(given), ...effectsOf(given)] : []);
/** 기본 효과음은 앱에, 올린 소리는 영상 폴더에 있다 */
export const soundUrl = (project: string, id: string, sha = '') => (isBasic(id) ? `/api/media/effect/${id}` : `/api/media/${project}/sound/${id}?v=${sha.slice(0, 16)}`);

/* ───────── 넣을 만한 곳 ───────── */

export type Hint = {scene: string; /** 몇 번째 장면 */ n: number; at: Effect['at']; sound: EffectId; when: string; /** 나는 때(초) */ time: number};
/** 효과음을 넣을 만한 곳. 넣지는 않는다. 1분 안에 most개를 넘지 않게, 구간이 바뀌는 곳과 큰 숫자를 먼저 고른다. 보통의 컷은 제안하지 않는다 */
export function hintsOf({timeline, media, script}: Pick<SoundIn, 'timeline' | 'media' | 'script'>, most: number): Hint[] {
  const spots = spotsOf({timeline, media}), byId = new Map(media.media.map((m) => [m.id, m])), section = new Map(script.lines.map((l) => [l.id, l.section_id])), heads = new Set(runsOf(timeline.scenes).map((r) => r.id));
  const all = timeline.scenes.flatMap((s, i): (Hint & {rank: number})[] => {
    if (!heads.has(s.id)) return [];
    const drawn = byId.get(s.pick ?? '')?.drawn, {start, reveal} = spots.get(s.id)!, before = timeline.scenes[i - 1], n = i + 1, base = {scene: s.id, n};
    if (s.enter && before && section.get(s.line_id) !== section.get(before.line_id)) return [{...base, at: 'start', sound: 'whoosh', when: `${n}번 장면에서 구간이 바뀔 때`, time: start / FPS, rank: 0}];
    if (drawn && 'value' in drawn) return [{...base, at: 'start', sound: 'dung', when: `${n}번 장면에 큰 숫자가 나올 때`, time: start / FPS, rank: 1}];
    if (reveal === null) return [];
    if (!drawn) return [{...base, at: 'reveal', sound: 'pen', when: `${n}번 사진에 표시가 그려질 때`, time: reveal / FPS, rank: 3}];
    if ('stops' in drawn) return [{...base, at: 'reveal', sound: 'tok', when: `${n}번 지도에서 도착한 곳이 나타날 때`, time: reveal / FPS, rank: 2}];
    return ['region_at' in drawn ? {...base, at: 'reveal', sound: 'tok', when: `${n}번 지도에 지점이 찍힐 때`, time: reveal / FPS, rank: 2} : {...base, at: 'reveal', sound: 'pen', when: `${n}번 문서에 형광 칠이 그어질 때`, time: reveal / FPS, rank: 3}];
  });
  const kept: Hint[] = [];
  for (const {rank: _, ...h} of all.sort((a, b) => a.rank - b.rank || a.time - b.time)) if (!isCrowded([...kept.map((k) => k.time), h.time], most)) kept.push(h);
  return kept.sort((a, b) => a.time - b.time);
}
/** 어느 1분에든 most개를 넘는가 */
export function isCrowded(times: number[], most: number) { const all = [...times].sort((a, b) => a - b); return all.some((t, i) => all[i + most] !== undefined && all[i + most]! - t < 60); }
