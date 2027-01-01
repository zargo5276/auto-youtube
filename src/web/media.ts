import {useSyncExternalStore} from 'react';

/** 한 줄로 쌓는 좁은 화면인가. css의 @media(max-width:760px)와 같은 값이다 */
const PHONE = '(max-width:760px)';
const phone = matchMedia(PHONE);
export const usePhone = () => useSyncExternalStore((watcher) => { phone.addEventListener('change', watcher); return () => phone.removeEventListener('change', watcher); }, () => phone.matches);
export const isPhone = () => phone.matches;
/** 움직임을 줄이도록 설정했는가 */
export const isCalm = () => matchMedia('(prefers-reduced-motion:reduce)').matches;
