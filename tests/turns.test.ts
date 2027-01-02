import assert from 'node:assert/strict';
import {randomBytes} from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {setTimeout as wait} from 'node:timers/promises';
import {after, before, beforeEach, test, type TestContext} from 'node:test';
import {RenderInternals} from '@remotion/renderer';
import sherpa from 'sherpa-onnx-node';
import {fakeAi, KEYS} from './fake-ai.ts';
import {speech} from './fake-voice.ts';
import {MAKE} from '../src/models.ts';
import {toneFile} from './tone.ts';

/**
 * 두 사람이 번호가 같은 영상과 목소리를 가졌을 때 서로 막거나 섞이지 않는지, 무거운 일이 줄에 서는지 진짜 작업으로 본다 (docs/36 4-5).
 * 음성 모델, AI 회사, 자료처는 가짜다. 줄은 다른 사람(C)이 잡아 둔다.
 */
const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'studio-test-')), DATA = path.join(dir, 'data'), MODELS = path.join(dir, 'models');
// 서버가 그리는 방식에서는 영상 만들기가 처음부터 끝까지 줄에 선다. 접속한 브라우저가 그리는 방식은 visitor.test.ts가 본다
Object.assign(process.env, {SERVER_MODE: '1', FILM_BY: 'server', DATA_DIR: DATA, MODELS_DIR: MODELS, TEMP: dir, TMP: dir, CLAUDE_BIN: path.join(import.meta.dirname, 'fake-claude.ts')});
delete process.env.ENV_FILE;
(await import('../src/server/vault.ts')).useVault(randomBytes(32).toString('base64url'));
const {accountOf, inAccount} = await import('../src/server/account.ts'), {createApp} = await import('../src/server/app.ts'), files = await import('../src/server/files.ts'), heavy = await import('../src/server/heavy.ts'), jobs = await import('../src/server/jobs.ts');
const {hosts} = await import('../src/server/connect/reply.ts'), {ask: askAi, inRun} = await import('../src/server/connect/ask.ts'), {network} = await import('../src/server/connect/download.ts'), {pause, search} = await import('../src/server/connect/found.ts');
const {ff} = await import('../src/server/ffmpeg.ts'), {runFilm} = await import('../src/server/film.ts'), {keepFilm} = await import('../src/server/keep.ts'), {limits} = await import('../src/server/media.ts'), makes = await import('../src/server/makes.ts'), {talk} = await import('../src/server/my-voices.ts'), {shortsOf} = await import('../src/server/shorts.ts');
const {stateOf} = await import('../src/server/state.ts'), {partsOf, printScript, viewOf, VOICE} = await import('../src/server/view.ts'), {runDub} = await import('../src/server/voice.ts');
type Account = ReturnType<typeof accountOf>;

const HOST = 'studio.example', PORT = 24446, A = accountOf('aaaaaaaaaaaaaaaa'), B = accountOf('bbbbbbbbbbbbbbbb'), C = accountOf('cccccccccccccccc'), people = new Map([['a', A], ['b', B], ['c', C]]);
const login = {who: async (c: any) => { const name = /who=(\w+)/.exec(c.req.header('cookie') ?? '')?.[1] ?? '', account = people.get(name); return account ? {id: name, born: 0, until: Infinity, account} : null; }, alive: () => true} as unknown as import('../src/server/login.ts').Login;
const app = createApp({ports: [PORT], site: {url: new URL(`https://${HOST}`), port: PORT, login}}), ai = await fakeAi();
Object.assign(hosts, ai.hosts);

