import type {FilmProps} from '../../video/Film.tsx';
import {FPS} from '../../video/input.ts';
import {fitsTransition} from '../../video/timeline.ts';
import {mediaOf, type Row} from '../board.tsx';
import {part} from '../parts.tsx';
import type {Control} from '../player.tsx';
import {useCurrent, type Scene} from '../project.tsx';
import {nudge, shiftText} from '../timeline.tsx';
import {Button, Segmented, toast, ui} from '../ui.tsx';
import css from './Edit.module.css';
import {headOf} from './Edit.tsx';

const ABOUT = {cut: '컷은 바로 바뀝니다. 대부분의 장면에 어울립니다.', dis: '두 화면이 겹치며 바뀝니다. 시간이 지났다는 느낌을 줍니다.', fade: '검은 화면을 거쳐 바뀝니다. 새 이야기가 시작될 때 어울립니다.'} as const;
const LENGTHS = [0.3, 0.5, 0.8, 1] as const;

/** 화면의 움직임, 전환, 바뀌는 시점, 대사 뒤 간격 */
export function Motion({row, at, scenes, control}: {row: Row; at: number; scenes: FilmProps['timeline']['scenes']; control: Control}) {
  const t = useCurrent(), {data} = t, now = scenes[at]!, head = headOf(data, row), {scene, picked} = mediaOf(data, row), first = data.scenes.scenes.find((s) => s.id === head.id), line = data.script.lines.find((l) => l.id === row.line_id);
  if (!scene || !first || !line) return null;
  const {kind, seconds} = scene.transition, fits = LENGTHS.filter((n) => fitsTransition(n, now.frames)), shift = Math.round((now.from - now.said.from) / FPS * 100) / 100, moved = data.scenes.scenes.filter((s) => s.shift !== 0);
  const change = (transition: Scene['transition']) => t.editScenes([{id: row.id, transition}]);
  return (
    <>
      <h3 className={ui.label}>화면 움직임</h3>
      {picked?.drawn ? <p className={ui.s}>직접 만든 화면은 정해진 움직임으로 나옵니다.</p>
        : picked?.kind === 'clip' ? <Trim id={head.id} start={first.start} longest={Math.max(0, (picked.seconds ?? 0) - now.frames / FPS)} />
        : <Segmented wide label="화면 움직임" value={first.motion} options={[{value: 'none', text: '정지'}, {value: 'in', text: '확대'}, {value: 'out', text: '축소'}, {value: 'pan', text: '이동'}]} onChange={(motion) => t.editScenes([{id: head.id, motion}])} />}
      {row.continues && <p className={ui.s} style={{marginTop: 6}}>앞 장면의 자료를 이어 씁니다. 움직임은 {data.view.board.indexOf(head) + 1}번 장면부터 한 번에 이어집니다.</p>}

      <h3 className={ui.label} style={{marginTop: 20}}>앞 장면에서 넘어오는 전환</h3>
      {at === 0 ? <p className={ui.s}>첫 장면에는 전환이 없습니다.</p> : (
        <>
          <Segmented wide label="전환" value={kind} options={[{value: 'cut', text: '컷'}, {value: 'dis', text: '디졸브'}, {value: 'fade', text: '검은 화면'}]} onChange={(next) => change({kind: next, seconds: (fits as number[]).includes(seconds) ? seconds : fits.at(-1) ?? 0.3})} />
          {kind !== 'cut' && (fits.length ? <div className={css.length}><span>전환 길이</span><Segmented wide label="전환 길이" value={seconds} options={fits.map((n) => ({value: n, text: `${n.toFixed(1)}초`}))} onChange={(n) => change({kind, seconds: n})} /></div> : <p className={ui.s} style={{marginTop: 6}}>장면이 짧아 바로 바뀝니다.</p>)}
          <p className={ui.s} style={{marginTop: 6}}>{ABOUT[kind]} 전환을 넣어도 음성과 영상 길이는 그대로입니다.</p>
          <div className={part.row} style={{marginTop: 8, gap: 6}}>
            <Button size="small" icon="play" onClick={() => control.play(now.from / FPS - 1.2, now.from / FPS + seconds + 1)}>전환 미리보기</Button>
            <Button size="small" onClick={async () => { const rows = data.view.board.slice(1).filter((b) => !b.continues).map((b) => ({id: b.id, transition: scene.transition})); if (await t.editScenes(rows)) toast('모든 장면에 적용했습니다. 짧은 장면은 바로 바뀝니다', t.undo); }}>모든 장면에 적용</Button>
          </div>
        </>
      )}

      <div className={part.box}>
        <h3 className={ui.label}>화면이 바뀌는 시점</h3>
        {at === 0 ? <p className={ui.s}>첫 장면은 영상이 시작할 때 나옵니다.</p> : row.continues ? <p className={ui.s}>앞 장면의 자료가 이어져 화면이 바뀌지 않습니다.</p> : (
          <>
            <div className={part.row}><Button size="small" aria-label="0.1초 먼저" onClick={() => t.editScenes([{id: row.id, shift: nudge(scenes, at, -0.1)}])}>− 0.1초</Button><b style={{flex: 1, textAlign: 'center'}}>{shiftText(shift)}</b><Button size="small" aria-label="0.1초 늦게" onClick={() => t.editScenes([{id: row.id, shift: nudge(scenes, at, 0.1)}])}>+ 0.1초</Button></div>
            <p className={ui.s} style={{marginTop: 8}}>아래 타임라인의 장면 경계를 끌어도 됩니다. 가까운 낱말에 맞춰지고, Alt 키를 누르면 0.1초씩 움직입니다.</p>
          </>
        )}
        <div style={{marginTop: 8}}><Button size="small" icon="undo" disabled={!moved.length} onClick={() => t.editScenes(moved.map((s) => ({id: s.id, shift: 0})))}>자동으로 맞추기</Button></div>
      </div>

      <div className={part.box}>
        <h3 className={ui.label}>대사 뒤 간격</h3>
        <Segmented wide label="대사 뒤 간격" value={line.gap ?? data.project.voice.gap} options={[{value: 0.15, text: '짧게'}, {value: 0.3, text: '보통'}, {value: 0.6, text: '길게'}]} onChange={(gap) => t.editLines((all) => all.map((l) => (l.id === line.id ? {...l, gap} : l)))} />
        <p className={ui.s} style={{marginTop: 6}}>중요한 말 뒤에 길게 두면 강조됩니다. 음성은 다시 만들지 않습니다.</p>
      </div>
    </>
  );
}

/** 영상 클립은 움직임을 넣지 않고 어디부터 보일지만 고른다 */
function Trim({id, start, longest}: {id: string; start: number; longest: number}) {
  const t = useCurrent();
  return longest < 0.1 ? <p className={ui.s}>영상 클립을 처음부터 그대로 재생합니다.</p> : (
    <label className={css.length}><span>클립 시작 {start.toFixed(1)}초</span><input key={start} type="range" min={0} max={longest} step={0.1} defaultValue={Math.min(start, longest)} aria-label="영상 클립의 시작 지점" onPointerUp={(e) => t.editScenes([{id, start: Number(e.currentTarget.value)}])} onKeyUp={(e) => t.editScenes([{id, start: Number(e.currentTarget.value)}])} /></label>
  );
}
