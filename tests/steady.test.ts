import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {after, before, test} from 'node:test';
import {setTimeout as wait} from 'node:timers/promises';
import type {FilmFile} from '../src/schema.ts';

/** 오래 켜 둔 서버가 막히거나 쓰던 것을 지우지 않는지 본다: 줄에서 기다린 뒤 음성 일꾼 내리기, 그만둔 뒤 다시 시키기, 보내는 중인 사본, 매일 하는 청소, 완성 영상을 바꾸다 꺼진 때 */
const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'studio-test-')), DATA = path.join(dir, 'data'), WORK = path.join(dir, 'work');
Object.assign(process.env, {SERVER_MODE: '1', DATA_DIR: DATA, SCRATCH_DIR: WORK, TEMP: dir, TMP: dir});
delete process.env.FILM_BY;
fs.mkdirSync(DATA, {recursive: true});
const {accountOf, inAccount, OWNER} = await import('../src/server/account.ts'), {createApp} = await import('../src/server/app.ts'), {copyExample, openExample} = await import('../src/server/example.ts'), {projectDir, readFilm, readJob} = await import('../src/server/files.ts'), {runFilm} = await import('../src/server/film.ts');
const heavy = await import('../src/server/heavy.ts'), jobs = await import('../src/server/jobs.ts'), reader = await import('../src/server/reader.ts'), scratch = await import('../src/server/scratch.ts'), {dropOld, tidy} = await import('../src/server/tidy.ts');

const HOST = 'studio.example', PORT = 24467, A = accountOf('aaaaaaaaaaaaaaaa'), B = accountOf('bbbbbbbbbbbbbbbb'), day = 86_400_000;
const login = {who: async () => ({id: 'a', born: 0, until: Infinity, account: A}), alive: () => true} as unknown as import('../src/server/login.ts').Login;
const app = createApp({ports: [PORT], site: {url: new URL(`https://${HOST}`), port: PORT, login}});
const until = async (ready: () => unknown, what: string) => { for (const end = Date.now() + 60_000; !(await ready()); await wait(20)) assert.ok(Date.now() < end, `기다렸지만 되지 않았다: ${what}`); };
let p = '';
before(async () => { openExample(); ({id: p} = await inAccount(A, copyExample)); });
after(async () => { await inAccount(A, () => jobs.stopJob(p)); await reader.closeReader(); await wait(50); fs.rmSync(dir, {recursive: true, force: true, maxRetries: 5}); });
const ask = (text: string) => reader.hear({text, config: {}, how: {sid: 0, speed: 1, numSteps: 8, extra: {lang: 'ko'}}});

test('영상 만들기는 줄에서 기다리는 사이에 앞사람이 올린 음성 모델도 내리고 소리를 섞는다', async () => {
  Object.assign(reader.limits, {file: path.join(import.meta.dirname, 'fake-reader.ts'), idle: 600, free: () => 2 ** 32});
  const end = Promise.withResolvers<void>(), other = inAccount(B, () => heavy.inHeavy(async () => { await end.promise; await ask('앞사람'); }));
  inAccount(A, () => jobs.startJob(p, 'render', runFilm({origin: `http://127.0.0.1:${PORT}`}), {}));
  await until(() => inAccount(A, () => readJob(p))?.ahead === 1, '줄에 선다');
  end.resolve();
  await other;
  assert.equal(reader.isReading(), true);
  await until(() => fs.existsSync(path.join(WORK, A.id, p, 'narration.wav')), '소리를 섞는다');
  assert.equal(reader.isReading(), false, '내리지 않고 섞었다');
  await inAccount(A, () => jobs.stopJob(p));
});

test('그만둔 무거운 일이 아직 끝나지 않았을 때 다시 시키면 거절하지 않고 그 끝을 기다린다. 그만두지 않은 것은 거절한다', async () => {
  const stop = new AbortController(), end = Promise.withResolvers<void>(), done: string[] = [];
  const first = inAccount(A, () => heavy.inHeavy(async () => { await end.promise; done.push('앞'); }, {signal: stop.signal, once: true}));
  const again = () => inAccount(A, async () => { await heavy.heavyGuard()(); return heavy.inHeavy(async () => { done.push('뒤'); }, {once: true}); });
  await assert.rejects(again(), /앞서 시작한 작업이 진행 중입니다/);
  // 취소가 다시 시킨 것보다 늦게 닿는다
  const second = again();
  second.catch(() => {});
  await wait(100);
  stop.abort();
  await wait(100);
  // 줄에 하나 서 있으면 또 시킨 것은 거절한다
  await assert.rejects(again(), /앞서 시작한 작업이 진행 중입니다/);
  end.resolve();
  await Promise.all([first, second]);
  assert.deepEqual(done, ['앞', '뒤']);
});

