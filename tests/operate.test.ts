import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {after, test} from 'node:test';

/** 서버를 운영하는 데 쓰는 것: 기록, 요청 번호, 지표의 수, 검색과 공유 정보, 없는 주소, 지워지기까지 남은 날. 로그인은 가짜이고 바깥으로 나가지 않는다 */
const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'studio-test-')), DATA = path.join(dir, 'data'), DIST = path.join(dir, 'dist');
Object.assign(process.env, {SERVER_MODE: '1', DATA_DIR: DATA, TEMP: dir, TMP: dir, DIST_DIR: DIST});
fs.mkdirSync(DATA, {recursive: true});
fs.mkdirSync(path.join(DIST, 'assets'), {recursive: true});
fs.writeFileSync(path.join(DIST, 'index.html'), '<!doctype html><html><head><title>영상 작업실</title></head><body><div id="root"></div></body></html>');
fs.writeFileSync(path.join(DIST, 'assets/a-12345678.js'), 'x');
const {accountOf, inAccount, OWNER} = await import('../src/server/account.ts'), {createApp} = await import('../src/server/app.ts'), {log, faultOf, keep, openLog} = await import('../src/server/log.ts'), {statsOf, mark, saveCounts, count} = await import('../src/server/stats.ts'), {record} = await import('../src/server/usage.ts'), {EXAMPLE_ID} = await import('../src/server/example.ts'), {tidy} = await import('../src/server/tidy.ts'), {AppError} = await import('../src/server/files.ts');
type Line = import('../src/server/log.ts').Line;
after(() => fs.rmSync(dir, {recursive: true, force: true, maxRetries: 5}));
tidy();

const HOST = 'studio.example', A = accountOf('aaaaaaaaaaaaaaaa'), people = new Map([['a', A], ['owner', OWNER]]), lines: Line[] = [];
let members: import('../src/server/login.ts').Member[] = [];
const login = {who: async (c: any) => { const name = /who=(\w+)/.exec(c.req.header('cookie') ?? '')?.[1] ?? '', account = people.get(name); return account ? {id: name, born: 0, until: Infinity, account} : null; }, alive: () => true, leave: () => true, members: () => members, back: async (c: any) => c.redirect('/?login=not_allowed', 302), start: async () => 'x'} as unknown as import('../src/server/login.ts').Login;
const make = (about: {name: string | null; operator: string | null; contact: string | null} = {name: null, operator: null, contact: null}) => createApp({ports: [24452], site: {url: new URL(`https://${HOST}`), port: 24452, login, about, signup: 'invited', missing: ['CONTACT_EMAIL'], log: (l) => lines.push(l)}});
const app = make();
const ask = (at: string, {who, method = 'GET', body, on = app, headers = {}}: {who?: string; method?: string; body?: string; on?: typeof app; headers?: Record<string, string>} = {}) => on.fetch(new Request(`http://${HOST}${at}`, {method, body, redirect: 'manual', headers: {host: HOST, ...(who && {cookie: `who=${who}; other=COOKIE-SECRET`}), ...(body !== undefined && {'content-type': 'application/json'}), ...(method !== 'GET' && {'x-app': '1', origin: `https://${HOST}`}), ...headers}}));
const json = async (res: Response) => (await res.json()) as any;

