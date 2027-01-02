import {allAccounts, inAccount, SERVER_MODE} from './account.ts';
import {clearOldCache} from './cache.ts';
import {openExample} from './example.ts';
import {clearHalfSounds, clearTemp, emptyOldTrash, sealOld} from './files.ts';
import {finishLeaving} from './goodbye.ts';
import {isBusy, markInterrupted} from './jobs.ts';
import {dropOldFilms, TRASH_DAYS} from './limits.ts';
import {clearHalfVoices} from './my-voices.ts';
import {saveCounts} from './stats.ts';

/** 서버를 켠 뒤 한 번. 만들다 만 것과 지우다 만 것을 치우고, 돌던 일을 "중단됨"으로 바꾼다. 여러 사람이 쓰면 사람마다 한다. drop은 회원의 계정과 로그인 기록을 지우는 일이다 */
export function tidy(drop?: (id: string) => void) {
  clearTemp();
  clearOldCache();
  finishLeaving(drop);
  try { openExample(); } catch (e) { console.error(e); }
  for (const who of allAccounts()) {
    // 한 사람의 폴더를 읽지 못해도 나머지는 켜져야 한다
    try { inAccount(who, sealOld); } catch (e) { console.error(e); }
    try { inAccount(who, () => { clearHalfSounds(); clearHalfVoices(); markInterrupted(); }); } catch (e) { console.error(e); }
  }
  if (!SERVER_MODE) return;
  // 몇 달을 켜 두어도 기한이 지난 것이 지워지게 하루에 한 번 다시 본다
  void dropOld();
  setInterval(() => void dropOld(), 86_400_000).unref();
  setInterval(saveCounts, 600_000).unref();
}
/** 서버에서만. 30일이 지난 휴지통과 회원의 완성 영상을 지운다. 이 PC에서는 스스로 지우지 않는다 */
export async function dropOld(now = Date.now()) {
  for (const who of allAccounts()) await inAccount(who, async () => { dropOldFilms(now, isBusy); await emptyOldTrash(TRASH_DAYS, now); }).catch((e: unknown) => console.error(e));
}