type Ask = {method?: string; body?: unknown; raw?: BodyInit; signal?: AbortSignal; /** 흘려보내는 파일의 크기. 나머지는 재어서 알린다 */ size?: number};
const ask = async (who: string, at: string, {method = 'GET', body, raw, signal, size = raw instanceof Uint8Array ? raw.byteLength : undefined}: Ask = {}) => app.fetch(new Request(`http://${HOST}${at}`, {
  method, signal, body: raw ?? (body === undefined ? undefined : JSON.stringify(body)), ...(raw !== undefined && {duplex: 'half'}),
  headers: {host: HOST, cookie: `who=${who}`, ...(body !== undefined && {'content-type': 'application/json'}), ...(method !== 'GET' && {'x-app': '1', origin: `https://${HOST}`}), ...(size !== undefined && {'content-length': String(size)})},
} as RequestInit));
const until = async (ready: () => unknown, what: string, ms = 20_000) => { for (const end = Date.now() + ms; !(await ready()); await wait(10)) assert.ok(Date.now() < end, `기다렸지만 되지 않았다: ${what}`); };
/** 그 사이에 끝나지 않는지 본다 */
const pending = async (p: Promise<unknown>, ms = 250) => (await Promise.race([p.then(() => 'done', () => 'done'), wait(ms).then(() => 'wait')])) === 'wait';
const job = (who: Account, id = ID) => inAccount(who, () => files.readJob(id));

const ID = '20270102-same', V = 'v0000aaaa', SAMPLE = path.join(import.meta.dirname, '../samples/space-sandwich'), PARTS = {main: {maker: 'gemini', model: 'gemini-3.8-flash'}, light: {maker: 'gemini', model: 'gemini-3.8-flash'}, custom: null} as const, at = new Date().toISOString();
let clip = '', first = '', later = '', photo = '';
/** 완성까지 마친 같은 번호의 영상과 목소리를 넣는다 */
function put(who: Account, title: string) {
  const to = path.join(who.dir, 'projects', ID);
  fs.cpSync(SAMPLE, to, {recursive: true});
  for (const d of ['render', 'voice']) fs.mkdirSync(path.join(to, d), {recursive: true});
  const read = (name: string) => JSON.parse(fs.readFileSync(path.join(to, name), 'utf8')), write = (name: string, value: unknown) => fs.writeFileSync(path.join(to, name), JSON.stringify(value)), {lines} = read('script.json');
  first = lines[0].id;
  later = lines[1].id;
  photo = read('media.json').media.find((m: any) => m.kind === 'photo' && m.file).id;
  write('project.json', {...read('project.json'), id: ID, title, confirmed: {script: {at, from: printScript(lines)}, asks: null, watched: null}, ideas: [{topic: '같은 주제', question: '', shows: '', from: '', thumb: null, hidden: false, looks: [{source: 'pixabay', q: '빵', found: null, total: null, state: 'wait'}]}]});
  write('reviews.json', {v: 1, script: {at, from: printScript(lines), results: [], for_human: [], issues: []}, scenes: null, facts: []});
  for (const l of lines) toneFile(path.join(to, 'voice', `${l.id}.wav`), 1, 400);
  write('voice.json', {v: 1, lines: lines.map((l: any) => ({line_id: l.id, take: 't1', takes: [{id: 't1', file: `${l.id}.wav`, seconds: 1, from: '0'.repeat(16), made: at}], out: {file: `${l.id}.wav`, seconds: 1, from: '0'.repeat(16)}}))});
  fs.copyFileSync(clip, path.join(to, 'render/film.mp4'));
  fs.writeFileSync(path.join(to, 'render/film.srt'), '');
  const from = inAccount(who, () => viewOf(partsOf(files.readProject(ID))).film.from);
  write('render/film.json', {v: 1, from, seconds: 3, frames: 90, size: 1, made: at, way: 'web', why: null, took: 1, problems: [], measured: {}, credits: null, parts: []});
  const voice = path.join(who.dir, 'voices', V);
  fs.mkdirSync(voice, {recursive: true});
  fs.writeFileSync(path.join(voice, 'voice.wav'), speech(3));
  fs.writeFileSync(path.join(voice, 'voice.json'), JSON.stringify({v: 1, id: V, name: title, made: at, owner: 'self', agreed: at, source: 'file', script: 'one', original: 'original.wav', measured: {seconds: 70, spoken: 60, rate: 48000, lufs: -20, peak: -6, clips: 0, noise: 50}, clones: []}));
  inAccount(who, () => { files.writeSettings({...files.readSettings(), ai: PARTS}); files.saveEnv('GEMINI_FREE_KEY', KEYS.gemini); files.saveEnv('GEMINI_PAID_KEY', KEYS.gemini_paid); files.savePixabayKey('0000000-fake'); });
}

