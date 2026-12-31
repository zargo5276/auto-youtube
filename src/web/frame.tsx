import {useEffect, useState, type CSSProperties, type ReactNode} from 'react';
import {Link, useLocation} from 'wouter';
import {usePlan} from './api.ts';
import css from './frame.module.css';
import mark from './mark.svg';
import {PlanMeters} from './pages/PlanMeters.tsx';
import {KeysDialog} from './keys.tsx';
import {useCurrent, type Page} from './project.tsx';
import {Button, clock, cx, Dialog, formatName, Icon, IconButton, timeText, tokens, ui, type IconName} from './ui.tsx';

/** 화면의 틀: 왼쪽 메뉴, 위쪽 줄, 아래쪽 타임라인 */

/** to가 없으면 다음 조각에서 만드는 화면이다 */
const MENU: {name: string; icon: IconName; to?: string}[] = [
  {name: '내 영상', icon: 'film', to: '/'},
  {name: '목소리', icon: 'mic'},
  {name: '영상 템플릿', icon: 'frame', to: '/template'},
  {name: '설정', icon: 'gear', to: '/settings'},
];

function Side({compact}: {compact?: boolean}) {
  const [here] = useLocation(), [keys, setKeys] = useState(false);
  return (
    <nav className={css.side} aria-label="주 메뉴">
      <Link href="/" className={css.brand} aria-label="영상 작업실, 처음으로"><img src={mark} alt="" /><span>영상 작업실</span></Link>
      {MENU.map(({name, icon, to}) => to
        ? <Link key={name} href={to} className={css.nav} aria-current={here === to ? 'page' : undefined} aria-label={name} title={compact ? name : undefined}><Icon name={icon} /><span>{name}</span></Link>
        : <span key={name} className={css.nav} role="link" aria-disabled="true" aria-label={`${name}, 준비 중`} title={compact ? `${name} (준비 중)` : undefined}><Icon name={icon} /><span>{name}</span><small>준비 중</small></span>)}
      {compact && <><span className={css.spare} /><button type="button" className={css.nav} aria-label="단축키" title="단축키" onClick={() => setKeys(true)}><Icon name="keys" /></button></>}
      {keys && <KeysDialog onClose={() => setKeys(false)} />}
    </nav>
  );
}

export const HomeFrame = ({title, action, children}: {title: string; action?: ReactNode; children: ReactNode}) => (
  <div className={cx(css.app, css.home)}><Side /><header className={css.top}><h1>{title}</h1>{action && <><span className={ui.gap} />{action}</>}</header><main className={css.main}>{children}</main></div>
);

const lengthName = (seconds: number) => (seconds % 60 ? `${seconds}초` : `${seconds / 60}분`);

