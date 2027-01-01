import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import {after, before, test} from 'node:test';
import {ff} from '../src/server/ffmpeg.ts';
import {measureWav, writeWav} from '../src/server/loudness.ts';
import type {SoundInfo} from '../src/schema.ts';
import {ready, type Ready} from './ready.ts';
import {removeFolder, startApp} from './start-app.ts';
import {SONG_HZ, toneFile} from './tone.ts';

/** 음원 올리기, 저장, 출처, 완성본 폴더. 시험용 음악은 계산으로 만든다 */
let r: Ready, {ok, get, change, make, toOld} = {} as Ready;
before(async () => {
  r = await ready(24391, {lines: 7, find: true}); ({ok, get, change, make, toOld} = r);
  toneFile(at('song.wav'), 8, SONG_HZ, () => 0.2, 44100, 2); toneFile(at('hit.wav'), 0.4, 600, (t) => 0.4 * Math.exp(-t * 8));
  for (const [name, codec] of [['song.mp3', 'libmp3lame'], ['song.aac', 'aac'], ['song.ogg', 'vorbis'], ['song-opus.ogg', 'libopus']] as const) await ff('ffmpeg', ['-y', '-v', 'error', '-i', at('song.wav'), ...(codec === 'vorbis' ? ['-strict', '-2'] : []), '-c:a', codec, at(name)]).catch((e: unknown) => console.log(`  ${name}: 이 FFmpeg로 만들 수 없어 건너뜀 (${String((e as Error).message).split('\n')[1]?.slice(0, 80)})`));
  await ff('ffmpeg', ['-y', '-v', 'error', '-i', at('song.wav'), '-c:a', 'aac', '-f', 'mp4', at('song.m4a')]);
});
after(async () => { await r?.app.kill(); if (r) removeFolder(r.dir); });

const at = (name: string) => path.join(r.dir, name), folder = (id: string, ...more: string[]) => path.join(r.app.data, 'projects', id, ...more);
const info = (more: Partial<SoundInfo> = {}): SoundInfo => ({title: '잔잔한 배경곡', author: '', page_url: null, license: 'youtube', terms: '', content_id: 'no', ai: 'no', received: '2026-12-31', ...more});
async function put(url: string, body: Buffer | string) { const res = await fetch(`${r.app.url}/api${url}`, {method: 'PUT', headers: {'x-app': '1'}, body: typeof body === 'string' ? body : new Uint8Array(body)}); return {status: res.status, body: await res.json() as any}; }
const add = (id: string, file: Buffer | string, more: Partial<SoundInfo> = {}, kind = 'music', allowed = '1') => put(`/projects/${id}/sounds?${new URLSearchParams({kind, allowed, info: JSON.stringify(info(more))})}`, typeof file === 'string' ? fs.readFileSync(at(file)) : file);
const edit = (id: string, change: object) => r.app.call('PATCH', `/projects/${id}/edit`, change);
const print = (id: string) => fs.readdirSync(folder(id), {recursive: true, encoding: 'utf8'}).filter((f) => fs.statSync(folder(id, f)).isFile()).sort().map((f) => `${f} ${createHash('sha256').update(fs.readFileSync(folder(id, f))).digest('hex')}`);
const FULL = {sections: null, start: 0, below: 16, fade_in: 1, fade_out: 3, duck: true};