test('요청마다 한 줄을 적는다. 쿠키, 이메일, 주제, 영상의 번호, 주소의 ? 뒤, 키는 들어 있지 않다', async () => {
  const {id} = await json(await ask('/api/projects', {who: 'a', method: 'POST', body: JSON.stringify({topic: '비밀 주제 가나다', format: 'long'})}));
  await ask(`/api/projects/${id}?q=QUERY-SECRET`, {who: 'a'});
  const gone = await ask('/api/projects/20270101-zzzz', {who: 'a'}), out = await ask('/api/home'), bad = await ask('/api/settings/keys', {who: 'a', method: 'PUT', body: '{"name":"gemini","key":"KEY SECRET"}'}), torn = await ask('/api/projects', {who: 'a', method: 'POST', body: '{"topic":"BODY-SECRET'});
  await ask('/api/auth/callback/google?code=CODE-SECRET&state=s', {headers: {'sec-fetch-mode': 'navigate', 'sec-fetch-site': 'cross-site'}});
  await ask('/someone@example.com/page');
  await ask('/health');
  await ask('/assets/a-12345678.js');
  const text = JSON.stringify(lines);
  for (const x of ['비밀 주제', id, '20270101-zzzz', 'SECRET', '@example', 'who=', A.id]) assert.ok(!text.includes(x), `${x}\n${text}`);
  const seen = (path: string, status: number) => lines.find((l) => l.path === path && l.status === status);
  for (const [at, status, refused] of [['/api/projects', 200], ['/api/projects/:p', 200], ['/api/projects/:p', 404, 'not_found'], ['/api/home', 401, 'signed_out'], ['/api/settings/keys', 400, 'bad_input'], ['/api/projects', 400, 'bad_input'], ['/api/auth/callback/google', 302, 'not_allowed'], ['(없는 주소)', 404]] as const) { const l = seen(at, status); assert.ok(l, `${at} ${status}\n${text}`); assert.equal(l.refused, refused, at); assert.ok(typeof l.ms === 'number' && /^[0-9a-f]{10}$/.test(String(l.id))); }
  assert.ok(!lines.some((l) => l.path === '/health' || l.path === '(화면의 파일)'));
  // 화면이 보이는 번호로 기록을 찾을 수 있다
  for (const res of [gone, out, bad, torn]) { const {error} = await json(res); assert.equal(error.id, res.headers.get('x-request-id')); assert.ok(lines.some((l) => l.id === error.id)); }
});

test('고장 난 요청은 같은 번호로 오류의 이름과 자리를 적고, 오류의 글은 적지 않는다', async () => {
  const broken = createApp({ports: [24452], site: {url: new URL(`https://${HOST}`), port: 24452, login: {...login, who: async () => { throw new TypeError('비밀 대본 a@example.com'); }}, log: (l) => lines.push(l)}});
  lines.length = 0;
  const res = await ask('/api/home', {on: broken}), {error} = await json(res);
  assert.deepEqual([res.status, error.code], [500, 'broken']);
  const [fault, request] = lines;
  assert.deepEqual([fault!.kind, fault!.error, fault!.id, request!.id, request!.status], ['error', 'TypeError', error.id, error.id, 500]);
  assert.match(String((fault!.at as string[])[0]), /tests\/operate\.test\.ts/);
  assert.ok(!JSON.stringify(lines).includes('비밀') && !JSON.stringify(lines).includes(os.userInfo().username));
  assert.deepEqual(faultOf('글'), {error: 'string'});
});

test('기록 파일은 하루에 둘까지이고 14일이 지나면 지운다. 곳곳의 오류도 글을 빼고 적는다', (t) => {
  const old = {error: console.error, warn: console.warn, log: console.log}, was = {...keep}, home = path.join(DATA, 'logs'), said: string[] = [];
  let now = Date.parse('2027-01-01T00:00:00Z');
  Object.assign(keep, {size: 2000, now: () => now});
  t.mock.method(process.stdout, 'write', (x: string) => { said.push(x); return true; });
  const listeners = process.listeners('uncaughtException');
  try {
    openLog();
    for (let i = 0; i < 200; i++) log({kind: 'request', i});
    assert.deepEqual(fs.readdirSync(home), ['2027-01-01.1.log', '2027-01-01.log']);
    for (const f of fs.readdirSync(home)) assert.ok(fs.statSync(path.join(home, f)).size <= 2000, f);
    console.error('프로그램의 글 a@example.com projects/20270101-abcd/x.json\n둘째 줄 비밀', new AppError('broken', '비밀 글', ''));
    const line = JSON.parse(said.at(-1)!);
    assert.deepEqual([line.kind, line.error, line.say], ['error', 'Error', '프로그램의 글 (이메일) projects/:x/x.json']);
    assert.ok(!said.at(-1)!.includes('비밀'));
    now += 15 * 86_400_000;
    log({kind: 'request'});
    assert.deepEqual(fs.readdirSync(home), ['2027-01-16.log']);
  } finally { Object.assign(console, old); Object.assign(keep, was); for (const l of process.listeners('uncaughtException')) if (!listeners.includes(l)) process.off('uncaughtException', l as never); t.mock.restoreAll(); }
});

