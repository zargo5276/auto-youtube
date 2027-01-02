import assert from 'node:assert/strict';
import fs from 'node:fs';
import net from 'node:net';
import path from 'node:path';
import {after, before, test} from 'node:test';
import {setTimeout as wait} from 'node:timers/promises';
import {searchCommons} from '../src/server/connect/commons.ts';
import {network} from '../src/server/connect/download.ts';
import {searchNasa} from '../src/server/connect/nasa.ts';
import {ff} from '../src/server/ffmpeg.ts';
import {allowed} from '../src/server/view.ts';
import {turned} from './phone.ts';
import {removeFolder, startApp, tempFolder} from './start-app.ts';

/** 내 파일을 올릴 때와 자료처의 답을 읽을 때의 어긋남. 디스크가 가득 찬 것은 가짜다 */
const dir = tempFolder(), SAMPLE = path.join(import.meta.dirname, '../src/web/sample'), at = (name: string) => path.join(dir, name);
let app: Awaited<ReturnType<typeof startApp>>, id = '';
const make = (args: string[], out: string) => ff('ffmpeg', ['-y', '-v', 'error', ...args, at(out)]);
const put = async (name: string, query = 'allowed=1') => { const r = await fetch(`${app.url}/api/projects/${id}/files?name=${encodeURIComponent(name)}&${query}`, {method: 'PUT', headers: {'x-app': '1'}, body: fs.readFileSync(at(name))}); return {status: r.status, body: (await r.json()) as any}; };
const item = async (m: string) => (await app.call('GET', `/projects/${id}`)).body.media.media.find((x: any) => x.id === m);
const probe = async (file: string) => JSON.parse((await ff('ffprobe', ['-v', 'error', '-select_streams', 'v:0', '-read_intervals', '%+#1', '-show_frames', '-show_entries', 'stream=codec_name,pix_fmt,width,height:stream_side_data=rotation:frame=width:frame_side_data=rotation:frame_tags=Orientation', '-of', 'json', file])).stdout);
before(async () => {
  await make(['-i', path.join(SAMPLE, 'launch.jpg'), '-vf', 'scale=640:360', '-frames:v', '1'], 'flat.jpg');
  fs.writeFileSync(at('phone.jpg'), turned(fs.readFileSync(at('flat.jpg'))));
  await make(['-i', path.join(SAMPLE, 'clip-launch.mp4'), '-t', '1.5', '-an', '-vf', 'scale=640:360', '-c:v', 'libx264', '-pix_fmt', 'yuv420p'], 'flat.mp4');
  await ff('ffmpeg', ['-y', '-v', 'error', '-display_rotation', '90', '-i', at('flat.mp4'), '-c', 'copy', at('phone.mp4')]);
  await make(['-i', at('flat.mp4'), '-c:v', 'prores_ks'], 'camera.mov');
  // 아무도 모르는 코덱
  fs.writeFileSync(at('broken.mov'), Buffer.from(fs.readFileSync(at('camera.mov')).toString('latin1').replaceAll('apch', 'zzzz').replaceAll('apcn', 'zzzz'), 'latin1'));
  app = await startApp(dir, 24378);
  id = (await app.call('POST', '/projects', {topic: '올리기 시험', format: 'long'})).body.id;
});
after(async () => { await app?.kill(); removeFolder(dir); });

