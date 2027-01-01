import {useEffect} from 'react';

/** 저장하지 않은 것을 두고 다른 화면으로 가려 할 때 먼저 묻는다. 왼쪽 메뉴는 App의 aroundNav가, 창 닫기와 새로 고침은 브라우저가 묻는다 */
let ask: ((go: () => void) => void) | null = null;
export const leaving = (go: () => void) => (ask ? ask(go) : go());

export function useLeave(unsaved: boolean, onLeave: (go: () => void) => void) {
  useEffect(() => {
    if (!unsaved) return;
    const stop = (e: BeforeUnloadEvent) => e.preventDefault();
    ask = onLeave;
    window.addEventListener('beforeunload', stop);
    return () => { ask = null; window.removeEventListener('beforeunload', stop); };
  });
}
