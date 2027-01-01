import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {setTimeout as wait} from 'node:timers/promises';
import {after, afterEach, before, test, type TestContext} from 'node:test';

/**
 * 여럿을 한꺼번에 시켜 한도를 넘기거나, 지우고 치우는 일이 하던 일과 겹칠 때 (docs/36 4-5, 4-6).
 * 누구인지만 가짜 로그인이 정하고 나머지는 모두 진짜다. 겹치는 때를 만들려고 파일 복사를 붙들어 둔다.
 */
const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'studio-test-')), DATA = path.join(dir, 'data');
Object.assign(process.env, {SERVER_MODE: '1', DATA_DIR: DATA, TEMP: dir, TMP: dir, CLAUDE_BIN: path.join(import.meta.dirname, 'fake-claude.ts')});
delete process.env.ENV_FILE;
const {accountOf, inAccount, OWNER} = await import('../src/server/account.ts'), {createApp} = await import('../src/server/app.ts'), files = await import('../src/server/files.ts'), jobs = await import('../src/server/jobs.ts'), {disk, MEMBER} = await import('../src/server/limits.ts');
const {dropOld, tidy} = await import('../src/server/tidy.ts'), {record, countToday} = await import('../src/server/usage.ts'), {gatherTo} = await import('../src/server/backup.ts');
type Account = ReturnType<typeof accountOf>;
type Runner = import('../src/server/jobs.ts').Runner;

const HOST = 'studio.example', PORT = 24450, A = accountOf('aaaaaaaaaaaaaaaa'), B = accountOf('bbbbbbbbbbbbbbbb'), people = new Map([['a', A], ['b', B], ['owner', OWNER]]), dropped: string[] = [];
const login = {who: async (c: any) => { const name = /who=(\w+)/.exec(c.req.header('cookie') ?? '')?.[1] ?? '', account = people.get(name); return account ? {id: name, born: 0, until: Infinity, account} : null; }, alive: () => true, drop: (id: string) => { dropped.push(id); }} as unknown as import('../src/server/login.ts').Login;
let open = Promise.withResolvers<void>();
const hold: Runner = (work) => new Promise<void>((go, stop) => { void open.promise.then(go); work.signal.addEventListener('abort', () => stop(work.signal.reason as Error), {once: true}); });
const app = createApp({ports: [PORT], site: {url: new URL(`https://${HOST}`), port: PORT, login}, jobs: {research: hold}});
before(() => tidy());
const DIRS = {recursive: true, force: true, maxRetries: 10, retryDelay: 100} as const;
afterEach(() => { for (const who of [A, B]) fs.rmSync(who.dir, DIRS); for (const name of ['projects', 'trash']) fs.rmSync(path.join(DATA, name), DIRS); });
after(() => fs.rmSync(dir, DIRS));

type Ask = {method?: string; body?: unknown; raw?: BodyInit; size?: number};
const ask = async (who: string, at: string, {method = 'GET', body, raw, size}: Ask = {}) => app.fetch(new Request(`http://${HOST}/api${at}`, {
  method, body: raw ?? (body === undefined ? undefined : JSON.stringify(body)), ...(raw !== undefined && {duplex: 'half'}),
  headers: {host: HOST, cookie: `who=${who}`, ...(size !== undefined && {'content-length': String(size)}), ...(body !== undefined && {'content-type': 'application/json'}), ...(method !== 'GET' && {'x-app': '1', origin: `https://${HOST}`})},
} as RequestInit));
/** 답의 상태와 오류의 이름 */
const say = async (going: Promise<Response>) => { const res = await going, text = await res.text(); return res.status === 200 ? 'ok' : `${res.status} ${JSON.parse(text).error.code}`; };
const post = (who: string, at: string, body?: unknown) => ask(who, at, {method: 'POST', body}), made = async (going: Promise<Response>) => ((await (await going).json()) as {id: string}).id;
const until = async (ready: () => unknown, what: string) => { for (const end = Date.now() + 15_000; !(await ready()); await wait(5)) assert.ok(Date.now() < end, `기다렸지만 되지 않았다: ${what}`); };
const MB = 1024 * 1024, home = (who: Account, id: string) => path.join(who.dir, 'projects', id), count = (who: Account) => inAccount(who, () => files.listProjects().length);
const fill = (who: Account, id: string, size: number, name = 'assets/큰파일.bin') => { const file = path.join(home(who, id), name); fs.mkdirSync(path.dirname(file), {recursive: true}); fs.closeSync(fs.openSync(file, 'w')); fs.truncateSync(file, size); };
const start = (who: string) => made(post(who, '/projects', {topic: '시험 영상', format: 'long'}));
function stops(t: TestContext, name: 'copyFile' | 'cp') {
  const end = Promise.withResolvers<void>(), real = fs.promises[name] as (...all: any[]) => Promise<void>;
  let here = false;
  t.mock.method(fs.promises, name, async (...all: any[]) => { here = true; await end.promise; return real(...all); });
  return {here: () => here, go: end.resolve};
}
/** 예시를 베낀 영상에서 쇼츠를 만드는 요청 */
async function shortsOf(who: string, id: string) {
  const {view, script: {lines}} = (await (await ask(who, `/projects/${id}`)).json()) as any;
  return {from: lines[0].id, to: lines[5].id, seen: view.prints.lines, title: null, question: null, first: null, last: null};
}

