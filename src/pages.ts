/**
 * 화면의 주소 (docs/41 6장 사이트 지도). 서버는 여기에 없는 주소를 404로 답한다. 화면을 더하거나 없애면 여기도 고친다.
 * open은 검색에 여는 화면과 그 이름이다. 나머지는 모두 막는다
 */
type Shown = {at: RegExp; /** 서버에서만 있다. 이 PC에서 혼자 켜면 없는 주소다 */ site?: true};
export const OPEN: Record<string, string | null> = {'/': null, '/pricing': '이용 요금', '/help': '도움말', '/updates': '바뀐 점'};
const PAGES: Shown[] = [
  {at: /^\/$/}, {at: /^\/(help|updates|settings|voices|template|template\/new)$/}, {at: /^\/p\/[\w-]+(\/[\w-]+)?$/},
  {at: /^\/(pricing|contact|terms|privacy|welcome|admin)$/, site: true}, /* 보기 전용 공유. 켜져 있는지는 서버가 따로 본다 */ {at: /^\/s\/[\w-]{32}$/, site: true},
];
export const isPage = (at: string, server: boolean) => PAGES.some((p) => (server || !p.site) && p.at.test(at.length > 1 ? at.replace(/\/$/, '') : at));
