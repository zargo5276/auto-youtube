import {lazy, Suspense, useEffect, useRef, useState, useSyncExternalStore, type FormEvent, type ReactNode} from 'react';
import {Redirect, useLocation} from 'wouter';
import {EXAMPLE_ID} from '../example/id.ts';
import {useAbout} from './about.ts';
import {ApiError, client, connect, read, server} from './api.ts';
import google from './google.svg';
import {Landing} from './landing.tsx';
import {infoOf} from './links.ts';
import css from './login.module.css';
import mark from './mark.svg';
import {isPhone} from './media.ts';
import {askSigned, isSigned, SITE, useMe, watchSigned} from './site.ts';
import {Button, cx, Notice, Spinner, ui} from './ui.tsx';

/** 로그인하려는 것이 보이면 작업실과 온전한 글꼴을 미리 받는다. 첫 화면에서는 받지 않는다 */
export const loadApp = () => import('./App.tsx');
let warmed = false;
function warm() {
  if (warmed) return;
  warmed = true;
  loadApp().catch(() => {});
  for (const weight of [400, 600]) document.fonts.load(`${weight} 14px "Studio Text"`, '가').catch(() => {});
}

/** 이용 요금, 도움말, 약관 같은 글 화면. 그 주소를 열 때만 받는다 */
const Info = lazy(() => import('./info/Info.tsx').then((m) => ({default: m.Info}), () => ({default: Missing})));
const Welcome = lazy(() => import('./welcome.tsx').then((m) => ({default: m.Welcome}), () => ({default: Missing})));
const Shared = lazy(() => import('./shared.tsx').then((m) => ({default: m.Shared}), () => ({default: Missing})));
/** 글 화면의 주소면 작업실이나 첫 화면 대신 그것을 그린다. 로그인했는지는 묻지 않는다 */
export function Gate({children}: {children: ReactNode}) {
  const [path] = useLocation(), info = infoOf(path), token = SITE && /^\/s\/([\w-]{32})$/.exec(path)?.[1];
  // 보기만 하는 영상. 로그인과 상관없이 같은 화면이고, 작업실의 자료는 받지 않는다
  if (token) return <Suspense fallback={null}><Shared token={token} /></Suspense>;
  return info ? <Suspense fallback={null}><Info at={info} /></Suspense> : children;
}

/** 서버 모드의 문. 쓰던 중에 로그인이 끝나면 화면을 닫지 않고 위에 덮는다. 다시 로그인하면 저장하지 못한 글이 그대로 이어진다 */
export function Door({children}: {children: ReactNode}) {
  const signed = useSyncExternalStore(watchSigned, isSigned), [opened, setOpened] = useState(false), [far, setFar] = useState(false), [path] = useLocation(), {me} = useMe(), /** 가입한 뒤 나이와 약관을 확인했는가. 그 전에는 작업실을 열지 않는다 */ sure = (me?.confirmed ?? 'yes') === 'yes', ready = signed === true && sure;
  /** 로그인하지 않고 예시 영상을 둘러보는 중 */
  const touring = signed === false && !opened && path.startsWith(`/p/${EXAMPLE_ID}/`);
  const ask = () => { setFar(false); void askSigned().then((ok) => setFar(!ok)); };
  useEffect(ask, []);
  useEffect(() => { if (ready && !opened) { setOpened(true); connect(); } else if (ready) void client.invalidateQueries(); }, [ready]);
  if (touring) return <div className={css.app}>{children}</div>;
  if (ready && path === '/welcome') return <Redirect to="/" replace />;
  return (
    <Gate>
      {opened && <div className={css.app} inert={!ready}>{children}</div>}
      {signed && !sure && <Suspense fallback={null}><Welcome again={me?.confirmed === 'again'} /></Suspense>}
      {!signed && <main className={cx(css.page, signed === false && !opened && css.front)}>{signed === false ? (opened ? <Enter again /> : <Landing><Enter /></Landing>) : far
        ? <div className={css.card}><Notice tone="bad" icon="warn" title="서버에 연결하지 못했습니다">인터넷 연결을 확인해 주세요. 서버가 다시 시작되는 중이면 1분쯤 걸립니다.</Notice><Button onClick={ask}>다시 연결</Button></div>
        : <Spinner />}</main>}
    </Gate>
  );
}

/** 서버에 Google의 값이 있으면 Google로, 없으면 비밀번호로 들어온다. 둘이 함께 나오지 않는다 */
function Enter({again}: {again?: boolean}) {
  const {how} = useMe();
  return how === 'google' ? <Google again={again} /> : <Form again={again} />;
}