test('MP3, M4A, AAC, WAV, OGG를 받아 48kHz로 풀어 둔다. 이름은 한글 그대로다', async () => {
  const id = await make(), was = (await get(id)).view.film.from;
  for (const name of ['song.mp3', 'song.m4a', 'song.aac', 'song.wav', 'song.ogg', 'song-opus.ogg'].filter((n) => fs.existsSync(at(n)))) {
    const {status, body} = await add(id, name, {title: `노래 ${name}`});
    assert.equal(status, 200, `${name} ${JSON.stringify(body)}`);
    const s = (await get(id)).sounds.find((x: any) => x.id === body.id), wav = await measureWav(folder(id, 'sounds', s.file));
    assert.equal(s.title, `노래 ${name}`); assert.ok(Math.abs(s.seconds - 8) < 0.12, `${name} ${s.seconds}초`); assert.ok(Math.abs(wav.seconds - s.seconds) < 0.001);
    assert.ok(fs.readFileSync(folder(id, 'sounds', s.original)).equals(fs.readFileSync(at(name))), '올린 그대로도 둔다'); assert.ok(s.levels.length >= s.seconds - 0.1 && s.levels.length < s.seconds + 1);
    console.log(`  ${name}: ${s.seconds.toFixed(3)}초, ${s.lufs} LUFS`);
  }
  assert.ok(!fs.readdirSync(folder(id, 'sounds')).some((f) => /\.(part|out)/.test(f)));
  assert.equal((await get(id)).view.film.from, was, '올리기만 한 음악은 영상을 바꾸지 않는다');
  const again = await add(id, 'song.mp3', {title: '새 제목'}), all = (await get(id)).sounds;
  assert.equal(all.filter((s: any) => s.title === '새 제목').length, 1); assert.equal(again.body.id, 's1');
  const url = `${r.app.url}/api/media/${id}/sound/s1`, part = await fetch(url, {headers: {range: 'bytes=100-199'}}), whole = await fetch(url);
  assert.equal(part.status, 206); assert.equal((await part.arrayBuffer()).byteLength, 100); assert.equal(whole.headers.get('content-type'), 'audio/wav'); await whole.body?.cancel();
  for (const bad of ['s99', '..%2Fproject.json', 'project']) assert.ok([400, 404].includes((await fetch(`${r.app.url}/api/media/${id}/sound/${bad}`)).status), bad);
  assert.equal((await fetch(`${r.app.url}/api/media/effect/tok`)).status, 200); assert.equal((await fetch(`${r.app.url}/api/media/effect/make`)).status, 404);
});

test('쓸 수 없는 파일과 조건은 까닭과 함께 거절하고 아무것도 남기지 않는다', async () => {
  const id = await make(), mp3 = fs.readFileSync(at('song.mp3')), m4a = fs.readFileSync(at('song.m4a'));
  toneFile(at('silent.wav'), 6, 500, () => 0); toneFile(at('short.wav'), 2, 500);
  const wrong: [string, Promise<{status: number; body: any}>, RegExp][] = [
    ['글', add(id, Buffer.from('소리가 아님')), /사용할 수 없는/], ['빈 파일', add(id, Buffer.alloc(0)), /비어|올바르지/], ['재생 목록', add(id, Buffer.from('#EXTM3U\nfile:///C:/Windows/win.ini')), /사용할 수 없는/],
    ['영상', add(id, fs.readFileSync(at('clip.mp4'))), /사용할 수 없는/], ['머리만 MP3', add(id, Buffer.concat([mp3.subarray(0, 4), Buffer.alloc(5000, 7)])), /사용할 수 없는|깨져|짧습니다|끊겨|들어 있지/], ['반쪽 M4A', add(id, m4a.subarray(0, m4a.length / 2)), /사용할 수 없는|깨져|끊겨/],
    ['무음', add(id, 'silent.wav'), /들어 있지 않은/], ['2초 음악', add(id, 'short.wav'), /짧습니다/], ['8초 효과음', add(id, 'song.wav', {}, 'effect'), /깁니다/],
    ['NC', add(id, 'song.wav', {license: 'cc-nc'}), /넣을 수 없습니다/], ['SA라고 적음', add(id, 'song.wav', {license: 'other', terms: 'CC BY-SA 4.0'}), /넣을 수 없습니다/], ['출처 없는 CC BY', add(id, 'song.wav', {license: 'cc-by-4.0'}), /꼭 적어야/],
    ['확인 안 함', add(id, 'song.wav', {}, 'music', '0'), /올바르지/], ['이상한 주소', add(id, 'song.wav', {page_url: 'javascript:alert(1)'}), /올바르지/],
  ];
  for (const [name, sent, why] of wrong) { const {status, body} = await sent; assert.ok(status >= 400 && status < 500, `${name} ${status}`); assert.match(body.error.message, why, name); assert.ok(body.error.next.length > 5, name); }
  assert.deepEqual((await get(id)).sounds, []); assert.deepEqual(fs.existsSync(folder(id, 'sounds')) ? fs.readdirSync(folder(id, 'sounds')) : [], []);
});

