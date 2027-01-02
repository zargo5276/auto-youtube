import fs from 'node:fs';
import path from 'node:path';
import {hashOf, type Hash} from './login.ts';

/**
 * 서버 모드의 설정. SERVER_MODE=1일 때만 켜지고, 하나라도 빠지거나 약하면 켜지 않는다.
 * 이 PC에서 시작.cmd로 켤 때는 쓰지 않는다. 올리는 법은 docs/31
 */
export type Site = {/** 사이트의 주소. 없으면 바깥에 아무것도 보이지 않는다 */ url: URL | null; port: number; secret: string; about: About; /** 저장한 API 키를 여는 열쇠. Google 로그인이면 반드시 있다 */ keys: string | null} & ({/** 비밀번호 하나로 운영자만 들어온다 */ hash: Hash; google: null} | {hash: null; google: Google});
/** Google 로그인의 설정. 이메일은 모두 소문자다 */
export type Google = {id: string; secret: string; /** 이미 있는 자료의 주인 */ owner: string; /** 가입을 허락한 이메일 */ allowed: string[]; /** 누구나 가입할 수 있게 열었는가(SIGNUP_OPEN). 이때 가입한 회원은 아래가 빠져도 계속 들어온다 */ open: boolean; /** 서비스의 이름, 운영자, 문의 이메일이 모두 있는가. 거짓이면 초대하지 않은 사람의 새 가입을 받지 않는다 */ ready: boolean};
/** 누가 운영하는 어떤 서비스인가. 로그인하지 않아도 보인다. 정하지 않은 것은 null이고 대신 지어내지 않는다 */
export type About = {/** 서비스의 이름 */ name: string | null; /** 운영자로 보일 이름 */ operator: string | null; /** 문의를 받을 이메일 */ contact: string | null};

