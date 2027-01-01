import {useMemo, useState} from 'react';
import {isShape, isWhole, pickedOf, type Proposal} from '../../proposal.ts';
import {LIMITS, type Side} from '../../look.ts';
import {changesOf, signsOf, type Try} from '../../video/rows.ts';
import {act, server} from '../api.ts';
import {useAiNote} from './Ai.tsx';
import {Shot} from '../film.tsx';
import {filmWith} from '../player.tsx';
import {changeFrom, type Tools} from '../project.tsx';
import {Button, clock, cx, Icon, Spinner, toast, ui} from '../ui.tsx';
import css from './Edit.module.css';
import {Line, Section, Warn, type Editing} from './editing.tsx';

const EXAMPLES = ['자막을 위로 올려 줘', '횟수와 시간은 노란색으로 강조해 줘', '마지막 구간은 천천히 보여 줘', '옛날 사진 같은 색으로 바꿔 줘', '첫 구간은 음악을 꺼 줘'];

/** 제안이 바탕으로 삼은 모양. 달라지면 그 제안은 맞지 않는다 */
const shapeOf = ({edit, scenes, script}: Pick<Tools['data'], 'edit' | 'scenes' | 'script'>) => JSON.stringify([edit.look, edit.music, edit.effects, scenes.scenes.map((s) => [s.id, s.motion, s.transition, s.look, s.shift, s.pick]), script.lines.map((l) => l.gap)]);
/** 요청과 제안. 적용하기 전에는 아무것도 저장하지 않는다 */
export function useAsk(t: Tools, side: Side, scene: string) {
  const {data} = t, [text, setText] = useState(''), [target, setTarget] = useState('all'), [made, setMade] = useState<{proposal: Proposal; side: Side; on: string} | null>(null), [off, setOff] = useState<Set<string>>(new Set()), [busy, setBusy] = useState(false), [last, setLast] = useState<{text: string; count: number; step: ReturnType<Tools['latest']>} | null>(null);
  // 제안을 받은 뒤에 모양이나 화면 방향이 바뀌면 그 제안은 맞지 않는다
  const on = useMemo(() => shapeOf(data), [data.edit, data.scenes, data.script.lines]), fits = made !== null && made.on === on && made.side === side, result = fits ? made.proposal : null;
  const go = async () => {
    if (!text.trim() || busy) return;
    setBusy(true);
    setMade(null);
    await t.settle();
    const seen = shapeOf(t.now()), proposal = await act(server.projects[':p'].edit.ask.$post({param: {p: t.id}, json: {text: text.trim(), side, target: target === 'all' ? null : target === 'one' ? {scene} : {section: target}}}));
    setBusy(false);
    if (proposal) { setOff(new Set(proposal.own)); setMade({proposal, side, on: seen}); }
  };
  const apply = async (change: Try, count: number) => { if (!(await t.editLook(changeFrom(data, change)))) return; setLast({text: text.trim(), count, step: t.latest()}); setMade(null); toast(`${count}개 장면을 바꿨습니다`, t.undo); };
  return {text, setText, target, setTarget, result, /** 답을 받았지만 그 사이 바뀌어 쓸 수 없는 까닭 */ stale: made === null || fits ? null : made.on !== on ? '요청한 뒤에 모양이 바뀌어 이 제안은 쓸 수 없습니다' : '화면 방향을 바꿔 이 제안은 쓸 수 없습니다', close: () => setMade(null), off, setOff, busy, go, apply, last};
}
type Ask = ReturnType<typeof useAsk>;

export function AskPanel({ask, e: {t, off, at}}: {ask: Ask; e: Editing}) {
  const note = useAiNote('edit'), {last} = ask, undoable = last?.step && last.step === t.latest();
  return (
    <>
      <Section title="무엇을 바꿀까요?">
        <textarea className={ui.input} rows={3} maxLength={LIMITS.request} aria-label="편집 요청" placeholder="예: 자막을 위로 올려 줘" value={ask.text} onChange={(x) => ask.setText(x.target.value)} onKeyDown={(x) => { if (x.key === 'Enter' && !x.shiftKey && !x.nativeEvent.isComposing) { x.preventDefault(); void ask.go(); } }} />
        <Line name="대상"><select className={ui.input} aria-label="요청할 대상" value={ask.target} onChange={(x) => ask.setTarget(x.target.value)}><option value="all">영상 전체</option>{t.data.script.sections.map((s) => <option key={s.id} value={s.id}>{s.name}</option>)}<option value="one">지금 장면만 ({at + 1}번)</option></select></Line>
        <div className={css.buttons}><Button look={ask.result ? undefined : 'primary'} disabled={!ask.text.trim() || ask.busy || off} onClick={ask.go}>바뀔 장면 보기</Button>{ask.busy && <><Spinner told /><span className={ui.s}>요청을 읽는 중</span></>}</div>
        {ask.stale && !ask.busy && <Warn><b>{ask.stale}</b><span className={css.small}>바뀐 것은 없습니다. 지금 모양으로 다시 요청해 주세요.</span><span className={css.buttons}><Button size="small" icon="redo" disabled={!ask.text.trim() || off} onClick={ask.go}>다시 요청</Button></span></Warn>}
        <p className={ui.s} style={{marginTop: 8}}>적용하기 전에 장면마다 전과 후를 보여 드립니다. {note}</p>
      </Section>
      <Section title="예시 요청"><div className={css.examples}>{EXAMPLES.map((x) => <button key={x} type="button" aria-pressed={ask.text === x} onClick={() => ask.setText(x)}>{x}</button>)}</div></Section>
      {undoable && <Section title="방금 적용한 요청"><p>“{last.text}” {last.count}개 장면</p><div className={css.buttons}><Button icon="undo" disabled={off} onClick={t.undo}>한 번에 되돌리기</Button></div></Section>}
      <Section title="AI가 바꿀 수 없는 것"><p className={ui.s}>대사, 음성, 자료, 로고. 자료는 자료 단계에서, 로고는 화면 메뉴에서 바꿉니다. 새 음악은 사용할 수 있는 곡인지 직접 확인하고 소리 메뉴에서 넣어 주세요.</p></Section>
    </>
  );
}

