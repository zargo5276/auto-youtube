import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {after, before, beforeEach, test} from 'node:test';
import {setTimeout as wait} from 'node:timers/promises';

/** 서버 모드에서 접속한 브라우저가 영상을 그릴 때 서버가 지키는 것 (visitor.ts, rooms.ts). 브라우저 대신 시험이 연락하고 구간을 보낸다. 진짜 브라우저로는 render-visitor.ts가 본다 */
const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'studio-test-')), DATA = path.join(dir, 'data');
Object.assign(process.env, {SERVER_MODE: '1', DATA_DIR: DATA, TEMP: dir, TMP: dir, CLAUDE_BIN: path.join(import.meta.dirname, 'fake-claude.ts')});
delete process.env.ENV_FILE;
delete process.env.FILM_BY;
const {accountOf, BY_VISITOR, OWNER} = await import('../src/server/account.ts'), {createApp} = await import('../src/server/app.ts'), {closeSeat, drawByVisitor, openSeat, patience} = await import('../src/server/visitor.ts'), {ff} = await import('../src/server/ffmpeg.ts'), {CHUNK} = await import('../src/server/rooms.ts'), {disk, dropOldFilms, holdDisk} = await import('../src/server/limits.ts'), {isHeavyBusy} = await import('../src/server/heavy.ts'), {inAccount} = await import('../src/server/account.ts');
type Runner = import('../src/server/jobs.ts').Runner;

const HOST = 'studio.example', PORT = 24451, A = accountOf('aaaaaaaaaaaaaaaa'), B = accountOf('bbbbbbbbbbbbbbbb'), people = new Map([['a', A], ['b', B], ['owner', OWNER]]);
const login = {who: async (c: any) => { const account = people.get(/who=(\w+)/.exec(c.req.header('cookie') ?? '')?.[1] ?? ''); return account ? {id: account.id, born: 0, until: Infinity, account} : null; }, alive: () => true, drop: () => {}} as unknown as import('../src/server/login.ts').Login;
/** 1초짜리 구간 둘을 그리는 영상 */
const PARTS = [{first: 0, last: 29}, {first: 30, last: 59}], /** 두 구간에 걸친 장면 하나 */ scene = {id: 's', from: 0, frames: 60, said: {from: 0, frames: 60}, text: '가나다라마', caption: {text: null}}, props = {orientation: 'landscape', timeline: {frames: 60, scenes: [scene]}} as unknown as Parameters<typeof drawByVisitor>[1], fileOf = (work: {project: string}, i: number) => path.join(A.dir, 'projects', work.project, 'render', `${i}.mp4`);
let frames: number[] = [];
const render: Runner = async (work) => {
  openSeat(work.project);
  try {
    for (const [i, part] of PARTS.entries()) {
      const out = fileOf(work, i);
      fs.mkdirSync(path.dirname(out), {recursive: true});
      if (!fs.existsSync(out)) await drawByVisitor(work.project, props, part, out, work.signal, (n) => frames.push(n));
    }
  } finally { closeSeat(work.project); }
};
const app = createApp({ports: [PORT], site: {url: new URL(`https://${HOST}`), port: PORT, login}, jobs: {render: async (work) => { await render(work); }}});
const ask = async (who: string | null, at: string, {method = 'GET', body, raw}: {method?: string; body?: unknown; raw?: Uint8Array} = {}) => app.fetch(new Request(`http://${HOST}${at}`, {method, body: (raw ?? (body === undefined ? undefined : JSON.stringify(body))) as BodyInit | undefined, headers: {host: HOST, ...(who && {cookie: `who=${who}`}), ...(raw && {'content-length': String(raw.byteLength)}), ...(body !== undefined && {'content-type': 'application/json'}), ...(method !== 'GET' && {'x-app': '1', origin: `https://${HOST}`})}}));
const json = async (res: Response) => (await res.json()) as any;
/** 만들 수 있는지 보는 것(assertCanFilm)은 여기서 시험하지 않는다. 시작은 일을 직접 시킨다 */
const {startJob, stopJob} = await import('../src/server/jobs.ts');
const start = (p: string) => inAccount(A, () => startJob(p, 'render', render, {}));
const jobOf = async (p: string) => (await json(await ask('a', `/api/projects/${p}`))).job;
const until = async <T>(ready: () => Promise<T> | T, what: string): Promise<T> => { for (const end = Date.now() + 10_000; ; await wait(20)) { const got = await ready(); if (got) return got; assert.ok(Date.now() < end, `기다렸지만 되지 않았다: ${what}`); } };
const beat = async (p: string, tab: string, more: object = {}, who = 'a') => ask(who, `/api/projects/${p}/draw`, {method: 'POST', body: {tab, key: null, frame: 0, hidden: false, failed: null, take: false, ...more}});
const keyOf = (p: string, tab: string, not: string | null = null, more: object = {}) => until(async () => { const got = await json(await beat(p, tab, more)); return (got.key !== not && got.key) as string; }, '구간의 암호');
const put = (key: string, at: number | string, raw: Uint8Array, who = 'a') => ask(who, `/api/render/${key}?at=${at}`, {method: 'PUT', raw});
const done = (key: string, body: unknown = {layout: [], captions: []}, who = 'a') => ask(who, `/api/render/${key}/done`, {method: 'POST', body});
let good: Buffer, /** 리눅스의 Chrome이 만든 것처럼 밝기를 0~255로 적은 것 */ wide: Buffer, small: Buffer, short: Buffer, p = '';
const first = {...patience};
const SAMPLE = ['-i', path.join(import.meta.dirname, '../src/web/sample/clip-launch.mp4'), '-an', '-r', '30'];
const clip = async (name: string, args: string[], color = 'yuv420p') => { const out = path.join(dir, name); await ff('ffmpeg', ['-y', '-v', 'error', ...args, '-c:v', 'libx264', '-pix_fmt', color, '-preset', 'ultrafast', '-movflags', '+faststart', out]); return fs.readFileSync(out); };

