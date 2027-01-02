import {useEffect, useMemo, useRef, useState, type CSSProperties, type ReactNode} from 'react';
import {Link, useLocation} from 'wouter';
import {moneyText, NAME, nameOf, usesClaude} from '../models.ts';
import {usePlan, useSettings} from './api.ts';
import css from './frame.module.css';
import mark from './mark.svg';
import {PlanMeters} from './pages/PlanMeters.tsx';
import {KeysDialog} from './keys.tsx';
import {canPlay, mediaOf, Remaining} from './board.tsx';
import {CommonStrip, Slot, type StripUse} from './monitor.tsx';
import type {JobKind} from '../schema.ts';
import {usePhone} from './media.ts';
import {useCurrent, type Page} from './project.tsx';
import {HERE, SITE, useSigned} from './site.ts';
import {Me} from './account.tsx';
import {isTour, TourBar, viewOnly} from './tour.tsx';
import {useTitle} from './title.ts';
import {Button, clock, cx, Dialog, formatName, Icon, IconButton, timeText, tokens, ui, type IconName} from './ui.tsx';

/** 화면의 틀: 왼쪽 메뉴, 위쪽 줄, 아래쪽 타임라인 */

/** to가 없으면 다음 조각에서 만드는 화면이다 */
const MENU: {name: string; icon: IconName; to?: string}[] = [
  {name: '내 영상', icon: 'film', to: '/'},
  {name: '목소리', icon: 'mic', to: '/voices'},
  {name: '영상 템플릿', icon: 'frame', to: '/template'},
  {name: '설정', icon: 'gear', to: '/settings'},
  {name: '도움말', icon: 'info', to: '/help'},
];

/** 좁은 화면에서는 메뉴를 접어 두고, 화면을 옮기면 다시 접는다 */
function Side({compact}: {compact?: boolean}) {
  const [here] = useLocation(), [keys, setKeys] = useState(false), [open, setOpen] = useState(false), signed = useSigned();
  useEffect(() => setOpen(false), [here]);
  return (
    <nav className={cx(css.side, open && css.opened)} aria-label="주 메뉴">
      <a href="#main" className={css.skip} onClick={(e) => { e.preventDefault(); document.getElementById('main')!.focus(); }}>본문으로 건너뛰기</a>
      <Link href="/" className={css.brand} aria-label="영상 작업실, 처음으로"><img src={mark} alt="" /><span>영상 작업실</span></Link>
      <button type="button" className={css.burger} aria-expanded={open} onClick={() => setOpen(!open)}><Icon name={open ? 'x' : 'menu'} />{open ? '메뉴 닫기' : '메뉴 열기'}</button>
      {/* 로그인하지 않고 예시를 둘러볼 때는 갈 수 있는 곳만 둔다 */}
      {(signed ? MENU : [{name: '처음으로', icon: 'film', to: '/'} as const]).map(({name, icon, to}) => to
        ? <Link key={name} href={to} className={css.nav} aria-current={here === to ? 'page' : compact && to === '/' ? 'true' : undefined}><Icon name={icon} /><span>{name}</span></Link>
        : <span key={name} className={css.nav} role="link" aria-disabled="true" aria-label={`${name}, 준비 중`} title={compact ? `${name} (준비 중)` : undefined}><Icon name={icon} /><span>{name}</span><small>준비 중</small></span>)}
      {compact && <><span className={css.spare} /><button type="button" className={css.nav} aria-label="단축키" onClick={() => setKeys(true)}><Icon name="keys" /><span>단축키</span></button></>}
      {SITE && signed && <Me compact={compact} />}
      {keys && <KeysDialog onClose={() => setKeys(false)} />}
    </nav>
  );
}

/** 처음 연 화면에서는 초점을 옮기지 않는다 */
let first: string | null = location.pathname;
/** 화면을 옮기면 제목으로 초점을 옮긴다. 누른 버튼이 사라져 초점을 잃은 때만이고, 글 칸이 먼저 받았으면 그대로 둔다 */
function useArrival() {
  const ref = useRef<HTMLHeadingElement>(null);
  useEffect(() => {
    const lost = document.activeElement === null || document.activeElement === document.body;
    if (location.pathname !== first) first = null;
    if (first === null && lost) ref.current?.focus({preventScroll: true});
  }, []);
  return ref;
}

