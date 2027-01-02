import {useEffect, useLayoutEffect, useRef, useSyncExternalStore, type ButtonHTMLAttributes, type CSSProperties, type ReactNode} from 'react';
import {createPortal} from 'react-dom';
import css from './ui.module.css';

/** 여러 화면이 함께 쓰는 부품. 모양은 1.3 시안을 따른다 */
export {css as ui};
export const cx = (...names: (string | false | undefined)[]) => names.filter(Boolean).join(' ');

/* ───────── 아이콘: 20×20 칸에 직접 그렸다 ───────── */

const ICONS = {
  film: 'M3 4h14v12H3zM3 8h14M3 12h14M7 4v4M7 12v4M13 4v4M13 12v4',
  plus: 'M10 4v12M4 10h12',
  user: 'M10 3.5a3.2 3.2 0 1 0 0 6.4 3.2 3.2 0 0 0 0-6.4zM3.8 16.5a6.2 6.2 0 0 1 12.4 0',
  note: 'M7 14.5a2 2 0 1 1-1.2-1.8V5l9-2v9.5a2 2 0 1 1-1.2-1.8V6.6L7 8z',
  sound: 'M3.5 8v4H6l4 3V5L6 8zM13 7.5a3.5 3.5 0 0 1 0 5M15.5 5.5a6.5 6.5 0 0 1 0 9',
  mic: 'M10 3a2.5 2.5 0 0 1 2.5 2.5v4a2.5 2.5 0 0 1-5 0v-4A2.5 2.5 0 0 1 10 3zM5 9.5a5 5 0 0 0 10 0M10 14.5V17M7 17h6',
  frame: 'M3 4h14v12H3zM6 13h8M12.5 7h1.5',
  gear: 'M4 6h7M15 6h1M4 14h1M9 14h7M13 4v4M7 12v4',
  check: 'M4 10.5l4 4 8-9',
  warn: 'M10 3.5l7.5 13h-15zM10 8.5v3.5M10 14.3v.1',
  x: 'M5 5l10 10M15 5L5 15',
  play: 'M6 4l10 6-10 6z',
  undo: 'M7 5L3.5 8.5 7 12M4 8.5h8a4 4 0 0 1 0 8H9',
  redo: 'M13 5l3.5 3.5L13 12M16 8.5H8a4 4 0 0 0 0 8h3',
  search: 'M9 4a5 5 0 1 0 0 10A5 5 0 0 0 9 4zM12.7 12.7L17 17',
  photo: 'M3 4h14v12H3zM3 13l4-4 4 4 2-2 4 3M13 7.2v.1',
  doc: 'M5 3h7l3 3v11H5zM12 3v3h3M7.5 10h5M7.5 13h5',
  copy: 'M7 7h9v9H7zM4 13V4h9',
  grid: 'M3.5 3.5h5.5v5.5H3.5zM11 3.5h5.5v5.5H11zM3.5 11h5.5v5.5H3.5zM11 11h5.5v5.5H11z',
  list: 'M4 5h12M4 10h12M4 15h12',
  cr: 'M8 5l5 5-5 5',
  cl: 'M12 5l-5 5 5 5',
  cd: 'M5 8l5 5 5-5', cu: 'M5 12l5-5 5 5',
  clock: 'M10 3a7 7 0 1 0 0 14 7 7 0 0 0 0-14zM10 6v4.5l3 1.5',
  pen: 'M4 16l1-4 8-8 3 3-8 8zM11.5 5.5l3 3',
  trash: 'M4 6h12M8 6V4h4v2M6 6l1 11h6l1-11',
  land: 'M2.5 5.5h15v9h-15z',
  port: 'M6 2.5h8v15H6z',
  info: 'M10 3a7 7 0 1 0 0 14 7 7 0 0 0 0-14zM10 9v4.5M10 6.5v.1',
  fold: 'M3 5.5h5l1.5 2H17V16H3z',
  more: 'M5 10v.1M10 10v.1M15 10v.1',
  video: 'M3 5h10v10H3zM13 9l4-2.5v7L13 11',
  map: 'M3 5l5-2 4 2 5-2v12l-5 2-4-2-5 2zM8 3v12M12 5v12',
  num: 'M4 6l2-1.5V15M9.5 7a2.5 2.5 0 1 1 4.5 1.5L9.5 15H15',
  up: 'M10 16V5M5 9.5l5-5 5 5',
  link: 'M8.5 11.5l3-3M7 9l-2 2a2.8 2.8 0 0 0 4 4l2-2M13 11l2-2a2.8 2.8 0 0 0-4-4L9 7',
  drag: 'M7.5 5v.1M12.5 5v.1M7.5 10v.1M12.5 10v.1M7.5 15v.1M12.5 15v.1',
  next: 'M5 5l7 5-7 5zM15 5v10',
  pause: 'M6 4h3v12H6zM11 4h3v12h-3z',
  cut: 'M10 3v14M6 6l-3 4 3 4M14 6l3 4-3 4',
  eye: 'M2.5 10S5.5 5 10 5s7.5 5 7.5 5-3 5-7.5 5-7.5-5-7.5-5zM10 8a2 2 0 1 0 0 4 2 2 0 0 0 0-4z',
  chat: 'M3 4.5h14v9H9l-4 3v-3H3zM6.5 8h7M6.5 10.5h4',
  flag: 'M5 17V3.5h9.5L12.5 7l2 3.5H5',
  swap: 'M4 7h11l-3-3M16 13H5l3 3',
  lock: 'M5 9h10v8H5zM7 9V6.5a3 3 0 0 1 6 0V9', unlock: 'M5 9h10v8H5zM7 9V6.5a3 3 0 0 1 5.8-1', again: 'M15.5 7A6 6 0 1 0 16 11M15.5 3.5V7H12',
  prev: 'M15 5l-7 5 7 5zM5 5v10',
  down: 'M10 4v9M6 9.5l4 4 4-4M4 16.5h12',
  keys: 'M2.5 5.5h15v9h-15zM5.5 8.5v.1M8.5 8.5v.1M11.5 8.5v.1M14.5 8.5v.1M6.5 11.5h7',
  split: 'M10 3v14M3 7h4v6H3M17 7h-4v6h4',
  text: 'M4 6V4h12v2M10 4v12M7.5 16h5', menu: 'M3 5h14M3 10h14M3 15h14',
  file: 'M3 5.5h5l1.5 2H17V16H3z',
} as const;
export type IconName = keyof typeof ICONS;
export const Icon = ({name, size}: {name: IconName; size?: number}) => (
  <svg className={css.icon} viewBox="0 0 20 20" aria-hidden="true" style={size ? {width: size, height: size} : undefined}><path d={ICONS[name]} /></svg>
);
/** 도는 고리. 움직임을 줄이면 멈춘 고리 대신 글로 알린다. 옆에 이미 무엇을 하는지 적혀 있으면 told를 주어 고리만 뺀다 */
export const Spinner = ({told}: {told?: boolean}) => <span className={cx(css.spin, told && css.told)} role="status" aria-label="진행 중"><i>진행 중</i></span>;