before(async () => {
  fs.mkdirSync(DATA, {recursive: true});
  good = await clip('good.mp4', [...SAMPLE, '-vf', 'scale=1920:1080', '-frames:v', '30']);
  wide = await clip('wide.mp4', [...SAMPLE, '-vf', 'scale=1920:1080:out_range=pc', '-frames:v', '30'], 'yuvj420p');
  small = await clip('small.mp4', [...SAMPLE, '-vf', 'scale=1280:720', '-frames:v', '30']);
  short = await clip('short.mp4', [...SAMPLE, '-vf', 'scale=1920:1080', '-frames:v', '29']);
});
beforeEach(async () => {
  Object.assign(patience, first); frames = [];
  if (p) { await inAccount(A, () => stopJob(p)).catch(() => {}); await ask('a', `/api/projects/${p}/trash`, {method: 'POST'}); await ask('a', '/api/trash', {method: 'DELETE'}); }
  const res = await ask('a', '/api/projects', {method: 'POST', body: {topic: '그리기', format: 'long'}});
  p = (await json(res)).id;
  assert.ok(p, String(res.status));
});
after(async () => { await inAccount(A, () => stopJob(p)).catch(() => {}); fs.rmSync(dir, {recursive: true, force: true, maxRetries: 5}); });

test('서버 모드의 기본은 접속한 브라우저이고, 그리는 화면은 로그인한 사람의 이 사이트 안에서만 열린다', async () => {
  assert.equal(BY_VISITOR, true);
  assert.match(await (await ask('a', '/')).text(), /<meta name="film" content="browser">/);
  assert.equal((await ask(null, '/render.html')).status, 404);
  const res = await ask('a', '/render.html');
  assert.equal(res.status, 200);
  assert.match(res.headers.get('content-security-policy')!, /frame-ancestors 'self'/);
  assert.match((await ask('a', '/')).headers.get('content-security-policy')!, /frame-ancestors 'none'/);
});