/** 서버처럼 console을 바꿔 두고 나온 줄을 모은다 */
async function logged(t: import('node:test').TestContext, work: (said: string[]) => unknown, now = () => Date.parse('2027-03-01T00:00:00Z')) {
  const old = {error: console.error, warn: console.warn, log: console.log}, was = {...keep}, said: string[] = [], [caught, exits] = [process.listeners('uncaughtException'), process.listeners('exit')];
  Object.assign(keep, {now});
  t.mock.method(process.stdout, 'write', (x: string) => { said.push(x); return true; });
  try { openLog(); await work(said); } finally {
    Object.assign(console, old); Object.assign(keep, was); t.mock.restoreAll();
    for (const l of process.listeners('uncaughtException')) if (!caught.includes(l)) process.off('uncaughtException', l as never);
    for (const l of process.listeners('exit')) if (!exits.includes(l)) process.off('exit', l as never);
  }
  return said.map((x) => { try { return JSON.parse(x); } catch { return {raw: x}; } }) as any[];
}

test('AI의 답을 다시 받을 때 적는 것은 문제의 수와 오류의 코드뿐이다. console의 나머지도 한 줄 JSON이다', async (t) => {
  const {twice} = await import('../src/server/story.ts');
  const lines = await logged(t, async () => {
    await twice(async () => '답', () => ['제목 "비밀 주제"가 길다', '"비밀 요청"이 없다']);
    let n = 0;
    await twice(async () => { if (n++) throw new AppError('ai_limit', '비밀 한도 글', ''); return '답'; }, () => ['비밀']);
    console.log('켰습니다 a@example.com\n비밀');
    console.warn('알림', new TypeError('비밀'));
  });
  assert.ok(!JSON.stringify(lines).includes('비밀') && !lines.some((l) => l.raw), JSON.stringify(lines));
  assert.match(lines[0].say, /2개/);
  assert.ok(lines.some((l) => /ai_limit/.test(l.say)));
  assert.deepEqual(lines.slice(-2).map((l) => [l.kind, l.say, l.error]), [['info', '켰습니다 (이메일)', undefined], ['error', '알림', 'TypeError']]);
});

