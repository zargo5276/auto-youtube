import {z} from 'zod';
import {MOST} from '../../models.ts';
import {keyOf} from './keys.ts';
import {hosts, Trouble, troubleOf} from './reply.ts';

/** 웹 검색. 스스로 검색하지 못하는 AI에 결과를 글로 넘긴다. 기본 검색 한 번이 1크레딧이고 매달 1,000크레딧이 무료다 */

const Results = z.object({results: z.array(z.object({url: z.string(), title: z.string().nullish(), content: z.string().nullish(), published_date: z.string().nullish()}))});
export type Hit = {url: string; title: string; text: string; published: string | null};
/** 긴 검색어는 받지 않는다 */
export const shorten = (q: string) => q.slice(0, 380);

export async function searchWeb(q: string, signal: AbortSignal): Promise<Hit[]> {
  const key = keyOf('tavily');
  if (!key) throw new Trouble('key');
  const res = await fetch(`${hosts.tavily}/search`, {
    method: 'POST', redirect: 'error', signal: AbortSignal.any([signal, AbortSignal.timeout(30_000)]), headers: {authorization: `Bearer ${key}`, 'content-type': 'application/json'},
    body: JSON.stringify({query: shorten(q), search_depth: 'basic', max_results: MOST.hits}),
  }).catch(() => { signal.throwIfAborted(); throw new Trouble('offline'); });
  // 432는 키나 요금제의 한 달 한도, 433은 쓴 만큼 내는 한도다
  if (res.status === 432 || res.status === 433) throw new Trouble('month');
  if (!res.ok) throw troubleOf({status: res.status, headers: res.headers});
  const found = Results.safeParse(await res.json().catch(() => null));
  if (!found.success) throw new Trouble('busy');
  return found.data.results.filter((r) => /^https:\/\//.test(r.url)).map((r) => ({url: r.url, title: r.title ?? '', text: (r.content ?? '').slice(0, MOST.hit), published: r.published_date ?? null}));
}
