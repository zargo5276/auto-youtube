import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import {execFileSync} from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {setTimeout as wait} from 'node:timers/promises';
import {after, before, test} from 'node:test';
import {brotliDecompressSync, gunzipSync} from 'node:zlib';
import {serve} from '@hono/node-server';
import {toneFile} from './tone.ts';

/**
 * 한 사람이 쓸 수 있는 만큼, 완전히 삭제, 계정 삭제, 누구나 보는 예시 영상, 줄여 보내기와 보관 (docs/36 조각 5, 6).
 * 문(app.ts) 안쪽은 모두 진짜이고 누구인지만 가짜 로그인이 정한다. 바깥으로 나가는 요청이 하나라도 있으면 실패한다.
 */
const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'studio-test-')), DATA = path.join(dir, 'data');
Object.assign(process.env, {SERVER_MODE: '1', DATA_DIR: DATA, TEMP: dir, TMP: dir, CLAUDE_BIN: path.join(import.meta.dirname, 'fake-claude.ts')});
delete process.env.ENV_FILE;
const {accountOf, inAccount, OWNER} = await import('../src/server/account.ts'), {createApp} = await import('../src/server/app.ts'), files = await import('../src/server/files.ts'), jobs = await import('../src/server/jobs.ts'), {disk, MEMBER} = await import('../src/server/limits.ts');
const {dropOld, tidy} = await import('../src/server/tidy.ts'), {newProject} = await import('../src/server/templates.ts'), {EXAMPLE_ID, EXAMPLE} = await import('../src/server/example.ts'), {SERVER} = await import('../src/server/app.ts'), {patience} = await import('../src/server/goodbye.ts'), {record} = await import('../src/server/usage.ts'), {VOICE} = await import('../src/server/view.ts'), {limits: filmLimits} = await import('../src/server/film.ts');
type Account = ReturnType<typeof accountOf>;
type Runner = import('../src/server/jobs.ts').Runner;

const HOST = 'studio.example', PORT = 24448, A = accountOf('aaaaaaaaaaaaaaaa'), B = accountOf('bbbbbbbbbbbbbbbb'), C = accountOf('cccccccccccccccc'), people = new Map([['a', A], ['b', B], ['c', C], ['owner', OWNER]]), dropped: string[] = [];
const login = {who: async (c: any) => { const name = /who=(\w+)/.exec(c.req.header('cookie') ?? '')?.[1] ?? '', account = people.get(name); return account ? {id: name, born: 0, until: Infinity, account} : null; }, alive: () => true, drop: (id: string) => { dropped.push(id); }} as unknown as import('../src/server/login.ts').Login;
let open = Promise.withResolvers<void>();
const hold: Runner = (work) => new Promise<void>((go, stop) => { void open.promise.then(go); work.signal.addEventListener('abort', () => stop(work.signal.reason as Error), {once: true}); });
const app = createApp({ports: [PORT], site: {url: new URL(`https://${HOST}`), port: PORT, login}, jobs: {find: hold, research: hold, render: (work) => jobs.heavyPart(work, 'render', () => hold(work)), dub: (work) => jobs.heavyPart(work, 'dub', () => hold(work))}});
const out: string[] = [], real = globalThis.fetch;
before(() => {
  tidy();
  globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => { const url = String(input instanceof Request ? input.url : input); if (url.startsWith('http://127.0.0.1:')) return real(input, init); out.push(url); throw new Error(`바깥으로 나갔다: ${url}`); }) as typeof fetch;
});
after(() => { globalThis.fetch = real; assert.deepEqual(out, []); fs.rmSync(dir, {recursive: true, force: true, maxRetries: 5}); });

