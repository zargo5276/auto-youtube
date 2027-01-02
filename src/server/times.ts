import path from 'node:path';
import {z} from 'zod';
import {JobKind} from '../schema.ts';
import {account} from './account.ts';
import {readSaved, writeJson} from './files.ts';

/** 끝난 작업이 걸린 시간. 다음 작업의 예상 시간을 "보통 3~5분"처럼 알린다. 사람마다, PC마다 달라 그 사람의 기록만 쓴다 */
/** 하나를 하는 데 걸린 초. 하나는 영상 만들기는 1초, 더빙은 문장, 자료 찾기는 장면이고 나머지는 작업 전체다 */
const Times = z.partialRecord(JobKind, z.array(z.number().positive()));
const fileOf = () => path.join(account().dir, 'times.json');
/** 지난 몇 번을 보는가, 몇 번이 모여야 알리는가 */
const LAST = 8, ENOUGH = 3;
const readTimes = () => { try { return readSaved(fileOf(), Times) ?? {}; } catch { return {}; } };

export function recordTime(kind: JobKind, size: number, seconds: number) {
  if (!(size > 0 && seconds > 0)) return;
  const all = readTimes();
  writeJson(fileOf(), {...all, [kind]: [...(all[kind] ?? []), seconds / size].slice(-LAST)});
}
/** 보통 걸리는 초의 폭. 다섯 번부터는 가장 빠른 것과 느린 것을 빼고 본다. 좁게 말해 틀리는 것보다 넓게 말한다 */
export function usualTime(kind: JobKind, size: number): [low: number, high: number] | null {
  const all = (readTimes()[kind] ?? []).toSorted((a, b) => a - b), some = all.length > 4 ? all.slice(1, -1) : all;
  if (all.length < ENOUGH || !(size > 0)) return null;
  const low = some[0]! * size;
  return [low, Math.max(some.at(-1)! * size, low * 1.5)];
}
