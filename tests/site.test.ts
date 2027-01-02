import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {randomBytes} from 'node:crypto';
import {after, test} from 'node:test';

/** 서버 모드의 문과 로그인. 앱의 모든 주소를 훑어 로그인하지 않고 열리는 것이 없는지 본다 */
const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'studio-test-')), DATA = path.join(dir, 'data');
Object.assign(process.env, {SERVER_MODE: '1', DATA_DIR: DATA, TEMP: dir, TMP: dir});
delete process.env.ENV_FILE;
const {createApp} = await import('../src/server/app.ts'), {siteOf, SiteError} = await import('../src/server/site.ts'), {makeHash, hashOf, weak, makeLogin, rules, groupOf} = await import('../src/server/login.ts');
const {backupStream, itemsOf, gatherTo, packTo} = await import('../src/server/backup.ts'), {freeMemory} = await import('../src/server/memory.ts'), files = await import('../src/server/files.ts'), templates = await import('../src/server/templates.ts'), {inAccount, OWNER} = await import('../src/server/account.ts');
/** 요청 밖에서 자료를 넣을 때는 누구의 것인지 직접 정한다. 비밀번호로 들어온 사람은 주인이다 */
const newProject: typeof templates.newProject = (...a) => inAccount(OWNER, () => templates.newProject(...a)), saveEnv: typeof files.saveEnv = (...a) => inAccount(OWNER, () => files.saveEnv(...a));
const {VOICE} = await import('../src/server/view.ts'), {patience} = await import('../src/server/close.ts');
after(() => fs.rmSync(dir, {recursive: true, force: true, maxRetries: 5}));

const PASSWORD = '파란 고래가 창문을 두드린다 7', HASH = await makeHash(PASSWORD), SECRET = randomBytes(32).toString('base64url'), HOST = 'studio.example', URL_ = `https://${HOST}`, PORT = 24399;
const good = {SERVER_MODE: '1', SITE_URL: URL_, LOGIN_HASH: HASH, LOGIN_SECRET: SECRET, DATA_DIR: DATA, PORT: String(PORT)};
const site = siteOf(good)!, file = path.join(DATA, 'login.json'), make = (url: URL | null = site.url) => createApp({ports: [PORT], site: {url, port: PORT, login: makeLogin({hash: site.hash!, secret: site.secret}, file)}});
let app = make();
const OUT = '{"in":false,"how":"password","me":null}';
type Ask = {method?: string; host?: string; cookie?: string; headers?: Record<string, string>; body?: unknown};
const ask = async (at: string, {method = 'GET', host = HOST, cookie, headers = {}, body}: Ask = {}, on = app) => {
  const text = body === undefined ? undefined : JSON.stringify(body);
  // 바깥에서 오는 요청은 언제나 문자열 주소다. 한글 주소도 그대로 둔다
  return on.fetch(new Request(`http://${host}${at}`, {method, headers: {host, ...(cookie && {cookie}), ...(text && {'content-type': 'application/json', 'content-length': String(Buffer.byteLength(text))}), ...(!['GET', 'HEAD'].includes(method) && {'x-app': '1', origin: URL_}), ...headers}, body: text}));
};
const enter = (password: string, more: Ask & {keep?: boolean} = {}) => ask('/api/login', {method: 'POST', body: {password, keep: more.keep ?? false}, ...more});
const cookieOf = (res: Response) => res.headers.getSetCookie()[0]!.split(';')[0]!;
const signIn = async (keep = false) => { const res = await enter(PASSWORD, {keep}); assert.equal(res.status, 200); return cookieOf(res); };