/* ───────── 영상의 수 ───────── */

test('예시 복사를 한꺼번에 열 번 눌러도 세 편까지만 생긴다. 끝나면 잡아 둔 자리가 풀린다', async () => {
  const all = await Promise.all(Array.from({length: 10}, () => say(post('a', '/example'))));
  assert.deepEqual([count(A), all.filter((x) => x === 'ok').length, all.filter((x) => x === '409 limit').length], [MEMBER.videos, MEMBER.videos, 10 - MEMBER.videos], all.join(', '));
  const [id] = inAccount(A, () => files.listProjects());
  await post('a', `/projects/${id}/trash`);
  await ask('a', '/trash', {method: 'DELETE'});
  assert.equal(await say(post('a', '/example')), 'ok');
});

test('내 영상 복사를 한꺼번에 열 번 눌러도 세 편을 넘지 않는다', async () => {
  const id = await start('a');
  await Promise.all(Array.from({length: 10}, () => say(post('a', `/projects/${id}/copy`))));
  assert.ok(count(A) <= MEMBER.videos, `${count(A)}편`);
  while (count(A) < MEMBER.videos) assert.equal(await say(post('a', `/projects/${id}/copy`)), 'ok');
  assert.equal(await say(post('a', `/projects/${id}/copy`)), '409 limit');
});

test('만드는 중인 것도 센다: 복사와 쇼츠가 끝나기 전에는 마지막 자리를 또 쓰지 못한다. 실패하면 자리가 풀린다', async (t) => {
  const id = await made(post('a', '/example')), body = await shortsOf('a', id);
  await start('a');
  for (const [name, work] of [['cp', () => post('a', `/projects/${id}/copy`)], ['copyFile', () => post('a', `/projects/${id}/shorts`, body)]] as const) {
    const {here, go} = stops(t, name), going = say(work());
    await until(here, name);
    assert.equal(await say(post('a', '/projects', {topic: '또', format: 'long'})), '409 limit', `${name} 도중`);
    assert.equal(await say(post('b', '/projects', {topic: '남의 것', format: 'long'})), 'ok');
    go();
    assert.equal(await going, 'ok');
    t.mock.restoreAll();
    const last = inAccount(A, () => files.listProjects()).filter((x) => x !== id).at(-1)!;
    await post('a', `/projects/${last}/trash`);
    await ask('a', '/trash', {method: 'DELETE'});
  }
  assert.equal(count(A), 2);
  t.mock.method(console, 'error', () => {});
  t.mock.method(fs.promises, 'cp', async () => { throw new Error('복사 실패'); });
  for (let i = 0; i < 3; i++) assert.equal(await say(post('a', `/projects/${id}/copy`)), '500 broken');
  t.mock.restoreAll();
  assert.equal(await say(post('a', `/projects/${id}/copy`)), 'ok');
});

/* ───────── 용량 ───────── */

