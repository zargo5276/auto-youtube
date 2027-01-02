import assert from 'node:assert/strict';
import {randomBytes} from 'node:crypto';
import {fork} from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {pathToFileURL} from 'node:url';
import {DatabaseSync} from 'node:sqlite';
import {setTimeout as wait} from 'node:timers/promises';
import {after, before, test} from 'node:test';
import {RenderInternals} from '@remotion/renderer';
import {chromium} from 'playwright-core';

/**
 * Google 로그인과 회원의 키 (docs/36 조각 3, 4). Google은 가짜다. 부품(Better Auth)과 문(app.ts)은 모두 진짜다.
 * 가짜 Google은 부품이 토큰을 바꾸러 가는 주소(oauth2.googleapis.com/token) 하나를 가로챈다. 그 밖의 바깥 주소로 나가면 실패한다.
 */
const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'studio-test-')), DATA = path.join(dir, 'data');
Object.assign(process.env, {SERVER_MODE: '1', DATA_DIR: DATA, TEMP: dir, TMP: dir});
delete process.env.ENV_FILE;
fs.mkdirSync(DATA, {recursive: true});
const {accountOf, inAccount, OWNER} = await import('../src/server/account.ts'), {createApp} = await import('../src/server/app.ts'), {makeGoogleLogin, starts} = await import('../src/server/auth.ts'), {siteOf, SiteError, withFile} = await import('../src/server/site.ts');
const files = await import('../src/server/files.ts'), {hasVault, seal, unseal, useVault} = await import('../src/server/vault.ts'), {newProject} = await import('../src/server/templates.ts'), {itemsOf, gatherTo} = await import('../src/server/backup.ts'), {tidy} = await import('../src/server/tidy.ts');
const {LEGAL} = await import('../src/legal.ts'), {missingIn, doorOf} = await import('../src/server/site.ts');
const {forgetSecrets, quietEnv} = await import('../src/server/env.ts'), {ff} = await import('../src/server/ffmpeg.ts'), film = await import('../src/server/film.ts');

const HOST = 'studio.example', ORIGIN = `https://${HOST}`, PORT = 24447, ID = '1234-fake.apps.googleusercontent.com', secret = () => randomBytes(32).toString('base64url');
const env = {SERVER_MODE: '1', SITE_URL: ORIGIN, PORT: String(PORT), DATA_DIR: DATA, GOOGLE_CLIENT_ID: ID, GOOGLE_CLIENT_SECRET: `fake-client-secret`, OWNER_EMAIL: 'Owner@Example.com', ALLOWED_EMAILS: 'a@example.com, b@example.com', LOGIN_SECRET: secret(), KEYS_SECRET: secret()};
const site = siteOf(env)!, DB = path.join(DATA, 'auth.db');
const open = (change: object = {}) => makeGoogleLogin({origin: ORIGIN, secret: site.secret, google: {...site.google!, ...change}}, DB), appOf = (login: Awaited<ReturnType<typeof open>>) => createApp({ports: [PORT], site: {url: site.url, port: PORT, login}});
let login = await open(), app = appOf(login);
useVault(site.keys);

/* ───────── 가짜 Google ───────── */

type Claims = Record<string, unknown>;
const TOKENS = ['ya29.fake-access-token', '1//fake-refresh-token'], PICTURE = 'https://lh3.example/photo-of-person', codes = new Map<string, Claims>(), asked: URLSearchParams[] = [];
const coded = (x: unknown) => Buffer.from(JSON.stringify(x)).toString('base64url'), real = globalThis.fetch;
before(() => {
  globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = new URL(input instanceof Request ? input.url : String(input));
    assert.equal(url.origin + url.pathname, 'https://oauth2.googleapis.com/token', '다른 곳으로 나갔다');
    const form = new URLSearchParams(String(init?.body ?? await (input as Request).text())), claims = codes.get(form.get('code')!);
    asked.push(form);
    if (!claims) return Response.json({error: 'invalid_grant'}, {status: 400});
    return Response.json({access_token: TOKENS[0], refresh_token: TOKENS[1], expires_in: 3600, token_type: 'Bearer', scope: 'openid email profile', id_token: `${coded({alg: 'RS256', kid: 'k'})}.${coded(claims)}.${Buffer.from('fake-signature').toString('base64url')}`});
  }) as typeof fetch;
});
after(async () => { globalThis.fetch = real; login.close(); await wait(50); fs.rmSync(dir, {recursive: true, force: true, maxRetries: 5}); });
const claimsOf = (email: string, more: Claims = {}): Claims => ({iss: 'https://accounts.google.com', aud: ID, sub: `sub-${email.toLowerCase()}`, email, email_verified: true, hd: email.split('@')[1], name: `${email.split('@')[0]}의 이름`, picture: PICTURE, iat: Math.floor(Date.now() / 1000), exp: Math.floor(Date.now() / 1000) + 3600, ...more});

let count = 0;
/** 쿠키를 들고 다니는 브라우저 하나. 저마다 다른 곳에서 접속한다 */
function browser(on = () => app) {
  const ip = `203.0.113.${++count}`;
  const jar = new Map<string, string>(), set: string[] = [];
  const ask = async (at: string, {method = 'GET', body, headers = {}}: {method?: string; body?: unknown; headers?: Record<string, string>} = {}) => {
    const res = await on().fetch(new Request(`http://${HOST}${at}`, {method, redirect: 'manual', body: body === undefined ? undefined : JSON.stringify(body), headers: {host: HOST, cookie: [...jar].map(([k, v]) => `${k}=${v}`).join('; '), 'user-agent': 'FAKE-BROWSER-NAME', 'x-real-ip': ip, ...(body !== undefined && {'content-type': 'application/json'}), ...(method !== 'GET' && {'x-app': '1', origin: ORIGIN}), ...headers}}));
    for (const x of res.headers.getSetCookie()) { set.push(x); const [, name, value] = /^([^=]+)=([^;]*)/.exec(x)!; if (!value || /max-age=0/i.test(x)) jar.delete(name!); else jar.set(name!, value); }
    return res;
  };
  /** Google에 다녀온다 */
  const go = async (claims: Claims | null, {keep = false, query = {}, agree = true}: {keep?: boolean; query?: Record<string, string>; /** 들어오자마자 나이와 약관을 확인한다 */ agree?: boolean} = {}) => {
    const first = await ask('/api/login/google', {method: 'POST', body: {keep}});
    assert.equal(first.status, 200, await first.clone().text());
    const url = new URL(((await first.json()) as {url: string}).url), code = randomBytes(8).toString('hex');
    if (claims) codes.set(code, claims);
    const back = `/api/auth/callback/google?${new URLSearchParams({state: url.searchParams.get('state')!, ...(claims ? {code} : {error: 'access_denied'}), ...query})}`, res = await ask(back, {headers: {'sec-fetch-site': 'cross-site', 'sec-fetch-mode': 'navigate', 'sec-fetch-dest': 'document', referer: 'https://accounts.google.com/'}});
    if (agree && res.headers.get('location') === '/') assert.equal((await ask('/api/welcome', {method: 'POST', body: {age: true, terms: LEGAL.terms, privacy: LEGAL.privacy}})).status, 200);
    return {url, back, res, to: res.headers.get('location')};
  };
  return {jar, set, ask, go, me: async () => (await (await ask('/api/login')).json()) as {in: boolean; how: string; me: {name: string; email: string; owner: boolean; confirmed: string} | null}};
}
const rows = (sql: string) => { const db = new DatabaseSync(DB, {readOnly: true}); try { return db.prepare(sql).all() as Record<string, unknown>[]; } finally { db.close(); } };

/* ───────── 로그인 ───────── */