type Ask = {method?: string; body?: unknown; raw?: Uint8Array; headers?: Record<string, string>; signal?: AbortSignal};
const ask = async (who: string | null, at: string, {method = 'GET', body, raw, headers = {}, signal}: Ask = {}) => app.fetch(new Request(`http://${HOST}${at}`, {
  method, signal, body: (raw ?? (body === undefined ? undefined : JSON.stringify(body))) as BodyInit | undefined,
  headers: {host: HOST, ...(who && {cookie: `who=${who}`}), ...(raw && {'content-length': String(raw.byteLength)}), ...(body !== undefined && {'content-type': 'application/json'}), ...(!['GET', 'HEAD'].includes(method) && {'x-app': '1', origin: `https://${HOST}`}), ...headers},
}));
const json = async (res: Response) => (await res.json()) as any;
const until = async (ready: () => unknown, what: string, ms = 10_000) => { for (const end = Date.now() + ms; !(await ready()); await wait(10)) assert.ok(Date.now() < end, `기다렸지만 되지 않았다: ${what}`); };
/** 폴더의 모든 파일과 그 내용의 지문, 고친 때 */
const printOf = (folder: string) => Object.fromEntries((fs.existsSync(folder) ? fs.readdirSync(folder, {recursive: true, withFileTypes: true}) : []).map((f) => { const file = path.join(f.parentPath, f.name), s = fs.statSync(file); return [path.relative(folder, file), f.isFile() ? `${s.mtimeMs} ${createHash('sha256').update(fs.readFileSync(file)).digest('hex')}` : 'dir']; }).sort());
const make = (who: string, topic = '시험 영상') => ask(who, '/api/projects', {method: 'POST', body: {topic, format: 'long'}}), made = async (who: string, topic?: string) => (await json(await make(who, topic))).id as string;
const clear = (who: Account) => fs.rmSync(who.dir, {recursive: true, force: true});
const MB = 1024 * 1024, fill = (who: Account, id: string, size: number, name = 'media/큰파일.bin') => { const file = path.join(who.dir, 'projects', id, name); fs.mkdirSync(path.dirname(file), {recursive: true}); fs.closeSync(fs.openSync(file, 'w')); fs.truncateSync(file, size); };
const WAV = (() => { const file = path.join(dir, 'tone.wav'); toneFile(file, 1, 440); return fs.readFileSync(file); })();

/* ───────── 한도 ───────── */

test('회원은 영상을 정한 수까지만 만든다. 휴지통도 세고, 완전히 삭제하면 다시 만들 수 있다. 운영자는 한도가 없다', async () => {
  const ids = [await made('a'), await made('a'), await made('a')], no = async (res: Response) => { const body = await json(res); assert.deepEqual([res.status, body.error.code], [409, 'limit'], JSON.stringify(body)); return body.error as {message: string; next: string}; };
  assert.match((await no(await make('a'))).message, new RegExp(`${MEMBER.videos}편`));
  await no(await ask('a', `/api/projects/${ids[0]}/copy`, {method: 'POST'}));
  await no(await ask('a', '/api/example', {method: 'POST'}));
  await no(await ask('a', `/api/projects/${ids[0]}/shorts`, {method: 'POST', body: {}}));
  assert.equal((await ask('a', `/api/projects/${ids[0]}/trash`, {method: 'POST'})).status, 200);
  assert.match((await no(await make('a'))).next, /휴지통/);
  // 남의 휴지통은 번호를 알아도 지우지 못한다
  assert.equal((await ask('b', `/api/trash/${ids[0]}`, {method: 'DELETE'})).status, 404);
  assert.equal((await ask('a', `/api/trash/${ids[1]}`, {method: 'DELETE'})).status, 404, '휴지통에 없는 것은 지우지 않는다');
  assert.equal((await json(await ask('a', '/api/settings'))).storage.trash.length, 1);
  assert.equal((await ask('a', `/api/trash/${ids[0]}`, {method: 'DELETE'})).status, 200);
  assert.ok(!Object.keys(printOf(DATA)).some((f) => f.includes(ids[0]!)), '파일이 하나도 남지 않는다');
  assert.equal((await ask('a', `/api/trash/${ids[0]}/restore`, {method: 'POST'})).status, 404);
  assert.equal((await make('a')).status, 200);
  for (let i = 0; i < 5; i++) assert.equal((await make('owner')).status, 200);
  assert.equal((await json(await ask('owner', '/api/settings'))).limits, null);
  clear(A);
});

