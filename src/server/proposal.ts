import type {z} from 'zod';
import type {Edit as Answer} from '../ai/forms.ts';
import {hasOwn, LIMITS, resolve, spotOf, turnsOf, withLook, type Side} from '../look.ts';
import type {Before, Proposal} from '../proposal.ts';
import {Hex, Look, type Edit, type Effect, type Scenes, type Sound, type Transition} from '../schema.ts';
import {EFFECT_BELOW, isBasic, mergeMusic, placeSongs, putSong, sameSpot, songIn} from '../sound.ts';
import {FPS} from '../video/input.ts';
import type {SceneTry} from '../video/rows.ts';
import {isCrowded, timeOf, type spotsOf} from '../video/sound.ts';

/** AI는 바꿀 값만 답하고, 여기서 범위를 검사해 제안으로 바꾼다. 아무것도 저장하지 않는다 */

type Of = z.infer<typeof Answer>;
/** 요청한 때의 모습. 소리를 바꾸려면 구간의 차례와 올려 둔 음원, 효과음을 놓을 수 있는 때도 있어야 한다 */
export type Seen = Before & {edit: Pick<Edit, 'look' | 'music' | 'effects'>; sections: {id: string; name: string}[]; sounds: Sound[]; spots: ReturnType<typeof spotsOf>; /** 고른 대상이 구간이면 그 번호 */ section: string | null};
export const PLACES = ['tl', 'tc', 'tr', 'ml', 'mc', 'mr', 'bl', 'bc', 'br'] as const;
const same = (a: unknown, b: unknown) => JSON.stringify(a) === JSON.stringify(b);
const drop = <T extends object>(x: T) => Object.fromEntries(Object.entries(x).filter(([, v]) => v !== null)) as {[K in keyof T]?: NonNullable<T[K]>};
/** 색 번호는 큰 글자로 적는다 */
const tidy = (look: unknown): unknown => JSON.parse(JSON.stringify(look), (_, v: unknown) => (typeof v === 'string' && Hex.safeParse(v.toUpperCase()).success ? v.toUpperCase() : v));

/** AI가 답한 값을 영상 전체의 모양에 얹는다. 범위를 벗어나면 오류다 */
export function lookWith(old: Look, all: NonNullable<Of['all']>, side: Side): Look {
  const a = drop(all), {caption: c, transition} = old, seconds = (a.transition_seconds ?? null) as Transition['seconds'] | null, cut = (was: Transition, kind: Transition['kind'] | undefined): Transition => ({kind: kind ?? was.kind, seconds: seconds ?? was.seconds});
  return Look.parse(tidy({
    ...old, move: a.move ?? old.move, power: a.power === undefined ? old.power : a.power / 100, tone: a.tone ?? old.tone, grain: a.grain ?? old.grain, credit: a.credit ?? old.credit,
    transition: {scene: cut(transition.scene, a.scene_transition), section: cut(transition.section, a.section_transition)},
    caption: {
      ...c, place: a.place ? {...c.place, [side]: spotOf(PLACES.indexOf(a.place), side)} : c.place, font: a.font ?? c.font, size: a.size === undefined ? c.size : a.size / 100, color: a.color ?? c.color,
      outline: {color: a.outline_color ?? c.outline.color, size: a.outline_size === undefined ? c.outline.size : a.outline_size / 100},
      back: {...c.back, kind: a.back ?? c.back.kind, color: a.back_color ?? c.back.color, opacity: a.back_opacity === undefined ? c.back.opacity : a.back_opacity / 100, pad: a.back_pad ?? c.back.pad, round: a.back_round ?? c.back.round, side: a.line_side ?? c.back.side, line: a.line_color ?? c.back.line, thick: a.line_thick ?? c.back.thick},
      mark: {numbers: a.mark_numbers ?? c.mark.numbers, color: a.mark_color ?? c.mark.color},
    },
  }));
}

