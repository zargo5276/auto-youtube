import {createHmac, randomBytes, scrypt, timingSafeEqual} from 'node:crypto';
import fs from 'node:fs';
import net from 'node:net';
import {setTimeout as wait} from 'node:timers/promises';
import type {Context} from 'hono';
import {deleteCookie, getSignedCookie, setSignedCookie} from 'hono/cookie';
import {z} from 'zod';
import {OWNER, type Account} from './account.ts';
import {AppError, writeJson} from './files.ts';

/** 서버 모드의 로그인. 비밀번호 하나이고, 서버에는 되돌릴 수 없는 값(해시)만 둔다. 규칙의 까닭은 docs/11 4장 */

export const SHORTEST = 15, LONGEST = 200;

/* ───────── 비밀번호 ───────── */

export type Hash = {ln: number; r: number; p: number; salt: Buffer; key: Buffer};
/** OWASP가 권하는 세기(2^15, 8, 3). 메모리 32MB를 쓰므로 한 번에 하나만 계산한다 */
const COST = {ln: 15, r: 8, p: 3};
const stretch = (password: string, {ln, r, p, salt}: Omit<Hash, 'key'>) => new Promise<Buffer>((done, fail) => scrypt(password.normalize('NFC'), salt, 32, {N: 2 ** ln, r, p, maxmem: 256 * 2 ** ln * r}, (e, key) => (e ? fail(e) : done(key))));

/** $가 들어가면 환경 변수를 읽는 곳에서 다른 값으로 바뀔 수 있어 점으로 잇는다 */
export async function makeHash(password: string) {
  const salt = randomBytes(16), key = await stretch(password, {...COST, salt});
  return ['scrypt', COST.ln, COST.r, COST.p, salt.toString('base64url'), key.toString('base64url')].join('.');
}
/** 모양이 다르거나 약하게 만든 것이면 null */
export function hashOf(text: string): Hash | null {
  const m = /^scrypt\.(\d{1,2})\.(\d{1,2})\.(\d{1,2})\.([\w-]{22,64})\.([\w-]{43})$/.exec(text);
  if (!m) return null;
  const [ln, r, p] = [Number(m[1]), Number(m[2]), Number(m[3])] as [number, number, number], salt = Buffer.from(m[4]!, 'base64url'), key = Buffer.from(m[5]!, 'base64url');
  return ln >= COST.ln && ln <= 17 && r === COST.r && p >= 1 && p <= 10 && 2 ** ln * p >= 2 ** COST.ln * COST.p && salt.length >= 16 && key.length === 32 ? {ln, r, p, salt, key} : null;
}
/** 쓸 수 없는 비밀번호면 까닭을 준다 */
export function weak(password: string): string | null {
  const size = [...password].length;
  if (size < SHORTEST) return `${SHORTEST}자보다 짧습니다. 지금 ${size}자입니다.`;
  if (size > LONGEST) return `${LONGEST}자보다 깁니다.`;
  if (new Set(password.toLowerCase()).size < 6) return '같은 글자가 너무 많이 되풀이됩니다.';
  if (/^(.{1,7})\1+.{0,7}$/.test(password)) return '같은 글이 되풀이됩니다.';
  if (/password|qwerty|asdfgh|12345678|비밀번호/i.test(password) && size < 24) return '흔히 쓰는 글이 들어 있습니다.';
  return null;
}

/* ───────── 틀린 횟수 ───────── */

/** 검사에서 바꾸는 자리 */
export const rules = {
  /** 한곳에서 이만큼 틀릴 때까지는 바로 다시 할 수 있다. 그 뒤로는 1분, 2분, 4분처럼 늘고 longest에서 멈춘다(분) */
  free: 5, longest: 15,
  /** IPv6는 한 사람이 /48을 통째로 받기도 한다. 그 안에서 모두 이만큼 틀리면 위와 같이 기다린다 */
  wide: 20,
  /**
   * 어디서 왔든 한 시간에 hourly번 넘게 틀리면, 하나를 확인할 때마다 gap(밀리초)을 쉰다. 막지는 않는다. 막으면 남이 일부러 틀려 주인까지 못 들어오게 할 수 있다.
   * IP를 끝없이 바꿔도 한 시간에 7천 번쯤이라, 15자가 넘는 비밀번호를 맞히지 못한다
   */
  hourly: 100, gap: 500,
  /** 기다리는 줄이 이보다 길면 받지 않는다. 확인은 한 번에 하나만 하므로 줄이 길어도 메모리를 더 쓰지 않는다 */
  line: 30,
  now: () => Date.now(),
};
const MINUTE = 60_000, HOUR = 60 * MINUTE;

const inWords = (ms: number) => `${Math.max(1, Math.ceil(ms / MINUTE))}분`;
const tooMany = (ms: number) => new AppError('too_many', '비밀번호를 여러 번 틀려 잠시 멈췄습니다', `${inWords(ms)} 뒤에 다시 로그인해 주세요.`, new Date(rules.now() + ms).toISOString());

const crowded = () => new AppError('too_many', '로그인 시도가 한꺼번에 몰려 있습니다', '10초쯤 뒤에 다시 로그인해 주세요.', new Date(rules.now() + 10_000).toISOString());

