import {useState} from 'react';
import {Link} from 'wouter';
import css from './frame.module.css';
import {leave} from './login.tsx';
import {useMe} from './site.ts';
import {Button, cx, Dialog, Icon, toast, ui} from './ui.tsx';

/** 누구로 로그인했는지와 로그아웃. 서버에서만 나온다. 이 PC에서 켜면 로그인이 없다 */

const go = async (everywhere: boolean) => { const why = await leave(everywhere); if (why) toast(`${why.message}. ${why.next}`); };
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
      <button type="button" className={cx(css.nav, css.mine)} aria-label="내 계정" title="내 계정" onClick={() => setOpen(true)}><Icon name="user" /></button>
      {open && <Dialog title="내 계정" width={400} onClose={() => setOpen(false)}><div className={css.who}><Name /></div><div className={css.leave}><Link href="/settings#usage">사용량</Link><LeaveButtons links /></div></Dialog>}
    </>
  );
}
