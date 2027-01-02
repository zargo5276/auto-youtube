import {useMemo, useState} from 'react';
import {LIMITS, MOVES, resolve, TONES, TRANSITIONS, turnsOf} from '../../look.ts';
import type {Look, Transition} from '../../schema.ts';
import {REST} from '../../sound.ts';
import {FPS} from '../../video/input.ts';
import {shiftText} from '../../video/rows.ts';
import {fitsTransition, shownMark} from '../../video/timeline.ts';
import {uploadImage} from '../api.ts';
import {groupsOf, mediaOf} from '../board.tsx';
import {isCalm} from '../media.ts';
import {useNudge} from '../timeline.tsx';
import {Button, Segmented, ui} from '../ui.tsx';
import css from './Edit.module.css';
import {ImagePick, Kept, Line, OwnTag, percents, Range, Section, Toggle, ToWhole, type Editing} from './editing.tsx';
import {headOf} from './Material.tsx';

const optionsOf = <T extends string>(names: Record<T, string>) => (Object.entries(names) as [T, string][]).map(([value, text]) => ({value, text}));
const KINDS = optionsOf(TRANSITIONS), LENGTHS = [0.3, 0.5, 0.8, 1] as const, LOGO = [{value: 'none', text: '없음'}, {value: 'text', text: '텍스트'}, {value: 'image', text: '이미지'}] as const;
const CORNERS = [{value: 'tl', text: '왼쪽 위'}, {value: 'tr', text: '오른쪽 위'}, {value: 'bl', text: '왼쪽 아래'}, {value: 'br', text: '오른쪽 아래'}] as const, seconds = LENGTHS.map((value) => ({value, text: `${value.toFixed(1)}초`}));

/** 화면: 움직임, 전환, 색감과 질감, 로고와 출처 */
export const ViewPanel = ({e}: {e: Editing}) => (e.one ? <One e={e} /> : <Whole e={e} />);

function Whole({e}: {e: Editing}) {
  const {look} = e, {scene, section} = look.transition, set = (change: Partial<Look>) => void e.setLook({...look, ...change}), show = (change: Partial<Look>) => e.showLook({...look, ...change}), {view, scenes, script} = e.t.data;
  /** 보통 장면과 구간의 전환은 길이가 같다 */
  const cut = (at: 'scene' | 'section', kind: Transition['kind']) => set({transition: {...look.transition, [at]: {...look.transition[at], kind}}}), long = section.kind !== 'cut' ? section.seconds : scene.seconds;
  /** 고른 것이 어떻게 보이는지 그 둘레를 2초쯤 한 번 재생한다. 움직임을 줄이면 저절로 재생하지 않고 버튼을 둔다 */
  const watch = (what: 'move' | 'scene' | 'section') => {
    const {scenes: all} = e.props.timeline, starts = new Set(groupsOf(e.t.data).map((g) => g.rows[0]!.at)), near = all.map((s, i) => ({s, i})).filter(({i}) => i > 0 && starts.has(i) === (what === 'section')).toSorted((a, b) => Math.abs(a.i - e.at) - Math.abs(b.i - e.at))[0];
    const now = all[e.at]!, from = what === 'move' ? now.from / FPS : near && near.s.from / FPS - 1, to = what === 'move' ? Math.min((now.from + now.frames) / FPS, now.from / FPS + 2) : near && near.s.from / FPS + 1;
    if (from !== undefined && to !== undefined) e.control.play(Math.max(0, from), to);
  }, tell = (what: 'move' | 'scene' | 'section') => { if (!isCalm()) watch(what); }, calm = isCalm();
  const short = useMemo(() => {
    const rows = view.board.flatMap((b) => scenes.scenes.find((s) => s.id === b.id) ?? []), shown = resolve(rows, look, turnsOf(script.lines));
    return shown.filter((s, i) => i > 0 && s.transition.kind !== 'cut' && !view.board.find((b) => b.id === s.id)?.continues && e.props.timeline.scenes.find((x) => x.id === s.id)?.enter === null).length;
  }, [e.props.timeline, look, view.board, scenes, script.lines]);
  return (
    <>
      <Section title="화면 움직임">
        <Segmented wide label="화면 움직임" value={look.move} options={optionsOf(MOVES)} onChange={(move) => { set({move}); if (move !== 'none') tell('move'); }} />
        {calm && look.move !== 'none' && <div className={css.buttons}><Button size="small" icon="play" onClick={() => watch('move')}>움직임 미리보기</Button></div>}
        {look.move !== 'none' && <Range name="움직임 세기" value={Math.round(look.power * 100)} {...percents(LIMITS.power)} onShow={(n) => show({power: n / 100})} onSet={(n) => set({power: n / 100})} />}
        <Kept e={e} what="motion" name="움직임을" />
      </Section>
      <Section title="전환">
        <Line name="보통 장면"><Segmented label="보통 장면의 전환" value={scene.kind} options={KINDS} onChange={(kind) => { cut('scene', kind); tell('scene'); }} /></Line>
        <Line name="구간이 바뀔 때"><Segmented label="구간이 바뀔 때의 전환" value={section.kind} options={KINDS} onChange={(kind) => { cut('section', kind); tell('section'); }} /></Line>
        {(scene.kind !== 'cut' || section.kind !== 'cut') && <Line name="전환 길이"><Segmented label="전환 길이" value={long} options={seconds} onChange={(s) => set({transition: {scene: {...scene, seconds: s}, section: {...section, seconds: s}}})} /></Line>}
        {calm && <div className={css.buttons}><Button size="small" icon="play" onClick={() => watch('scene')}>전환 미리보기</Button></div>}
        {short > 0 && <p className={ui.s}>장면이 짧은 {short}곳은 전환 없이 바로 바뀝니다.</p>}
        <Kept e={e} what="transition" name="전환을" />
      </Section>
      <Section title="색감과 질감">
        <Line name="색감"><select className={ui.input} aria-label="색감" value={look.tone} disabled={e.off} onChange={(x) => set({tone: x.target.value as Look['tone']})}>{Object.entries(TONES).map(([id, name]) => <option key={id} value={id}>{name}</option>)}</select></Line>
        <Toggle name="필름 질감" on={look.grain} off={e.off} onChange={(grain) => set({grain})} />
      </Section>
      <Logo {...{e, set, show}} />
    </>
  );
}