test('바뀐 칸만 저장하고, 두 창의 변경이 함께 남고, 틀린 것은 하나도 쓰지 않는다', async () => {
  const id = await make(), {body: {id: song}} = await add(id, 'song.mp3'), scene = (await get(id)).view.board[1].id;
  assert.equal((await edit(id, {music: [{id: song, row: {below: 12}}]})).status, 409, '넣지 않은 음악의 한 칸');
  assert.equal((await edit(id, {music: [{id: song, row: FULL}]})).status, 200);
  await edit(id, {music: [{id: song, row: {below: 12}}]}); await edit(id, {music: [{id: song, row: {fade_out: 5}}], effects: [{scene, at: 'start', row: {sound: 'tok'}}]});
  const now = (await get(id)).edit;
  assert.deepEqual(now.music, [{...FULL, id: song, below: 12, fade_out: 5}]); assert.deepEqual(now.effects, [{scene, at: 'start', sound: 'tok', below: 10}]);
  const saved = print(id);
  for (const bad of [{music: [{id: song, row: {below: 9}}]}, {music: [{id: song, row: {fade_in: 9}}]}, {music: [{id: 's77', row: FULL}]}, {effects: [{scene: 'zz', at: 'start', row: {sound: 'tok'}}]}, {effects: [{scene, at: 'start', row: {sound: song}}]}, {effects: [{scene, at: 'start', row: {sound: 'bang'}}]}, {look: {grain: false}, music: [{id: 's77', row: FULL}]}]) assert.ok((await edit(id, bad)).status >= 400, JSON.stringify(bad));
  assert.deepEqual(print(id), saved);
  assert.equal((await r.app.call('DELETE', `/projects/${id}/sounds/${song}`)).status, 409, '넣은 음악은 지우지 않는다');
  await edit(id, {music: [{id: song, row: null}], effects: [{scene, at: 'start', row: null}]});
  const empty = await get(id); assert.deepEqual([empty.edit.music, empty.edit.effects], [[], []]); assert.equal(empty.sounds.length, 1, '되돌릴 수 있게 파일은 남긴다');
  assert.equal((await r.app.call('DELETE', `/projects/${id}/sounds/${song}`)).status, 200); assert.deepEqual(fs.readdirSync(folder(id, 'sounds')), []);
});

test('음악과 효과음이 없으면 완성 표시가 그대로고, 넣으면 바뀌었다가 빼면 돌아온다. 1.0의 영상은 여는 것만으로 바뀌지 않는다', async () => {
  const id = await make();
  toOld(id);
  const files = print(id), was = (await get(id)).view.film.from;
  await r.app.call('GET', `/projects/${id}/loudness`);
  assert.deepEqual(print(id), files);
  const {body: {id: song}} = await add(id, 'song.mp3'), scene = (await get(id)).view.board[2].id;
  assert.ok(!fs.existsSync(folder(id, 'edit.json')), '올리기만 하면 모양의 파일은 만들지 않는다');
  await edit(id, {music: [{id: song, row: FULL}]});
  const one = (await get(id)).view.film.from; assert.notEqual(one, was);
  await edit(id, {effects: [{scene, at: 'start', row: {sound: 'pen'}}]}); assert.notEqual((await get(id)).view.film.from, one);
  await edit(id, {music: [{id: song, row: {sections: []}}], effects: [{scene, at: 'start', row: null}]}); assert.equal((await get(id)).view.film.from, was, '나는 곳이 없는 음악은 영상을 바꾸지 않는다');
});