const NONE = new Set<string>();
/** 장면마다 지금과 바꾼 뒤. 고른 장면만 적용한다 */
export function Compare({ask, e: {t, side, props, off: busy}}: {ask: Ask; e: Editing}) {
  const {data} = t, p = ask.result!, {off, setOff} = ask, whole = isWhole(p, data.edit.look), before = {edit: data.edit, scenes: data.scenes.scenes, lines: data.script.lines, side};
  const {now, all} = useMemo(() => { const now = signsOf(data, {side}), change = pickedOf(p, NONE, before); return {now, all: changesOf(now, signsOf(data, {...change, side}))}; }, [data, p, side]);
  // 영상 전체의 모양이 바뀌면 고르지 않은 장면에도 걸리므로, 고른 대로 바뀐 모습을 보인다
  const {change, real, was, next} = useMemo(() => {
    const change = pickedOf(p, off, before), real = changesOf(now, signsOf(data, {...change, side}));
    return {change, real, was: filmWith(data, {side}, props.maps), next: filmWith(data, {...(whole ? change : pickedOf(p, NONE, before)), side}, props.maps)};
  }, [data, p, off, side, now, whole, props.maps]);
  const rows = all.map((x) => ({...x, parts: (whole && real.find((r) => r.id === x.id)?.parts) || x.parts, at: data.view.board.findIndex((b) => b.id === x.id), own: p.own.includes(x.id)})), /** 장면이 짧아 넣지 못한 전환 */ short = p.scenes.filter((s) => s.transition && s.transition.kind !== 'cut' && next.timeline.scenes.find((x) => x.id === s.id)?.enter === null).length, why = [p.cannot, short > 0 && `장면이 짧은 ${short}곳은 전환을 넣을 수 없어 바로 바뀝니다.`].filter(Boolean).join(' '), locked = (r: (typeof rows)[number]) => whole && !r.own, own = rows.filter((r) => r.own).length, free = rows.filter((r) => !locked(r));
  if (!rows.length) return <div className={css.compare}><div className={css.nothing}><Icon name="info" size={28} /><h2>바뀌는 장면이 없습니다</h2><p>{why || '고른 대상에는 이미 적용되어 있거나 해당하는 장면이 없습니다.'}</p><Button onClick={ask.close}>미리보기로 돌아가기</Button></div></div>;
  const middle = (film: typeof was, at: number) => { const s = film.timeline.scenes[at]!; return Math.round(s.from + s.frames * 0.45); };
  return (
    <section className={css.compare} aria-label="바뀔 장면">
      <div className={css.top}><div><b>{rows.length}개 장면이 달라집니다</b><span className={ui.s}>{p.say} 아직 적용하지 않았습니다</span></div><Button onClick={ask.close}>취소</Button><Button look="primary" disabled={!real.length || busy} onClick={() => ask.apply(change, real.length)}>{whole ? '' : '선택한 '}{real.length}개 장면에 적용</Button></div>
      <div className={css.rows}>
        <div className={css.head}><label><input type="checkbox" checked={!rows.some((r) => off.has(r.id))} disabled={!free.length} onChange={(x) => setOff(x.target.checked ? new Set() : new Set(free.map((r) => r.id)))} /> 모두 선택</label><b>지금</b><b>바꾼 뒤</b></div>
        {why && <Warn>{why}</Warn>}
        {whole && <p className={css.note}>{isShape(p, data.edit.look) ? '글자의 모양, 배경, 색감은 모든 장면에 함께 적용됩니다.' : '음악은 구간마다 이어지므로 장면을 골라 나눠 적용할 수 없습니다.'}{own > 0 && ` 직접 정한 장면 ${own}개의 위치, 움직임, 전환은 선택해야 바뀝니다.`}</p>}
        {!whole && own > 0 && <p className={css.note}>직접 정한 장면 {own}개는 선택을 빼 두었습니다.</p>}
        {rows.map((r) => (
          <div key={r.id} className={cx(css.pair, !whole && off.has(r.id) && css.out)}>
            <label><input type="checkbox" checked={!off.has(r.id)} disabled={locked(r)} aria-label={`${r.at + 1}번 장면에 적용`} onChange={(x) => { const n = new Set(off); if (x.target.checked) n.delete(r.id); else n.add(r.id); setOff(n); }} /><span><b>{r.at + 1}번</b><small>{clock(data.view.board[r.at]!.start)}</small>{r.own && <span className={ui.tag}>직접 정한 장면</span>}</span></label>
            <div><Shot props={was} frame={middle(was, r.at)} />{r.parts.map((x) => <small key={x.name}>{x.name}: {x.from}</small>)}</div>
            <div><Shot props={next} frame={middle(next, r.at)} />{r.parts.map((x) => <small key={x.name}>{x.name}: <b>{x.to}</b></small>)}</div>
          </div>
        ))}
      </div>
    </section>
  );
}
