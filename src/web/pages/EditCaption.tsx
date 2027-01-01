import {useMemo, useState} from 'react';
import {BACKS, hardToRead, LIMITS, PALETTE, spotAt, spotName, spotOf, SPOTS, withLook} from '../../look.ts';
import type {Look} from '../../schema.ts';
import {freeSpot, hitsOf, measureOf} from '../../video/overlap.ts';
import {channelOf, FONTS} from '../../video/template.ts';
import {uploadImage} from '../api.ts';
import {part, useDraft} from '../parts.tsx';
import type {Scene} from '../project.tsx';
import {Button, cx, Icon, Segmented, toast, ui} from '../ui.tsx';
import css from './Edit.module.css';
import {captionOf, Colors, percents, ImagePick, Kept, Line, OwnTag, Range, Section, Toggle, ToWhole, useAverage, Warn, type Editing} from './editing.tsx';

type Back = Look['caption']['back'];

/** 자막: 자리, 배경, 글자, 강조 */
export function CaptionPanel({e}: {e: Editing}) {
  return <><Place e={e} />{e.one ? e.scene && <Own e={e} scene={e.scene} /> : <Whole e={e} />}</>;
}

/** 이 자리로 옮긴다. 영상 전체면 전체의 값을, 이 장면만이면 장면의 값을 바꾼다 */
export const placed = ({one, scene, side}: Pick<Editing, 'one' | 'scene' | 'side'>, look: Look, spot: {x: number; y: number}) => (one ? {scenes: scene ? [{id: scene.id, look: withLook(scene.look, {place: {[side]: spot}})}] : []} : {look: captionOf(look, {place: {...look.caption.place, [side]: spot}})});

function Place({e}: {e: Editing}) {
  const {side, one, look, scene} = e, spot = (one && scene?.look?.place[side]) || look.caption.place[side], now = spotAt(spot, side), hits = useMemo(() => hitsOf(e.props), [e.props]), mine = hits.get(e.row.id);
  const list = e.t.data.view.board.flatMap((b, at) => (hits.has(b.id) ? [{id: b.id, at, names: hits.get(b.id)!}] : [])), next = list.find((x) => x.at > e.at) ?? list[0];
  /** 겹치는 장면만 가장 가까운 빈자리로 옮긴다 */
  const dodge = async () => {
    const moves = list.flatMap(({id}) => { const to = freeSpot(e.props, id), s = e.t.data.scenes.scenes.find((x) => x.id === id); return to && s ? [{id, look: withLook(s.look, {place: {[side]: to}})}] : []; }), rest = list.length - moves.length;
    if (moves.length) await e.setScenes(moves);
    toast([moves.length && `${moves.length}개 장면의 자막을 옮겼습니다`, rest && `${rest}개 장면은 빈자리가 없어 그대로 두었습니다`].filter(Boolean).join('. '), moves.length ? e.t.undo : undefined);
  };
  return (
    <Section title="위치" side={<OwnTag e={e} what="place" />}>
      <div className={css.place}>
        <div className={cx(css.nine, side === 'portrait' && css.upright)} role="group" aria-label="자막 위치" onPointerLeave={() => e.show(null)}>
          {SPOTS.map((name, i) => <button key={name} type="button" aria-pressed={now === i} aria-label={name} title={name} disabled={e.off} onPointerEnter={() => e.show(placed(e, look, spotOf(i, side)))} onClick={() => { const to = placed(e, look, spotOf(i, side)); void ('look' in to ? e.setLook(to.look!) : e.setScenes(to.scenes!)); }}><i /></button>)}
        </div>
        <div><b>{spotName(spot, side)}</b><p className={ui.s}>미리보기의 자막을 끌어도 됩니다. Alt 키를 누르면 자유롭게 움직입니다.</p><p className={ui.s}>{side === 'landscape' ? '가로' : '세로'} 영상의 위치입니다. {side === 'landscape' ? '세로' : '가로'}는 따로 저장됩니다.</p></div>
      </div>
      <Kept e={e} what="place" name="위치를" />
      {!one && next && <Warn><b>다른 글자와 겹치는 장면 {list.length}개</b><span className={css.small}>{list.slice(0, 5).map((x) => `${x.at + 1}번 ${x.names[0]}`).join(', ')}{list.length > 5 && ' 등'}</span><span className={css.buttons}><Button size="small" disabled={e.off} onClick={dodge}>그 장면만 비켜 놓기</Button><Button size="small" onClick={() => e.open(next.at)}>보기</Button></span></Warn>}
      {one && mine && <Warn>{mine.join(', ')} 글자와 겹칩니다</Warn>}
    </Section>
  );
}

