import {MOVES, resolve, shownBack, sideOf, spotName, TONES, TRANSITIONS, turnsOf, BACKS, type Side} from '../look.ts';
import type {Edit, EditPatches, Look, Media, Project, Scenes, Script, Sound} from '../schema.ts';
import {effectSay, mergeEffects, mergeMusic, songIn} from '../sound.ts';
import {FPS} from './input.ts';
import {piecesOf} from './mark.ts';
import {channelOf, FONTS} from './template.ts';
import {buildTimeline, runsOf, type RowIn} from './timeline.ts';

/** 저장한 것 위에 아직 저장하지 않은 값을 얹어 본다. 화면의 미리보기, AI 요청의 전후 비교, 검사가 같은 계산을 쓴다 */

export type SceneTry = {id: string} & Partial<Pick<Scenes['scenes'][number], 'motion' | 'transition' | 'look' | 'shift' | 'pick' | 'insert' | 'focus' | 'mark' | 'start' | 'caption'>>;
export type Try = {look?: Look; scenes?: SceneTry[]; gaps?: {id: string; gap: number | null}[]; side?: Side; /** 장면마다 따로 정한 모양을 뺀다 */ plain?: boolean} & /** 음악과 효과음은 바뀐 것만 */ EditPatches;
export type Whole = {
  project: Project; script: Script; scenes: Scenes; edit: Edit; media: Media; /** 올린 음악과 효과음 */ sounds?: Sound[];
  view: {board: {id: string; line_id: string; text: string; old: boolean}[]; lines: {id: string; start: number; seconds: number}[]; total: number};
};

/** 간격을 바꾸면 뒤 문장이 모두 밀린다 */
function linesWith({view, script}: Pick<Whole, 'view' | 'script'>, normal: number, gaps: Try['gaps']) {
  if (!gaps?.length) return {lines: view.lines, total: view.total};
  let at = 0;
  const lines = view.lines.map((l, i) => {
    const start = at, next = view.lines[i + 1], given = gaps.find((g) => g.id === l.id), gap = given ? given.gap ?? normal : next ? next.start - l.start - l.seconds : 0;
    at += l.seconds + (next ? gap : 0);
    return {...l, start};
  });
  return {lines, total: script.lines.length ? at : view.total};
}

export function timelineWith(data: Whole, change: Try = {}) {
  const {view, script, scenes, edit, project} = data, look = change.look ?? edit.look, saved = new Map(scenes.scenes.map((s) => [s.id, s])), text = new Map(script.lines.map((l) => [l.id, l.text])), {lines, total} = linesWith(data, project.voice.gap, change.gaps);
  const rows = view.board.map(({id, line_id, text: said, old}): RowIn => {
    const own = old ? undefined : saved.get(id);
    return {
      line_id, text: said, pick: null, look: null, motion: own ? null : 'none', transition: own ? null : {kind: 'cut', seconds: 0.5}, shift: 0, start: 0, focus: null, insert: null, caption: {text: null, split: null, breaks: [null, null]}, ...own,
      ...(change.plain && {motion: own ? null : 'none', transition: own ? null : {kind: 'cut', seconds: 0.5}, look: null}), ...change.scenes?.find((s) => s.id === id), id,
    };
  });
  return {look, rows, lines, total, /** 바꾼 뒤의 음악과 효과음 */ heard: {music: mergeMusic(edit.music, change.music).next, effects: mergeEffects(edit.effects, change.effects).next}, timeline: buildTimeline(lines.map(({id, start, seconds}) => ({id, text: text.get(id) ?? '', start, seconds})), total, resolve(rows, look, turnsOf(script.lines)))};
}

export const shiftText = (shift: number) => (Math.abs(shift) < 0.005 ? '대사와 동시에' : `대사보다 ${Math.abs(shift).toFixed(2).replace(/0$/, '')}초 ${shift < 0 ? '먼저' : '늦게'}`);
const percent = (n: number) => `${Math.round(n * 100)}%`;
function backText(back: Look['caption']['back']) {
  const b = shownBack(back), more = [b.kind === 'line' ? (b.side === 'left' ? '글 왼쪽' : '글 아래') : null, b.color ?? b.line, b.opacity === undefined ? null : percent(b.opacity), b.pad === undefined ? null : `여백 ${b.pad}px`, b.round === undefined ? null : `모서리 ${b.round}px`, b.thick === undefined ? null : `두께 ${b.thick}px`, b.fit === 'stretch' ? '통째로 늘림' : null];
  return [BACKS[b.kind], ...more].filter((x) => x !== null).join(', ');
}

