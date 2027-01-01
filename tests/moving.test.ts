import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {setTimeout as wait} from 'node:timers/promises';
import {after, beforeEach, test, type TestContext} from 'node:test';
import {toneFile} from './tone.ts';

/**
 * 파일을 받거나 만드는 사이에 영상을 휴지통으로 옮기면, 옮긴 자리에 껍데기 폴더가 다시 생겨 복원이 막히던 것.
 * 이 PC에서 혼자 켠 모양으로 본다. 바깥의 답과 파일 복사를 붙들어 두고 그 사이에 옮긴다. 여러 사람이 쓰는 서버의 것은 hold.test.ts에 있다.
 */
const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'studio-test-')), DATA = path.join(dir, 'data');
fs.writeFileSync(path.join(dir, '.env'), '');
Object.assign(process.env, {DATA_DIR: DATA, ENV_FILE: path.join(dir, '.env'), TEMP: dir, TMP: dir, CLAUDE_BIN: path.join(import.meta.dirname, 'fake-claude.ts')});
delete process.env.SERVER_MODE;
const {createApp} = await import('../src/server/app.ts'), files = await import('../src/server/files.ts'), {network} = await import('../src/server/connect/download.ts'), {partsOf, viewOf} = await import('../src/server/view.ts');

const PORT = 24449, app = createApp({ports: [PORT], openFolder: () => {}}), SAMPLE = path.join(import.meta.dirname, '../samples/space-sandwich'), at = new Date().toISOString();
after(() => fs.rmSync(dir, {recursive: true, force: true, maxRetries: 10, retryDelay: 100}));
const ask = async (method: string, to: string, body?: unknown, raw?: BodyInit) => {
  const res = await app.fetch(new Request(`http://127.0.0.1:${PORT}/api${to}`, {method, body: raw ?? (body === undefined ? undefined : JSON.stringify(body)), ...(raw !== undefined && {duplex: 'half'}), headers: {host: `127.0.0.1:${PORT}`, 'x-app': '1', ...(body !== undefined && {'content-type': 'application/json'}), ...(raw instanceof Uint8Array && {'content-length': String(raw.byteLength)})}} as RequestInit));
  const bytes = Buffer.from(await res.arrayBuffer());
  return {status: res.status, body: (res.headers.get('content-type')?.includes('json') ? JSON.parse(bytes.toString('utf8')) : null) as any};
};
const until = async (ready: () => unknown, what: string) => { for (const end = Date.now() + 10_000; !ready(); await wait(2)) assert.ok(Date.now() < end, `기다렸지만 되지 않았다: ${what}`); };

let id = '', turn = 0, scene = '', line = '';
const home = () => path.join(DATA, 'projects', id), edit = (name: string, change: (old: any) => unknown) => { const file = path.join(home(), name); fs.writeFileSync(file, JSON.stringify(change(JSON.parse(fs.readFileSync(file, 'utf8'))))); };
const PHOTO = fs.readFileSync(path.join(SAMPLE, 'assets/s65-20428.jpg'));
/** 완성까지 마친 영상. "window" 자료의 파일은 아직 받지 않았다 */
beforeEach(() => {
  id = `20270103-mv${String.fromCharCode(97 + Math.floor(turn / 20))}${String.fromCharCode(97 + (turn++ % 20))}`;
  fs.cpSync(SAMPLE, home(), {recursive: true});
  for (const d of ['render', 'voice']) fs.mkdirSync(path.join(home(), d));
  const {lines} = JSON.parse(fs.readFileSync(path.join(home(), 'script.json'), 'utf8'));
  line = lines[0].id;
  scene = JSON.parse(fs.readFileSync(path.join(home(), 'scenes.json'), 'utf8')).scenes[0].id;
  edit('project.json', (p) => ({...p, id}));
  edit('media.json', (m) => ({...m, media: m.media.map((x: any) => (x.id === 'window' ? {...x, allowed: true, file: null, sha256: null, received: null, file_url: 'https://pictures.example/window.jpg'} : x))}));
  for (const l of lines) toneFile(path.join(home(), 'voice', `${l.id}.wav`), 1, 400);
  toneFile(path.join(home(), 'voice/other.wav'), 1, 500);
  const take = (name: string) => ({id: name, file: `${name}.wav`, seconds: 1, from: '0'.repeat(16), made: at});
  fs.writeFileSync(path.join(home(), 'voice.json'), JSON.stringify({v: 1, lines: lines.map((l: any) => ({line_id: l.id, take: l.id, takes: [take(l.id), ...(l.id === line ? [take('other')] : [])], out: {file: `${l.id}.wav`, seconds: 1, from: '0'.repeat(16)}}))}));
  fs.writeFileSync(path.join(home(), 'render/film.mp4'), '영상');
  fs.writeFileSync(path.join(home(), 'render/film.srt'), '');
  fs.writeFileSync(path.join(home(), 'render/film.json'), JSON.stringify({v: 1, from: viewOf(partsOf(files.readProject(id))).film.from, seconds: 3, frames: 90, size: 1, made: at, way: 'web', why: null, took: 1, problems: [], measured: {}, credits: null, parts: []}));
});

