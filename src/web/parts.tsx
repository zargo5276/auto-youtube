import {useEffect, useRef, useState, type KeyboardEvent, type ReactNode} from 'react';
import {FIELDS, type Field} from '../brief.ts';
import {act, server, upload, useJoined} from './api.ts';
import type {SaveState} from './autosave.ts';
import css from './parts.module.css';
import {useCurrent, type Media} from './project.tsx';
import {Button, clock, cx, Dialog, Icon, IconButton, Segmented, Spinner, toast, ui, type IconName} from './ui.tsx';

/** 제작 화면들이 함께 쓰는 부품 */
export {css as part};

export const SOURCES = {commons: '위키미디어', nasa: 'NASA', pixabay: 'Pixabay', mine: '내 파일', made: '직접 제작', music: '배경 음악', effect: '효과음'} as const;
export const RELATIONS = {real: '실제 자료', related: '관련 자료', reference: '참고 화면'} as const;
/** 고른 자료의 종류 */
export const KINDS: Record<Media['kind'], [string, IconName]> = {photo: ['사진', 'photo'], clip: ['영상 클립', 'video'], map: ['지도', 'map'], document: ['문서', 'doc'], number: ['큰 숫자', 'num']};
const METHODS: Record<string, [string, IconName]> = {find: ['사진', 'photo'], map: ['지도', 'map'], route: ['지도 경로', 'map'], document: ['문서', 'doc'], number: ['큰 숫자', 'num']};

/** AI가 쓴 글에는 무엇을 바탕으로 썼는지 붙인다 */
export const AiNote = ({children}: {children: ReactNode}) => <span className={css.ai}>{children}</span>;

/** AI로 만든 자료는 어디에서나 그렇다고 적는다 */
export const AiMark = ({of: m}: {of: Media}) => <span className={cx(ui.tag, css.made)}>{m.kind === 'clip' ? 'AI 영상' : 'AI 이미지'}</span>;
export const Relation = ({of: m}: {of: Media}) => {
  if (m.ai) return <AiMark of={m} />;
  if (m.source === 'mine') return <span className={cx(ui.tag, css.mine)}>내 자료</span>;
  return m.relation && m.relation !== 'off' ? <span className={cx(ui.tag, css[m.relation])}>{RELATIONS[m.relation]}</span> : null;
};
export const Thumb = ({of: m, bare, children}: {of: Media; /** 표시 없이 그림만 */ bare?: boolean; children?: ReactNode}) => {
  const {id} = useCurrent();
  return (
    <span className={css.thumb}>
      {m.thumb && <img src={`/api/media/${id}/thumb/${m.id}`} alt="" loading="lazy" className={m.drawn ? css.drawn : undefined} />}
      {!bare && <span className={css.kind}><Relation of={m} /></span>}
      {!bare && m.kind === 'clip' && <span className={cx(ui.tag, ui.tagDark, css.film)}><Icon name="video" />{m.seconds ? clock(m.seconds) : '영상 클립'}</span>}
      {children}
    </span>
  );
};
/** 아직 자료를 찾지 않은 장면 */
export const plannedText = (method = 'find', clip = false): [string, string] => [clip ? '영상 클립' : (METHODS[method] ?? METHODS.find!)[0], method === 'find' ? '검색 예정' : '제작 예정'];
export const Planned = ({method = 'find', clip}: {method?: string; clip?: boolean}) => {
  const [name, state] = plannedText(method, clip);
  return <span className={css.planned}><Icon name={clip ? 'video' : (METHODS[method] ?? METHODS.find!)[1]} /><span>{name}<br />{state}</span></span>;
};
export const Bones = ({widths}: {widths: string[]}) => <>{widths.map((width, i) => <span key={i} className={css.bone} style={{width}} />)}</>;

export const Todo = ({steps, at}: {steps: string[]; at: number}) => (
  <ol className={css.todo}>{steps.map((name, i) => (
    <li key={name} className={i < at ? css.did : i === at ? css.now : undefined}><em>{i < at ? <Icon name="check" /> : i + 1}</em><span>{name}</span>{i === at && <Spinner />}</li>
  ))}</ol>
);

export function Radio({checked, onPick, children, disabled}: {checked: boolean; onPick: () => void; children: ReactNode; disabled?: boolean}) {
  return <button type="button" className={css.radio} role="radio" aria-checked={checked} disabled={disabled} onClick={onPick}><span className={css.dot} /><span>{children}</span></button>;
}
export function Tabs<T extends string>({value, options, onChange}: {value: T; options: readonly {value: T; text: string; icon?: IconName}[]; onChange: (value: T) => void}) {
  return (
    <div className={css.tabs} role="tablist">{options.map((o) => (
      <button key={o.value} type="button" role="tab" aria-selected={o.value === value} onClick={() => onChange(o.value)}>{o.icon && <Icon name={o.icon} />}{o.text}</button>
    ))}</div>
  );
}

