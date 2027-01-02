import {PUBLIC} from './limits.ts';
import {AppError} from './files.ts';

/**
 * 로그인하지 않은 사람에게 보내는 영상의 양. 공유한 영상과 예시 영상에 함께 건다 (값은 limits.ts의 PUBLIC). 주소를 아는 사람이 되풀이해 받으면 운영자의 전송 요금이 늘어난다.
 * 실제로 보낸 바이트를 센다. Range로 조금씩 받는 재생은 받은 만큼만 세고, 보다가 닫으면 그때까지만 센다. 세는 값은 메모리에만 있어 서버를 다시 켜면 0부터다.
 */
type Open = {who: string | null; key: string; stop: () => void};
const open = new Set<Open>();
let day = 0, sent = 0;
const today = () => { const now = new Date().setHours(0, 0, 0, 0); if (now !== day) { day = now; sent = 0; } return day; };
/** 시험에서 오늘 보낸 것으로 친다 */
export const spend = (bytes: number) => { today(); sent += bytes; };
export const outNow = () => { today(); return {sent, open: open.size}; };

/** who는 접속한 주소의 묶음이다. 프록시가 알려 주지 않아 모르면(null) 한 사람 때문에 모두가 막히지 않게 하루의 양만 본다. key는 끊을 때 찾는 이름이다 */
export function outflow(who: string | null, key: string, /** 영상이면 동시 연결도 센다. 예시의 작은 그림은 한 화면이 여럿을 함께 받는다 */ film: boolean, make: () => Response): Response {
  if (today() && sent >= PUBLIC.day) throw new AppError('too_many', '오늘 보낼 수 있는 영상의 양을 모두 썼습니다', '내일 다시 열어 주세요.', new Date(day + 86_400_000).toISOString());
  if (film && who !== null && [...open].filter((o) => o.who === who).length >= PUBLIC.each) throw new AppError('too_many', '한곳에서 영상을 너무 많이 열었습니다', '다른 창의 영상을 닫고 잠시 뒤 다시 열어 주세요.', new Date(Date.now() + 10_000).toISOString());
  const res = make();
  if (!res.body) return res;
  const reader = (res.body as ReadableStream<Uint8Array>).getReader();
  let out: ReadableStreamDefaultController<Uint8Array>;
  const mine: Open = {who: film ? who : null, key, stop: () => { if (!open.delete(mine)) return; void reader.cancel().catch(() => {}); try { out.error(new Cut()); } catch { /* 이미 끝났다 */ } }};
  open.add(mine);
  return new Response(new ReadableStream<Uint8Array>({
    start(c) { out = c; },
    async pull(c) {
      try {
        const {done, value} = await reader.read();
        if (!open.has(mine)) return;
        if (done) { open.delete(mine); c.close(); return; }
        today(); sent += value.byteLength;
        c.enqueue(value);
        if (sent >= PUBLIC.day) mine.stop();
      } catch (e) { open.delete(mine); c.error(e); }
    },
    async cancel(why) { open.delete(mine); await reader.cancel(why); },
  }, {highWaterMark: 0}), {status: res.status, headers: res.headers});
}
/** 공유를 끄면 보내던 것도 끊는다 */
export function cutOff(key: string) { for (const o of [...open]) if (o.key === key) o.stop(); }
class Cut extends Error { override name = 'Cut'; }
