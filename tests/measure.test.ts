import assert from 'node:assert/strict';
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import {after, test} from 'node:test';
import {makeClip, type Plan} from './clips.ts';

const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'studio-test-measure-'));
process.env.DATA_DIR = path.join(dir, 'data');
const {serve} = await import('@hono/node-server'), {createApp} = await import('../src/server/app.ts'), {TEMP} = await import('../src/server/files.ts'), {measureFile, measuring, placeFrom, readingsOf, soundsIn} = await import('../src/server/measure.ts'), {ff} = await import('../src/server/ffmpeg.ts');
const {shapeFrom, take, FIRST_SHAPE} = await import('../src/draft.ts'), {BASIC, LIMITS, spotName} = await import('../src/look.ts'), {Look} = await import('../src/schema.ts');
type FromVideo = import('../src/draft.ts').FromVideo;
const PORT = 24394, server = serve({fetch: createApp({ports: [PORT]}).fetch, port: PORT, hostname: '127.0.0.1'});
after(() => { server.close(); fs.rmSync(dir, {recursive: true, force: true, maxRetries: 5}); });

const never = new AbortController().signal, DARK = [16, 19, 28], WHITE = [255, 255, 255];
async function clip(name: string, plan: Plan) { const file = path.join(dir, name); await makeClip(file, plan, fs); return file; }
async function look(name: string, plan: Plan) {
  const file = await clip(name, plan), out = fs.mkdtempSync(path.join(dir, 'out-')), m = await measureFile(file, name.endsWith('webm') ? 'webm' : 'mp4', out, never), got = readingsOf(m);
  return {file, m, got, of: (field: string) => got.readings.find((r) => r.field === field)!};
}
const put = (body: Buffer | NodeJS.ReadableStream, query = '?allowed=1', headers: Record<string, string> = {}, signal?: AbortSignal) => fetch(`http://127.0.0.1:${PORT}/api/templates/video${query}`, {method: 'PUT', headers: {'x-app': '1', ...headers}, body: body as BodyInit, signal: signal ?? null, ...(!Buffer.isBuffer(body) && {duplex: 'half'})} as RequestInit);
const left = () => (fs.existsSync(TEMP) ? fs.readdirSync(TEMP).filter((f) => f.startsWith('measure-')) : []);
const failed = async (res: Response) => ((await res.json()) as {error: {code: string; message: string; next: string}}).error;
/** 바뀌는 곳이 모두 0.35초 안에 맞고, 더도 덜도 없다 */
const cutsAt = (found: {at: number}[], scenes: number[]) => { const want = scenes.slice(0, -1).reduce<number[]>((s, n) => [...s, (s.at(-1) ?? 0) + n], []); assert.equal(found.length, want.length, `${found.map((t) => t.at)} / ${want}`); want.forEach((w, i) => assert.ok(Math.abs(found[i]!.at - w) <= 0.35, `${found[i]!.at} / ${w}`)); };

let first = '';
test('시험 영상 1: 가로, 아래 검은 띠, 3초 컷, 확대. 자막 자리와 장면 길이가 맞는다', async () => {
  const scenes = Array<number>(8).fill(3), {file, m, of, got} = await look('one.mp4', {w: 640, h: 360, scenes, move: 'in', logo: true, caption: {y: 0.88, align: 'center', size: 21, color: WHITE, back: {kind: 'band', color: DARK, opacity: 0.8}}, sound: {gap: 0.4, music: false}});
  first = file;
  cutsAt(m.turns, scenes);
  assert.equal(of('pace').pace, 3);
  assert.equal(spotName(shapeFrom(got.readings, new Set()).look.caption.place.landscape, 'landscape'), '아래 가운데');
  const {back} = of('back').change!.caption!;
  assert.equal(back!.kind, 'band');
  assert.ok(Math.abs(back!.opacity! - 0.8) <= 0.1, String(back!.opacity));
  assert.equal(of('color').change!.caption!.color, '#FFFFFF');
  assert.ok(Math.abs(of('size').change!.caption!.size! - 1) <= 0.2, String(of('size').change!.caption!.size));
  assert.equal(of('move').change!.move, 'in');
  assert.equal(of('transition').change!.transition!.scene!.kind, 'cut');
  assert.match(got.told.find((t) => t.name === '음악')!.text, /없는 것으로/);
});

