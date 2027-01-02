import fs from 'node:fs';
import path from 'node:path';
import {setTimeout as wait} from 'node:timers/promises';
import {accountOf, DATA, inAccount, isAccountId, OWNER, USERS, type Account} from './account.ts';
import {AppError, LEAVING, rename} from './files.ts';
import type {Member} from './login.ts';
import {isMineWriting, stopMine} from './jobs.ts';
import {stopMyMakes} from './makes.ts';
import {myVoices, removeVoice} from './my-voices.ts';
import {dropMine} from './scratch.ts';

/**
 * 계정 삭제 (docs/36 4-6). 순서가 중요하다.
 * 새 요청을 막고 하던 일을 멈춘다 → 음성 회사에 만든 목소리를 지운다(키가 있어야 지울 수 있다) → 폴더를 leaving으로 옮긴다 → 계정과 로그인 기록을 지운다 → 폴더를 지운다.
 * 폴더를 옮긴 뒤에 꺼지면 다음에 켤 때 마저 한다. 그 전에 꺼지면 계정은 그대로다.
 */

/** 지우는 중인 계정. 이 동안에는 그 사람의 다른 요청을 받지 않는다 */
const closing = new Set<string>();
/** 지금 답하는 중인 쓰는 요청의 수. 파일을 받거나 AI의 답을 기다리는 중일 수 있다 */
const busy = new Map<string, number>();
/** 폴더는 옮겼지만 기록을 지우지 못한 계정. 다시 켤 때 마저 지우므로, 그때까지 다시 들어와 새 영상을 만들지 못하게 한다 */
const stuck = new Set<string>();
export const isLeaving = (who: Account) => closing.has(who.id) || stuck.has(who.id);
export async function whileAnswering<T>(who: Account, work: () => Promise<T>): Promise<T> {
  busy.set(who.id, (busy.get(who.id) ?? 0) + 1);
  try { return await work(); } finally { const left = busy.get(who.id)! - 1; if (left) busy.set(who.id, left); else busy.delete(who.id); }
}
/** 검사에서 바꾸는 자리. 하던 일이 끝나기를 기다리는 초 */
export const patience = {seconds: 60};

/** drop은 계정과 로그인 기록을 지우는 일이다. anyway면 음성 회사에 목소리가 남아도 지운다. own은 이 삭제를 시킨 그 사람의 요청 수다. still이 거짓이면 지우기 바로 앞에서 그만둔다 */
export async function removeAccount(who: Account, drop: (id: string) => void, anyway: boolean, signal: AbortSignal, {own = 1, still = () => true}: {own?: number; still?: () => boolean} = {}) {
  if (who.id === OWNER.id) throw new AppError('blocked', '운영자의 계정은 여기에서 삭제할 수 없습니다', '서버의 자료 폴더에 운영자의 영상이 함께 있습니다. 서버를 올린 곳에서 정리해 주세요.');
  if (closing.has(who.id)) throw new AppError('busy', '계정을 삭제하는 중입니다', '잠시 기다려 주세요.');
  closing.add(who.id);
  try {
    await inAccount(who, async () => {
      stopMyMakes();
      await stopMine();
      // 스스로 지울 때는 이 요청 자신도 하나로 세어진다
      for (let i = 0; (busy.get(who.id) ?? 0) > own || isMineWriting(); i++) {
        if (i >= patience.seconds * 10) throw new AppError('busy', '진행 중인 작업이 끝나지 않아 삭제하지 못했습니다', '계정과 영상은 그대로 있습니다. 1~2분 뒤 다시 시도해 주세요.');
        await wait(100);
      }
      const {voices, broken} = myVoices(), left: AppError[] = [];
      for (const v of voices) if (v.clones.length) await removeVoice(v.id, false, signal).catch((e: unknown) => { signal.throwIfAborted(); if (!(e instanceof AppError)) throw e; left.push(e); });
      if (!anyway && (left.length || broken.length)) throw new AppError('voice_left', left[0]?.message ?? '읽을 수 없는 목소리 기록이 있습니다', '그 회사에 내 목소리가 남아 있을 수 있어 계정을 삭제하지 않았습니다. 다시 시도하거나, 회사 사이트에서 직접 지우기로 하고 계정을 삭제할 수 있습니다.');
    });
    // 여기서 계정을 지울 때까지는 기다리는 곳이 없어, 그사이에 확인하거나 로그인할 수 없다
    if (!still()) return;
    const to = path.join(LEAVING, who.id);
    try {
      fs.mkdirSync(LEAVING, {recursive: true});
      // 아직 아무것도 만들지 않아 폴더가 없어도, 지우다 꺼진 것을 알아볼 표시로 하나 둔다
      if (fs.existsSync(who.dir)) rename(who.dir, to); else fs.mkdirSync(to, {recursive: true});
    } catch (e) { console.error(`계정 삭제: ${(e as NodeJS.ErrnoException).code}`); throw new AppError('busy', '파일을 쓰는 프로그램이 있어 삭제하지 못했습니다', '계정과 영상은 그대로 있습니다. 1~2분 뒤 다시 시도해 주세요.'); }
    dropMine(who);
    // 여기부터는 되돌리지 않는다. 계정을 지우지 못하면 폴더를 표시로 남겨 다음에 켤 때 마저 지운다
    try { drop(who.id); } catch (e) { stuck.add(who.id); console.error(`계정 기록을 지우지 못했습니다. 다시 켤 때 마저 지웁니다: ${(e as Error).name}`); for (const f of fs.readdirSync(to)) fs.rmSync(path.join(to, f), {recursive: true, force: true}); return; }
    await fs.promises.rm(to, {recursive: true, force: true, maxRetries: 5, retryDelay: 200}).catch((e: unknown) => console.error(`지우는 중인 폴더가 남았습니다. 다시 켤 때 마저 지웁니다: ${(e as NodeJS.ErrnoException).code}`));
  } finally { closing.delete(who.id); }
}