/** 가짜 음성 모델. 읽은 글이 said에 남고, gate가 열릴 때까지 첫 문장을 붙든다 */
const said: string[] = [];
let gate: PromiseWithResolvers<void> | null = null;
before(async () => {
  fs.mkdirSync(path.join(MODELS, VOICE.model), {recursive: true});
  (sherpa.OfflineTts as any).createAsync = async () => ({generateAsync: async ({text, onProgress}: {text: string; onProgress: () => boolean}) => {
    said.push(text);
    for (const end = gate?.promise.then(() => true); end && !(await Promise.race([end, wait(10).then(() => false)])); ) if (!onProgress()) break;
    return {samples: Float32Array.from({length: 2400}, (_, i) => Math.sin(i / 5) * 0.5), sampleRate: 24000};
  }});
  clip = path.join(SAMPLE, 'assets/clip-award.mp4');
  for (const [who, title] of [[A, 'A의 것'], [B, 'B의 것'], [C, 'C의 것']] as const) put(who, title);
});
beforeEach(() => { said.length = 0; gate = null; });
after(async () => { await ai.close(); await wait(50); fs.rmSync(dir, {recursive: true, force: true, maxRetries: 5}); });

/** C가 줄을 잡는다. 돌려준 것을 부르면 놓는다 */
async function hold(who = C) {
  const end = Promise.withResolvers<void>(), held = inAccount(who, () => heavy.inHeavy(() => end.promise));
  assert.ok(heavy.isHeavyBusy());
  return async () => { end.resolve(); await held; };
}
const upload = (size: number, head: Buffer, sent: {bytes: number}) => new ReadableStream<Uint8Array>({pull(c) { const chunk = sent.bytes ? Buffer.alloc(1024 * 1024) : Buffer.concat([head, Buffer.alloc(1024 * 1024)]); sent.bytes += chunk.length; c.enqueue(chunk); if (sent.bytes >= size) c.close(); }});
/** 한 파일의 한도(50MB)보다는 작고, 첫머리만 받았는지 알 수 있을 만큼은 크다 */
const BIG = 45 * 1024 * 1024;
const MP4 = Buffer.concat([Buffer.from([0, 0, 0, 24]), Buffer.from('ftypisom')]);

/* ───────── 같은 번호 ───────── */

test('만들기: A의 이미지가 만들어지는 동안 같은 번호의 B가 중지해도 계속되고, B의 끊긴 기록은 끊긴 것으로 보인다', async () => {
  ai.state.image = fs.readFileSync(path.join(SAMPLE, 'assets', inAccount(A, () => files.readPart(ID, 'media').media.find((m) => m.id === photo)!.file!)));
  ai.state.slow = 800;
  const scene = inAccount(A, () => files.readPart(ID, 'scenes').scenes[0]!.id), going = inAccount(A, () => inRun({ai: files.readSettings().ai, paid: [{maker: MAKE.image.maker, model: MAKE.image.model}]}, () => makes.startMakes(ID, [{scene, kind: 'image', prompt: '빵', seconds: null, side: 'landscape'} as never])));
  const {id, ...row} = inAccount(A, () => files.readPart(ID, 'makes').makes[0]!);
  inAccount(B, () => files.editPart(ID, 'makes', () => ({makes: [{...row, id}]})));
  const [a, b] = [A, B].map((who) => inAccount(who, () => makes.makesOf(ID)[0]!));
  assert.deepEqual([a!.state, b!.state], ['asked', 'failed'], 'B의 것은 아무도 돌보지 않는다');
  assert.equal((await ask('b', `/api/projects/${ID}/makes`, {method: 'DELETE'})).status, 200);
  await going;
  ai.state.slow = 0;
  assert.equal(inAccount(A, () => files.readPart(ID, 'makes').makes[0]!.state), 'done');
});