/** IPv6는 한 집에 주소가 수없이 많아 앞의 절반(/64)으로 묶는다 */
export function groupOf(ip: string) {
  const v4 = /^::ffff:(\d+\.\d+\.\d+\.\d+)$/i.exec(ip)?.[1] ?? ip;
  if (net.isIPv4(v4)) return v4;
  if (!net.isIPv6(v4)) return 'unknown';
  const [head = '', tail = ''] = new URL(`http://[${v4.split('%')[0]}]/`).hostname.slice(1, -1).split('::'), front = head ? head.split(':') : [], back = tail ? tail.split(':') : [];
  return [...front, ...Array<string>(Math.max(0, 8 - front.length - back.length)).fill('0'), ...back].slice(0, 4).join(':');
}
/** IPv6의 앞 세 칸(/48). 한 사람이 통째로 받기도 한다. IPv4면 null이다 */
export const wideOf = (group: string) => (group.includes(':') ? `${group.split(':').slice(0, 3).join(':')}/48` : null);
/**
 * 앞에 있는 프록시가 적어 준 주소. X-Forwarded-For는 보낸 사람이 앞에 덧붙일 수 있어 읽지 않는다. X-Real-IP도 속일 수 있는 곳이 있어 전체 횟수를 따로 센다.
 * 없으면 null이다. 이때 연결된 주소는 프록시의 것이라, 그것으로 세면 한 사람이 틀릴 때 모두가 막힌다
 */
function whoOf(c: Context, unknown: () => void) {
  const told = c.req.header('x-real-ip')?.trim();
  if (told && net.isIP(told)) return groupOf(told);
  unknown();
  return null;
}

/* ───────── 로그인한 사람 ───────── */

const Saved = z.strictObject({v: z.literal(1), /** 이때보다 먼저 로그인한 곳은 모두 끊는다 */ since: z.number(), /** 로그아웃한 것. 기한이 지나면 지운다 */ gone: z.array(z.strictObject({id: z.string(), until: z.number()}))});
/** account는 서버가 정한다. 쿠키나 주소에 적어 보내도 읽지 않는다 */
export type Who = {id: string; born: number; until: number; account: Account; /** Google로 로그인한 사람만. 로그인 부품의 번호와 화면에 보일 이름, 이메일 */ user?: string; name?: string; email?: string};
/** 앞에 붙은 __Host-는 https에서만, 이 주소에만 보내는 쿠키라는 뜻이다. 브라우저가 지킨다 */
const NAME = 'studio', OPTIONS = {prefix: 'host', path: '/', secure: true, httpOnly: true, sameSite: 'Strict'} as const;
/** 로그인 유지를 고르면 30일, 아니면 브라우저를 닫을 때까지이고 길어도 12시간 */
export const LONG = 30 * 24 * HOUR, SHORT = 12 * HOUR;