test('휴지통 비우기는 내 것만 지운다', async () => {
  for (const who of ['a', 'b']) for (let i = 0; i < 2; i++) await ask(who, `/api/projects/${await made(who)}/trash`, {method: 'POST'});
  assert.equal((await ask('a', '/api/trash', {method: 'DELETE'})).status, 200);
  const left = async (who: string) => (await json(await ask(who, '/api/settings'))).storage.trash.length;
  assert.deepEqual([await left('a'), await left('b')], [0, 2]);
  clear(A); clear(B);
});

test('용량이 차면 늘어나는 일만 거절하고 지우기와 고치기는 된다. 완성 영상은 세지 않는다. 다른 사람과 운영자는 그대로다', async () => {
  const id = await made('a'), up = (who: string, p: string, raw: Uint8Array, headers = {}) => ask(who, `/api/projects/${p}/files?name=a.png&allowed=1`, {method: 'PUT', raw, headers});
  fill(A, id, 300 * MB, 'render/film.mp4');
  assert.equal((await json(await ask('a', '/api/settings'))).limits.bytes.used < MB, true, '완성 영상은 세지 않는다');
  // 한도까지 1MB가 남았는데 2MB를 올린다
  fill(A, id, MEMBER.bytes - MB);
  let res = await up('a', id, new Uint8Array(2 * MB));
  assert.deepEqual([res.status, (await json(res)).error.code], [409, 'limit']);
  // 1MB보다 작으면 한도에서 걸리지 않는다. 그림이 아니라서 거절된다
  res = await up('a', id, new Uint8Array(1000));
  assert.notEqual((await json(res)).error.code, 'limit');
  fill(A, id, MEMBER.bytes);
  for (const [at, options] of [[`/api/projects/${id}/makes`, {method: 'POST', body: {}}], [`/api/projects/${id}/media`, {method: 'POST', body: {}}], ['/api/projects', {method: 'POST', body: {topic: 'x', format: 'long'}}], ['/api/example', {method: 'POST'}], [`/api/projects/${id}/images`, {method: 'PUT', raw: new Uint8Array(10)}], [`/api/projects/${id}/sounds?kind=music&allowed=1&info={}`, {method: 'PUT', raw: new Uint8Array(10)}], ['/api/my-voices?name=a&owner=me&source=file&script=&agreed=1', {method: 'PUT', raw: new Uint8Array(10)}], [`/api/projects/${id}/job`, {method: 'POST', body: {kind: 'find'}}]] as [string, Ask][]) { const r = await ask('a', at, options); assert.deepEqual([r.status, (await json(r)).error.code], [409, 'limit'], at); }
  assert.equal((await ask('a', `/api/projects/${id}`, {method: 'PATCH', body: {title: '고친 제목'}})).status, 200);
  const other = await made('b');
  assert.equal((await ask('b', `/api/projects/${other}`)).status, 200);
  const limits = (await json(await ask('a', '/api/settings'))).limits;
  assert.deepEqual([limits.videos, limits.bytes.most, limits.turns], [{used: 1, most: MEMBER.videos}, MEMBER.bytes, {used: 0, most: MEMBER.turns}]);
  assert.ok(limits.bytes.used >= MEMBER.bytes);
  assert.equal((await ask('a', `/api/projects/${id}/trash`, {method: 'POST'})).status, 200);
  assert.equal((await make('a')).status, 409, '휴지통에 있는 것도 센다');
  assert.equal((await ask('a', '/api/trash', {method: 'DELETE'})).status, 200);
  assert.equal((await make('a')).status, 200);
  clear(A); clear(B);
});

test('파일 하나의 크기는 받기 전에 본다. 크기를 알리지 않으면 회원의 것은 받지 않는다. 여럿을 함께 올려도 한도를 넘지 못한다', async () => {
  const id = await made('a'), mine = await made('owner'), put = (who: string, p: string, size: string | undefined) => { let read = false; const body = new ReadableStream({pull() { read = true; return new Promise(() => {}); }}, {highWaterMark: 0}); return {res: app.fetch(new Request(`http://${HOST}/api/projects/${p}/files?name=a.mp4&allowed=1`, {method: 'PUT', body, duplex: 'half', headers: {host: HOST, cookie: `who=${who}`, 'x-app': '1', origin: `https://${HOST}`, ...(size && {'content-length': size})}} as RequestInit)), read: () => read}; };
  const big = put('a', id, String(MEMBER.file + 1)), blind = put('a', id, undefined);
  assert.deepEqual([(await big.res).status, (await blind.res).status, big.read(), blind.read()], [413, 400, false, false]);
  // 60MB씩 셋이 아니라, 40MB를 받는 동안 다음 40MB, 그다음 40MB를 부른다. 셋째는 자리가 없다
  const size = String(40 * MB), first = put('a', id, size), second = put('a', id, size);
  await until(() => first.read() && second.read(), '받기 시작');
  assert.equal((await put('a', id, size).res).status, 409);
  const free = put('owner', mine, String(MEMBER.file + 1));
  await until(free.read, '운영자는 더 큰 것도 받는다');
  clear(A);
});