test('설정이 빠지거나 약하면 서버 모드로 켜지지 않는다', () => {
  assert.equal(siteOf({}), null);
  assert.equal(siteOf({SERVER_MODE: '0'}), null);
  const bad = (change: Record<string, string | undefined>, args: string[] = []) => assert.throws(() => siteOf({...good, ...change}, args), (e: Error) => e instanceof SiteError && !e.message.includes(SECRET) && !e.message.includes(HASH), JSON.stringify(change));
  for (const change of [{SERVER_MODE: 'true'}, {LOGIN_HASH: undefined}, {LOGIN_HASH: PASSWORD}, {LOGIN_HASH: 'scrypt.10.8.1.' + 'a'.repeat(22) + '.' + 'b'.repeat(43)}, {LOGIN_SECRET: undefined}, {LOGIN_SECRET: 'short'}, {LOGIN_SECRET: 'a'.repeat(60)}, {DATA_DIR: undefined}, {PORT: 'x'},
    {SITE_URL: 'http://studio.example'}, {SITE_URL: 'https://studio.example/app'}, {SITE_URL: 'studio.example'}, {SITE_URL: 'https://a:b@studio.example'}, {SITE_URL: 'http://127.0.0.1:1'},
    {RAILWAY_ENVIRONMENT_ID: 'x'}, {RAILWAY_ENVIRONMENT_ID: 'x', RAILWAY_VOLUME_MOUNT_PATH: path.join(dir, 'other')}]) bad(change);
  for (const arg of ['--local-ai', '--open', '--dev']) bad({}, [arg]);
  assert.equal(siteOf({...good, RAILWAY_ENVIRONMENT_ID: 'x', RAILWAY_VOLUME_MOUNT_PATH: DATA})!.url!.host, HOST);
  assert.equal(siteOf({...good, SITE_URL: undefined, RAILWAY_PUBLIC_DOMAIN: 'a.up.railway.app'})!.url!.origin, 'https://a.up.railway.app');
  assert.equal(siteOf({...good, SITE_URL: undefined})!.url, null);
});

test('비밀번호의 규칙과 해시', () => {
  for (const x of ['짧다', 'aaaaaaaaaaaaaaaaaaaa', 'abcabcabcabcabcabc', 'password12345678', 'x'.repeat(201)]) assert.ok(weak(x), x);
  for (const x of [PASSWORD, 'k3mf-9wqp-x7hd-2nbt-u5ra']) assert.equal(weak(x), null, x);
  assert.ok(hashOf(HASH));
  assert.ok(!HASH.includes('$') && !HASH.includes(PASSWORD));
  for (const x of ['', HASH.replace('scrypt.15', 'scrypt.14'), HASH.replace('.8.3.', '.8.1.'), HASH.slice(0, -1), `${HASH}a`]) assert.equal(hashOf(x), null);
});

test('로그인하지 않으면 앱의 어떤 주소도 열리지 않는다', async () => {
  const {id} = newProject('비밀 영상', 'long'), folder = path.join(DATA, 'projects', id);
  fs.mkdirSync(path.join(folder, 'render'), {recursive: true});
  fs.writeFileSync(path.join(folder, 'render/film.mp4'), 'secret film');
  // 새 주소를 만들고 문을 달지 않으면 여기서 걸린다. 이름이 있는 것과 두루 받는 것을 모두 본다
  const routes = [...new Map(app.routes.map((r) => [`${r.method} ${r.path}`, r])).values()].filter((r) => r.path.startsWith('/api'));
  assert.ok(routes.length > 75, `훑은 주소 ${routes.length}개`);
  const values: Record<string, string> = {':p': id, ':what': 'mp4', ':kind': 'voice', ':file': '0123456789abcdef.jpg', ':name': 'gemini', ':speaker': '0', ':key': 'ab'.repeat(24)};
  const forged = [undefined, '__Host-studio=x', `__Host-studio=${'a'.repeat(22)}.1700000000000.9900000000000.${'A'.repeat(43)}=`, 'inside=x', `studio=${await signIn()}`];
  let seen = 0;
  for (const {method, path: at} of routes) {
    const url = at.replace(/:\w+/g, (k) => values[k] ?? '1').replace('*', 'x');
    for (const m of method === 'ALL' ? ['GET', 'POST', 'PUT', 'PATCH', 'DELETE'] : method === 'GET' ? ['GET', 'HEAD'] : [method]) {
      if (url === '/api/login' || url === '/api/about') continue;
      for (const cookie of forged) {
        const res = await ask(url, {method: m, cookie});
        assert.equal(res.status, 401, `${m} ${url} ${cookie}`);
        if (m !== 'HEAD') assert.equal((await res.json() as {error: {code: string}}).error.code, 'signed_out');
      }
      seen++;
    }
  }
  console.log(`로그인 없이 막힌 주소 ${seen}개`);
  // 주소를 다르게 적어 문을 피하는 것
  for (const at of ['/api', '/api/', '/api//home', '//api/home', '/API/home', '/%61pi/home', '/api%2fhome', '/x/../api/home', '/./api/home', '/api/login/', '/api/login/../home', '/api/login%2f..%2fhome', '/api/login?x=/api/home', '/api/Login', `/api/media/${id}/film/mp4`, '/api/;/home', '/api\\home', '/render.html', '/render.html/', '/..%2f..%2fdata/login.json', '/%2e%2e/package.json', '/.env', '/keys.env', '/data/settings.json']) {
    const res = await ask(at), text = await res.text();
    assert.ok(!text.includes('비밀 영상') && !text.includes('secret film') && !text.includes('"videos"') && !text.includes('auto-youtube') && !text.includes('"since"'), `${at} ${res.status} ${text.slice(0, 80)}`);
    assert.ok(res.status !== 200 || text === OUT || text.includes('<div id="root">'), `${at} ${res.status} ${text.slice(0, 80)}`);
  }
  // 열리는 것은 화면의 파일과 이 둘뿐이다
  assert.equal(await (await ask('/health', {host: 'healthcheck.railway.app'})).text(), 'ok');
  assert.deepEqual(await (await ask('/api/login')).json(), {in: false, how: 'password', me: null});
  assert.match(await (await ask('/')).text(), /<meta name="site" content="server">/);
});