test('휴대폰으로 돌려 찍은 사진과 영상은 바로 세워 저장한다. 크기와 작은 그림도 세운 것이다', async () => {
  for (const name of ['phone.jpg', 'phone.mp4']) {
    const {status, body} = await put(name), m = await item(body.id), file = path.join(app.data, 'projects', id, 'assets', m.file), now = await probe(file), thumb = (await probe(path.join(app.data, 'projects', id, 'thumbs', m.thumb))).streams[0];
    assert.equal(status, 200);
    assert.deepEqual([m.width, m.height, now.streams[0].width, now.streams[0].height], [360, 640, 360, 640], name);
    assert.doesNotMatch(JSON.stringify(now), /rotation|"Orientation": "\s*[2-8]/, `${name}: 돌리라는 표시가 남지 않았다`);
    assert.ok(thumb.height > thumb.width);
  }
  const m = await item((await put('flat.jpg')).body.id);
  assert.deepEqual(fs.readFileSync(path.join(app.data, 'projects', id, 'assets', m.file)), fs.readFileSync(at('flat.jpg')), '고칠 것이 없는 파일은 그대로 둔다');
});

test('브라우저가 재생할 수 없는 영상은 H.264로 바꿔 받고, 바꿀 수 없으면 까닭을 알린다', async () => {
  const {body} = await put('camera.mov'), m = await item(body.id), {streams: [s]} = await probe(path.join(app.data, 'projects', id, 'assets', m.file));
  assert.deepEqual([s.codec_name, s.pix_fmt, m.kind], ['h264', 'yuv420p', 'clip']);
  assert.ok(Math.abs(m.seconds - 1.5) < 0.1);
  const wrong = await put('broken.mov');
  assert.deepEqual([wrong.status, wrong.body.error?.message], [415, '이 영상을 재생할 수 있는 형식으로 바꾸지 못했습니다']);
});

test('같은 파일을 허락과 출처를 적어 다시 올리면 기록이 바뀐다. 다시 빼지는 않는다', async () => {
  await make(['-i', path.join(SAMPLE, 's65-10971.jpg'), '-vf', 'scale=700:-2'], 'mine.jpg');
  const first = (await put('mine.jpg', 'allowed=0')).body.id;
  assert.deepEqual([(await item(first)).use, (await item(first)).allowed], ['ask', false]);
  assert.equal((await put('mine.jpg', `allowed=1&credit=${encodeURIComponent('직접 촬영')}`)).body.id, first);
  const now = await item(first);
  assert.deepEqual([now.use, now.allowed, now.credit, now.license], ['ok', true, '직접 촬영', '사용 허락 확인함']);
  await put('mine.jpg', 'allowed=0');
  assert.deepEqual(await item(first), now);
});

test('디스크가 가득 차면 파일이 아니라 디스크 때문이라고 알린다. 작업도 끝난 것으로 보인다', async () => {
  const full = {code: 'broken', message: '디스크에 빈 공간이 없습니다', next: '필요 없는 파일을 지운 뒤 다시 시도해 주세요.'};
  fs.writeFileSync(at('full.txt'), '');
  try {
    for (const {body} of [await app.call('POST', '/projects', {topic: '새 영상', format: 'long'}), await put('flat.jpg')]) { const {id, ...error} = body.error; assert.match(id, /^[0-9a-f]{10}$/); assert.deepEqual(error, full); }
    await app.call('POST', `/projects/${id}/job`, {kind: 'research'});
    for (let i = 0; i < 60 && (await app.call('GET', `/projects/${id}`)).body.job?.state === 'running'; i++) await wait(100);
    const {job} = (await app.call('GET', `/projects/${id}`)).body;
    assert.deepEqual([job?.state, job?.error], ['failed', full]);
  } finally { fs.rmSync(at('full.txt')); }
  assert.equal((await app.call('POST', '/projects', {topic: '새 영상', format: 'long'})).status, 200);
});

test('쓰지 않는 연결을 서버가 먼저 끊지 않는다', async () => {
  // 서버가 바쁜 사이에 끊기로 한 연결로 요청이 오면 화면에는 "작업실이 꺼짐"(ECONNRESET)으로 보인다
  const socket = net.connect(24378, '127.0.0.1');
  let closed = false, got = '';
  socket.on('data', (d) => { got += d; }).on('close', () => { closed = true; }).on('error', () => { closed = true; });
  const ask = () => socket.write('GET /api/home HTTP/1.1\r\nhost: 127.0.0.1:24378\r\nx-app: 1\r\n\r\n');
  ask();
  await wait(8000);
  assert.match(got, /^HTTP\/1\.1 200/);
  assert.equal(closed, false);
  got = '';
  ask();
  await wait(500);
  assert.match(got, /^HTTP\/1\.1 200/);
  socket.destroy();
});

/* ───────── 자료처의 답 ───────── */

const answer = (data: unknown) => { network.open = async () => ({status: 200, location: null, type: 'application/json', bytes: Buffer.from(JSON.stringify(data))}); };

test('NASA: 저작권자가 따로 있거나 허락이 필요하다고 적힌 자료는 저절로 고르지 않는다', async () => {
  const about = [
    {title: 'Voyager', description: 'Painting. Copyright held by the artist'}, {title: 'Impact test', description: 'Copyright by Fraunhofer EMI'}, {title: 'Uranus art', description: 'no for general release'},
    {title: 'Tower', description: 'Not for general release'}, {title: 'Tower © Someone'}, {title: 'Tower', photographer: 'Courtesy of a museum'}, {title: 'Tower', description: 'Used with permission'}, {title: 'Tower', description: `${'launch '.repeat(200)} Copyright 1999 Someone`},
    {title: 'Gemini 3', description: 'John Young before the flight', photographer: 'NASA/Bill Ingalls'},
  ];
  answer({collection: {items: about.map((a, i) => ({data: [{nasa_id: `n${i}`, media_type: 'image', ...a}], links: [{href: `https://images-assets.nasa.gov/n${i}~small.jpg`, rel: 'preview', render: 'image', width: 1200, height: 900}]}))}});
  const {items: found} = await searchNasa('tower', {page: 1, kind: 'photo'});
  assert.deepEqual(found.map((f) => f.use), [...Array(8).fill('ask'), 'credit']);
  // 규칙이 없던 때에 저장한 것도 적힌 글로 다시 본다. 이용자가 확인한 것은 쓴다
  const old = {...found[0]!, use: 'credit' as const};
  assert.deepEqual([allowed({...old, allowed: false}), allowed({...old, allowed: true}), allowed({...found[8]!, allowed: false})], [false, true, true]);
});

test('위키미디어: TIFF와 SVG도 큰 그림의 주소로 바꾼다', async () => {
  const thumbs = ['/thumb/a/ab/T.tif/lossy-page1-500px-T.tif.jpg', '/thumb/a/ab/T.tif/lossless-page1-500px-T.tif.png', '/thumb/a/ab/T.svg/500px-T.svg.png', '/thumb/a/ab/500px-T.webp/500px-500px-T.webp.png'], mimes = ['image/tiff', 'image/tiff', 'image/svg+xml', 'image/webp'];
  answer({query: {pages: thumbs.map((t, i) => ({pageid: i + 1, title: 'File:T', index: i, imageinfo: [{url: 'https://upload.wikimedia.org/T', descriptionurl: 'https://commons.wikimedia.org/wiki/File:T', thumburl: `https://upload.wikimedia.org${t}`, width: 6000, height: 4000, mime: mimes[i], extmetadata: {LicenseShortName: {value: 'Public domain'}}}]}))}});
  assert.deepEqual((await searchCommons('t', {page: 1, kind: 'photo'})).items.map((f) => new URL(f.file_url!).pathname), [
    '/thumb/a/ab/T.tif/lossy-page1-1920px-T.tif.jpg', '/thumb/a/ab/T.tif/lossless-page1-1920px-T.tif.png', '/thumb/a/ab/T.svg/1920px-T.svg.png', '/thumb/a/ab/500px-T.webp/1920px-500px-T.webp.png',
  ]);
});

test('큰 자리에 먼저 보일 그림은 960 안으로 줄여 한 번만 만들고, 원본이 바뀌면 다시 만든다. 만들지 못하면 작은 그림이다', async () => {
  await make(['-i', path.join(SAMPLE, 'launch.jpg'), '-vf', 'scale=2400:1350', '-frames:v', '1'], 'large.jpg');
  const m = await item((await put('large.jpg')).body.id), p = path.join(app.data, 'projects', id), view = path.join(p, 'thumbs', `view-${path.parse(m.thumb).name}.jpg`), get = async (x = m.id) => { const r = await fetch(`${app.url}/api/media/${id}/view/${x}`); return {status: r.status, bytes: Buffer.from(await r.arrayBuffer())}; };
  assert.equal(fs.existsSync(view), false, '보기 전에는 만들지 않는다');
  const [one, two] = await Promise.all([get(), get()]), {streams: [s]} = await probe(view);
  assert.deepEqual([one.status, one.bytes.equals(two.bytes), s.width, s.height], [200, true, 960, 540]);
  const made = fs.statSync(view).mtimeMs;
  await get();
  assert.equal(fs.statSync(view).mtimeMs, made);
  const later = new Date(Date.now() + 5000);
  fs.utimesSync(path.join(p, 'assets', m.file), later, later);
  await get();
  assert.notEqual(fs.statSync(view).mtimeMs, made);
  assert.equal((await get('none')).status, 404);
  fs.writeFileSync(path.join(p, 'assets', m.file), 'not a picture');
  const end = new Date(Date.now() + 9000);
  fs.utimesSync(path.join(p, 'assets', m.file), end, end);
  assert.deepEqual((await get()).bytes, fs.readFileSync(path.join(p, 'thumbs', m.thumb)));
  assert.equal(fs.readdirSync(path.join(p, 'thumbs')).some((f) => f.includes('.part')), false);
  assert.equal((await fetch(`${app.url}/api/media/${id}/poster`)).status, 404, '완성한 영상이 없다');
});
