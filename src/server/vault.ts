import {createCipheriv, createDecipheriv, hkdfSync, randomBytes} from 'node:crypto';

/**
 * 서버에 두는 API 키를 잠그고 연다 (docs/36 4-4). AES-256-GCM이고 부품은 Node에 든 것만 쓴다.
 * 계정과 키의 이름을 함께 묶어, 남의 폴더나 다른 칸으로 옮긴 것은 열리지 않는다. 여는 열쇠는 서버의 환경 변수(KEYS_SECRET)에만 있고 자료 폴더에 적지 않는다.
 */
let key: Buffer | null = null;
/** 서버를 켤 때 한 번. null이면 잠글 수 없다 */
export const useVault = (secret: string | null) => { key = secret === null ? null : Buffer.from(hkdfSync('sha256', secret, 'studio', 'api keys v1', 32)); };
export const hasVault = () => key !== null;

const bound = (account: string, name: string) => Buffer.from(JSON.stringify(['api-key', 1, account, name]));
export function seal(account: string, name: string, text: string): string {
  if (!key) throw new Error('잠글 열쇠가 없습니다');
  // 같은 열쇠로 두 번 쓰면 안 되는 값이라 매번 새로 뽑는다
  const iv = randomBytes(12), box = createCipheriv('aes-256-gcm', key, iv, {authTagLength: 16}).setAAD(bound(account, name)), data = Buffer.concat([box.update(text, 'utf8'), box.final()]);
  return ['v1', iv, box.getAuthTag(), data].map((x) => (typeof x === 'string' ? x : x.toString('base64url'))).join('.');
}
/** 열쇠가 바뀌었거나, 고쳤거나, 남의 것이면 null */
export function unseal(account: string, name: string, sealed: string): string | null {
  const [v, iv, tag, data, ...rest] = sealed.split('.');
  if (!key || v !== 'v1' || !iv || !tag || data === undefined || rest.length) return null;
  try {
    const box = createDecipheriv('aes-256-gcm', key, Buffer.from(iv, 'base64url'), {authTagLength: 16}).setAAD(bound(account, name)).setAuthTag(Buffer.from(tag, 'base64url'));
    return Buffer.concat([box.update(Buffer.from(data, 'base64url')), box.final()]).toString('utf8');
  } catch { return null; }
}
