import {useQuery} from '@tanstack/react-query';
import {useEffect, useRef, useState, useSyncExternalStore, type ReactNode} from 'react';
import {useLocation, useSearch} from 'wouter';
import {lineOf, READ, shapeFrom, take, type Field, type FromVideo, type Option, type Reading, type Shape, type Told} from '../../draft.ts';
import {BASIC, LIMITS, type Side} from '../../look.ts';
import type {Project, Template} from '../../schema.ts';
import {LESSONS, readYoutube, startOf, WATCH, type LessonPart} from '../../youtube.ts';
import {act, client, measure, read, server, useHome, useProject, useSettings} from '../api.ts';
import {Sample, SamplePlayer} from '../film.tsx';
import {HomeFrame} from '../frame.tsx';
import {part, Tabs} from '../parts.tsx';
import {HERE} from '../site.ts';
import {Button, clock, cx, Icon, Notice, Segmented, sizeText, Spinner, toast, ui} from '../ui.tsx';
import {useAiNote} from './Ai.tsx';
import {NameDialog} from './EditTemplate.tsx';
import edit from './Edit.module.css';
import css from './NewTemplate.module.css';
import {TemplateFields} from './TemplateFields.tsx';

/** 템플릿 추가: 어떻게 시작하든 마지막은 같은 확인 화면이다. 값을 보면서 고치고 내 템플릿으로 저장한다 (docs/28 9장) */

export const CAPTION = '로켓은 그 빵까지 싣고 떠올랐습니다.', NO_IMAGES = '';
type How = 'words' | 'video' | 'youtube';
/** 고치고 있는 모양. first는 되돌아갈 처음 값이다 */
type Draft = {shape: Shape; first: Shape; name: string; from: NonNullable<Template['from']>};
type Made = {options: (Option & {fixed: boolean})[]; cannot: string | null; few: boolean; request: string; seen: Shape[]};
/** 영상에서 읽은 값과, 그 가운데 가져오지 않기로 한 칸 */
type Found = FromVideo & {name: string; off: Field[]};
/** 다른 화면에 다녀와도 받은 후보와 고치던 값이 남게 화면 밖에 둔다. 새로 고치면 사라진다 */
type Tube = NonNullable<Awaited<ReturnType<typeof readTube>>> & {off: Field[]; /** 쓰지 않기로 한 배울 점의 번호 */ skip: number[]};
type Kept = {how: How; /** AI의 답을 기다리는 중 */ busy: boolean; text: string; made: Made | null; /** 만드는 방법마다 따로 고친다. 오가도 섞이지 않는다 */ drafts: Record<How, Draft | null>; /** 고친 뒤 할 수 없다고 알려 온 것 */ told: string | null; video: Found | null; link: string; from: number; minutes: (typeof WATCH)[number]; watching: AbortController | null; failed: {message: string; next: string} | null; tube: Tube | null; /** 유튜브에서 얻은 두 결과 */ view: 'look' | 'story'};
const EMPTY: Kept = {how: 'words', busy: false, text: '', made: null, drafts: {words: null, video: null, youtube: null}, told: null, video: null, link: '', from: 0, minutes: 5, watching: null, failed: null, tube: null, view: 'look'}, watchers = new Set<() => void>();
let kept = EMPTY;
type Change = Partial<Kept> | ((s: Kept) => Partial<Kept>);
/** 화면을 떠난 뒤에 온 답도 여기에 남는다 */
const set = (change: Change) => { kept = {...kept, ...(typeof change === 'function' ? change(kept) : change)}; for (const w of watchers) w(); };
const setDraft = (how: How, change: (d: Draft) => Draft | null) => set((s) => (s.drafts[how] ? {drafts: {...s.drafts, [how]: change(s.drafts[how])}} : {}));
const useKept = () => useSyncExternalStore((w) => { watchers.add(w); return () => void watchers.delete(w); }, () => kept);