test('서버의 디스크가 거의 차면 운영자도 새로 올리지 못하고, 이미 있는 것은 그대로 쓴다', async (t) => {
  const id = await made('owner');
  t.mock.property(disk, 'free', () => disk.spare - 1);
  const res = await make('owner');
  assert.deepEqual([res.status, (await json(res)).error.code], [409, 'limit']);
  assert.equal((await ask('owner', `/api/projects/${id}`, {method: 'PATCH', body: {title: '그래도 고친다'}})).status, 200);
});

test('하루에 시킬 수 있는 큰 일의 수를 센다. 시작하지 못한 것은 세지 않고, 내 목소리로 하는 더빙은 막지 않는다', async (t) => {
  const id = (await json(await ask('a', '/api/example', {method: 'POST'}))).id as string, turns = async () => (await json(await ask('a', '/api/settings'))).limits.turns.used;
  open = Promise.withResolvers();
  // B가 차례를 잡고 있는 동안 A가 기다리다 그만둔다
  const other = await made('b'), run: Runner = (work) => jobs.heavyPart(work, 'render', () => hold(work));
  inAccount(B, () => jobs.startJob(other, 'render', run));
  await until(() => inAccount(B, () => files.readJob(other))?.ahead === null, 'B의 차례');
  inAccount(A, () => jobs.startJob(id, 'render', run));
  await until(async () => (await json(await ask('a', `/api/projects/${id}`))).job?.ahead === 1, '앞에 1명');
  assert.equal(await turns(), 0);
  await inAccount(A, () => jobs.stopMine());
  assert.equal(await turns(), 0, '기다리다 그만둔 것은 세지 않는다');
  open.resolve();
  await until(() => inAccount(B, () => files.readJob(other))?.state === 'done', 'B가 끝남');
  open = Promise.withResolvers();
  inAccount(A, () => jobs.startJob(id, 'render', run));
  await until(async () => (await turns()) === 1, '시작하면 센다');
  assert.equal((await json(await ask('a', `/api/projects/${id}`))).job.ahead, null);
  open.resolve();
  await until(() => inAccount(A, () => files.readJob(id))?.state === 'done', 'A가 끝남');
  inAccount(A, () => { for (let i = 1; i < MEMBER.turns; i++) record({project: id, tool: 'server', task: 'dub', role: null, ok: true, count: 1}); });
  const start = async (who: string, p: string, kind: string) => { const r = await ask(who, `/api/projects/${p}/job`, {method: 'POST', body: {kind}}); return ((await json(r)).error ?? {code: 'started', message: ''}) as {code: string; message: string}; };
  // 영상 만들기는 횟수보다 빈 메모리를 먼저 본다. 여러 시험이 함께 돌면 이 PC의 빈 메모리가 1.1GB보다 적을 때가 있다
  t.mock.property(filmLimits, 'free', () => 8 * 1024 ** 3);
  for (const kind of ['render', 'dub']) { const e = await start('a', id, kind); assert.equal(e.code, 'limit'); assert.match(e.message, new RegExp(`${MEMBER.turns}번`)); }
  const video = await ask('a', '/api/templates/video?allowed=1', {method: 'PUT', raw: new Uint8Array(10)});
  assert.equal((await json(video)).error.code, 'limit');
  assert.notEqual((await start('b', other, 'dub')).code, 'limit', '남의 횟수는 남의 것이다');
  inAccount(A, () => files.patchProject(id, {voice: {...files.readProject(id).voice, mine: {id: 'v0000aaaa', maker: 'qwen', model: 'flash', owner: 'self'}}}));
  assert.notEqual((await start('a', id, 'dub')).code, 'limit');
  for (const who of [A, B]) await inAccount(who, () => jobs.stopMine());
  clear(A); clear(B);
});

