import type {ReactNode} from 'react';
import {isHard, readable, type Shape} from '../../draft.ts';
import {BACKS, hardToRead, LIMITS, MOVES, PALETTE, spotAt, spotName, spotOf, SPOTS, TONES, TRANSITIONS, type Side} from '../../look.ts';
import type {Look, Transition} from '../../schema.ts';
import {FONTS} from '../../video/template.ts';
import {Button, cx, Segmented, ui} from '../ui.tsx';
import css from './Edit.module.css';
import {Colors, Line, percents, Range, Section, Toggle, Warn} from './editing.tsx';

type Back = Look['caption']['back'];
const optionsOf = <T extends string>(names: Record<T, string>) => (Object.entries(names) as [T, string][]).map(([value, text]) => ({value, text}));
const {image: _, ...PLAIN} = BACKS;

/** 저장하기 전의 템플릿을 고치는 칸. 영상이 없어도 쓴다. 로고와 배경 이미지는 영상의 편집 단계에서 넣는다 */
export function TemplateFields({shape, side, onChange, children}: {shape: Shape; side: Side; onChange: (next: Shape) => void; children?: ReactNode}) {
  const {look, pace} = shape, c = look.caption, b = c.back, {scene, section} = look.transition, spot = c.place[side], hard = hardToRead(look) ?? (isHard(look) ? '강조색이 바로 뒤의 색과 비슷해 읽기 어렵습니다' : null);
  const set = (change: Partial<Look>) => onChange({...shape, look: {...look, ...change}}), caption = (change: Partial<Look['caption']>) => set({caption: {...c, ...change}}), back = (change: Partial<Back>) => caption({back: {...b, ...change}}), both = <T,>(of: (value: T) => void) => ({onShow: of, onSet: of});
  const cut = (at: 'scene' | 'section', kind: Transition['kind']) => set({transition: {...look.transition, [at]: {...look.transition[at], kind}}});
  return (
    <>
      {children}
      <Section title="자막 위치">
        <div className={css.place}>
          <div className={cx(css.nine, side === 'portrait' && css.upright)} role="group" aria-label="자막 위치">{SPOTS.map((name, i) => <button key={name} type="button" aria-pressed={spotAt(spot, side) === i} aria-label={name} title={name} onClick={() => caption({place: {...c.place, [side]: spotOf(i, side)}})}><i /></button>)}</div>
          <div><b>{spotName(spot, side)}</b><p className={ui.s}>{side === 'landscape' ? '가로' : '세로'} 영상의 위치입니다. 가운데 위의 버튼으로 방향을 바꿉니다.</p></div>
        </div>
      </Section>
      <Section title="자막 모양">
        <Line name="배경"><select className={ui.input} aria-label="자막 배경" value={b.kind} onChange={(x) => back({kind: x.target.value as Back['kind']})}>{Object.entries(PLAIN).map(([id, name]) => <option key={id} value={id}>{name}</option>)}</select></Line>
        {(b.kind === 'band' || b.kind === 'box') && <><Colors name="배경색" value={b.color} options={PALETTE.dark} {...both((color: string) => back({color}))} /><Range name="진하기" value={Math.round(b.opacity * 100)} {...percents(LIMITS.opacity)} {...both((n: number) => back({opacity: n / 100}))} /></>}
        {b.kind === 'line' && <><Line name="선 위치"><Segmented label="선 위치" value={b.side} options={[{value: 'under', text: '글 아래'}, {value: 'left', text: '글 왼쪽'}]} onChange={(to) => back({side: to})} /></Line><Colors name="선 색" value={b.line} options={PALETTE.line} {...both((line: string) => back({line}))} /></>}
        <Colors name="글자색" value={c.color} options={PALETTE.color} {...both((color: string) => caption({color}))} />
        {(b.kind === 'none' || b.kind === 'line') && <><Colors name="윤곽선 색" value={c.outline.color} options={PALETTE.dark} {...both((color: string) => caption({outline: {...c.outline, color}}))} /><Range name="윤곽선 두께" value={Math.round(c.outline.size * 100)} {...percents(LIMITS.outline)} {...both((n: number) => caption({outline: {...c.outline, size: n / 100}}))} /></>}
        <Range name="크기" value={Math.round(c.size * 100)} {...percents(LIMITS.size)} {...both((n: number) => caption({size: n / 100}))} />
        <Line name="글꼴"><select className={ui.input} aria-label="글꼴" value={c.font} onChange={(x) => caption({font: x.target.value as typeof c.font})}>{Object.entries(FONTS).map(([id, f]) => <option key={id} value={id}>{f.name}</option>)}</select></Line>
        <Toggle name="숫자와 횟수를 자동으로 강조" on={c.mark.numbers} onChange={(numbers) => caption({mark: {...c.mark, numbers}})} />
        {c.mark.numbers && <Colors name="강조색" value={c.mark.color} options={PALETTE.mark} {...both((color: string) => caption({mark: {...c.mark, color}}))} />}
        {hard && <Warn>{hard}{isHard(look) && <span className={css.buttons}><Button size="small" onClick={() => set(readable(look))}>읽기 쉽게 바꾸기</Button></span>}</Warn>}
      </Section>
      <Section title="화면">
        <Line name="움직임"><select className={ui.input} aria-label="화면 움직임" value={look.move} onChange={(x) => set({move: x.target.value as Look['move']})}>{Object.entries(MOVES).map(([id, name]) => <option key={id} value={id}>{name}</option>)}</select></Line>
        {look.move !== 'none' && <Range name="움직임 세기" value={Math.round(look.power * 100)} {...percents(LIMITS.power)} {...both((n: number) => set({power: n / 100}))} />}
        <Line name="보통 전환"><Segmented label="보통 장면의 전환" value={scene.kind} options={optionsOf(TRANSITIONS)} onChange={(kind) => cut('scene', kind)} /></Line>
        <Line name="구간 전환"><Segmented label="구간이 바뀔 때의 전환" value={section.kind} options={optionsOf(TRANSITIONS)} onChange={(kind) => cut('section', kind)} /></Line>
        <Range name="장면 길이" value={pace} min={LIMITS.pace[0]} max={LIMITS.pace[1]} step={0.1} unit="초" {...both((n: number) => onChange({...shape, pace: n}))} />
      </Section>
      <Section title="색감과 질감">
        <Line name="색감"><select className={ui.input} aria-label="색감" value={look.tone} onChange={(x) => set({tone: x.target.value as Look['tone']})}>{Object.entries(TONES).map(([id, name]) => <option key={id} value={id}>{name}</option>)}</select></Line>
        <Toggle name="필름 질감" on={look.grain} onChange={(grain) => set({grain})} />
        <Toggle name="화면에 출처 표시" on={look.credit} onChange={(credit) => set({credit})} />
      </Section>
    </>
  );
}