/** 분야 고르기. 여러 개를 고를 수 있다 */
export const FieldChips = ({picked, onChange}: {picked: readonly Field[]; onChange: (next: Field[]) => void}) => <div className={css.chips} role="group" aria-label="분야">{FIELDS.map((f) => <button key={f} type="button" aria-pressed={picked.includes(f)} onClick={() => onChange(picked.includes(f) ? picked.filter((x) => x !== f) : [...picked, f])}>{f}</button>)}</div>;

/** AI에게 말로 시키는 칸 */
export function Ask({placeholder, busy, onSend}: {placeholder: string; busy: boolean; onSend: (text: string) => void}) {
  const [text, setText] = useState('');
  const send = () => { if (text.trim() && !busy) { onSend(text.trim()); setText(''); } };
  return (
    <div className={css.row} style={{flex: 1}}>
      <input className={ui.input} aria-label="AI에게 요청하기" placeholder={placeholder} value={text} maxLength={500} onChange={(e) => setText(e.target.value)} onKeyDown={(e: KeyboardEvent) => { if (e.key === 'Enter' && !e.nativeEvent.isComposing) send(); }} />
      {busy ? <Spinner /> : <IconButton icon="up" label="보내기" className={css.send} disabled={!text.trim()} onClick={send} />}
    </div>
  );
}

/**
 * 고치는 동안의 글을 붙들고 있다가 잠깐 멈추거나 칸을 떠날 때 저장한다.
 * 저장하지 못하면 고친 글을 그대로 둔다. 쓰는 동안 서버의 글이 바뀌어도 덮지 않는다.
 * leave는 창을 닫거나 새로 고칠 때 기다리지 않고 바로 보내는 길이다. 없으면 이 화면에만 두는 글이다.
 */
export function useDraft(value: string, commit: (text: string) => Promise<boolean>, leave?: (text: string) => void) {
  const [draft, setDraft] = useState<string | null>(null), latest = useRef<string | null>(null), timer = useRef(0), save = useRef(commit), last = useRef(leave), {report} = useCurrent(), joined = useJoined(), key = useRef(Symbol()).current;
  save.current = commit;
  last.current = leave;
  const say = (state: SaveState) => { if (last.current) report(key, state); };
  const flush = useRef(async () => {
    clearTimeout(timer.current);
    const text = latest.current;
    if (text === null) return;
    if (!(await save.current(text))) return say(text.trim() ? 'failed' : 'saving');
    if (latest.current === text) { latest.current = null; setDraft(null); say('saved'); }
  }).current;
  useEffect(() => {
    const now = () => { if (latest.current !== null) last.current?.(latest.current); };
    addEventListener('pagehide', now);
    return () => { removeEventListener('pagehide', now); void flush().finally(() => say('saved')); };
  }, [flush]);
  useEffect(() => { void flush(); }, [flush, joined]);
  return {
    text: draft ?? value, flush,
    change(text: string) { latest.current = text; setDraft(text); say('saving'); clearTimeout(timer.current); timer.current = window.setTimeout(flush, 700); },
  };
}
export function Bare({label, value, big, onCommit, onLeave}: {label: string; value: string; big?: boolean; onCommit: (text: string) => Promise<boolean>; onLeave: (text: string) => void}) {
  const {text, change, flush} = useDraft(value, async (next) => (next.trim() ? onCommit(next) : true), (next) => { if (next.trim()) onLeave(next); });
  return <textarea className={css.bare} rows={1} style={big ? {fontSize: 16, fontWeight: 600} : undefined} aria-label={label} value={text} onChange={(e) => change(e.target.value.replace(/\n/g, ' '))} onBlur={flush} />;
}

/* ───────── 찾을 곳 ───────── */

type Place = 'commons' | 'nasa' | 'pixabay';
const PLACES: {id: Place; about: string}[] = [{id: 'commons', about: '실제 인물, 장소, 옛날 사진에 강합니다'}, {id: 'nasa', about: '우주 주제에만 사용합니다'}, {id: 'pixabay', about: '음식, 도시처럼 흔한 장면을 찾을 때 씁니다'}];
export function usePlaces(): {auto: boolean; ids: Place[]} {
  const {data: {asks, research}} = useCurrent(), auto = asks.sources === 'auto';
  // NASA는 조사할 때 우주 주제로 보고 찾았을 때만 쓴다
  return {auto, ids: PLACES.map((p) => p.id).filter((id) => (auto ? id !== 'nasa' || research.searches.some((s) => s.source === 'nasa') : (asks.sources as string[]).includes(id)))};
}
export function Places() {
  const {setPlaces} = useCurrent(), {auto, ids} = usePlaces();
  return (
    <>
      <Segmented wide label="찾을 곳" value={auto ? 'auto' : 'pick'} options={[{value: 'auto', text: '자동 추천'}, {value: 'pick', text: '직접 선택'}]} onChange={(v) => setPlaces({sources: v === 'auto' ? 'auto' : ['commons']})} />
      <div style={{marginTop: 6}}>{PLACES.map(({id, about}) => <label key={id} className={css.checkbox}><input type="checkbox" disabled={auto} checked={ids.includes(id)} onChange={() => setPlaces({sources: ids.includes(id) ? ids.filter((x) => x !== id) : [...ids, id]})} /><span><b>{SOURCES[id]}</b><small>{about}</small></span></label>)}</div>
    </>
  );
}
export const PlacesDialog = ({onClose}: {onClose: () => void}) => <Dialog title="찾을 곳" width={480} onClose={onClose} foot={<Button look="primary" onClick={onClose}>확인</Button>}><Places /></Dialog>;

