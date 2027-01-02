import fs from 'node:fs';
import path from 'node:path';
import {account, accountOf, DATA, inAccount, isAccountId, OWNER, type Account} from './account.ts';

/**
 * 영상을 만드는 동안만 쓰는 큰 파일을 둘 곳. 서버에서 오래 남는 디스크(볼륨)는 작고, 꺼지면 비는 임시 디스크는 넉넉하다. SCRATCH_DIR에 그 폴더를 적으면
 * 그린 구간, 섞은 소리, 붙이는 중인 영상, 모아 둔 사본처럼 다시 만들 수 있는 것은 모두 거기에 두고 완성본만 자료 폴더에 옮긴다. 적지 않으면 모두 자료 폴더다.
 * 언제 비어도 된다. 없으면 처음부터 다시 그린다. 자료 폴더처럼 사람마다, 영상마다 폴더를 나눈다
 */
const given = process.env.SCRATCH_DIR?.trim();
export const SCRATCH = given ? path.resolve(given) : null;
const inside = (dir: string, home: string) => { const r = path.relative(home, dir); return !r.startsWith('..') && !path.isAbsolute(r); };
// 지우는 폴더라, 잘못 적어 자료를 지우는 일이 없게 켤 때 멈춘다
if (SCRATCH && (!path.isAbsolute(given!) || inside(SCRATCH, DATA) || inside(DATA, SCRATCH))) throw new Error('SCRATCH_DIR에는 자료 폴더와 겹치지 않는 폴더를 처음부터 끝까지 적어 주세요. 예: /tmp/studio-work');

const homeOf = (who: Account) => path.join(SCRATCH!, who.id);
/** 이 영상의 임시 폴더. 쓰지 않으면 null */
export const scratchOf = (project: string) => (SCRATCH ? path.join(homeOf(account()), project) : null);
/** 임시 디스크가 자료 폴더와 같은 디스크인가. 따로 보면 같은 자리를 두 번 약속한다 */
export function isApart() {
  if (!SCRATCH) return false;
  fs.mkdirSync(SCRATCH, {recursive: true});
  return fs.statSync(SCRATCH).dev !== fs.statSync(DATA).dev;
}
export const scratch = {free: () => { const {bavail, bsize} = fs.statfsSync(SCRATCH!); return bavail * bsize; }};

const drop = (dir: string) => { try { fs.rmSync(dir, {recursive: true, force: true, maxRetries: 3}); } catch (e) { console.error(`임시 폴더를 지우지 못했습니다: ${(e as NodeJS.ErrnoException).code}`); } };
/** 영상을 휴지통에 넣거나 완성본을 지울 때 */
export const dropScratch = (project: string) => { const dir = scratchOf(project); if (dir) drop(dir); };
/** 계정을 지울 때 */
export const dropMine = (who: Account) => { if (SCRATCH) drop(homeOf(who)); };

const DAYS = 2;
/** 오래 쓰지 않은 것을 지운다. short가 참인 동안에는 덜 오래된 것도 오래된 차례로 지운다. isBusy가 참인 영상은 그대로 둔다 */
export function sweepScratch(isBusy: (project: string) => boolean, short = () => false, now = Date.now()) {
  if (!SCRATCH || !fs.existsSync(SCRATCH)) return;
  // 폴더가 아닌 것이 끼어 있거나 하나를 읽지 못해도 나머지는 본다
  const inHome = <T>(work: () => T[]): T[] => { try { return work(); } catch (e) { console.error(`임시 폴더를 읽지 못했습니다: ${(e as NodeJS.ErrnoException).code}`); return []; } };
  const foldersIn = (dir: string) => inHome(() => fs.readdirSync(dir, {withFileTypes: true}).filter((f) => f.isDirectory()).map((f) => f.name));
  const all = foldersIn(SCRATCH).filter((id) => id === OWNER.id || isAccountId(id)).flatMap((id) => {
    const who = id === OWNER.id ? OWNER : accountOf(id);
    return foldersIn(homeOf(who)).flatMap((project) => inHome(() => { const dir = path.join(homeOf(who), project); return [{who, project, dir, at: Math.max(fs.statSync(dir).mtimeMs, ...fs.readdirSync(dir).map((f) => fs.statSync(path.join(dir, f), {throwIfNoEntry: false})?.mtimeMs ?? 0))}]; }));
  }).sort((a, b) => a.at - b.at);
  for (const {who, project, dir, at} of all) if ((now - at > DAYS * 86_400_000 || short()) && !inAccount(who, () => isBusy(project))) drop(dir);
}

/** 다른 디스크로는 이름을 바꿔 옮길 수 없다(EXDEV). 옆에 .part로 베끼고 크기를 견준 뒤, 부른 쪽이 그 디스크 안에서 이름을 바꾼다. 도중에 끊기면 .part만 남고 앞의 영상은 그대로다 */
export async function bring(from: string, to: string, signal?: AbortSignal) {
  const part = `${to}.part`;
  try {
    await fs.promises.mkdir(path.dirname(to), {recursive: true});
    const {pipeline} = await import('node:stream/promises');
    await pipeline(fs.createReadStream(from, {highWaterMark: 1 << 20}), fs.createWriteStream(part, {flush: true}), {signal});
    if (fs.statSync(part).size !== fs.statSync(from).size) throw new Error('옮긴 파일의 크기가 다릅니다');
    return part;
  } catch (e) { fs.rmSync(part, {force: true}); throw e; }
}