/** Google에서 돌아왔지만 들어오지 못한 까닭. 이름은 서버의 auth.ts가 주소 뒤에 붙인다 */
const REASONS: Record<string, {tone: 'ask' | 'bad'; title: string; text: string}> = {
  not_allowed: {tone: 'bad', title: '초대받은 계정이 아닙니다', text: '아직 초대받은 Google 계정만 쓸 수 있습니다. 다른 계정으로 로그인해 주세요.'},
  not_verified: {tone: 'bad', title: '이메일 확인이 끝나지 않은 계정입니다', text: 'Google에서 이메일 확인을 마친 뒤 다시 로그인해 주세요.'},
  other_account: {tone: 'bad', title: '처음 가입할 때와 다른 Google 계정입니다', text: '이 이메일로 처음 가입한 Google 계정으로 로그인해 주세요.'},
  email_changed: {tone: 'bad', title: 'Google 계정의 이메일이 바뀌었습니다', text: '가입할 때의 이메일과 달라 로그인하지 않았습니다. 만든 영상은 그대로 있습니다. 운영자에게 바뀐 이메일을 알려 주세요.'},
  owner_unsure: {tone: 'bad', title: '운영자로 쓸 수 없는 계정입니다', text: '운영자의 이메일은 Gmail이거나 회사의 Google Workspace 계정이어야 합니다. 서버의 OWNER_EMAIL을 바꿔 주세요.'},
  canceled: {tone: 'ask', title: '로그인을 취소했습니다', text: '아래 버튼을 누르면 다시 시작합니다.'},
  expired: {tone: 'ask', title: '시간이 지나 로그인하지 못했습니다', text: '아래 버튼을 눌러 다시 시작해 주세요.'},
  failed: {tone: 'bad', title: '로그인하지 못했습니다', text: '잠시 뒤 다시 시도해 주세요.'},
  quit: {tone: 'ask', title: '가입을 그만두었습니다', text: '방금 만든 계정을 지웠습니다. 다시 시작하려면 로그인해 주세요.'},
  removed: {tone: 'ask', title: '계정을 삭제했습니다', text: '영상과 목소리, API 키, 로그인 기록을 모두 지웠습니다.'},
};
type Reason = (typeof REASONS)[string];
/** 주소에 적힌 까닭을 한 번만 읽는다. 새로 고치면 다시 나오지 않는다 */
let reason: Reason | null | undefined;
function readReason() {
  if (reason !== undefined) return reason;
  const name = new URLSearchParams(location.search).get('login');
  reason = name === null ? null : Object.hasOwn(REASONS, name) ? REASONS[name]! : REASONS.failed!;
  if (name !== null) history.replaceState(null, '', location.pathname);
  return reason;
}

/** 버튼의 모양, 글, 로고는 Google의 표시 규칙을 따른다 (developers.google.com/identity/branding-guidelines) */
function Google({again}: {again?: boolean}) {
  const [keep, setKeep] = useState(false), [busy, setBusy] = useState(false), [why, setWhy] = useState<Reason | null>(() => (again ? null : readReason())), [waiting, setWaiting] = useState(false), about = useAbout(), /** 초대받은 계정만 받는 동안에는 눌러 보기 전에 알린다 */ invited = about.known && about.signup !== 'open';
  // 뒤로 가기로 돌아오면 브라우저가 누르던 모습 그대로 보여 줄 수 있다
  useEffect(() => { const back = (e: PageTransitionEvent) => { if (e.persisted) setBusy(false); }; addEventListener('pageshow', back); return () => removeEventListener('pageshow', back); }, []);
  // 새 탭에서 로그인을 마쳤는지 본다
  useEffect(() => {
    if (!waiting) return;
    const look = () => { if (!document.hidden) void askSigned(); }, timer = setInterval(look, 2000);
    document.addEventListener('visibilitychange', look);
    return () => { clearInterval(timer); document.removeEventListener('visibilitychange', look); };
  }, [waiting]);
  const enter = async () => {
    if (busy) return;
    setBusy(true);
    setWhy(null);
    // 쓰던 중이면 이 화면을 떠나지 않는다. 저장하지 못한 글이 여기에 있다. 누른 그 순간에 열어야 브라우저가 막지 않는다
    const tab = again ? window.open('about:blank') : null;
    if (tab) tab.opener = null;
    try {
      const {url} = await read(server.login.google.$post({json: {keep}}));
      if (tab) { tab.location.replace(url); setWaiting(true); setBusy(false); } else if (again) { setBusy(false); setWhy({tone: 'bad', title: '새 탭을 열지 못했습니다', text: '브라우저에서 이 사이트의 팝업을 허용한 뒤 다시 눌러 주세요. 이 화면의 글은 그대로 있습니다.'}); } else location.assign(url);
    } catch (x) {
      tab?.close();
      if (!(x instanceof ApiError)) throw x;
      setWhy({tone: 'bad', title: x.message, text: x.next});
      setBusy(false);
    }
  };
  return (
    <section className={again ? css.card : css.form} aria-label="로그인">
      {again && <><p className={css.brand}><img src={mark} alt="" />영상 작업실</p>
        <h1>다시 로그인해 주세요</h1>
        <p className={css.say}>{waiting ? '새 탭에서 로그인을 마치면 이 화면이 저절로 이어집니다.' : '로그인한 시간이 끝났습니다. 새 탭에서 로그인하면 보던 화면이 그대로 이어집니다.'}</p></>}
      {why && <div className={css.why}><Notice tone={why.tone} icon={why.tone === 'bad' ? 'warn' : 'info'} title={why.title}>{why.text}</Notice></div>}
      <button type="button" className={css.google} disabled={busy} onPointerEnter={warm} onFocus={warm} onClick={() => void enter()}><img src={google} alt="" width={26} height={26} /><span>{busy ? 'Google로 이동 중' : 'Google 계정으로 로그인'}</span></button>
      <label className={css.keep}><input type="checkbox" checked={keep} disabled={busy} onChange={(e) => setKeep(e.target.checked)} /><span>이 기기에서 로그인 유지<small>30일 동안 유지합니다. 함께 쓰는 PC에서는 선택하지 마세요.</small></span></label>
      {!again && <p className={css.terms}>처음이면 같은 버튼으로 가입됩니다. Google에서 이름, 이메일, 계정 번호를 받습니다.{invited && ' 지금은 초대받은 계정만 가입할 수 있습니다. 둘러보기는 누구나 할 수 있습니다.'}</p>}
    </section>
  );
}