test('복사본의 크기까지 더해 용량을 넘으면 복사하지 않는다. 완성 영상은 세지 않는다', async () => {
  const id = await start('a');
  fill(A, id, 60 * MB);
  assert.equal(await say(post('a', `/projects/${id}/copy`)), '409 limit');
  assert.equal(count(A), 1);
  fill(A, id, 40 * MB);
  fill(A, id, 30 * MB, 'render/film.mp4');
  assert.equal(await say(post('a', `/projects/${id}/copy`)), 'ok');
  assert.equal(await say(post('a', `/projects/${id}/copy`)), '409 limit', '120MB가 된다');
  fill(A, id, 60 * MB - 100 * 1024);
  assert.equal(await say(post('a', '/example')), '409 limit', '예시의 자료도 센다');
});

test('복사하는 동안 그만큼 자리를 잡아 두고, 한꺼번에 시키면 들어가는 만큼만 받는다', async (t) => {
  const id = await start('a'), other = await start('a');
  fill(A, id, 30 * MB);
  const {here, go} = stops(t, 'cp'), going = say(post('a', `/projects/${id}/copy`));
  await until(here, '복사');
  const up = (size: number) => say(ask('a', `/projects/${other}/files?name=a.jpg&allowed=1`, {method: 'PUT', raw: new Uint8Array(size), size}));
  assert.equal(await up(45 * MB), '409 limit');
  assert.equal(await up(1000), '415 bad_file', '자리가 남으면 크기로는 막지 않는다');
  go();
  assert.equal(await going, 'ok');
  // 저마다 20MB인 둘을 함께 올린다. 지금 60MB라 둘 다 들어간다. 30MB씩이면 먼저 온 것만 들어간다
  assert.deepEqual(await Promise.all([up(18 * MB), up(18 * MB)]), ['415 bad_file', '415 bad_file']);
  assert.deepEqual((await Promise.all([up(30 * MB), up(30 * MB)])).sort(), ['409 limit', '415 bad_file']);
});

test('쇼츠로 옮길 파일의 크기도 잰다', async () => {
  const id = await made(post('a', '/example')), body = await shortsOf('a', id), {media} = inAccount(A, () => files.readPart(id, 'media')), {scenes} = inAccount(A, () => files.readPart(id, 'scenes'));
  const first = media.find((m) => m.id === scenes[0]!.pick)!, file = path.join(home(A, id), 'assets', first.file!);
  fs.truncateSync(file, 60 * MB);
  assert.equal(await say(post('a', `/projects/${id}/shorts`, body)), '409 limit');
  assert.equal(count(A), 1);
  assert.deepEqual(fs.existsSync(files.TEMP) ? fs.readdirSync(files.TEMP) : [], []);
});

test('디스크의 빈 공간은 완성 영상까지 더한 크기로 본다. 운영자도 본다', async (t) => {
  const id = await start('owner');
  fill(OWNER, id, MB);
  fill(OWNER, id, 50 * MB, 'render/film.mp4');
  t.mock.property(disk, 'free', () => disk.spare + 20 * MB);
  assert.equal(await say(post('owner', `/projects/${id}/copy`)), '409 limit');
  fill(OWNER, id, 10 * MB, 'render/film.mp4');
  assert.equal(await say(post('owner', `/projects/${id}/copy`)), 'ok');
});

test('올린 영상을 분석하기 전에도 디스크의 빈 공간을 본다. 회원의 용량에는 넣지 않는다', async (t) => {
  let read = false;
  const video = (who: string, size: number) => say(ask(who, '/templates/video?allowed=1', {method: 'PUT', size, raw: new ReadableStream({pull(c) { read = true; c.enqueue(new Uint8Array(100)); c.close(); }}, {highWaterMark: 0})}));
  t.mock.property(disk, 'free', () => disk.spare + 20 * MB);
  for (const who of ['owner', 'a']) assert.deepEqual([await video(who, 30 * MB), read], ['409 limit', false], who);
  assert.equal(await video('owner', 10 * MB), '415 bad_file');
  const id = await start('a');
  fill(A, id, MEMBER.bytes);
  assert.equal(await video('a', 10 * MB), '415 bad_file');
});

/* ───────── 횟수 ───────── */

