import fs from 'node:fs';
import path from 'node:path';
import {DATA, sha256, writeJson} from './files.ts';

/** 바깥에서 받은 검색 결과와 웹 글을 하루 동안 다시 쓴다 */
const DIR = path.join(DATA, 'cache'), DAY = 86_400_000;
const fileOf = (key: string) => path.join(DIR, `${sha256(key).slice(0, 32)}.json`);
const isFresh = (file: string) => Date.now() - (fs.statSync(file, {throwIfNoEntry: false})?.mtimeMs ?? 0) < DAY;

/** key에는 API 키를 넣지 않는다 */
export async function cached<T>(key: string, make: () => Promise<T>): Promise<T> {
  const file = fileOf(key);
  if (isFresh(file)) {
    try { return JSON.parse(fs.readFileSync(file, 'utf8')) as T; } catch { /* 망가졌으면 다시 받는다 */ }
  }
  const value = await make();
  writeJson(file, value);
  return value;
}

/** 만들어 둔 것이 있으면 꺼내고, 없거나 하루가 지났으면 null */
export function cachedNow<T>(key: string): T | null {
  const file = fileOf(key);
  if (!isFresh(file)) return null;
  try { return JSON.parse(fs.readFileSync(file, 'utf8')) as T; } catch { return null; }
}
export const cacheNow = (key: string, value: unknown) => writeJson(fileOf(key), value);

/** 서버를 켤 때 한 번. 하루가 지난 것을 지운다. 목소리 견본(.wav)은 둔다 */
export function clearOldCache() {
  if (!fs.existsSync(DIR)) return;
  for (const name of fs.readdirSync(DIR)) if (name.endsWith('.json') && !isFresh(path.join(DIR, name))) fs.rmSync(path.join(DIR, name), {force: true});
}