test('허락한 사람은 Google로 가입하고 자기 빈 작업실을 본다. 다시 로그인해도 같은 계정이다', async () => {
  inAccount(OWNER, () => newProject('주인의 비밀 영상', 'long'));
  const a = browser();
  assert.deepEqual(await a.me(), {in: false, how: 'google', me: null});
  assert.equal((await a.ask('/api/home')).status, 401);
  const {url, res, to, back} = await a.go(claimsOf('A@example.com'));
  assert.deepEqual([res.status, to], [302, '/']);
  // 시작할 때 Google에 보내는 것
  assert.equal(url.origin + url.pathname, 'https://accounts.google.com/o/oauth2/v2/auth');
  assert.deepEqual([url.searchParams.get('redirect_uri'), url.searchParams.get('scope')!.split(' ').sort(), url.searchParams.get('code_challenge_method')], [`${ORIGIN}/api/auth/callback/google`, ['email', 'openid', 'profile'], 'S256']);
  assert.ok(!url.href.includes(env.GOOGLE_CLIENT_SECRET));
  assert.ok(asked.at(-1)!.get('code_verifier'));
  assert.deepEqual(await a.me(), {in: true, how: 'google', me: {name: 'A의 이름', email: 'a@example.com', owner: false, confirmed: 'yes'}});
  const home = await a.ask('/api/home'), text = await home.text();
  assert.equal(home.status, 200);
  assert.ok(!text.includes('주인의 비밀 영상'));
  assert.equal((await a.ask('/api/projects', {method: 'POST', body: {topic: 'A의 영상', format: 'long'}})).status, 200);
  const user = rows('SELECT id FROM "user"')[0]!.id as string;
  assert.match(user, /^[a-z0-9]{8,40}$/);
  assert.equal(fs.readdirSync(path.join(DATA, 'users', user, 'projects')).length, 1);
  // 쿠키: 로그인한 뒤의 것은 이 사이트에서만, 시작할 때의 것은 Google에서 돌아올 때도 온다. 모두 https와 이 주소에만
  for (const x of a.set) { assert.match(x, /^__Host-/); assert.match(x, /; ?secure/i); assert.match(x, /; ?httponly/i); assert.match(x, /; ?path=\/(;|$)/i); assert.ok(!/domain=/i.test(x), x); }
  const session = a.set.filter((x) => x.startsWith('__Host-member='));
  assert.match(session[0]!, /samesite=strict/i);
  assert.ok(!/max-age|expires/i.test(session[0]!), '유지를 고르지 않으면 브라우저를 닫을 때 지워진다');
  // 같은 주소로 또 돌아와도 다시 로그인되지 않는다
  assert.equal((await browser().ask(back)).headers.get('location'), '/?login=expired');
  const other = browser();
  assert.equal((await other.go(claimsOf('a@example.com'), {keep: true})).to, '/');
  assert.match(other.set.find((x) => x.startsWith('__Host-member='))!, /max-age=2592000/i);
  assert.equal(((await (await other.ask('/api/home')).json()) as any).videos.length, 1);
  assert.equal(rows('SELECT id FROM "user"').length, 1);
  const spans = rows('SELECT "createdAt" AS a, "expiresAt" AS b FROM "session" ORDER BY "createdAt"').map((r) => Math.round((Date.parse(String(r.b)) - Date.parse(String(r.a))) / 3_600_000));
  assert.deepEqual(spans, [12, 720]);
});

test('저장하는 개인정보는 이름과 이메일뿐이다. 사진, 토큰, 접속한 곳은 파일 어디에도 없다', async () => {
  assert.deepEqual(rows('SELECT name, email, image FROM "user"').map((r) => ({...r})), [{name: 'A의 이름', email: 'a@example.com', image: null}]);
  for (const r of rows('SELECT * FROM "account"')) assert.deepEqual([r.accessToken, r.refreshToken, r.idToken, r.scope, r.password], [null, null, null, null, null]);
  for (const r of rows('SELECT * FROM "session"')) assert.deepEqual([r.ipAddress, r.userAgent], [null, null]);
  for (const name of fs.readdirSync(DATA).filter((n) => n.startsWith('auth.db'))) { const bytes = fs.readFileSync(path.join(DATA, name)).toString('latin1'); for (const x of [...TOKENS, PICTURE, 'FAKE-BROWSER-NAME', '203.0.113', env.GOOGLE_CLIENT_SECRET, 'ZmFrZS1zaWduYXR1cmU']) assert.ok(!bytes.includes(x), `${name}: ${x}`); }
});

test('이미 있는 자료는 주인 이메일의 것이다. Google이 확인하지 않은 이메일이면 주인도 들이지 않는다', async () => {
  const x = browser();
  for (const email_verified of [false, undefined, 'true']) assert.equal((await x.go(claimsOf('owner@example.com', {email_verified, sub: 'thief'}))).to, '/?login=not_verified');
  assert.equal((await x.ask('/api/home')).status, 401);
  assert.equal((await x.go(claimsOf('owner@example.com'))).to, '/');
  assert.deepEqual((await x.me()).me, {name: 'owner의 이름', email: 'owner@example.com', owner: true, confirmed: 'yes'});
  assert.match(await (await x.ask('/api/home')).text(), /주인의 비밀 영상/);
  // 같은 이메일을 적은 다른 Google 계정은 이어 주지 않는다
  const thief = browser();
  assert.equal((await thief.go(claimsOf('owner@example.com', {sub: 'another-person'}))).to, '/?login=other_account');
  assert.equal((await thief.me()).in, false);
});

test('허락하지 않은 이메일, 남의 앱의 토큰, 취소, 어긋난 답은 로그인되지 않고 표에도 남지 않는다', async (t) => {
  const told = t.mock.method(console, 'error', () => {}), users = rows('SELECT id FROM "user"').length, x = browser();
  const cases: [Claims | null, string, Record<string, string>?][] = [
    [claimsOf('stranger@example.com'), 'not_allowed'], [claimsOf('a@example.com.evil.example'), 'not_allowed'], [claimsOf('a@example.com', {aud: 'other.apps.googleusercontent.com'}), 'failed'], [claimsOf('a@example.com', {iss: 'https://evil.example'}), 'failed'],
    [claimsOf('a@example.com', {exp: 1}), 'failed'], [null, 'canceled'], [claimsOf('a@example.com'), 'expired', {state: 'made-up'}], [claimsOf('a@example.com'), 'failed', {code: 'wrong'}], [claimsOf('a@example.com', {email: undefined}), 'not_verified'],
  ];
  for (const [claims, why, query] of cases) { const {to, res} = await x.go(claims, {query}); assert.deepEqual([res.status, to], [302, `/?login=${why}`], why); assert.equal((await x.me()).in, false, why); }
  assert.equal(rows('SELECT id FROM "user"').length, users);
  // 이메일을 바꾼 계정도 지금의 이메일로 다시 본다
  assert.equal((await x.go(claimsOf('moved@example.com', {sub: 'sub-a@example.com'}))).to, '/?login=email_changed');
  // 다른 브라우저에서 시작한 답을 나에게 붙여 남의 계정으로 로그인시키지 못한다
  const evil = browser(), first = (await (await evil.ask('/api/login/google', {method: 'POST', body: {keep: false}})).json()) as {url: string}, code = 'evil-code';
  codes.set(code, claimsOf('b@example.com'));
  const me = browser();
  assert.equal((await me.ask(`/api/auth/callback/google?${new URLSearchParams({state: new URL(first.url).searchParams.get('state')!, code})}`)).headers.get('location'), '/?login=expired');
  assert.equal((await me.me()).in, false);
  const log = told.mock.calls.map((c) => c.arguments.map(String).join(' ')).join('\n');
  for (const s of ['@example', ...TOKENS, env.GOOGLE_CLIENT_SECRET]) assert.ok(!log.includes(s), `기록에 ${s}`);
});

