import {useEffect, useRef, useState, type KeyboardEvent, type PointerEvent} from 'react';
import {LIMITS, sideOf} from '../../look.ts';
import {markPlace} from '../../video/graphic.ts';
import {SIZE} from '../../video/input.ts';
import {SAFE} from '../../video/template.ts';
import type {Row, Scene} from '../board.tsx';
import {part} from '../parts.tsx';
import type {Draft} from '../player.tsx';
import {useCurrent, type Media} from '../project.tsx';
import {Button, cx, Notice, Segmented, ui} from '../ui.tsx';
import {headOf} from './Material.tsx';
import css from './PhotoMark.module.css';

type Mark = NonNullable<Scene['mark']>;
const KINDS = [{value: 'ring', text: '고리'}, {value: 'underline', text: '밑줄'}, {value: 'line', text: '가리키는 선'}] as const;
const clip = (n: number, low: number, high: number) => Math.round(Math.min(high, Math.max(low, n)) * 1000) / 1000;
/** 표시가 사진 밖으로 나가지 않게 */
const inside = ({at: [x, y], size: [w, h]}: Pick<Mark, 'at' | 'size'>): Pick<Mark, 'at' | 'size'> => { const size: Mark['size'] = [clip(w, 0.02, 0.95), clip(h, 0.02, 0.95)]; return {size, at: [clip(x, size[0] / 2, 1 - size[0] / 2), clip(y, size[1] / 2, 1 - size[1] / 2)]}; };

