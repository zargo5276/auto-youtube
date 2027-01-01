import path from 'node:path';
import {hashOf, type Hash} from './login.ts';

/**
 * 서버 모드의 설정. SERVER_MODE=1일 때만 켜지고, 하나라도 빠지거나 약하면 켜지 않는다.
 * 이 PC에서 시작.cmd로 켤 때는 쓰지 않는다. 올리는 법은 docs/31
 */
export type Site = {/** 사이트의 주소. 없으면 바깥에 아무것도 보이지 않는다 */ url: URL | null; port: number; hash: Hash; secret: string};

export class SiteError extends Error {}
const need = (message: string): never => { throw new SiteError(message); };

/** 한 글자만 되풀이하거나 짧은 열쇠는 짐작할 수 있다 */
const strong = (secret: string) => secret.length >= 43 && new Set(secret).size >= 16;

export function siteOf(env: NodeJS.ProcessEnv, args: string[] = []): Site | null {
  const mode = env.SERVER_MODE?.trim() ?? '';
  if (mode === '' || mode === '0') return null;
  if (mode !== '1') need('SERVER_MODE에는 1만 적을 수 있습니다.');
  const wrong = args.find((a) => /^--(open|dev|local-ai)\b/.test(a));
  if (wrong) need(`서버에서는 ${wrong}을 쓸 수 없습니다. 이 PC에서만 쓰는 것입니다.`);
  const port = Number(env.PORT ?? 24317);
  if (!Number.isInteger(port) || port < 1 || port > 65535) need('PORT가 올바른 포트 번호가 아닙니다.');
  const hash = hashOf(env.LOGIN_HASH?.trim() ?? '') ?? need('LOGIN_HASH가 없거나 모양이 다릅니다. 내 PC에서 npm run password를 실행해 나온 값을 그대로 넣어 주세요. 비밀번호를 그대로 적으면 안 됩니다.');
  const secret = env.LOGIN_SECRET?.trim() ?? '';
  if (!strong(secret)) need('LOGIN_SECRET이 없거나 너무 단순합니다. npm run password를 실행해 나온 값을 그대로 넣어 주세요.');
  // 올린 곳이 주소를 알려 주면 적지 않아도 된다. 자기 도메인을 붙이면 SITE_URL에 적는다
  const text = env.SITE_URL?.trim() || (env.RAILWAY_PUBLIC_DOMAIN ? `https://${env.RAILWAY_PUBLIC_DOMAIN}` : ''), url = text ? (URL.canParse(text) ? new URL(text) : need('SITE_URL이 올바른 주소가 아닙니다. https://로 시작하는 주소를 적어 주세요.')) : null;
  if (url && ((url.protocol !== 'https:' && !(url.protocol === 'http:' && url.hostname === 'localhost')) || url.pathname !== '/' || url.search || url.hash || url.username || url.password || url.hostname === '127.0.0.1')) need('SITE_URL에는 https://로 시작하는 주소만, 뒤에 다른 글 없이 적어 주세요.');
  if (!env.DATA_DIR) need('DATA_DIR이 없습니다. 자료를 둘 폴더(볼륨)의 자리를 적어 주세요.');
  // 볼륨 밖에 저장하면 다시 올릴 때 영상이 모두 사라진다
  if (env.RAILWAY_ENVIRONMENT_ID || env.RAILWAY_ENVIRONMENT) {
    const mount = env.RAILWAY_VOLUME_MOUNT_PATH;
    if (!mount) need('볼륨이 연결되어 있지 않습니다. 볼륨 없이 켜면 다시 올릴 때 영상이 모두 사라지므로 켜지 않았습니다. 볼륨을 만들어 /data에 연결해 주세요.');
    const rest = path.relative(mount!, path.resolve(env.DATA_DIR!));
    if (rest.startsWith('..') || path.isAbsolute(rest)) need(`자료 폴더(${env.DATA_DIR})가 볼륨(${mount}) 밖에 있습니다. 볼륨의 Mount path를 /data로 바꿔 주세요.`);
  }
  return {url, port, hash, secret};
}