const readTube = (json: {url: string; from: number; minutes: (typeof WATCH)[number]}, signal: AbortSignal, onFail: (why: {message: string; next: string}) => void) => act(server.templates.youtube.$post({json}, {init: {signal}}), (e) => { if (!signal.aborted) onFail(e); });
const HOWS: readonly How[] = ['words', 'video', 'youtube'], BACK: Record<string, string> = {edit: '편집으로', directions: '방향으로', outline: '구성으로'};

export function NewTemplate() {
  const [, go] = useLocation(), query = new URLSearchParams(useSearch()), sent = query.get('p') ?? '', /** 주소에서 온 글이다. 양식(zod)은 화면에 싣지 않으므로 글자만 본다 */ project = /^[\w-]{1,40}$/.test(sent) ? sent : null, page = query.get('back') ?? 'edit', place = page in BACK ? page : 'edit', asked = query.get('how') as How;
  useEffect(() => { if (HOWS.includes(asked)) set({how: asked, ...(asked === 'youtube' && place !== 'edit' && {view: 'story'})}); }, [asked]);
  const s = useKept(), {how} = s, story = how === 'youtube' && s.tube !== null && s.view === 'story', draft = s.drafts[how], [side, setSide] = useState<Side>('landscape'), [naming, setNaming] = useState(false);
  const back = project ? `/p/${project}/${place}` : '/template', tryOn = project && place === 'edit';
  const save = async (name: string) => {
    const made = await act(server.templates.$put({json: {name, look: draft!.shape.look, pace_seconds: draft!.shape.pace, from: draft!.from}}));
    if (!made) return;
    client.setQueryData(['templates'], {templates: made.templates, broken: made.broken, used: made.used});
    if (how !== 'youtube') set((old) => ({drafts: {...old.drafts, [how]: null}, ...(how === 'words' ? {text: '', made: null, told: null} : how === 'video' ? {video: null} : {})}));
    toast('내 템플릿으로 저장했습니다. 만든 영상은 바뀌지 않습니다');
    go(tryOn || !project ? `${back}?template=${made.id}` : back);
  };
  return (
    <HomeFrame title={place === 'edit' ? '템플릿 추가' : '참고 영상 분석'} action={<Button icon="cl" onClick={() => go(back)}>{project ? BACK[place] : '목록으로'}</Button>}>
      <div className={cx(css.page, (!draft || story) && css.start)}>
        <aside className={cx(part.pane, part.left)} aria-label="만드는 방법"><div className={part.head}><h2>만드는 방법</h2></div><div className={part.scroll}>
          <div className={css.method}><Segmented label="만드는 방법" wide value={how} options={[{value: 'words', text: '말로 요청'}, {value: 'video', text: '영상 파일'}, {value: 'youtube', text: '유튜브 링크'}]} onChange={(to) => set({how: to})} /></div>
          <div hidden={how !== 'words'}><Words s={s} /></div>
          <div hidden={how !== 'video'}><Video s={s} /></div>
          <div hidden={how !== 'youtube'}><Youtube s={s} /></div>
        </div></aside>
        <section className={css.middle} data-sheet={story ? undefined : ''} aria-label="템플릿 미리보기">
          {how === 'youtube' && s.tube && <div className={css.bar}><Tabs value={s.view} onChange={(view) => set({view})} options={[{value: 'look', text: '모양', icon: 'frame'}, {value: 'story', text: '구성에서 배울 점', icon: 'list'}]} /></div>}
          {story ? <Story tube={s.tube!} project={project} onDone={project && place !== 'edit' ? () => go(back) : undefined} /> : draft ? <>
            <div className={css.bar}><h2>{draft.name || '새 템플릿'}</h2><span className={ui.gap} /><Segmented label="화면 방향" value={side} options={[{value: 'landscape', text: '가로', icon: 'land'}, {value: 'portrait', text: '세로', icon: 'port'}]} onChange={setSide} />{how === 'words' && s.made && <Button size="small" icon="cl" onClick={() => { setDraft(how, () => null); set({told: null}); }}>다른 후보 보기</Button>}</div>
            <Preview look={draft.shape.look} side={side} />
            <p className={ui.s} style={{marginTop: 12}}>예시 영상입니다. 저장한 뒤 내 영상에서 고르면 장면마다 이 모양으로 나옵니다.</p>
          </> : how === 'video' ? <Empty title="영상에서 모양만 가져옵니다">영상 파일을 올리면 장면 길이, 자막 위치와 배경, 색감, 화면 움직임, 전환을 {HERE}에서 분석해 템플릿의 값으로 옮깁니다. AI를 쓰지 않고, 영상 속의 글, 인물, 로고, 그림은 가져오지 않습니다.</Empty>
            : how === 'youtube' ? <Empty title="영상의 모양과 이야기 방식을 읽습니다">공개된 유튜브 영상의 주소를 넣으면 Gemini가 영상을 보고 두 가지를 알려 줍니다. 자막 위치, 색감, 장면 길이는 템플릿의 값으로 옮기고, 도입과 구성, 말투에서 배울 점은 골라서 내 영상의 구성과 대본에 반영합니다. 영상은 다운로드하지 않습니다.</Empty> : s.made ? <Options made={s.made} onPick={({name, why: _, fixed: __, ...shape}) => set({drafts: {...s.drafts, words: {shape, first: shape, name, from: {kind: 'words', text: s.made!.request}}}, text: '', told: null})} /> : <Empty title="어떤 느낌의 영상을 만들고 싶으세요?">색, 자막, 분위기를 편하게 적으면 서로 다른 후보 3개를 같은 예시 영상으로 보여 드립니다. 하나를 골라 고친 뒤 저장할 수 있습니다.</Empty>}
        </section>
        {draft && !story && <aside className={cx(part.pane, part.right)} aria-label="세부 설정">
          <div className={part.head}><h2>세부 설정</h2><span className={ui.gap} /><Button look="ghost" size="small" icon="undo" disabled={JSON.stringify(draft.shape) === JSON.stringify(draft.first)} onClick={() => { setDraft(how, (d) => ({...d, shape: d.first})); set((old) => ({...(how === 'video' && old.video && {video: {...old.video, off: []}}), ...(how === 'youtube' && old.tube && {tube: {...old.tube, off: []}})})); }}>처음 값으로</Button></div>
          <div className={part.scroll}><TemplateFields shape={draft.shape} side={side} onChange={(shape) => setDraft(how, (d) => ({...d, shape}))} /></div>
          <div className={part.foot}><Button look="primary" icon="check" onClick={() => setNaming(true)}>내 템플릿으로 저장</Button></div>
        </aside>}
      </div>
      {naming && <NameDialog title="내 템플릿으로 저장" first={draft?.name.slice(0, LIMITS.name)} note={tryOn ? '저장한 뒤 편집 화면에서 이 영상에 어울리는지 보고 적용합니다.' : '저장하면 새 영상과 편집 단계에서 고를 수 있습니다.'} onClose={() => setNaming(false)} onSave={save} />}
    </HomeFrame>
  );
}