test('30일이 지난 휴지통과 회원의 완성 영상을 지운다. 대본과 운영자의 완성 영상은 그대로다', async () => {
  const old = new Date(Date.now() - 31 * 86_400_000), [keep, gone, mine] = [await made('a'), await made('a'), await made('owner')];
  for (const [who, id] of [[A, keep], [OWNER, mine]] as const) { fill(who, id, 10, 'render/film.mp4'); fs.utimesSync(path.join(who.dir, 'projects', id, 'render/film.mp4'), old, old); }
  await ask('a', `/api/projects/${gone}/trash`, {method: 'POST'});
  await dropOld(Date.now() + 29 * 86_400_000);
  assert.equal(inAccount(A, () => files.listTrash()).length, 1);
  await dropOld(Date.now() + 31 * 86_400_000);
  assert.equal(inAccount(A, () => files.listTrash()).length, 0);
  const has = (who: Account, id: string, name: string) => fs.existsSync(path.join(who.dir, 'projects', id, name));
  assert.deepEqual([has(A, keep, 'render'), has(A, keep, 'project.json'), has(OWNER, mine, 'render/film.mp4')], [false, true, true]);
  clear(A);
});

/* ───────── 계정 삭제 ───────── */

test('계정을 지우면 돌던 작업을 멈추고 폴더를 지운다. 지우는 동안 새 요청은 받지 않는다', async (t) => {
  const id = await made('a');
  await made('b');
  open = Promise.withResolvers();
  assert.equal((await ask('a', `/api/projects/${id}/job`, {method: 'POST', body: {kind: 'research'}})).status, 202);
  // 답을 기다리는 요청이 있으면 끝나기를 기다린다. 끝나지 않으면 지우지 않고 계정을 그대로 둔다
  t.mock.property(patience, 'seconds', 0.3);
  const slow = new AbortController(), body = new ReadableStream({pull: () => new Promise(() => {})}), busy = (async () => app.fetch(new Request(`http://${HOST}/api/projects/${id}/files?name=a.png&allowed=1`, {method: 'PUT', body, duplex: 'half', signal: slow.signal, headers: {host: HOST, cookie: 'who=a', 'x-app': '1', origin: `https://${HOST}`, 'content-length': '100'}} as RequestInit)))().catch(() => {});
  await wait(50);
  const removing = ask('a', '/api/account?sure=1', {method: 'DELETE'});
  await wait(50);
  assert.equal((await make('a')).status, 409, '지우는 동안에는 새로 만들지 못한다');
  assert.equal((await removing).status, 409);
  assert.deepEqual([dropped.length, fs.existsSync(A.dir), (await ask('a', '/api/home')).status], [0, true, 200]);
  slow.abort();
  void busy;
  people.set('a2', accountOf('a2a2a2a2a2a2a2a2'));
  const two = await made('a2');
  await ask('a2', `/api/projects/${two}/job`, {method: 'POST', body: {kind: 'research'}});
  assert.equal((await ask('a2', '/api/account?sure=1', {method: 'DELETE'})).status, 200);
  assert.deepEqual([dropped, fs.existsSync(people.get('a2')!.dir), fs.existsSync(B.dir)], [['a2a2a2a2a2a2a2a2'], false, true]);
  assert.ok(!Object.keys(printOf(DATA)).some((f) => f.includes('a2a2a2a2')));
  clear(A); clear(B);
});

/* ───────── 예시 영상 ───────── */

