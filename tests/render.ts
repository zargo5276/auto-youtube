import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import {after, before, test} from 'node:test';
import {setTimeout as wait} from 'node:timers/promises';
import {ff} from '../src/server/ffmpeg.ts';
import {turned} from './phone.ts';
import {ready, type Ready} from './ready.ts';
import {removeFolder} from './start-app.ts';

/** 영상 만들기: 숨은 Edge로 구간마다 만들고 붙인다. 구간은 4초로 줄이고, 밖으로 나가는 길은 막아 둔다 */
let r: Ready, {app, ok, get, done, make} = {} as Ready, id = '';
const set = (mode: object) => fs.writeFileSync(path.join(r.dir, 'film.json'), JSON.stringify({part: 4, ...mode}));
const again = async () => { await app.kill(); const {startApp} = await import('./start-app.ts'); Object.assign(app, await startApp(r.dir, 24372)); };
const folder = (p = id) => path.join(app.data, 'projects', p, 'render'), render = async (p = id) => { await ok('POST', `/projects/${p}/job`, {kind: 'render'}); return done(p); };
const watch = (p = id) => ok('POST', `/projects/${p}/confirm`, {what: 'watched'});
const times = () => Object.fromEntries(fs.readdirSync(folder()).filter((f) => /^[0-9a-f]{16}\.mp4$/.test(f)).map((f) => [f, fs.statSync(path.join(folder(), f)).mtimeMs]));
/** 그 때의 화면을 작은 흑백 그림으로 */
const picture = async (file: string, at: number) => { const out = path.join(r.dir, 'frame.raw'); await ff('ffmpeg', ['-y', '-v', 'error', '-ss', String(at), '-i', file, '-frames:v', '1', '-vf', 'scale=320:180,format=gray', '-c:v', 'rawvideo', '-f', 'image2', out]); return fs.readFileSync(out); };

before(async () => {
  r = await ready(24372, {lines: 4, find: true}); ({app, ok, get, done, make} = r);
  set({});
  await again();
  id = await make();
  const p = await get(id);
  // 앞의 두 장면은 휴대폰을 돌려 찍은 사진과 영상이다. 기본 방식과 예비 방식의 화면을 견줄 때 함께 본다
  const phone = {jpg: path.join(r.dir, 'phone.jpg'), mp4: path.join(r.dir, 'phone.mp4')};
  await ff('ffmpeg', ['-y', '-v', 'error', '-i', path.join(import.meta.dirname, '../src/web/sample/s65-23485.jpg'), '-vf', 'scale=720:1280', '-frames:v', '1', phone.jpg]);
  fs.writeFileSync(phone.jpg, turned(fs.readFileSync(phone.jpg)));
  await ff('ffmpeg', ['-y', '-v', 'error', '-display_rotation', '90', '-i', path.join(r.dir, 'clip.mp4'), '-c', 'copy', phone.mp4]);
  for (const [i, file] of [phone.jpg, phone.mp4].entries()) {
    const {id: media} = await (await fetch(`${app.url}/api/projects/${id}/files?name=${path.basename(file)}&allowed=1`, {method: 'PUT', headers: {'x-app': '1'}, body: fs.readFileSync(file)})).json() as {id: string};
    await ok('POST', `/projects/${id}/scenes/${p.view.board[i].id}/pick`, {media});
  }
  const left = (await get(id)).view.board.filter((b: any) => b.why);
  if (left.length) await ok('PATCH', `/projects/${id}/scenes`, left.map((b: any) => ({id: b.id, kept: b.print, sure: true})));
});
after(async () => { await app?.kill(); if (r) removeFolder(r.dir); });

test('미리보기를 마치지 않았거나 빈 메모리가 모자라면 시작하기 전에 알린다', async () => {
  const start = async () => { const {status, body} = await app.call('POST', `/projects/${id}/job`, {kind: 'render'}); return [status, body.error?.message]; };
  assert.deepEqual(await start(), [409, '전체 미리보기를 마치지 않았습니다']);
  await watch();
  set({free: 0.4});
  assert.deepEqual(await start(), [409, '빈 메모리가 부족합니다. 지금 0.4GB, 필요한 양 1.1GB']);
  assert.equal((await get(id)).job?.kind, 'find', '일을 시작하지 않았다');
  set({});
});

