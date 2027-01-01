/** 인터넷에 올린 서버가 준 화면인가. 서버가 index.html에 표시를 넣는다. 이 PC에서 켜면 언제나 거짓이다 */
export const SITE = document.querySelector('meta[name="site"]')?.getAttribute('content') === 'server';
/** 자료가 있고 일을 하는 곳을 부르는 말 */
export const HERE = SITE ? '서버' : '이 PC';

/* ───────── 로그인 ───────── */

/** null은 아직 모르는 때다 */
let signed: boolean | null = SITE ? null : true;
const watchers = new Set<() => void>();
export const isSigned = () => signed;
export const watchSigned = (watcher: () => void) => { watchers.add(watcher); return () => void watchers.delete(watcher); };
export function setSigned(next: boolean) {
  if (signed === next) return;
  signed = next;
  for (const watcher of watchers) watcher();
}
/** 로그인이 남아 있는지 서버에 묻는다. 닿지 않으면 바꾸지 않고 거짓을 준다 */
export async function askSigned(): Promise<boolean> {
  const res = await fetch('/api/login').catch(() => null), body = res?.ok ? ((await res.json().catch(() => null)) as {in?: unknown} | null) : null;
  if (typeof body?.in !== 'boolean') return false;
  setSigned(body.in);
  return true;
}