/** 답의 문제. 있으면 알려 주고 한 번 다시 시킨다 */
export function answerProblems(answer: Of, before: Seen): string[] {
  const ids = new Set(before.scenes.map((s) => s.id)), out: string[] = [];
  if (answer.all) try { lookWith(before.edit.look, answer.all, before.side); } catch { out.push('all의 값이 정한 범위를 벗어났다'); }
  if (answer.all?.back === 'image' && !before.edit.look.caption.back.file) out.push('넣어 둔 배경 이미지가 없어 back을 image로 바꿀 수 없다');
  for (const s of answer.scenes) {
    const wrong = s.ids.filter((id) => !ids.has(id)), away = s.ids.filter((id) => ids.has(id) && before.target && !before.target.has(id));
    if (wrong.length) out.push(`없는 장면 ${wrong.join(', ')}`);
    if (away.length) out.push(`고른 대상 밖의 장면 ${away.join(', ')}`);
    if (s.shift !== null && !(Math.abs(s.shift) <= 0.5)) out.push(`shift ${s.shift}는 -0.5~0.5가 아니다`);
  }
  const {music = null, effects = []} = answer.sound ?? {}, within = (n: number | null, [least, most]: readonly [number, number]) => n === null || (n >= least && n <= most);
  if (music) {
    const wrong = (music.sections ?? []).filter((x) => !before.sections.some((s) => s.id === x)), away = before.section ? (music.sections ?? []).filter((x) => x !== before.section) : [];
    if (wrong.length) out.push(`없는 구간 ${wrong.join(', ')}. 구간은 now.sections의 id로 적는다`);
    else if (away.length) out.push(`고른 대상 밖의 구간 ${away.join(', ')}`);
    if (music.song !== null && !before.sounds.some((s) => s.kind === 'music' && s.id === music.song)) out.push(`없는 음악 ${music.song}`);
    if (!within(music.below, LIMITS.below)) out.push(`음악의 below ${music.below}는 ${LIMITS.below.join('~')}가 아니다`);
  }
  for (const x of effects) {
    const wrong = x.ids.filter((id) => !ids.has(id)), away = x.ids.filter((id) => ids.has(id) && before.target && !before.target.has(id));
    if (wrong.length) out.push(`효과음을 넣을 장면 ${wrong.join(', ')}가 없다`);
    if (away.length) out.push(`고른 대상 밖의 장면 ${away.join(', ')}`);
    if (x.sound !== null && !isBasic(x.sound) && !before.sounds.some((s) => s.kind === 'effect' && s.id === x.sound)) out.push(`없는 효과음 ${x.sound}`);
    if (!within(x.below, LIMITS.effectBelow)) out.push(`효과음의 below ${x.below}는 ${LIMITS.effectBelow.join('~')}가 아니다`);
  }
  if (!answer.cannot && !answer.all && !answer.scenes.length && !music && !effects.length) out.push('바꿀 값도 없고 cannot에 까닭도 없다');
  return out;
}

