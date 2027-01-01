import {useEffect, useRef, useState, type ReactNode, type RefObject} from 'react';
import {hasOwn, withLook, type Own, type Side} from '../../look.ts';
import type {EditPatches, Look} from '../../schema.ts';
import type {FilmProps} from '../../video/Film.tsx';
import type {SceneTry, Try} from '../../video/rows.ts';
import type {ProjectData} from '../api.ts';
import type {Row} from '../board.tsx';
import {part} from '../parts.tsx';
import type {Control} from '../player.tsx';
import type {Scene, Tools} from '../project.tsx';
import {Button, cx, Icon, toast, ui} from '../ui.tsx';
import css from './Edit.module.css';

/** 편집 단계의 메뉴들이 함께 쓰는 것과 값을 고르는 부품 */

export type Editing = {
  t: Tools; side: Side; /** 영상 전체를 고치는가, 이 장면만 고치는가 */ one: boolean; setOne: (one: boolean) => void;
  /** 끄는 중인 값까지 더한 모양 */ look: Look; at: number; row: Row; scene: Scene | undefined; props: FilmProps; control: Control;
  /** 저장하지 않고 화면에만 보인다. null이면 거둔다 */ show: (change: Try | null) => void; showLook: (look: Look) => void; /** 저장을 마쳤으면 화면에만 보이던 값을 거둔다 */ clear: () => void;
  setLook: (look: Look) => Promise<void>; /** 지금 값에 더하거나 빼는 것은 함수로 준다 */ setScenes: (scenes: SceneTry[] | ((now: ProjectData) => SceneTry[])) => Promise<void>; /** 음악과 효과음. 바뀐 것만 준다 */ setSound: (change: EditPatches | ((now: ProjectData) => EditPatches)) => Promise</** 저장했는가 */ boolean>;
  /** 이 시각(초) 사이를 재생하는 동안 고른 장면을 바꾸지 않는다 */ keep: RefObject<{from: number; to: number} | null>; open: (at: number) => void; off: boolean;
};
export const captionOf = (look: Look, change: Partial<Look['caption']>): Look => ({...look, caption: {...look.caption, ...change}});

/* ───────── 부품 ───────── */

export const Section = ({title, side, children}: {title: string; side?: ReactNode; children: ReactNode}) => <section className={css.section}><header><h3>{title}</h3>{side}</header>{children}</section>;
export const Line = ({name, children}: {name: string; children: ReactNode}) => <div className={css.line}><span>{name}</span>{children}</div>;
export const Toggle = ({name, on, off, onChange}: {name: string; on: boolean; off?: boolean; onChange: (on: boolean) => void}) => <label className={css.toggle}><span>{name}</span><input type="checkbox" role="switch" className={part.switch} checked={on} disabled={off} onChange={(e) => onChange(e.target.checked)} /></label>;

/** 비율의 범위를 슬라이더가 보이는 퍼센트로 */
export const percents = ([min, max]: readonly [number, number]) => ({min: Math.round(min * 100), max: Math.round(max * 100)});
/** 끄는 동안은 보이기만 하고, 놓을 때(change) 저장한다 */
function useRelease(done: (value: string) => void) {
  const ref = useRef<HTMLInputElement>(null), latest = useRef(done);
  latest.current = done;
  useEffect(() => { const el = ref.current!, tell = () => latest.current(el.value); el.addEventListener('change', tell); return () => el.removeEventListener('change', tell); }, []);
  return ref;
}
export function Range({name, value, min, max, step = 1, unit = '%', onShow, onSet}: {name: string; value: number; min: number; max: number; step?: number; unit?: string; onShow: (n: number) => void; onSet: (n: number) => void}) {
  const ref = useRelease((v) => onSet(Number(v)));
  return <label className={css.range}><span>{name}</span><input ref={ref} type="range" {...{min, max, step, value}} aria-label={name} onChange={(e) => onShow(Number(e.target.value))} /><output>{value}{unit}</output></label>;
}
export function Colors({name, value, options, onShow, onSet}: {name: string; value: string; options: readonly string[]; onShow: (color: string) => void; onSet: (color: string) => void}) {
  const ref = useRelease((v) => onSet(v.toUpperCase()));
  return (
    <Line name={name}>
      <div className={css.colors} role="group" aria-label={name}>
        {options.map((c) => <button key={c} type="button" style={{background: c}} aria-pressed={c === value} aria-label={`${name} ${c}`} onClick={() => onSet(c)} />)}
        <label style={{background: options.includes(value) ? undefined : value}} data-on={!options.includes(value)} title="색 직접 고르기"><input ref={ref} type="color" value={value} aria-label={`${name} 직접 고르기`} onChange={(e) => onShow(e.target.value.toUpperCase())} /><i><Icon name="pen" /></i></label>
      </div>
    </Line>
  );
}
export const Warn = ({children}: {children: ReactNode}) => <div className={cx(ui.notice, ui.noticeAsk, css.warn)}><Icon name="warn" /><div>{children}</div></div>;

