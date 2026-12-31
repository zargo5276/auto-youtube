import {useEffect, useRef, useState} from 'react';
import {FPS} from '../../video/input.ts';
import {act, server} from '../api.ts';
import {openScene, toCheck} from '../board.tsx';
import {ProjectFrame} from '../frame.tsx';
import {useKeys} from '../keys.tsx';
import {nextRate, stage, useFilm, useStage} from '../player.tsx';
import {useCurrent, type SceneChange} from '../project.tsx';
import {FilmStrip} from '../timeline.tsx';
import {Button, cx, Icon, toast, ui} from '../ui.tsx';

const MARK = '미리보기에서 수정하기로 표시했습니다';

/** 전체 미리보기. 고치고 싶은 장면은 표시만 하고 끝까지 본다 */
export function Play() {
  const t = useCurrent(), {data} = t, {board} = data.view, props = useFilm(data), {scenes} = props.timeline, {control, stage: picture, fonts, rate, setRate} = useStage(props);
  const [at, setAt] = useState(0), before = useRef(new Map<string, SceneChange>()), row = board[at]!, scene = data.scenes.scenes.find((s) => s.id === row.id), marked = scene?.reason === MARK && !scene.sure;
  useEffect(() => control.watch((now) => setAt(Math.max(0, scenes.findLastIndex((s) => s.from <= Math.round(now * FPS))))), [control.watch, scenes]);
  // 버튼을 눌러 들어왔을 때만 바로 재생한다. 주소로 열면 브라우저가 소리를 막는다
  useEffect(() => { if (fonts && navigator.userActivation?.hasBeenActive) { const turn = setTimeout(control.toggle, 300); return () => clearTimeout(turn); } }, [fonts]);
  const mark = () => {
    if (!scene || t.running !== null) return;
    if (marked) return void t.editScenes([before.current.get(row.id) ?? {id: row.id, sure: true, kept: row.print}]);
    before.current.set(row.id, {id: row.id, sure: scene.sure, kept: scene.kept, reason: scene.reason});
    void t.editScenes([{id: row.id, sure: false, kept: null, reason: MARK}]);
  };
  const finish = async () => {
    await t.settle();
    const left = toCheck(data).length;
    if (left) { toast(`확인할 장면이 ${left}개 있습니다`); return t.go('scenes'); }
    if (!(await act(server.projects[':p'].confirm.$post({param: {p: t.id}, json: {what: 'watched'}})))) return;
    await t.refresh();
    t.go('scenes');
  };
  const seek = (n: number) => { const s = scenes[n]; if (s) control.seek(s.from / FPS); };
  useKeys({Space: control.toggle, ArrowLeft: () => seek(at - 1), ArrowRight: () => seek(at + 1), KeyX: mark, Escape: () => t.go('scenes')});
  return (
    <ProjectFrame action={<Button look="primary" icon="check" disabled={t.running !== null} onClick={finish}>미리보기 완료</Button>} strip={<FilmStrip {...{props, control, fonts}} full dark at={row.id} onPick={(id) => seek(board.findIndex((b) => b.id === id))} />}>
      <section className={stage.stage} aria-label="전체 미리보기">
        <div className={stage.bar}><Button size="small" icon="grid" onClick={() => t.go('scenes')}>전체 장면</Button><b>{at + 1}번 장면</b><Button size="small" icon="pen" onClick={() => openScene(t, row.id)}>편집</Button><span className={ui.gap} /><span className={stage.quiet}>수정할 장면은 표시만 하고 끝까지 볼 수 있습니다</span><Button size="small" onClick={() => setRate(nextRate(rate))}>{rate}배속</Button></div>
        {picture}
        <div className={stage.mark}><Button className={cx(marked && stage.flagged)} aria-pressed={marked} disabled={!scene || t.running !== null} onClick={mark}><Icon name={marked ? 'check' : 'flag'} />{marked ? '수정하기로 표시함' : '이 장면 수정하기로 표시'}<kbd>X</kbd></Button></div>
      </section>
    </ProjectFrame>
  );
}
