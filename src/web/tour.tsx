import {useState} from 'react';
import {Link, useLocation} from 'wouter';
import {EXAMPLE_ID} from '../example/id.ts';
import {act, server} from './api.ts';
import css from './frame.module.css';
import {usePhone} from './media.ts';
import {isSigned, useSigned} from './site.ts';
import {Button, toast, ui} from './ui.tsx';

/** 모두가 보는 예시 영상. 로그인하지 않아도 열리고, 누구도 고칠 수 없다 */
export const isTour = (id: string) => id === EXAMPLE_ID;
export const tourPage = (page: string) => `/p/${EXAMPLE_ID}/${page}`;
export const readOnlyNext = () => (isSigned() ? '“내 영상으로 복사”를 누르면 고칠 수 있습니다' : '로그인하면 내 영상으로 복사해 고칠 수 있습니다');
/** 예시에서 고치려 할 때. 서버에는 아무것도 보내지 않는다 */
export const viewOnly = () => toast(`예시 영상은 볼 수만 있습니다. ${readOnlyNext()}`);

/** 예시를 내 영상으로 베껴 같은 자리를 연다 */
export function useCopyExample() {
  const [, go] = useLocation(), [busy, setBusy] = useState(false);
  const copy = async (page = 'script') => {
    setBusy(true);
    const made = await act(server.example.$post());
    setBusy(false);
    if (made) { go(`/p/${made.id}/${page}`); toast('내 영상으로 복사했습니다. 마음껏 고쳐 보세요'); }
  };
  return {copy, busy};
}

/** 예시의 위쪽 줄. 지금 보는 것이 무엇이고 어떻게 하면 고칠 수 있는지 알린다 */
export function TourBar({page}: {page: string}) {
  const {copy, busy} = useCopyExample(), signed = useSigned(), phone = usePhone();
  return (
    <div className={css.tour}>
      <p><b>예시 영상, 보기 전용</b> {phone ? '자료와 편집 화면은 PC에서 볼 수 있습니다.' : '위의 단계를 눌러 대본, 자료, 편집, 완성까지 열어 볼 수 있습니다.'}</p><span className={ui.gap} />
      {signed ? <><Link href="/">내 영상으로 돌아가기</Link><Button size="small" look="primary" icon="copy" disabled={busy} onClick={() => void copy(page)}>{busy ? '복사하는 중' : '내 영상으로 복사'}</Button></>
        : <Link href="/" className={css.join}>로그인하고 내 영상 만들기</Link>}
    </div>
  );
}
