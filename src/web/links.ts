import {isPage} from '../pages.ts';
import {SITE} from './site.ts';

/** 이 사이트를 알리는 글 화면으로 가는 길. 이 PC에서 혼자 켜면 도움말과 바뀐 점만 있다 */
const ALL = [
  {name: '이용 요금', to: '/pricing', top: true},
  {name: '도움말', to: '/help', top: true},
  {name: '이용약관', to: '/terms', top: false},
  {name: '개인정보 처리방침', to: '/privacy', top: false},
  {name: '문의', to: '/contact', top: false},
  {name: '바뀐 점', to: '/updates', top: false},
] as const;
export type InfoPage = (typeof ALL)[number]['to'];
export const LINKS = ALL.filter((l) => isPage(l.to, SITE));
/** 이 주소가 글 화면인가. 없는 주소면 missing, 작업실이나 첫 화면이면 null이다 */
export const infoOf = (path: string): InfoPage | 'missing' | null => LINKS.find((l) => l.to === path.replace(/(.)\/$/, '$1'))?.to ?? (isPage(path, SITE) ? null : 'missing');