test('숨은 화면의 암호가 틀리면 글자 수가 같아도 오류가 아니라 거절이다', async () => {
  const {PASS} = await import('../src/server/film.ts');
  for (let n = 0; n <= 90; n++) for (const word of ['a', '가']) assert.equal((await ask('/render.html', {host: `127.0.0.1:${PORT}`, cookie: `${PASS}=${encodeURIComponent(word.repeat(n))}`})).status, 403, `${word} ${n}자`);
});

test('허용한 주소와 화면에서 온 요청만 받는다', async () => {
  const cookie = await signIn(), status = async (at: string, more: Ask) => (await ask(at, {cookie, ...more})).status;
  assert.equal(await status('/api/home', {}), 200);
  for (const host of ['evil.example', `${HOST}:444`, `127.0.0.1:${PORT}`, `localhost:${PORT}`, `${HOST}.evil.example`, '127.0.0.1']) assert.equal(await status('/api/home', {host}), 403, host);
  for (const origin of ['https://evil.example', 'null', `http://${HOST}`, `https://a.${HOST}`]) for (const method of ['GET', 'POST']) assert.equal(await status(method === 'GET' ? '/api/home' : '/api/projects', {method, headers: {origin}}), 403, `${method} ${origin}`);
  for (const x of ['cross-site', 'same-site']) assert.equal(await status('/api/home', {headers: {'sec-fetch-site': x}}), 403, x);
  assert.equal(await status('/', {headers: {'sec-fetch-site': 'cross-site'}}), 200, '다른 곳의 링크로 첫 화면을 여는 것은 된다');
  assert.equal(await status('/api/projects', {method: 'POST', headers: {'x-app': ''}, body: {topic: 'x', format: 'long'}}), 403);
  assert.equal(await status('/api/login', {method: 'POST', headers: {origin: 'https://evil.example'}, body: {password: PASSWORD, keep: false}}), 403, '남의 화면에서 로그인시키지 못한다');
  const old = await ask('/api/home?x=1', {cookie, headers: {'x-forwarded-proto': 'http'}});
  assert.deepEqual([old.status, old.headers.get('location')], [308, `${URL_}/api/home`]);
  assert.equal((await enter(PASSWORD, {headers: {'x-forwarded-proto': 'http'}})).status, 403);
  // 주소를 정하지 않으면 바깥에는 상태 확인만 열린다
  const none = make(null);
  assert.deepEqual([(await ask('/', {}, none)).status, (await ask('/api/login', {}, none)).status, (await ask('/health', {}, none)).status], [403, 403, 200]);
});