test('멈추면 만든 구간은 남고, 이어서 하면 남은 구간만 만든다. 파일, 자막, 설명, 출처가 나온다', async () => {
  await ok('POST', `/projects/${id}/job`, {kind: 'render'});
  for (let i = 0; i < 1200 && !(fs.existsSync(folder()) && Object.keys(times()).length); i++) await wait(50);
  await app.call('DELETE', `/projects/${id}/job`);
  assert.equal((await done(id)).job.state, 'canceled');
  const first = times();
  assert.ok(Object.keys(first).length >= 1);
  assert.deepEqual(fs.readdirSync(path.join(app.data, 'temp')).filter((f) => f.startsWith('edge-')), [], '숨은 브라우저의 폴더를 지웠다');
  const p = await render(), {film, view} = p, all = times();
  assert.equal(p.job.state, 'done', JSON.stringify(p.job.error));
  for (const f of Object.keys(first)) assert.equal(all[f], first[f], '만든 구간을 다시 만들지 않았다');
  assert.ok(film.parts.length >= 3, `구간 ${film.parts.length}개`);
  assert.deepEqual([film.way, film.why, film.problems, film.frames, p.state.status, p.state.page], ['web', null, [], Math.round(view.total * 30), 'done', 'done']);
  const probe = JSON.parse((await ff('ffprobe', ['-v', 'error', '-count_frames', '-show_entries', 'stream=codec_type,nb_read_frames,duration', '-of', 'json', path.join(folder(), 'film.mp4')])).stdout).streams;
  assert.equal(Number(probe.find((s: any) => s.codec_type === 'video').nb_read_frames), film.frames, '장면이 모자라거나 겹치지 않는다');
  assert.ok(Math.abs(Number(probe.find((s: any) => s.codec_type === 'audio').duration) - film.seconds) < 0.05);
  const srt = fs.readFileSync(path.join(folder(), 'film.srt'), 'utf8'), said = srt.split('\n').filter((l) => l && !/^\d+$|-->/.test(l)).join('').replace(/\s/g, '');
  assert.equal(said, p.script.lines.map((l: any) => l.text).join('').replace(/\s/g, ''), '자막 파일에 대사가 빠짐없이 있다');
  assert.equal(p.project.publish.description, '1965년, 우주 비행사가 샌드위치를 몰래 가져갔습니다.');
  const used = new Set(p.scenes.scenes.map((s: any) => s.pick));
  for (const m of p.media.media.filter((m: any) => used.has(m.id))) assert.ok(p.credit_text.includes(m.title) && (m.drawn || p.credit_text.includes(m.license)), m.title);
});

test('다운로드: 제목으로 된 이름, 자막과 출처, 끊어 받기', async () => {
  const res = await fetch(`${app.url}/api/media/${id}/film/mp4?save=1`, {headers: {range: 'bytes=0-99'}});
  assert.equal(res.status, 206);
  assert.match(decodeURIComponent(res.headers.get('content-disposition')!), /attachment; filename\*=UTF-8''.+\.mp4$/);
  assert.equal((await res.arrayBuffer()).byteLength, 100);
  assert.match(await (await fetch(`${app.url}/api/media/${id}/film/srt`)).text(), /00:00:00,000 --> /);
  assert.match(await (await fetch(`${app.url}/api/media/${id}/film/credits?save=1`)).text(), /자료 출처/);
  assert.equal((await fetch(`${app.url}/api/render/없는암호`)).status, 404);
});

test('장면 하나를 바꾸면 그 구간만 다시 만든다. 다시 쓴 설명은 고친 글을 덮지 않는다', async () => {
  const p = await get(id), old = times(), s = p.view.board[0], {pick} = p.scenes.scenes[0];
  await ok('PATCH', `/projects/${id}`, {publish: {...p.project.publish, description: '내가 쓴 설명', by: 'user'}});
  await ok('PATCH', `/projects/${id}/scenes`, [{id: s.id, motion: p.scenes.scenes[0].motion === 'out' ? 'in' : 'out'}]);
  assert.ok(pick && !(await get(id)).view.watched);
  await watch();
  const now = await render(), next = times();
  assert.equal(now.job.state, 'done', JSON.stringify(now.job.error));
  assert.equal(Object.keys(next).filter((f) => next[f] === old[f]).length, now.film.parts.length - 1);
  assert.equal(now.project.publish.description, '내가 쓴 설명');
  assert.equal((await ok('POST', `/projects/${id}/help`, {task: 'publish'})).publish.description, '1965년, 우주 비행사가 샌드위치를 몰래 가져갔습니다.');
  assert.equal((await get(id)).project.publish.description, '내가 쓴 설명', '제안만 하고 바꾸지 않는다');
});

