import {AsyncLocalStorage} from 'node:async_hooks';
import {randomBytes} from 'node:crypto';
import fs from 'node:fs';
import net from 'node:net';
import path from 'node:path';
import {DatabaseSync} from 'node:sqlite';
import {betterAuth} from 'better-auth';
import {getOAuthState} from 'better-auth/api';
import {getMigrations} from 'better-auth/db/migration';
import type {Context} from 'hono';
import {deleteCookie} from 'hono/cookie';
import {accountOf, OWNER} from './account.ts';
import {LEGAL} from '../legal.ts';
import {AppError} from './files.ts';
import {groupOf, LONG, rules, SHORT, wideOf, type Confirmed, type Login, type Member, type Who} from './login.ts';
import type {Google} from './site.ts';

/**
 * Google 로그인 (docs/36 4-3). 로그인 부품은 Better Auth이고 이 파일만 부른다. 이 PC에서 켜거나 비밀번호로 로그인하는 서버에서는 읽지 않는다.
 * 부품이 여는 주소는 하나도 그대로 내놓지 않는다. 시작은 우리 주소(app.ts)가 정해 둔 값으로만 부르고, Google에서 돌아오는 주소 하나만 부품에 넘긴다.
 * 저장하는 개인정보는 이름과 이메일, Google이 준 계정 번호뿐이다. 사진, 토큰, 접속한 곳과 브라우저의 이름은 적지 않는다.
 */

/** Google에서 돌아오는 주소. Google 콘솔에 적는 것과 글자까지 같아야 한다 */
export const BACK = '/api/auth/callback/google';
/** 로그인하지 못한 까닭. 화면의 주소 뒤에 ?login=으로 붙는다 */
export type Refusal = 'not_allowed' | 'not_verified' | 'canceled' | 'expired' | 'other_account' | 'email_changed' | 'owner_unsure' | 'failed';
const REFUSALS: Record<string, Refusal> = {
  not_allowed: 'not_allowed', not_verified: 'not_verified', email_not_found: 'not_verified', access_denied: 'canceled',
  state_mismatch: 'expired', state_not_found: 'expired', please_restart_the_process: 'expired', state_invalid: 'expired', state_security_mismatch: 'expired',
  email_changed: 'email_changed', owner_unsure: 'owner_unsure', owner_taken: 'other_account',
  account_not_linked: 'other_account', unable_to_link_account: 'other_account',
};
/**
 * 검사에서 바꾸는 자리. 한곳에서 10분에 each번, IPv6면 한 사람이 통째로 받기도 하는 /48에서 wide번까지 로그인을 시작할 수 있다.
 * 모두 합친 횟수로는 거절하지 않는다. 한 사람이 일부러 채우면 다른 사람이 모두 못 들어온다. 시작해도 서버에는 아무것도 쌓이지 않는다(아래 storeStateStrategy)
 */
export const starts = {each: 20, wide: 60};
const TEN = 600_000, NAME = '__Host-member', ISSUERS = ['https://accounts.google.com', 'accounts.google.com'];
const low = (email: string) => email.trim().toLowerCase();