test('ZIP을 보내는 동안에는 오래된 사본도 지우지 않고, 다 보내거나 끊기면 지운다', async () => {
  const at = path.join(WORK, A.id, p), age = () => { const old = new Date(Date.now() - 9 * day), walk = (d: string) => { for (const f of fs.readdirSync(d, {withFileTypes: true})) if (f.isDirectory()) walk(path.join(d, f.name)); else fs.utimesSync(path.join(d, f.name), old, old); fs.utimesSync(d, old, old); }; walk(at); };
  const get = (method = 'GET') => app.fetch(new Request(`http://${HOST}/api/media/${p}/keep.zip`, {method, headers: {host: HOST}}));
  for (const way of ['끝까지', '끊기']) {
    const res = await get();
    assert.equal(res.status, 200);
    const body = res.body!.getReader();
    await body.read();
    age();
    await dropOld();
    assert.ok(fs.existsSync(path.join(at, '완성본')), `보내는 중이다: ${way}`);
    if (way === '끊기') await body.cancel();
    else { let size = 0; for (let x = await body.read(); !x.done; x = await body.read()) size += x.value.length; assert.ok(size > 1e6); }
    await wait(50);
    await dropOld();
    assert.equal(fs.existsSync(at), false, `다 보냈다: ${way}`);
  }
  await get('HEAD');
  await wait(50);
  assert.equal(inAccount(A, () => jobs.isBusy(p)), false);
});

test('임시 폴더에 파일이 섞여 있거나 청소 하나가 실패해도 나머지 청소는 한다', async (t) => {
  const put = (who: typeof A, project: string) => { const at = path.join(WORK, who.id, project), old = new Date(Date.now() - 9 * day); fs.mkdirSync(at, {recursive: true}); fs.utimesSync(at, old, old); return at; };
  const a = put(OWNER, 'x1');
  fs.writeFileSync(path.join(WORK, OWNER.id, 'stray.txt'), '');
  fs.writeFileSync(path.join(WORK, B.id), '');
  scratch.sweepScratch(() => false);
  assert.equal(fs.existsSync(a), false);
  // 임시 디스크를 통째로 읽지 못해도 회원의 휴지통은 비운다
  const gone = path.join(A.dir, 'trash', '20270101-gone'), old = new Date(Date.now() - 40 * day).toISOString(), real = fs.readdirSync;
  fs.cpSync(inAccount(A, () => projectDir(p)), gone, {recursive: true});
  fs.writeFileSync(`${gone}.json`, JSON.stringify({at: old}));
  t.mock.method(console, 'error', () => {});
  t.mock.method(fs, 'existsSync', ((real) => (at: string) => { if (at === WORK) throw new Error('디스크'); return real(at); })(fs.existsSync));
  await dropOld();
  t.mock.restoreAll();
  assert.ok(!real(path.join(A.dir, 'trash')).includes('20270101-gone'));
});

test('완성 영상을 바꾸다 어디에서 꺼져도, 다시 켜면 있는 영상 파일에 맞는 기록이 보인다', async (t) => {
  const {replaceFilm} = await import('../src/server/swap.ts').catch(() => import('../src/server/film.ts') as never) as typeof import('../src/server/swap.ts');
  const at = path.join(inAccount(A, () => projectDir(p)), 'render'), file = (name: string) => path.join(at, name), was = inAccount(A, () => readFilm(p))!, old = fs.readFileSync(file('film.mp4')), base = {...was, size: old.length} as FilmFile, film = {...base, made: '2027-01-02T00:00:00.000Z', size: old.length + 3};
  const real = fs.renameSync, seen: string[] = [];
  for (let stop = 1; stop < 20; stop++) {
    for (const name of fs.readdirSync(at)) if (/^(next|old|new)\./.test(name)) fs.rmSync(file(name));
    fs.writeFileSync(file('film.mp4'), old); fs.writeFileSync(file('film.srt'), '앞'); fs.writeFileSync(file('film.json'), JSON.stringify(base)); fs.writeFileSync(file('new.mp4'), Buffer.concat([old, Buffer.from('new')]));
    let n = 0;
    // stop번째로 이름을 바꾼 바로 뒤에 꺼진다. 그 뒤로는 아무것도 하지 못한다
    const mock = t.mock.method(fs, 'renameSync', ((a: string, b: string) => { if (n >= stop) throw Object.assign(new Error('꺼짐'), {code: 'EIO'}); real(a, b); n++; }) as never), rm = t.mock.method(fs, 'rmSync', ((r) => (x: string, o: object) => { if (n < stop) r(x, o); })(fs.rmSync) as never);
    let done = true;
    try { replaceFilm(at, file('new.mp4'), '뒤', film); } catch { done = false; }
    mock.mock.restore(); rm.mock.restore();
    t.mock.method(console, 'error', () => {});
    tidy();
    const now = inAccount(A, () => readFilm(p)), srt = fs.readFileSync(file('film.srt'), 'utf8'), size = fs.statSync(file('film.mp4')).size;
    assert.ok(now, `${stop}번째 뒤에 꺼지면 만든 적 없음으로 보인다`);
    assert.deepEqual([now.size, srt], [size, size === film.size ? '뒤' : '앞'], `${stop}번째`);
    seen.push(size === film.size ? '뒤' : '앞');
    if (done) break;
  }
  assert.ok(seen.includes('앞') && seen.at(-1) === '뒤', seen.join());
});