const Empty = ({title, children}: {title: string; children: ReactNode}) => <div className={css.empty}><h2>{title}</h2><p>{children}</p>
  <div className={css.same} aria-hidden="true">{BASIC.slice(0, 4).map((x) => <span key={x.id}><Sample look={x.look} images={NO_IMAGES} caption={CAPTION} /><small>{x.name}</small></span>)}</div></div>;
/** 고른 방향을 크게 움직여 보이고, 다른 방향은 멈춘 한 장으로 곁에 둔다 */
function Preview({look, side}: {look: Shape['look']; side: Side}) {
  return side === 'landscape' ? <div className={css.pair}><div className={cx(ui.sample, css.big)} data-film><SamplePlayer look={look} images={NO_IMAGES} orientation="landscape" /></div><Sample look={look} images={NO_IMAGES} caption={CAPTION} orientation="portrait" /></div>
    : <div className={css.pair} style={{gridTemplateColumns: '300px minmax(0,360px)'}}><div className={css.big} style={{aspectRatio: '9/16'}} data-film><SamplePlayer look={look} images={NO_IMAGES} orientation="portrait" /></div><Sample look={look} images={NO_IMAGES} caption={CAPTION} /></div>;
}

/* ───────── 말로 요청 ───────── */

const EXAMPLES = ['옛날 신문 느낌, 자막은 아래 검은 띠로', '밝고 또렷하게, 숫자가 눈에 띄게', '조용한 다큐멘터리처럼 천천히', '사건 기록처럼 흑백으로 무겁게'];

