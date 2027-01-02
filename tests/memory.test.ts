import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {setTimeout as wait} from 'node:timers/promises';
import {after, test} from 'node:test';
import {RenderInternals} from '@remotion/renderer';

/** 메모리가 작은 서버(docs/34 8장): 모자라면 시작하기 전에 거절하는지, 음성 일꾼이 쉬면 꺼지는지, 일꾼이 죽어도 서버가 남는지 본다 */
const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'studio-test-')), DATA = path.join(dir, 'data');
Object.assign(process.env, {SERVER_MODE: '1', DATA_DIR: DATA, TEMP: dir, TMP: dir, LOGIN_SECRET: '비밀'});
fs.mkdirSync(DATA, {recursive: true});
const {accountOf, inAccount} = await import('../src/server/account.ts'), {newProject} = await import('../src/server/templates.ts'), {addFile, frameBytes, memory} = await import('../src/server/media.ts'), {ff} = await import('../src/server/ffmpeg.ts'), {AppError, projectDir, readPart} = await import('../src/server/files.ts'), {countToday} = await import('../src/server/usage.ts'), reader = await import('../src/server/reader.ts');
after(async () => { await reader.closeReader(); fs.rmSync(dir, {recursive: true, force: true, maxRetries: 5}); });

const MB = 1024 * 1024, A = accountOf('aaaaaaaaaaaaaaaa'), body = (file: string) => new Blob([fs.readFileSync(file)]).stream() as never, about = {title: 'big.mov', allowed: true, credit: ''};
const refused = (say: RegExp) => (e: unknown) => e instanceof AppError && e.code === 'not_ready' && say.test(`${e.message} ${e.next}`);

test('한 장의 크기를 색의 모양으로 안다. 모르는 모양은 크게 본다', () => {
  const at = (pix: string) => frameBytes(100, 100, pix) / 10000;
  assert.deepEqual(['yuv420p', 'yuvj420p', 'yuv420p10le', 'yuv422p10le', 'yuv444p12le', 'yuva444p10le', 'nv12', 'p010le', 'gray', 'new'].map(at), [1.5, 1.5, 3, 4, 8, 8, 1.5, 3, 1, 8]);
});

test('형식을 바꿀 메모리가 모자라면 시작하지 않고 까닭과 할 일을 알린다. 횟수도 쓰지 않고 파일도 남지 않는다. 넉넉하면 적게 쓰는 방법으로 바꾼다', async (t) => {
  const file = path.join(dir, 'big.mov'), tasks: string[][] = [], real = RenderInternals.callFf;
  await ff('ffmpeg', ['-y', '-v', 'error', '-i', path.join(import.meta.dirname, '../samples/space-sandwich/assets/clip-launch.mp4'), '-t', '1', '-an', '-c:v', 'prores_ks', '-profile:v', '0', file]);
  t.mock.method(RenderInternals, 'callFf', (o: Parameters<typeof real>[0]) => { tasks.push(o.args.map(String)); return real(o); });
  await inAccount(A, async () => {
    const {id} = newProject('메모리', 'long'), turning = () => tasks.find((x) => x.includes('libx264'));
    memory.free = () => 150 * MB;
    await assert.rejects(addFile(id, body(file), about), refused(/메모리가 부족해.*지금 150MB, 필요한 양 2\d\dMB.*H\.264로 저장한 MP4/));
    assert.deepEqual([turning(), countToday('server'), fs.readdirSync(path.join(projectDir(id), 'assets')), readPart(id, 'media').media], [undefined, 0, [], []]);
    memory.free = () => 300 * MB;
    const made = await addFile(id, body(file), about);
    assert.deepEqual([made.kind, made.file!.endsWith('.mp4'), made.width, countToday('server')], ['clip', true, 800, 1]);
    assert.ok(turning()!.join(' ').includes('-threads 1 -i') && turning()!.join(' ').includes('sliced-threads=1'));
    // 바꿀 것이 없는 파일은 메모리와 관계없이 들어간다
    memory.free = () => 0;
    assert.ok((await addFile(id, body(path.join(import.meta.dirname, '../samples/space-sandwich/assets/clip-launch.mp4')), about)).file);
  });
});