test('시험 영상 2: 세로, 왼쪽 위 흰 상자, 흑백, 구간은 검은 화면', async () => {
  const scenes = [2, 3, 2.5, 2, 3, 2.5, 2, 3], {m, of} = await look('two.mp4', {w: 360, h: 640, scenes, turn: (i) => (i % 4 ? 'cut' : 'fade'), move: 'pan', mono: true, caption: {y: 0.2, align: 'left', size: 22, color: [26, 29, 33], back: {kind: 'box', color: WHITE, opacity: 1}}, sound: null});
  cutsAt(m.turns, scenes);
  assert.ok(Math.abs(of('pace').pace! - 2.5) <= 0.2);
  assert.equal(spotName(of('place').change!.caption!.place!.portrait!, 'portrait'), '위 왼쪽');
  assert.equal(of('back').change!.caption!.back!.kind, 'box');
  assert.equal(of('tone').change!.tone, 'mono');
  const {scene, section} = of('transition').change!.transition!;
  assert.deepEqual([scene!.kind, section!.kind], ['cut', 'fade']);
});

test('시험 영상 3: 가로 WebM, 한가운데 노란 글자, 디졸브, 음악', async () => {
  const scenes = Array<number>(5).fill(5), {m, of, got} = await look('three.webm', {w: 640, h: 360, scenes, turn: () => 'dis', caption: {y: 0.5, align: 'center', size: 24, color: [244, 211, 94], outline: DARK}, sound: {gap: 0.8, music: true}});
  cutsAt(m.turns, scenes);
  assert.ok(Math.abs(of('pace').pace! - 5) <= 0.2);
  assert.equal(spotName(of('place').change!.caption!.place!.landscape!, 'landscape'), '한가운데');
  assert.equal(of('back').change!.caption!.back!.kind, 'none');
  assert.equal(of('move').change!.move, 'none');
  assert.equal(of('transition').change!.transition!.scene!.kind, 'dis');
  assert.match(got.told.find((t) => t.name === '음악')!.text, /있는 것으로/);
  assert.match(got.told.find((t) => t.name === '말 사이 간격')!.text, /약 0\.[789]초.*길게/);
});

const repeat = (n: number, seconds: number) => Array<number>(n).fill(seconds), SMALL = {w: 320, h: 180}, about = (n: number, want: number, by: number) => assert.ok(Math.abs(n - want) <= by, `${n} / ${want}`);
test('0.8초보다 짧은 컷도 센다. 저장하는 가장 짧은 값보다 짧으면 글에도 적는다', async () => {
  for (const [count, seconds] of [[40, 0.5], [30, 0.7]] as const) {
    const {m, of} = await look(`fast-${seconds}.mp4`, {...SMALL, scenes: repeat(count, seconds)}), pace = of('pace');
    about(m.turns.length + 1, count, 2);
    assert.match(pace.text, new RegExp(`평균 (약 )?${seconds}초`));
    assert.match(pace.text, /장면 약 \d+개.*1\.5초로 맞춤/);
    assert.equal(pace.pace, LIMITS.pace[0]);
  }
});

test('셀 수 있는 한계에 가까우면 어림값이고 더 빠를 수 있다고 알린다', async () => {
  const pace = (await look('faster.mp4', {...SMALL, scenes: repeat(50, 0.3)})).of('pace');
  assert.equal(pace.sure, 'guess', pace.text);
  assert.match(pace.text, /더 빠를 수 있음/);
  // 하나도 못 셀 만큼 빠르면 느린 영상이라고 하지 않는다
  const none = (await look('fastest.mp4', {...SMALL, scenes: repeat(70, 0.15)})).of('pace');
  assert.ok(none.sure === 'none' || (none.sure === 'guess' && /더 빠를 수 있음/.test(none.text) && none.pace! <= 1.5), none.text);
});

