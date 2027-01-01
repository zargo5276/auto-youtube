import {resolve, turnsOf, withLook, type Side} from './look.ts';
import type {Edit, EditPatches, Look, Scenes, Script} from './schema.ts';
import type {SceneTry} from './video/rows.ts';

/** AI에게 한 편집 요청의 제안. 아직 저장하지 않은 값이다. 고른 장면만 적용할 때 나머지 장면을 지금 모습으로 묶어 두는 일을 여기서 한다 */

export type Proposal = {
  look: Look | null; scenes: SceneTry[]; gaps: {id: string; gap: number; /** 문장의 마지막 장면 */ scene: string}[];
  /** 음악은 구간과 곡마다, 효과음은 장면마다 바뀐다 */ music: NonNullable<EditPatches['music']>; effects: NonNullable<EditPatches['effects']>;
  /** 이용자가 직접 정한 값을 바꾸는 장면. 처음에는 고르지 않는다 */ own: string[];
  say: string; /** 들어줄 수 없는 대목과 까닭 */ cannot: string | null;
};
export type Before = {edit: Pick<Edit, 'look'>; scenes: Scenes['scenes']; lines: Script['lines']; side: Side; /** null이면 영상 전체 */ target: Set<string> | null};

const same = (a: unknown, b: unknown) => JSON.stringify(a) === JSON.stringify(b);
/** 자리, 움직임, 전환은 장면마다 고를 수 있다. 글자의 모양과 색감은 영상 전체에 함께 걸린다 */
const loose = (next: Look, old: Look): Look => ({...next, move: old.move, transition: old.transition, caption: {...next.caption, place: old.caption.place}});
export const isShape = (p: Pick<Proposal, 'look'>, old: Look) => p.look !== null && !same(loose(p.look, old), old);
/** 장면을 골라 나눠 적용할 수 없다 */
export const isWhole = (p: Pick<Proposal, 'look' | 'music'>, old: Look) => isShape(p, old) || p.music.length > 0;

/** 고르지 않은 장면(off)은 지금 모습 그대로 두고 적용할 값을 만든다 */
export function pickedOf(p: Proposal, off: Set<string>, {edit: {look: old}, scenes: rows, lines, side}: Omit<Before, 'target'>) {
  const scenes = new Map(p.scenes.filter((s) => !off.has(s.id)).map((s) => [s.id, s])), {look} = p;
  if (look) {
    const was = resolve(rows, old, turnsOf(lines)), next = resolve(rows, look, turnsOf(lines));
    rows.forEach((s, i) => {
      if (!off.has(s.id)) return;
      const keep: SceneTry = {id: s.id};
      if (!s.look?.place[side] && !same(look.caption.place[side], old.caption.place[side])) keep.look = withLook(s.look, {place: {[side]: old.caption.place[side]}});
      if (s.motion === null && look.move !== old.move) keep.motion = old.move;
      if (s.transition === null && !same(was[i]!.transition, next[i]!.transition)) keep.transition = was[i]!.transition;
      if (Object.keys(keep).length > 1) scenes.set(s.id, keep);
    });
  }
  const effects = p.effects.filter((x) => !off.has(x.scene));
  return {...(look && {look}), ...(p.music.length && {music: p.music}), ...(effects.length && {effects}), scenes: [...scenes.values()], gaps: p.gaps.filter((g) => !off.has(g.scene)).map(({id, gap}) => ({id, gap}))};
}