test('출처는 완성 화면과 설명, 완성본 폴더에 함께 나온다', async () => {
  const id = await make(), {body: {id: song}} = await add(id, 'song.mp3', {title: '봄: 산책', author: '김작곡', license: 'cc-by-4.0', page_url: 'https://example.com/spring'}), {body: {id: hit}} = await add(id, 'hit.wav', {title: '직접 녹음', license: 'own'}, 'effect'), p = await get(id);
  assert.equal((await put(`/projects/${id}/sounds/${song}/proof`, '이용 허락: 상업 이용 가능')).status, 200); assert.equal((await put(`/projects/${id}/sounds/${song}/proof`, Buffer.from([0, 1, 2, 255]))).status, 415);
  await edit(id, {music: [{id: song, row: FULL}], effects: [{scene: p.view.board[1].id, at: 'start', row: {sound: hit}}, {scene: p.view.board[0].id, at: 'start', row: {sound: 'tok'}}]});
  const now = await get(id), mine = now.credits.filter((c: any) => ['music', 'effect'].includes(c.source));
  assert.deepEqual(mine.map((c: any) => [c.title, c.by, c.license, c.license_url, c.url, c.starts[0]]), [['봄: 산책', '김작곡', 'CC BY 4.0', 'https://creativecommons.org/licenses/by/4.0/', 'https://example.com/spring', 0], ['직접 녹음', null, '직접 만듦', null, null, mine[1].starts[0]]]);
  assert.match(now.credit_text, /음악: 봄: 산책 \/ 김작곡 \/ CC BY 4\.0 https:\/\/example\.com\/spring https:\/\/creativecommons/); assert.match(now.credit_text, /크기를 조절했습니다/);
  fs.mkdirSync(folder(id, 'render'), {recursive: true}); fs.writeFileSync(folder(id, 'render/film.mp4'), '영상'); fs.writeFileSync(folder(id, 'render/film.srt'), '자막');
  fs.writeFileSync(folder(id, 'render/film.json'), JSON.stringify({v: 1, from: now.view.film.from, seconds: 10, frames: 300, size: 6, made: new Date().toISOString(), way: 'web', why: null, took: 1, problems: [], measured: {}, credits: now.credits, parts: []}));
  await ok('POST', `/projects/${id}/keep`, {open: true});
  assert.deepEqual([...fs.readdirSync(folder(id, '완성본/음악')), ...fs.readdirSync(folder(id, '완성본/효과음'))].sort(), ['봄 산책 - 김작곡 이용 허락.txt', '봄 산책 - 김작곡.mp3', '직접 녹음.wav'].sort());
  assert.match(fs.readFileSync(folder(id, '완성본/자료 출처.txt'), 'utf8'), /봄: 산책/);
});

test('파일이 없어지거나 표가 깨져도 영상은 열리고, 만들기 전에 알린다', async () => {
  const id = await make(), {body: {id: song}} = await add(id, 'song.mp3'), other = (await add(id, 'song.wav', {title: '둘째'})).body.id;
  await edit(id, {music: [{id: song, row: FULL}, {id: other, row: {...FULL, sections: []}}]});
  fs.rmSync(folder(id, 'sounds', (await get(id)).sounds[0].file));
  assert.deepEqual((await get(id)).lost_sounds, [song]);
  assert.equal((await edit(id, {music: [{id: other, row: {below: 20}}]})).status, 200, '다른 소리는 고칠 수 있다');
  assert.equal((await add(id, 'song.mp3')).body.id, song); assert.deepEqual((await get(id)).lost_sounds, [], '같은 파일을 다시 넣으면 살아난다');
  fs.writeFileSync(folder(id, 'sounds.json'), '{깨짐');
  const p = await get(id); assert.deepEqual(p.sounds, []); assert.deepEqual(p.lost_sounds.sort(), [song, other].sort());
  assert.equal((await edit(id, {music: [{id: song, row: null}, {id: other, row: null}]})).status, 200, '빼면 다시 만들 수 있다'); assert.deepEqual((await get(id)).lost_sounds, []);
  assert.equal(fs.readFileSync(folder(id, 'sounds.json'), 'utf8'), '{깨짐', '깨진 표를 덮어쓰지 않는다');
});