/* ───────── 버튼과 고르기 ───────── */

type ButtonProps = ButtonHTMLAttributes<HTMLButtonElement> & {icon?: IconName; /** line은 테두리만 있는 버튼 */ look?: 'primary' | 'warn' | 'ghost' | 'on' | 'line'; size?: 'small' | 'large'};
export const Button = ({icon, look, size, className, children, ...rest}: ButtonProps) => (
  <button type="button" className={cx(css.button, look && css[look], size && css[size], className)} {...rest}>{icon && <Icon name={icon} />}{children}</button>
);
export const IconButton = ({icon, label, className, ...rest}: Omit<ButtonProps, 'children'> & {icon: IconName; label: string}) => (
  <button type="button" className={cx(css.iconButton, className)} aria-label={label} title={label} {...rest}><Icon name={icon} /></button>
);

export function Segmented<T extends string | number>({label, value, options, wide, square, onChange}: {wide?: boolean; /** 두 줄에 둘씩 */ square?: boolean; label: string; value: T; options: readonly {value: T; text: string; icon?: IconName}[]; onChange: (value: T) => void}) {
  // 숫자로 따로 정한 값처럼 고를 것 가운데 없으면 아무것도 고르지 않은 모습이다
  const at = options.findIndex((o) => o.value === value);
  return (
    <div className={cx(css.segmented, wide && css.wide, square && css.square, at < 0 && css.unset)} role="group" aria-label={label} style={{'--count': options.length, '--at': Math.max(0, at)} as CSSProperties}>
      {options.map((o) => (
        <button key={o.value} type="button" aria-pressed={o.value === value} onClick={() => onChange(o.value)}>{o.icon && <Icon name={o.icon} />}{o.text}</button>
      ))}
    </div>
  );
}

/* ───────── 알림과 창 ───────── */

export const Notice = ({title, tone, icon = 'info', children}: {title: string; tone?: 'ask' | 'bad'; icon?: IconName; children?: ReactNode}) => (
  <div className={cx(css.notice, tone === 'ask' && css.noticeAsk, tone === 'bad' && css.noticeBad)} role={tone === 'bad' ? 'alert' : undefined}><Icon name={icon} /><div><b>{title}</b>{children}</div></div>
);

