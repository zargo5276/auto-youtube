import {createContext, use, useId, useState, type ReactNode} from 'react';
import {createPortal} from 'react-dom';
import {filled} from './board.tsx';
import css from './frame.module.css';
import {usePlayKeys} from './keys.tsx';
import {useFilm, useStage} from './player.tsx';
import {useCurrent} from './project.tsx';
import {FilmStrip} from './timeline.tsx';
import {cx, IconButton} from './ui.tsx';

export type StripUse = {/** 자료와 음성이 아직 없을 때 보일 칸 */ plan?: ReactNode; /** 고른 장면 */ at?: string; /** 장면 칸을 눌렀을 때. 없으면 그 장면을 미리보기로 보인다 */ onPick?: (id: string) => void};

/**
 * 재생 화면이 따로 없는 단계의 아래쪽. 자료나 음성이 하나라도 있으면 어느 단계에서나 같은 타임라인이고, 재생하거나 끌면 화면이 비워 둔 자리(MonitorSlot)에 작은 미리보기가 열린다.
 * 아직 아무것도 없으면 그 화면이 정한 빈 칸이다
 */
export const CommonStrip = ({plan, ...props}: StripUse) => { const {slot} = use(Slot); return filled(useCurrent().data) ? <Monitored key={slot?.id} {...props} /> : plan; };

/** 작은 미리보기가 들어갈 자리. 화면의 틀이 들고 있다 */
export const Slot = createContext<{slot: HTMLElement | null; setSlot: (at: HTMLElement | null) => void}>({slot: null, setSlot: () => {}});
/** 구역의 제목 바로 아래에 둔다. 닫혀 있으면 자리를 차지하지 않고, 열리면 아래 내용이 밀려나 버튼을 가리지 않는다. big이면 남은 자리를 모두 쓴다 */
export const MonitorSlot = ({big}: {big?: boolean}) => <div id={useId()} ref={use(Slot).setSlot} className={cx(css.slot, big && css.big)} />;

function Monitored({at, onPick}: Omit<StripUse, 'plan'>) {
  const {data} = useCurrent(), {slot} = use(Slot), [open, setOpen] = useState(false), props = useFilm(data), {control, stage, fonts} = useStage(props, 0, !open);
  const toggle = () => { setOpen(true); control.toggle(); }, close = () => { control.pause(); setOpen(false); };
  const pick = (id: string) => {
    const row = data.view.board.find((b) => b.id === id);
    if (row) control.seek(row.start);
    if (onPick) onPick(id); else setOpen(true);
  };
  usePlayKeys({...control, toggle});
  const small = open && <section className={cx(css.monitor, props.orientation === 'portrait' && css.upright)} data-sheet="" aria-label="작은 미리보기"><div><b>미리보기</b><IconButton icon="x" label="미리보기 닫기" onClick={close} /></div>{stage}</section>;
  return (
    <>
      {/* 자리가 없는 화면에서는 타임라인 위에 한 줄로 놓는다 */}
      {slot ? createPortal(small, slot) : small}
      <FilmStrip {...{props, fonts, at}} control={{...control, toggle}} onScrub={() => setOpen(true)} onPick={pick} />
    </>
  );
}