/* ───────── 독립 검사에서 나온 것 ───────── */

const job = (id: string, kind: string, options: object = {}) => r.job(id, kind, options), TMP = '0123456789abcdef';
/** 완성한 영상이 있는 것처럼 만든다 */
async function finish(id: string) {
  const now = await get(id);
  fs.mkdirSync(folder(id, 'render'), {recursive: true}); fs.writeFileSync(folder(id, 'render/film.mp4'), '영상'); fs.writeFileSync(folder(id, 'render/film.srt'), '자막');
  fs.writeFileSync(folder(id, 'render/film.json'), JSON.stringify({v: 1, from: now.view.film.from, seconds: 10, frames: 300, size: 6, made: new Date().toISOString(), way: 'web', why: null, took: 1, problems: [], measured: {}, credits: now.credits, parts: []}));
}

test('지운 음원의 번호는 다시 쓰지 않는다. 마지막 번호가 없던 때의 파일도 열린다', async () => {
  const id = await make(), one = (await add(id, 'song.mp3')).body.id;
  assert.equal((await r.app.call('DELETE', `/projects/${id}/sounds/${one}`)).status, 200);
  const two = (await add(id, 'song.wav')).body.id; assert.notEqual(two, one);
  change(id, 'sounds', (d) => { delete d.last_sound; });
  assert.equal((await get(id)).sounds.length, 1); assert.equal((await add(id, 'song.m4a')).body.id, 's3');
});

test('대본을 새로 쓰면 효과음을, 구성을 새로 쓰면 음악의 구간을 비우고, 이전 대본으로 가면 함께 돌아온다', async () => {
  const id = await make(), a = (await add(id, 'song.mp3')).body.id, b = (await add(id, 'song.wav')).body.id, p = await get(id), section = p.script.lines[0].section_id, effects = [{scene: p.view.board[0].id, at: 'start', sound: 'tok', below: 10}];
  await edit(id, {music: [{id: a, row: FULL}, {id: b, row: {...FULL, sections: [section]}}], effects: [{scene: effects[0]!.scene, at: 'start', row: {sound: 'tok'}}]});
  await job(id, 'script', {again: true});
  const one = await get(id); assert.equal(one.job.state, 'done', JSON.stringify(one.job.error)); assert.ok(one.view.board.some((x: any) => x.id === effects[0]!.scene), '새 장면이 같은 번호를 쓴다');
  assert.deepEqual(one.edit.effects, []); assert.deepEqual(one.edit.music.map((m: any) => m.sections), [null, [section]], '구성이 그대로면 구간도 그대로다');
  await ok('POST', `/projects/${id}/script/swap`); assert.deepEqual((await get(id)).edit.effects, effects);
  await ok('POST', `/projects/${id}/script/swap`); assert.deepEqual((await get(id)).edit.effects, []);
  await ok('POST', `/projects/${id}/script/swap`);
  await job(id, 'outline'); assert.deepEqual((await get(id)).edit.music.map((m: any) => m.sections), [null, []], '모든 구간에 나오던 곡은 그대로 두고 고른 구간만 비운다');
  // 구성만 바꾼 뒤에 넣은 효과음도 되돌아올 때 남는다
  const later = {scene: p.view.board[1].id, at: 'start', row: {sound: 'pen'}}; await edit(id, {effects: [later]});
  await job(id, 'script', {again: true}); assert.deepEqual((await get(id)).edit.effects, []);
  await ok('POST', `/projects/${id}/script/swap`);
  const back = (await get(id)).edit; assert.deepEqual(back.music.map((m: any) => m.sections), [null, [section]]); assert.deepEqual(back.effects.map((x: any) => x.sound), ['tok', 'pen']);
  await ok('POST', `/projects/${id}/paste`, {text: '새로 붙여넣은 첫 문장입니다.\n\n둘째 문단입니다.'});
  const pasted = (await get(id)).edit; assert.deepEqual([pasted.effects, pasted.music.map((m: any) => m.sections)], [[], [null, []]]);
});