test('로그아웃하면 그 기기만, 모든 기기에서 로그아웃하면 그 사람의 것만 모두 끊긴다. 다시 켜도 그대로다', async (t) => {
  const [one, two, other] = [browser(), browser(), browser()];
  for (const x of [one, two]) await x.go(claimsOf('a@example.com'), {keep: true});
  await other.go(claimsOf('b@example.com'), {keep: true});
  const copy = [...one.jar], news = await two.ask('/api/events'), reader = news.body!.getReader();
  t.after(() => reader.cancel());
  await reader.read();
  const kept = () => rows('SELECT id FROM "session"').length, had = kept();
  const out = await one.ask('/api/login', {method: 'DELETE'});
  assert.equal(kept(), had - 1, '다시 켜도 되살아나지 않게 표에서도 지운다');
  assert.deepEqual([await out.json(), out.headers.get('clear-site-data')], [{ok: true, saved: true}, '"cache", "storage"']);
  assert.equal(one.jar.has('__Host-member'), false);
  for (const [k, v] of copy) one.jar.set(k, v);
  assert.equal((await one.ask('/api/home')).status, 401, '베껴 둔 쿠키도 듣지 않는다');
  assert.equal((await two.ask('/api/home')).status, 200);
  const copy2 = [...two.jar];
  assert.equal(((await (await two.ask('/api/login?everywhere=1', {method: 'DELETE'})).json()) as any).saved, true);
  for (const [k, v] of copy2) two.jar.set(k, v);
  assert.equal((await two.ask('/api/home')).status, 401);
  assert.equal((await other.ask('/api/home')).status, 200, '남의 로그인은 그대로다');
  // 열어 둔 알림도 닫힌다. 다음 소식이나 25초마다의 확인 때 닫히고, 그 사이에는 아무것도 보내지 않는다
  const closed = (async () => { while (!(await reader.read()).done); return true; })();
  assert.equal(await Promise.race([closed, wait(35_000, false)]), true, '알림이 끊기지 않았다');
  login.close();
  app = appOf(login = await open());
  assert.deepEqual([(await two.ask('/api/home')).status, (await other.ask('/api/home')).status], [401, 200]);
  // 허락을 거두면 이미 로그인한 사람도 막힌다
  login.close();
  app = appOf(login = await open({allowed: ['a@example.com']}));
  assert.equal((await other.ask('/api/home')).status, 401);
  // 여는 값을 켜면 누구나 가입한다. 기본은 꺼져 있다
  assert.equal(site.google!.open, false);
  login.close();
  app = appOf(login = await open({open: true, ready: true}));
  assert.equal((await browser().go(claimsOf('anyone@example.com'))).to, '/');
  login.close();
  app = appOf(login = await open());
});

test('표에서 지우지 못해도 켜져 있는 동안은 끊긴다', async (t) => {
  t.mock.method(console, 'error', () => {});
  const x = browser();
  await x.go(claimsOf('a@example.com'));
  const copy = [...x.jar], lock = new DatabaseSync(DB);
  lock.exec('BEGIN IMMEDIATE');
  const res = (await (await x.ask('/api/login', {method: 'DELETE'})).json()) as {saved: boolean};
  lock.exec('ROLLBACK');
  lock.close();
  assert.equal(res.saved, false);
  for (const [k, v] of copy) x.jar.set(k, v);
  assert.equal((await x.ask('/api/home')).status, 401);
});

test('로그인 부품의 쓰지 않는 주소는 로그인했든 아니든 모두 404이고, 다른 로그인 방법도 없다', async () => {
  const {betterAuth} = await import('better-auth'), all = Object.values(betterAuth({secret: secret(), baseURL: ORIGIN}).api).flatMap((e) => ((e as {path?: string}).path ? [(e as {path: string}).path] : []));
  assert.ok(all.length > 20, `부품의 주소 ${all.length}개`);
  const a = browser(), none = browser();
  await a.go(claimsOf('a@example.com'));
  for (const x of [a, none]) for (const method of ['GET', 'POST']) for (const at of ['', '/', ...all.map((p) => p.replace(/:\w+/g, 'github')), '/callback/google/', '/callback/Google', '/Callback/google', '/sign-in/social', '/callback/google/../../sign-up/email', '/ok', '/error']) {
    const res = await x.ask(`/api/auth${at}`, {method, ...(method === 'POST' && {body: {email: 'x@example.com', password: 'x'.repeat(20), name: 'x'}})});
    assert.equal(res.status, 404, `${method} /api/auth${at}`);
  }
  assert.equal((await a.ask('/api/auth/callback/google', {method: 'POST', body: {}})).status, 404);
  assert.equal((await none.ask('/api/login', {method: 'POST', body: {password: 'x'.repeat(20), keep: false}, headers: {'content-length': '60'}})).status, 404, '비밀번호로는 들어오지 못한다');
  // 시작할 때 다른 것을 적어 보내도 받지 않는다
  for (const body of [{keep: false, callbackURL: 'https://evil.example'}, {keep: false, idToken: {token: 'x'}}, {keep: false, scopes: ['https://www.googleapis.com/auth/drive']}, {}]) assert.equal((await none.ask('/api/login/google', {method: 'POST', body})).status, 400);
});

test('남의 사이트에서 보낸 요청은 Google에서 돌아오는 화면 이동 말고 모두 막는다', async () => {
  const a = browser();
  await a.go(claimsOf('a@example.com'));
  const from = (site: string, mode = 'cors') => ({'sec-fetch-site': site, 'sec-fetch-mode': mode}), status = async (at: string, more: Parameters<typeof a.ask>[1]) => (await a.ask(at, more)).status;
  for (const s of ['cross-site', 'same-site']) {
    assert.equal(await status('/api/home', {headers: from(s, 'navigate')}), 403);
    assert.equal(await status('/api/login', {headers: from(s)}), 403);
    assert.equal(await status('/api/login/google', {method: 'POST', body: {keep: true}, headers: from(s)}), 403);
    assert.equal(await status('/api/login', {method: 'DELETE', headers: from(s)}), 403);
    assert.equal(await status('/api/auth/callback/google', {headers: from(s, 'no-cors')}), 403, '그림으로 불러도 막는다');
    assert.equal(await status('/api/auth/callback/google?state=x&code=y', {headers: from(s, 'navigate')}), 302);
  }
  assert.equal(await status('/api/login/google', {method: 'POST', body: {keep: true}, headers: {origin: 'https://evil.example'}}), 403);
  assert.equal(await status('/api/login/google', {method: 'POST', body: {keep: true}, headers: {'x-app': ''}}), 403);
  assert.equal(await status('/api/auth/callback/google', {headers: {host: 'evil.example'}}), 403);
  assert.equal((await a.me()).in, true, '막힌 요청은 로그인을 건드리지 않는다');
  const res = await a.ask('/api/auth/callback/google?state=x&code=y');
  assert.deepEqual([res.headers.get('cache-control'), res.headers.get('referrer-policy')], ['no-store', 'no-referrer']);
});

test('로그인을 끝없이 시작하지 못한다', async (t) => {
  t.mock.property(starts, 'each', 3);
  const x = browser(), go = (ip: string) => x.ask('/api/login/google', {method: 'POST', body: {keep: false}, headers: {'x-real-ip': ip}});
  for (let i = 0; i < 3; i++) assert.equal((await go('198.51.100.9')).status, 200);
  const no = await go('198.51.100.9');
  assert.deepEqual([no.status, Number(no.headers.get('retry-after')) > 0], [429, true]);
  assert.equal((await go('198.51.100.10')).status, 200, '다른 곳은 그대로다');
});

test('한 사람이 아무리 많이 시작해도 다른 사람은 로그인한다. IPv6는 /48로도 묶어 센다', async (t) => {
  t.mock.property(starts, 'wide', 5);
  const x = browser(), go = async (ip: string) => (await x.ask('/api/login/google', {method: 'POST', body: {keep: false}, headers: {'x-real-ip': ip}})).status;
  for (let i = 0; i < 620; i++) assert.equal(await go(`198.18.${i >> 8}.${i & 255}`), 200);
  assert.equal(rows('SELECT * FROM "verification"').length, 0, '시작한 것은 표에 쌓이지 않는다');
  const other = browser();
  assert.equal((await other.go(claimsOf('b@example.com'))).to, '/');
  // /64를 바꿔 가며 해도 /48에서 멈춘다. 다른 /48은 그대로다
  const all = [];
  for (let i = 0; i < 6; i++) all.push(await go(`2001:db8:1:${i.toString(16)}::1`));
  assert.deepEqual(all, [200, 200, 200, 200, 200, 429]);
  assert.equal(await go('2001:db8:2::1'), 200);
});