/** Google에서 돌아와 로그인을 마칠 때까지 들고 가는 것 */
type Trip = {keep: boolean; /** Google이 준 계정 번호와 이메일 */ sub?: string; email?: string};
export type GoogleLogin = Login & Required<Pick<Login, 'start' | 'back' | 'drop' | 'confirmed' | 'confirm' | 'members'>> & {close: () => void};
export async function makeGoogleLogin({origin, secret, google: {id: clientId, secret: clientSecret, owner, allowed, open, ready}}: {origin: string; secret: string; google: Google}, file: string): Promise<GoogleLogin> {
  // 처음 켜는 서버에는 자료 폴더가 아직 없다
  fs.mkdirSync(path.dirname(file), {recursive: true});
  const db = new DatabaseSync(file), trips = new AsyncLocalStorage<Trip>();
  db.exec('PRAGMA journal_mode = WAL; PRAGMA busy_timeout = 5000; PRAGMA secure_delete = ON');
  /**
   * 주인은 이메일이 아니라 Google 계정 번호(sub)로 정한다. 이메일은 바뀌고, 쓰던 주소를 다른 사람이 물려받기도 한다.
   * https://developers.google.com/identity/gsi/web/guides/verify-google-id-token
   * 처음 로그인할 때의 번호를 적어 두고 그 뒤로는 그것만 본다. 함께 적은 이메일은 서버에 적은 OWNER_EMAIL을 바꾼 것을 알아보는 데만 쓴다. 바꿀 수 있는 사람은 서버를 올린 사람뿐이다
   */
  db.exec('CREATE TABLE IF NOT EXISTS "owner" ("one" INTEGER PRIMARY KEY CHECK ("one" = 1), "sub" TEXT NOT NULL, "email" TEXT NOT NULL)');
  const ofOwner = db.prepare('SELECT "sub", "email" FROM "owner"'), pinned = () => { const row = ofOwner.get() as {sub: string; email: string} | undefined; return row?.email === owner ? row.sub : null; };
  /** 나이와 이용 조건을 확인한 기록. 판이 바뀌어 다시 확인하면 줄이 늘고 앞의 줄은 그대로 둔다. 그때 확인한 판을 남긴다 */
  db.exec('CREATE TABLE IF NOT EXISTS "agreement" ("userId" TEXT NOT NULL, "age" INTEGER NOT NULL, "terms" TEXT NOT NULL, "privacy" TEXT NOT NULL, "at" TEXT NOT NULL, PRIMARY KEY ("userId", "age", "terms", "privacy"))');
  /** 나이와 이용 조건을 확인하지 않은 사람이 마지막으로 로그인한 때. 로그인 기록(session)은 로그아웃하거나 기한이 지나면 지워지므로 따로 둔다. 확인하면 쓸 일이 없어 지운다 */
  db.exec('CREATE TABLE IF NOT EXISTS "waiting" ("userId" TEXT PRIMARY KEY, "seen" TEXT NOT NULL)');
  const auth = betterAuth({
    baseURL: origin, basePath: '/api/auth', secret, database: db, telemetry: {enabled: false}, trustedOrigins: [origin],
    // 오류에 받은 답이 통째로 붙어 오기도 한다. 부품이 지은 글의 앞부분만 적는다
    logger: {level: 'error', log: (_level, message) => console.error(`로그인: ${String(message).split(/[\n":]/)[0]!.slice(0, 200)}`)},
    onAPIError: {errorURL: '/'},
    rateLimit: {enabled: false},
    socialProviders: {google: {clientId, clientSecret, prompt: 'select_account', disableIdTokenSignIn: true, mapProfileToUser: (p) => ({name: String(p.name ?? '').slice(0, 100), image: undefined})}},
    account: {accountLinking: {enabled: false}, updateAccountOnSignIn: false, storeAccountCookie: false, /* 시작한 것을 표가 아니라 잠근 쿠키에 둔다. 로그인하지 않은 사람이 표를 늘리지 못한다 */ storeStateStrategy: 'cookie'},
    session: {expiresIn: LONG / 1000, disableSessionRefresh: true, cookieCache: {enabled: false}},
    user: {validateUserInfo: ({user, source}) => {
      const p = (source.oauth?.profile ?? {}) as Record<string, unknown>;
      if (source.oauth?.providerId !== 'google' || p.aud !== clientId || !ISSUERS.includes(String(p.iss)) || !(Number(p.exp) * 1000 > Date.now() - 60_000)) return {error: 'wrong_token'};
      if (p.email_verified !== true || user.emailVerified !== true || !user.email) return {error: 'not_verified'};
      const sub = String(p.sub ?? ''), email = low(user.email), old = ofSub.get(sub) as {email: string} | undefined, trip = trips.getStore();
      if (!sub || !trip) return {error: 'wrong_token'};
      if (email === owner) {
        // Gmail 주소이거나 회사의 Workspace 계정일 때만 Google이 그 이메일의 주인을 안다
        if (!/@gmail\.com$/.test(email) && !(typeof p.hd === 'string' && p.hd)) return {error: 'owner_unsure'};
        const sure = pinned();
        if (sure !== null && sure !== sub) return {error: 'owner_taken'};
        // 주인이 Google에서 이메일을 바꾸고 서버의 OWNER_EMAIL도 바꿨으면 그대로 이어진다. 그 밖에는 아래에서 거절한다
        if (old && low(old.email) !== email && !wasOwner(sub)) return {error: 'email_changed'};
      } else {
        // 가입한 뒤에 이메일이 바뀌었다. 어느 쪽으로 허락한 것인지 알 수 없다
        if (old && low(old.email) !== email) return {error: 'email_changed'};
        // 서비스의 이름과 연락처가 없는 동안에는 누구나 가입하게 열어 두었어도 새 사람을 받지 않는다. 그 전에 가입한 사람은 그대로 들어온다
        if (!allowed.includes(email) && !(open && (ready || old))) return {error: 'not_allowed'};
      }
      Object.assign(trip, {sub, email});
      return undefined;
    }},
    databaseHooks: {
      user: {create: {before: async (user) => ({data: {...user, image: null}})}},
      account: {create: {before: async (a) => ({data: {...a, accessToken: null, refreshToken: null, idToken: null, accessTokenExpiresAt: null, refreshTokenExpiresAt: null, scope: null}})}},
      session: {create: {before: async (s) => {
        const keep = (await getOAuthState())?.keep === true, trip = trips.getStore();
        // 가입이나 로그인을 정말 마치는 때에만 적는다. 위의 확인만 지나고 거절된 사람이 주인으로 남지 않는다
        if (!trip?.sub || (ofUser.get(s.userId) as {sub: string} | undefined)?.sub !== trip.sub) throw new Error('확인한 계정이 아닙니다');
        trip.keep = keep;
        if (trip.email === owner && pinned() === null) {
          db.prepare('INSERT OR REPLACE INTO "owner" ("one", "sub", "email") VALUES (1, ?, ?)').run(trip.sub, owner);
          db.prepare('UPDATE "user" SET "email" = ? WHERE "id" = ?').run(owner, s.userId);
        }
        if (confirmedOf(s.userId) === 'no') db.prepare('INSERT OR REPLACE INTO "waiting" ("userId", "seen") VALUES (?, ?)').run(s.userId, new Date().toISOString());
        return {data: {...s, ipAddress: null, userAgent: null, expiresAt: new Date(Date.now() + (keep ? LONG : SHORT))}};
      }}},
    },
    advanced: {
      // 번호는 폴더의 이름이 된다. 윈도는 대문자와 소문자를 같은 폴더로 보므로 소문자와 숫자만 쓴다
      database: {generateId: () => randomBytes(12).toString('hex')},
      useSecureCookies: false, cookiePrefix: '__Host-login', defaultCookieAttributes: {secure: true, httpOnly: true, path: '/', sameSite: 'lax'},
      // 로그인을 시작할 때의 쿠키는 Google에서 돌아올 때 와야 해서 Lax다. 로그인한 뒤의 쿠키는 이 사이트의 화면에서만 보낸다
      cookies: {session_token: {name: NAME, attributes: {sameSite: 'strict'}}},
      disableCSRFCheck: false, disableOriginCheck: false, ipAddress: {disableIpTracking: true},
    },
  });
  await (await getMigrations(auth.options)).runMigrations();
  // 이 표가 없던 때의 계정. 로그인 기록이 남아 있으면 그때부터, 없으면 지금부터 센다
  db.prepare('INSERT INTO "waiting" ("userId", "seen") SELECT u."id", coalesce((SELECT max("createdAt") FROM "session" WHERE "userId" = u."id"), ?) FROM "user" u WHERE u."id" NOT IN (SELECT "userId" FROM "waiting") AND u."id" NOT IN (SELECT "userId" FROM "agreement")').run(new Date().toISOString());
  const ofSession = db.prepare('SELECT s."expiresAt" AS until, u."email" AS email, u."id" AS user FROM "session" s JOIN "user" u ON u."id" = s."userId" WHERE s."id" = ?');
  const ofUser = db.prepare('SELECT "accountId" AS sub FROM "account" WHERE "userId" = ? AND "providerId" = \'google\''), ofSub = db.prepare('SELECT u."email" AS email FROM "account" a JOIN "user" u ON u."id" = a."userId" WHERE a."accountId" = ? AND a."providerId" = \'google\'');
  /** OWNER_EMAIL을 바꾸기 전에 주인이던 계정인가 */
  const wasOwner = (sub: string) => (ofOwner.get() as {sub: string} | undefined)?.sub === sub;
  /** 지금 들어올 수 있는 사람인지와 주인인지. 허락을 거두면 이미 로그인한 사람도 막힌다 */
  const roleOf = (user: string, email: string): 'owner' | 'member' | null => {
    const sub = (ofUser.get(user) as {sub: string} | undefined)?.sub;
    if (sub !== undefined && sub === pinned()) return 'owner';
    return low(email) !== owner && (open || allowed.includes(low(email))) ? 'member' : null;
  };
  const sweep = () => { db.exec('DELETE FROM "verification"'); db.prepare('DELETE FROM "session" WHERE "expiresAt" < ?').run(new Date().toISOString()); };
  sweep();

  /** 로그아웃한 것. 표에서 지우지 못해도(디스크가 가득 참) 이 프로그램이 켜져 있는 동안은 끊긴다 */
  const gone = new Map<string, number>(), cut = new Map<string, number>();
  const isGone = ({id, user, born}: Who) => gone.has(id) || born <= (cut.get(user!) ?? -1);
  const undone = new Map<string, () => void>();
  let again: NodeJS.Timeout | null = null;
  function erase(): boolean {
    if (again) clearTimeout(again);
    again = null;
    try { for (const [key, work] of undone) { work(); undone.delete(key); } return true; } catch (e) {
      console.error(`로그아웃을 저장하지 못했습니다: ${(e as NodeJS.ErrnoException).code ?? (e as Error).name}`);
      again = setTimeout(erase, 60_000).unref();
      return false;
    }
  }

  async function who(c: Context): Promise<Who | null> {
    const cookie = c.req.header('cookie');
    if (!cookie?.includes(NAME)) return null;
    const got = await auth.api.getSession({headers: new Headers({cookie})});
    const role = got?.user.emailVerified ? roleOf(got.user.id, got.user.email) : null;
    if (!got || !role) return null;
    const {session, user} = got, found: Who = {id: session.id, born: session.createdAt.getTime(), until: session.expiresAt.getTime(), user: user.id, name: user.name, email: user.email, account: role === 'owner' ? OWNER : accountOf(user.id)};
    return isGone(found) ? null : found;
  }
  const alive = (w: Who) => {
    if (isGone(w) || w.until <= Date.now()) return false;
    const row = ofSession.get(w.id) as {until: string; email: string; user: string} | undefined;
    return row !== undefined && Date.parse(row.until) > Date.now() && roleOf(row.user, row.email) !== null;
  };
  function leave(c: Context, w: Who, everywhere: boolean): boolean {
    if (everywhere) { cut.set(w.user!, Date.now()); undone.set(`user ${w.user}`, () => db.prepare('DELETE FROM "session" WHERE "userId" = ? AND "createdAt" <= ?').run(w.user!, new Date(cut.get(w.user!)!).toISOString())); }
    else { for (const [id, until] of gone) if (until < Date.now()) gone.delete(id); gone.set(w.id, w.until); undone.set(w.id, () => db.prepare('DELETE FROM "session" WHERE "id" = ?').run(w.id)); }
    deleteCookie(c, NAME, {path: '/', secure: true, httpOnly: true, sameSite: 'Strict'});
    c.header('clear-site-data', '"cache", "storage"');
    return erase();
  }

  const agreed = db.prepare('SELECT max("age" >= ? AND "terms" = ? AND "privacy" = ?) AS now, count(*) AS n FROM "agreement" WHERE "userId" = ?');
  const confirmedOf = (user: string): Confirmed => { const {now, n} = agreed.get(LEGAL.age, LEGAL.terms, LEGAL.privacy, user) as {now: number | null; n: number}; return now ? 'yes' : n ? 'again' : 'no'; };
  /** 운영자는 이용 조건을 정하는 쪽이라 확인받지 않는다 */
  const confirmed = (w: Who): Confirmed => (w.account.id === OWNER.id ? 'yes' : confirmedOf(w.user!));
  const confirm = (w: Who) => { db.prepare('INSERT OR IGNORE INTO "agreement" ("userId", "age", "terms", "privacy", "at") VALUES (?, ?, ?, ?, ?)').run(w.user!, LEGAL.age, LEGAL.terms, LEGAL.privacy, new Date().toISOString()); db.prepare('DELETE FROM "waiting" WHERE "userId" = ?').run(w.user!); };
  const members = (): Member[] => (db.prepare('SELECT u."id" AS id, u."email" AS email, u."createdAt" AS at, a."accountId" AS sub, (SELECT "seen" FROM "waiting" WHERE "userId" = u."id") AS seen FROM "user" u JOIN "account" a ON a."userId" = u."id" AND a."providerId" = \'google\'').all() as {id: string; email: string; at: string; sub: string; seen: string | null}[])
    // OWNER_EMAIL을 바꾼 바로 뒤에는 앞의 주인과 새 주인 모두 아직 주인으로 적히지 않았다
    .filter((u) => u.sub !== pinned()).map((u) => { const state = confirmedOf(u.id), joined = Date.parse(u.at); return {account: accountOf(u.id), joined, confirmed: state === 'yes', unsure: state === 'no' && u.seen !== null && !wasOwner(u.sub) && low(u.email) !== owner ? Date.parse(u.seen) : null}; });

  /** 계정을 지운다. 로그인한 기록, Google 계정 번호, 이름과 이메일이 모두 없어진다. 하나라도 지우지 못하면 아무것도 지우지 않고 오류를 낸다 */
  function drop(id: string) {
    cut.set(id, Date.now());
    db.exec('BEGIN IMMEDIATE');
    try {
      for (const [table, key] of [['session', 'userId'], ['agreement', 'userId'], ['waiting', 'userId'], ['account', 'userId'], ['user', 'id']] as const) db.prepare(`DELETE FROM "${table}" WHERE "${key}" = ?`).run(id);
      db.exec('COMMIT');
    } catch (e) { db.exec('ROLLBACK'); throw e; }
    // 쓰던 기록(-wal)에 옛 글이 남지 않게 표에 합치고 비운다
    db.exec('PRAGMA wal_checkpoint(TRUNCATE)');
  }

  const tries = new Map<string, number[]>();
  function count(c: Context) {
    const now = rules.now(), ip = c.req.header('x-real-ip')?.trim() ?? '', from = net.isIP(ip) ? groupOf(ip) : null;
    for (const [key, all] of tries) if (all.at(-1)! < now - TEN) tries.delete(key);
    const wide = from && wideOf(from), keys: [string, number][] = from === null ? [] : [[from, starts.each], ...(wide ? [[wide, starts.wide] as [string, number]] : [])], recent = (key: string) => (tries.get(key) ?? []).filter((t) => t > now - TEN);
    if (keys.some(([key, most]) => recent(key).length >= most)) throw new AppError('too_many', '로그인을 여러 번 시도해 잠시 멈췄습니다', '10분쯤 뒤에 다시 로그인해 주세요.', new Date(now + TEN).toISOString());
    for (const [key] of keys) tries.set(key, [...recent(key), now]);
  }
  const carry = (from: Headers, c: Context, edit = (x: string) => x) => { for (const x of from.getSetCookie()) c.header('set-cookie', edit(x), {append: true}); };
  /** 로그인을 시작한다. 이용자가 갈 Google의 주소를 돌려준다. 돌아올 곳은 서버가 정하고, 보낸 내용에서 받지 않는다 */
  async function start(c: Context, keep: boolean): Promise<string> {
    count(c);
    const {headers, response} = await auth.api.signInSocial({body: {provider: 'google', callbackURL: '/', errorCallbackURL: '/', disableRedirect: true, additionalData: {keep}}, headers: new Headers({origin}), returnHeaders: true});
    if (!response.url) throw new Error('Google의 주소를 받지 못했습니다');
    carry(headers, c);
    return response.url;
  }
  /** Google에서 돌아왔다. 부품에는 쿠키와 주소만 넘긴다. 어디로 보낼지는 부품의 답이 아니라 여기서 정한다 */
  async function back(c: Context): Promise<Response> {
    sweep();
    const trip: Trip = {keep: false}, res = await trips.run(trip, () => auth.handler(new Request(`${origin}${BACK}${new URL(c.req.url).search}`, {headers: {cookie: c.req.header('cookie') ?? ''}})));
    const to = res.headers.get('location'), error = to === null ? 'failed' : new URL(to, origin).searchParams.get('error');
    // 유지를 고르지 않았으면 브라우저를 닫을 때 지워지는 쿠키로 바꾼다
    carry(res.headers, c, (x) => (x.startsWith(`${NAME}=`) && !trip.keep ? x.replace(/;\s*(max-age|expires)=[^;]*/gi, '') : x));
    return c.redirect(error === null ? '/' : `/?login=${Object.hasOwn(REFUSALS, error) ? REFUSALS[error] : 'failed'}`, 302);
  }
  return {who, alive, leave, drop, start, back, confirmed, confirm, members, close: () => { if (again) clearTimeout(again); db.close(); }};
}
