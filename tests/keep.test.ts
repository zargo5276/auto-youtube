import assert from 'node:assert/strict';
import {spawnSync} from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import {after, before, test} from 'node:test';
import {ready, type Ready} from './ready.ts';
import {removeFolder} from './start-app.ts';

/** 완성본 폴더: 원본과 떨어져 있고, 이용자가 고친 것을 덮지 않고, 옛 영상을 지금 것으로 내주지 않는다. 완성 파일은 글자로 대신한다 */
let r: Ready, {ok, get, change, make} = {} as Ready;
before(async () => { r = await ready(24377, {lines: 4, find: true}); ({ok, get, change, make} = r); });
after(async () => { await r?.app.kill(); if (r) removeFolder(r.dir); });

const base = (id: string) => path.join(r.app.data, 'projects', id), kept = (id: string, ...at: string[]) => path.join(base(id), '완성본', ...at), read = (file: string) => fs.readFileSync(file, 'utf8');
/** 영상을 만든 것처럼 적는다 */
const film = async (id: string, bytes: string, from?: string) => {
  const p = await get(id), dir = path.join(base(id), 'render');
  fs.mkdirSync(dir, {recursive: true});
  // 앱도 새로 만든 파일로 바꿔 놓는다. 같은 파일에 덮어쓰지 않는다
  fs.rmSync(path.join(dir, 'film.mp4'), {force: true});
  fs.writeFileSync(path.join(dir, 'film.mp4'), bytes);
  fs.writeFileSync(path.join(dir, 'film.srt'), `자막 ${bytes}`);
  fs.writeFileSync(path.join(dir, 'film.json'), JSON.stringify({v: 1, from: from ?? p.view.film.from, seconds: p.view.total, frames: Math.round(p.view.total * 30), size: bytes.length, made: new Date().toISOString(), way: 'web', why: null, took: 1, problems: [], measured: {}, credits: p.credits, parts: []}));
};
const keep = (id: string, open = true) => r.app.call('POST', `/projects/${id}/keep`, {open});
const zip = async (id: string) => { const res = await fetch(`${r.app.url}/api/media/${id}/keep.zip`); return {status: res.status, bytes: Buffer.from(await res.arrayBuffer())}; };
const video = (id: string) => fs.readdirSync(kept(id)).filter((f) => f.endsWith('.mp4'));
const move = async (id: string) => { const p = await get(id), s = p.scenes.scenes[0]; await ok('PATCH', `/projects/${id}/scenes`, [{id: s.id, motion: s.motion === 'out' ? 'pan' : 'out'}]); };

test('완성본의 파일을 덮어써 편집해도 원본 자료, 음성, 영상은 그대로다', async () => {
  const id = await make();
  await film(id, '영상 하나');
  assert.equal((await keep(id)).status, 200);
  const all = (dir: string) => fs.readdirSync(path.join(base(id), dir), {recursive: true, withFileTypes: true}).filter((f) => f.isFile()).map((f) => path.join(f.parentPath, f.name)), old = new Map(['assets', 'thumbs', 'voice'].flatMap(all).concat(path.join(base(id), 'render/film.mp4')).map((f) => [f, fs.readFileSync(f)]));
  // 그림판처럼 같은 파일에 그대로 덮어쓴다
  for (const f of all('완성본')) fs.writeFileSync(f, '이용자가 고침', {flag: 'r+'});
  for (const [f, bytes] of old) assert.ok(fs.readFileSync(f).equals(bytes), path.relative(base(id), f));
});

test('윈도가 다른 두 파일에 같은 번호를 줘도 새 영상으로 바꾼다', async () => {
  const id = await make();
  await film(id, '영상 하나');
  await keep(id);
  await film(id, '새로 만든 영상');
  // 번호가 2의 53제곱을 넘으면 stat의 숫자가 뭉개져 서로 같아진다
  const code = `import fs from 'node:fs'; const real = fs.statSync; fs.statSync = (...a) => { const s = real(...a); if (s) s.ino = 9007199254740992; return s; }; const {keepFilm} = await import(${JSON.stringify(new URL('../src/server/keep.ts', import.meta.url).href)}); await keepFilm(${JSON.stringify(id)});`;
  const {status, stderr} = spawnSync(process.execPath, ['--input-type=module', '-e', code], {env: {...process.env, DATA_DIR: r.app.data, ENV_FILE: path.join(r.dir, '.env')}, encoding: 'utf8'});
  assert.equal(status, 0, stderr);
  assert.deepEqual(video(id).map((f) => read(kept(id, f))), ['새로 만든 영상']);
});