test('내 목소리: A가 회사와 이야기하는 동안 같은 번호의 B의 목소리는 쓸 수 있다', async () => {
  const end = Promise.withResolvers<void>(), a = inAccount(A, () => talk(V, () => end.promise));
  assert.equal(await inAccount(B, () => talk(V, async () => 'ok')), 'ok');
  await assert.rejects(inAccount(A, () => talk(V, async () => 'ok')), /다른 작업이 진행 중/);
  end.resolve();
  await a;
});

test('다시 읽기: 같은 번호의 영상과 문장을 두 사람이 함께 시켜도 막히지 않고 차례로 읽는다', async (t) => {
  gate = Promise.withResolvers();
  t.after(() => gate!.resolve());
  const take = (who: string) => ask(who, `/api/projects/${ID}/lines/${first}/take`, {method: 'POST'}), a = take('a');
  await until(() => said.length === 1, 'A의 읽기');
  const b = take('b');
  assert.ok(await pending(b), 'B는 거절되지 않고 기다린다');
  assert.equal(said.length, 1, '한꺼번에 읽지 않는다');
  gate.resolve();
  assert.deepEqual([(await a).status, (await b).status, said.length], [200, 200, 2]);
});

test('추천 주제: A의 자료를 세는 동안 같은 주제의 B에 세는 중이라고 나오지 않고, B도 따로 센다', async (t) => {
  const end = Promise.withResolvers<void>(), sent: string[] = [];
  t.mock.method(network, 'open', async (url: URL) => { sent.push(url.href); await end.promise; return {status: 200, location: null, type: 'application/json', bytes: Buffer.from('{"totalHits":0,"hits":[]}')}; });
  const counting = (who: Account) => inAccount(who, () => viewOf(partsOf(files.readProject(ID))).counting), count = (who: string) => ask(who, `/api/projects/${ID}/help`, {method: 'POST', body: {task: 'count', topic: '같은 주제'}});
  assert.equal((await count('a')).status, 200);
  assert.deepEqual([counting(A), counting(B)], [['같은 주제'], []]);
  await count('b');
  assert.deepEqual(counting(B), ['같은 주제']);
  // 자료처(Pixabay)의 줄도 사람마다 따로다. A의 답을 기다리는 동안 B의 것도 나간다
  await until(() => sent.length >= 2, 'B의 검색이 나가기', 3000);
  end.resolve();
  await until(() => !counting(A).length && !counting(B).length, '다 세기');
});

test('Pixabay의 1분 횟수는 키를 가진 사람마다 센다', async (t) => {
  let waits = 0;
  t.mock.method(pause, 'wait', async () => { waits++; });
  t.mock.method(network, 'open', async () => ({status: 200, location: null, type: 'application/json', bytes: Buffer.from('{"totalHits":0,"hits":[]}')}));
  const look = (who: Account, q: string) => inAccount(who, () => search(ID, 'pixabay', q, undefined, {kind: 'photo'} as never));
  for (let i = 0; i < 95 && !waits; i++) await look(A, `에이 ${i}`);
  assert.ok(waits > 0, 'A는 쉰다');
  waits = 0;
  await look(B, '비');
  assert.equal(waits, 0, 'B는 쉬지 않는다');
});

test('글 AI: A가 둘을 부르고 있어도 B의 것은 바로 나가고, A의 셋째는 기다린다', async () => {
  ai.state.slowText = 1500;
  ai.got.length = 0;
  const go = (who: Account) => inAccount(who, () => askAi('ideas', '주제', {project: ID})).catch(() => null), all = [go(A), go(A), go(A)];
  await until(() => ai.got.length === 2, 'A의 두 요청', 3000);
  const b = go(B);
  await until(() => ai.got.length === 3, 'B의 요청', 1000);
  ai.state.slowText = 0;
  await Promise.all([...all, b]);
  assert.ok(ai.got.length >= 4);
});