test('주인은 처음 로그인한 Google 계정 번호로만 정한다. 이메일이 같거나 바뀐 다른 사람은 주인이 되지 못한다', async (t) => {
  t.mock.method(console, 'error', () => {});
  const folder = fs.mkdtempSync(path.join(dir, 'owner-')), file = path.join(folder, 'auth.db'), G = site.google!;
  let owner = 'new-owner@example.com', door: Awaited<ReturnType<typeof open>>, on: typeof app;
  const start = async (google: object = {}) => { door = await makeGoogleLogin({origin: ORIGIN, secret: site.secret, google: {...G, owner, open: true, ready: true, ...google}}, file); on = appOf(door); }, again = async (google: object = {}) => { door.close(); await start(google); };
  await start();
  t.after(() => door.close());
  const b = () => browser(() => on), isOwner = async (x: ReturnType<typeof b>) => (await x.me()).me?.owner;
  // 먼저 가입한 회원이 Google에서 이메일을 주인의 것으로 바꿨다
  const member = b();
  assert.equal((await member.go(claimsOf('m@example.com', {sub: 'S-member'}))).to, '/');
  assert.equal((await b().go(claimsOf(owner, {sub: 'S-member'}))).to, '/?login=email_changed');
  // 표의 이메일이 바뀌어도 번호가 다르면 주인이 아니다
  const db = new DatabaseSync(file), email = db.prepare('UPDATE "user" SET "email" = ? WHERE "email" = ?');
  email.run(owner, 'm@example.com');
  assert.deepEqual([(await member.me()).in, (await member.ask('/api/home')).status], [false, 401]);
  email.run('m@example.com', owner);
  assert.equal(await isOwner(member), false);
  // Google이 그 이메일의 주인을 모르는 계정
  for (const hd of [undefined, '', true]) assert.equal((await b().go(claimsOf(owner, {sub: 'S-odd', hd}))).to, '/?login=owner_unsure');
  assert.equal((db.prepare('SELECT count(*) AS n FROM "owner"').get() as {n: number}).n, 0, '거절한 사람은 적지 않는다');
  const me = b();
  assert.equal((await me.go(claimsOf(owner, {sub: 'S-owner'}))).to, '/');
  assert.equal(await isOwner(me), true);
  assert.equal((await b().go(claimsOf(owner, {sub: 'S-thief'}))).to, '/?login=other_account');
  // 주인의 줄이 사라져도(되살리기, 잘못 지움) 적어 둔 번호가 아니면 받지 않는다
  db.exec('DELETE FROM "account" WHERE "accountId" = \'S-owner\'; DELETE FROM "user" WHERE "email" = \'new-owner@example.com\'');
  assert.equal((await b().go(claimsOf(owner, {sub: 'S-thief'}))).to, '/?login=other_account');
  assert.equal((await b().go(claimsOf(owner, {sub: 'S-owner'}))).to, '/');
  await again();
  const back = b();
  await back.go(claimsOf(owner, {sub: 'S-owner'}));
  assert.equal(await isOwner(back), true, '다시 켜도 그대로다');
  // 주인이 이메일을 바꿨다. 서버의 값을 고치기 전에는 거절하고, 고치면 이어진다
  assert.equal((await b().go(claimsOf('moved@example.com', {sub: 'S-owner'}))).to, '/?login=email_changed');
  owner = 'moved@example.com';
  await again();
  assert.equal((await back.me()).me?.owner ?? false, false, '값을 바꾸면 앞의 주인은 더 주인이 아니다');
  const moved = b();
  assert.equal((await moved.go(claimsOf(owner, {sub: 'S-owner'}))).to, '/');
  assert.deepEqual([(await moved.me()).me?.email, await isOwner(moved)], [owner, true]);
  // Gmail은 회사 표시가 없어도 된다
  owner = 'someone@gmail.com';
  await again();
  const g = b();
  assert.equal((await g.go(claimsOf(owner, {sub: 'S-gmail', hd: undefined}))).to, '/');
  assert.equal(await isOwner(g), true);
  db.close();
});

test('기한이 지난 로그인은 표에 남아 있어도 듣지 않고, 열어 둔 알림도 끊긴다', async (t) => {
  const x = browser();
  await x.go(claimsOf('a@example.com'), {keep: true});
  const who = (await login.who({req: {header: (n: string) => (n === 'cookie' ? `__Host-member=${x.jar.get('__Host-member')}` : undefined)}} as never))!;
  assert.deepEqual([login.alive(who), login.alive({...who, until: Date.now() - 1})], [true, false], '들고 있던 기한도 본다');
  const db = new DatabaseSync(DB), set = db.prepare('UPDATE "session" SET "expiresAt" = ? WHERE "id" = ?');
  t.after(() => db.close());
  set.run(new Date(Date.now() - 1000).toISOString(), who.id);
  assert.equal(login.alive(who), false, '표의 기한을 본다');
  assert.equal((await x.ask('/api/home')).status, 401);
});

test('까닭의 이름에 없는 말이 와도 "failed"로만 보낸다', async () => {
  const x = browser();
  for (const error of ['constructor', '__proto__', 'toString', 'https://evil.example']) assert.equal((await x.go(null, {query: {error}})).to, '/?login=failed', error);
});

/* ───────── 계정 삭제 ───────── */

test('계정을 삭제하면 로그인 기록, 이름, 이메일, 폴더가 모두 없어지고 남의 것은 그대로다. 다시 가입하면 빈 계정이다', async () => {
  const [one, two, other, owner] = [browser(), browser(), browser(), browser()], sub = 'sub-gone@example.com';
  login.close();
  app = appOf(login = await open({allowed: ['a@example.com', 'b@example.com', 'gone@example.com']}));
  for (const x of [one, two]) await x.go(claimsOf('gone@example.com'), {keep: true});
  await other.go(claimsOf('b@example.com'));
  await owner.go(claimsOf('owner@example.com'));
  assert.equal((await one.ask('/api/projects', {method: 'POST', body: {topic: '사라질 영상', format: 'long'}})).status, 200);
  const id = rows('SELECT id FROM "user" WHERE email = \'gone@example.com\'')[0]!.id as string, home = path.join(DATA, 'users', id);
  assert.ok(fs.existsSync(home));
  assert.equal((await one.ask('/api/account', {method: 'DELETE'})).status, 400, '확인했다는 표시가 있어야 한다');
  assert.equal((await owner.ask('/api/account?sure=1', {method: 'DELETE'})).status, 403, '운영자의 자료는 여기서 지우지 않는다');
  const res = await one.ask('/api/account?sure=1', {method: 'DELETE'});
  assert.deepEqual([res.status, await res.json()], [200, {ok: true}]);
  assert.match(res.headers.get('clear-site-data')!, /"cookies"/);
  for (const x of [one, two]) assert.equal((await x.ask('/api/home')).status, 401, '다른 기기도 끊긴다');
  assert.equal(fs.existsSync(home), false);
  assert.deepEqual(fs.readdirSync(path.join(DATA, 'leaving')), []);
  for (const name of fs.readdirSync(DATA).filter((n) => n.startsWith('auth.db'))) { const text = fs.readFileSync(path.join(DATA, name)).toString('latin1'); for (const x of ['gone@example.com', sub, id]) assert.ok(!text.includes(x), `${name}: ${x}`); }
  assert.deepEqual([(await other.ask('/api/home')).status, (await owner.me()).me?.owner], [200, true]);
  const again = browser();
  await again.go(claimsOf('gone@example.com'));
  assert.deepEqual(((await (await again.ask('/api/home')).json()) as any).videos, []);
  // 지우다 꺼진 것은 다음에 켤 때 마저 지운다. 폴더만 옮기고 표를 지우지 못한 때다
  const next = rows('SELECT id FROM "user" WHERE email = \'gone@example.com\'')[0]!.id as string, left = path.join(DATA, 'leaving', next);
  fs.mkdirSync(left, {recursive: true});
  fs.writeFileSync(path.join(left, 'x.json'), '{}');
  tidy();
  assert.ok(fs.existsSync(left), '표를 지울 수 없으면 표시를 남긴다');
  tidy(login.drop);
  assert.deepEqual([fs.existsSync(left), rows('SELECT id FROM "user" WHERE email = \'gone@example.com\'').length, (await again.ask('/api/home')).status], [false, 0, 401]);
});