test('차례를 기다리는 사이에 하루 횟수를 다 쓰면, 차례가 와도 시작하지 않는다', async () => {
  const mine = await start('a'), other = await start('b'), run: Runner = (work) => jobs.heavyPart(work, 'render', () => hold(work)), job = (who: Account, id: string) => inAccount(who, () => files.readJob(id));
  open = Promise.withResolvers();
  inAccount(B, () => jobs.startJob(other, 'render', run));
  const one = () => inAccount(A, () => record({project: mine, tool: 'server', task: 'dub', role: null, ok: true, count: 1}));
  for (let i = 1; i < MEMBER.turns; i++) one();
  inAccount(A, () => jobs.startJob(mine, 'render', run));
  await until(() => job(A, mine)?.ahead === 1, 'A가 기다리기');
  one();
  open.resolve();
  await until(() => job(A, mine)?.state !== 'running', 'A가 끝나기');
  assert.deepEqual([job(A, mine)!.state, job(A, mine)!.error?.code, job(A, mine)!.ahead, inAccount(A, () => countToday('server'))], ['failed', 'limit', null, MEMBER.turns]);
});

/* ───────── 지우기와 겹칠 때 ───────── */

test('ZIP을 받는 중에 계정을 삭제하면 모으기가 끝나기를 기다리고, 지운 폴더가 다시 생기지 않는다', async (t) => {
  const id = await made(post('a', '/example')), {here, go} = stops(t, 'copyFile'), zip = ask('a', `/media/${id}/keep.zip`).then((r) => r.body!.cancel());
  await until(here, '모으기');
  let gone = false;
  const removing = say(ask('a', '/account?sure=1', {method: 'DELETE'})).finally(() => { gone = true; });
  await wait(300);
  const early = gone;
  go();
  await zip.catch(() => {});
  // 윈도에서는 보내려고 연 파일이 닫히기 전이면 폴더를 옮기지 못해 "다시 시도"로 답한다. 기다렸는지와 폴더가 다시 생기지 않는지를 본다
  let end = await removing;
  for (let i = 0; i < 3 && end === '409 busy'; i++) end = await say(ask('a', '/account?sure=1', {method: 'DELETE'}));
  assert.equal(end, 'ok');
  await wait(50);
  assert.deepEqual([early, fs.existsSync(A.dir), dropped.splice(0)], [false, false, [A.id]], fs.existsSync(A.dir) ? fs.readdirSync(A.dir, {recursive: true}).join(', ') : '');
});

test('오래된 완성 영상을 치울 때 작업이 도는 영상은 건너뛰고, 끝난 뒤에 치운다', async () => {
  const id = await start('a'), old = new Date(Date.now() - 31 * 86_400_000), film = path.join(home(A, id), 'render/film.mp4');
  fill(A, id, 10, 'render/film.mp4');
  fs.utimesSync(film, old, old);
  open = Promise.withResolvers();
  assert.equal((await post('a', `/projects/${id}/job`, {kind: 'research'})).status, 202);
  await dropOld();
  assert.ok(fs.existsSync(film), '도는 동안');
  open.resolve();
  await until(() => inAccount(A, () => files.readJob(id))?.state === 'done', '작업이 끝나기');
  await inAccount(A, () => jobs.whileWriting(id, () => dropOld()));
  assert.ok(fs.existsSync(film), '파일을 쓰는 동안');
  await dropOld();
  assert.ok(!fs.existsSync(path.dirname(film)));
});

test('이 PC의 휴지통에 오래 둔 영상을 서버로 옮겨도 바로 지우지 않고, 서버에서 처음 본 때부터 30일을 센다', async () => {
  const pc = path.join(dir, 'pc'), id = '20261001-oldd', to = path.join(dir, '옮길 것');
  fs.mkdirSync(path.join(pc, 'trash', id), {recursive: true});
  fs.writeFileSync(path.join(pc, 'trash', id, 'project.json'), '{}');
  fs.writeFileSync(path.join(pc, 'trash', `${id}.json`), JSON.stringify({at: new Date(Date.now() - 60 * 86_400_000).toISOString()}));
  await gatherTo(to, pc);
  assert.ok(fs.existsSync(path.join(to, 'trash', id, 'project.json')), '휴지통의 영상도 옮긴다');
  fs.cpSync(to, DATA, {recursive: true});
  const has = () => fs.existsSync(path.join(DATA, 'trash', id));
  await dropOld();
  assert.ok(has(), '처음 켰을 때');
  await dropOld(Date.now() + 29 * 86_400_000);
  assert.ok(has());
  await dropOld(Date.now() + 31 * 86_400_000);
  assert.ok(!has());
});