function Words({s}: {s: Kept}) {
  const note = useAiNote('template'), {made, text, busy, drafts: {words: draft}} = s, ok = text.trim() !== '' && !busy;
  const ask = async (request: string, now?: Shape) => {
    set({busy: true});
    const before = now ? undefined : made?.seen.slice(-6).map(({look, pace}) => ({look, pace})), got = await act(server.templates.words.$post({json: {request, now: now && {look: now.look, pace: now.pace}, before}}));
    set({busy: false});
    if (!got) return;
    // 기다리는 사이 앞의 후보를 골라 고치고 있으면 그것을 닫지 않는다
    if (!now) return set((old) => ({made: {...got, request, seen: [...(made?.seen ?? []), ...got.options]}, told: old.drafts.words && `새 후보 ${got.options.length}개를 받았습니다. 고치던 값은 그대로 두었습니다. “다른 후보 보기”를 누르면 새 후보가 나오고, 고치던 값은 지워집니다.`}));
    const [o] = got.options;
    // 기다리는 사이 손으로 고친 값이 있으면 덮지 않는다
    set((old) => (!old.drafts.words || JSON.stringify(old.drafts.words.shape) !== JSON.stringify(now) ? {told: '기다리는 사이 값을 직접 고쳐 AI의 답을 넣지 않았습니다. 지금 값으로 다시 요청해 주세요.'} : {drafts: {...old.drafts, words: {...old.drafts.words, shape: {look: o!.look, pace: o!.pace}}}, /* 기다리는 사이 새로 적은 글은 남긴다 */ text: old.text.trim() === request ? '' : old.text, told: [got.cannot, o!.fixed && FIXED].filter(Boolean).join(' ') || null}));
  };
  const send = () => { if (ok) void ask(text.trim(), draft?.shape); };
  return (
    <div className={css.form}>
      <label className={part.field}><b>{draft ? '말로 더 고치기' : '원하는 느낌'}</b><textarea className={ui.input} rows={4} maxLength={LIMITS.request} aria-label={draft ? '고칠 내용' : '원하는 느낌'} placeholder={draft ? '예: 자막을 조금 더 크게, 배경은 더 진하게' : '예: 옛날 신문 느낌, 자막은 아래 검은 띠로'} value={text} onChange={(x) => set({text: x.target.value})} onKeyDown={(x) => { if (x.key === 'Enter' && !x.shiftKey && !x.nativeEvent.isComposing) { x.preventDefault(); send(); } }} /></label>
      <div className={css.row}><Button look={draft ? undefined : 'primary'} disabled={!ok} onClick={send}>{draft ? '고치기' : made ? '이 말로 다시 요청' : '후보 3개 만들기'}</Button>{busy && <><Spinner told /><span className={ui.s}>{draft ? '고치는 중' : '후보를 만드는 중'}</span></>}</div>
      {!draft && made && <Button size="small" icon="redo" disabled={busy} onClick={() => ask(made.request)}>같은 말로 다른 후보 3개</Button>}
      {draft && s.told && <Notice title="알려 드립니다">{s.told}</Notice>}
      <p className={ui.s}>{note}</p>
      {!draft && <div className={css.examples}><b>예시</b>{EXAMPLES.map((x) => <button key={x} type="button" onClick={() => set({text: x})}>{x}</button>)}</div>}
      <p className={ui.s}>글꼴은 Pretendard, 고운돋움, 고운바탕에서 고릅니다. 로고와 배경 이미지는 저장한 뒤 편집 단계에서 넣습니다.</p>
    </div>
  );
}