/** 음악은 구간마다 켜고 끄고, 크기는 곡마다 하나다. 들어주지 못한 대목은 left에 적는다 */
function musicWith(ask: NonNullable<NonNullable<Of['sound']>['music']>, {edit: {music}, sections, sounds, section, target}: Seen, left: Set<string>): Proposal['music'] {
  if (target && !section) { left.add('음악은 구간마다 켜고 끕니다. 대상을 구간이나 영상 전체로 바꿔 다시 요청해 주세요.'); return []; }
  const all = sections.map((s) => s.id), where = section ? [section] : ask.sections ?? all, rows = new Map<string, Partial<Edit['music'][number]>>(), put = (list: Proposal['music']) => { for (const {id, row} of list) rows.set(id, {...rows.get(id), ...row}); }, playing = where.map((s) => songIn(music, s)?.id).filter((x) => x !== undefined);
  if (ask.on) {
    const have = sounds.filter((s) => s.kind === 'music'), id = ask.song ?? music[0]?.id ?? (have.length === 1 ? have[0]!.id : null);
    if (!id) { left.add(have.length ? '올려 둔 음악이 여러 곡입니다. 어느 곡을 넣을지 제목을 적어 다시 요청해 주세요.' : '올려 둔 음악이 없습니다. 소리 메뉴에서 음악 파일을 먼저 넣어 주세요.'); return []; }
    // 곡을 정하지 않고 켜 달라면 비어 있는 구간만 채운다
    put(putSong(music, all, id, where.filter((s) => ask.song || songIn(music, s) === null)));
    playing.push(id);
  } else if (ask.on === false) put(placeSongs(music, all, Object.fromEntries(where.filter((s) => !ask.song || songIn(music, s)?.id === ask.song).map((s) => [s, null]))));
  if (ask.below !== null || ask.duck !== null) {
    const next = mergeMusic(music, [...rows].map(([id, row]) => ({id, row}))).next, mine = [...new Set(ask.song ? [ask.song] : playing)].filter((id) => next.some((m) => m.id === id));
    if (!mine.length) left.add('크기를 바꿀 음악이 없습니다. 소리 메뉴에서 음악을 먼저 넣어 주세요.');
    for (const id of mine) {
      if (all.some((s) => !where.includes(s) && songIn(next, s)?.id === id)) { left.add('음악의 크기는 곡마다 하나라 구간마다 다르게 할 수 없습니다. 영상 전체에서 바꾸거나 그 구간에 다른 음악을 넣어 주세요.'); continue; }
      put([{id, row: {...(ask.below !== null && {below: ask.below}), ...(ask.duck !== null && {duck: ask.duck})}}]);
    }
  }
  return [...rows].flatMap(([id, row]) => { const old = music.find((m) => m.id === id); return old && same({...old, ...row}, old) ? [] : [{id, row}]; });
}
/** 효과음은 장면에 묶는다. 1분에 정한 개수를 넘는 것은 넣지 않는다 */
function effectsWith(asks: NonNullable<Of['sound']>['effects'], {edit: {effects}, spots, target}: Seen, left: Set<string>): Proposal['effects'] {
  let now = effects;
  for (const x of asks) for (const scene of x.ids) {
    if (target && !target.has(scene)) continue;
    if (x.sound === null) { now = now.filter((y) => y.scene !== scene || (x.at !== null && y.at !== x.at)); continue; }
    const at = x.at ?? 'start', old = now.find((y) => sameSpot(y, {scene, at}));
    if (at === 'reveal' && spots.get(scene)?.reveal == null) { left.add('나타나는 지점이나 형광 칠이 없는 장면에는 그때 나는 효과음을 넣지 않았습니다.'); continue; }
    const next: Effect = {scene, at, sound: x.sound as Effect['sound'], below: x.below ?? old?.below ?? EFFECT_BELOW}, times = [...now.filter((y) => y !== old), next].flatMap((y) => { const f = timeOf(spots, y); return f === null ? [] : [f / FPS]; });
    if (!old && isCrowded(times, LIMITS.perMinute)) { left.add(`효과음은 1분에 ${LIMITS.perMinute}개까지만 넣었습니다.`); continue; }
    now = [...now.filter((y) => y !== old), next];
  }
  return [...effects.filter((x) => !now.some((y) => sameSpot(x, y))).map(({scene, at}) => ({scene, at, row: null})), ...now.filter((x) => !effects.some((y) => same(x, y) || (sameSpot(x, y) && x.sound === y.sound && x.below === y.below))).map(({scene, at, sound, below}) => ({scene, at, row: {sound, below}}))];
}