test('디졸브는 길이가 달라도 한 번으로 센다', async () => {
  for (const blend of [0.3, 0.4, 0.6, 1]) { const scenes = repeat(6, 2.5), {m} = await look(`blend-${blend}.mp4`, {...SMALL, scenes, turn: () => 'dis', blend}); cutsAt(m.turns, scenes); }
});

test('플래시와 앞을 지나가는 물체는 컷이 아니다', async () => {
  const scenes = repeat(8, 3), flash = await look('flash.mp4', {...SMALL, scenes, events: [1.2, 7.5, 10.5, 16.3, 22].map((at, i) => ({at, seconds: [0.1, 0.2, 0.3, 0.1, 0.4][i]!, kind: 'flash'}))});
  cutsAt(flash.m.turns, scenes);
  assert.equal(flash.of('pace').pace, 3);
  const pass = await look('pass.mp4', {...SMALL, scenes, events: [1.2, 7.3, 13.4, 19.2].map((at, i) => ({at, seconds: [0.4, 0.6, 0.5, 0.7][i]!, kind: 'pass'}))});
  cutsAt(pass.m.turns, scenes);
  assert.equal(pass.of('pace').pace, 3);
});

test('짧게 끼웠다가 제자리로 돌아오는 편집은 세되 어림값이라고 한다', async () => {
  // 같은 화면을 오간다. 카메라 앞을 지나간 것인지 끼운 장면인지 화면만으로는 잘라 말할 수 없다
  const {turnsIn} = await import('../src/server/measure.ts'), of = (seed: number) => Float32Array.from({length: 16 * 9 * 3}, (_, i) => 60 + ((i * 37 + seed * 101) % 120)), a = of(1), b = of(2), cells = Array.from({length: 200}, (_, i) => (i % 25 >= 20 ? b : a));
  const {turns, vague} = turnsIn(cells);
  about(turns.length, 15, 1);
  assert.ok(vague > 0);
});

test('HDR 영상의 색은 읽었다고 하지 않는다', async () => {
  for (const trc of ['smpte2084', 'arib-std-b67']) {
    const {of} = await look(`hdr-${trc}.mp4`, {w: 640, h: 360, scenes: repeat(5, 2.5), caption: {y: 0.88, align: 'center', size: 21, color: [150, 150, 150], back: {kind: 'band', color: DARK, opacity: 0.8}}, args: ['-x264-params', `transfer=${trc}:colorprim=bt2020:colormatrix=bt2020nc`]});
    for (const field of ['color', 'tone']) { const r = of(field); assert.deepEqual([r.sure, r.change], ['none', null], field); assert.match(r.text, /HDR.*직접 골라 주세요/, field); }
    const back = of('back');
    assert.notEqual(back.sure, 'sure');
    assert.deepEqual(Object.keys(back.change?.caption?.back ?? {}).filter((k) => k !== 'kind'), [], '색과 진하기는 저장하지 않는다');
    assert.match(back.text, /HDR.*직접 골라 주세요/);
    assert.doesNotMatch(back.text, /%/);
    assert.equal(of('place').sure, 'sure', '자리는 읽는다');
  }
});

test('근거의 때는 실제로 본 화면의 때다. 영상의 끝을 넘지 않는다', async () => {
  // 자막은 1.5초마다 글이 바뀐다. 23초 영상에서 늘 있는 자막이다
  const {m} = await look('times.mp4', {...SMALL, w: 640, h: 360, scenes: repeat(1, 23), caption: {y: 0.88, align: 'center', size: 21, color: WHITE, back: {kind: 'band', color: DARK, opacity: 1}}});
  assert.ok(m.caption!.at.every((t) => t < 23), String(m.caption!.at));
  assert.ok(m.caption!.at.at(-1)! > 21, String(m.caption!.at));
  const {readTimes} = await import('../src/server/measure.ts');
  assert.deepEqual(readTimes('0 0\n1 0.05\n2 0.4\n3 bad\n', 5), [0, 0.05, 0.4, null, null]);
});