function Logo({e, set, show}: {e: Editing; set: (change: Partial<Look>) => void; show: (change: Partial<Look>) => void}) {
  const {look} = e, {logo} = look, [text, setText] = useState<string | null>(null), [busy, setBusy] = useState(false), /** 이미지를 넣기 전에 고른 “이미지”. 넣어야 저장한다 */ [adding, setAdding] = useState(false), kind = adding ? 'image' : logo.kind, change = (patch: Partial<Look['logo']>) => set({logo: {...logo, ...patch}});
  const upload = async (file: File) => { setBusy(true); const name = await uploadImage(e.t.id, file); setBusy(false); if (name) { setAdding(false); change({kind: 'image', file: name}); } }, write = (next: string) => { setText(next); show({logo: {...logo, text: next}}); e.t.hold('logo', {edit: {look: {logo: {text: next.trim()}}}}, e.clear); }, keep = async () => { await e.t.release(); setText(null); };
  return (
    <Section title="로고와 출처">
      <Line name="로고"><Segmented label="로고 종류" value={kind} options={LOGO} onChange={(k) => { const none = k === 'image' && !logo.file; setAdding(none); if (!none) change({kind: k}); }} /></Line>
      {kind === 'text' && <Line name="로고 텍스트"><input className={ui.input} aria-label="로고 텍스트" maxLength={LIMITS.logoText} placeholder="예: 채널 이름" value={text ?? logo.text} disabled={e.off} onChange={(x) => write(x.target.value)} onBlur={keep} onKeyDown={(x) => { if (x.key === 'Enter' && !x.nativeEvent.isComposing) x.currentTarget.blur(); }} /></Line>}
      {kind === 'image' && <>
        <div className={css.picture}>{e.props.logo ? <img src={e.props.logo} alt="지금 쓰는 로고" /> : <p className={ui.s}>이미지를 넣으면 로고가 나옵니다. 투명한 바탕의 PNG가 잘 어울립니다.</p>}<ImagePick name={logo.file ? '다른 로고 넣기' : '로고 이미지 넣기'} off={e.off || busy} onFile={upload} /></div>
        {logo.file && <><Line name="로고 위치"><Segmented square label="로고 위치" value={logo.corner} options={CORNERS} onChange={(corner) => change({corner})} /></Line>
          <Range name="로고 크기" value={logo.width} min={LIMITS.logoWidth[0]} max={LIMITS.logoWidth[1]} onShow={(width) => show({logo: {...logo, width}})} onSet={(width) => change({width})} /><Range name="불투명도" value={logo.opacity} min={LIMITS.logoOpacity[0]} max={LIMITS.logoOpacity[1]} onShow={(opacity) => show({logo: {...logo, opacity}})} onSet={(opacity) => change({opacity})} /></>}
      </>}
      <Toggle name="화면에 출처 표시" on={look.credit} off={e.off} onChange={(credit) => set({credit})} />
    </Section>
  );
}

