import {useEffect, useRef, useState, useSyncExternalStore, type FormEvent, type ReactNode} from 'react';
import {ApiError, client, connect, read, server} from './api.ts';
import css from './login.module.css';
import mark from './mark.svg';
import {askSigned, isSigned, watchSigned} from './site.ts';
import {Button, cx, Notice, Spinner, ui} from './ui.tsx';

/** 서버 모드의 문. 쓰던 중에 로그인이 끝나면 화면을 닫지 않고 위에 덮는다. 다시 로그인하면 저장하지 못한 글이 그대로 이어진다 */
export function Door({children}: {children: ReactNode}) {
  const signed = useSyncExternalStore(watchSigned, isSigned), [opened, setOpened] = useState(false), [far, setFar] = useState(false);
  const ask = () => { setFar(false); void askSigned().then((ok) => setFar(!ok)); };
  useEffect(ask, []);
  useEffect(() => { if (signed && !opened) { setOpened(true); connect(); } else if (signed) void client.invalidateQueries(); }, [signed]);
  return (
    <>
      {opened && <div className={css.app} inert={!signed}>{children}</div>}
      {!signed && <main className={css.page}>{signed === false ? <Form again={opened} /> : far
        ? <div className={css.card}><Notice tone="bad" icon="warn" title="서버에 연결하지 못했습니다">인터넷 연결을 확인해 주세요. 서버가 다시 시작되는 중이면 1분쯤 걸립니다.</Notice><Button onClick={ask}>다시 연결</Button></div>
        : <Spinner />}</main>}
    </>
  );
}

const UNSAVED = 'logout=unsaved';
function Form({again}: {again: boolean}) {
  const [password, setPassword] = useState(''), [keep, setKeep] = useState(false), [show, setShow] = useState(false), [busy, setBusy] = useState(false), [why, setWhy] = useState<ApiError | null>(null), input = useRef<HTMLInputElement>(null);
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
    <form className={css.card} onSubmit={enter}>
      <p className={css.brand}><img src={mark} alt="" />영상 작업실</p>
      <h1>{again ? '다시 로그인해 주세요' : '로그인'}</h1>
      {again && <p className={css.say}>로그인한 시간이 끝났습니다. 로그인하면 보던 화면이 그대로 이어집니다.</p>}
      {!again && location.search === `?${UNSAVED}` && <Notice tone="ask" icon="warn" title="로그아웃했지만 서버에 기록하지 못했습니다">서버의 디스크가 가득 찼을 수 있습니다. 다시 로그인해 필요 없는 영상을 지운 뒤 “모든 기기에서 로그아웃”을 눌러 주세요.</Notice>}
      <div>
        <div className={cx(ui.row, css.label)}><label htmlFor="password">비밀번호</label><span className={ui.gap} /><button type="button" className={ui.link} aria-pressed={show} onClick={() => setShow(!show)}>{show ? '비밀번호 가리기' : '비밀번호 보기'}</button></div>
        <input ref={input} id="password" className={cx(ui.input, css.password)} type={show ? 'text' : 'password'} autoComplete="current-password" spellCheck={false} autoCapitalize="off" autoFocus aria-invalid={why !== null} aria-describedby={why ? 'why' : undefined} value={password} onChange={(e) => { setPassword(e.target.value); setWhy(null); }} />
      </div>
      {why && <div id="why" role="alert"><Notice tone="bad" icon="warn" title={why.message}>{why.next}</Notice></div>}
      <label className={css.keep}><input type="checkbox" checked={keep} onChange={(e) => setKeep(e.target.checked)} /><span>이 기기에서 로그인 유지</span></label>
      <p className={css.note}>30일 동안 유지합니다. 함께 쓰는 PC에서는 선택하지 마세요.</p>
      <Button type="submit" look="primary" size="large" disabled={!password || busy}>{busy ? '확인 중' : '로그인'}</Button>
    </form>
  );
}

/** 로그아웃하면 화면에 남은 것까지 지우려고 처음부터 다시 연다 */
export async function leave(everywhere: boolean): Promise<ApiError | undefined> {
  let saved = true;
  try { ({saved} = await read(server.login.$delete({query: everywhere ? {everywhere: '1'} : {}}))); } catch (e) { if (e instanceof ApiError) return e; throw e; }
  location.replace(saved ? '/' : `/?${UNSAVED}`);
}