test('폴더에 쓰는 중: A가 파일을 쓰는 동안 A의 것만 옮기지 못한다', async () => {
  const end = Promise.withResolvers<void>(), writing = inAccount(A, () => jobs.whileWriting(ID, () => end.promise)), trash = (who: string) => ask(who, `/api/projects/${ID}/trash`, {method: 'POST'});
  assert.deepEqual([(await trash('a')).status, (await trash('b')).status], [409, 200]);
  assert.equal((await ask('b', `/api/trash/${ID}/restore`, {method: 'POST'})).status, 200);
  end.resolve();
  await writing;
});

test('모으기: A의 폴더를 모으는 것이 멈춰 있어도 같은 번호의 B는 모은다', async (t) => {
  const end = Promise.withResolvers<void>(), real = fs.promises.copyFile;
  let stuck = false;
  t.mock.method(fs.promises, 'copyFile', async (from: string, to: string) => { if (from.startsWith(A.dir)) { stuck = true; await end.promise; } return real(from, to); });
  const a = inAccount(A, () => keepFilm(ID));
  await until(() => stuck, 'A가 멈추기');
  const b = inAccount(B, () => keepFilm(ID)), done = !(await pending(b, 5000));
  end.resolve();
  await Promise.all([a, b]);
  assert.ok(done, 'B는 A를 기다리지 않는다');
  assert.ok((await b).folder.startsWith(B.dir));
});

test('디스크가 가득 차 적지 못한 A의 작업 상태가 B에게 보이지 않는다', (t) => {
  const real = fs.writeFileSync, base = {v: 1, kind: 'dub', state: 'done', step: '', done: 0, total: 0, log: [], started: at, updated: at, resets_at: null, resume: {kind: 'dub', options: {}}, error: null} as unknown as import('../src/schema.ts').Job;
  inAccount(B, () => files.writeJob(ID, base));
  const open = fs.openSync, full = () => Object.assign(new Error('full'), {code: 'ENOSPC'}), isIt = (p: unknown) => typeof p === 'string' && p.startsWith(A.dir) && p.includes('job.json');
  t.mock.method(fs, 'writeFileSync', (...a: Parameters<typeof real>) => { if (isIt(a[0])) throw full(); return real(...a); });
  t.mock.method(fs, 'openSync', (...a: Parameters<typeof open>) => { if (isIt(a[0])) throw full(); return open(...a); });
  inAccount(A, () => files.writeJob(ID, {...base, state: 'failed'}));
  assert.deepEqual([job(A)?.state, job(B)?.state], ['failed', 'done']);
  t.mock.restoreAll();
  inAccount(A, () => files.writeJob(ID, base));
});

test('쇼츠의 제안: 번호와 대본이 같아도 A가 받은 제안이 B에게 나오지 않는다', async (t) => {
  // 앞의 시험이 음성을 다시 만들었다. 완성한 그대로로 되돌린다
  for (const [who, title] of [[A, 'A의 것'], [B, 'B의 것']] as const) { put(who, title); inAccount(who, () => assert.equal(stateOf(files.readProject(ID), files.readJob(ID)).status, 'done')); }
  const lines = inAccount(A, () => files.readPart(ID, 'script').lines);
  ai.plan.push({json: {options: [{from: lines[0]!.id, to: lines.at(-1)!.id, title: 'A가 받은 제안', why: '재미있다', question: '왜?'}], note: null}}, {json: {options: [{from: lines[0]!.id, to: lines.at(-1)!.id, title: 'A가 받은 제안', why: '재미있다', question: '왜?'}], note: null}});
  t.mock.method(console, 'error', () => {});
  const res = await ask('a', `/api/projects/${ID}/shorts/suggest`, {method: 'POST', body: {again: false}});
  assert.equal(res.status, 200, await res.clone().text());
  ai.plan.length = 0;
  assert.deepEqual([A, B].map((who) => inAccount(who, () => shortsOf(ID).options.map((o) => o.title))), [['A가 받은 제안'], []]);
});

/* ───────── 줄 ───────── */