test('구간을 차례로 받아 확인하고 끝낸다. 나눠 보낸 것과 머리 부분을 나중에 고친 것도 받는다. 그리는 동안 다른 사람을 막지 않는다', async () => {
  const tab = randomUUID();
  assert.deepEqual(await json(await beat(p, tab)), {state: 'none'});
  start(p);
  const key = await keyOf(p, tab), task = await json(await ask('a', `/api/render/${key}`));
  assert.deepEqual([task.first, task.last], [0, 29]);
  assert.equal(isHeavyBusy(), false);
  const half = good.length >> 1, head = Buffer.from(good.subarray(0, 64)); head.fill(0, 32);
  assert.equal((await put(key, 0, head)).status, 200);
  // 머리 자리를 비우고 건너뛴다
  assert.equal((await put(key, 200, good.subarray(200, half))).status, 200);
  assert.equal((await put(key, half, good.subarray(half))).status, 200);
  assert.equal((await put(key, 0, good.subarray(0, 200))).status, 200);
  await beat(p, tab, {key, frame: 12});
  assert.deepEqual(frames, [12]);
  const box = {role: 'caption', text: '가', lines: 1, size: 40, left: 0, top: 0, right: 9, bottom: 9}, line = {id: '1', scene: 's', lines: ['가'], from: 3, frames: 9};
  assert.equal((await done(key, {layout: [{frame: 7, texts: [box]}, {frame: 900, texts: []}], captions: [line, {...line, from: 800}]})).status, 200);
  const next = await keyOf(p, tab, key, {key});
  assert.ok(fs.readFileSync(fileOf({project: p}, 0)).equals(good));
  assert.deepEqual(JSON.parse(fs.readFileSync(`${fileOf({project: p}, 0)}.json`, 'utf8')), {layout: [{frame: 7, texts: [box]}], captions: [line]}, '이 구간 밖의 것은 버린다');
  // 지난 구간에는 더 쓰지 못한다
  assert.deepEqual([(await put(key, 0, good)).status, (await done(key)).status, (await ask('a', `/api/render/${key}`)).status], [404, 404, 404]);
  await put(next, 0, wide);
  assert.equal((await done(next)).status, 200, '리눅스에서 그린 구간도 받는다');
  assert.equal((await until(async () => { const j = await jobOf(p); return j.state !== 'running' && j; }, '끝')).state, 'done');
});

test('남의 영상과 남의 구간은 없는 주소다', async () => {
  const tab = randomUUID();
  start(p);
  const key = await keyOf(p, tab);
  const got = [await beat(p, randomUUID(), {take: true}, 'b'), await ask('b', `/api/projects/${p}/draw?tab=${tab}`, {method: 'DELETE'}), await ask('b', `/api/render/${key}`), await put(key, 0, good, 'b'), await done(key, {}, 'b'), await put(key, 0, good, 'owner')];
  assert.deepEqual(got.map((r) => r.status), [404, 404, 404, 404, 404, 404]);
  assert.equal((await ask(null, `/api/render/${key}`)).status, 401);
  assert.equal((await put(key, 0, good)).status, 200, '주인은 그대로 이어진다');
});

test('순서, 크기, 형식이 틀린 구간은 받지 않는다', async () => {
  const tab = randomUUID();
  start(p);
  const key = await keyOf(p, tab), status = async (at: number | string, raw: Uint8Array) => (await put(key, at, raw)).status;
  assert.equal(await status(0, Buffer.from('#EXTM3U file:///etc/passwd')), 415, 'mp4가 아니다');
  assert.equal(await status(5, good), 415, '처음부터 보내지 않았다');
  assert.deepEqual([await status(-1, good), await status('x', good)], [400, 400]);
  assert.equal(await status(0, good.subarray(0, 1000)), 200);
  assert.equal(await status(3 * 1024 ** 2, good.subarray(0, 1000)), 415, '멀리 건너뛰었다');
  assert.equal(await status(1000, Buffer.alloc(CHUNK + 1)), 413);
  let refused = 0;
  for (let at = 1000; at < 40 * 1024 ** 2 && !refused; at += CHUNK / 2) if ((await put(key, at, Buffer.alloc(CHUNK / 2))).status === 415) refused = at;
  assert.ok(refused > 0 && refused < 9 * 1024 ** 2, `1초짜리 구간이 끝없이 커지지 않는다 ${refused}`);
  assert.equal((await done(key, {layout: 'x', captions: []})).status, 400);
});

test('해상도나 장 수가 다르면 그 구간을 거절하고 작업을 끝낸다. 만든 파일로 남지 않는다', async () => {
  for (const wrong of [small, short, good.subarray(0, good.length >> 1)]) {
    const tab = randomUUID();
    start(p);
    const key = await keyOf(p, tab);
    await put(key, 0, wrong);
    assert.equal((await done(key)).status, 415);
    await until(async () => (await jobOf(p)).state === 'failed', '실패');
    assert.equal(fs.existsSync(fileOf({project: p}, 0)), false);
  }
});