/* ───────── 설정 ───────── */

test('Google 값이 모두 있을 때만 켜고, 하나라도 모자라면 까닭을 알린다. 없으면 비밀번호 로그인이다', async () => {
  const no = (change: Record<string, string>, say: RegExp) => assert.throws(() => siteOf({...env, ...change}), (e: Error) => e instanceof SiteError && say.test(e.message) && !Object.values(env).some((x) => x.length > 20 && e.message.includes(x)) && !/@example/i.test(e.message), String(say));
  no({GOOGLE_CLIENT_SECRET: ''}, /GOOGLE_CLIENT_SECRET/); no({GOOGLE_CLIENT_ID: ''}, /GOOGLE_CLIENT_ID/); no({GOOGLE_CLIENT_ID: 'x'}, /모양/); no({OWNER_EMAIL: ''}, /OWNER_EMAIL/); no({OWNER_EMAIL: 'a@example.com,b@example.com'}, /OWNER_EMAIL/);
  no({ALLOWED_EMAILS: 'a@example.com, 아무나'}, /ALLOWED_EMAILS/); no({SIGNUP_OPEN: 'yes'}, /SIGNUP_OPEN/); no({KEYS_SECRET: ''}, /KEYS_SECRET/); no({KEYS_SECRET: 'x'.repeat(50)}, /KEYS_SECRET/); no({LOGIN_SECRET: ''}, /LOGIN_SECRET/); no({LOGIN_SECRET: secret().slice(0, 42)}, /LOGIN_SECRET/); no({LOGIN_SECRET: 'ab12'.repeat(20)}, /LOGIN_SECRET/); no({LOGIN_SECRET: env.KEYS_SECRET}, /같습니다/); no({KEYS_SECRET: ` ${env.LOGIN_SECRET} `}, /같습니다/); no({SITE_URL: ''}, /SITE_URL/);
  assert.deepEqual(site.google, {id: ID, secret: env.GOOGLE_CLIENT_SECRET, owner: 'owner@example.com', allowed: ['a@example.com', 'b@example.com'], open: false, ready: false});
  const {makeHash} = await import('../src/server/login.ts'), old = siteOf({...env, GOOGLE_CLIENT_ID: '', GOOGLE_CLIENT_SECRET: '', KEYS_SECRET: '', LOGIN_HASH: await makeHash('초록 기린이 계단을 오른다 9')})!;
  assert.deepEqual([old.google, old.hash !== null], [null, true]);
  // .env에서는 정해 둔 이름만 읽고, 환경 변수가 먼저다
  const file = path.join(dir, 'dot.env');
  fs.writeFileSync(file, `SERVER_MODE=1\nDATA_DIR=C:/evil\nGOOGLE_CLIENT_ID="${ID}"\r\nOWNER_EMAIL=me@example.com\nGEMINI_FREE_KEY=AQ.not-this\n`);
  assert.deepEqual(withFile({OWNER_EMAIL: 'first@example.com'}, file), {GOOGLE_CLIENT_ID: ID, OWNER_EMAIL: 'first@example.com'});
  assert.equal(siteOf(withFile({}, file)), null, '.env로는 서버 모드가 켜지지 않는다');
});

test('진짜로 켜도 Google 로그인이 열리고, 켠 뒤의 기록에 비밀 값과 이메일이 없다', async () => {
  const data = path.join(dir, 'live'), port = 24471, child = fork(path.join(import.meta.dirname, '../src/server/main.ts'), {silent: true, execArgv: ['--import', pathToFileURL(path.join(import.meta.dirname, 'env-look.mjs')).href], env: {...process.env, ...env, ENV_FILE: path.join(dir, 'none.env'), DATA_DIR: data, PORT: String(port), SITE_URL: `http://localhost:${port}`, GEMINI_API_KEY: 'AQ.live-left-over'}}), log: string[] = [];
  for (const o of [child.stdout!, child.stderr!]) o.on('data', (b) => log.push(String(b)));
  fs.mkdirSync(data, {recursive: true});
  try {
    const at = `http://localhost:${port}`;
    for (let i = 0; i < 300 && !(await real(`${at}/health`).then((r) => r.ok, () => false)); i++) { assert.equal(child.exitCode, null, log.join('')); await wait(100); }
    assert.deepEqual(await (await real(`${at}/api/login`)).json(), {in: false, how: 'google', me: null});
    const res = await real(`${at}/api/login/google`, {method: 'POST', headers: {'content-type': 'application/json', 'x-app': '1', origin: at}, body: '{"keep":false}'});
    assert.equal(new URL(((await res.json()) as {url: string}).url).searchParams.get('redirect_uri'), `${at}/api/auth/callback/google`);
    for (const x of [env.GOOGLE_CLIENT_SECRET, env.LOGIN_SECRET, env.KEYS_SECRET, 'wner@']) assert.ok(!log.join('').includes(x));
    // 켠 서버의 안쪽: 읽고 난 비밀은 환경 변수에 없고, 키를 여는 열쇠는 KEYS_SECRET이다
    const seen = new Promise<{env: Record<string, string>; opened: string | null}>((ok) => child.once('message', ok as never));
    child.send({sealed: seal('owner', 'OPENAI_KEY', 'sk-live'), account: 'owner', name: 'OPENAI_KEY'});
    const inner = await seen, text = JSON.stringify(inner.env);
    assert.equal(inner.opened, 'sk-live');
    assert.equal(inner.env.DATA_DIR, data);
    for (const x of [env.GOOGLE_CLIENT_SECRET, env.LOGIN_SECRET, env.KEYS_SECRET, env.OWNER_EMAIL, 'a@example.com', 'AQ.live-left-over']) assert.ok(!text.includes(x), x.slice(0, 6));
  } finally { const end = new Promise((ok) => child.once('exit', ok)); child.kill(); await end; }
});

test('숨은 브라우저와 ffmpeg에 비밀 값이 넘어가지 않는다', async (t) => {
  const more = {GOOGLE_CLIENT_SECRET: `leak-1`, LOGIN_SECRET: 'leak-2', KEYS_SECRET: 'leak-3', OWNER_EMAIL: 'leak-4', GEMINI_API_KEY: 'leak-5', SOMETHING_NEW: 'leak-6'};
  Object.assign(process.env, more);
  t.after(() => { for (const k of Object.keys(more)) delete process.env[k]; });
  const clean = (e: unknown, what: string) => { assert.ok(e && typeof e === 'object', what); assert.ok(!JSON.stringify(e).includes('leak-'), what); assert.ok(Object.keys(e).some((k) => k.toUpperCase() === 'PATH'), what); };
  let got: any;
  const real = RenderInternals.callFf;
  t.mock.method(RenderInternals, 'callFf', (o: Parameters<typeof real>[0]) => { got = o.options; return real(o); });
  await ff('ffmpeg', ['-version']);
  clean(got.env, 'ffmpeg');
  assert.equal(got.extendEnv, false, '빼고 남은 것에 다시 더하지 않는다');
  let seen: unknown;
  t.mock.method(chromium, 'launchPersistentContext', async (_: string, o: {env: unknown}) => { seen = o.env; throw new Error('그만'); });
  await assert.rejects(inAccount(OWNER, () => film.drawPart({origin: 'http://127.0.0.1:1'}, 'x', {} as never, {first: 0, last: 1}, path.join(dir, 'p.mp4'), new AbortController().signal, () => {})), /그만/);
  clean(seen, '숨은 브라우저');
  clean(quietEnv(), 'quietEnv');
  const all: Record<string, string | undefined> = {...more, PATH: 'x', DATA_DIR: 'd', FILM_BROWSER: 'chrome', LOGIN_HASH: 'leak-7', RAILWAY_TOKEN: 'leak-8'};
  forgetSecrets(all);
  assert.deepEqual(Object.keys(all).sort(), ['DATA_DIR', 'FILM_BROWSER', 'PATH', 'SOMETHING_NEW']);
});

/* ───────── 회원의 키 ───────── */