/** bare이면 제목은 읽어 주기만 한다. 화면이 제 첫머리를 따로 그린다 */
export function HomeFrame({title, action, bare, children}: {title: string; action?: ReactNode; bare?: boolean; children: ReactNode}) {
  const heading = useArrival();
  useTitle(title);
  const h1 = <h1 ref={heading} tabIndex={-1} className={bare ? css.only : undefined}>{title}</h1>;
  return <div className={cx(css.app, css.home, bare && css.bareTop)}><Side />{!bare && <header className={css.top}>{h1}{action && <><span className={ui.gap} />{action}</>}</header>}<main id="main" tabIndex={-1} className={css.main}>{bare && h1}{children}</main></div>;
}

const lengthName = (seconds: number) => (seconds % 60 ? `${seconds}초` : `${seconds / 60}분`);

const PAGES: Record<Page, string> = {topic: '주제', brief: '세부 정하기', directions: '이야기 방향', outline: '구성', script: '대본', ask: '자료 요청', check: '검색 내용 확인', compare: '바뀔 장면', scenes: '장면', material: '장면별 자료', edit: '편집', play: '전체 미리보기', done: '완성', shorts: '쇼츠로 바꾸기'};

/** 브라우저 탭에 적는 지금 하는 일 */
const RUNNING: Record<JobKind, string> = {research: '조사 중', more: '조사 중', outline: '구성 만드는 중', script: '대본 쓰는 중', facts: '사실 확인 중', dub: '더빙 중', refine: '검색어 만드는 중', compare: '바뀔 장면 찾는 중', find: '자료 찾는 중', render: '영상 만드는 중'};

/** 끝낸 단계가 늘어난 때. 단계마다 틀을 새로 그리므로 화면 밖에 적어 둔다 */
let passed = {id: '', count: 0, from: 0, at: 0};
/** 방금 끝낸 단계인가. 그 체크만 한 번 그린다 */
function newly(id: string, count: number, i: number) {
  if (passed.id !== id) passed = {id, count, from: count, at: 0};
  else if (passed.count !== count) passed = {id, count, from: passed.count, at: Date.now()};
  return i >= passed.from && Date.now() - passed.at < 600;
}

/** 아래 구역의 높이를 재어 알림이 그 위에 뜨게 한다. 타임라인의 높이는 단계와 창의 크기마다 다르다 */
function useStripHeight() {
  const ref = useRef<HTMLElement>(null);
  useEffect(() => {
    const root = document.documentElement, watch = new ResizeObserver(() => root.style.setProperty('--strip', `${ref.current?.offsetHeight ?? 0}px`));
    watch.observe(ref.current!);
    return () => { watch.disconnect(); root.style.removeProperty('--strip'); };
  }, []);
  return ref;
}