export function ProjectFrame({action, strip, quiet, children}: {/** 멈춘 까닭을 화면이 직접 보인다 */ quiet?: boolean; action?: ReactNode; strip: ReactNode; children: ReactNode}) {
  const t = useCurrent(), {project, state, script} = t.data, at = t.page === 'done' ? 3 : ['ask', 'check', 'scenes', 'edit', 'play'].includes(t.page) ? 2 : t.page === 'script' ? 1 : 0, far = {topic: 0, script: 1, scenes: 2, done: 3}[state.step];
  // 글 칸 안에서는 브라우저의 되돌리기를 쓴다
  useEffect(() => {
    const key = (e: KeyboardEvent) => {
      if (!(e.ctrlKey || e.metaKey) || (e.target as HTMLElement).closest('input:not([type=checkbox], [type=range]), textarea, [contenteditable], dialog')) return;
      const redo = e.key.toLowerCase() === 'y' || (e.shiftKey && e.key.toLowerCase() === 'z');
      if (!redo && e.key.toLowerCase() !== 'z') return;
      e.preventDefault();
      void (redo ? t.redo() : t.undo());
    };
    addEventListener('keydown', key);
    return () => removeEventListener('keydown', key);
  });
  /** 지난 단계의 요약 */
  const topic = `${lengthName(project.target_seconds)}, ${formatName[project.format]}`;
  const last: Page = script.sections.length && !project.pasted ? 'outline' : t.data.research.from !== null ? 'directions' : 'topic';
  const steps: {name: string; note: string; to: Page | null}[] = [
    {name: '주제', note: at > 0 ? topic : state.step === 'topic' ? state.stage : topic, to: at === 0 ? (t.page === 'topic' ? null : 'topic') : last},
    {name: '대본', note: far === 1 ? state.stage : far > 1 ? `${script.lines.length}문장` : '시작 전', to: at === 1 || far < 1 ? null : 'script'},
    {name: '자료', note: t.page === 'play' ? '미리보기' : far === 2 || (far === 3 && at === 2 && state.status !== 'done') ? state.stage : far > 2 ? `${t.data.view.board.length}장면` : '시작 전', to: far < 2 || t.page === 'ask' ? null : at === 2 ? 'ask' : t.data.view.board.some((b) => b.searched) ? 'scenes' : 'ask'},
    {name: '완성', note: far < 3 ? '시작 전' : t.running === 'render' ? '제작 중' : state.status === 'stopped' ? '멈춤' : state.status === 'done' ? '완료' : '다시 만들기 필요', to: far < 3 || at === 3 ? null : 'done'},
  ];
  return (
    <div className={cx(css.app, css.project)}>
      <Side compact />
      <header className={css.top}>
        <div className={css.title}><b>{t.project.title}</b><span>{{saved: '자동 저장됨', saving: '저장 중', failed: '저장하지 못함'}[t.saving]}</span></div>
        <ol className={css.steps} aria-label="제작 단계">
          {steps.map(({name, note, to}, i) => {
            const done = i < at || (i < far && at > 0), inside = <><em>{done ? <Icon name="check" /> : i + 1}</em><span><b>{name}</b><span>{note}</span></span></>;
            return <li key={name} className={done ? css.done : undefined}>{to
              ? <button type="button" className={done ? css.done : undefined} aria-current={i === at ? 'step' : undefined} title={i === at ? `${name} 처음으로` : undefined} onClick={() => t.go(to)}>{inside}</button>
              : <div aria-current={i === at ? 'step' : undefined}>{inside}</div>}</li>;
          })}
        </ol>
        <div className={css.tools}>
          <IconButton icon="undo" label="되돌리기 Ctrl+Z" disabled={!t.canUndo} onClick={t.undo} />
          <IconButton icon="redo" label="다시 실행 Ctrl+Y" disabled={!t.canRedo} onClick={t.redo} />
          <Cost />
        </div>
        {action}
      </header>
      <main className={css.main}>{!quiet && <Stopped />}{children}</main>
      <footer className={css.strip}>{strip}</footer>
    </div>
  );
}

/** 멈춘 일. 까닭과 다음에 할 일을 보이고 이어서 하게 한다 */
function Stopped() {
  const {data: {job}, run} = useCurrent(), [hidden, hide] = useState<string | null>(null);
  if (!job || !['failed', 'interrupted', 'limited'].includes(job.state) || hidden === job.started) return null;
  // 작업실이 꺼져 멈춘 일에는 오류가 없다
  const {message, next} = job.error ?? {message: '작업실이 꺼져 작업이 중간에 멈췄습니다', next: '지금까지 한 것은 저장되어 있습니다. 이어서 할 수 있습니다.'}, {kind, options} = job.resume ?? {kind: job.kind, options: {}};
  return (
    <div className={css.stopped} role="alert">
      <Icon name="warn" /><p><b>{message}</b> {next}{job.resets_at && ` ${timeText(job.resets_at)}에 초기화됩니다.`}</p>
      <Button size="small" icon="play" onClick={() => run(kind, options)}>이어서 하기</Button>
      <IconButton icon="x" label="알림 닫기" onClick={() => hide(job.started)} />
    </div>
  );
}