const KEY = 'fake-MEMBER-KEY-abcdef0123456789', OWNERS = 'AQ.OWNER-KEY-abcdef0123456789';
/** 폴더의 모든 파일에서 글을 찾는다 */
const holds = (folder: string, text: string) => fs.readdirSync(folder, {recursive: true, withFileTypes: true}).filter((f) => f.isFile() && fs.readFileSync(path.join(f.parentPath, f.name)).includes(text)).map((f) => f.name);

test('회원의 키는 잠가서 저장한다. 폴더, 백업, 기록, 오류 글, 답 어디에도 키의 글이 없다', async (t) => {
  const told = t.mock.method(console, 'error', () => {}), said = t.mock.method(console, 'log', () => {}), a = browser(), answers: string[] = [];
  await a.go(claimsOf('a@example.com'));
  // 같은 것을 두 번 바꿔 끼우면 되돌릴 때 엉킨다. 한 번만 끼우고 답만 바꾼다
  let status = 200;
  t.mock.method(globalThis, 'fetch', async () => (status === 200 ? Response.json({data: [{id: 'gpt-6.2-sol'}]}) : new Response(JSON.stringify({error: {message: `Incorrect API key provided: ${KEY}`}}), {status})));
  const user = (rows('SELECT id FROM "user" WHERE email = \'a@example.com\'')[0]!.id as string), A = accountOf(user), put = async (code: number) => { status = code; const res = await a.ask('/api/settings/keys', {method: 'PUT', body: {name: 'openai', key: KEY}}); answers.push(await res.text()); return res.status; };
  assert.equal(await put(401), 400, '틀린 키는 저장하지 않는다');
  assert.equal(fs.existsSync(path.join(A.dir, 'keys.json')), false);
  assert.equal(await put(200), 200);
  assert.equal(inAccount(A, () => files.envValue('OPENAI_KEY')), KEY, '그 사람의 일에서만 열린다');
  const settings = await (await a.ask('/api/settings')).text();
  answers.push(settings);
  assert.match(settings, /"openai":\{"tail":"6789"\}/, '끝 네 글자는 보인다');
  inAccount(OWNER, () => files.saveEnv('GEMINI_PAID_KEY', OWNERS));
  for (const key of [KEY, OWNERS]) assert.deepEqual(holds(DATA, key), []);
  for (const key of [KEY, OWNERS]) assert.deepEqual(holds(DATA, Buffer.from(key).toString('base64url')), []);
  assert.equal(fs.existsSync(path.join(A.dir, 'keys.env')) || fs.existsSync(path.join(DATA, 'keys.env')), false);
  const mine = Buffer.from(await (await a.ask('/api/backup.tar')).arrayBuffer()).toString('latin1'), sealed = JSON.parse(fs.readFileSync(path.join(A.dir, 'keys.json'), 'utf8')).keys.OPENAI_KEY as string;
  for (const x of [KEY, sealed, 'keys.json', 'auth.db']) assert.ok(!mine.includes(x), `회원의 백업에 ${x.slice(0, 12)}`);
  // 운영자가 모두 모은 것에는 누가 누구인지만 있고 로그인한 기록과 키가 없다
  const all = path.join(dir, 'all');
  await gatherTo(all, DATA);
  for (const x of [KEY, OWNERS, sealed]) assert.deepEqual(holds(all, x), []);
  assert.deepEqual([fs.existsSync(path.join(all, 'users', user, 'keys.json')), fs.existsSync(path.join(all, 'keys.json'))], [false, false]);
  const db = new DatabaseSync(path.join(all, 'auth.db'), {readOnly: true}), count = (name: string) => (db.prepare(`SELECT count(*) AS n FROM "${name}"`).get() as {n: number}).n, token = rows('SELECT token FROM "session"')[0]!.token as string;
  assert.ok(count('user') >= 2);
  assert.deepEqual([count('session'), count('verification')], [0, 0]);
  db.close();
  assert.deepEqual(holds(all, token), [], '지운 줄이 파일에 남지 않는다');
  for (const x of [...answers, ...[...told.mock.calls, ...said.mock.calls].map((c) => c.arguments.map(String).join(' '))]) assert.ok(!x.includes(KEY), x.slice(0, 200));
});

test('남의 폴더나 다른 칸으로 옮긴 키, 고친 키, 열쇠가 바뀐 키는 열리지 않는다. 열쇠가 없으면 저장하지 않는다', async (t) => {
  t.mock.method(console, 'error', () => {});
  const A = accountOf('aaaaaaaaaaaaaaaa'), B = accountOf('bbbbbbbbbbbbbbbb'), one = seal(A.id, 'OPENAI_KEY', KEY);
  assert.notEqual(one, seal(A.id, 'OPENAI_KEY', KEY), '같은 키를 두 번 잠가도 다르다');
  assert.equal(unseal(A.id, 'OPENAI_KEY', one), KEY);
  const last = one.at(-3)!, changed = `${one.slice(0, -3)}${last === 'A' ? 'B' : 'A'}${one.slice(-2)}`;
  for (const [who, name, text] of [[B.id, 'OPENAI_KEY', one], [A.id, 'GEMINI_PAID_KEY', one], [A.id, 'OPENAI_KEY', changed], [A.id, 'OPENAI_KEY', 'v1.a.b.c'], [A.id, 'OPENAI_KEY', '']] as const) assert.equal(unseal(who, name, text), null);
  for (const who of [A, B]) fs.mkdirSync(who.dir, {recursive: true});
  inAccount(A, () => files.saveEnv('OPENAI_KEY', KEY));
  fs.copyFileSync(path.join(A.dir, 'keys.json'), path.join(B.dir, 'keys.json'));
  assert.deepEqual([A, B].map((who) => inAccount(who, () => files.envValue('OPENAI_KEY'))), [KEY, null]);
  useVault(secret());
  assert.equal(inAccount(A, () => files.envValue('OPENAI_KEY')), null, '열지 못하면 없는 것으로 보고 다시 넣게 한다');
  useVault(null);
  assert.equal(hasVault(), false);
  assert.throws(() => inAccount(A, () => files.saveEnv('OPENAI_KEY', KEY)), /준비가 되지 않았습니다/);
  assert.deepEqual(holds(A.dir, KEY), []);
  useVault(site.keys);
  inAccount(A, () => files.saveEnv('OPENAI_KEY', null));
  assert.equal(inAccount(A, () => files.envValue('OPENAI_KEY')), null);
  // 앞서 글 그대로 적어 둔 키는 켤 때 잠그고 지운다
  for (const who of [B, OWNER]) fs.writeFileSync(path.join(who.dir, 'keys.env'), `# 메모\nTAVILY_KEY=${KEY}\nPIXABAY_API_KEY=\n`);
  fs.rmSync(path.join(B.dir, 'keys.json'));
  tidy();
  for (const who of [B, OWNER]) { assert.equal(inAccount(who, () => files.envValue('TAVILY_KEY')), KEY); assert.equal(fs.existsSync(path.join(who.dir, 'keys.env')), false); }
  assert.deepEqual(holds(DATA, KEY), []);
});