export function ProjectFrame({action, strip, plan, at: scene, onPick, quiet, children}: StripUse & {/** 멈춘 까닭을 화면이 직접 보인다 */ quiet?: boolean; action?: ReactNode; /** 재생 화면이 있는 단계가 제 화면에 이은 타임라인. 없으면 모든 단계가 같은 것을 쓴다 */ strip?: ReactNode; children: ReactNode}) {
  const [slot, setSlot] = useState<HTMLElement | null>(null), monitor = useMemo(() => ({slot, setSlot}), [slot]);
  const t = useCurrent(), {project, state, script} = t.data, at = ['done', 'shorts'].includes(t.page) ? 4 : ['edit', 'play'].includes(t.page) ? 3 : ['ask', 'check', 'compare', 'scenes', 'material'].includes(t.page) ? 2 : t.page === 'script' ? 1 : 0, far = {topic: 0, script: 1, scenes: 2, edit: 3, done: 4}[state.step];
  const heading = useArrival(), bottom = useStripHeight(), tour = isTour(t.id), main = useRef<HTMLElement>(null);
  // 예시 영상의 글 칸은 읽고 선택할 수만 있다
  useEffect(() => {
    const el = main.current!, stop = (e: Event) => { e.preventDefault(); viewOnly(); };
    if (!tour) return;
    el.addEventListener('beforeinput', stop, true);
    return () => el.removeEventListener('beforeinput', stop, true);
  }, [tour]);
  // 몇 분씩 걸리는 일은 다른 탭에서도 끝났는지 보이게 이름 앞에 적는다
  const {job} = t.data, doing = t.running && RUNNING[t.running];
  useTitle(doing ? `${doing}${t.running === 'render' && job?.total ? ` ${Math.round((job.done / job.total) * 100)}%` : ''}` : '', PAGES[t.page], t.data.project.title);
  const phone = usePhone(), here = !phone || t.page === 'done' || t.page === 'topic';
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
    {name: '자료', note: far === 2 ? state.stage : far > 2 ? `${t.data.view.board.length}장면` : '시작 전', to: far < 2 || t.page === 'ask' ? null : at === 2 ? 'ask' : t.data.view.board.some((b) => b.searched) ? 'scenes' : 'ask'},
    {name: '편집', note: t.page === 'play' ? '미리보기' : far === 3 || (far === 4 && at === 3 && state.status !== 'done') ? state.stage : far > 3 ? t.data.edit.template?.name ?? '직접 정한 모양' : '시작 전', to: t.page === 'edit' || !canPlay(t.data) || t.running === 'find' ? null : 'edit'},
    {name: '완성', note: far < 4 ? '시작 전' : t.running === 'render' ? '제작 중' : state.status === 'stopped' ? '멈춤' : state.status === 'done' ? '완료' : '다시 만들기 필요', to: far < 4 || t.page === 'done' ? null : 'done'},
  ];
  const isDone = (i: number) => i < at || (at > 0 && (i < far || (i === 4 && state.status === 'done'))), count = steps.filter((_, i) => isDone(i)).length;
  return (
    <Slot value={monitor}><div className={cx(css.app, css.project)}>
      <Side compact />
      <header className={css.top}>
        <div className={css.title}><h1 ref={heading} tabIndex={-1} className={css.only}>{PAGES[t.page]}</h1><b title={t.project.title}>{t.project.title}</b><span className={t.saving === 'failed' ? css.lost : undefined}>{tour ? '예시, 보기 전용' : {saved: '자동 저장됨', saving: '저장 중', failed: '저장하지 못함'}[t.saving]}</span></div>
        <ol className={css.steps} aria-label="제작 단계">
          {steps.map(({name, note, to}, i) => {
            const done = isDone(i), current = i === at ? 'step' as const : undefined, inside = <><b>{done && !current && <i className={newly(t.id, count, i) ? css.drawn : undefined}><Icon name="check" /></i>}{name}</b><span>{note}</span></>, look = i > far && !current ? css.later : undefined;
            return <li key={name}>{to
              ? <button type="button" className={look} aria-current={current} title={current ? `${name} 처음으로` : undefined} onClick={() => t.go(to)}>{inside}</button>
              : <div className={look} aria-current={current}>{inside}</div>}</li>;
          })}
        </ol>
        <div className={css.tools}>
          <IconButton icon="undo" label="되돌리기 Ctrl+Z" disabled={!t.canUndo} onClick={t.undo} />
          <IconButton icon="redo" label="다시 실행 Ctrl+Y" disabled={!t.canRedo} onClick={t.redo} />
          {!tour && <Cost />}
        </div>
        {here && !tour && action}
      </header>
      <main id="main" tabIndex={-1} className={cx(css.main, tour && css.touring)} ref={main}>{tour && <TourBar page={t.page} />}{!quiet && !tour && <Stopped />}{here ? children : <OnPc />}</main>
      <footer ref={bottom} className={css.strip}>{here && !(phone && t.page === 'topic') && <>{!phone && !tour && <Remaining />}{strip ?? <CommonStrip plan={plan} at={scene} onPick={onPick} />}</>}</footer>
    </div></Slot>
  );
}

