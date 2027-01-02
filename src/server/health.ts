import fs from 'node:fs';
import path from 'node:path';
import {DATA} from './account.ts';
import {isFull} from './files.ts';

/**
 * 상태 확인(/health)이 보는 것: 자료 폴더에 정말 쓸 수 있는가. 볼륨이 떨어지거나 읽기만 되면 서버는 켜져 있어도 아무것도 저장하지 못한다.
 * 가득 찬 것(full)은 알리기만 하고 통과시킨다. 막으면 새 판이 올라가지 못하고, 지워서 자리를 만들 길도 함께 막힌다.
 * 작은 파일 하나(.part라 백업에 들지 않는다)를 쓰고, 읽어 보고, 지운다. 로그인하지 않은 사람도 부를 수 있으므로 여러 번 불러도 정한 간격에 한 번만 쓰고 그 답을 나눠 준다.
 */
/** 검사에서 바꾸는 자리. 다시 쓸 때까지의 시간과 기다리는 한계(밀리초). 답하지 않는 디스크를 끝없이 기다리면 올린 곳이 까닭을 모른다 */
export const health = {every: 10_000, wait: 3000, file: path.join(DATA, '.health.part')};
export type Health = 'ok' | 'full' | 'storage';
let last: {at: number; ok: Promise<Health>} | null = null;
async function canWrite(): Promise<Health> {
  const mark = String(Date.now());
  try {
    await fs.promises.writeFile(health.file, mark);
    const same = await fs.promises.readFile(health.file, 'utf8') === mark;
    await fs.promises.rm(health.file, {force: true});
    return same ? 'ok' : 'storage';
  } catch (e) { console.error(`자료 폴더에 쓸 수 없습니다: ${(e as NodeJS.ErrnoException).code ?? (e as Error).name}`); await fs.promises.rm(health.file, {force: true}).catch(() => {}); return isFull(e) ? 'full' : 'storage'; }
}
export function isHealthy(now = Date.now()): Promise<Health> {
  if (last && now - last.at < health.every) return last.ok;
  let late: NodeJS.Timeout;
  const ok = Promise.race([canWrite(), new Promise<Health>((done) => { late = setTimeout(() => { console.error('자료 폴더가 답하지 않습니다'); done('storage'); }, health.wait); })]).finally(() => clearTimeout(late));
  last = {at: now, ok};
  return ok;
}