const UNSAVED = 'logout=unsaved';
/** again은 쓰던 중에 로그인이 끝난 때다. 처음이면 첫 화면의 오른쪽 위에 들어간다 */
function Form({again}: {again?: boolean}) {
  const [password, setPassword] = useState(''), [keep, setKeep] = useState(false), [show, setShow] = useState(false), [busy, setBusy] = useState(false), [why, setWhy] = useState<ApiError | null>(null), input = useRef<HTMLInputElement>(null);
  // 휴대폰에서는 자판이 첫 화면을 가리지 않게 누를 때까지 기다린다
  useEffect(() => { if (again || !isPhone()) input.current?.focus({preventScroll: true}); }, []);
  const enter = async (e: FormEvent) => {
    e.preventDefault();
    if (!password || busy) return;
    setBusy(true);
    setWhy(null);
    try {
      await read(server.login.$post({json: {password, keep}}));
      setPassword('');
      if (location.search === `?${UNSAVED}`) history.replaceState(null, '', location.pathname);
      await askSigned();
    } catch (x) {
      if (!(x instanceof ApiError)) throw x;
      setWhy(x);
      input.current?.select();
    }
    setBusy(false);
  };
  return (
    <form className={again ? css.card : css.form} aria-label="로그인" onSubmit={enter}>
      {again && <><p className={css.brand}><img src={mark} alt="" />영상 작업실</p>
        <h1>다시 로그인해 주세요</h1>
        <p className={css.say}>로그인한 시간이 끝났습니다. 로그인하면 보던 화면이 그대로 이어집니다.</p></>}
      {!again && location.search === `?${UNSAVED}` && <Notice tone="ask" icon="warn" title="로그아웃했지만 서버에 기록하지 못했습니다">서버의 디스크가 가득 찼을 수 있습니다. 다시 로그인해 필요 없는 영상을 지운 뒤 “모든 기기에서 로그아웃”을 눌러 주세요.</Notice>}
      <div className={css.field}>
        <div className={cx(ui.row, css.label)}><label htmlFor="password">비밀번호</label><span className={ui.gap} /><button type="button" className={ui.link} aria-pressed={show} onClick={() => setShow(!show)}>{show ? '비밀번호 가리기' : '비밀번호 보기'}</button></div>
        <input ref={input} id="password" className={cx(ui.input, css.password)} type={show ? 'text' : 'password'} autoComplete="current-password" spellCheck={false} autoCapitalize="off" aria-invalid={why !== null} aria-describedby={why ? 'why' : undefined} value={password} onChange={(e) => { setPassword(e.target.value); setWhy(null); warm(); }} />
      </div>
      {why && <div id="why" className={css.why} role="alert"><Notice tone="bad" icon="warn" title={why.message}>{why.next}</Notice></div>}
      <label className={css.keep}><input type="checkbox" checked={keep} onChange={(e) => setKeep(e.target.checked)} /><span>이 기기에서 로그인 유지<small>30일 동안 유지합니다. 함께 쓰는 PC에서는 선택하지 마세요.</small></span></label>
      <Button type="submit" look="primary" size="large" className={css.enter} disabled={!password || busy}>{busy ? '확인 중' : '로그인'}</Button>
    </form>
  );
}

/** 작업실을 받지 못한 때. 서버가 새 버전으로 바뀌면 옛 파일이 없어 여기로 온다 */
export const Missing = () => <main className={css.page}><div className={css.card}><Notice tone="bad" icon="warn" title="화면을 불러오지 못했습니다">인터넷 연결을 확인한 뒤 새로고침해 주세요.</Notice><Button icon="redo" onClick={() => location.reload()}>새로고침</Button></div></main>;

/** 로그아웃하면 화면에 남은 것까지 지우려고 처음부터 다시 연다 */
export async function leave(everywhere: boolean): Promise<ApiError | undefined> {
  let saved = true;
  try { ({saved} = await read(server.login.$delete({query: everywhere ? {everywhere: '1'} : {}}))); } catch (e) { if (e instanceof ApiError) return e; throw e; }
  location.replace(saved ? '/' : `/?${UNSAVED}`);
}