/* ───────── 영상 전체 ───────── */

function Whole({e}: {e: Editing}) {
  const {look} = e, c = look.caption, b = c.back, [busy, setBusy] = useState(false), /** 이미지를 넣기 전에 고른 “내 이미지”. 넣어야 저장한다 */ [adding, setAdding] = useState(false), kind = adding ? 'image' : b.kind, average = useAverage(e.props.back), hard = hardToRead(look, average);
  const set = (change: Partial<Look['caption']>) => void e.setLook(captionOf(look, change)), show = (change: Partial<Look['caption']>) => e.showLook(captionOf(look, change));
  /** 바꾸는 칸 하나를 보이고 저장하는 두 길 */
  const back = <K extends keyof Back>(key: K, of: (n: number) => Back[K] = (n) => n as Back[K]) => ({onShow: (n: number) => show({back: {...b, [key]: of(n)}}), onSet: (n: number) => set({back: {...b, [key]: of(n)}})});
  const tint = (key: 'color' | 'line') => ({onShow: (color: string) => show({back: {...b, [key]: color}}), onSet: (color: string) => set({back: {...b, [key]: color}})});
  const upload = async (file: File) => { setBusy(true); const name = await uploadImage(e.t.id, file); setBusy(false); if (name) { setAdding(false); set({back: {...b, kind: 'image', file: name}}); } };
  const {caption} = channelOf(look, e.side), letters = Math.floor(caption.width / caption.size / measureOf(caption)('가')), pad = <Range name="여백" value={b.pad} min={LIMITS.pad[0]} max={LIMITS.pad[1]} unit="px" {...back('pad')} />, marked = c.mark.numbers || e.t.data.scenes.scenes.some((s) => s.look?.marks.length);
  return (
    <>
      <Section title="배경">
        <div className={css.backs} role="group" aria-label="자막 배경" onPointerLeave={() => e.show(null)}>
          {(Object.keys(BACKS) as Back['kind'][]).map((k) => <button key={k} type="button" aria-pressed={kind === k} disabled={e.off} onPointerEnter={() => { if (k !== 'image' || b.file) e.show({look: captionOf(look, {back: {...b, kind: k}})}); }} onClick={() => { const none = k === 'image' && !b.file; setAdding(none); if (!none) set({back: {...b, kind: k}}); }}><span aria-hidden className={css[`back_${k}`]}><u>가나다</u></span>{BACKS[k]}</button>)}
        </div>
        {(kind === 'band' || kind === 'box') && <><Colors name="배경색" value={b.color} options={PALETTE.dark} {...tint('color')} /><Range name="진하기" value={Math.round(b.opacity * 100)} {...percents(LIMITS.opacity)} {...back('opacity', (n) => n / 100)} />{pad}{kind === 'box' && <Range name="모서리" value={b.round} min={LIMITS.round[0]} max={LIMITS.round[1]} unit="px" {...back('round')} />}</>}
        {kind === 'line' && <><Line name="선 위치"><Segmented label="선 위치" value={b.side} options={[{value: 'under', text: '글 아래'}, {value: 'left', text: '글 왼쪽'}]} onChange={(side) => set({back: {...b, side}})} /></Line><Colors name="선 색" value={b.line} options={PALETTE.line} {...tint('line')} /><Range name="선 두께" value={b.thick} min={LIMITS.thick[0]} max={LIMITS.thick[1]} unit="px" {...back('thick')} />{pad}</>}
        {kind === 'image' && <>
          <div className={css.picture}>{e.props.back ? <img src={e.props.back} alt="지금 쓰는 배경 이미지" /> : <p className={ui.s}>이미지를 넣기 전에는 배경 없이 나옵니다. 투명한 바탕의 PNG가 잘 어울립니다.</p>}<ImagePick name={b.file ? '다른 이미지 넣기' : '내 이미지 넣기'} off={e.off || busy} onFile={upload} /></div>
          {b.file && <><Line name="늘리는 방법"><Segmented label="늘리는 방법" value={b.fit} options={[{value: 'ends', text: '양 끝은 그대로'}, {value: 'stretch', text: '통째로'}]} onChange={(fit) => set({back: {...b, fit}})} /></Line>{pad}</>}
        </>}
        {hard && <Warn>{hard}</Warn>}
      </Section>
      <Section title="글자">
        <Range name="크기" value={Math.round(c.size * 100)} {...percents(LIMITS.size)} onShow={(n) => show({size: n / 100})} onSet={(n) => set({size: n / 100})} />
        <p className={ui.s}>한 줄에 약 {letters}자까지 들어갑니다</p>
        <Colors name="글자색" value={c.color} options={PALETTE.color} onShow={(color) => show({color})} onSet={(color) => set({color})} />
        {(b.kind === 'none' || b.kind === 'line') && <><Colors name="윤곽선 색" value={c.outline.color} options={PALETTE.dark} onShow={(color) => show({outline: {...c.outline, color}})} onSet={(color) => set({outline: {...c.outline, color}})} /><Range name="윤곽선 두께" value={Math.round(c.outline.size * 100)} {...percents(LIMITS.outline)} onShow={(n) => show({outline: {...c.outline, size: n / 100}})} onSet={(n) => set({outline: {...c.outline, size: n / 100}})} /></>}
        <Line name="글꼴"><select className={ui.input} aria-label="글꼴" value={c.font} disabled={e.off} onChange={(x) => set({font: x.target.value as typeof c.font})}>{Object.entries(FONTS).map(([id, f]) => <option key={id} value={id}>{f.name}</option>)}</select></Line>
      </Section>
      <Section title="강조">
        <Toggle name="숫자와 횟수를 자동으로 강조" on={c.mark.numbers} off={e.off} onChange={(numbers) => set({mark: {...c.mark, numbers}})} />
        {marked && <Colors name="강조색" value={c.mark.color} options={PALETTE.mark} onShow={(color) => show({mark: {...c.mark, color}})} onSet={(color) => set({mark: {...c.mark, color}})} />}
        <p className={ui.s}>낱말을 직접 고르려면 “이 장면만”을 누르세요.</p>
      </Section>
    </>
  );
}