/** 사진 위 표시의 자리를 확인하고 고친다. AI의 제안은 여기서 확인하기 전까지 영상에 나오지 않는다 */
export function PhotoMark({of: m, row, locked, onDraft}: {of: Media; row: Row; locked: boolean; /** 큰 미리보기에 저장하기 전의 표시를 보인다 */ onDraft: (draft: Draft) => void}) {
  const t = useCurrent(), {data} = t, {board} = data.view, head = headOf(data, row), first = board.findIndex((b) => b.id === head.id), next = board.findIndex((b, i) => i > first && !b.continues);
  // 이어지는 장면들은 사진 하나를 함께 쓴다. 표시가 적힌 장면을 고친다
  const run = board.slice(first, next < 0 ? undefined : next).flatMap((b) => data.scenes.scenes.find((s) => s.id === b.id) ?? []), owner = run.find((s) => s.mark?.media === m.id) ?? run[0];
  const [draft, setDraft] = useState<Mark | null>(null), [big, setBig] = useState(false), saved = owner?.mark?.media === m.id ? owner.mark : null, mark = draft ?? saved, photo = useRef<HTMLDivElement>(null), from = useRef<{x: number; y: number; mark: Mark; size: boolean} | null>(null);
  useEffect(() => () => onDraft(null), []);
  if (!owner) return null;
  const preview = (value: Mark | null) => onDraft(value && {id: owner.id, mark: {...value, ok: true}});
  const change = (to: Partial<Mark>, wait: number) => {
    if (!mark || locked) return;
    const value: Mark = {...mark, ...to, by: 'user'};
    setDraft(value);
    if (big) preview(value);
    t.hold(`mark-${owner.id}`, {scenes: [{id: owner.id, mark: value}]}, () => setDraft((now) => (now === value ? null : now)), wait);
  };
  const save = async (value: Mark | null) => { if (await t.editScenes([{id: owner.id, mark: value}])) { setDraft(null); setBig(false); onDraft(null); } };
  const show = () => { setBig(!big); preview(big ? null : mark); };
  const down = (e: PointerEvent<HTMLElement>, size: boolean) => { if (!mark || locked || e.button) return; e.preventDefault(); e.stopPropagation(); e.currentTarget.setPointerCapture(e.pointerId); photo.current?.querySelector<HTMLElement>('[role=slider]')?.focus(); from.current = {x: e.clientX, y: e.clientY, mark, size}; };
  const drag = (e: PointerEvent<HTMLElement>) => {
    const s = from.current, box = photo.current?.getBoundingClientRect();
    if (!s || !box) return;
    e.stopPropagation();
    const x = (e.clientX - s.x) / box.width, y = (e.clientY - s.y) / box.height, {at, size} = s.mark;
    change(inside(s.size ? {at, size: [size[0] + x * 2, size[1] + y * 2]} : {at: [at[0] + x, at[1] + y], size}), 300);
  };
  const keys = (e: KeyboardEvent) => {
    const by = ({ArrowLeft: [-0.01, 0], ArrowRight: [0.01, 0], ArrowUp: [0, -0.01], ArrowDown: [0, 0.01]} as Record<string, [number, number]>)[e.key];
    if (!by || !mark || locked) return;
    e.preventDefault();
    e.stopPropagation();
    change(inside(e.shiftKey ? {at: mark.at, size: [mark.size[0] + by[0], mark.size[1] + by[1]]} : {at: [mark.at[0] + by[0], mark.at[1] + by[1]], size: mark.size}), 400);
  };
  if (!mark) return (
    <div className={css.none}>
      <Button size="small" icon="plus" disabled={locked} onClick={() => save({kind: 'ring', media: m.id, at: [0.5, 0.45], size: [0.2, 0.25], name: '', evidence: '', by: 'user', ok: false})}>사진 위에 표시하기</Button>
      <span className={ui.s}>사진 속 여럿 가운데 하나를 가리킬 때 씁니다.</span>
    </div>
  );
  const side = sideOf(data.project), lost = !markPlace(mark.name || mark.kind !== 'line' ? mark : {...mark, name: '가'}, m, run[0]!.focus, {screen: SIZE[side], portrait: side === 'portrait', safe: SAFE[side], taken: []}), noName = mark.kind === 'line' && !mark.name.trim(), percent = (n: number) => Math.round(n * 100);
  return (
    <section className={css.mark} aria-label="사진 위 표시">
      <div className={part.row}><h3>사진 위 표시</h3><span className={cx(ui.tag, mark.ok ? ui.tagGood : ui.tagAsk)}>{mark.ok ? '확인함' : '확인 필요'}</span><span className={ui.gap} /><Button size="small" icon="eye" aria-pressed={big} onClick={show}>미리보기</Button></div>
      <div ref={photo} className={css.photo}>
        <img src={`/api/media/${t.id}/${m.file ? 'asset' : 'thumb'}/${m.id}`} alt="" draggable={false} />
        <div className={cx(css.spot, css[mark.kind])} role="slider" tabIndex={0} aria-label="표시할 자리" aria-valuemin={0} aria-valuemax={100} aria-valuenow={percent(mark.at[0])} aria-valuetext={`왼쪽에서 ${percent(mark.at[0])}%, 위에서 ${percent(mark.at[1])}%, 너비 ${percent(mark.size[0])}%, 높이 ${percent(mark.size[1])}%`} aria-disabled={locked}
          style={{left: `${(mark.at[0] - mark.size[0] / 2) * 100}%`, top: `${(mark.at[1] - mark.size[1] / 2) * 100}%`, width: `${mark.size[0] * 100}%`, height: `${mark.size[1] * 100}%`}}
          onPointerDown={(e) => down(e, false)} onPointerMove={drag} onPointerUp={() => { from.current = null; }} onPointerCancel={() => { from.current = null; }} onKeyDown={keys} />
        <i style={{left: `${(mark.at[0] + mark.size[0] / 2) * 100}%`, top: `${(mark.at[1] + mark.size[1] / 2) * 100}%`}} onPointerDown={(e) => down(e, true)} onPointerMove={drag} onPointerUp={() => { from.current = null; }} onPointerCancel={() => { from.current = null; }} />
      </div>
      <p className={ui.s}>끌어서 옮기고 모서리의 점으로 크기를 바꿉니다. 방향키로 옮기고 Shift와 방향키로 크기를 바꿀 수도 있습니다.</p>
      <Segmented wide label="표시 모양" value={mark.kind} options={KINDS} onChange={(kind) => change({kind}, 0)} />
      <label className={css.name}><span>이름</span><input className={ui.input} aria-label="표시 이름" value={mark.name} maxLength={LIMITS.markName} placeholder="없어도 됩니다" disabled={locked} onChange={(e) => change({name: e.target.value, evidence: ''}, 500)} /></label>
      {mark.evidence && <p className={ui.s}>자료 설명에 적힌 말: {mark.evidence}</p>}
      {noName ? <Notice tone="ask" icon="flag" title="이름을 적어 주세요">가리키는 선은 이름이 있어야 영상에 나옵니다.</Notice> : lost && <Notice tone="ask" icon="flag" title="표시가 화면 밖으로 잘립니다">이대로면 영상에 나오지 않습니다. 표시를 옮기거나 위에서 보일 자리를 바꿔 주세요.</Notice>}
      <div className={part.row}>
        {!mark.ok && <Button look="primary" size="small" icon="check" disabled={locked || noName || lost} onClick={() => save({...mark, ok: true})}>자리 확인 완료</Button>}
        <Button size="small" icon="x" disabled={locked} onClick={() => save(null)}>표시 빼기</Button>
      </div>
      <p className={ui.s}>{mark.ok ? '이름을 말하는 때에 표시가 그려지고, 사진은 멈춰 있습니다.' : '가리키는 것이 맞는지 확인해 주세요. 확인하기 전에는 영상에 나오지 않습니다.'}</p>
    </section>
  );
}