export function proposalOf(answer: Of, before: Seen): Proposal {
  const {edit: {look: old}, scenes: rows, lines, side, target} = before, changes = new Map<string, SceneTry>(), own = new Set<string>(), gaps: Proposal['gaps'] = [], turns = turnsOf(lines), cut = resolve(rows, old, turns), /** 빠진 대목의 까닭 */ left = new Set<string>();
  const FIRST = '첫 장면은 앞 장면이 없어 전환과 바뀌는 시점을 정할 수 없습니다.';
  let look: Look | null = null, {cannot} = answer;
  /** changes에 쌓는다. 자막의 모양은 앞에서 바꾼 것 위에 얹는다 */
  const put = (id: string, change: Partial<SceneTry>) => changes.set(id, {...changes.get(id), ...change, id});
  const lookOf = (id: string) => { const c = changes.get(id); return c?.look !== undefined ? c.look : rows.find((s) => s.id === id)!.look; };
  const marksIn = (s: (typeof rows)[number], words: string[]) => words.map((w) => w.trim()).filter((w) => w && w.length <= LIMITS.mark && (s.caption.text ?? s.text).includes(w)).slice(0, LIMITS.marks);
  if (answer.all) {
    const next = lookWith(old, answer.all, side);
    if (target === null) {
      if (!same(next, old)) look = next;
      // 전체를 바꿔도 따로 정한 장면은 남는다. 함께 바꾸고 싶으면 고를 수 있게 제안에는 넣는다
      for (const s of rows) {
        if (answer.all.place && s.look?.place[side]) { own.add(s.id); put(s.id, {look: withLook(lookOf(s.id), {place: {[side]: null}})}); }
        if (answer.all.move && s.motion !== null) { own.add(s.id); put(s.id, {motion: null}); }
        if ((answer.all.scene_transition || answer.all.section_transition) && s.transition !== null) { own.add(s.id); put(s.id, {transition: null}); }
      }
    } else {
      // 구간이나 장면을 골랐으면 장면마다 정할 수 있는 것만 그 장면에 적는다
      // 따로 정한 전환은 지우고 본다. 그래야 부탁한 전환이 나온다
      const wanted = resolve(rows.map((s) => (target.has(s.id) ? {...s, transition: null} : s)), next, turns), {scene_transition, section_transition, transition_seconds} = answer.all, cuts = Boolean(scene_transition || section_transition || transition_seconds);
      if (section_transition && !scene_transition && !rows.some((s, i) => i && target.has(s.id) && turns.has(s.line_id) && rows[i - 1]!.line_id !== s.line_id)) left.add('고른 대상에는 구간이 바뀌는 장면이 없어 구간의 전환은 넣지 않았습니다.');
      rows.forEach((s, i) => {
        if (!target.has(s.id)) return;
        if (answer.all!.place) { if (hasOwn(s, 'place', side)) own.add(s.id); put(s.id, {look: withLook(lookOf(s.id), {place: {[side]: next.caption.place[side]}})}); }
        if (answer.all!.move) { if (hasOwn(s, 'motion', side)) own.add(s.id); put(s.id, {motion: next.move}); }
        if (cuts && !i) left.add(FIRST);
        if (cuts && i && !same(cut[i]!.transition, wanted[i]!.transition)) { if (hasOwn(s, 'transition', side)) own.add(s.id); put(s.id, {transition: wanted[i]!.transition}); }
      });
      const {place: _, move: __, scene_transition: ___, section_transition: ____, transition_seconds: _____, ...rest} = answer.all;
      if (Object.values(rest).some((v) => v !== null)) cannot ??= '글자의 모양, 배경, 색감은 장면마다 다르게 할 수 없습니다. 대상을 영상 전체로 바꿔 다시 요청해 주세요.';
    }
  }
  for (const a of answer.scenes) for (const id of a.ids) {
    const i = rows.findIndex((s) => s.id === id), s = rows[i];
    if (!s || (target && !target.has(id))) continue;
    if (a.place) { if (hasOwn(s, 'place', side)) own.add(id); put(id, {look: withLook(lookOf(id), {place: {[side]: spotOf(PLACES.indexOf(a.place), side)}})}); }
    if (a.hide !== null && a.hide !== (s.look?.hidden ?? false)) { if (s.look?.hidden) own.add(id); put(id, {look: withLook(lookOf(id), {hidden: a.hide})}); }
    if (a.marks) { if (s.look?.marks.length) own.add(id); put(id, {look: withLook(lookOf(id), {marks: marksIn(s, a.marks)})}); }
    if (a.move) { if (hasOwn(s, 'motion', side)) own.add(id); put(id, {motion: a.move}); }
    if (!i && (a.transition || a.transition_seconds || a.shift)) left.add(FIRST);
    if ((a.transition || a.transition_seconds) && i) { if (hasOwn(s, 'transition', side)) own.add(id); const was = cut[i]!.transition; put(id, {transition: {kind: a.transition ?? was.kind, seconds: a.transition_seconds ?? was.seconds}}); }
    if (a.shift !== null && i) { if (s.shift !== 0) own.add(id); put(id, {shift: Math.min(0.5, Math.max(-0.5, a.shift))}); }
    const line = lines.find((l) => l.id === s.line_id), last = rows.findLast((x) => x.line_id === s.line_id)!;
    if (a.gap !== null && line && line === lines.at(-1)) left.add('마지막 문장 뒤에는 간격이 없습니다.');
    if (a.gap !== null && line && line !== lines.at(-1)) { if (line.gap !== null) own.add(last.id); const at = gaps.findIndex((g) => g.id === line.id), g = {id: line.id, gap: a.gap, scene: last.id}; if (at < 0) gaps.push(g); else gaps[at] = g; }
  }
  const music = answer.sound?.music ? musicWith(answer.sound.music, before, left) : [], effects = effectsWith(answer.sound?.effects ?? [], before, left);
  cannot = [cannot, ...left].filter(Boolean).join(' ') || null;
  return {look, scenes: [...changes.values()], gaps, music, effects, own: [...own], say: answer.say, cannot};
}