function One({e}: {e: Editing}) {
  const {t, at, row, scene, look, props: {timeline: {scenes}}, control} = e, {data} = t, now = scenes[at]!, head = headOf(data, row), first = data.scenes.scenes.find((s) => s.id === head.id), line = data.script.lines.find((l) => l.id === row.line_id), {picked} = mediaOf(data, row);
  /** 저장을 기다리는 시점. 미리보기와 숫자가 함께 바뀐다 */
  const [moved, setMoved] = useState<number | null>(null), nudge = useNudge((d) => { e.show(d && {scenes: [d]}); setMoved(d?.shift ?? null); });
  if (!scene || !first || !line) return <p className={ui.s}>대사를 바꾼 장면입니다. 자료 단계에서 먼저 장면을 다시 나눠 주세요.</p>;
  const shown = resolve(data.view.board.flatMap((b) => data.scenes.scenes.find((s) => s.id === b.id) ?? []), look, turnsOf(data.script.lines)).find((s) => s.id === row.id)!.transition, fits = LENGTHS.filter((n) => fitsTransition(n, now.frames)), shift = moved ?? Math.round((now.from - now.said.from) / FPS * 100) / 100;
  const cut = (transition: Transition) => e.setScenes([{id: row.id, transition}]);
  return (
    <>
      <Section title="화면 움직임" side={picked?.kind === 'photo' && <OwnTag e={e} what="motion" scene={first} />}>
        {picked?.drawn ? <p className={ui.s}>직접 만든 화면은 정해진 움직임으로 나옵니다.</p> : picked?.kind === 'clip' ? <p className={ui.s}>영상 클립은 그대로 재생하고 움직임을 더하지 않습니다.</p>
          : <Segmented wide label="화면 움직임" value={first.motion ?? look.move} options={optionsOf(MOVES)} onChange={(motion) => e.setScenes([{id: head.id, motion}])} />}
        {shownMark(first) && <p className={ui.s}>사진 위 표시가 있어 이 사진은 멈춰 있습니다.</p>}
        {row.continues && <p className={ui.s}>앞 장면의 자료를 이어 씁니다. 움직임은 {data.view.board.indexOf(head) + 1}번 장면부터 한 번에 이어집니다.</p>}
      </Section>
      {at > 0 && <Section title="앞 장면에서 넘어오는 전환" side={!row.continues && <OwnTag e={e} what="transition" />}>
        <Segmented wide label="전환" value={shown.kind} options={KINDS} onChange={(kind) => cut({kind, seconds: (fits as number[]).includes(shown.seconds) ? shown.seconds : fits.at(-1) ?? 0.3})} />
        {shown.kind !== 'cut' && (fits.length ? <Line name="전환 길이"><Segmented label="전환 길이" value={shown.seconds} options={seconds.filter((s) => fits.includes(s.value))} onChange={(s) => cut({kind: shown.kind, seconds: s})} /></Line> : <p className={ui.s}>장면이 짧아 바로 바뀝니다.</p>)}
        <div className={css.buttons}><Button size="small" icon="play" onClick={() => control.play(now.from / FPS - 1.2, now.from / FPS + shown.seconds + 1)}>전환 미리보기</Button></div>
      </Section>}
      {at > 0 && !row.continues && <Section title="화면이 바뀌는 시점" side={scene.shift !== 0 && <Button look="ghost" size="small" icon="undo" disabled={e.off} onClick={() => e.setScenes([{id: row.id, shift: 0}])}>대사에 맞추기</Button>}>
        <div className={css.step}><Button size="small" disabled={e.off} onClick={() => nudge.edge(scenes, at, -1, true)}>0.1초 먼저</Button><b>{shiftText(shift)}</b><Button size="small" disabled={e.off} onClick={() => nudge.edge(scenes, at, 1, true)}>0.1초 늦게</Button></div>
        <p className={ui.s}>타임라인의 장면 경계를 끌어도 됩니다. 가까운 낱말에 맞춰지고, Alt 키를 누르면 0.1초씩 움직입니다.</p>
      </Section>}
      <Section title="대사 뒤 간격" side={line.gap !== null && <Button look="ghost" size="small" icon="undo" disabled={e.off} onClick={() => t.editLook({gaps: [{id: line.id, gap: null}]})}>영상 전체 값으로</Button>}>
        <Segmented wide label="대사 뒤 간격" value={line.gap ?? data.project.voice.gap} options={[{value: 0.15, text: '짧게'}, {value: 0.3, text: '보통'}, {value: 0.6, text: '길게'}]} onChange={(gap) => void t.editLook({gaps: [{id: line.id, gap}]})} />
        {line.gap !== null && line.gap >= REST && <p className={ui.s} style={{marginBottom: 6}}>“구간 사이에서 1.5초 쉬기”로 {line.gap}초입니다. 소리 메뉴에서 켜고 끕니다.</p>}
        <p className={ui.s}>중요한 말 뒤에 길게 두면 강조됩니다. 음성은 다시 만들지 않습니다.</p>
      </Section>
      <ToWhole e={e}>색감, 필름 질감, 로고는 영상 전체에서 정합니다.</ToWhole>
    </>
  );
}