const FIXED = '글자가 잘 읽히도록 색이나 진하기를 맞췄습니다.';
/** 같은 예시 장면으로 견준다 */
const Options = ({made, onPick}: {made: Made; onPick: (o: Made['options'][number]) => void}) => (
  <>
    <div className={css.bar}><h2>“{made.request}”의 후보</h2></div>
    {made.cannot && <div style={{marginBottom: 14}}><Notice tone="ask" icon="warn" title="할 수 없는 것이 있습니다">{made.cannot}</Notice></div>}
    {made.few && <div style={{marginBottom: 14}}><Notice title={`서로 다른 후보를 ${made.options.length}개만 만들었습니다`}>더 보려면 다시 요청해 주세요.</Notice></div>}
    <div className={css.options}>{made.options.map((o, i) => (
      <section key={i} className={css.option} aria-label={o.name}>
        <Sample look={o.look} images={NO_IMAGES} caption={CAPTION} /><Sample look={o.look} images={NO_IMAGES} caption={CAPTION} orientation="portrait" />
        <div><h3>{o.name}</h3><p>{o.why}</p><p className={ui.s}>{lineOf(o)}{o.fixed && `. ${FIXED}`}</p><Button look="primary" onClick={() => onPick(o)}>이 후보로 고치기</Button></div>
      </section>
    ))}</div>
  </>
);

/* ───────── 영상 파일 ───────── */

const ACCEPT = 'video/mp4,video/quicktime,video/webm,video/x-matroska,.mp4,.mov,.m4v,.webm,.mkv';
function Video({s: {video, drafts: {video: draft}}}: {s: Kept}) {
  const [file, setFile] = useState<File | null>(null), [allowed, setAllowed] = useState(false), [over, setOver] = useState(false), [busy, setBusy] = useState(false), [failed, setFailed] = useState<{message: string; next: string} | null>(null), stop = useRef<AbortController | null>(null), input = useRef<HTMLInputElement>(null);
  const now = useQuery({queryKey: ['measuring'], queryFn: () => read(server.templates.video.$get()), enabled: busy, refetchInterval: 400, gcTime: 0}).data?.now;
  // 화면을 떠나면 멈춘다. 서버는 받던 파일을 지운다
  useEffect(() => () => stop.current?.abort(), []);
  const pick = (f?: File) => { if (!f || busy) return; setFile(f); setFailed(null); };
  const start = async () => {
    const name = file!.name.normalize('NFC'), control = (stop.current = new AbortController());
    setBusy(true); setFailed(null);
    const got = await measure(file!, control.signal, setFailed);
    if (stop.current === control) stop.current = null;
    setBusy(false);
    if (!got || control.signal.aborted) return;
    const shape = shapeFrom(got.readings, new Set());
    setFile(null);
    set((old) => ({video: {...got, name, off: []}, drafts: {...old.drafts, video: {shape, first: shape, name: name.replace(/\.[^.]+$/, '').slice(0, LIMITS.name), from: {kind: 'video', text: name.slice(0, LIMITS.request)}}}}));
  };
  if (draft && video) return (
    <div className={css.form}>
      <h3>{video.name}</h3>
      <FoundList found={video} onTake={(r, on) => { set({video: {...video, off: on ? video.off.filter((f) => f !== r.field) : [...video.off, r.field]}}); setDraft('video', (d) => ({...d, shape: take(d.shape, r, on)})); }} />
      <p className={ui.s}>올린 영상은 분석한 뒤 지웠습니다.</p>
      <div className={css.row}><Button size="small" icon="redo" onClick={() => set((old) => ({video: null, drafts: {...old.drafts, video: null}}))}>다른 영상 분석</Button></div>
    </div>
  );
  return (
    <div className={css.form}>
      <div className={cx(edit.drop, over && edit.over)} onDragOver={(x) => { x.preventDefault(); setOver(true); }} onDragLeave={() => setOver(false)} onDrop={(x) => { x.preventDefault(); setOver(false); pick(x.dataTransfer.files[0]); }}>
        <Icon name="video" size={26} />{file ? <><b className={css.file}>{file.name}</b><span className={ui.s}>{sizeText(file.size)}</span></> : <><b>영상 파일을 끌어다 놓으세요</b><span className={ui.s}>MP4, MOV, WebM, MKV. {LIMITS.videoSize / 1000}GB, {LIMITS.video[1] / 3600}시간까지</span></>}
        <Button icon="up" size={file ? 'small' : undefined} disabled={busy} onClick={() => input.current?.click()}>{file ? '다른 파일 선택' : '파일 선택'}</Button><input ref={input} type="file" hidden accept={ACCEPT} aria-label="영상 파일" onChange={(x) => { pick(x.target.files?.[0]); x.target.value = ''; }} />
      </div>
      <label className={part.checkbox}><input type="checkbox" checked={allowed} disabled={busy} onChange={(x) => setAllowed(x.target.checked)} /><span>내 영상이거나 참고해도 되는 영상입니다</span></label>
      {busy ? <div role="status"><b>{now?.step === 'measure' ? '영상을 분석하는 중' : '파일을 받는 중'}{now ? ` ${Math.round(now.done * 100)}%` : ''}</b><div className={part.progress}><i style={{width: `${Math.round((now?.done ?? 0) * 100)}%`}} /></div></div> : null}
      <div className={css.row}>{busy ? <Button onClick={() => stop.current?.abort()}>취소</Button> : <Button look="primary" disabled={!file || !allowed} onClick={start}>영상 분석</Button>}</div>
      {failed && <Notice tone="bad" icon="warn" title={failed.message}>{failed.next}</Notice>}
      <p className={ui.s}>{HERE}에서만 분석하고 외부로 보내지 않습니다. 받은 파일은 분석이 끝나거나 취소하면 바로 지웁니다. 긴 영상은 앞의 {LIMITS.watch / 60}분만 봅니다.</p>
    </div>
  );
}