test('같은 영상을 두 창에서 만들지 않는다. 이어받으면 앞의 창이 보낸 것은 버린다', async () => {
  const one = randomUUID(), two = randomUUID();
  start(p);
  const key = await keyOf(p, one);
  assert.deepEqual(await json(await beat(p, two)), {state: 'other'});
  assert.equal((await put(key, 0, good.subarray(0, 500))).status, 200);
  const taken = await json(await beat(p, two, {take: true}));
  assert.ok(taken.state === 'mine' && taken.key !== key);
  assert.deepEqual([(await put(key, 500, good.subarray(500))).status, await json(await beat(p, one, {key}))], [404, {state: 'other'}]);
  // 창을 닫으면 기다리지 않고 다른 창이 맡는다
  assert.equal((await ask('a', `/api/projects/${p}/draw?tab=${two}`, {method: 'DELETE'})).status, 200);
  assert.equal((await put(taken.key, 0, good)).status, 404);
  assert.equal((await json(await beat(p, one))).state, 'mine');
  // 말없이 사라진 창의 자리도 시간이 지나면 가져간다
  patience.lease = 0.05;
  await wait(100);
  assert.equal((await json(await beat(p, randomUUID()))).state, 'mine');
});

test('닫힌 창이 떠나기 전에 보낸 연락이 늦게 닿아도 자리를 다시 잡지 않는다', async () => {
  const gone = randomUUID(), next = randomUUID(), early = randomUUID();
  start(p);
  await until(async () => (await jobOf(p)).state === 'running', '시작');
  // 첫 연락보다 떠난다는 알림이 먼저 닿는 때
  await ask('a', `/api/projects/${p}/draw?tab=${early}`, {method: 'DELETE'});
  assert.deepEqual(await json(await beat(p, early)), {state: 'other'});
  await keyOf(p, gone);
  await ask('a', `/api/projects/${p}/draw?tab=${gone}`, {method: 'DELETE'});
  assert.deepEqual(await json(await beat(p, gone)), {state: 'other'});
  assert.equal((await json(await beat(p, next))).state, 'mine');
});

test('연락이 끊기면 쉬는 상태가 되고, 다시 시작하면 만든 구간부터 잇는다', async () => {
  const tab = randomUUID();
  start(p);
  const key = await keyOf(p, tab);
  await put(key, 0, good); await done(key);
  const next = await keyOf(p, tab, key, {key});
  await put(next, 0, good.subarray(0, 900));
  patience.away = 0.3;
  const rested = await until(async () => { const j = await jobOf(p); return j.state !== 'running' && j; }, '쉬기');
  assert.deepEqual([rested.state, rested.error.message], ['interrupted', '영상 만들기를 쉬고 있습니다']);
  assert.equal((await put(next, 900, good.subarray(900))).status, 404, '쉬는 작업에는 쓰지 못한다');
  patience.away = first.away;
  const made = fs.statSync(fileOf({project: p}, 0)).mtimeMs;
  start(p);
  const again = await keyOf(p, randomUUID());
  assert.equal((await json(await ask('a', `/api/render/${again}`))).first, 30);
  await put(again, 0, good); await done(again);
  await until(async () => (await jobOf(p)).state === 'done', '끝');
  assert.equal(fs.statSync(fileOf({project: p}, 0)).mtimeMs, made);
});

test('가려진 창은 오래 기다리고 보이는 창은 멈춘 것을 빨리 안다. 그리지 못했다는 까닭은 기록에만 남는다', async () => {
  const tab = randomUUID();
  patience.stall = 0.3;
  start(p);
  const key = await keyOf(p, tab, null, {hidden: true});
  for (let i = 0; i < 8; i++) { await beat(p, tab, {key, hidden: true}); await wait(80); }
  assert.equal((await jobOf(p)).state, 'running');
  await beat(p, tab, {key});
  await until(async () => (await jobOf(p)).state === 'failed', '멈춤');
  patience.stall = first.stall; patience.hidden = 0.3;
  start(p);
  await keyOf(p, tab, null, {hidden: true});
  assert.match((await until(async () => { const j = await jobOf(p); return j.state === 'interrupted' && j; }, '쉬기')).error.next, /가려져/);
  start(p);
  const last = await keyOf(p, tab);
  assert.deepEqual(await json(await beat(p, tab, {key: last, failed: '<b>그리기 실패</b>'})), {state: 'mine', key: null});
  const j = await until(async () => { const x = await jobOf(p); return x.state === 'failed' && x; }, '실패');
  assert.ok(!JSON.stringify(j).includes('그리기 실패'));
});