/** 휴대전화에서는 만들던 것을 보기만 한다 */
function OnPc() {
  const t = useCurrent(), {data} = t, {film, state} = data, first = data.view.board.map((row) => mediaOf(data, row).picked).find((m) => m?.thumb);
  return (
    <div className={css.onpc}>
      {film ? <video controls playsInline preload="metadata" src={`/api/media/${t.id}/film/mp4?v=${encodeURIComponent(film.made)}`} /> : first && <img src={`/api/media/${t.id}/thumb/${first.id}`} alt="" />}
      <h2>{PAGES[t.page]} 화면은 PC에서 열어 주세요</h2>
      <p>지금 상태는 “{state.stage}”입니다. 만든 내용은 저장되어 있고, PC에서 열면 그대로 이어집니다.</p>
      {data.view.board.length > 0 && <ol>{data.view.board.map((row) => <li key={row.id}><span>{clock(row.start)}</span>{row.text}</li>)}</ol>}
      <div>{film && <Button look="primary" size="large" onClick={() => t.go('done')}>완성 화면 보기</Button>}<Link href="/">내 영상으로 돌아가기</Link></div>
    </div>
  );
}

/** 멈춘 일. 까닭과 다음에 할 일을 보이고 이어서 하게 한다 */
function Stopped() {
  const {data: {job}, run} = useCurrent(), [hidden, hide] = useState<string | null>(null);
  if (!job || !['failed', 'interrupted', 'limited'].includes(job.state) || hidden === job.started) return null;
  // 작업실이 꺼져 멈춘 일에는 오류가 없다
  const {message, next} = job.error ?? {message: SITE ? '서버가 다시 시작되어 작업이 중간에 멈췄습니다' : '작업실이 꺼져 작업이 중간에 멈췄습니다', next: '지금까지 한 것은 저장되어 있습니다. 이어서 할 수 있습니다.'}, {kind, options} = job.resume ?? {kind: job.kind, options: {}};
  return (
    <div className={css.stopped} role="alert">
      <Icon name="warn" /><p><b>{message}</b> {next}{job.resets_at && ` ${timeText(job.resets_at)}에 초기화됩니다.`}</p>
      <Button size="small" icon="play" onClick={() => run(kind, options)}>이어서 하기</Button>
      <IconButton icon="x" label="알림 닫기" onClick={() => hide(job.started)} />
    </div>
  );
}

function Cost() {
  const {data: {usage}} = useCurrent(), [open, setOpen] = useState(false), [, go] = useLocation(), plan = usePlan().data, ai = useSettings().data?.settings.ai, needed = !SITE && (!ai || usesClaude(ai));
  const now = plan?.limits?.find((l) => l.kind === 'session');
  return (
    <>
      <button type="button" className={css.cost} onClick={() => setOpen(true)} title="사용량 보기">
        <span>{ai && ai.main.maker !== 'claude' ? nameOf(ai.main) : SITE ? 'AI 선택 전' : now ? <>Claude 5시간 <b>{Math.round(now.percent)}%</b></> : plan ? 'Claude 확인 불가' : 'Claude 사용량'}</span>
        <span>이 영상 <b>{moneyText(usage)}</b></span>
      </button>
      {open && (
        <Dialog title="사용량" width={560} onClose={() => setOpen(false)}
          foot={<><Button look="primary" onClick={() => setOpen(false)}>닫기</Button><span className={ui.gap} /><Button onClick={() => go('/settings')}>전체 사용량 보기</Button></>}>
          {needed && <><h3 className={ui.label}>Claude 구독 {plan?.limits && <span className={ui.s} style={{fontWeight: 400}}>{timeText(plan.at)} 기준, 계정 전체</span>}</h3>
          {plan ? <PlanMeters plan={plan} needed /> : <p className={ui.s}>아직 확인하지 않았습니다. 전체 사용량 보기를 누르면 확인합니다.</p>}</>}
          <h3 className={ui.label} style={needed ? {marginTop: 18} : undefined}>이 영상</h3>
          <table className={css.bill}><tbody>
            {(!SITE || usage.claude.calls > 0) && <tr><td>Claude 호출 {usage.claude.calls}회, {tokens(usage.claude.tokens)}</td><td>구독에 포함</td></tr>}
            {usage.others.map((x) => <tr key={x.maker}><td>{NAME[x.maker]} 호출 {x.calls}회, {tokens(x.tokens)}</td><td>{x.maker === 'gemini' ? '무료' : moneyText(x)}</td></tr>)}
            {usage.speakers.map((x) => <tr key={x.maker}><td>{NAME[x.maker]} 음성 {x.calls}개, {x.chars.toLocaleString('ko')}자</td><td>{moneyText(x)}</td></tr>)}
            {usage.web > 0 && <tr><td>Tavily 웹 검색 {usage.web}회</td><td>무료 횟수에 포함</td></tr>}
            <tr><td>자료 검색 {usage.searches}회</td><td>0원</td></tr>
            <tr><td>기본 더빙 {usage.voices}개, {HERE}</td><td>0원</td></tr>
            <tr><td>영상 만들기, {HERE}(Remotion)</td><td>0원</td></tr>
            <tr><td>이 영상의 비용</td><td>{moneyText(usage)}</td></tr>
          </tbody></table>
        </Dialog>
      )}
    </>
  );
}