test('길이가 어림값인 MP3는 막지 않고 알린다. 길이가 적힌 파일이 끊겼으면 막는다', async () => {
  const id = await make();
  // 소리가 없는 앞은 작게 담겨, 앞부분으로 어림한 길이가 실제보다 길다
  const noise = writeWav(at('noise.wav'), 44100, 1); for (let s = 0; s < 12; s++) noise.write(Float32Array.from({length: 44100}, () => (s < 6 ? 0 : 0.4) * (Math.random() * 2 - 1))); noise.close();
  for (const [name, more] of [['vbr.mp3', ['-write_xing', '0']], ['xing.mp3', []]] as const) await ff('ffmpeg', ['-y', '-v', 'error', '-i', at('noise.wav'), '-c:a', 'libmp3lame', '-q:a', '0', ...more, at(name)]);
  const told = Number((await ff('ffprobe', ['-v', 'error', '-show_entries', 'format=duration', '-of', 'csv=p=0', at('vbr.mp3')])).stdout); console.log(`  어림한 길이 ${told}초`); assert.ok(told > 14, '이 시험이 쓰는 파일은 어림값이 길어야 한다');
  const {status, body} = await add(id, 'vbr.mp3'); assert.equal(status, 200, JSON.stringify(body)); assert.equal(body.unsure, true);
  assert.equal((await add(id, 'xing.mp3')).body.unsure, false);
  const whole = fs.readFileSync(at('xing.mp3')), cut = await add(id, whole.subarray(0, Math.round(whole.length * 0.6))); assert.equal(cut.status, 415); assert.match(cut.body.error.message, /끊겨/);
});

test('올리는 중에는 복사하지 않고, 끊으면 아무것도 남지 않고, 남은 조각은 복사하지도 두지도 않는다', async () => {
  const id = await make(), bytes = fs.readFileSync(at('song.wav')), stop = new AbortController();
  let more = () => {};
  const body = new ReadableStream<Uint8Array>({start(c) { c.enqueue(new Uint8Array(bytes.subarray(0, 5000))); more = () => c.enqueue(new Uint8Array(bytes.subarray(5000, 9000))); }});
  const sent = fetch(`${r.app.url}/api/projects/${id}/sounds?${new URLSearchParams({kind: 'music', allowed: '1', info: JSON.stringify(info())})}`, {method: 'PUT', headers: {'x-app': '1'}, body, duplex: 'half', signal: stop.signal} as RequestInit).catch(() => null);
  const parts = () => (fs.existsSync(folder(id, 'sounds')) ? fs.readdirSync(folder(id, 'sounds')) : []);
  for (let i = 0; i < 100 && !parts().length; i++) await new Promise((go) => setTimeout(go, 30));
  assert.equal(parts().length, 1); more();
  assert.equal((await r.app.call('POST', `/projects/${id}/copy`)).status, 409, '올리는 중');
  stop.abort(); await sent;
  for (let i = 0; i < 100 && parts().length; i++) await new Promise((go) => setTimeout(go, 30));
  assert.deepEqual([parts(), (await get(id)).sounds], [[], []]);
  for (const name of [`${TMP}.part`, `${TMP}.part.mp3`, `${TMP}.out.wav`]) fs.writeFileSync(folder(id, 'sounds', name), '조각');
  const copy = (await ok('POST', `/projects/${id}/copy`)).id; assert.deepEqual(fs.existsSync(folder(copy, 'sounds')) ? fs.readdirSync(folder(copy, 'sounds')) : [], []);
  await add(id, 'hit.wav', {}, 'effect'); const kept = parts().filter((f) => !f.startsWith(TMP));
  await r.app.kill(); r.app = await startApp(r.dir, 24391);
  assert.deepEqual(parts().sort(), kept.sort(), '켤 때 치운다');
});