test('한 작업에서 두 번째로 줄에 설 때와 이어서 만들 때는 하루 횟수를 다시 세지 않는다', async () => {
  const {heavyPart} = await import('../src/server/jobs.ts'), {countToday} = await import('../src/server/usage.ts'), count = () => inAccount(A, () => countToday('server')), before = count();
  const twice = (again: boolean): Runner => async (work) => { await heavyPart(work, 'render', async () => {}, !again); await heavyPart(work, 'render', async () => {}, false); };
  for (const again of [false, true]) { inAccount(A, () => startJob(p, 'render', twice(again), {})); await until(async () => (await jobOf(p)).state === 'done', '끝'); }
  assert.equal(count() - before, 1);
});

test('서버의 빈 공간을 먼저 보고, 만드는 동안 쓸 자리를 잡아 둔다. 완성하지 않은 구간도 오래되면 지운다', async (t) => {
  const MB = 1024 ** 2;
  t.mock.method(disk, 'free', () => disk.spare + 300 * MB);
  const hold = holdDisk(200 * MB);
  assert.throws(() => holdDisk(200 * MB), /저장 공간이 부족해/);
  hold(50 * MB);
  holdDisk(200 * MB)(0);
  hold(0);
  const folder = path.join(A.dir, 'projects', p, 'render'), old = (Date.now() - 31 * 86_400_000) / 1000;
  fs.mkdirSync(folder, {recursive: true});
  for (const name of ['x.mp4', 'x.mp4.json']) { fs.writeFileSync(path.join(folder, name), 'x'); fs.utimesSync(path.join(folder, name), old, old); }
  await inAccount(A, async () => dropOldFilms(Date.now(), () => false));
  assert.equal(fs.existsSync(path.join(folder, 'x.mp4')), false);
});

/* ───────── 믿지 않는 것 ───────── */

const box = (text: string, more: object = {}) => ({role: 'screen', text, lines: 1, size: 40, left: 0, top: 0, right: 900, bottom: 900, ...more});

test('위조한 글자 자리: 재기로 한 장만 하나씩, 상자와 글은 정한 만큼만 남긴다. 너무 큰 것은 읽지 않는다', async () => {
  const tab = randomUUID(), line = {id: 's-0', scene: 's', lines: ['가나'], from: 3, frames: 9};
  start(p);
  const key = await keyOf(p, tab);
  await put(key, 0, good);
  assert.equal((await done(key, {layout: [], captions: [], more: 'x'.repeat(2 * 1024 ** 2)})).status, 413);
  const many = Array.from({length: 100}, (_, i) => box(`${i}`.repeat(i < 50 ? 250 : 1)));
  const layout = [...Array.from({length: 8}, () => ({frame: 7, texts: many})), ...Array.from({length: 4}, (_, frame) => ({frame: frame + 5, texts: many}))];
  // 대본보다 많은 자막, 없는 장면의 자막, 같은 이름의 자막도 버린다
  assert.equal((await done(key, {layout, captions: [line, line, {...line, id: 's-1', lines: ['가나다라']}, {...line, id: 'x-0', scene: 'x'}, {...line, id: 's-2', lines: ['']}]})).status, 200);
  await keyOf(p, tab, key, {key});
  const kept = JSON.parse(fs.readFileSync(`${fileOf({project: p}, 0)}.json`, 'utf8'));
  assert.deepEqual([kept.captions, kept.layout.map((l: any) => l.frame)], [[line], [7]]);
  assert.ok(kept.layout[0].texts.length <= 30 && kept.layout[0].texts.every((t: any) => t.text.length <= 400));
});