/* ───────── 따로 정한 장면 ───────── */

/** 이 값을 따로 정한 장면. 앞 장면의 자료를 이어 쓰는 곳은 이음매라 세지 않는다 */
export function ownsOf({t: {data: {view, scenes}}, side}: Pick<Editing, 't' | 'side'>, what: Own) {
  return view.board.flatMap((b, at) => { const s = b.old ? undefined : scenes.scenes.find((x) => x.id === b.id); return s && hasOwn(s, what, side) && !(b.continues && what !== 'place') ? [{at, scene: s}] : []; });
}
const cleared = (s: Scene, what: Own, side: Side): SceneTry => (what === 'place' ? {id: s.id, look: withLook(s.look, {place: {[side]: null}})} : {id: s.id, [what]: null});

/** 영상 전체를 고칠 때 그대로 남는 장면을 알린다 */
export function Kept({e, what, name}: {e: Editing; what: Own; name: string}) {
  const all = ownsOf(e, what), next = all.find((x) => x.at > e.at) ?? all[0];
  if (e.one || !next) return null;
  return (
    <div className={css.kept}>
      <span>따로 정한 장면 <b>{all.length}개</b>는 바뀌지 않습니다{all.some((x) => x.at === e.at) && <><br /><b>지금 보는 {e.at + 1}번도 따로 정한 장면입니다</b></>}</span>
      <span><Button size="small" onClick={() => { e.open(next.at); e.setOne(true); }}>{all.length}개 보기</Button><Button size="small" aria-label={`따로 정한 장면도 ${name} 함께 바꾸기`} disabled={e.off} onClick={async () => { await e.setScenes(all.map((x) => cleared(x.scene, what, e.side))); toast(`${all.length}개 장면이 영상 전체를 따릅니다`, e.t.undo); }}>함께 바꾸기</Button></span>
    </div>
  );
}
/** 이 장면이 따로 정한 값인지, 영상 전체를 따르는지. scene은 값을 가진 장면이다 */
export function OwnTag({e, what, scene = e.scene}: {e: Editing; what: Own; scene?: Scene}) {
  if (!e.one || !scene) return null;
  return hasOwn(scene, what, e.side) ? <><span className={cx(ui.tag, ui.tagGood)}>이 장면만</span><Button look="ghost" size="small" icon="undo" disabled={e.off} onClick={() => e.setScenes([cleared(scene, what, e.side)])}>영상 전체 값으로</Button></> : <span className={css.follows}>영상 전체 값을 따름</span>;
}
export const ToWhole = ({e, children}: {e: Editing; children: ReactNode}) => <p className={ui.s}>{children} <button type="button" className={ui.link} onClick={() => e.setOne(false)}>영상 전체로</button></p>;

/** 배경 이미지 가운데의 평균 색. 글자가 읽히는지 볼 때 쓴다 */
export function useAverage(src: string | null) {
  const [color, setColor] = useState<number[] | null>(null);
  useEffect(() => {
    setColor(null);
    if (!src) return;
    let gone = false;
    const img = new Image();
    img.onload = () => {
      const c = Object.assign(document.createElement('canvas'), {width: 16, height: 16}), g = c.getContext('2d', {willReadFrequently: true})!, sum = [0, 0, 0, 0];
      g.drawImage(img, img.naturalWidth * 0.25, img.naturalHeight * 0.25, img.naturalWidth * 0.5, img.naturalHeight * 0.5, 0, 0, 16, 16);
      const {data} = g.getImageData(0, 0, 16, 16);
      for (let i = 0; i < data.length; i += 4) { const a = data[i + 3]!; for (let k = 0; k < 3; k++) sum[k]! += data[i + k]! * a; sum[3]! += a; }
      if (!gone && sum[3]) setColor(sum.slice(0, 3).map((v) => v / sum[3]!));
    };
    img.src = src;
    return () => { gone = true; };
  }, [src]);
  return color;
}
/** 이미지 파일을 고르거나 끌어다 놓는다 */
export function ImagePick({name, off, onFile}: {name: string; off: boolean; onFile: (file: File) => void}) {
  const ref = useRef<HTMLInputElement>(null);
  return <><Button size="small" icon="up" disabled={off} onClick={() => ref.current?.click()} onDragOver={(e) => e.preventDefault()} onDrop={(e) => { e.preventDefault(); const f = e.dataTransfer.files[0]; if (f && !off) onFile(f); }}>{name}</Button><input ref={ref} type="file" hidden accept="image/png,image/jpeg" aria-label={name} onChange={(e) => { const f = e.target.files?.[0]; e.target.value = ''; if (f) onFile(f); }} /></>;
}