/* ───────── 유튜브 링크 ───────── */

function Youtube({s: {link, from, minutes, watching, failed, tube, view, drafts: {youtube: draft}}}: {s: Kept}) {
  const keys = useSettings().data?.ai.keys, [, go] = useLocation(), typed = link.trim(), told = typed ? readYoutube(typed) : null, bad = told && 'no' in told ? told.no : null, busy = watching !== null;
  const start = async () => {
    const control = new AbortController();
    set({watching: control, failed: null});
    const got = await readTube({url: typed, from, minutes}, control.signal, (why) => set({failed: {message: why.message, next: why.next}}));
    if (kept.watching === control) set({watching: null});
    if (!got || control.signal.aborted) return;
    const shape = shapeFrom(got.readings, new Set());
    set((old) => ({tube: {...got, off: [], skip: []}, drafts: {...old.drafts, youtube: {shape, first: shape, name: '참고 영상의 모양', from: {kind: 'youtube', text: `${got.title} ${got.url}`.slice(0, LIMITS.request)}}}}));
  };
  /** 주소에 시작 시각이 있으면 볼 구간의 시작에 채운다. 앞의 주소에서 채운 값은 다음 주소로 넘기지 않는다 */
  const typeLink = (to: string) => {
    const minute = (text: string) => { const s = startOf(text); return s === null ? null : Math.min(LIMITS.tubeStart, Math.floor(s / 60)); }, was = minute(link), now = minute(to);
    set({link: to, failed: null, ...(now !== was && {from: now ?? (from === was ? 0 : from)})});
  };
  const others = <div className={css.row}><Button size="small" icon="up" onClick={() => set({how: 'video'})}>영상 파일 올리기</Button><Button size="small" icon="pen" onClick={() => set({how: 'words'})}>말로 요청하기</Button></div>;
  if (draft && tube) return (
    <div className={css.form}>
      <div><h3>{tube.title}</h3><p className={ui.s}>{tube.channel && `${tube.channel}. `}<a href={tube.url} target="_blank" rel="noreferrer">유튜브에서 보기</a></p></div>
      {view === 'story' ? <p className={ui.s}>모양에서 읽은 값은 가운데의 “모양” 탭에 있습니다.</p> : <><Notice title="Gemini가 영상을 보고 어림한 값입니다">실제와 다를 수 있습니다. 미리보기와 비교해 고쳐 주세요.</Notice>
      <FoundList found={tube} onTake={(r, on) => { set({tube: {...tube, off: on ? tube.off.filter((f) => f !== r.field) : [...tube.off, r.field]}}); setDraft('youtube', (d) => ({...d, shape: take(d.shape, r, on)})); }} /></>}
      <div className={css.row}><Button size="small" icon="redo" onClick={() => set((old) => ({tube: null, drafts: {...old.drafts, youtube: null}}))}>다른 영상 분석</Button></div>
    </div>
  );
  if (keys && keys.gemini === null) return (
    <div className={css.form}>
      <Notice tone="ask" title="Gemini 무료 키가 필요합니다">유튜브 주소로 영상을 볼 수 있는 AI가 Gemini뿐입니다. Google AI Studio에서 결제를 연결하지 않고 키를 만들어 설정에 넣으면 바로 쓸 수 있습니다. 다른 일에 쓰는 AI는 바뀌지 않습니다.</Notice>
      <div className={css.row}><Button look="primary" icon="gear" onClick={() => go('/settings')}>설정에서 키 넣기</Button></div>
      <p className={ui.s}>키 없이 만들려면 다른 방법을 골라 주세요.</p>{others}
    </div>
  );
  return (
    <div className={css.form}>
      <label className={part.field}><b>영상 주소</b><input className={ui.input} type="url" inputMode="url" maxLength={500} disabled={busy} aria-invalid={bad !== null} placeholder="https://www.youtube.com/watch?v=..." value={link} onChange={(x) => typeLink(x.target.value)} /></label>
      {bad && <p className={css.wrong} role="alert"><b>{bad.message}.</b> {bad.next}</p>}
      <label className={part.field}><b>볼 구간의 시작</b><span className={css.row}><input className={ui.input} style={{width: 84}} type="number" min={0} max={LIMITS.tubeStart} disabled={busy} value={from} onChange={(x) => set({from: Math.min(LIMITS.tubeStart, Math.max(0, Math.round(Number(x.target.value) || 0)))})} />분부터</span></label>
      <div className={part.field}><b>볼 길이</b><Segmented label="볼 길이" value={minutes} options={WATCH.map((n) => ({value: n, text: `${n}분`}))} onChange={(n) => set({minutes: n})} /></div>
      <div className={css.row}>{busy ? <><Button onClick={() => { watching.abort(); set({watching: null}); }}>취소</Button><Spinner told /><span className={ui.s}>영상을 보는 중. 1~3분 걸립니다</span></> : <Button look="primary" disabled={!typed || bad !== null || !keys} onClick={start}>영상 분석</Button>}</div>
      {failed && <><Notice tone="bad" icon="warn" title={failed.message}>{failed.next}</Notice>{others}</>}
      <p className={ui.s}>공개 영상만 볼 수 있습니다. 주소와 제목을 Google의 Gemini 무료에 보내며, 추가 비용은 없습니다. 도입을 배우려면 0분부터 보세요.</p>
      <p className={ui.s}>모양은 자리, 리듬, 색감만 참고하고 로고, 인물, 그림은 가져오지 않습니다. 배울 점은 AI가 방법만 요약하게 하고 따옴표로 옮긴 말은 뺍니다. 그래도 영상의 표현이 섞일 수 있으니 읽어 보고 골라 주세요.</p>
    </div>
  );
}