test('모으지 못했으면 옛 영상을 내주지 않고 까닭을 알리며, 다시 모으면 지금 영상이 나온다', async () => {
  const id = await make();
  await film(id, '영상 하나');
  await keep(id);
  // 새 영상을 만들었지만 모으지 못한 채로 장면을 고쳤다
  await film(id, '영상 둘');
  await move(id);
  assert.equal((await keep(id)).status, 200);
  assert.deepEqual(video(id).map((f) => read(kept(id, f))), ['영상 둘'], '옛 영상이 나가지 않는다');
  // 그 뒤에 바뀐 대본과 자료는 이 영상의 것이라고 할 수 없다
  assert.deepEqual([(await get(id)).kept.partial, fs.existsSync(kept(id, '대본.txt'))], [true, false]);
  const good = await zip(id);
  assert.ok(good.bytes.includes('영상 둘') && !good.bytes.includes('영상 하나'));

  await film(id, '영상 셋');
  fs.renameSync(kept(id), `${kept(id)} 옮김`);
  fs.writeFileSync(kept(id), '폴더가 있을 자리에 파일이 있다');
  const {status, body} = await keep(id);
  assert.ok(status >= 400 && body.error.next, JSON.stringify(body));
  assert.ok((await zip(id)).status >= 400);
  assert.equal((await get(id)).kept.error.message, body.error.message, '완성 화면이 까닭을 보인다');
  fs.rmSync(kept(id));
  assert.equal((await keep(id)).status, 200);
  assert.deepEqual([(await get(id)).kept.error, video(id).map((f) => read(kept(id, f)))], [null, ['영상 셋']]);
});

test('이용자가 고친 글과 직접 넣은 파일은 덮지 않고, 새것은 다른 이름으로 쓴다', async () => {
  const id = await make();
  await film(id, '영상');
  fs.mkdirSync(kept(id), {recursive: true});
  fs.writeFileSync(kept(id, '자료 출처.txt'), '내가 먼저 넣은 글');
  await keep(id);
  assert.equal(read(kept(id, '자료 출처.txt')), '내가 먼저 넣은 글');
  assert.match(read(kept(id, '자료 출처 (2).txt')), /자료 출처/);
  fs.writeFileSync(kept(id, '대본.txt'), '내가 고친 대본');
  await keep(id);
  await keep(id);
  assert.equal(read(kept(id, '대본.txt')), '내가 고친 대본');
  assert.match(read(kept(id, '대본 (2).txt')), /\[/);
  assert.ok(!fs.existsSync(kept(id, '대본 (3).txt')) && !fs.existsSync(kept(id, '자료 출처 (3).txt')), '누를 때마다 늘지 않는다');
  // 제목을 바꾸면 우리가 쓴 영상만 새 이름이 되고, 고친 자막은 남는다
  const srt = fs.readdirSync(kept(id)).find((f) => f.endsWith('.srt'))!;
  fs.writeFileSync(kept(id, srt), '내가 고친 자막');
  await ok('PATCH', `/projects/${id}`, {title: '새 제목'});
  await keep(id);
  assert.deepEqual([video(id), read(kept(id, srt)), fs.existsSync(kept(id, '새 제목.srt'))], [['새 제목.mp4'], '내가 고친 자막', true]);
  assert.deepEqual(fs.readdirSync(kept(id), {recursive: true}).filter((f) => String(f).endsWith('.part')), []);
});

test('제목이 점이나 이모지로 끝나도 폴더로 풀리고 받을 수 있다', async () => {
  const id = await make();
  await film(id, '영상');
  const root = async (title: string) => { await ok('PATCH', `/projects/${id}`, {title}); const {status, bytes} = await zip(id); assert.equal(status, 200, title); return bytes.subarray(30, 30 + bytes.readUInt16LE(26)).toString().split('/')[0]; };
  assert.equal(await root('끝에 점...'), '끝에 점');
  assert.equal(await root('..'), '영상');
  assert.equal(await root('con'), '_con');
  assert.equal(await root(`${'가'.repeat(79)}🗼탑`), `${'가'.repeat(79)}🗼`);
  assert.equal((await fetch(`${r.app.url}/api/media/${id}/film/mp4?save=1`)).status, 200);
});

test('1.0에서 신문 배치로 완성한 영상은 고쳤다고 하지 않고, 사실대로 알리고, 모두 모은다', async () => {
  const id = await make();
  r.toOld(id);
  assert.equal((await get(id)).view.film_was, null);
  r.toOld(id, {layout: 'paper'});
  const {view} = await get(id);
  assert.ok(view.film_was && view.film_was !== view.film.from);
  await film(id, '신문 영상', view.film_was);
  assert.equal((await get(id)).state.status, 'done');
  await keep(id);
  assert.deepEqual([video(id).map((f) => read(kept(id, f))), fs.existsSync(kept(id, '대본.txt')), (await get(id)).kept.partial], [['신문 영상'], true, false]);
  await move(id);
  assert.notEqual((await get(id)).state.status, 'done');
});

test('완성한 뒤 요청을 적어만 두고 모양을 고쳐도, 할 일은 편집이라고 알린다', async () => {
  const id = await make();
  await film(id, '영상');
  assert.equal((await get(id)).state.page, 'done');
  change(id, 'scenes', (d) => { for (const s of d.scenes) Object.assign(s, {sure: true}); });
  change(id, 'project', (d) => { d.confirmed.asks.from = '0000000000000000'; });
  await ok('PATCH', `/projects/${id}/edit`, {look: {...(await get(id)).edit.look, tone: 'mono'}});
  assert.deepEqual([(await get(id)).view.asked, (await get(id)).state.page, (await get(id)).state.status], [false, 'edit', 'ing']);
});