type Stuck = {/** 붙들린 때 */ here: () => boolean; go: () => void};
/** 바깥의 답을 붙든다 */
function webStops(t: TestContext): Stuck {
  const end = Promise.withResolvers<void>();
  let here = false;
  t.mock.property(network, 'open', async () => { here = true; await end.promise; return {status: 200, location: null, type: 'image/jpeg', bytes: PHOTO}; });
  return {here: () => here, go: end.resolve};
}
/** 파일 복사를 붙든다 */
function copyStops(t: TestContext, name: 'copyFile' | 'cp'): Stuck {
  const end = Promise.withResolvers<void>(), real = fs.promises[name] as (...all: any[]) => Promise<void>;
  let here = false;
  t.mock.method(fs.promises, name, async (...all: any[]) => { here = true; await end.promise; return real(...all); });
  return {here: () => here, go: end.resolve};
}
/** 파일이 하나 생긴 때. 붙들 수는 없지만 바로 뒤에 프로그램을 켜느라 수십 ms가 걸린다 */
const fileComes = (folder: string, name: RegExp): Stuck => ({here: () => fs.existsSync(path.join(home(), folder)) && fs.readdirSync(path.join(home(), folder)).some((f) => name.test(f)), go: () => {}});
/** 나눠 보내는 파일. go를 부르면 나머지를 보낸다 */
function slowBody(): Stuck & {body: ReadableStream} {
  const end = Promise.withResolvers<void>();
  let n = 0;
  return {here: () => fs.readdirSync(path.join(home(), 'assets')).some((f) => f.endsWith('.part')), go: end.resolve, body: new ReadableStream({async pull(c) { if (!n++) return c.enqueue(PHOTO.subarray(0, 1000)); await end.promise; c.enqueue(PHOTO.subarray(1000)); c.close(); }}, {highWaterMark: 0})};
}

/** 붙들린 사이에는 옮기지 못하고, 끝나면 옮기고 되돌릴 수 있다 */
async function held(work: () => Promise<{status: number; body: any}>, {here, go}: Stuck) {
  const going = work();
  await until(here, '붙들리기');
  const moved = await ask('POST', `/projects/${id}/trash`);
  go();
  const done = await going;
  if (moved.status === 200) {
    const shell = fs.existsSync(home()), back = await ask('POST', `/trash/${id}/restore`);
    assert.fail(`파일을 쓰는 사이에 옮겼다. 일의 답 ${done.status}, 껍데기 폴더 ${shell ? '생김' : '없음'}, 복원 ${back.status}`);
  }
  assert.deepEqual([moved.status, moved.body.error.code, moved.body.error.message], [409, 'busy', '이 영상의 작업이 진행 중입니다']);
  assert.equal(done.status, 200, JSON.stringify(done.body));
  assert.equal((await ask('POST', `/projects/${id}/trash`)).status, 200, '끝나면 옮긴다');
  assert.ok(!fs.existsSync(home()));
  assert.equal((await ask('POST', `/trash/${id}/restore`)).status, 200);
}