test('쿠키와 보안 머리말', async () => {
  const res = await enter(PASSWORD), set = res.headers.getSetCookie()[0]!;
  for (const x of [/^__Host-studio=/, /; HttpOnly/, /; Secure/, /; SameSite=Strict/, /; Path=\//]) assert.match(set, x);
  assert.doesNotMatch(set, /Max-Age|Domain/i, '유지를 고르지 않으면 브라우저를 닫을 때 끝난다');
  assert.match((await enter(PASSWORD, {keep: true})).headers.getSetCookie()[0]!, /Max-Age=2592000/);
  const home = await ask('/api/home', {cookie: cookieOf(res)});
  assert.equal(home.headers.get('cache-control'), 'no-store');
  assert.match(home.headers.get('strict-transport-security')!, /max-age=\d+/);
  assert.match((await ask('/')).headers.get('content-security-policy')!, /default-src 'self'/);
  assert.equal((await ask('/api/home')).headers.get('access-control-allow-origin'), null);
});

test('로그아웃하거나 기한이 지나면 같은 쿠키로 들어올 수 없다', async (t) => {
  let now = Date.now();
  t.mock.method(rules, 'now', () => now);
  const one = await signIn(), two = await signIn(true), open = async (cookie: string, on = app) => (await ask('/api/home', {cookie}, on)).status;
  assert.deepEqual([await open(one), await open(two)], [200, 200]);
  const out = await ask('/api/login', {method: 'DELETE', cookie: one});
  assert.match(out.headers.getSetCookie()[0]!, /Max-Age=0/);
  assert.match(out.headers.get('clear-site-data')!, /cache/);
  assert.deepEqual([await open(one), await open(two), await open(one, make())], [401, 200, 401], '껐다 켜도 로그아웃은 남는다');
  now += 13 * 3_600_000;
  const three = await signIn();
  assert.equal(await open(two), 200, '유지를 고른 것은 12시간이 지나도 된다');
  now += 12.1 * 3_600_000;
  assert.deepEqual([await open(two), await open(three)], [200, 401]);
  now += 1000;
  await ask('/api/login?everywhere=1', {method: 'DELETE', cookie: two});
  now += 1000;
  assert.equal(await open(two), 401);
  const four = await signIn(true);
  assert.equal(await open(four), 200);
  now += 31 * 24 * 3_600_000;
  assert.equal(await open(four), 401);
  // 비밀번호를 바꾸면 앞의 로그인이 끊긴다
  now -= 31 * 24 * 3_600_000;
  const other = createApp({ports: [PORT], site: {url: site.url, port: PORT, login: makeLogin({...site, hash: hashOf(await makeHash('다른 비밀번호로 바꾼 것 12'))!}, file)}});
  assert.deepEqual([await open(four), await open(four, other)], [200, 401]);
  // 기록이 깨지면 열어 두지 않고 모두 다시 로그인하게 한다
  fs.writeFileSync(file, '{');
  now += 1;
  const error = t.mock.method(console, 'error', () => {});
  assert.equal(await open(four, make()), 401);
  assert.equal(error.mock.callCount(), 1);
  fs.rmSync(file);
  // 앞당긴 시계로 적은 기록이 뒤의 시험에 남지 않게 한다
  app = make();
});

test('같은 곳에서 여러 번 틀리면 기다리게 하고, 남이 아무리 틀려도 새로 온 사람은 들어올 수 있다', async (t) => {
  let now = Date.now() + 40 * 24 * 3_600_000;
  t.mock.method(rules, 'now', () => now);
  const fresh = make(), wrong = (ip: string | null, more: Record<string, string> = {}, password = '틀린 비밀번호입니다') => ask('/api/login', {method: 'POST', body: {password, keep: false}, headers: {...(ip && {'x-real-ip': ip}), ...more}}, fresh);
  // 앞의 프록시가 주소를 알려 주지 않으면 누가 틀렸는지 모른다. 남이 틀린 것으로 나까지 막지 않는다
  const told = t.mock.method(console, 'error', () => {});
  for (let i = 0; i < 7; i++) assert.equal((await wrong(null)).status, 401);
  assert.equal((await wrong(null, {}, PASSWORD)).status, 200);
  assert.equal(told.mock.callCount(), 1, '기록에 한 번만 알린다');
  for (let i = 0; i < 5; i++) assert.equal((await wrong('203.0.113.7', {'x-forwarded-for': `198.51.100.${i}`})).status, 401);
  const held = await wrong('203.0.113.7', {'x-forwarded-for': '198.51.100.99'}, PASSWORD);
  assert.equal(held.status, 429, 'X-Forwarded-For를 바꿔도, 맞는 비밀번호여도 기다린다');
  assert.ok(Number(held.headers.get('retry-after')) > 0);
  assert.equal((await wrong('198.51.100.1', {}, PASSWORD)).status, 200, '다른 곳에서는 들어올 수 있다');
  now += 61_000;
  assert.equal((await wrong('203.0.113.7', {}, PASSWORD)).status, 200, '기다리면 다시 된다');
  // 한꺼번에 보내도 횟수를 넘지 못한다
  const many = await Promise.all(Array.from({length: 20}, () => wrong('203.0.113.8').then((r) => r.status)));
  assert.ok(many.filter((s) => s === 401).length <= 5, String(many));
  // 매번 다른 주소라고 속여 많이 틀리면 천천히 확인할 뿐, 새로 온 사람을 막지 않는다
  t.mock.property(rules, 'hourly', 12);
  t.mock.property(rules, 'gap', 60);
  for (let i = 0; i < 16; i++) assert.equal((await wrong(`192.0.2.${i}`)).status, 401);
  const began = performance.now();
  assert.equal((await wrong('192.0.2.50', {}, PASSWORD)).status, 200, '발표장의 새 PC에서도 들어올 수 있다');
  await Promise.all([1, 2, 3].map((i) => wrong(`192.0.2.6${i}`)));
  assert.ok(performance.now() - began >= 4 * 60, '하나씩 쉬어 가며 확인한다');
  // 한꺼번에 몰려도 기다리는 줄은 끝이 있고, 1분이나 막지 않는다
  const crowd = await Promise.all(Array.from({length: rules.line + 5}, (_, i) => wrong(`203.0.113.${100 + i}`))), full = crowd.filter((r) => r.status === 429);
  assert.equal(full.length, 5);
  assert.match(await full[0]!.text(), /몰려.*10초쯤 뒤/, '몇 분씩 막지 않는다');
  // IPv6는 한 사람이 /48을 통째로 받기도 한다
  const wide = [];
  for (let i = 0; i < rules.wide + 3; i++) wide.push((await wrong(`2001:db8:7:${i.toString(16)}::1`)).status);
  assert.deepEqual([wide.filter((s) => s === 401).length, wide.at(-1)], [rules.wide, 429]);
  assert.equal((await wrong('2001:db8:8:1::1', {}, PASSWORD)).status, 200);
  assert.deepEqual([groupOf('::ffff:1.2.3.4'), groupOf('2001:db8:1:2:3::9'), groupOf('2001:db8:1:2:ffff:1:1:1'), groupOf('::1'), groupOf('이상함')], ['1.2.3.4', '2001:db8:1:2', '2001:db8:1:2', '0:0:0:0', 'unknown']);
  const big = await ask('/api/login', {method: 'POST', body: {password: 'x'.repeat(5000), keep: false}});
  assert.equal(big.status, 400);
  app = make();
});

test('디스크가 가득 차도 로그아웃된다. 저장하지 못한 것은 알리고, 자리가 나면 적는다', async (t) => {
  const one = await signIn(), two = await signIn(), real = fs.writeFileSync, full = t.mock.method(fs, 'writeFileSync', () => { throw Object.assign(new Error('ENOSPC'), {code: 'ENOSPC'}); }), told = t.mock.method(console, 'error', () => {});
  const out = await ask('/api/login', {method: 'DELETE', cookie: one});
  assert.deepEqual([out.status, await out.json()], [200, {ok: true, saved: false}]);
  assert.match(out.headers.getSetCookie()[0]!, /Max-Age=0/);
  assert.equal((await ask('/api/home', {cookie: one})).status, 401);
  assert.ok(told.mock.callCount() > 0);
  full.mock.mockImplementation(real);
  assert.deepEqual(await (await ask('/api/login', {method: 'DELETE', cookie: two})).json(), {ok: true, saved: true});
  assert.deepEqual([(await ask('/api/home', {cookie: one}, make())).status, (await ask('/api/home', {cookie: two}, make())).status], [401, 401], '다시 켜도 둘 다 끊겨 있다');
});

test('로그인한 뒤에도 너무 큰 내용은 읽지 않는다. 긴 대본은 들어간다', async () => {
  const cookie = await signIn(), {id} = newProject('큰 요청', 'long'), send = (size: number, more: Record<string, string> = {}) => ask(`/api/projects/${id}`, {method: 'PATCH', cookie, body: {detail: '가'.repeat(size / 3)}, headers: more});
  assert.equal((await send(9_000_000)).status, 413);
  assert.equal((await send(3_000_000)).status, 200);
  // 크기를 적지 않고 흘려보내는 것
  let sent = 0;
  const endless = new ReadableStream({pull(c) { if (++sent > 400) c.close(); else c.enqueue(new Uint8Array(100_000).fill(32)); }});
  const res = await app.fetch(new Request(`http://${HOST}/api/projects/${id}`, {method: 'PATCH', body: endless, duplex: 'half', headers: {host: HOST, cookie, origin: URL_, 'x-app': '1', 'content-type': 'application/json'}} as RequestInit));
  assert.equal(res.status, 413);
  assert.ok(sent < 200, `${sent}`);
});

test('백업하다 읽지 못한 파일이 있으면 빠뜨리지 않고 실패한다. 그 사이 지운 것만 건너뛴다', async (t) => {
  const {id} = newProject('못 읽는 영상', 'long'), at = path.join(DATA, 'projects', id, 'project.json'), all = async () => { for await (const _ of backupStream(DATA)) { /* 끝까지 받는다 */ } };
  const real = {stat: fs.promises.stat, open: fs.promises.open, readdir: fs.promises.readdir} as Record<string, any>;
  for (const name of ['stat', 'open', 'readdir']) for (const code of ['EACCES', 'EIO', 'ENOENT']) {
    const target = name === 'readdir' ? path.dirname(at) : at, m = t.mock.method(fs.promises as any, name, (...a: any[]) => (path.resolve(String(a[0])) === target ? Promise.reject(Object.assign(new Error(code), {code})) : real[name](...a)));
    if (code === 'ENOENT') await all(); else await assert.rejects(all(), {code}, `${name} ${code}`);
    m.mock.restore();
  }
});

test('로그인한 뒤에도 자료 폴더 밖의 파일을 읽지 못한다', async () => {
  const cookie = await signIn(), {id} = newProject('길 찾기', 'long'), secret = 'TOP-SECRET-0001';
  assert.equal((await ask('/api/home', {cookie})).status, 200, '로그인한 채로 본다');
  saveEnv('GEMINI_FREE_KEY', secret);
  assert.ok(fs.readFileSync(path.join(DATA, 'keys.env'), 'utf8').includes(secret), '서버에서는 키를 자료 폴더에 둔다');
  for (const x of ['../keys.env', '..%2fkeys.env', '..%2f..%2fkeys.env', '%2e%2e%2f%2e%2e%2fkeys.env', '....//keys.env', '..%5c..%5ckeys.env', '%2fetc%2fpasswd', 'C:%5cWindows%5cwin.ini', 'keys.env%00.jpg', 'project.json']) {
    for (const at of [`/api/media/${id}/image/${x}`, `/api/media/${id}/asset/${x}`, `/api/media/${id}/voice/a?take=${x}`, `/api/media/${id}/thumb/${x}`, `/api/media/${id}/idea/${x}`, `/api/media/${id}/sound/${x}`, `/api/media/${id}/film/${x}`, `/api/media/${x}/film/mp4`, `/api/templates/mine/image/${x}`, `/api/templates/${x}/image/a.png`, `/api/templates/..%2f/image/${x}`, `/api/voices/${x}`, `/${x}`, `/assets/${x}`]) {
      const res = await ask(at, {cookie}), text = await res.text();
      assert.ok(!text.includes(secret) && !text.includes('"topic"') && !/root:|\[fonts\]/.test(text), `${at}: ${text.slice(0, 80)}`);
      assert.ok(res.status >= 400 || text.includes('<div id="root">'), `${at} ${res.status}`);
    }
  }
  // 서버의 폴더를 여는 일은 없다
  for (const [at, body] of [['/api/open'], [`/api/projects/${id}/open`]] as [string, unknown?][]) assert.equal((await ask(at, {method: 'POST', cookie, body})).status, 409);
});

test('서버 안쪽과 클라우드의 비밀 주소로는 요청을 보내지 않는다', async (t) => {
  const cookie = await signIn(), {id} = newProject('안쪽 주소', 'long'), {network} = await import('../src/server/connect/download.ts'), {names} = await import('../src/server/connect/custom.ts');
  t.mock.method(network, 'lookup', async () => [{address: 'fd12:3456::1', family: 6}]);
  t.mock.method(names, 'lookup', async () => [{address: '169.254.169.254', family: 4}]);
  for (const url of ['http://169.254.169.254/latest/meta-data/', 'http://metadata.google.internal/computeMetadata/v1/', 'http://[fd00:ec2::254]/', 'http://[::ffff:169.254.169.254]/', 'http://2852039166/', 'http://0xa9fea9fe/', 'http://0251.0376.0251.0376/', 'http://127.0.0.1:24399/api/home', 'http://localhost:24399/', 'http://[::1]/', 'http://10.0.0.1/', 'http://app.railway.internal/', 'http://100.64.0.1/', 'file:///etc/passwd', 'http://0/']) {
    const res = await ask(`/api/projects/${id}/media`, {method: 'POST', cookie, body: {url}});
    assert.equal(res.status, 400, `${url} ${await res.text()}`);
  }
  for (const url of ['http://localhost:11434/v1', 'https://127.0.0.1/v1', 'https://169.254.169.254/v1', 'https://[fd12::1]/v1', 'http://openrouter.ai/v1', 'https://evil.example/v1']) {
    const res = await ask('/api/settings/custom', {method: 'PUT', cookie, body: {url, model: 'm', price: null, key: null}});
    assert.ok(res.status >= 400, `${url} ${res.status}`);
  }
});

test('백업에는 영상과 설정만 들어가고 비밀은 들어가지 않는다', async () => {
  const cookie = await signIn(), {id} = newProject('옮길 영상', 'long'), put = (name: string, text = name) => { const f = path.join(DATA, name); fs.mkdirSync(path.dirname(f), {recursive: true}); fs.writeFileSync(f, text); };
  const long = `projects/${id}/assets/${'긴 이름 '.repeat(20)}.jpg`;
  for (const x of ['models/m/a.onnx', 'cache/a.json', 'temp/b', 'bundle/c', 'check/film.mp4', 'keys.env', '.env', '.env.backup', 'my-secret.txt', 'credentials.json', `projects/${id}/완성본/a.mp4`, `projects/${id}/render/kept.json`, `projects/${id}/assets/half.part`]) put(x, 'KEEP-OUT');
  for (const x of ['settings.json', 'usage.jsonl', 'voices/mine/sample.wav', `projects/${id}/render/film.mp4`, long]) put(x, `내용 ${x}`);
  await signIn();
  const names: string[] = [];
  for await (const x of itemsOf(DATA)) names.push(x.name);
  for (const x of ['settings.json', 'usage.jsonl', 'voices/mine/sample.wav', `projects/${id}/render/film.mp4`, `projects/${id}/project.json`, long]) assert.ok(names.includes(x), x);
  const res = await ask('/api/backup.tar', {cookie}), bytes = Buffer.from(await res.arrayBuffer());
  assert.equal(bytes.length % 512, 0);
  assert.ok(!bytes.includes('KEEP-OUT') && !bytes.includes('TOP-SECRET'));
  // 진짜 tar로 풀어 본다. 윈도와 리눅스에 들어 있다
  const tar = path.join(dir, 'b.tar'), out = path.join(dir, 'out'), {execFileSync} = await import('node:child_process');
  fs.writeFileSync(tar, bytes);
  fs.mkdirSync(out);
  execFileSync(process.platform === 'win32' ? 'C:/Windows/System32/tar.exe' : 'tar', ['-xf', tar, '-C', out]);
  for (const name of names) assert.deepEqual(fs.readFileSync(path.join(out, name)), fs.readFileSync(path.join(DATA, name)), name);
  const to = path.join(dir, 'gathered'), {count} = await gatherTo(to, DATA);
  assert.equal(count, names.length);
  await assert.rejects(gatherTo(to, DATA));
  await assert.rejects(gatherTo(path.join(DATA, 'x'), DATA));
  const packed = path.join(dir, 'packed.tar');
  assert.equal((await packTo(packed, DATA)).count, names.length);
  assert.equal(fs.statSync(packed).size, bytes.length);
  await assert.rejects(packTo(packed, DATA), /이미 있는/);
});

test('상자의 한도로 빈 메모리를 읽는다', () => {
  const root = path.join(dir, 'cgroup'), GB = 1024 ** 3, put = (name: string, text: string) => { fs.mkdirSync(path.dirname(path.join(root, name)), {recursive: true}); fs.writeFileSync(path.join(root, name), text); };
  assert.equal(freeMemory(root, 9 * GB), 9 * GB, '상자가 아니면 그대로');
  put('memory/memory.limit_in_bytes', String(3 * GB)); put('memory/memory.usage_in_bytes', String(2 * GB)); put('memory/memory.stat', `cache 1\ntotal_inactive_file ${GB}\n`);
  assert.equal(freeMemory(root, 9 * GB), 2 * GB);
  put('memory.max', 'max\n'); put('memory.current', String(GB));
  assert.equal(freeMemory(root, 9 * GB), 2 * GB, '한도가 없으면 다음 방식을 본다');
  put('memory.max', `${4 * GB}\n`); put('memory.stat', `anon 5\nfile 7\ninactive_file ${GB / 2}\n`);
  assert.equal(freeMemory(root, 9 * GB), 3.5 * GB);
  assert.equal(freeMemory(root, GB), GB, '서버 전체에 남은 것이 더 적으면 그것을 쓴다');
});

test('상자에는 허락한 것만 들어가고, 음성 모델의 이름과 켜는 방법이 코드와 같다', () => {
  const read = (name: string) => fs.readFileSync(path.join(import.meta.dirname, '..', name), 'utf8'), docker = read('Dockerfile'), rules_ = read('.dockerignore').split(/\r?\n/).filter((l) => l && !l.startsWith('#'));
  assert.equal(rules_[0], '*');
  assert.deepEqual(rules_.filter((l) => l.startsWith('!')).sort(), ['!deploy/start.sh', '!package-lock.json', '!package.json', '!samples', '!src', '!tsconfig.json', '!vite.config.ts']);
  const allowed = rules_.filter((l) => l.startsWith('!')).map((l) => l.slice(1)), copied = [...docker.matchAll(/^COPY (?!--from)(.+) \S+$/gm)].flatMap((m) => m[1]!.split(' '));
  assert.deepEqual(copied.filter((x) => !allowed.includes(x)), []);
  // Edge는 서명 열쇠 때문에 새 Debian에서 막힌 적이 있다. Chrome은 파일을 바로 받아 설치한다
  assert.match(docker, /^ARG BROWSER=chrome$/m);
  assert.match(read('deploy/start.sh'), /FILM_BROWSER/, '환경 변수가 넘어오지 않는 접속에서도 같은 브라우저를 쓴다');
  assert.equal(/^ARG MODEL=(.+)$/m.exec(docker)![1], VOICE.model, '음성 모델을 바꾸면 Dockerfile의 이름과 지문도 바꾼다');
  assert.doesNotMatch(docker, /LOGIN_|_KEY|SITE_URL/, '비밀은 상자에 굽지 않는다');
  for (const x of ['Dockerfile', 'deploy/start.sh']) assert.ok(!read(x).includes('\r'), `${x}의 줄 끝`);
  const {deploy} = JSON.parse(read('railway.json'));
  assert.equal(deploy.healthcheckPath, '/health');
  assert.ok(deploy.drainingSeconds > patience.paid + patience.files, '유료 작업을 기다리는 동안 강제로 꺼지지 않는다');
});

test('화면이 함께 쓰는 파일(녹음 코드, 아이콘)은 화면 글로 바뀌지 않고 그대로 온다', async () => {
  for (const name of fs.readdirSync(new URL('../src/web/public/', import.meta.url))) {
    const res = await ask(`/${name}`);
    assert.equal(res.status, 200, name);
    assert.ok(!res.headers.get('content-type')!.includes('text/html'), name);
  }
});