/* ───────── 이 장면만 ───────── */

const PLAIN = {split: null, breaks: [null, null] as [null, null]};
function Own({e, scene}: {e: Editing; scene: Scene}) {
  const {t, row} = e, {caption, look} = scene, said = row.text.trim(), text = (caption.text ?? said).trim(), marks = look?.marks ?? [], edited = caption.text !== null || caption.split !== null || caption.breaks.some(Boolean);
  const save = (next: string) => { const to = next.trim(); return !to || to === text ? Promise.resolve(true) : t.editScenes([{id: row.id, caption: {text: to === said ? null : to, ...PLAIN}}]); }, {text: draft, change, flush} = useDraft(text, save, (next) => { const to = next.trim(); if (to && to !== text) t.leaveScenes([{id: row.id, caption: {text: to === said ? null : to, ...PLAIN}}]); });
  // 저장을 기다리는 글이 있으면 나누는 자리도 그 글에서 센다
  const typed = draft.trim(), live = !typed || typed === text ? caption : {text: typed === said ? null : typed, ...PLAIN};
  /** 잇달아 눌러도 앞에서 고른 낱말이 남게 저장한 뒤의 값에 더한다 */
  const press = (w: string) => e.setScenes((now) => { const old = now.scenes.scenes.find((s) => s.id === row.id)?.look ?? null, on = old?.marks ?? []; return [{id: row.id, look: withLook(old, {marks: on.includes(w) ? on.filter((m) => m !== w) : [...on, w]})}]; });
  const words = [...new Set([...text.split(/\s+/).map((w) => w.replace(/^[“”"'‘’(]+|[.,?!“”"'‘’)…]+$/g, '')).filter((w) => w && w.length <= LIMITS.mark), ...marks.filter((m) => text.includes(m))])];
  return (
    <>
      <Section title="이 장면의 자막" side={edited && <Button look="ghost" size="small" icon="undo" disabled={e.off} onClick={() => t.editScenes([{id: row.id, caption: {text: null, ...PLAIN}}])}>대사대로</Button>}>
        <textarea className={ui.input} rows={2} aria-label="자막 글" value={draft} maxLength={LIMITS.caption} disabled={e.off} onChange={(x) => change(x.target.value.replace(/\n/g, ' '))} onBlur={flush} />
        <p className={ui.s} style={{marginTop: 6}}>{caption.text ? `음성은 “${said}”로 그대로 읽습니다.` : '글을 고쳐도 모양은 영상 전체를 따르고, 음성은 바뀌지 않습니다.'}</p>
        <Cuts {...{e}} id={scene.id} caption={live} text={typed || text} />
        <Toggle name="자막 숨기기" on={look?.hidden ?? false} off={e.off} onChange={(hidden) => e.setScenes([{id: row.id, look: withLook(look, {hidden})}])} />
        <p className={ui.s}>숨겨도 자막 파일(SRT)에는 이 자막이 들어갑니다.</p>
      </Section>
      <Section title="강조할 낱말"><div className={css.words}>{words.map((w) => <button key={w} type="button" aria-pressed={marks.includes(w)} disabled={e.off || (marks.length >= LIMITS.marks && !marks.includes(w))} onClick={() => press(w)}>{w}</button>)}</div></Section>
      <ToWhole e={e}>배경, 크기, 색은 장면마다 다르지 않게 영상 전체에서 정합니다.</ToWhole>
    </>
  );
}

/** 자막을 둘로 나누거나 줄을 바꾸는 자리. breaks는 나눈 자막 저마다의 줄 바꿈 자리다 */
function Cuts({e: {t, off}, id, caption, text}: {e: Editing; id: string; caption: Scene['caption']; text: string}) {
  const [way, setWay] = useState<'line' | 'split'>('line'), {split, breaks} = caption;
  /** 낱말 사이의 자리. 그 앞의 글자 수로 적는다 */
  const gaps = [...text.matchAll(/\s+/g)].map((m) => m.index), second = split ? split + (/^\s*/.exec(text.slice(split))?.[0].length ?? 0) : 0;
  const lineAt = breaks.flatMap((b, n) => (b ? [n ? second + b : b] : []));
  const press = (at: number) => {
    if (way === 'split') return t.editScenes([{id, caption: {...caption, split: split === at ? null : at, breaks: [null, null]}}]);
    const n = split && at > split ? 1 : 0, place = at - (n ? second : 0), next: [number | null, number | null] = [...breaks];
    next[n] = next[n] === place ? null : place;
    return t.editScenes([{id, caption: {...caption, breaks: next}}]);
  };
  return (
    <details className={css.cuts} open={Boolean(split || lineAt.length)}>
      <summary>나누기와 줄 바꾸기</summary>
      <Segmented wide label="나누는 방법" value={way} options={[{value: 'line', text: '줄 바꾸기'}, {value: 'split', text: '자막 나누기'}]} onChange={setWay} />
      <p className={ui.s}>낱말 사이를 누르면 그 자리에서 {way === 'split' ? '자막이 두 개로 나뉩니다' : '다음 줄로 넘어갑니다'}.</p>
      <div className={css.gaps}>{text.split(/\s+/).map((word, i) => { const at = gaps[i], cut = at !== undefined && split === at, line = at !== undefined && lineAt.includes(at); return <span key={i}><span>{word}</span>{at !== undefined && <button type="button" className={cx(cut && css.cut, line && css.turn)} aria-pressed={way === 'split' ? cut : line} aria-label={`“${word}” 뒤에서 ${way === 'split' ? '자막 나누기' : '줄 바꾸기'}`} disabled={off || (way === 'line' && cut)} onClick={() => press(at)}>{cut ? <Icon name="cut" /> : line && '↵'}</button>}</span>; })}</div>
      {split !== 0 && <div className={part.row} style={{marginTop: 8}}><Button size="small" icon="link" disabled={off || !split} onClick={() => t.editScenes([{id, caption: {...caption, split: 0, breaks: [null, null]}}])}>자막 합치기</Button></div>}
    </details>
  );
}