/** 가입할 때의 확인(legal.ts). again은 확인한 뒤에 판이 바뀌어 다시 확인받아야 하는 것 */
export type Confirmed = 'yes' | 'again' | 'no';
export type Member = {account: Account; /** 가입한 때 */ joined: number; confirmed: boolean; /** 나이와 약관을 한 번도 확인하지 않았으면 마지막으로 로그인한 때. 판이 바뀌어 다시 확인받는 사람은 null */ unsure?: number | null};
/** 로그인하는 방법 하나. 비밀번호면 enter가, Google이면 start와 back이 있다 */
export type Login = {
  /** 로그인했으면 누구인지. 아니면 null */ who: (c: Context) => Promise<Who | null>;
  /** 열려 있는 알림을 끊을지 본다 */ alive: (who: Who) => boolean;
  /** 거짓이면 저장하지 못해, 다시 켰을 때 되살아날 수 있다 */ leave: (c: Context, who: Who, everywhere: boolean) => boolean;
  /** 계정과 로그인한 기록을 지운다. Google로 가입했을 때만 있다 */ drop?: (id: string) => void;
  /** 나이와 이용 조건을 확인했는가. 없으면 확인받을 사람이 없는 서버다 */ confirmed?: (who: Who) => Confirmed;
  /** 확인한 것을 지금의 판과 함께 적는다 */ confirm?: (who: Who) => void;
  /** 회원만. 운영자는 넣지 않는다. 운영 지표의 합계를 내는 데만 쓴다 */ members?: () => Member[];
  enter?: (c: Context, password: string, keep: boolean) => Promise<Who>;
  /** Google의 주소를 준다 */ start?: (c: Context, keep: boolean) => Promise<string>;
  /** Google에서 돌아온 요청에 답한다 */ back?: (c: Context) => Promise<Response>;
};
export function makeLogin({hash, secret}: {hash: Hash; secret: string}, file: string): Login & Required<Pick<Login, 'enter'>> {
  // 비밀번호를 바꾸면 열쇠도 바뀌어 앞의 로그인이 모두 끊긴다
  const sign = createHmac('sha256', secret).update(`login ${hash.key.toString('hex')}`).digest('hex');
  let saved: z.infer<typeof Saved>, broken = false;
  try {
    saved = fs.existsSync(file) ? Saved.parse(JSON.parse(fs.readFileSync(file, 'utf8'))) : {v: 1, since: 0, gone: []};
  } catch {
    // 누가 로그아웃했는지 알 수 없으면 모두 다시 로그인하게 한다
    console.error('로그인 기록을 읽을 수 없어 모두 로그아웃했습니다');
    saved = {v: 1, since: rules.now(), gone: []};
    broken = true;
  }
  let warned = false;
  const warn = () => { if (!warned) console.error('접속한 곳의 주소(X-Real-IP)를 받지 못해, 틀린 횟수를 곳마다 나누지 않고 셉니다'); warned = true; };
  let again: NodeJS.Timeout | null = null;
  /** 먼저 끊고 나서 적는다. 적지 못하면(디스크가 가득 참) 거짓을 주고 1분마다 다시 해 본다 */
  function save(): boolean {
    if (again) clearTimeout(again);
    again = null;
    saved.gone = saved.gone.filter((g) => g.until > rules.now());
    try { writeJson(file, saved); return true; } catch (e) {
      console.error(`로그인 기록을 저장하지 못했습니다: ${(e as NodeJS.ErrnoException).code ?? (e as Error).name}`);
      again = setTimeout(save, MINUTE).unref();
      return false;
    }
  }
  if (broken) save();

  const alive = ({id, born, until}: Who) => { const now = rules.now(); return until > now && born <= now && born > saved.since && !saved.gone.some((g) => g.id === id); };
  /** 로그인했으면 누구인지. 서명이 다르거나 끝난 것이면 null */
  async function who(c: Context): Promise<Who | null> {
    const text = await getSignedCookie(c, sign, NAME, 'host'), m = typeof text === 'string' ? /^([\w-]{22})\.(\d{13})\.(\d{13})$/.exec(text) : null, found = m && {id: m[1]!, born: Number(m[2]), until: Number(m[3]), /** 비밀번호를 아는 사람은 운영자 하나다 */ account: OWNER};
    return found && alive(found) ? found : null;
  }

  const tries = new Map<string, {fails: number; until: number; last: number}>();
  let wrong: number[] = [], turn: Promise<unknown> = Promise.resolve(), waiting = 0;
  /** 맞는지 보기 전에 틀린 것으로 먼저 센다. 한꺼번에 많이 보내도 횟수를 넘지 못한다 */
  function count(from: string | null) {
    const now = rules.now();
    wrong = wrong.filter((t) => t > now - HOUR);
    for (const [key, t] of tries) if (t.last < now - HOUR && t.until < now) tries.delete(key);
    const wide = from && wideOf(from), keys: [string, number][] = from === null ? [] : [[from, rules.free], ...(wide ? [[wide, rules.wide] as [string, number]] : [])];
    const until = Math.max(0, ...keys.map(([key]) => tries.get(key)?.until ?? 0));
    if (until > now) throw tooMany(until - now);
    if (waiting >= rules.line) throw crowded();
    for (const [key, free] of keys) {
      const fails = (tries.get(key)?.fails ?? 0) + 1;
      tries.set(key, {fails, last: now, until: fails < free ? 0 : now + Math.min(rules.longest, 2 ** (fails - free)) * MINUTE});
    }
    wrong.push(now);
    return {slow: wrong.length > rules.hourly, forgive: () => { for (const [key] of keys) tries.delete(key); wrong.splice(wrong.indexOf(now), 1); }};
  }

  async function enter(c: Context, password: string, keep: boolean): Promise<Who> {
    const {slow, forgive} = count(whoOf(c, warn));
    waiting++;
    const mine = turn.then(async () => { if (slow) await wait(rules.gap); return stretch(password, hash); });
    turn = mine.catch(() => {});
    const right = await mine.then((key) => timingSafeEqual(key, hash.key)).finally(() => { waiting--; });
    if (!right) throw new AppError('wrong_password', '비밀번호가 맞지 않습니다', '한글과 영문, 대문자와 소문자를 확인해 주세요.');
    forgive();
    const now = rules.now(), found: Who = {id: randomBytes(16).toString('base64url'), born: now, until: now + (keep ? LONG : SHORT), account: OWNER};
    await setSignedCookie(c, NAME, `${found.id}.${found.born}.${found.until}`, sign, {...OPTIONS, ...(keep && {maxAge: LONG / 1000})});
    return found;
  }
  /** 이 프로그램이 켜져 있는 동안은 반드시 끊긴다. 거짓이면 파일에 적지 못해, 다시 켰을 때 되살아날 수 있다 */
  function leave(c: Context, who: Who, everywhere: boolean): boolean {
    saved = everywhere ? {v: 1, since: rules.now(), gone: []} : {...saved, gone: [...saved.gone, {id: who.id, until: who.until}]};
    deleteCookie(c, NAME, OPTIONS);
    // 남의 PC에서 본 그림과 영상이 브라우저에 남지 않게 한다
    c.header('clear-site-data', '"cache", "storage"');
    return save();
  }
  return {who, alive, enter, leave};
}