test('회원은 운영자의 키와 구독을 쓸 수 없다. 서버에서는 누구도 구독을 고르지 못한다', async () => {
  inAccount(OWNER, () => files.saveEnv('GEMINI_PAID_KEY', OWNERS));
  const b = browser(), owner = browser(), claude = {maker: 'claude', model: 'sonnet'}, choose = (x: typeof b, body: object) => x.ask('/api/settings/ai', {method: 'PUT', body: {agreed: true, ...body}});
  await b.go(claimsOf('b@example.com'));
  await owner.go(claimsOf('owner@example.com'));
  const keys = ((await (await b.ask('/api/settings')).json()) as any).ai;
  assert.deepEqual([Object.values(keys.keys).filter(Boolean), keys.plan], [[], false]);
  assert.match(await (await owner.ask('/api/settings')).text(), /"gemini_paid":\{"tail"/);
  for (const x of [b, owner]) for (const body of [{main: claude, light: claude}, {main: {maker: 'gemini_paid', model: 'gemini-3.8-flash'}, light: claude}]) { const res = await choose(x, body); assert.equal(res.status, 409); assert.match(await res.text(), /Claude 구독을 쓸 수 없습니다|API 키가 없습니다/); }
  const res = await choose(b, {main: {maker: 'gemini_paid', model: 'gemini-3.8-flash'}, light: {maker: 'gemini_paid', model: 'gemini-3.8-flash'}});
  assert.deepEqual([res.status, /API 키가 없습니다/.test(await res.text())], [409, true]);
  assert.equal((await b.ask('/api/settings/keys/gemini_paid/check', {method: 'POST'})).status, 409);
});

/* ───────── 가입을 열 자격과 가입 확인 (docs/41 7-2, 7-6) ───────── */

const ABOUT = {SITE_NAME: '시험 작업실', OPERATOR_NAME: '시험 운영자', CONTACT_EMAIL: 'help@example.com'};
test('이름, 운영자, 문의 이메일 가운데 하나라도 없으면 SIGNUP_OPEN이 켜져 있어도 새 가입을 열지 않는다', () => {
  for (const drop of [[], ['SITE_NAME'], ['OPERATOR_NAME'], ['CONTACT_EMAIL'], Object.keys(ABOUT)]) {
    const made = siteOf({...env, SIGNUP_OPEN: '1', ...ABOUT, ...Object.fromEntries(drop.map((k) => [k, ' ']))})!;
    assert.deepEqual([made.google!.open, made.google!.ready, missingIn(made.about), doorOf(made).signup], [true, drop.length === 0, drop, drop.length ? 'invited' : 'open'], drop.join());
  }
  assert.equal(doorOf(siteOf({...env, ...ABOUT})!).signup, 'invited', 'SIGNUP_OPEN이 없으면 초대한 사람만 받는다');
  for (const bad of [{CONTACT_EMAIL: 'not-an-email'}, {SITE_NAME: '<b>'}, {OPERATOR_NAME: 'a\nb'}]) assert.throws(() => siteOf({...env, ...ABOUT, ...bad}), SiteError);
});

test('가입을 열 자격이 없으면 모르는 사람은 거절하고, 이미 가입한 사람과 초대한 사람, 운영자는 그대로 들어온다', async () => {
  const before = browser(), late = browser();
  login.close();
  app = appOf(login = await open({open: true, ready: true}));
  assert.equal((await before.go(claimsOf('early@example.com'))).to, '/');
  login.close();
  app = appOf(login = await open({open: true, ready: false}));
  assert.equal((await late.go(claimsOf('late@example.com'))).to, '/?login=not_allowed');
  assert.equal(rows(`SELECT * FROM "user" WHERE "email" = 'late@example.com'`).length, 0);
  assert.equal((await before.ask('/api/home')).status, 200, '로그인해 둔 회원이 쫓겨나지 않는다');
  for (const email of ['early@example.com', 'a@example.com', 'owner@example.com']) assert.equal((await browser().go(claimsOf(email))).to, '/', email);
  login.close();
  app = appOf(login = await open());
});

test('나이와 약관을 확인하기 전에는 작업 API가 모두 막히고, 확인하면 열린다. 판이 바뀌면 다시 묻는다', async () => {
  const b = browser();
  // b@example.com이 전에 확인한 것을 지워 처음 들어온 사람으로 본다
  const edit = (sql: string) => { const db = new DatabaseSync(DB); try { db.exec(sql); } finally { db.close(); } };
  assert.equal((await b.go(claimsOf('b@example.com'), {agree: false})).to, '/');
  edit('DELETE FROM "agreement"');
  const code = async (res: Response) => ((await res.json()) as {error: {code: string}}).error.code;
  assert.equal((await b.me()).me!.confirmed, 'no');
  const values: Record<string, string> = {':p': '20270101-aaaa', ':what': 'mp4', ':kind': 'voice', ':name': 'gemini', ':speaker': '0', ':key': 'ab'.repeat(24)}, free: string[] = [];
  let shut = 0;
  for (const {method, path: at} of new Map(app.routes.map((r) => [`${r.method} ${r.path}`, r])).values()) {
    if (!at.startsWith('/api') || method === 'ALL') continue;
    if (['/api/login', '/api/login/google', '/api/about', '/api/welcome'].includes(at) || (at === '/api/account' && method === 'DELETE')) { free.push(`${method} ${at}`); continue; }
    const res = await b.ask(at.replace(/:\w+/g, (k) => values[k] ?? '1').replace('*', 'x'), {method, ...(method !== 'GET' && {body: {}})});
    assert.deepEqual([res.status, await code(res)], [403, 'confirm_first'], `${method} ${at}`);
    shut++;
  }
  assert.ok(shut > 70, `막힌 주소 ${shut}개`);
  assert.equal(free.length, 8, free.join());
  const welcome = (body: unknown) => b.ask('/api/welcome', {method: 'POST', body});
  assert.deepEqual(await (await b.ask('/api/welcome')).json(), {confirmed: 'no', ...LEGAL});
  for (const bad of [{}, {age: false, terms: LEGAL.terms, privacy: LEGAL.privacy}, {age: true, terms: LEGAL.terms}]) assert.equal((await welcome(bad)).status, 400);
  assert.equal((await welcome({age: true, terms: '0', privacy: LEGAL.privacy})).status, 409, '보고 있던 판이 지금 것이 아니다');
  assert.equal((await b.ask('/api/home')).status, 403);
  assert.equal((await welcome({age: true, terms: LEGAL.terms, privacy: LEGAL.privacy})).status, 200);
  assert.equal((await b.ask('/api/home')).status, 200);
  const [row] = rows('SELECT * FROM "agreement"');
  assert.deepEqual([row!.age, row!.terms, row!.privacy, Number.isNaN(Date.parse(String(row!.at)))], [LEGAL.age, LEGAL.terms, LEGAL.privacy, false]);
  // 판이 바뀐 것: 전에 확인한 판이 지금과 다르다. 자기 자료는 받아 갈 수 있다
  for (const change of [`"terms" = 'old'`, `"terms" = '${LEGAL.terms}', "privacy" = 'old'`, `"privacy" = '${LEGAL.privacy}', "age" = ${LEGAL.age - 4}`]) {
    edit(`UPDATE "agreement" SET ${change}`);
    assert.equal((await b.me()).me!.confirmed, 'again', change);
    assert.equal((await b.ask('/api/home')).status, 403);
  }
  const mine = await b.ask('/api/backup.tar');
  assert.equal(mine.status, 200);
  await mine.arrayBuffer();
  assert.equal((await welcome({age: true, terms: LEGAL.terms, privacy: LEGAL.privacy})).status, 200);
  assert.equal(rows('SELECT * FROM "agreement"').length, 2, '앞의 확인도 남는다');
  // 운영자는 묻지 않는다
  const boss = browser();
  await boss.go(claimsOf('owner@example.com'), {agree: false});
  assert.deepEqual([(await boss.me()).me!.confirmed, (await boss.ask('/api/home')).status], ['yes', 200]);
  // 그만두면 계정과 확인한 기록이 함께 없어진다
  assert.equal((await b.ask('/api/account?sure=1', {method: 'DELETE'})).status, 200);
  assert.deepEqual([rows(`SELECT * FROM "user" WHERE "email" = 'b@example.com'`).length, rows('SELECT * FROM "agreement"').length], [0, 0]);
});

test('운영 지표는 운영자만 보고, 이름과 이메일, 주제, 번호가 들어 있지 않다', async () => {
  const a = browser(), boss = browser();
  await a.go(claimsOf('a@example.com'));
  const {id} = (await (await a.ask('/api/projects', {method: 'POST', body: {topic: '비밀 주제 XYZ', format: 'long'}})).json()) as {id: string};
  await boss.go(claimsOf('owner@example.com'));
  assert.deepEqual([(await a.ask('/api/stats')).status, (await browser().ask('/api/stats')).status], [404, 401]);
  const res = await boss.ask('/api/stats'), text = await res.text(), got = JSON.parse(text) as {path: {joined: number | null}; rates: Record<string, number | null>; disk: {used: number}};
  assert.equal(res.status, 200);
  assert.ok(got.disk.used > 0 && got.disk.used < 1, text);
  if (rows('SELECT "id" FROM "user"').length < 6) assert.deepEqual([...Object.values(got.rates), ...Object.values(got.path)].filter((x) => x !== null), [], '다섯 명보다 적으면 수와 비율이 없다');
  for (const x of ['비밀 주제', 'a@example.com', 'A의 이름', '@example', id, ...rows('SELECT "id" FROM "user"').map((r) => String(r.id))]) assert.ok(!text.includes(x), x);
});

test('자료 폴더가 아직 없는 새 서버도 켜진다', async () => {
  const fresh = path.join(path.dirname(DB), 'fresh', 'data', 'auth.db'), login = await makeGoogleLogin({origin: ORIGIN, secret: site.secret, google: site.google!}, fresh);
  login.close();
  assert.ok(fs.existsSync(fresh));
});

test('가입 확인을 하지 않고 떠난 계정은 7일 뒤 지운다. 운영자, 확인한 사람, 판이 바뀐 사람, 만든 것이 있는 사람은 남는다', async () => {
  const {dropUnsure, UNSURE_DAYS} = await import('../src/server/goodbye.ts'), edit = (sql: string) => { const db = new DatabaseSync(DB); try { db.exec(sql); } finally { db.close(); } };
  login.close();
  app = appOf(login = await open({open: true, ready: true}));
  const gone = browser(), back = browser(), sure = browser(), again = browser(), works = browser(), boss = browser();
  const mails = {gone: 'x1@example.com', back: 'x2@example.com', sure: 'x3@example.com', again: 'x4@example.com', works: 'x5@example.com'};
  for (const [b, mail, agree] of [[gone, mails.gone, false], [back, mails.back, false], [sure, mails.sure, true], [again, mails.again, true], [works, mails.works, false], [boss, 'owner@example.com', false]] as const) await b.go(claimsOf(mail), {agree});
  const idOf = (mail: string) => String(rows(`SELECT "id" FROM "user" WHERE "email" = '${mail}'`)[0]!.id), left = () => rows('SELECT "email" FROM "user"').map((r) => String(r.email));
  edit(`UPDATE "agreement" SET "terms" = 'old' WHERE "userId" = '${idOf(mails.again)}'`);
  const {dir: folder} = accountOf(idOf(mails.works));
  fs.mkdirSync(path.join(folder, 'projects', '20270101-aaaa'), {recursive: true});
  fs.writeFileSync(path.join(folder, 'projects', '20270101-aaaa', 'project.json'), '{}');
  const day = 86_400_000, before = left(), now = Date.now();
  await dropUnsure(login.members, login.drop, now + (UNSURE_DAYS - 0.5) * day);
  assert.deepEqual(left(), before, '7일이 지나지 않았다');
  // 한 사람은 전에 가입했지만 어제 다시 들어와 보았다
  const old = new Date(now - 10 * day).toISOString();
  for (const mail of Object.values(mails)) edit(`UPDATE "user" SET "createdAt" = '${old}' WHERE "email" = '${mail}'`);
  edit(`UPDATE "waiting" SET "seen" = '${old}' WHERE "userId" IN (${[mails.gone, mails.sure, mails.again, mails.works].map((m) => `'${idOf(m)}'`).join()})`);
  const id = idOf(mails.gone);
  // 어제 로그인하고 로그아웃했다. 로그인 기록은 지워졌다
  edit(`DELETE FROM "session" WHERE "userId" = '${idOf(mails.back)}'`);
  await dropUnsure(login.members, login.drop, now);
  assert.deepEqual(before.filter((x) => !left().includes(x)), [mails.gone]);
  for (const [table, key] of [['session', 'userId'], ['account', 'userId'], ['agreement', 'userId'], ['waiting', 'userId']]) assert.equal(rows(`SELECT * FROM "${table}" WHERE "${key}" = '${id}'`).length, 0);
  assert.equal((await gone.me()).in, false);
  assert.equal(fs.existsSync(path.join(DATA, 'leaving', id)), false);
  // 다시 로그인하면 새로 시작한다
  await gone.go(claimsOf(mails.gone));
  assert.equal((await gone.ask('/api/home')).status, 200);
  fs.rmSync(folder, {recursive: true, force: true});
});

test('지우는 사이에 확인하거나 로그인한 사람, 답하는 중인 사람, 앞의 주인은 지우지 않는다. 표가 없던 때의 계정은 새로 센다', async () => {
  const {dropUnsure, patience, whileAnswering} = await import('../src/server/goodbye.ts'), edit = (sql: string) => { const db = new DatabaseSync(DB); try { db.exec(sql); } finally { db.close(); } };
  login.close();
  app = appOf(login = await open({open: true, ready: true}));
  const mails = ['y1@example.com', 'y2@example.com', 'y3@example.com'], all = mails.map(() => browser()), idOf = (mail: string) => String(rows(`SELECT "id" FROM "user" WHERE "email" = '${mail}'`)[0]!.id), has = (mail: string) => rows(`SELECT 1 FROM "user" WHERE "email" = '${mail}'`).length === 1;
  for (const [i, b] of all.entries()) await b.go(claimsOf(mails[i]!), {agree: false});
  const ids = mails.map(idOf), old = new Date(Date.now() - 30 * 86_400_000).toISOString(), age = () => edit(`UPDATE "waiting" SET "seen" = '${old}'`);
  // 앞사람을 지우는 사이에 둘째가 확인하고 셋째가 다시 로그인한다
  age();
  const order = login.members().filter((m) => ids.includes(m.account.id)).map((m) => m.account.id), [first, second, third] = order.map((id) => ids.indexOf(id)) as [number, number, number];
  let done = false;
  const late = () => login.members().filter((m) => ids.includes(m.account.id));
  await dropUnsure(late, (id) => {
    login.drop(id);
    if (done) return;
    done = true;
    edit(`INSERT INTO "agreement" VALUES ('${ids[second]}', ${LEGAL.age}, '${LEGAL.terms}', '${LEGAL.privacy}', '${old}')`);
    edit(`UPDATE "waiting" SET "seen" = '${new Date().toISOString()}' WHERE "userId" = '${ids[third]}'`);
  });
  assert.deepEqual([first, second, third].map((i) => has(mails[i]!)), [false, true, true]);
  // 쓰는 요청에 답하는 중이면 기다리고, 끝나지 않으면 다음 날 한다
  age();
  const was = patience.seconds, end = Promise.withResolvers<void>(), busy = whileAnswering(accountOf(ids[third]!), () => end.promise);
  patience.seconds = 0.2;
  await dropUnsure(late, login.drop);
  assert.equal(has(mails[third]!), true, '답하는 중이다');
  patience.seconds = was;
  // 때를 읽을 수 없으면 지우지 않는다
  edit('UPDATE "waiting" SET "seen" = \'모름\'');
  end.resolve();
  await busy;
  await dropUnsure(late, login.drop);
  assert.equal(has(mails[third]!), true, '때를 모른다');
  // 표가 없던 때의 계정은 로그인 기록이 없으면 지금부터 센다
  edit('DROP TABLE "waiting"'); edit(`DELETE FROM "session" WHERE "userId" = '${ids[third]}'`); edit(`UPDATE "user" SET "createdAt" = '${old}' WHERE "id" = '${ids[third]}'`);
  login.close();
  // 그사이에 주인의 이메일도 바꿨다. 앞의 주인은 아직 회원으로 보인다
  app = appOf(login = await open({open: true, ready: true, owner: 'newboss@example.com'}));
  const unsure = () => login.members().filter((m) => m.unsure != null).map((m) => m.account.id), boss = idOf('owner@example.com');
  assert.ok(unsure().includes(ids[third]!) && login.members().some((m) => m.account.id === boss));
  edit(`INSERT OR REPLACE INTO "waiting" VALUES ('${boss}', '${old}')`);
  await dropUnsure(login.members, login.drop);
  assert.deepEqual([has(mails[third]!), has('owner@example.com')], [true, true]);
  login.close();
  app = appOf(login = await open());
});
