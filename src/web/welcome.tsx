import './fonts/read.css';
import {useEffect, useState} from 'react';
import {LeaveButtons, RemoveAccount} from './account.tsx';
import {call, type Welcome as Told} from './about.ts';
import {ApiError, client} from './api.ts';
import {EXAMPLE} from './example.ts';
import info from './info/info.module.css';
import {LEGAL} from '../legal.ts';
import {askSigned, startOver, useMe} from './site.ts';
import {useTitle} from './title.ts';
import {Button, cx, Dialog, Notice, Spinner, ui} from './ui.tsx';
import css from './welcome.module.css';

/** 가입한 직후 한 번, 그리고 약관의 판이 바뀐 뒤 한 번. 확인하기 전에는 작업실을 열지 않는다 (docs/41 7-2) */
export function Welcome({again}: {/** 이미 쓰던 사람이 다시 확인하는 때. 만든 영상이 있다 */ again: boolean}) {
  const {me} = useMe(), [told, setTold] = useState<Pick<Told, 'age' | 'terms' | 'privacy'>>(LEGAL), [old, setOld] = useState(false), [agreed, setAgreed] = useState(false), [busy, setBusy] = useState<'go' | 'quit' | null>(null), [why, setWhy] = useState<ApiError | null>(null), [removing, setRemoving] = useState(false), [quitting, setQuitting] = useState(false);
  useTitle(again ? '바뀐 내용 확인' : '가입 확인');
  const ask = () => call<Told>('/api/welcome').then(setTold, () => { /* 읽지 못하면 이 화면이 아는 판으로 보내고, 다르면 서버가 거절한다 */ });
  useEffect(() => void ask(), []);
  const work = async (what: 'go' | 'quit', run: () => Promise<unknown>) => {
    setBusy(what);
    setWhy(null);
    try { await run(); } catch (x) {
      if (!(x instanceof ApiError)) throw x;
      // 읽는 사이에 판이 바뀌었다. 새 약관에 다시 표시하게 한다
      if (x.code === 'changed') { setAgreed(false); await ask(); }
      setWhy(x);
    }
    setBusy(null);
  };
  const go = () => work('go', async () => { await call('/api/welcome', 'POST', {age: true, terms: told.terms, privacy: told.privacy}); await client.resetQueries({queryKey: ['about']}); await askSigned(); });
  const quit = () => work('quit', async () => { await call('/api/account?sure=1', 'DELETE'); startOver('/?login=quit'); });
  return (
    <main className={cx(info.page, css.page)}>
      <div className={css.side} data-sheet="" aria-hidden="true">{EXAMPLE.slice(0, 12).map((s) => <img key={s.picture} src={s.picture} alt="" />)}</div>
      <form className={css.form} onSubmit={(e) => { e.preventDefault(); if (old && agreed && !busy) void go(); }}>
        <h1>{again ? '바뀐 내용을 확인해 주세요' : '시작하기 전에 확인해 주세요'}</h1>
        {me && <p className={ui.m}>{me.name ? `${me.name} 님, ` : ''}{me.email}</p>}
        {again && <p>이용약관이나 가입 조건이 바뀌었습니다. 만든 영상은 그대로 있습니다. 확인하면 이어서 쓸 수 있습니다.</p>}
        <label className={css.check}><input type="checkbox" checked={old} onChange={(e) => setOld(e.target.checked)} /><span>만 {told.age}세 이상입니다.</span></label>
        <div className={css.check}><input id="agree" type="checkbox" checked={agreed} onChange={(e) => setAgreed(e.target.checked)} /><span><label htmlFor="agree">이용약관을 읽었고 동의합니다.</label> <a href="/terms" target="_blank" rel="noreferrer">약관 보기</a></span></div>
        <p>Google에서 이름, 이메일, 계정 번호를 받아 로그인과 내 영상을 구분하는 데 씁니다. <a href="/privacy" target="_blank" rel="noreferrer">개인정보 처리방침 보기</a></p>
        <p>이 서비스는 생성형 AI로 글과 음성을 만듭니다. 틀린 내용이 있을 수 있습니다.</p>
        {why && <div role="alert"><Notice tone="bad" icon="warn" title={why.message}>{why.next}</Notice></div>}
        <div className={css.acts}><Button type="submit" look="primary" size="large" disabled={!old || !agreed || busy !== null}>{busy === 'go' ? '확인 중' : again ? '확인하고 계속' : '가입하고 시작'}</Button>{!again && <Button size="large" disabled={busy !== null} onClick={() => setQuitting(true)}>그만두기</Button>}{busy && <Spinner />}</div>
        {again ? <div className={css.out}><a href="/api/backup.tar" download>백업 파일 다운로드</a><LeaveButtons links /><button type="button" className={ui.link} onClick={() => setRemoving(true)}>계정 삭제</button></div> : <p className={ui.s}>계정은 이미 만들어졌습니다. 쓰지 않으려면 창을 닫지 말고 “그만두기”를 눌러 주세요.</p>}
      </form>
      {quitting && <Dialog title="가입을 그만둘까요?" width={440} onClose={() => setQuitting(false)} foot={<><Button onClick={() => setQuitting(false)}>취소</Button><span className={ui.gap} /><Button look="warn" icon="trash" onClick={() => { setQuitting(false); void quit(); }}>계정 지우기</Button></>}><p>방금 만든 계정과 Google에서 받은 이름, 이메일을 지웁니다. 되돌릴 수 없습니다. 나중에 다시 가입할 수 있습니다.</p></Dialog>}
      {removing && <RemoveAccount onClose={() => setRemoving(false)} />}
    </main>
  );
}