test('영상 만들기와 전체 더빙은 앞사람이 끝날 때까지 시작하지 않는다', async () => {
  const free = await hold();
  inAccount(A, () => jobs.startJob(ID, 'render', runFilm({origin: `http://127.0.0.1:${PORT}`})));
  inAccount(B, () => jobs.startJob(ID, 'dub', runDub));
  await until(() => job(A)?.ahead === 1, 'A의 차례 알림');
  await until(() => job(B)?.ahead === 2, 'B의 차례 알림');
  await wait(300);
  assert.deepEqual([said.length, job(A)?.state, job(B)?.state], [0, 'running', 'running']);
  await inAccount(A, () => jobs.stopJob(ID));
  await free();
  await until(() => job(B)?.state !== 'running', 'B의 더빙', 60_000);
  assert.equal(job(B)?.state, 'done', JSON.stringify(job(B)?.error));
  assert.ok(said.length > 1);
  assert.equal(heavy.isHeavyBusy(), false);
});

test('한 문장 다시 읽기와 목소리 견본: 줄에 서고, 떠나면 빠지고, 한 사람이 한 자리만 쓴다', async (t) => {
  const told = t.mock.method(console, 'error', () => {});
  for (const [name, url, method] of [['다시 읽기', `/api/projects/${ID}/lines/${first}/take`, 'POST'], ['견본', '/api/voices/3', 'GET']] as const) {
    said.length = 0;
    const free = await hold(), leave = new AbortController(), a = ask('a', url, {method, signal: leave.signal});
    assert.ok(await pending(a), `${name}: 기다린다`);
    assert.equal(said.length, 0, `${name}: 줄에 선다`);
    // 견본끼리, 다시 읽기끼리, 둘을 섞어도 한 자리다
    for (const [again, how] of [['/api/voices/4', 'GET'], [`/api/projects/${ID}/lines/${later}/take`, 'POST']] as const) { const second = ask('a', again, {method: how}); assert.equal(await pending(second, 1000), false, `${name}: 같은 사람의 둘째는 줄에 세우지 않는다 ${again}`); assert.equal((await second).status, 409); }
    leave.abort();
    await a.catch(() => null);
    await until(async () => (await pending(Promise.resolve(inAccount(A, async () => heavy.heavyGuard()())), 50)) === false, '빠지기', 1000);
    inAccount(A, () => heavy.heavyGuard()());
    await free();
    await wait(50);
    assert.equal(said.length, 0, `${name}: 떠난 사람의 것은 읽지 않는다`);
    assert.equal(heavy.isHeavyBusy(), false);
  }
  // 읽는 중에 떠나도 멈추고 차례를 넘긴다
  gate = Promise.withResolvers();
  const leave = new AbortController(), a = ask('a', '/api/voices/5', {signal: leave.signal});
  await until(() => said.length === 1, '읽기 시작');
  leave.abort();
  await a.catch(() => null);
  await until(() => !heavy.isHeavyBusy(), '차례 넘기기', 2000);
  assert.equal(fs.existsSync(path.join(DATA, 'cache/voice-5.wav')), false);
  assert.equal(told.mock.callCount(), 0, '떠난 것을 고장으로 적지 않는다');
  // 같은 견본을 둘이 기다리면 한 번만 읽는다
  gate = null;
  said.length = 0;
  const free = await hold(), two = [ask('a', '/api/voices/6'), ask('b', '/api/voices/6')];
  await wait(50);
  await free();
  for (const res of await Promise.all(two)) { assert.equal(res.status, 200); await res.arrayBuffer(); }
  assert.equal(said.length, 1);
});