/** 가입 확인을 하지 않고 떠난 계정을 두는 날 */
export const UNSURE_DAYS = 7;
/**
 * 하루에 한 번. Google로 로그인만 하고 나이와 약관을 확인하지 않은 채 떠난 사람의 이름과 이메일을 지운다.
 * 운영자는 members에 없다. 확인하기 전에는 아무것도 만들 수 없으므로, 폴더에 파일이 하나라도 있으면 확인을 받기 전부터 쓰던 사람으로 보고 지우지 않는다
 */
export async function dropUnsure(members: () => Member[], drop: (id: string) => void, now = Date.now()) {
  const isOld = ({account: who, unsure}: Member) => typeof unsure === 'number' && Number.isFinite(unsure) && now - unsure >= UNSURE_DAYS * 86_400_000 && who.id !== OWNER.id;
  const isEmpty = (who: Account) => !fs.existsSync(who.dir) || !fs.readdirSync(who.dir, {recursive: true, withFileTypes: true}).some((f) => !f.isDirectory());
  for (const {account: who} of members().filter(isOld)) {
    if (isLeaving(who)) continue;
    // 앞사람을 지우는 사이에 확인하거나 로그인했을 수 있다
    const still = () => { const m = members().find((x) => x.account.id === who.id); return m !== undefined && isOld(m) && isEmpty(who); };
    try {
      if (still()) await removeAccount(who, drop, false, AbortSignal.timeout(60_000), {own: 0, still});
    } catch (e) { console.error(`확인하지 않은 계정을 지우지 못했습니다. 내일 다시 합니다: ${(e as Error).name}`); }
  }
}

/** 서버를 켤 때 한 번. 지우다 꺼진 것을 마저 지운다 */
export function finishLeaving(drop?: (id: string) => void) {
  for (const name of fs.existsSync(LEAVING) ? fs.readdirSync(LEAVING) : []) {
    try {
      if (isAccountId(name)) {
        // 계정의 표를 열지 않은 서버라면 기록을 지울 수 없다. 표시를 남긴다
        if (!drop) continue;
        drop(name);
        dropMine(accountOf(name));
        // 옮기다 꺼진 뒤에 같은 번호의 폴더가 다시 생겼으면 함께 지운다
        fs.rmSync(path.join(DATA, USERS, accountOf(name).id), {recursive: true, force: true});
      }
      fs.rmSync(path.join(LEAVING, name), {recursive: true, force: true, maxRetries: 3});
    } catch (e) { console.error(`지우던 것을 마저 지우지 못했습니다: ${(e as NodeJS.ErrnoException).code ?? (e as Error).name}`); }
  }
}
