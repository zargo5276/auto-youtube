import {useEffect} from 'react';

const SITE_NAME = '영상 작업실';
/** 브라우저 탭의 이름. 탭을 여럿 열어도 어느 화면인지 안다. 로그인 화면처럼 정하지 않은 곳은 서비스의 이름만 나온다 */
export function useTitle(...names: string[]) {
  const title = [...names.map((n) => n.trim()).filter(Boolean), SITE_NAME].join(', ');
  useEffect(() => { document.title = title; return () => { document.title = SITE_NAME; }; }, [title]);
}