/**
 * 장면마다 화면에 실제로 보이는 모양을 이름과 글로 적는다. 두 상태의 이것을 견주어 달라진 장면을 세고, 그 글을 그대로 화면에 보인다.
 * 보이지 않는 것(상자 자막의 윤곽선, 짧아서 넣지 못한 전환)은 적지 않는다. 그래야 AI의 말이 아니라 달라진 화면으로 센다
 */
export function signsOf(data: Whole, change: Try = {}): Map<string, Record<string, string>> {
  const {look, rows, timeline, lines, heard} = timelineWith(data, change), sounds = data.sounds ?? [], sectionOf = new Map(data.script.lines.map((l) => [l.id, l.section_id])), side = change.side ?? sideOf(data.project), {caption} = channelOf(look, side), c = look.caption, media = new Map(data.media.media.map((m) => [m.id, m])), heads = new Set(runsOf(timeline.scenes).map((r) => r.id));
  return new Map(timeline.scenes.map((s, i) => {
    const row = rows[i]!, m = media.get(s.pick ?? ''), photo = Boolean(m && !m.drawn), next = rows[i + 1], at = lines.findIndex((l) => l.id === row.line_id), after = lines[at + 1], sign: Record<string, string> = {};
    if (s.look?.hidden) sign.자막 = '숨김';
    else {
      const words = piecesOf((s.caption.text ?? s.text).trim(), c.mark.numbers, s.look?.marks ?? []).filter((p) => p.on).map((p) => p.text);
      Object.assign(sign, {
        자막: '보임', '자막 위치': spotName(s.look?.place[side] ?? c.place[side], side), '자막 자리': JSON.stringify(s.look?.place[side] ?? c.place[side]), 글꼴: FONTS[c.font].name, '자막 크기': percent(c.size), 글자색: c.color, 윤곽선: caption.outline ? `${c.outline.color}, ${percent(c.outline.size)}` : '없음', '자막 배경': backText(c.back),
        강조: words.length ? `“${words.join(', ')}” ${c.mark.color}` : '없음',
      });
    }
    if (photo && m!.kind === 'photo' && heads.has(s.id)) sign['화면 움직임'] = s.motion === 'none' || look.power === 0 || s.mark ? MOVES.none : `${MOVES[s.motion]}, 세기 ${percent(look.power)}`;
    if (photo) sign.색감 = TONES[look.tone];
    if (i) { sign.전환 = s.enter ? `${TRANSITIONS[s.enter.kind]}, ${(s.enter.frames / FPS).toFixed(1)}초` : TRANSITIONS.cut; sign['바뀌는 시점'] = shiftText((s.from - s.said.from) / FPS); }
    if (after && next?.line_id !== row.line_id) sign['대사 뒤 간격'] = `${(after.start - lines[at]!.start - lines[at]!.seconds).toFixed(2).replace(/0$/, '')}초`;
    sign['필름 질감'] = look.grain ? '켬' : '끔';
    if (m?.credit && !m.ai) sign['출처 표시'] = look.credit ? '켬' : '끔';
    const song = songIn(heard.music, sectionOf.get(row.line_id) ?? ''), title = song && sounds.find((x) => x.id === song.id)?.title, hits = heard.effects.filter((x) => x.scene === s.id);
    if (song && title) sign['배경 음악'] = `“${title}”, 말보다 ${song.below}dB 낮게, 말이 없을 때 키우기 ${song.duck ? '켬' : '끔'}`;
    if (hits.length) sign.효과음 = hits.map((x) => `${effectSay(sounds, x.sound)}, ${x.at === 'start' ? '장면이 시작할 때' : '나타날 때'}`).join(' / ');
    return [s.id, sign];
  }));
}
/** 두 상태에서 달라진 장면과, 무엇이 어떻게 달라졌는지 */
export function changesOf(before: Map<string, Record<string, string>>, after: Map<string, Record<string, string>>) {
  return [...after].flatMap(([id, now]) => {
    const was = before.get(id) ?? {}, all = [...new Set([...Object.keys(was), ...Object.keys(now)])].filter((k) => was[k] !== now[k]);
    // 이름이 같은 자리 안에서 조금 옮긴 것도 달라진 것이다. 숨긴 자막의 모양은 말하지 않는다
    const shown = all.filter((k) => k !== '자막 자리').filter((k) => k === '자막' || !all.includes('자막') || !/^(자막|글꼴|글자색|윤곽선|강조)/.test(k));
    return all.length ? [{id, parts: (shown.length ? shown : ['자막 위치']).map((name) => ({name, from: was[name] ?? '없음', to: now[name] ?? '없음'}))}] : [];
  });
}