export function Dialog({title, width, foot, onClose, children}: {title: string; width?: number; foot?: ReactNode; onClose: () => void; children: ReactNode}) {
  const ref = useRef<HTMLDialogElement>(null);
  // 창이 열리고 닫히면 알림도 그 창의 안이나 밖으로 옮겨 간다
  useEffect(() => { ref.current?.showModal(); tell({}); return () => tell({}); }, []);
  return (
    <dialog ref={ref} data-paper="" className={css.dialog} style={width ? {width} : undefined} aria-label={title} onClose={onClose}>
      <div className={css.dialogHead}><h2>{title}</h2><span className={css.gap} /><IconButton icon="x" label="닫기" onClick={onClose} /></div>
      <div className={css.dialogBody}>{children}</div>
      {foot && <div className={css.dialogFoot}>{foot}</div>}
    </dialog>
  );
}

type Message = {text: string; undo?: () => void};
/** 알림 둘: 잘된 일은 잠깐 뜨고, 안 된 일은 닫을 때까지 남는다 */
let told: {said: Message | null; failed: Message | null} = {said: null, failed: null}, timer = 0;
const watchers = new Set<() => void>();
function tell(next: Partial<typeof told>) {
  told = {...told, ...next};
  for (const watcher of watchers) watcher();
}
/** 화면 아래에 잠깐 뜨는 알림. undo를 주면 "되돌리기"가 함께 나온다 */
export function toast(text: string, undo?: () => void) {
  tell({said: {text, undo}});
  clearTimeout(timer);
  timer = window.setTimeout(() => tell({said: null}), undo ? 8000 : 4200);
}
/** 안 된 일과 그다음에 할 일. 읽기 전에 사라지지 않게 닫을 때까지 둔다 */
export const alarm = (text: string) => tell({failed: {text}});
/** 열린 창 밖의 것은 누를 수 없어서, 창이 열려 있으면 알림을 그 창 안에 그린다 */
export function Toast() {
  const {said, failed} = useSyncExternalStore((watcher) => { watchers.add(watcher); return () => void watchers.delete(watcher); }, () => told), ref = useRef<HTMLDivElement>(null);
  const over = [...document.querySelectorAll<HTMLElement>('dialog[open]')].at(-1) ?? document.body;
  useLayoutEffect(() => {
    const el = ref.current!;
    // 알림이 든 창이 같은 때 닫혔다. 창이 닫히며 부르는 tell이 밖에 다시 그린다
    if (!el.isConnected) return;
    // 나중에 열린 것이 위에 놓이므로 말이 바뀔 때마다 다시 올린다
    if (el.matches(':popover-open')) el.hidePopover();
    if (said || failed) el.showPopover();
  }, [said, failed, over]);
  return createPortal(
    <div ref={ref} popover="manual" className={css.toasts}>
      <div role="alert">{failed && <p key={failed.text} className={cx(css.toast, css.toastBad)}><Icon name="warn" /><span>{failed.text}</span><button type="button" onClick={() => tell({failed: null})}>닫기</button></p>}</div>
      <div role="status">{said && <p key={said.text} className={css.toast}><span>{said.text}</span>{said.undo && <button type="button" onClick={() => { said.undo?.(); tell({said: null}); }}>되돌리기</button>}</p>}</div>
    </div>, over);
}

/* ───────── 글로 바꾸기 ───────── */

export const clock = (seconds: number) => `${Math.floor(seconds / 60)}:${String(Math.floor(seconds % 60)).padStart(2, '0')}`;
export const formatName = {long: '가로', short: '세로'} as const;
export const comma = (n: number) => n.toLocaleString('ko');
export const tokens = (n: number) => (n < 10_000 ? `${comma(n)} 토큰` : `약 ${comma(Math.round(n / 10_000))}만 토큰`);

export function dayText(at: string) {
  const d = new Date(at), today = new Date(), day = (x: Date) => new Date(x.getFullYear(), x.getMonth(), x.getDate()).getTime();
  const ago = Math.round((day(today) - day(d)) / 86_400_000);
  if (ago === 0) return '오늘';
  if (ago === 1) return '어제';
  return `${d.getFullYear() >= today.getFullYear() ? '' : `${d.getFullYear()}년 `}${d.getMonth() + 1}월 ${d.getDate()}일`;
}
export const timeText = (at: string) => new Date(at).toLocaleTimeString('ko', {hour: '2-digit', minute: '2-digit', hour12: false});
export function sizeText(bytes: number) {
  if (bytes < 1024 ** 2) return `${comma(Math.ceil(bytes / 1024))}KB`;
  return bytes < 1024 ** 3 ? `${comma(Math.round(bytes / 1024 ** 2))}MB` : `${(bytes / 1024 ** 3).toFixed(1)}GB`;
}