test('예시 영상은 로그인하지 않아도 읽고, 누구도 고칠 수 없다. 보는 동안 자료 폴더는 한 글자도 바뀌지 않는다', async () => {
  const P = `/api/projects/${EXAMPLE_ID}`, M = `/api/media/${EXAMPLE_ID}`, was = printOf(DATA);
  assert.ok(Object.keys(was).some((f) => f.includes(EXAMPLE_ID)), '켤 때 펼쳐 둔다');
  const data = await json(await ask(null, P));
  assert.deepEqual([data.project.title, data.state.status, data.script.lines.length, data.view.lines.every((l: any) => l.voice === 'ok')], ['우주로 간 샌드위치', 'done', 13, true], JSON.stringify(data.state));
  assert.equal(data.film.problems.length, 0);
  const pics = data.media.media, thumbs = pics.filter((m: any) => m.thumb).map((m: any) => `${M}/thumb/${m.id}`), assets = pics.filter((m: any) => m.file).map((m: any) => `${M}/asset/${m.id}`);
  const maps = pics.filter((m: any) => m.kind === 'map').map((m: any) => `${P}/maps/${m.id}`), voice = data.voice.lines.map((l: any) => `${M}/voice/${l.line_id}`);
  for (const at of [`${P}/waves`, `${P}/loudness`, `${M}/film/mp4`, `${M}/film/srt`, `${M}/film/credits`, ...thumbs, ...assets, ...maps, ...voice]) for (const who of [null, 'b', 'owner']) { const r = await ask(who, at); assert.equal(r.status, 200, `${who} ${at}`); await r.arrayBuffer(); }
  // 모든 주소를 훑는다. 읽기로 정한 것 말고는 열리지 않는다
  let shut = 0;
  for (const {method, path: pattern} of new Map(app.routes.map((r) => [`${r.method} ${r.path}`, r])).values()) {
    if (!/^\/api\/(projects|media)\/:p/.test(pattern) || method === 'ALL') continue;
    const at = pattern.replace(':p', EXAMPLE_ID).replace(/:\w+(\{[^}]*\})?/g, 'x1'), r = await ask('b', at, {method, ...(method !== 'GET' && {body: {}})});
    if (method === 'GET' && /^\/api\/projects\/:p(\/(waves|loudness|maps\/:m))?$|^\/api\/media\/:p\/(film|asset|thumb|voice|image|sound)\//.test(pattern)) continue;
    shut++;
    assert.equal(r.status, method === 'GET' ? 404 : 403, `${method} ${pattern}`);
  }
  assert.ok(shut > 50, `막힌 주소 ${shut}개`);
  for (const at of [`${M}/keep.zip`, `${P}/shorts`, '/api/home', '/api/settings', `${P}/../20270101-aaaa`, `/api/projects/${EXAMPLE_ID}x`]) assert.notEqual((await ask(null, at)).status, 200, at);
  assert.deepEqual(printOf(DATA), was);
});

test('예시를 내 영상으로 복사하면 고칠 수 있고, 원본은 그대로다', async () => {
  const was = printOf(EXAMPLE.dir);
  assert.equal((await ask(null, '/api/example', {method: 'POST'})).status, 401);
  assert.equal((await json(await ask('c', '/api/home'))).example, EXAMPLE_ID);
  const {id} = await json(await ask('c', '/api/example', {method: 'POST'}));
  assert.equal((await ask('c', `/api/projects/${id}`, {method: 'PATCH', body: {title: '내가 고친 샌드위치'}})).status, 200);
  const mine = await json(await ask('c', `/api/projects/${id}`));
  assert.deepEqual([mine.project.title, mine.script.lines.length, mine.view.lines.every((l: any) => l.voice === 'ok')], ['내가 고친 샌드위치', 13, true]);
  assert.equal((await ask('b', `/api/projects/${id}`)).status, 404);
  assert.deepEqual(printOf(EXAMPLE.dir), was);
  assert.ok((await json(await ask('c', '/api/settings'))).limits.bytes.used < MEMBER.bytes / 3);
  clear(C);
});

/* ───────── 줄여 보내기와 보관 ───────── */