/** .env에서 읽어도 되는 이름. 이 밖의 것은 .env에 적어도 서버의 설정으로 쓰지 않는다. 환경 변수가 있으면 그것이 먼저다 */
const IN_FILE = ['GOOGLE_CLIENT_ID', 'GOOGLE_CLIENT_SECRET', 'OWNER_EMAIL', 'ALLOWED_EMAILS', 'SIGNUP_OPEN', 'LOGIN_SECRET', 'KEYS_SECRET', 'SITE_NAME', 'OPERATOR_NAME', 'CONTACT_EMAIL'];
export function withFile(env: NodeJS.ProcessEnv, file: string): NodeJS.ProcessEnv {
  const text = fs.existsSync(file) ? fs.readFileSync(file, 'utf8') : '';
  const found = IN_FILE.flatMap((name) => { const value = new RegExp(`^[ \\t]*${name}[ \\t]*=[ \\t]*(.*?)[ \\t]*$`, 'm').exec(text)?.[1]?.replace(/^(["'])(.*)\1$/, '$2'); return value ? [[name, value]] : []; });
  return {...Object.fromEntries(found), ...env};
}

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
  const about = aboutOf(env), google = googleOf(env, missingIn(about).length === 0), keys = env.KEYS_SECRET?.trim() || null;
  if (keys !== null && !strong(keys)) need('KEYS_SECRET이 너무 단순합니다. npm run password -- --google을 실행해 나온 값을 그대로 넣어 주세요.');
  if (google && keys === null) need('KEYS_SECRET이 없습니다. 회원의 API 키를 잠글 열쇠가 있어야 가입을 받을 수 있습니다. npm run password -- --google을 실행해 나온 값을 넣어 주세요.');
  const hash = google ? null : hashOf(env.LOGIN_HASH?.trim() ?? '') ?? need('LOGIN_HASH가 없거나 모양이 다릅니다. 내 PC에서 npm run password를 실행해 나온 값을 그대로 넣어 주세요. 비밀번호를 그대로 적으면 안 됩니다. Google로 로그인하려면 GOOGLE_CLIENT_ID와 GOOGLE_CLIENT_SECRET을 넣습니다.');
  const secret = env.LOGIN_SECRET?.trim() ?? '';
  if (!strong(secret)) need('LOGIN_SECRET이 없거나 너무 단순합니다. npm run password를 실행해 나온 값을 그대로 넣어 주세요.');
  // 로그인의 열쇠를 바꾸거나 잃어도 API 키는 따로 지켜져야 한다. 하나가 새면 둘 다 새는 것이 된다
  if (secret === keys) need('LOGIN_SECRET과 KEYS_SECRET이 같습니다. npm run password -- --google을 실행해 나온 값을 각각 넣어 주세요.');
  // 올린 곳이 주소를 알려 주면 적지 않아도 된다. 자기 도메인을 붙이면 SITE_URL에 적는다
  const text = env.SITE_URL?.trim() || (env.RAILWAY_PUBLIC_DOMAIN ? `https://${env.RAILWAY_PUBLIC_DOMAIN}` : ''), url = text ? (URL.canParse(text) ? new URL(text) : need('SITE_URL이 올바른 주소가 아닙니다. https://로 시작하는 주소를 적어 주세요.')) : null;
  if (url && ((url.protocol !== 'https:' && !(url.protocol === 'http:' && url.hostname === 'localhost')) || url.pathname !== '/' || url.search || url.hash || url.username || url.password || url.hostname === '127.0.0.1')) need('SITE_URL에는 https://로 시작하는 주소만, 뒤에 다른 글 없이 적어 주세요.');
  if (google && !url) need('SITE_URL이 없습니다. Google에서 돌아올 주소를 만들 수 없습니다.');
  if (!env.DATA_DIR) need('DATA_DIR이 없습니다. 자료를 둘 폴더(볼륨)의 자리를 적어 주세요.');
  // 볼륨 밖에 저장하면 다시 올릴 때 영상이 모두 사라진다
  if (env.RAILWAY_ENVIRONMENT_ID || env.RAILWAY_ENVIRONMENT) {
    const mount = env.RAILWAY_VOLUME_MOUNT_PATH;
    if (!mount) need('볼륨이 연결되어 있지 않습니다. 볼륨 없이 켜면 다시 올릴 때 영상이 모두 사라지므로 켜지 않았습니다. 볼륨을 만들어 /data에 연결해 주세요.');
    const rest = path.relative(mount!, path.resolve(env.DATA_DIR!));
    if (rest.startsWith('..') || path.isAbsolute(rest)) need(`자료 폴더(${env.DATA_DIR})가 볼륨(${mount}) 밖에 있습니다. 볼륨의 Mount path를 /data로 바꿔 주세요.`);
  }
  return {url, port, secret, about, keys, ...(google ? {google, hash: null} : {google: null, hash: hash!})};
}

const EMAIL = /^[^\s@,;"'<>]+@[^\s@,;"'<>]+\.[^\s@,;"'<>]+$/, emails = (text: string | undefined) => (text ?? '').split(/[\s,;]+/).filter(Boolean).map((x) => x.toLowerCase());
/** 둘 다 없으면 Google 로그인을 쓰지 않는 것이다. 하나라도 있으면 나머지도 모두 있어야 켠다 */
function googleOf(env: NodeJS.ProcessEnv, ready: boolean): Google | null {
  const id = env.GOOGLE_CLIENT_ID?.trim() ?? '', secret = env.GOOGLE_CLIENT_SECRET?.trim() ?? '';
  if (!id && !secret) return null;
  if (!id || !secret) need(`${id ? 'GOOGLE_CLIENT_SECRET' : 'GOOGLE_CLIENT_ID'}이 없습니다. Google 로그인에는 두 값이 모두 있어야 합니다. 쓰지 않으려면 둘 다 비워 주세요.`);
  if (!/^[\w-]+\.apps\.googleusercontent\.com$/.test(id)) need('GOOGLE_CLIENT_ID의 모양이 다릅니다. .apps.googleusercontent.com으로 끝나는 값을 그대로 넣어 주세요.');
  const owner = emails(env.OWNER_EMAIL), allowed = emails(env.ALLOWED_EMAILS), open = env.SIGNUP_OPEN?.trim() ?? '';
  if (owner.length !== 1 || !EMAIL.test(owner[0]!)) need('OWNER_EMAIL에 이미 있는 자료의 주인이 될 Google 계정의 이메일을 하나만 적어 주세요.');
  // 어느 것이 틀렸는지는 적지 않는다. 이메일이 서버의 기록에 남는다
  if (!allowed.every((x) => EMAIL.test(x))) need('ALLOWED_EMAILS에 이메일이 아닌 것이 있습니다. 이메일을 쉼표로 나눠 적어 주세요.');
  if (!['', '0', '1'].includes(open)) need('SIGNUP_OPEN에는 0이나 1만 적을 수 있습니다. 비워 두면 허락한 이메일만 가입합니다.');
  return {id, secret, owner: owner[0]!, allowed, open: open === '1', ready};
}

/** 모르는 사람의 가입을 받기 전에 있어야 하는 것 (docs/41 7-6) */
const ABOUT = {name: 'SITE_NAME', operator: 'OPERATOR_NAME', contact: 'CONTACT_EMAIL'} as const;
/** 빠진 환경 값의 이름 */
export const missingIn = (about: About): string[] => (Object.keys(ABOUT) as (keyof About)[]).filter((k) => about[k] === null).map((k) => ABOUT[k]);
function aboutOf(env: NodeJS.ProcessEnv): About {
  const read = (key: keyof About) => env[ABOUT[key]]?.trim() || null, about = {name: read('name'), operator: read('operator'), contact: read('contact')};
  // 화면과 검색 정보에 그대로 나오는 글이다
  for (const key of ['name', 'operator'] as const) { const text = about[key]; if (text !== null && (text.length > 60 || /[<>"\p{Cc}]/u.test(text))) need(`${ABOUT[key]}은 60자까지이고 <, >, 큰따옴표와 줄바꿈을 쓸 수 없습니다.`); }
  if (about.contact !== null && !EMAIL.test(about.contact)) need('CONTACT_EMAIL이 이메일이 아닙니다. 문의를 받을 이메일 하나를 적어 주세요. 비워 두면 새 가입을 받지 않습니다.');
  return about;
}

/** 문(app.ts)이 화면에 알릴 것 */
export const doorOf = ({about, google}: Site) => ({about, signup: !google ? 'closed' as const : google.open && google.ready ? 'open' as const : 'invited' as const, missing: google?.open ? missingIn(about) : []});
