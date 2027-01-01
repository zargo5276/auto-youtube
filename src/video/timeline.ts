import {letters} from '../ai/checks.ts';
import type {Move, Scenes, Transition} from '../schema.ts';
import {FPS} from './input.ts';

/** 편집표: 음성의 시각에서 장면과 자막의 자리를 계산한다. 저장하지 않는다 */

type Saved = Scenes['scenes'][number];
/** 저장한 장면. SceneIn은 움직임과 전환에 영상 전체의 값까지 더한 것이다(look.ts의 resolve) */
export type RowIn = Pick<Saved, 'id' | 'line_id' | 'text' | 'pick' | 'look' | 'motion' | 'transition' | 'shift' | 'start' | 'focus' | 'insert' | 'caption'> & Partial<Pick<Saved, 'mark'>>;
export type SceneIn = Omit<RowIn, 'motion' | 'transition'> & {motion: Move; transition: Transition};
/** start와 seconds는 음성의 시각이다(초) */
export type LineIn = {id: string; text: string; start: number; seconds: number};

/** from은 장면이 시작하는 장. 앞 장면은 tail만큼 더 그려져 전환에서 겹친다. 자리와 길이는 전환이 있어도 그대로다 */
export type Scene = Omit<SceneIn, 'transition' | 'shift'> & {from: number; frames: number; enter: {kind: 'dis' | 'fade'; frames: number} | null; tail: number; /** 이 장면의 글을 말하는 때 */ said: {from: number; frames: number}};
export type Timeline = {scenes: Scene[]; frames: number};

/** 문장마다 시작하는 때. 문장 사이에만 쉼(gap)을 둔다 */
export function timesOf<T extends {seconds: number; gap: number}>(lines: T[]) {
  let at = 0;
  const timed = lines.map((line, i) => {
    const start = at;
    at += line.seconds + (i < lines.length - 1 ? line.gap : 0);
    return {...line, start};
  });
  return {lines: timed, total: at};
}

/** 영상에 나오는 표시. 사람이 확인했고 지금 사진에서 정한 것만이다. 영상을 그리는 쪽은 모두 이 편집표를 쓰므로 여기서 한 번만 거른다 */
export const shownMark = ({mark, pick}: Pick<RowIn, 'mark' | 'pick'>) => (mark?.ok && mark.media === pick ? mark : null);

/** 1.1까지 만든 그린 자료에서 무언가 나타나는 때. 새로 만든 것은 그 말을 하는 때를 따른다(graphic.ts). 지도의 지점은 장면이 시작한 뒤 초, 문서의 형광 칠은 장면 길이의 비율이다. 효과음도 이때 난다 */
export const POINT_AT = 1.2, MARK_AT = 0.3;
const SHORTEST = 1;
const count = (text: string) => Math.max(1, letters(text));

export function buildTimeline(lines: LineIn[], total: number, saved: SceneIn[]): Timeline {
  if (new Set(lines.map((l) => l.id)).size !== lines.length) throw new Error('같은 번호의 문장이 있습니다');
  /** 한 문장의 장면들은 글자 수의 비율로 시간을 나눈다. 지워진 문장의 장면은 빠진다 */
  const natural = lines.flatMap((line, i) => {
    const mine = saved.filter((s) => s.line_id === line.id), end = lines[i + 1]?.start ?? total, sum = mine.reduce((n, s) => n + count(s.text), 0);
    let used = 0;
    return mine.map((s) => {
      const from = line.start + ((end - line.start) * used) / sum;
      used += count(s.text);
      return {s, from, to: line.start + ((end - line.start) * used) / sum};
    });
  });
  if (!natural.length) return {scenes: [], frames: Math.round(total * FPS)};
  // 옮긴 경계가 옆 장면을 1초보다 짧게 만들지 않게 앞뒤에서 막는다
  const least = Math.min(SHORTEST, total / natural.length), edges = [...natural.map(({s, from}, i) => (i ? from + s.shift : 0)), total];
  for (let i = 1; i < natural.length; i++) edges[i] = Math.max(edges[i]!, edges[i - 1]! + least);
  for (let i = natural.length - 1; i > 0; i--) edges[i] = Math.min(edges[i]!, edges[i + 1]! - least);
  const at = (seconds: number) => Math.round(seconds * FPS);
  const scenes = natural.map(({s, from, to}, i): Scene => {
    const {transition, shift: _, mark: __, ...rest} = s, mark = shownMark(s), start = at(edges[i]!), frames = at(edges[i + 1]!) - start;
    return {...rest, ...(mark && {mark}), from: start, frames, enter: i ? entering(transition, frames) : null, tail: 0, said: {from: at(from), frames: at(to) - at(from)}};
  });
  scenes.forEach((s, i) => { if (s.enter) scenes[i - 1]!.tail = s.enter.kind === 'dis' ? s.enter.frames : Math.ceil(s.enter.frames / 2); });
  return {scenes, frames: at(total)};
}

/** 앞 장면의 자료가 전환 없이 이어지면 두 장면을 한 화면으로 본다. 움직임이 처음부터 다시 시작하지 않는다 */
export function runsOf(scenes: Scene[]): Scene[] {
  const runs: Scene[] = [];
  for (const s of scenes) {
    const last = runs.at(-1);
    if (last && follows(last, s)) runs[runs.length - 1] = {...last, ...(!last.mark && s.mark && {mark: s.mark}), frames: last.frames + s.frames, tail: s.tail, insert: s.insert && {...s.insert, at: s.insert.at + last.frames / FPS}};
    else runs.push(s);
  }
  return runs;
}
const follows = (last: Scene, s: Scene) => s.pick !== null && s.pick === last.pick && !s.enter && !last.insert;