test('글은 줄여 보내고 영상과 알림은 그대로 보낸다. 이름에 지문이 있는 파일만 오래 보관하게 한다', async () => {
  const DIST = path.join(import.meta.dirname, '../build');
  if (!fs.existsSync(path.join(DIST, 'index.html'))) execFileSync(process.execPath, [path.join(import.meta.dirname, '../node_modules/vite/bin/vite.js'), 'build', '--logLevel', 'warn'], {cwd: path.join(import.meta.dirname, '..')});
  const server = serve({serverOptions: SERVER, fetch: app.fetch, hostname: '127.0.0.1', port: 0}), id = await made('b'), http = await import('node:http');
  if (!server.listening) await new Promise((ok) => server.once('listening', ok));
  const port = (server.address() as {port: number}).port;
  /** fetch는 받은 것을 스스로 풀어 버려, 머리말을 그대로 보려면 직접 부른다 */
  const get = (at: string, who = 'b', more = {}) => new Promise<{status: number; headers: import('node:http').IncomingHttpHeaders; body: Buffer}>((ok, no) => http.get({host: '127.0.0.1', port, path: at, headers: {host: HOST, cookie: `who=${who}`, 'accept-encoding': 'gzip, br', ...more}}, (res) => { const all: Buffer[] = []; if (res.headers['content-type']?.startsWith('text/event-stream')) { ok({status: res.statusCode!, headers: res.headers, body: Buffer.alloc(0)}); res.destroy(); return; } res.on('data', (b) => all.push(b)).on('end', () => ok({status: res.statusCode!, headers: res.headers, body: Buffer.concat(all)})); }).on('error', no));
  const unpack = ({headers, body}: {headers: {'content-encoding'?: string}; body: Buffer}) => (headers['content-encoding'] === 'br' ? brotliDecompressSync(body) : gunzipSync(body)).toString('utf8');
  try {
    const assets = fs.readdirSync(path.join(DIST, 'assets')), js = assets.filter((f) => f.endsWith('.js')).sort((a, b) => fs.statSync(path.join(DIST, 'assets', b)).size - fs.statSync(path.join(DIST, 'assets', a)).size)[0]!, font = assets.find((f) => f.endsWith('.woff2'))!;
    const code = await get(`/assets/${js}`);
    assert.ok(code.headers['content-encoding'], '프로그램을 줄여 보낸다');
    assert.equal(unpack(code), fs.readFileSync(path.join(DIST, 'assets', js), 'utf8'));
    for (const name of [js, font]) assert.equal((await get(`/assets/${name}`)).headers['cache-control'], 'public, max-age=31536000, immutable');
    assert.equal((await get(`/assets/${font}`)).headers['content-encoding'], undefined, '글꼴은 이미 줄어 있다');
    // 개인 자료와 첫 화면, 없는 파일에는 함께 쓰는 보관을 허락하지 않는다
    const P = `/api/projects/${EXAMPLE_ID}`, film = `/api/media/${EXAMPLE_ID}/film/mp4`, data = await get(P), personal = await get(`/api/projects/${id}`);
    assert.ok(data.headers['content-encoding'] && data.body.length < unpack(data).length / 4, `${data.body.length}바이트로 줄었다`);
    assert.equal(JSON.parse(unpack(data)).project.title, '우주로 간 샌드위치');
    for (const [name, r] of Object.entries({data, personal, home: await get('/api/home'), page: await get('/'), deep: await get(`/p/${id}/script`), gone: await get('/assets/gone-12345678.js'), film: await get(film), event: await get('/api/events')})) { assert.ok(!/public|immutable/.test(r.headers['cache-control'] ?? ''), `${name}: ${r.headers['cache-control']}`); assert.ok(/no-store|no-cache|private/.test(r.headers['cache-control'] ?? ''), `${name}: ${r.headers['cache-control']}`); }
    assert.equal((await get(film)).headers['content-encoding'], undefined);
    const part = await get(film, 'b', {range: 'bytes=0-99'});
    assert.deepEqual([part.status, part.body.length, part.headers['content-encoding']], [206, 100, undefined]);
    assert.equal((await get('/api/events')).headers['content-encoding'], undefined, '알림은 모으지 않고 바로 보낸다');
    // 누구의 것인지 표시가 사람마다 다르고 번호는 드러나지 않는다
    const [b, c] = [(await get('/api/home', 'b')).headers['x-who'], (await get('/api/home', 'c')).headers['x-who']];
    assert.ok(b && c && b !== c && !String(b).includes(B.id));
  } finally { server.close(); (server as import('node:http').Server).closeAllConnections(); }
});
