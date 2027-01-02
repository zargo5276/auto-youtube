import {flushSync} from 'react-dom';
import {isCalm} from './media.ts';

/** 화면이 바뀔 때의 움직임. 브라우저에 든 View Transitions만 쓴다 */

const NAME = 'view-transition-name';
let from: HTMLElement | null = null;
/** 누른 그림이 다음 화면의 큰 그림으로 이어지게 적어 둔다. 다음 이동 한 번에만 쓴다 */
export const morphFrom = (el: HTMLElement | null) => { from = el; };

/** 화면을 옮긴다. 이어질 그림이 양쪽에 있으면 그 그림만 자리를 옮기고, 없으면 바탕이 바뀐다 */
export function moveTo(change: () => void) {
  const start = from;
  from = null;
  moveInto(change, start, () => document.querySelector<HTMLElement>('main [data-film]'));
}
/** start의 그림이 target의 자리로 간다 */
export function moveInto(change: () => void, start: HTMLElement | null, target: () => HTMLElement | null) {
  if (isCalm()) return change();
  let end: HTMLElement | null = null;
  start?.style.setProperty(NAME, 'film');
  const moving = document.startViewTransition(() => {
    flushSync(change);
    start?.style.removeProperty(NAME);
    if (start) end = target();
    end?.style.setProperty(NAME, 'film');
  });
  // 넘어가는 중에 또 누르면 앞의 움직임은 건너뛴다. 그때 나오는 알림은 오류가 아니다
  moving.ready.catch(() => {});
  void moving.finished.finally(() => end?.style.removeProperty(NAME)).catch(() => {});
}

/** 카드가 사라지거나 늘 때 나머지가 제자리로 옮겨 간다. 카드에는 data-card로 번호를 적어 둔다 */
export async function rearrange(change: () => Promise<unknown>) {
  if (isCalm()) return void (await change());
  const name = (on: boolean) => { for (const card of document.querySelectorAll<HTMLElement>('[data-card]')) { card.style.setProperty(NAME, on ? `card-${CSS.escape(card.dataset.card!)}` : ''); card.style.setProperty('view-transition-class', on ? 'card' : ''); } };
  name(true);
  const moving = document.startViewTransition(async () => {
    await change();
    // 받은 목록을 화면이 그릴 때까지
    await new Promise((done) => setTimeout(done, 30));
    name(true);
  });
  moving.ready.catch(() => {});
  await moving.finished.catch(() => {}).finally(() => name(false));
}