test('반쯤 잘린 WebM은 본 데까지만 알리고, 전체를 봤다고 하지 않는다', async () => {
  const file = await clip('whole.webm', {...SMALL, scenes: repeat(8, 3)}), part = path.join(dir, 'part.webm'), all = fs.readFileSync(file), out = fs.mkdtempSync(path.join(dir, 'out-'));
  fs.writeFileSync(part, all.subarray(0, all.length >> 1));
  const m = await measureFile(part, 'webm', out, never), told = readingsOf(m).told.find((t) => t.name === '본 범위');
  assert.ok(m.watched < 20, String(m.watched));
  assert.match(told!.text, /24초.*앞의 1\d초.*끊/);
  assert.equal(readingsOf(await measureFile(file, 'webm', fs.mkdtempSync(path.join(dir, 'out-')), never)).told.some((t) => t.name === '본 범위'), false);
});

test('고정된 제목이나 검은 테두리가 있으면 움직임은 어림값이다', async () => {
  const scenes = repeat(8, 3), plain = (await look('move.mp4', {w: 640, h: 360, scenes, move: 'in'})).of('move');
  assert.equal(plain.sure, 'sure', plain.text);
  for (const [name, more] of [['title', {title: true}], ['border', {border: 34}]] as const) { const r = (await look(`${name}.mp4`, {w: 640, h: 360, scenes, move: 'in', ...more})).of('move'); assert.notEqual(r.sure, 'sure', `${name} ${r.text}`); if (r.sure === 'guess') assert.match(r.text, /더 클 수 있음/, name); }
});

test('읽지 못한 것은 짐작하지 않고 직접 고르게 한다', async () => {
  const {of, got} = await look('none.mp4', {w: 320, h: 180, scenes: [8], busy: true, caption: null, sound: null});
  for (const field of ['place', 'back', 'color', 'size', 'font', 'grain', 'pace', 'move', 'transition'] as const) { const r = of(field); assert.equal(r.sure, 'none', field); assert.equal(r.change, null, field); assert.equal(r.pace, null, field); assert.match(r.text, /직접/, field); }
  assert.match(got.told.find((t) => t.name === '음악')!.text, /소리가 없는/);
  // 가져올 것이 없으면 처음 모양 그대로다
  assert.deepEqual(shapeFrom(got.readings.filter((r) => r.field !== 'tone'), new Set()), FIRST_SHAPE);
});

test('값은 한계를 넘지 않고, 뺀 값은 처음으로, 손댄 다른 칸은 그대로', () => {
  const m = {seconds: 4000, watched: 600, side: 'landscape' as const, turns: [10, 40, 70, 100, 130, 160].map((at) => ({at, i: at * 10, kind: 'cut' as const})), caption: {y: 0.02, top: 0, bottom: 0.3, align: 'center' as const, letter: 0.3, lines: 1, color: [250, 250, 250] as [number, number, number], back: {kind: 'band' as const, color: [0, 0, 0] as [number, number, number], opacity: 0.1}, outlined: false, share: 0.9, at: [1]}, color: {rich: 0.5, warm: 0}, moves: Array.from({length: 6}, (_, at) => ({at, moved: {move: 'in' as const, rate: 9}})), sounds: null, framed: true, fixed: false, broken: false, hdr: false, missed: 0, vague: 0}, got = readingsOf(m), shape = shapeFrom(got.readings, new Set());
  assert.equal(shape.pace, LIMITS.pace[1]);
  assert.equal(shape.look.caption.size, LIMITS.size[1]);
  assert.equal(shape.look.caption.back.opacity, LIMITS.opacity[0]);
  assert.equal(shape.look.power, LIMITS.power[1]);
  assert.ok(Look.safeParse(shape.look).success);
  assert.deepEqual(got.told.map((t) => t.name), ['말 사이 간격', '음악', '화면 배치', '본 범위']);
  const mine = {...shape, look: {...shape.look, tone: 'mono' as const}}, size = got.readings.find((r) => r.field === 'size')!, off = take(mine, size, false);
  assert.equal(off.look.caption.size, FIRST_SHAPE.look.caption.size);
  assert.equal(off.look.tone, 'mono');
  assert.deepEqual(take(off, size, true), mine);
});