test('음성 일꾼: 비밀 값을 물려받지 않고, 이어 읽으면 그대로 쓰고, 쉬면 꺼진다. 죽어도 까닭을 알리고 다음에 다시 켠다', async () => {
  const ask = (text: string, signal?: AbortSignal) => reader.hear({text, config: {}, how: {sid: 0, speed: 1, numSteps: 8, extra: {lang: 'ko'}}}, signal) as Promise<{samples: Float32Array; sampleRate: number; pid: number; secret?: string}>;
  Object.assign(reader.limits, {file: path.join(import.meta.dirname, 'fake-reader.ts'), idle: 0.5, free: () => 200 * MB});
  await assert.rejects(ask('하나'), refused(/기본 목소리로 읽을 수 없습니다.*지금 200MB, 필요한 양 420MB.*API 키를 넣고 내 목소리로/));
  assert.equal(reader.isReading(), false);
  reader.limits.free = () => 900 * MB;
  const one = await ask('하나');
  assert.deepEqual([one.samples.length, one.samples instanceof Float32Array, one.sampleRate, one.secret], [2400, true, 24000, undefined]);
  // 이미 올라 있으면 더 올릴 것이 없어 메모리를 다시 보지 않는다
  reader.limits.free = () => 0;
  assert.equal((await ask('둘')).pid, one.pid);
  await assert.rejects(ask('오류'), /모델을 열 수 없음/);
  const stop = new AbortController(), slow = ask('천천히', stop.signal);
  setTimeout(() => stop.abort(), 50);
  assert.equal((await slow).pid, one.pid, '멈춰도 일꾼은 남는다');
  for (let i = 0; i < 300 && reader.isReading(); i++) await wait(20);
  assert.equal(reader.isReading(), false, '쉬면 꺼진다');
  // 그리기처럼 메모리가 드는 일 앞에서는 기다리지 않고 바로 내린다. 읽는 중이면 그대로 둔다
  reader.limits.free = () => 900 * MB;
  const busy = new AbortController(), reads = ask('천천히', busy.signal);
  await reader.restReader();
  assert.equal(reader.isReading(), true);
  busy.abort();
  await reads;
  await reader.restReader();
  assert.equal(reader.isReading(), false);
  await assert.rejects(ask('꺼지기'), (e: unknown) => e instanceof AppError && e.code === 'broken' && /멈췄습니다/.test(e.message) && /메모리/.test(e.next));
  assert.notEqual((await ask('다시')).pid, one.pid);
});

const say = (text: string, signal?: AbortSignal) => reader.hear({text, config: {}, how: {sid: 0, speed: 1, numSteps: 8, extra: {lang: 'ko'}}}, signal) as Promise<{samples: Float32Array; sampleRate: number; pid: number}>;
/** 끝나지 않는 것을 시험이 기다리지 않게 한다 */
const soon = <T>(p: Promise<T>, ms = 5000) => Promise.race([p, wait(ms).then(() => { throw new Error('끝나지 않는다'); })]);
test('일꾼이 살아서 답하지 않으면 정한 시간 뒤에 끄고 오류로 끝낸다. 중지하면 몇 초 안에 끝나고, 다음 문장은 새 일꾼이 읽는다', async (t) => {
  const was = {...reader.limits};
  t.after(() => Object.assign(reader.limits, was));
  t.mock.method(console, 'error', () => {});
  Object.assign(reader.limits, {file: path.join(import.meta.dirname, 'fake-reader.ts'), idle: 30, free: () => 900 * MB, answer: 0.2, letter: 0, load: 600, stop: 600});
  // 앞 시험이 켜 둔 것을 끄고 새로 시작한다. 첫 문장에는 모델을 올리는 시간을 더 준다
  await reader.closeReader();
  const first = new AbortController(), slow = say('천천히', first.signal);
  await wait(600);
  first.abort();
  const {pid} = await soon(slow);
  await assert.rejects(soon(say('먹통')), (e: unknown) => e instanceof AppError && e.code === 'broken');
  const next = await soon(say('다음'));
  assert.notEqual(next.pid, pid);
  Object.assign(reader.limits, {answer: 600, stop: 0.2});
  const stop = new AbortController(), hung = say('먹통', stop.signal);
  hung.catch(() => {});
  setTimeout(() => stop.abort(), 50);
  await assert.rejects(soon(hung), (e: unknown) => e instanceof AppError);
  assert.notEqual((await soon(say('또'))).pid, next.pid);
});

test('끄는 중인 일꾼에 다음 문장을 맡기지 않는다. 끝나기를 기다려 새로 켠다', async () => {
  Object.assign(reader.limits, {file: path.join(import.meta.dirname, 'fake-reader.ts'), idle: 30, free: () => 900 * MB});
  const one = await say('하나'), closing = reader.closeReader(), two = await soon(say('둘'));
  await closing;
  assert.notEqual(two.pid, one.pid);
  await reader.closeReader();
  assert.equal(reader.isReading(), false);
});