test('서버의 코드는 기록에 오류의 글이나 찾은 문제를 끼워 적지 않는다', () => {
  // 명령 창에서 사람이 켜는 것은 기록으로 가지 않는다. main.ts의 것은 사이트 설정의 이름뿐이다
  const src = path.join(import.meta.dirname, '../src'), by = new Set(['backup.ts', 'restore.ts', 'password.ts', 'make.ts', 'check-server.ts', 'main.ts']);
  const files = ['server', 'ai'].flatMap((d) => fs.readdirSync(path.join(src, d), {recursive: true, encoding: 'utf8'}).filter((f) => f.endsWith('.ts') && !by.has(f)).map((f) => path.join(src, d, f)));
  const bad = files.flatMap((f) => fs.readFileSync(f, 'utf8').split('\n').filter((l) => /console\.(log|warn|error|info|debug)\(`[^`]*\$\{[^`]*(\.message|\.join\(|text\b)/.test(l)).map((l) => `${path.basename(f)} ${l.trim().slice(0, 120)}`));
  assert.deepEqual(bad.filter((l) => !l.startsWith('auth.ts')), []);
});

test('오류의 자리에는 파일, 줄, 칸만 있다. 여러 줄인 글의 "at" 줄은 자리가 아니다', () => {
  const e = new Error('첫 줄\n    at 비밀 대본 (src/secret.ts:1:1)\n    at 비밀 둘째'), at = faultOf(e).at as string[];
  assert.ok(at.length > 0 && at.every((x) => /^(?:(?:src|tests|node_modules)\/[\w@.+/-]+|node:[\w/]+):\d+:\d+$/.test(x)), at.join('\n'));
  assert.match(at[0]!, /^tests\/operate\.test\.ts:/);
  // 만든 뒤에 글을 바꿔도 처음의 글이 섞이지 않는다
  const later = new Error('첫 글\n    at 비밀 (x)'); later.message = '다른 글';
  assert.ok(!JSON.stringify(faultOf(later)).includes('비밀'));
  assert.deepEqual(faultOf(Object.assign(new Error('x'), {name: '비밀 이름', code: '비밀 코드'})).error, 'Error');
});

test('도구 이름의 제어 글자는 받을 때 빼고, 전에 저장한 것도 파일 정보에 넣을 때 뺀다', async () => {
  const {ToolName} = await import('../src/schema.ts'), {markText} = await import('../src/server/notice.ts');
  assert.equal(ToolName.parse(' 그림\0도구\n2 '), '그림 도구 2');
  assert.equal(ToolName.safeParse('\0\x07').success, false);
  const text = markText([{id: 'm1', ai: true, scenes: [3]}] as any, [{id: 'm1', ai: {tool: '그림\0도구', model: 'v\x1b1'}}] as any, {mine: null} as any, '이름\0');
  assert.ok(!/\p{Cc}/u.test(text) && text.includes('3번(그림 도구 v 1)'), text);
  const {id} = await json(await ask('/api/projects', {who: 'owner', method: 'POST', body: '{"topic":"도구","format":"long"}'}));
  assert.equal((await ask(`/api/projects/${id}/files?name=x.jpg&allowed=1&tool=%00&scene=s1`, {who: 'owner', method: 'PUT', body: 'x'})).status, 400);
});

test('없는 주소를 많이 불러도 오류와 로그인 거절은 남고, 되풀이한 것은 세어 한 줄로 적는다', async (t) => {
  let now = Date.parse('2027-04-01T00:00:00Z');
  const home = path.join(DATA, 'logs'), read = (part: string) => fs.readdirSync(home).filter((f) => f.startsWith('2027-04-01') && f.includes('errors') === (part === 'errors')).map((f) => fs.readFileSync(path.join(home, f), 'utf8')).join('');
  const lines = await logged(t, () => {
    keep.size = 4000;
    log({kind: 'error', id: 'keep-me', error: 'TypeError'});
    log({kind: 'request', id: 'login-1', method: 'GET', path: '/api/auth/callback/google', status: 302, ms: 1, refused: 'not_allowed'});
    for (let i = 0; i < 5000; i++) log({kind: 'request', id: `n${i}`, method: 'GET', path: '(없는 주소)', status: 404, ms: i % 9});
    for (let i = 0; i < 300; i++) log({kind: 'request', id: `ok${i}`, method: 'GET', path: '/', status: 200, ms: 1});
    now += 11 * 60_000;
    log({kind: 'request', id: 'next', method: 'GET', path: '/', status: 200, ms: 1});
  }, () => now);
  assert.ok(read('errors').includes('keep-me') && read('errors').includes('login-1'));
  assert.equal(lines.filter((l) => l.status === 404 && l.id).length, 3);
  assert.deepEqual(lines.filter((l) => l.again).map((l) => [l.path, l.status, l.again, l.id]), [['(없는 주소)', 404, 4997, undefined]]);
  assert.equal(lines.filter((l) => l.status === 200).length, 301, '된 요청은 모두 적는다');
});

test('지표: 단계마다의 수와 7일 안, 두 번째 영상, 바꾼 장면, 실패를 센다. 다섯 명부터 비율이 나온다', async () => {
  const day = 86_400_000, now = Date.now(), ids = Array.from({length: 6}, (_, i) => accountOf(`member${i}member${i}`));
  members = ids.map((account, i) => ({account, joined: i === 0 ? now - 20 * day : now - day, confirmed: i < 5}));
  const film = (project: string) => record({project, tool: 'film', task: 'render', role: null, ok: true, count: 1, seconds: 60, took: 9});
  for (const i of [0, 1, 2, 3]) inAccount(ids[i]!, () => { mark('key'); mark('script'); });
  for (const i of [0, 1, 2]) inAccount(ids[i]!, () => film('20270101-aaaa'));
  inAccount(ids[1]!, () => { film('20270102-bbbb'); mark('download'); mark('download'); });
  // 실패한 것과 같은 영상을 다시 만든 것은 두 번째 영상이 아니다
  inAccount(ids[2]!, () => { film('20270101-aaaa'); record({project: '20270103-cccc', tool: 'film', task: 'render', role: null, ok: false, count: 1}); });
  inAccount(OWNER, () => mark('key'));
  count('failed.render'); count('failed.render'); count('failed.find');
  const res = await ask('/api/stats', {who: 'owner'}), got = await json(res);
  assert.deepEqual(got.path, {joined: 6, confirmed: 5, key: 4, script: 4, film: 3, download: 1});
  assert.deepEqual([got.joined_week, got.film_week, got.failed], [5, 2, {render: 2, find: 1}]);
  assert.deepEqual([got.second_film, got.scenes], [null, {picked: null, changed: null}], '숨긴 비율을 다시 계산할 수 있는 수도 숨긴다');
  assert.deepEqual(got.rates, {film: 0.5, film_week: 0.333, second_film: null, changed: null}, '완성한 사람이 셋이라 그 안의 비율은 숨긴다');
  assert.deepEqual([got.signup, got.missing, got.cost], ['invited', ['CONTACT_EMAIL'], null]);
  assert.ok(!fs.existsSync(path.join(DATA, 'firsts.json')), '운영자는 세지 않는다');
  members = members.slice(0, 4);
  const few = await json(await ask('/api/stats', {who: 'owner'}));
  assert.deepEqual([...Object.values(few.rates), ...Object.values(few.path), ...Object.values(few.scenes), few.joined_week, few.film_week, few.second_film].filter((x) => x !== null), [], '다섯보다 적으면 회원의 수가 하나도 없다');
  assert.deepEqual(few.failed, {render: 2, find: 1});
  members = ids.map((account) => ({account, joined: now - day, confirmed: true}));
  for (const i of [3, 4]) inAccount(ids[i]!, () => film('20270101-aaaa'));
  const enough = await json(await ask('/api/stats', {who: 'owner'}));
  assert.deepEqual([enough.path.film, enough.second_film, enough.rates.second_film], [5, 1, 0.2]);
  assert.equal((await ask('/api/stats', {who: 'a'})).status, 404);
  assert.equal(statsOf([]).path.joined, null);
});

test('첫 화면과 둘러보기를 연 횟수는 쿠키 없이 세고, 10분마다와 끌 때만 파일에 적는다', async () => {
  const before = statsOf([]).visits;
  const home = await ask('/');
  await ask('/help');
  await ask(`/api/projects/${EXAMPLE_ID}`);
  assert.equal(home.headers.get('set-cookie'), null);
  assert.deepEqual(statsOf([]).visits, {home: before.home + 1, example: before.example + 1});
  assert.ok(!fs.existsSync(path.join(DATA, 'counts.json')));
  saveCounts();
  const saved = JSON.parse(fs.readFileSync(path.join(DATA, 'counts.json'), 'utf8'));
  assert.deepEqual(Object.values(saved.days), [{'failed.render': 2, 'failed.find': 1, home: before.home + 1, example: 1}]);
});

test('검색에 여는 화면에만 공유 정보가 있고, 이름은 정한 것을 쓴다. 글은 태그가 되지 않는다', async () => {
  const named = make({name: '내 & 작업실', operator: 'x', contact: 'help@example.com'});
  for (const at of ['/', '/pricing', '/help', '/updates']) {
    const res = await ask(at, {on: named}), text = await res.text();
    assert.deepEqual([res.status, res.headers.get('x-robots-tag')], [200, null], at);
    for (const x of ['<meta name="description" content="주제를 적으면', `<meta property="og:url" content="https://${HOST}${at}">`, `<link rel="canonical" href="https://${HOST}${at}">`, 'content="내 &amp; 작업실"', '<meta name="site" content="server">', 'twitter:card']) assert.ok(text.includes(x), `${at} ${x}`);
    assert.ok(!text.includes('og:image') && !text.includes('내 & 작업실') && !text.includes('help@example.com'));
    assert.equal(text.match(/<title>/g)!.length, 1);
  }
  assert.match(await (await ask('/')).text(), /<title>영상 작업실, 출처를 확인하며 만드는 해설 영상<\/title>/);
  for (const at of ['/p/20270101-aaaa/script', '/settings', '/terms', '/welcome', '/admin']) { const res = await ask(at), text = await res.text(); assert.deepEqual([res.status, res.headers.get('x-robots-tag'), /og:|canonical/.test(text)], [200, 'noindex, nofollow', false], at); }
  // 그림은 파일이 있을 때만 적는다
  fs.writeFileSync(path.join(DIST, 'share.jpg'), 'jpg');
  const withPicture = make();
  assert.ok((await (await ask('/', {on: withPicture})).text()).includes(`<meta property="og:image" content="https://${HOST}/share.jpg">`));
  assert.equal((await ask('/share.jpg', {on: withPicture, headers: {'sec-fetch-site': 'cross-site'}})).status, 200);
  const robots = await (await ask('/robots.txt')).text(), map = await (await ask('/sitemap.xml')).text();
  assert.match(robots, new RegExp(`Disallow: /api/\n\nSitemap: https://${HOST}/sitemap.xml`));
  assert.deepEqual([...map.matchAll(/<loc>(.*?)<\/loc>/g)].map((m) => m[1]), ['/', '/pricing', '/help', '/updates'].map((x) => `https://${HOST}${x}`));
});

test('없는 주소는 같은 화면을 404로 보내고, 없는 파일에는 화면을 보내지 않는다', async () => {
  for (const at of ['/nothing', '/p', '/p/a/b/c', '/settings/x', '/helpx', '/Help']) { const res = await ask(at); assert.deepEqual([res.status, res.headers.get('x-robots-tag')], [404, 'noindex, nofollow'], at); assert.match(await res.text(), /<div id="root">/); }
  for (const at of ['/help/', '/p/20270101-aaaa', '/template/new', '/voices']) assert.equal((await ask(at)).status, 200, at);
  const gone = await ask('/assets/old-12345678.js');
  assert.deepEqual([gone.status, (await gone.text()).includes('root'), gone.headers.get('cache-control')], [404, false, 'no-store']);
});

test('운영하는 사람의 이름과 연락처는 정한 것만, 로그인하지 않아도 보인다', async () => {
  assert.deepEqual(await json(await ask('/api/about')), {name: null, operator: null, contact: null, signup: 'invited', age: 18, terms: '1', privacy: '1', starts: null});
  assert.deepEqual((await json(await ask('/api/about', {on: make({name: 'N', operator: 'O', contact: 'help@example.com'})}))).contact, 'help@example.com');
});

test('회원의 완성 영상과 휴지통에는 지워질 때와 남은 날이 있다. 운영자의 영상에는 없다', async () => {
  const made = async (who: string) => (await json(await ask('/api/projects', {who, method: 'POST', body: '{"topic":"남은 날","format":"long"}'}))).id as string;
  const [id, trash, mine] = [await made('a'), await made('a'), await made('owner')], at = new Date(Date.now() - 27.5 * 86_400_000);
  for (const [who, p] of [[A, id], [OWNER, mine]] as const) { const file = path.join(who.dir, 'projects', p, 'render/film.mp4'); fs.mkdirSync(path.dirname(file), {recursive: true}); fs.writeFileSync(file, 'x'); fs.utimesSync(file, at, at); }
  const left = {until: new Date(at.getTime() + 30 * 86_400_000).toISOString(), days_left: 3}, cards = (await json(await ask('/api/home', {who: 'a'}))).videos as {id: string; film_left: unknown}[];
  assert.deepEqual(cards.find((v) => v.id === id)!.film_left, left);
  assert.equal(cards.find((v) => v.id === trash)!.film_left, null, '완성하지 않은 영상');
  assert.deepEqual((await json(await ask(`/api/projects/${id}`, {who: 'a'}))).film_left, left);
  assert.equal((await json(await ask(`/api/projects/${mine}`, {who: 'owner'}))).film_left, null);
  assert.equal((await json(await ask(`/api/projects/${EXAMPLE_ID}`))).film_left, null);
  await ask(`/api/projects/${trash}/trash`, {who: 'a', method: 'POST'});
  assert.equal((await json(await ask('/api/settings', {who: 'a'}))).storage.trash[0].left.days_left, 30);
});

test('/health는 자료 폴더에 정말 쓸 수 있을 때만 200이다. 자주 불러도 파일은 가끔만 쓰고, 남기지 않는다', async (t) => {
  const {health, isHealthy} = await import('../src/server/health.ts'), write = t.mock.method(fs.promises, 'writeFile'), said = t.mock.method(console, 'error', () => {}), was = {...health};
  t.after(() => Object.assign(health, was));
  let now = Date.now() + 60_000;
  t.mock.method(Date, 'now', () => now);
  const all = await Promise.all(Array.from({length: 20}, () => ask('/health')));
  assert.deepEqual([...new Set(all.map((r) => r.status))], [200]);
  assert.equal(write.mock.callCount(), 1, '함께 불러도 한 번만 쓴다');
  assert.ok(!fs.existsSync(health.file));
  // 폴더가 사라진 것처럼 쓸 수 없는 자리로 바꾼다
  health.file = path.join(DATA, 'gone', 'x.part');
  assert.equal((await ask('/health')).status, 200, '간격 안에는 앞의 답이다');
  now += was.every;
  const bad = await ask('/health');
  assert.deepEqual([bad.status, await bad.text(), bad.headers.get('cache-control')], [503, 'storage', 'no-store']);
  assert.match(String(said.mock.calls[0]!.arguments[0]), /ENOENT/);
  // 가득 찬 디스크. 막으면 고친 판을 올릴 수도, 지워서 자리를 만들 수도 없다
  health.file = was.file;
  write.mock.mockImplementationOnce(async () => { throw Object.assign(new Error('no space'), {code: 'ENOSPC'}); });
  now += was.every;
  const full = await ask('/health');
  assert.deepEqual([full.status, await full.text()], [200, 'full']);
  // 답하지 않는 디스크
  Object.assign(health, {file: was.file, wait: 30});
  write.mock.mockImplementation(() => new Promise<void>(() => {}));
  now += was.every;
  assert.equal(await isHealthy(), 'storage');
  write.mock.restore();
  now += was.every;
  assert.equal((await ask('/health')).status, 200, '돌아오면 다시 200이다');
});