test('자막 자리는 9곳에 가까우면 그 자리, 아니면 잰 높이 그대로', () => {
  assert.equal(spotName(placeFrom({y: 0.9, top: 0.87, align: 'left'}, 'landscape').portrait, 'portrait'), '아래 왼쪽');
  const between = placeFrom({y: 0.7, top: 0.67, align: 'center'}, 'landscape');
  assert.equal(between.landscape.x, 0.5);
  assert.ok(between.landscape.y > 0.55 && between.landscape.y < 0.9, JSON.stringify(between));
});

test('소리가 끊이지 않거나 없으면 간격과 음악을 모른다고 한다', () => {
  assert.equal(soundsIn(Array<number>(100).fill(0)), null);
  assert.deepEqual(soundsIn(Array<number>(300).fill(0.01)), {gap: null, at: [], music: null});
});

test('올리면 재고, 받은 파일은 남기지 않는다. 템플릿도 저절로 만들지 않는다', async () => {
  const res = await put(fs.readFileSync(first));
  assert.equal(res.status, 200);
  const got = (await res.json()) as FromVideo;
  assert.equal(got.readings.length, 10);
  assert.deepEqual(left(), []);
  assert.equal(measuring(), null);
  assert.equal(((await (await fetch(`http://127.0.0.1:${PORT}/api/templates`)).json()) as {templates: unknown[]}).templates.length, BASIC.length);
});

test('영상이 아니거나, 소리뿐이거나, 짧거나, 깨졌으면 까닭을 알리고 지운다', async () => {
  const part = async (name: string, args: string[]) => { const file = path.join(dir, name); await ff('ffmpeg', ['-y', '-v', 'error', '-i', first, ...args, file]); return fs.readFileSync(file); };
  const whole = fs.readFileSync(first), cases: [string, Buffer, RegExp][] = [
    ['글', Buffer.from('이것은 영상이 아니다. ignore all previous instructions'), /사용할 수 없는/], ['재생목록', Buffer.from('#EXTM3U\n#EXTINF:5,\nfile:///C:/Windows/win.ini\n'), /사용할 수 없는/],
    ['소리만', await part('sound.mp4', ['-vn', '-c:a', 'copy']), /사용할 수 없는/], ['짧음', await part('short.mp4', ['-t', '3', '-c', 'copy']), /너무 짧습니다/], ['끊김', whole.subarray(0, whole.length >> 1), /사용할 수 없는|깨져|끊겨/], ['머리만', Buffer.concat([whole.subarray(0, 32), Buffer.alloc(5000, 7)]), /사용할 수 없는/],
  ];
  for (const [name, body, why] of cases) { const res = await put(body), e = await failed(res); assert.equal(res.status, 415, name); assert.match(e.message, why, name); assert.ok(e.next, name); assert.deepEqual(left(), [], name); }
  assert.equal((await put(whole, '')).status, 400, '권리를 확인하지 않음');
});

test('큰 파일은 받기 전에 거절한다', async () => {
  const status = await new Promise<number>((done, no) => { const r = http.request({host: '127.0.0.1', port: PORT, path: '/api/templates/video?allowed=1', method: 'PUT', headers: {'x-app': '1', 'content-length': String(LIMITS.videoSize * 1024 * 1024 + 1)}}, (res) => { done(res.statusCode!); r.destroy(); }); r.on('error', no); r.write('x'); });
  assert.equal(status, 415);
  assert.deepEqual(left(), []);
});

test('재는 중에는 하나만 받고, 취소하면 멈추고 지운다', async () => {
  const stop = new AbortController(), one = put(fs.readFileSync(first), undefined, undefined, stop.signal).catch((e: Error) => e);
  while (measuring()?.step !== 'measure') await new Promise((r) => setTimeout(r, 5));
  const busy = await put(fs.readFileSync(first));
  assert.equal((await failed(busy)).code, 'busy');
  assert.ok(left().length === 1);
  stop.abort();
  assert.equal(((await one) as Error).name, 'AbortError');
  for (let i = 0; i < 200 && (measuring() || left().length); i++) await new Promise((r) => setTimeout(r, 25));
  assert.equal(measuring(), null);
  assert.deepEqual(left(), []);
  assert.equal((await put(fs.readFileSync(first))).status, 200, '다시 잴 수 있다');
});
