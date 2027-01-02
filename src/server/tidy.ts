import path from 'node:path';
import {allAccounts, inAccount, SERVER_MODE} from './account.ts';
import {clearOldCache} from './cache.ts';
import {openExample} from './example.ts';
import {clearHalfSounds, clearTemp, emptyOldTrash, listProjects, projectDir, sealOld} from './files.ts';
import {dropUnsure, finishLeaving} from './goodbye.ts';
import type {Member} from './login.ts';
import {isBusy, markInterrupted} from './jobs.ts';
import {dropOldFilms, TRASH_DAYS} from './limits.ts';
import {clearHalfVoices} from './my-voices.ts';
import {sweepScratch} from './scratch.ts';
import {saveCounts} from './stats.ts';
import {settleFilm} from './swap.ts';

/** 서버를 켠 뒤 한 번. 만들다 만 것과 지우다 만 것을 치우고, 돌던 일을 "중단됨"으로 바꾼다. 여러 사람이 쓰면 사람마다 한다. drop은 회원의 계정과 로그인 기록을 지우는 일이고, members는 지금 있는 회원이다 */
export function tidy(drop?: (id: string) => void, members?: () => Member[]) {
  clearTemp();
  clearOldCache();
  finishLeaving(drop);
  try { openExample(); } catch (e) { console.error(e); }
  for (const who of allAccounts()) {
    // 한 사람의 폴더를 읽지 못해도 나머지는 켜져야 한다
    try { inAccount(who, sealOld); } catch (e) { console.error(e); }
    try { inAccount(who, () => { settleFilms(); clearHalfSounds(); clearHalfVoices(); markInterrupted(); }); } catch (e) { console.error(e); }
  }
  if (!SERVER_MODE) return;
  // 몇 달을 켜 두어도 기한이 지난 것이 지워지게 하루에 한 번 다시 본다
  const daily = async () => { await alone(dropOld); if (drop && members) await alone(() => dropUnsure(members, drop)); }, day = () => void daily();
  day();
  setInterval(day, 86_400_000).unref();
  setInterval(saveCounts, 600_000).unref();
}
/** 완성 영상을 바꾸다 꺼진 것을 마저 한다 */
function settleFilms() { for (const id of listProjects()) try { settleFilm(path.join(projectDir(id), 'render')); } catch (e) { console.error(e); } }
/** 청소 하나가 실패해도 다음 청소는 한다 */
async function alone(work: () => unknown) { try { await work(); } catch (e) { console.error(e); } }
/** 서버에서만. 30일이 지난 휴지통과 회원의 완성 영상을 지운다. 이 PC에서는 스스로 지우지 않는다 */
export async function dropOld(now = Date.now()) {
  await alone(() => sweepScratch(isBusy, undefined, now));
  for (const who of allAccounts()) await inAccount(who, async () => { await alone(() => dropOldFilms(now, isBusy)); await alone(() => emptyOldTrash(TRASH_DAYS, now)); });
}
