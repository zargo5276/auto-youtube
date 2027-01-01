import type {EditPatches} from '../schema.ts';

/** 되돌리기 목록을 다루는 계산. 화면 없이 시험한다 */

const isEdit = (x: object): x is {edit: EditPatches} => 'edit' in x;
/** 지운 음원을 다시 부르는 것을 되돌리기 목록에서 뺀다. 함께 바꾼 다른 것은 남기고, 남는 것이 없으면 그 단계를 없앤다 */
export function withoutSound<S extends {back: object; next: object}>(steps: S[], sound: string): S[] {
  return steps.flatMap((step): S[] => {
    const {back, next} = step;
    if (!isEdit(back) || !isEdit(next)) return [step];
    const spots = [...(back.edit.effects ?? []), ...(next.edit.effects ?? [])].filter((x) => x.row?.sound === sound), of = ({edit: {music, effects, ...rest}}: {edit: EditPatches}) => {
      const songs = music?.filter((m) => m.id !== sound), hits = effects?.filter((x) => !spots.some((s) => s.scene === x.scene && s.at === x.at));
      return {edit: {...rest, ...(songs?.length && {music: songs}), ...(hits?.length && {effects: hits})}};
    }, [b, n] = [of(back), of(next)];
    return Object.keys(b.edit).length || Object.keys(n.edit).length ? [{...step, back: b, next: n}] : [];
  });
}