test('숨은 브라우저가 두 번 멈추면 예비 방식으로 끝까지 만들고 까닭을 남긴다. 화면은 같다', async () => {
  const web = path.join(r.dir, 'web.mp4');
  fs.copyFileSync(path.join(folder(), 'film.mp4'), web);
  for (const f of Object.keys(times())) fs.rmSync(path.join(folder(), f));
  set({stall: 0.05});
  await again();
  const {film, job} = await render();
  assert.equal(job.state, 'done', JSON.stringify(job.error));
  assert.deepEqual([film.way, film.problems], ['backup', []]);
  assert.match(film.why, /^1번째 구간: /);
  assert.ok(job.log.some((l: any) => l.text.includes('예비 방식')));
  for (let at = 0.5; at < film.seconds; at += film.seconds / 8) {
    const [a, b] = [await picture(web, at), await picture(path.join(folder(), 'film.mp4'), at)], off = a.reduce((n, x, i) => n + Math.abs(x - b[i]!), 0) / a.length;
    assert.ok(off < 4, `${at.toFixed(1)}초의 화면이 ${off.toFixed(1)}만큼 다르다`);
  }
});

test('완성한 뒤 자료를 바꿔도 받는 출처는 그 영상의 것이다. 다시 만들면 바뀐다', async () => {
  const text = async () => (await fetch(`${app.url}/api/media/${id}/film/credits`)).text(), old = await text(), p = await get(id), s = p.view.board[2], used = new Set(p.scenes.scenes.map((x: any) => x.pick));
  const other = p.media.media.find((m: any) => m.kind === 'photo' && m.use !== 'ask' && !used.has(m.id) && !old.includes(`${m.title} /`));
  await ok('POST', `/projects/${id}/scenes/${s.id}/pick`, {media: other.id});
  const now = await get(id);
  assert.deepEqual([await text(), now.credit_text], [old, p.credit_text]);
  assert.ok(now.credits.some((c: any) => c.id === other.id) && !now.film_credits.some((c: any) => c.id === other.id));
});

test('점검하다 꺼지면 앞서 만든 영상이 그대로 남고, 다 만든 것으로 보이지 않는다', async () => {
  set({});
  await again();
  const file = path.join(folder(), 'film.mp4'), old = fs.readFileSync(file), {film} = await get(id);
  await watch();
  await ok('POST', `/projects/${id}/job`, {kind: 'render'});
  for (let i = 0; i < 4000 && (await get(id)).job.step !== '영상 점검'; i++) await wait(20);
  await again();
  const p = await get(id);
  assert.deepEqual([p.job.state, p.state.status, p.film.made], ['interrupted', 'stopped', film.made]);
  assert.ok(fs.readFileSync(file).equals(old), '기록과 영상이 짝이 맞는다');
  assert.equal((await render()).state.status, 'done');
  assert.deepEqual(fs.readdirSync(folder()).filter((f) => !/^(film\.(mp4|srt|json)|[0-9a-f]{16}\.mp4(\.json)?)$/.test(f)), []);
});

test('만들지 못하면 어느 장면인지, 디스크가 가득 찼는지 알린다', async () => {
  const p = await get(id), clip = p.media.media.find((m: any) => m.id === p.scenes.scenes[1].pick), asset = path.join(app.data, 'projects', id, 'assets', clip.file), good = fs.readFileSync(asset), parts = Object.keys(times());
  assert.equal(clip.kind, 'clip');
  const camera = path.join(r.dir, 'camera.mov');
  await ff('ffmpeg', ['-y', '-v', 'error', '-i', asset, '-c:v', 'prores_ks', camera]);
  fs.copyFileSync(camera, asset);
  assert.match((await render()).job.error.message, /^2번 장면, 자료 /);
  // 코덱을 보지 않던 때에 넣은 파일은 기록과 맞는다
  const sha = (value: string) => r.change(id, 'media', (d) => { d.media.find((m: any) => m.id === clip.id).sha256 = value; });
  sha(createHash('sha256').update(fs.readFileSync(asset)).digest('hex'));
  await watch();
  assert.deepEqual((await render()).job.error, {code: 'not_ready', message: '2번 장면의 영상 클립을 재생할 수 없습니다', next: '그 장면에서 다른 자료를 고르거나 파일을 다시 넣어 주세요.'});
  fs.writeFileSync(asset, good);
  sha(clip.sha256);
  await watch();
  for (const f of parts) fs.rmSync(path.join(folder(), f));
  await ok('POST', `/projects/${id}/job`, {kind: 'render'});
  for (let i = 0; i < 2000 && !fs.readdirSync(folder()).some((f) => /^[0-9a-f]{16}\.mp4\.part$/.test(f)); i++) await wait(10);
  fs.writeFileSync(path.join(r.dir, 'full.txt'), '');
  const {job} = await done(id);
  fs.rmSync(path.join(r.dir, 'full.txt'));
  assert.deepEqual([job.state, job.error?.message], ['failed', '디스크에 빈 공간이 없습니다']);
  assert.ok(!job.log.some((l: any) => l.text.includes('예비 방식')), '디스크 때문이면 예비 방식으로 넘어가지 않는다');
});