/** 장면이 전환의 3배보다 짧으면 바로 넘어간다 */
export const fitsTransition = (seconds: number, frames: number) => frames >= seconds * FPS * 3;
function entering({kind, seconds}: Transition, frames: number): Scene['enter'] {
  return kind === 'cut' || !fitsTransition(seconds, frames) ? null : {kind, frames: Math.round(seconds * FPS)};
}

/* ───────── 영상 클립 ───────── */

const SLOWEST = 0.75, LONGEST_FREEZE = 0.5;
/** 클립이 장면보다 짧을 때: 0.75배까지 늦추고, 0.5초까지 멈춰 두고, 그래도 모자라면 자료 부족 */
export function fitClip(clipSeconds: number, start: number, need: number) {
  const have = clipSeconds - start, rate = Math.min(1, Math.max(SLOWEST, have / need)), freeze = Math.max(0, need - have / rate);
  return {rate, freeze, enough: have > 0 && freeze <= LONGEST_FREEZE};
}

/* ───────── 자막 ───────── */

/** 자막 하나를 이보다 오래 두지 않는다(초) */
const LONGEST_CAPTION = 4.5;
/** 글의 폭을 재는 함수. 글자 크기 1의 폭을 돌려준다 */
export type Measure = (text: string) => number;
export type CaptionPart = {id: string; scene: string; lines: string[]; from: number; frames: number};

/** 폭에 맞춰 줄을 나눈다. 두 줄이면 길이를 비슷하게 맞춘다 */
export function wrap(text: string, width: number, measure: Measure): string[] {
  const words = text.trim().split(/\s+/), lines: string[] = [];
  let line = '';
  for (let word of words) {
    const next = line ? `${line} ${word}` : word;
    if (measure(next) <= width) { line = next; continue; }
    if (line) lines.push(line);
    // 한 어절이 줄보다 길면 글자 사이에서 끊는다
    while (measure(word) > width && word.length > 1) {
      let n = word.length - 1;
      while (n > 1 && measure(word.slice(0, n)) > width) n--;
      lines.push(word.slice(0, n));
      word = word.slice(n);
    }
    line = word;
  }
  if (line) lines.push(line);
  if (lines.length !== 2) return lines;
  let best = lines, gap = Infinity;
  for (let i = 1; i < words.length; i++) {
    const pair = [words.slice(0, i).join(' '), words.slice(i).join(' ')], wide = pair.map(measure), apart = Math.abs(wide[0]! - wide[1]!);
    if (Math.max(...wide) <= width && apart < gap) [best, gap] = [pair, apart];
  }
  return best;
}

/** 어절 사이에서 글자 수가 비슷한 n개로 */
function divide(text: string, n: number): string[] {
  const words = text.trim().split(/\s+/), total = count(text), parts: string[][] = Array.from({length: n}, () => []);
  let used = 0;
  for (const word of words) {
    parts[Math.min(n - 1, Math.floor(((used + count(word) / 2) / total) * n))]!.push(word);
    used += count(word);
  }
  return parts.filter((p) => p.length).map((p) => p.join(' '));
}

/** 장면마다 보일 자막. 시각은 음성을 따르고 옮긴 경계(shift)를 따라가지 않는다 */
export function captionsOf({scenes}: Timeline, spot: {width: number; size: number; lines: number}, measure: Measure): CaptionPart[] {
  // 잰 폭과 그린 폭이 한두 픽셀 다를 수 있어 조금 남긴다
  const width = (spot.width * 0.985) / spot.size;
  return scenes.flatMap(({id, text, caption, said}) => {
    const words = (caption.text ?? text).trim();
    if (!words) return [];
    const fits = (parts: string[]) => parts.every((p) => wrap(p, width, measure).length <= spot.lines && (said.frames / FPS) * (count(p) / count(words)) <= LONGEST_CAPTION);
    let parts = [words];
    if (caption.split) parts = [words.slice(0, caption.split).trim(), words.slice(caption.split).trim()].filter(Boolean);
    else if (caption.split === null && !caption.breaks[0]) for (let n = 1; n <= words.split(/\s+/).length && !fits(parts); n++) parts = divide(words, n);
    if (caption.split === null && parts.some((p) => wrap(p, width, measure).length > spot.lines)) {
      // 띄어쓰기가 거의 없는 긴 글은 줄 단위로 나눈다
      const all = wrap(words, width, measure);
      parts = all.flatMap((_, i) => (i % spot.lines ? [] : [all.slice(i, i + spot.lines).join(' ')]));
    }
    let used = 0;
    const all = parts.reduce((n, p) => n + count(p), 0);
    return parts.map((p, i): CaptionPart => {
      const from = said.from + Math.round((said.frames * used) / all), cut = caption.breaks[i];
      used += count(p);
      return {id: `${id}-${i}`, scene: id, lines: cut ? [p.slice(0, cut).trim(), p.slice(cut).trim()].filter(Boolean) : wrap(p, width, measure), from, frames: said.from + Math.round((said.frames * used) / all) - from};
    });
  });
}