test('완성한 뒤 음악의 출처만 고치면 다시 만들지 않아도 바뀌고, 뒤에 바꾼 다른 음악은 섞이지 않는다', async () => {
  const id = await make(), one = (await add(id, 'song.mp3', {title: '처음 제목'})).body.id;
  await edit(id, {music: [{id: one, row: FULL}]}); await finish(id);
  await ok('PATCH', `/projects/${id}/sounds/${one}`, {ai: 'yes'});
  await ok('PATCH', `/projects/${id}/sounds/${one}`, {title: '고친 제목', author: '박작곡'});
  assert.equal((await get(id)).sounds.find((s: any) => s.id === one).ai, 'yes', '다른 칸만 고쳐도 남는다');
  const now = await get(id); assert.equal(now.view.film.from, now.film.from, '출처는 화면에 그려지지 않아 완성 표시가 그대로다');
  assert.match(now.credit_text, /음악: 고친 제목 \/ 박작곡/);
  await ok('POST', `/projects/${id}/keep`, {open: true}); assert.match(fs.readFileSync(folder(id, '완성본/자료 출처.txt'), 'utf8'), /고친 제목/);
  const two = (await add(id, 'song.wav', {title: '다른 곡'})).body.id;
  await edit(id, {music: [{id: one, row: null}, {id: two, row: FULL}]});
  const after = await get(id); assert.notEqual(after.view.film.from, after.film.from); assert.match(after.credit_text, /고친 제목/); assert.doesNotMatch(after.credit_text, /다른 곡/);
  await ok('DELETE', `/projects/${id}/sounds/${one}`); assert.match((await get(id)).credit_text, /음악: 고친 제목/, '파일을 지워도 고친 출처가 남는다');
});

test('1.5초 쉬기로 바꾸기 전의 간격을 기억한다', async () => {
  const id = await make(), line = (await get(id)).script.lines[1].id, of = async () => { const {gap, gap_was} = (await get(id)).script.lines[1]; return [gap, gap_was]; };
  await edit(id, {gaps: [{id: line, gap: 0.6}]}); await edit(id, {gaps: [{id: line, gap: 1.5, was: 0.6}]}); assert.deepEqual(await of(), [1.5, 0.6]);
  const p = await get(id), sent = p.script.lines.map((l: any) => ({id: l.id, section_id: l.section_id, text: l.id === line ? `${l.text} 고침` : l.text, source_ids: l.source_ids, checked: l.checked, read_as: l.read_as, gap: l.gap}));
  assert.equal((await r.app.call('PUT', `/projects/${id}/lines`, {from: p.view.prints.lines, lines: sent})).status, 200); assert.deepEqual(await of(), [1.5, 0.6], '문장을 고쳐도 남는다');
  const next = await get(id); assert.equal((await r.app.call('PUT', `/projects/${id}/lines`, {from: next.view.prints.lines, lines: next.script.lines.map(({by: _, kind: __, ...l}: any) => l)})).status, 200, '화면이 받은 줄을 그대로 보낸다'); assert.deepEqual(await of(), [1.5, 0.6]);
  await edit(id, {gaps: [{id: line, gap: 0.6}]}); assert.deepEqual(await of(), [0.6, undefined]);
});

test('소리의 표가 깨졌을 때 새로 넣으면 깨진 것은 history에 남기고, 쓰던 번호는 피한다', async () => {
  const id = await make(), one = (await add(id, 'song.mp3')).body.id; await edit(id, {music: [{id: one, row: FULL}]});
  fs.writeFileSync(folder(id, 'sounds.json'), '{"last_sound": 7, 깨짐');
  assert.equal((await get(id)).sounds_broken, true);
  const {status, body} = await add(id, 'song.wav'); assert.equal(status, 200, JSON.stringify(body)); assert.equal(body.id, 's8');
  const kept = fs.readdirSync(folder(id, 'history')).find((f) => f.startsWith('sounds-'))!; assert.match(fs.readFileSync(folder(id, 'history', kept), 'utf8'), /깨짐/);
  const p = await get(id); assert.deepEqual([p.sounds_broken, p.lost_sounds], [false, [one]]);
});