test('겹친 글자가 아무리 많아도 점검이 서버를 붙들지 않고, 찾은 것의 수에 끝이 있다', async () => {
  const {checkLayout} = await import('../src/server/check.ts'), channel = {caption: {lines: 2, width: 900}, credit: {shown: false}} as any, timeline = {frames: 60, scenes: [{...scene, pick: null, look: null, enter: null}]} as any;
  const layout = Array.from({length: 8}, (_, frame) => ({frame, texts: Array.from({length: 40}, (_, i) => box(`${frame}-${i}`))})), from = performance.now(), found = checkLayout(layout, timeline, {}, channel, 'landscape'), took = performance.now() - from;
  assert.ok(took < 200, `${took.toFixed(0)}ms`);
  assert.ok(found.length <= 205, String(found.length));
  assert.match(found.map((f) => f.message).join(), /처음 200개만/);
});

test('그림 없이 연락만 하거나 창을 바꿔 가며 붙들어도 작업은 끝난다', async () => {
  const ended = async (step: () => Promise<unknown>, what: string) => { for (const end = Date.now() + 2500; (await jobOf(p)).state === 'running'; await wait(20)) { assert.ok(Date.now() < end, `아직 돈다: ${what}`); await step(); } return (await jobOf(p)).state; };
  const tabs = [randomUUID(), randomUUID()];
  let n = 0;
  patience.hidden = 0.5;
  start(p);
  await keyOf(p, tabs[0]!);
  assert.equal(await ended(() => beat(p, tabs[++n % 2]!, {take: true}), '번갈아 가져오기'), 'interrupted');
  patience.hidden = first.hidden; patience.stall = 0.5;
  start(p);
  let key = await keyOf(p, tabs[0]!);
  await put(key, 0, good.subarray(0, 900));
  assert.equal(await ended(async () => { await put(key, 900, new Uint8Array()); await put(key, 100, good.subarray(100, 200)); await beat(p, tabs[0]!, {key}); }, '빈 조각과 이미 보낸 조각'), 'failed');
  Object.assign(patience, first, {least: 0.6, slowest: 0});
  start(p);
  key = await keyOf(p, tabs[0]!);
  await put(key, 0, good.subarray(0, 900));
  let at = 900;
  assert.equal(await ended(async () => { await put(key, at, good.subarray(at, ++at)); await beat(p, tabs[0]!, {key, frame: Math.min(29, at - 899)}); }, '아주 느린 진행'), 'interrupted');
  assert.match((await jobOf(p)).error.next, /오래 걸려/);
});

/** 얼마나 읽었는지 세는 몸. hold를 풀 때까지 끝나지 않는다 */
function slowBody(all: Uint8Array, hold?: Promise<void>) {
  const seen = {bytes: 0};
  let at = 0;
  const stream = new ReadableStream<Uint8Array>({async pull(c) { if (at >= all.length) { await hold; return c.close(); } const some = all.subarray(at, at += 65_536); seen.bytes += some.length; c.enqueue(some); }}, {highWaterMark: 0});
  return {seen, stream};
}
const stream = (key: string, body: ReadableStream, {method = 'PUT', end = '?at=0', type = 'application/octet-stream', who = 'a'} = {}) => app.fetch(new Request(`http://${HOST}/api/render/${key}${end}`, {method, body, duplex: 'half', headers: {host: HOST, cookie: `who=${who}`, 'content-type': type, 'x-app': '1', origin: `https://${HOST}`}} as RequestInit));

test('없는 암호와 남의 암호로 보낸 것은 읽기 전에 거절하고, 한 구간에 함께 받는 수에 끝이 있다', async () => {
  start(p);
  const key = await keyOf(p, randomUUID()), big = new Uint8Array(4 * 1024 ** 2);
  for (const [to, more] of [['f'.repeat(48), {}], [key, {who: 'b'}], ['f'.repeat(48), {type: 'application/json'}], ['f'.repeat(48), {method: 'POST', end: '/done', type: 'application/json'}]] as const) {
    const {seen, stream: body} = slowBody(big), res = await stream(to, body, more);
    assert.deepEqual([res.status, seen.bytes], [404, 0], JSON.stringify(more));
  }
  const open = Promise.withResolvers<void>(), slow = [0, 1].map(() => stream(key, slowBody(good, open.promise).stream));
  await wait(100);
  const third = slowBody(good), res = await stream(key, third.stream);
  assert.deepEqual([res.status, third.seen.bytes], [503, 0], '화면은 5xx면 잠시 뒤 다시 보낸다');
  open.resolve();
  assert.deepEqual((await Promise.all(slow)).map((r) => r.status), [200, 200]);
  assert.equal((await put(key, 0, good)).status, 200);
});