/** 배울 점을 골라 이 영상의 요청에 넣는다. 고르지 않은 것은 보내지 않는다 */
function Story({tube, project, onDone}: {tube: Tube; project: string | null; onDone?: () => void}) {
  const home = useHome().data, [chosen, setChosen] = useState(project ?? ''), [busy, setBusy] = useState(false), picked = tube.lessons.filter((_, i) => !tube.skip.includes(i)), old = useProject(chosen, chosen !== '').data?.project.reference ?? null;
  const save = async () => {
    setBusy(true);
    const reference: NonNullable<Project['reference']> = {url: tube.url, title: tube.title, at: new Date().toISOString(), lessons: picked}, made = await act(server.projects[':p'].$patch({param: {p: chosen}, json: {reference}}));
    setBusy(false);
    if (!made) return;
    await client.invalidateQueries({queryKey: ['project', chosen]});
    toast(`배울 점 ${picked.length}개를 넣었습니다. 다음에 구성이나 대본을 만들 때 반영합니다`);
    onDone?.();
  };
  if (!tube.lessons.length) return <Empty title="배울 점을 찾지 못했습니다">볼 구간을 바꿔 다시 분석해 주세요. 모양에서 읽은 값은 그대로 쓸 수 있습니다.</Empty>;
  return (
    <div className={css.story}>
      <p>내 영상에 반영할 것만 골라 주세요. 다음에 만드는 구성과 대본의 요청에 들어가고, 장면 전환 속도는 장면을 나눌 때도 들어갑니다. 이미 만든 것은 바뀌지 않습니다. 영상의 표현을 그대로 옮긴 것으로 보이면 빼 주세요.</p>
      {(Object.keys(LESSONS) as LessonPart[]).map((p) => { const rows = tube.lessons.flatMap((l, i) => (l.part === p ? [{...l, i}] : [])); return rows.length > 0 && <section key={p} aria-label={LESSONS[p]}><h3>{LESSONS[p]}</h3>{rows.map(({text, i}) => <label key={i} className={part.checkbox}><input type="checkbox" checked={!tube.skip.includes(i)} onChange={(x) => set({tube: {...tube, skip: x.target.checked ? tube.skip.filter((n) => n !== i) : [...tube.skip, i]}})} /><span>{text}</span></label>)}</section>; })}
      {old && <Notice title="이 영상에는 이미 넣은 배울 점이 있습니다">“{old.title}”에서 고른 {old.lessons.length}개를 지금 고른 것으로 바꿉니다.</Notice>}
      <div className={css.row}>
        {!project && <select className={ui.input} style={{maxWidth: 320}} aria-label="배울 점을 넣을 영상" value={chosen} onChange={(x) => setChosen(x.target.value)}><option value="">넣을 영상 선택</option>{home?.videos.map((v) => <option key={v.id} value={v.id}>{v.title}</option>)}</select>}
        <Button look="primary" icon="check" disabled={busy || !chosen || !picked.length} onClick={save}>{picked.length}개를 이 영상에 넣기</Button>
      </div>
    </div>
  );
}

