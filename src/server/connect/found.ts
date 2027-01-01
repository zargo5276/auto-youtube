import {setTimeout as wait} from 'node:timers/promises';
import type {z} from 'zod';
import type {Source} from '../../ai/forms.ts';
import type {Media} from '../../schema.ts';
import {cached} from '../cache.ts';
import {own} from '../account.ts';
import {AppError, pixabayKey} from '../files.ts';
import {record} from '../usage.ts';
import {searchCommons} from './commons.ts';
import {download} from './download.ts';
import {searchNasa} from './nasa.ts';
import {searchPixabay} from './pixabay.ts';

export type Source = z.infer<typeof Source>;
/** 자료처에서 찾은 것 하나. 저장할 때 번호와 작은 그림이 붙는다 */
export type Found = Pick<Media['media'][number], 'kind' | 'source_id' | 'title' | 'description' | 'date' | 'author' | 'page_url' | 'license' | 'use' | 'credit' | 'file_url' | 'width' | 'height' | 'seconds'> & {source: Source; thumb_url: string};
/** 결과의 쪽과 종류. 종류를 정하면 그것만 찾는다 */
export type Want = {page: number; kind: 'photo' | 'clip' | 'any'};
/** 받은 것과, 쓸 수 있는 자료의 어림 수 */
export type Page = {items: Found[]; total: number};
export type Searched = {state: 'ok' | 'no_key' | 'busy' | 'failed'} & Page;

/** 자료처가 바쁘다고 거절했다. 0개와 다르다 */
export class Busy extends Error {}

/** 위키미디어는 수십 초씩 몰아서 거절한다(2026-12-31에 재 봄). 그보다 길게 기다린다 */
const WAITS = [2000, 5000, 15_000, 30_000];
/** 끝까지 기다려도 바쁘면 이 시간 동안은 한 번만 더 해 보고 넘어간다 */
const BUSY_FOR = 60_000;
const gaveUp = new Map<string, number>(), lines = new Map<string, Promise<unknown>>();
/** Pixabay는 키마다 세므로 사람마다 줄을 따로 둔다. 나머지는 키가 없어 이 서버가 통째로 한 사람이다 */
const doorOf = (source: Source) => (source === 'pixabay' ? own(source) : source);
/** 한 곳에는 한 번에 하나씩만 묻는다. 바빠서 쉬는 동안 다른 검색도 함께 기다린다 */
function inLine<T>(source: Source, work: () => Promise<T>): Promise<T> {
  const door = doorOf(source), mine = (lines.get(door) ?? Promise.resolve()).then(work, work);
  lines.set(door, mine.catch(() => {}));
  return mine;
}
/** 검사에서 기다리지 않게 바꾸는 자리 */
export const pause = {wait: (ms: number, signal?: AbortSignal) => wait(ms, undefined, {signal})};

/** 자료처의 답(JSON)을 받는다. 주소에 API 키가 들어갈 수 있어 오류에 주소를 남기지 않는다 */
export async function getJson(url: URL, signal?: AbortSignal): Promise<unknown> {
  const reply = await download(url.href, {bytes: 4 * 1024 * 1024, seconds: 20, signal});
  if ([429, 503].includes(reply.status)) throw new Busy();
  if (reply.status !== 200) throw new AppError('broken', `자료처가 오류(${reply.status})로 답했습니다`, '잠시 뒤 다시 시도해 주세요.');
  return JSON.parse(reply.bytes.toString('utf8'));
}

const SEARCH: Record<Source, (q: string, want: Want, signal?: AbortSignal) => Promise<Page>> = {commons: searchCommons, nasa: searchNasa, pixabay: searchPixabay};

/** 한 곳에서 찾는다. 찾아보지 못한 까닭을 0개와 나눠 돌려준다 */
export const search = (project: string, source: Source, q: string, signal?: AbortSignal, options: Asked = {}) => inLine(source, () => searchNow(project, source, q, signal, options));
type Asked = Partial<Want> & {/** 자료처가 바빠 오래 쉬기 시작할 때와 끝났을 때 */ onRest?: (resting: boolean) => void};
async function searchNow(project: string, source: Source, q: string, signal: AbortSignal | undefined, {page = 1, kind = 'any', onRest}: Asked): Promise<Searched> {
  signal?.throwIfAborted();
  if (source === 'pixabay' && !pixabayKey()) return {state: 'no_key', items: [], total: 0};
  for (let turn = 0; ; turn++) {
    try {
      // 보관한 것의 모양을 바꾸면 앞의 숫자를 올린다. 옛 모양을 잘못 읽지 않는다
      const found = await cached(`2 ${source} ${q}${page > 1 ? ` ${page}쪽` : ''}${kind === 'any' ? '' : ` ${kind}`}`, async () => {
        try {
          const found = await SEARCH[source](q, {page, kind}, signal);
          record({project, tool: source, task: 'search', role: null, ok: true, count: 1});
          return found;
        } catch (e) {
          if (!signal?.aborted) record({project, tool: source, task: 'search', role: null, ok: false, count: 1});
          throw e;
        }
      });
      return {state: 'ok', ...found};
    } catch (e) {
      signal?.throwIfAborted();
      if (!(e instanceof Busy)) {
        console.error(`${source} 검색 실패: ${e instanceof AppError ? e.message : (e as Error).name}`);
        return {state: 'failed', items: [], total: 0};
      }
      // Pixabay는 1분 단위로 세므로 한 번만 1분 쉰다
      const rest = source === 'pixabay' ? [60_000][turn] : (Date.now() - (gaveUp.get(doorOf(source)) ?? 0) < BUSY_FOR ? WAITS.slice(0, 1) : WAITS)[turn];
      if (rest === undefined) gaveUp.set(doorOf(source), Date.now());
      if (rest === undefined) return {state: 'busy', items: [], total: 0};
      onRest?.(true);
      try { await pause.wait(rest, signal); } finally { onRest?.(false); }
    }
  }
}
