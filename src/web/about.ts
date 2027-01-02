import {useQuery} from '@tanstack/react-query';
import {LEGAL} from '../legal.ts';
import type {JobKind} from '../schema.ts';
import {ApiError} from './api.ts';
import {SITE} from './site.ts';

/** 서비스 화면이 서버에서 받는 값. 서버가 아직 주지 않거나 운영자가 적지 않은 것은 null이고, 화면은 지어내지 않고 준비 중이라고 적는다 */
export type About = {
  name: string | null; operator: string | null; contact: string | null; /** 누가 가입할 수 있는가 */ signup: 'open' | 'invited' | 'closed';
  age: number; /** 이용약관과 처리방침의 판 */ terms: string; privacy: string; /** 시행일(2027-01-31 꼴). 운영자가 정하기 전에는 없다 */ starts?: string | null;
};
export type Welcome = {confirmed: 'yes' | 'again' | 'no'; age: number; terms: string; privacy: string};
/** 이름 없는 합계. 회원이 다섯보다 적으면 path와 아래의 수, 비율이 모두 null이고, 완성한 회원만 다섯보다 적으면 second_film, scenes와 그 비율이 null이다. null은 0이 아니라 아직 보이지 않는 값이다 */
export type Stats = {
  path: Record<'joined' | 'confirmed' | 'key' | 'script' | 'film' | 'download', number | null>;
  joined_week: number | null; film_week: number | null; second_film: number | null; scenes: {picked: number | null; changed: number | null};
  rates: Record<'film' | 'film_week' | 'second_film' | 'changed', number | null>;
  visits: {home: number; example: number}; failed: Partial<Record<JobKind, number>>; disk: {used: number}; cost: null; signup: About['signup']; /** 열기 전에 채워야 할 값의 이름 */ missing: string[];
};

/** 서버의 주소 형(hc)에 아직 없는 길이라 직접 부른다. 합친 뒤에 server.…로 바꿔도 된다 */
export async function call<T>(at: string, method: 'GET' | 'POST' | 'DELETE' = 'GET', json?: object): Promise<T> {
  const res = await fetch(at, {method, headers: {'x-app': '1', ...(json && {'content-type': 'application/json'})}, ...(json && {body: JSON.stringify(json)})}).catch(() => null);
  const body = (await res?.json().catch(() => null)) as ({error?: {code: string; message: string; next: string; id?: string}} & T) | null | undefined;
  if (res?.ok && body) return body;
  throw new ApiError(body?.error ?? {code: 'offline', message: '서버에 연결하지 못했습니다', next: '인터넷 연결을 확인하고 다시 시도해 주세요.'});
}
const NONE: About = {name: null, operator: null, contact: null, signup: 'closed', ...LEGAL};
/** known은 서버가 답했는가다. 답하기 전이나 답하지 못한 때에는 가입에 관한 안내를 하지 않는다 */
export function useAbout(): About & {known: boolean; waiting: boolean} {
  const {data, isPending} = useQuery({queryKey: ['about'], queryFn: () => call<About>('/api/about'), enabled: SITE, retry: false, staleTime: 300_000});
  return {...(data ?? NONE), known: data !== undefined, waiting: SITE && isPending};
}
