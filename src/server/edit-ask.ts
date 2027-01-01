import {message} from '../ai/message.ts';
import {LIMITS, spotAt, type Side} from '../look.ts';
import type {Proposal} from '../proposal.ts';
import {EFFECT_BELOW, EFFECT_IDS, effectName, songIn} from '../sound.ts';
import {timelineWith} from '../video/rows.ts';
import {hintsOf, spotsOf} from '../video/sound.ts';
import {ask} from './connect/ask.ts';
import {AppError, readProject} from './files.ts';
import {answerProblems, proposalOf, type Seen} from './proposal.ts';
import {twice} from './story.ts';
import {partsOf, viewOf} from './view.ts';

export type Target = {section: string} | {scene: string} | null;

/** 편집 요청을 값으로 옮긴 제안. 아무것도 저장하지 않는다 */
export async function askEdit(id: string, text: string, target: Target, /** 보고 있는 화면 방향. 안내하는 전후와 같은 방향의 자막만 옮긴다 */ side: Side): Promise<Proposal> {
  const project = readProject(id), parts = partsOf(project), {script, media, edit} = parts, {look} = edit, {sounds} = parts.sounds, view = viewOf(parts), {board} = view, sectionOf = new Map(script.lines.map((l) => [l.id, l.section_id]));
  // 대사가 바뀌어 다시 나눠야 하는 장면은 고칠 값이 없다
  const scenes = board.flatMap((b) => { const s = b.old ? undefined : parts.scenes.scenes.find((x) => x.id === b.id); return s ? [s] : []; }), inside = target && new Set(scenes.filter((s) => ('scene' in target ? s.id === target.scene : sectionOf.get(s.line_id) === target.section)).map((s) => s.id));
  if (!scenes.length || inside?.size === 0) throw new AppError('not_found', '고른 대상에 장면이 없습니다', '대상을 다시 골라 주세요.');
  const {timeline} = timelineWith({...parts, sounds, view}), spots = spotsOf({timeline, media}), sections = script.sections.filter((s) => script.lines.some((l) => l.section_id === s.id)).map(({id, name}) => ({id, name}));
  const before: Seen = {edit, scenes, lines: script.lines, side, target: inside, sections, sounds, spots, section: target && 'section' in target ? target.section : null}, {caption: c} = look, place = (spot: {x: number; y: number}) => ['tl', 'tc', 'tr', 'ml', 'mc', 'mr', 'bl', 'bc', 'br'][spotAt(spot, side)] ?? '직접 옮긴 자리';
  const now = {
    place: place(c.place[side]), font: c.font, size: Math.round(c.size * 100), color: c.color, outline_color: c.outline.color, outline_size: Math.round(c.outline.size * 100), back: c.back.kind, back_color: c.back.color, back_opacity: Math.round(c.back.opacity * 100), back_pad: c.back.pad, back_round: c.back.round, line_side: c.back.side, line_color: c.back.line, line_thick: c.back.thick, has_back_image: c.back.file !== null,
    mark_numbers: c.mark.numbers, mark_color: c.mark.color, move: look.move, power: Math.round(look.power * 100), scene_transition: look.transition.scene, section_transition: look.transition.section, tone: look.tone, grain: look.grain, credit: look.credit, gap: project.voice.gap,
    sections: sections.map((s) => ({...s, song: songIn(edit.music, s.id)?.id ?? null})), songs: sounds.filter((s) => s.kind === 'music').map((s) => { const m = edit.music.find((x) => x.id === s.id); return {id: s.id, title: s.title, ...(m ? {below: m.below, duck: m.duck} : {used: false})}; }),
    sound_limits: {below: LIMITS.below, effect_below: LIMITS.effectBelow, effect_usual: EFFECT_BELOW, effects_per_minute: LIMITS.perMinute},
    effect_sounds: [...EFFECT_IDS, ...sounds.filter((s) => s.kind === 'effect').map((s) => s.id)].map((id) => ({id, name: effectName(sounds, id)})), effect_hints: hintsOf({timeline, media, script}, LIMITS.perMinute).map(({scene, at, sound}) => ({scene, at, sound})),
  };
  const rows = scenes.map((s) => {
    const m = media.media.find((x) => x.id === s.pick), own = {...(s.look?.place[side] && {place: place(s.look.place[side])}), ...(s.look?.hidden && {hide: true}), ...(s.look?.marks.length && {marks: s.look.marks}), ...(s.motion !== null && {move: s.motion}), ...(s.transition && {transition: s.transition}), ...(s.shift !== 0 && {shift: s.shift})};
    const heard = edit.effects.filter((x) => x.scene === s.id).map(({sound, at, below}) => ({sound, at, below}));
    return {id: s.id, section: script.sections.find((x) => x.id === sectionOf.get(s.line_id))?.name, text: (s.caption.text ?? s.text).trim(), kind: m?.kind ?? null, ...(Object.keys(own).length && {own}), ...(heard.length && {effects: heard}), ...(spots.get(s.id)?.reveal != null && {can_reveal: true}), ...(inside && {in_target: inside.has(s.id)})};
  });
  const named = target === null ? '영상 전체' : 'scene' in target ? `장면 ${target.scene}` : `구간 "${script.sections.find((s) => s.id === target.section)?.name ?? ''}"`;
  const {answer, problems, failed} = await twice((note) => ask('edit', message({target: named, now, scenes: rows, request: text}, {}, `부탁을 값으로 옮긴다.${note}`), {project: id}), (a) => answerProblems(a, before));
  if (problems.length) { console.error(`편집 요청의 답을 쓰지 못했다: ${problems.join(' / ')}`); throw failed ?? new AppError('broken', 'AI의 답이 정한 범위를 벗어나 쓰지 않았습니다', '바뀐 것은 없습니다. 요청을 조금 바꿔 다시 적어 주세요.'); }
  return proposalOf(answer, before);
}