test('고른 자료를 받는 동안 옮기지 못한다', async (t) => {
  await held(() => ask('POST', `/projects/${id}/scenes/${scene}/pick`, {media: 'window'}), webStops(t));
  assert.ok(files.readPart(id, 'media').media.find((m) => m.id === 'window')!.file);
});
test('완성본을 모으는 동안 옮기지 못한다', async (t) => held(() => ask('POST', `/projects/${id}/keep`, {open: false}), copyStops(t, 'copyFile')));
test('완성본을 ZIP으로 받는 동안 옮기지 못한다', async (t) => held(() => ask('GET', `/media/${id}/keep.zip`), copyStops(t, 'copyFile')));
test('내 파일을 올리는 동안 옮기지 못한다', async () => { const slow = slowBody(); await held(() => ask('PUT', `/projects/${id}/files?name=a.jpg&allowed=1`, undefined, slow.body), slow); });
test('주소로 사진을 넣는 동안 옮기지 못한다', async (t) => held(() => ask('POST', `/projects/${id}/media`, {url: 'https://pictures.example/a.jpg'}), webStops(t)));
test('로고를 넣는 동안 옮기지 못한다', async () => held(() => ask('PUT', `/projects/${id}/images`, undefined, new Uint8Array(PHOTO)), fileComes('.', /^image-/)));
test('고른 음성의 속도를 맞추는 동안 옮기지 못한다', async () => {
  edit('project.json', (p) => ({...p, voice: {...p.voice, speed: 1.1}}));
  await held(() => ask('PATCH', `/projects/${id}/voice`, {line, take: 'other'}), fileComes('voice', /\.part\.wav$/));
});
test('복사하는 동안 원본을 옮기지 못한다', async (t) => held(() => ask('POST', `/projects/${id}/copy`), copyStops(t, 'cp')));

/* 탐색기로 폴더를 직접 옮기는 것은 막을 수 없다. 그때도 옮긴 자리에 폴더를 되살리지 않는다 */
for (const [name, work, stop] of [
  ['고른 자료 받기', () => ask('POST', `/projects/${id}/scenes/${scene}/pick`, {media: 'window'}), webStops],
  ['완성본 모으기', () => ask('POST', `/projects/${id}/keep`, {open: false}), (t: TestContext) => copyStops(t, 'copyFile')],
  ['주소로 사진 넣기', () => ask('POST', `/projects/${id}/media`, {url: 'https://pictures.example/a.jpg'}), webStops],
] as const) test(`폴더를 직접 옮겨도 껍데기가 생기지 않는다: ${name}`, async (t) => {
  t.mock.method(console, 'error', () => {});
  const {here, go} = stop(t), going = work();
  await until(here, '붙들리기');
  fs.renameSync(home(), path.join(dir, `옮긴 ${id}`));
  go();
  assert.ok((await going).status >= 400);
  assert.ok(!fs.existsSync(home()), fs.existsSync(home()) ? fs.readdirSync(home(), {recursive: true}).join(', ') : '');
});

test('찾기는 표와 작은 그림만 적는다. 그 사이에 옮겨도 껍데기가 생기지 않고 되돌릴 수 있다', async (t) => {
  const end = Promise.withResolvers<void>();
  let here = false;
  t.mock.property(network, 'open', async (url: URL) => {
    if (url.hostname !== 'commons.wikimedia.org') return {status: 200, location: null, type: 'image/jpeg', bytes: PHOTO};
    here = true;
    await end.promise;
    return {status: 200, location: null, type: 'application/json', bytes: Buffer.from(JSON.stringify({query: {pages: [{pageid: 1, title: 'File:A.jpg', index: 0, imageinfo: [{url: 'https://upload.wikimedia.org/a.jpg', descriptionurl: 'https://commons.wikimedia.org/wiki/File:A.jpg', thumburl: 'https://upload.wikimedia.org/thumb/a.jpg', width: 3000, height: 2400, mime: 'image/jpeg', extmetadata: {ObjectName: {value: 'A'}, LicenseShortName: {value: 'Public domain'}}}]}]}}))};
  });
  const going = ask('POST', `/projects/${id}/search`, {q: `bread ${id}`});
  await until(() => here, '찾기');
  assert.equal((await ask('POST', `/projects/${id}/trash`)).status, 200);
  end.resolve();
  assert.equal((await going).status, 404);
  assert.ok(!fs.existsSync(home()));
  assert.equal((await ask('POST', `/trash/${id}/restore`)).status, 200);
});
