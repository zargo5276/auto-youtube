import {useState, type FormEvent} from 'react';
import {Link} from 'wouter';
import {ApiError, read, server} from './api.ts';
import css from './frame.module.css';
import {leave} from './login.tsx';
import set from './pages/Settings.module.css';
import {startOver, useMe} from './site.ts';
import {alarm, Button, cx, Dialog, Icon, Notice, Spinner, ui} from './ui.tsx';

/** 누구로 로그인했는지와 로그아웃. 서버에서만 나온다. 이 PC에서 켜면 로그인이 없다 */

const go = async (everywhere: boolean) => { const why = await leave(everywhere); if (why) alarm(`${why.message}. ${why.next}`); };
/** 로그아웃과 모든 기기에서 로그아웃 */
export function LeaveButtons({links}: {links?: boolean}) {
  const [all, setAll] = useState(false), {how} = useMe(), item = (text: string, onClick: () => void) => (links ? <button type="button" className={ui.link} onClick={onClick}>{text}</button> : <Button onClick={onClick}>{text}</Button>);
  return (
    <>
      {item('로그아웃', () => void go(false))}{item('모든 기기에서 로그아웃', () => setAll(true))}
      {all && <Dialog title="모든 기기에서 로그아웃할까요?" width={420} onClose={() => setAll(false)} foot={<><Button onClick={() => setAll(false)}>취소</Button><span className={ui.gap} /><Button look="primary" onClick={() => void go(true)}>모두 로그아웃</Button></>}><p>지금 이 기기도 로그아웃됩니다. 다시 쓰려면 {how === 'google' ? 'Google 계정으로 다시 로그인해야 합니다' : '비밀번호가 필요합니다'}.</p></Dialog>}
    </>
  );
}

function Name() {
  const {how, me} = useMe();
  return how === 'google' && me ? <><b title={me.name ?? undefined}>{me.name || '이름 없음'}</b><span title={me.email ?? undefined}>{me.email}</span></> : <b>비밀번호로 로그인</b>;
}

/** 옆 메뉴의 맨 아래. 좁은 메뉴에서는 그림 하나로 접어 두고, 누르면 같은 내용이 창으로 나온다 */
export function Me({compact}: {compact?: boolean}) {
  const [open, setOpen] = useState(false);
  if (!compact) return <section className={css.me} aria-label="내 계정"><Name /><div><Link href="/settings#usage">사용량</Link><LeaveButtons links /></div></section>;
  return (
    <>
      <button type="button" className={cx(css.nav, css.mine)} aria-label="내 계정" onClick={() => setOpen(true)}><Icon name="user" /><span>내 계정</span></button>
      {open && <Dialog title="내 계정" width={400} onClose={() => setOpen(false)}><div className={css.who}><Name /></div><div className={css.leave}><Link href="/settings#usage">사용량</Link><LeaveButtons links /></div></Dialog>}
    </>
  );
}

/* ───────── 계정 삭제 ───────── */

const SURE = '삭제';
/** 되돌릴 수 없어, 무엇이 없어지는지 보이고 글자를 직접 적게 한다 */
export function RemoveAccount({onClose}: {onClose: () => void}) {
  const [typed, setTyped] = useState(''), [busy, setBusy] = useState(false), [why, setWhy] = useState<ApiError | null>(null), left = why?.code === 'voice_left';
  const remove = async (e: FormEvent) => {
    e.preventDefault();
    setBusy(true);
    setWhy(null);
    try { await read(server.account.$delete({query: {sure: '1', ...(left && {anyway: '1'})}})); startOver('/?login=removed'); } catch (x) {
      if (!(x instanceof ApiError)) throw x;
      setWhy(x);
      setBusy(false);
    }
  };
  return (
    <Dialog title="계정을 삭제할까요?" width={480} onClose={onClose}>
      <form onSubmit={remove}>
        <p>지금 진행 중인 작업을 멈추고 아래의 것을 모두 지웁니다.</p>
        <ul className={set.erased}><li>내 영상과 휴지통, 완성한 영상 파일</li><li>내 목소리의 녹음과, 음성 회사에 만든 목소리</li><li>API 키, 영상 템플릿, 사용 기록, 이름과 이메일</li></ul>
        <p className={set.note}>필요한 영상은 먼저 다운로드해 주세요. 운영자가 따로 받아 둔 백업 파일에는 남아 있을 수 있습니다.</p>
        <label className={set.sure}><span>계속하려면 “{SURE}”라고 적어 주세요</span><input className={ui.input} autoComplete="off" value={typed} disabled={busy} onChange={(e) => setTyped(e.target.value)} /></label>
        {why && <div style={{marginTop: 12}}><Notice tone="bad" icon="warn" title={why.message}>{why.next}</Notice></div>}
        <div className={ui.row} style={{gap: 8, marginTop: 16}}><Button disabled={busy} onClick={onClose}>취소</Button><span className={ui.gap} />{busy && <Spinner told />}<Button type="submit" look="warn" icon="trash" disabled={busy || typed.trim() !== SURE}>{busy ? '삭제하는 중' : left ? '그래도 계정 삭제' : '계정 삭제'}</Button></div>
      </form>
    </Dialog>
  );
}