/* ───────── 읽은 값 ───────── */

const SURE = {sure: '잘 보임', guess: '어림값', none: '직접 골라 주세요'} as const;
const has = (r: Reading) => r.change !== null || r.pace !== null;
/** 읽은 값마다 가져올지 고른다. 읽지 못한 것도 숨기지 않고 오른쪽에서 고르게 한다 */
function FoundList({found: {readings, told, off}, onTake}: {found: {readings: Reading[]; told: Told[]; off: Field[]}; onTake: (r: Reading, on: boolean) => void}) {
  return (
    <>
      <p className={ui.s}>가져올 값에 표시해 주세요. 맞지 않으면 오른쪽에서 고칩니다.</p>
      <ul className={css.found} aria-label="영상에서 읽은 값">{readings.map((r) => (
        <li key={r.field} data-sure={r.sure}>
          {has(r) ? <label><input type="checkbox" aria-label={`${READ[r.field]} 가져오기`} checked={!off.includes(r.field)} onChange={(x) => onTake(r, x.target.checked)} /><b>{READ[r.field]}</b></label> : <b>{READ[r.field]}</b>}<em>{SURE[r.sure]}</em>
          <p>{r.text}{r.at.length > 0 && <span className={ui.s}> 근거 {r.at.map(clock).join(', ')}</span>}</p>
        </li>
      ))}</ul>
      {told.length > 0 && <dl className={css.told}><dt className={ui.s}>템플릿에 넣지 않고 알려 드리는 것</dt>{told.map((t) => <dd key={t.name}><b>{t.name}</b> {t.text}</dd>)}</dl>}
    </>
  );
}