test('장면에 넣을 영상을 바꾸는 일도 줄에 서고, 떠나면 빠진다', async (t) => {
  // 브라우저가 재생하지 못하는 옛 형식이라 받은 뒤 바꿔야 한다
  const old = path.join(dir, 'old.mov');
  await ff('ffmpeg', ['-y', '-v', 'error', '-i', clip, '-t', '1', '-an', '-c:v', 'prores_ks', '-profile:v', '0', old]);
  t.mock.method(network, 'open', async () => ({status: 200, location: null, type: 'video/mp4', bytes: fs.readFileSync(old)}));
  const scene = inAccount(A, () => files.readPart(ID, 'scenes').scenes[0]!), add = (who: Account) => inAccount(who, () => files.editPart(ID, 'media', ({media}) => ({media: [...media.filter((m) => m.id !== 'm900'), {...media.find((m) => m.id === photo)!, id: 'm900', kind: 'clip' as const, source: 'pixabay' as const, source_id: 'clip-1', file: null, sha256: null, received: null, file_url: 'https://example.org/a.mp4', drawn: null, ai: null} satisfies (typeof media)[number]]})));
  add(A);
  const free = await hold(), leave = new AbortController(), pick = (signal?: AbortSignal) => ask('a', `/api/projects/${ID}/scenes/${scene.id}/pick`, {method: 'POST', body: {media: 'm900'}, signal}), a = pick(leave.signal);
  assert.ok(await pending(a, 1500), '기다린다');
  const second = await pick();
  assert.equal(second.status, 409, '받지 못했다고 하지 않고 바쁘다고 한다');
  assert.match(await second.text(), /앞서 시작한 작업/);
  leave.abort();
  await a.catch(() => null);
  await until(() => { try { inAccount(A, () => heavy.heavyGuard()()); return true; } catch { return false; } }, '빠지기', 1000);
  await free();
  assert.equal((await pick()).status, 200);
  assert.equal(inAccount(A, () => files.readPart(ID, 'scenes').scenes[0]!.pick), 'm900');
});

test('올린 영상 분석: 줄에 서고, 진행 정도는 자기 것만 보인다. 자기 작업이 있으면 파일을 받기 전에 거절한다', async () => {
  const film = path.join(dir, 'long.mp4'), put = (who: string, raw: BodyInit, size?: number) => ask(who, '/api/templates/video?allowed=1', {method: 'PUT', raw, ...(size && {size})}), now = async (who: string) => ((await (await ask(who, '/api/templates/video')).json()) as any).now;
  await ff('ffmpeg', ['-y', '-v', 'error', '-stream_loop', '20', '-i', clip, '-t', '20', '-an', '-c:v', 'libx264', '-preset', 'ultrafast', '-vf', 'scale=320:180', film]);
  const free = await hold(), a = put('a', fs.readFileSync(film));
  await until(async () => (await now('a'))?.step === 'measure', 'A의 분석');
  assert.equal(await now('b'), null);
  assert.ok(await pending(a, 1500), '줄에 선다');
  assert.deepEqual(await now('a'), {done: 0, step: 'measure'});
  await free();
  const res = await a;
  assert.equal(res.status, 200, await res.text());
  const mine = await hold(B), sent = {bytes: 0}, no = await put('b', upload(BIG, MP4, sent) as never, BIG);
  assert.equal(no.status, 409);
  assert.ok(sent.bytes < 5 * 1024 * 1024, `거절하기 전에 받은 크기 ${sent.bytes}`);
  await mine();
});

test('내 파일: 자기 작업이 있으면 영상은 첫머리만 받고 거절한다. 사진은 받는다. 사진도 영상도 아니면 바로 거절한다', async () => {
  const put = (raw: BodyInit, size?: number) => ask('b', `/api/projects/${ID}/files?name=x&allowed=1`, {method: 'PUT', raw, ...(size && {size})}), free = await hold(B), sent = {bytes: 0}, no = await put(upload(BIG, MP4, sent) as never, BIG);
  assert.equal(no.status, 409);
  assert.ok(sent.bytes < 8 * 1024 * 1024, `거절하기 전에 받은 크기 ${sent.bytes}`);
  assert.equal((await put(ai.state.image)).status, 200);
  await free();
  sent.bytes = 0;
  assert.equal((await put(upload(BIG, Buffer.from('<html>not a film</html>'), sent) as never, BIG)).status, 415);
  assert.ok(sent.bytes < 8 * 1024 * 1024, `거절하기 전에 받은 크기 ${sent.bytes}`);
});

/* ───────── 올리다 끊기와 시간 한계 ───────── */

