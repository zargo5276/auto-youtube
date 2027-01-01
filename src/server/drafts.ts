import type {z} from 'zod';
import type {TemplateOptions} from '../ai/forms.ts';
import {message} from '../ai/message.ts';
import {APART, apart, FIRST_SHAPE, isHard, readable, type Option, type Shape} from '../draft.ts';
import {LIMITS, lookDiff, spotAt, spotOf, SPOTS} from '../look.ts';
import type {Spot} from '../schema.ts';
import {ask} from './connect/ask.ts';
import {AppError} from './files.ts';
import {lookWith, PLACES} from './proposal.ts';
import {twice} from './story.ts';

/** 말로 요청한 템플릿의 후보. 아무것도 저장하지 않는다 */

type Answer = z.infer<typeof TemplateOptions>;
export type Words = {request: string; /** 고치고 있는 후보. 없으면 새 후보 셋이다 */ now?: Shape; /** 앞에서 보여 준 후보 */ before?: Shape[]};
export type Made = {options: (Option & {/** 읽기 쉽게 하려고 프로그램이 색이나 진하기를 고쳤다 */ fixed: boolean})[]; cannot: string | null; /** 서로 다른 후보를 모자라게 받았다 */ few: boolean};
const COUNT = 3;

/** 자막의 자리. 직접 옮긴 자리는 9곳 가운데 가장 가까운 곳으로 보인다 */
const placeOf = ({x, y}: Spot) => PLACES[SPOTS.map((_, i) => { const s = spotOf(i, 'landscape'); return Math.hypot(s.x - x, s.y - y); }).reduce((best, d, i, all) => (d < all[best]! ? i : best), 0)]!;
/** AI가 적은 값을 모양으로. 새 후보는 가로와 세로에 같은 자리를 쓴다. 범위를 벗어나면 null이다 */
function shapeOf({all: said, pace}: Answer['options'][number], base: Shape, fresh: boolean): Shape | null {
  const [low, high] = LIMITS.pace, was: Record<string, unknown> = valuesOf(base).all;
  if (said.back === 'image' || !(pace >= low && pace <= high)) return null;
  // 고칠 때는 AI가 바꾼 칸만 얹는다. 가로와 세로를 따로 정한 자리나 전환마다 다른 길이는 한 칸으로 보여서, 그대로 옮겨 적은 답을 얹으면 하나로 합쳐진다
  const all = fresh ? said : (Object.fromEntries(Object.entries(said).map(([k, v]) => [k, v === was[k] ? null : v])) as typeof said);
  try { return {look: lookWith(lookWith(base.look, all, 'landscape'), all, 'portrait'), pace: Math.round(pace * 10) / 10}; } catch { return null; }
}
/** AI에게 보이는 값. 답의 칸과 같은 이름이다 */
function valuesOf({look: {caption: c, transition: t, ...look}, pace}: Shape) {
  const {back: b} = c;
  return {all: {
    place: placeOf(c.place.landscape), font: c.font, size: Math.round(c.size * 100), color: c.color, outline_color: c.outline.color, outline_size: Math.round(c.outline.size * 100),
    back: b.kind, back_color: b.color, back_opacity: Math.round(b.opacity * 100), back_pad: b.pad, back_round: b.round, line_side: b.side, line_color: b.line, line_thick: b.thick, mark_numbers: c.mark.numbers, mark_color: c.mark.color,
    move: look.move, power: Math.round(look.power * 100), scene_transition: t.scene.kind, section_transition: t.section.kind, transition_seconds: t.section.seconds, tone: look.tone, grain: look.grain, credit: look.credit,
  }, pace};
}

export async function templateWords({request, now, before = []}: Words): Promise<Made> {
  const count = now ? 1 : COUNT, base = now ?? FIRST_SHAPE, shapes = (a: Answer) => a.options.slice(0, count).map((o) => shapeOf(o, base, !now));
  const problems = (a: Answer) => {
    const all = shapes(a), out: string[] = [];
    if (a.options.length < count) out.push(`후보가 ${a.options.length}개다. ${count}개를 낸다`);
    all.forEach((s, i) => { if (!s) out.push(`${i + 1}번 후보의 값이 정한 범위를 벗어났다`); else if (isHard(s.look)) out.push(`${i + 1}번 후보는 글자색이나 강조색이 바로 뒤의 색과 비슷하거나 배경이 옅어 읽기 어렵다`); });
    if (!now) all.forEach((s, i) => { all.slice(0, i).forEach((x, j) => { if (s && x && apart(s, x) < APART) out.push(`${j + 1}번과 ${i + 1}번 후보가 비슷하다. 자막의 자리나 배경을 다르게 하고, 다른 칸도 둘 이상 다르게 한다`); }); if (s && before.some((x) => apart(s, x) === 0)) out.push(`${i + 1}번 후보가 before의 것과 비슷하다`); });
    return out;
  };
  const {answer, failed} = await twice((note) => ask('template', message({request, count, now: now && valuesOf(now), before: now ? undefined : before.length ? before.map(valuesOf) : undefined}, {}, `템플릿 후보를 ${count}개 만든다.${note}`), {project: null}), problems);
  const options: Made['options'] = [];
  for (const [i, s] of shapes(answer).entries()) {
    if (!s) continue;
    // 두 번 시켜도 읽기 어려우면 프로그램이 맞춘다
    const fixed = isHard(s.look), shape = fixed ? {...s, look: readable(s.look)} : s, {name, why} = answer.options[i]!;
    if (now || options.every((o) => apart(o, shape) >= APART)) options.push({...shape, name: name.trim().slice(0, LIMITS.name) || `후보 ${i + 1}`, why: why.trim().slice(0, 200), fixed});
  }
  if (!options.length) throw failed ?? new AppError('broken', '쓸 수 있는 후보를 받지 못했습니다', '요청을 조금 바꿔 다시 적어 주세요.');
  // 자리를 옮겨 달라고 하면 둘 다 옮긴다. 세로를 따로 정해 두었으면 그것도 바뀌었다고 알린다
  const was = now?.look.caption.place, is = options[0]!.look.caption.place, at = was && spotAt(was.landscape, 'landscape'), moved = was && (at! < 0 || at !== spotAt(was.portrait, 'portrait')) && (was.portrait.x !== is.portrait.x || was.portrait.y !== is.portrait.y);
  const same = now && options[0]!.pace === now.pace && !Object.keys(lookDiff(now.look, options[0]!.look)).length && !answer.cannot?.trim();
  return {options, cannot: [answer.cannot?.trim(), moved && '따로 정해 둔 세로의 자막 위치도 같은 자리로 옮겼습니다.', same && '바뀐 값이 없습니다. 다르게 적거나 오른쪽의 세부 설정에서 직접 고쳐 주세요.'].filter(Boolean).join(' ') || null, few: options.length < count};
}