function Cost() {
  const {data: {usage}} = useCurrent(), [open, setOpen] = useState(false), [, go] = useLocation(), plan = usePlan().data;
  const now = plan?.limits?.find((l) => l.kind === 'session');
  return (
    <>
      <button type="button" className={css.cost} onClick={() => setOpen(true)} title="사용량 보기">
        <span>{now ? <>Claude 5시간 <b>{Math.round(now.percent)}%</b></> : plan ? 'Claude 확인 불가' : 'Claude 사용량'}</span>
        <span>이 영상 <b>0달러</b></span>
      </button>
      {open && (
        <Dialog title="사용량" width={560} onClose={() => setOpen(false)}
          foot={<><Button look="primary" onClick={() => setOpen(false)}>닫기</Button><span className={ui.gap} /><Button onClick={() => go('/settings')}>전체 사용량 보기</Button></>}>
          <h3 className={ui.label}>Claude 구독 {plan?.limits && <span className={ui.s} style={{fontWeight: 400}}>{timeText(plan.at)} 기준, 계정 전체</span>}</h3>
          {plan ? <PlanMeters plan={plan} /> : <p className={ui.s}>아직 확인하지 않았습니다. 전체 사용량 보기를 누르면 확인합니다.</p>}
          <h3 className={ui.label} style={{marginTop: 18}}>이 영상</h3>
          <table className={css.bill}><tbody>
            <tr><td>Claude 호출 {usage.claude.calls}회, {tokens(usage.claude.tokens)}</td><td>구독에 포함</td></tr>
            <tr><td>자료 검색 {usage.searches}회</td><td>0원</td></tr>
            <tr><td>더빙 {usage.voices}개, 이 PC</td><td>0원</td></tr>
            <tr><td>영상 만들기, 이 PC(Remotion)</td><td>0원</td></tr>
            <tr><td>이 영상의 비용</td><td>0달러</td></tr>
          </tbody></table>
        </Dialog>
      )}
    </>
  );
}

/* ───────── 타임라인 ───────── */

const Player = ({text, onPlay}: {text: string; onPlay?: () => void}) => (
  <div className={css.player}><button type="button" className={css.play} disabled={!onPlay} aria-label={onPlay ? '전체 미리보기' : '재생'} title={onPlay && '전체 미리보기'} onClick={onPlay}><Icon name="play" /></button><span><b>0:00</b><span className={ui.s}> / {text}</span></span></div>
);

/** 구성이 생기기 전에는 빈 칸만 보인다 */
export const EmptyStrip = ({seconds, count, started}: {seconds: number; count: number; started?: boolean}) => (
  <div className={css.bar}>
    <Player text={`약 ${clock(seconds)}`} />
    <div className={css.track}><p>{started ? `타임라인. 약 ${count}개 장면이 들어갑니다` : '타임라인. 구성을 만들면 여기에 화면이 순서대로 채워집니다'}</p><div className={css.slots} style={{'--space': count > 60 ? '1px' : '3px'} as CSSProperties}>{Array.from({length: count}, (_, i) => <span key={i} />)}</div></div>
  </div>
);

export type Clip = {id: string; start: number; seconds: number; label: string; text?: [string, string]; state?: 'read' | 'empty' | 'waiting'; /** 작은 그림의 주소 */ image?: string; flag?: boolean};
/** 구간의 이름과 장면. 시각이 어림값이면 "예상"을 붙인다 */
export function Strip({sections, clips, total, guess, at, unit = '문장', onPick, onPlay}: {unit?: string; onPlay?: () => void; sections: {id: string; name: string; start: number; seconds: number}[]; clips: Clip[]; total: number; guess: boolean; at?: string; onPick?: (id: string) => void}) {
  const place = (start: number, seconds: number, gap = 0) => ({left: `${(start / total) * 100}%`, width: `calc(${(seconds / total) * 100}% - ${gap}px)`});
  const inside = (c: Clip) => c.image ? <img src={c.image} alt="" loading="lazy" /> : c.text && <span>{c.text[0]}<br />{c.text[1]}</span>;
  const look = (c: Clip) => cx(c.state && css[c.state], c.image && css.image, c.flag && css.flag);
  return (
    <div className={css.bar}>
      <Player text={`${guess ? '약 ' : ''}${clock(total)}`} onPlay={onPlay} />
      <div className={css.track}>
        <div className={css.sections}>{sections.map((s) => <span key={s.id} style={place(s.start, s.seconds)}><b>{guess && '예상 '}{clock(s.start)}</b> {s.name}</span>)}</div>
        <div className={css.clips}>{clips.map((c, i) => onPick
          ? <button key={c.id} type="button" className={look(c)} style={place(c.start, c.seconds, 2)} aria-current={c.id === at} aria-label={`${i + 1}번 ${unit}, ${clock(c.start)}`} title={c.label} onClick={() => onPick(c.id)}>{inside(c)}</button>
          : <span key={c.id} className={look(c)} style={place(c.start, c.seconds, 2)} title={c.label}>{inside(c)}</span>)}</div>
      </div>
    </div>
  );
}