/* ───────── 타임라인 ───────── */

const Player = ({text}: {text: string}) => (
  <div className={css.player}><button type="button" className={css.play} disabled aria-label="재생"><Icon name="play" /></button><span><b>0:00</b><span className={ui.s}> / {text}</span></span></div>
);

/** 구성이 생기기 전에는 빈 칸만 보인다 */
export const EmptyStrip = ({seconds, count, started}: {seconds: number; count: number; started?: boolean}) => (
  <div className={css.bar} data-sheet="">
    <Player text={`약 ${clock(seconds)}`} />
    <div className={css.track}><p>{started ? `타임라인. 약 ${count}개 장면이 들어갑니다` : '타임라인. 구성을 만들면 여기에 화면이 순서대로 채워집니다'}</p><div className={css.slots} style={{'--space': count > 60 ? '1px' : '3px'} as CSSProperties}>{Array.from({length: count}, (_, i) => <span key={i} />)}</div></div>
  </div>
);

export type Clip = {id: string; start: number; seconds: number; label: string; /** 없으면 빈 칸이다 */ text?: [string, string]};
/** 자료와 음성이 생기기 전의 구간과 문장. 시각은 어림값이라 "예상"을 붙인다 */
export function Strip({sections, clips, total, at, onPick}: {sections: {id: string; name: string; start: number; seconds: number}[]; clips: Clip[]; total: number; at?: string; onPick?: (id: string) => void}) {
  const place = (start: number, seconds: number, gap = 0) => ({left: `${(start / total) * 100}%`, width: `calc(${(seconds / total) * 100}% - ${gap}px)`});
  const inside = ({text}: Clip) => text && <span>{text[0]}<br />{text[1]}</span>;
  return (
    <div className={css.bar} data-sheet="">
      <Player text={`약 ${clock(total)}`} />
      <div className={css.track}>
        <div className={css.sections}>{sections.map((s) => <span key={s.id} style={place(s.start, s.seconds)}><b>예상 {clock(s.start)}</b> {s.name}</span>)}</div>
        <div className={css.clips}>{clips.map((c, i) => onPick
          ? <button key={c.id} type="button" className={c.text ? undefined : css.empty} style={place(c.start, c.seconds, 2)} aria-current={c.id === at} aria-label={`${i + 1}번 문장, ${clock(c.start)}`} title={c.label} onClick={() => onPick(c.id)}>{inside(c)}</button>
          : <span key={c.id} className={c.text ? undefined : css.empty} style={place(c.start, c.seconds, 2)} title={c.label}>{inside(c)}</span>)}</div>
      </div>
    </div>
  );
}