const SOUND = new URLSearchParams({kind: 'music', allowed: '1', info: JSON.stringify({title: '곡', author: '나', page_url: null, license: 'own', terms: '', content_id: 'unknown', received: '2027-01-01'})}), ABOUT = new URLSearchParams({name: '새 목소리', owner: 'self', source: 'file', script: 'one', agreed: '1'});
const usual = {...limits};
/** 켜진 ffmpeg를 모두 지켜본다 */
function watch(t: TestContext) {
  const real = RenderInternals.callFf, tasks: {bin: string; args: string[]; task: ReturnType<typeof real>}[] = [];
  t.mock.method(RenderInternals, 'callFf', (o: Parameters<typeof real>[0]) => { const task = real(o); tasks.push({bin: o.bin, args: o.args.map(String), task}); return task; });
  return tasks;
}
test('음원과 녹음을 올리다 끊으면 ffmpeg도 꺼지고 조각이 남지 않는다. 읽는 데 너무 오래 걸려도 끈다', async (t) => {
  const song = path.join(dir, 'song.wav'), sounds = path.join(A.dir, 'projects', ID, 'sounds'), voices = path.join(A.dir, 'voices');
  // 푸는 데 시간이 걸리게 길게 만든다
  toneFile(song, 500, 300, () => 0.3, 22050);
  const tasks = watch(t);
  for (const [name, url, folder] of [['음원', `/api/projects/${ID}/sounds?${SOUND}`, sounds], ['녹음', `/api/my-voices?${ABOUT}`, voices]] as const) {
    tasks.length = 0;
    const leave = new AbortController(), was = fs.existsSync(folder) ? fs.readdirSync(folder).sort() : [], sent = ask('a', url, {method: 'PUT', raw: fs.readFileSync(song), signal: leave.signal}).catch(() => null);
    await until(() => tasks.some((x) => x.bin === 'ffmpeg'), `${name}: 풀기 시작`);
    const {task} = tasks.find((x) => x.bin === 'ffmpeg')!;
    assert.equal(task.exitCode, null, `${name}: 아직 푸는 중이다`);
    leave.abort();
    assert.ok(await task.then(() => null, (e: unknown) => e), `${name}: 스스로 끝난 것이 아니라 꺼졌다`);
    await sent;
    await until(() => String(fs.readdirSync(folder).sort()) === String(was), `${name}: 조각 지우기`);
    for (const what of ['probe', 'sound'] as const) {
      limits[what] = 0.001;
      const late = await ask('a', url, {method: 'PUT', raw: fs.readFileSync(song)});
      assert.deepEqual([late.status, /너무 오래 걸려/.test(await late.text())], [415, true], `${name}: ${what}`);
      Object.assign(limits, usual);
    }
    assert.deepEqual(fs.readdirSync(folder).sort(), was);
  }
});

test('올린 영상을 재는 ffprobe와 ffmpeg도 끊으면 꺼지고, 너무 오래 걸리면 끈다', async (t) => {
  const film = fs.readFileSync(path.join(dir, 'long.mp4')), tasks = watch(t), put = (signal?: AbortSignal) => ask('a', '/api/templates/video?allowed=1', {method: 'PUT', raw: film, signal});
  for (const bin of ['ffprobe', 'ffmpeg']) {
    tasks.length = 0;
    const leave = new AbortController(), sent = put(leave.signal).catch(() => null);
    await until(() => tasks.some((x) => x.bin === bin), bin);
    leave.abort();
    assert.ok(await tasks.find((x) => x.bin === bin)!.task.then(() => null, (e: unknown) => e), `${bin}: 꺼졌다`);
    await sent;
    await until(() => !heavy.isHeavyBusy(), '차례 넘기기');
  }
  for (const what of ['probe', 'watch'] as const) {
    limits[what] = 0.001;
    const late = await put();
    assert.deepEqual([late.status, /너무 오래 걸려/.test(await late.text())], [415, true], what);
    Object.assign(limits, usual);
  }
  assert.deepEqual(fs.readdirSync(files.TEMP).filter((n) => n.startsWith('measure-')), []);
});