/* ───────── 자료를 더하는 창 ───────── */

/** 참고할 글: 주소를 넣거나 글을 붙여넣는다 */
export function SourceDialog({onClose}: {onClose: () => void}) {
  const {id, settle, refresh} = useCurrent(), [url, setUrl] = useState(''), [text, setText] = useState(''), [busy, setBusy] = useState(false);
  const add = async () => {
    setBusy(true);
    await settle();
    const made = await act(server.projects[':p'].sources.$post({param: {p: id}, json: url.trim() ? {url: url.trim()} : {text: text.trim()}}));
    setBusy(false);
    if (!made) return;
    await refresh();
    toast(made.materials.length ? `글을 추가했습니다. 사용할 수 있는 근거 ${made.materials.length}개를 찾았습니다` : '글을 추가했습니다');
    onClose();
  };
  return (
    <Dialog title="참고할 글 추가" width={640} onClose={onClose}
      foot={<><Button look="primary" icon="check" disabled={busy || !(url.trim() || text.trim().length >= 20)} onClick={add}>추가</Button><Button onClick={onClose}>취소</Button>{busy && <><Spinner told /><span className={ui.s}>글을 읽고 있습니다</span></>}</>}>
      <p>대본의 근거로 쓸 글입니다. 웹 페이지 주소를 넣거나 글을 직접 붙여넣어 주세요.</p>
      <label className={ui.label} style={{marginTop: 14}} htmlFor="source-url">웹 페이지 주소</label>
      <input id="source-url" className={ui.input} placeholder="https://" value={url} disabled={Boolean(text.trim())} onChange={(e) => setUrl(e.target.value)} />
      <label className={ui.label} style={{marginTop: 14}} htmlFor="source-text">직접 붙여넣기</label>
      <textarea id="source-text" className={ui.input} rows={7} placeholder="20자 이상 붙여넣어 주세요" value={text} disabled={Boolean(url.trim())} onChange={(e) => setText(e.target.value)} />
    </Dialog>
  );
}

/** 내 사진과 영상 클립 */
export function FileDialog({onClose, onAdded}: {onClose: () => void; /** 넣은 첫 파일의 번호 */ onAdded?: (id: string) => void}) {
  const {id, refresh} = useCurrent(), [files, setFiles] = useState<File[]>([]), [allowed, setAllowed] = useState(false), [busy, setBusy] = useState(false), sending = useRef<AbortController | null>(null);
  /** 창을 닫으면 보내던 것과 서버가 바꾸던 것을 멈춘다. 이미 들어간 파일은 남는다 */
  const close = () => { sending.current?.abort(); onClose(); };
  const add = async () => {
    const stop = sending.current = new AbortController();
    setBusy(true);
    const made: string[] = [];
    for (const file of files) { if (stop.signal.aborted) break; const added = await upload(id, file, allowed, '', undefined, stop.signal); if (added) made.push(added); }
    setBusy(false);
    await refresh();
    if (stop.signal.aborted) { toast(made.length ? `파일 추가를 취소했습니다. 먼저 들어간 ${made.length}개는 남아 있습니다` : '파일 추가를 취소했습니다'); return; }
    if (made[0]) { onAdded?.(made[0]); toast(`내 파일 ${made.length}개를 추가했습니다`); onClose(); }
  };
  return (
    <Dialog title="내 파일 추가" onClose={close} foot={<><Button look="primary" icon="check" disabled={busy || !files.length || !allowed} onClick={add}>추가</Button><Button onClick={close}>취소</Button>{busy && <><Spinner told /><span className={ui.s}>파일을 넣고 있습니다. 영상은 형식을 바꾸느라 몇 분 걸릴 수 있습니다</span></>}</>}>
      <p>JPG, PNG 사진이나 MP4, MOV, WebM 영상 클립을 넣을 수 있습니다. 파일 하나는 500MB까지입니다.</p>
      <input type="file" multiple accept="image/jpeg,image/png,video/mp4,video/quicktime,video/webm" aria-label="파일 선택" style={{margin: '14px 0', width: '100%'}} onChange={(e) => setFiles([...(e.target.files ?? [])])} />
      <label className={css.checkbox}><input type="checkbox" checked={allowed} onChange={(e) => setAllowed(e.target.checked)} /><span>직접 찍었거나 사용 허락을 받은 자료입니다</span></label>
    </Dialog>
  );
}
