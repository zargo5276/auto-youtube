import assert from 'node:assert/strict';
import {spawnSync} from 'node:child_process';
import {createHash} from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import {after, before, test} from 'node:test';
import {setTimeout as wait} from 'node:timers/promises';
import {spotOf} from '../src/look.ts';
import {ff, measureLoudness} from '../src/server/ffmpeg.ts';
import {checkedFrame} from '../src/video/layout.ts';
import {changesOf, signsOf, type Try} from '../src/video/rows.ts';
import {open} from './browser.ts';
import {filmPage, offOf, type Film} from './film-page.ts';
import {filmProps} from './film-props.ts';
import {read} from './mix-check.ts';
import {turned} from './phone.ts';
import {ready, type Ready} from './ready.ts';
import {removeFolder} from './start-app.ts';
import {SONG_HZ, toneFile} from './tone.ts';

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

test('완성하면 영상과 자료, 대본, 음성, 출처, 근거가 알아볼 이름으로 한 폴더에 모인다. 폴더를 열고 ZIP으로 받는다', async () => {
  const p = await get(id), base = path.join(app.data, 'projects', id), kept = path.join(base, '완성본'), title = p.project.title.replace(/[\\/:*?"<>|]/g, ' ').trim(), read = (name: string) => fs.readFileSync(path.join(kept, name), 'utf8');
  assert.ok(!p.job.log.some((l: any) => l.text.includes('모으지 못했습니다')));
  assert.deepEqual(fs.readdirSync(kept).sort(), [`${title}.mp4`, `${title}.srt`, '대본.txt', '사실 확인 근거.txt', '업로드 설명.txt', '음성', '자료', '자료 출처.txt'].sort());
  for (const l of p.script.lines) assert.ok(read('대본.txt').includes(l.text) && read('대본.txt').startsWith('\ufeff'), l.text);
  const pictures = fs.readdirSync(path.join(kept, '자료')).sort(), voices = fs.readdirSync(path.join(kept, '음성')).sort();
  assert.deepEqual([...new Set(pictures.flatMap((f) => f.split(' ')[0]!.split(',')))].sort(), p.view.board.map((_: any, i: number) => String(i + 1).padStart(2, '0')));
  assert.deepEqual([voices.length, voices[0]!.slice(0, 3)], [p.script.lines.length, '01 ']);
  assert.ok(read('자료 출처.txt').replaceAll('\r\n', '\n').includes(p.credit_text));
  assert.match(read('사실 확인 근거.txt'), /대본을 쓸 때 본 자료: .+\r\n    https:\/\//);
  assert.equal(fs.statSync(path.join(kept, `${title}.mp4`)).nlink, 1, '원본과 이어지지 않은 복사본이다');
  assert.ok(fs.readFileSync(path.join(kept, `${title}.mp4`)).equals(fs.readFileSync(path.join(base, 'render', 'film.mp4'))));

  const {files} = await ok('POST', `/projects/${id}/keep`, {open: true});
  assert.equal(files, 6 + pictures.length + voices.length);
  assert.ok(fs.readFileSync(path.join(app.data, 'opened.txt'), 'utf8').trim().endsWith(path.join(id, '완성본')));
  assert.equal((await app.call('POST', `/projects/${id}/keep`, {open: true, folder: 'C:/'})).status, 400, '폴더의 자리는 받지 않는다');
  assert.equal((await app.call('POST', '/projects/20200101-none/keep', {open: true})).status, 404);

  const res = await fetch(`${app.url}/api/media/${id}/keep.zip`), bytes = Buffer.from(await res.arrayBuffer()), zip = path.join(r.dir, 'kept.zip'), out = path.join(r.dir, 'unzipped');
  assert.equal(bytes.length, Number(res.headers.get('content-length')));
  assert.match(decodeURIComponent(res.headers.get('content-disposition')!), /\.zip$/);
  fs.writeFileSync(zip, bytes);
  // 윈도 탐색기와 같은 .NET으로 풀어 본다. 풀면서 CRC도 맞춰 본다
  const {status, stderr} = spawnSync('powershell.exe', ['-NoProfile', '-Command', 'Add-Type -A System.IO.Compression.FileSystem; [IO.Compression.ZipFile]::ExtractToDirectory($env:ZIP, $env:OUT)'], {env: {...process.env, ZIP: zip, OUT: out}, encoding: 'utf8'});
  assert.equal(status, 0, stderr);
  const all = fs.readdirSync(kept, {recursive: true, withFileTypes: true}).filter((f) => f.isFile()).map((f) => path.relative(kept, path.join(f.parentPath, f.name)));
  assert.equal(all.length, files);
  for (const f of all) assert.ok(fs.readFileSync(path.join(kept, f)).equals(fs.readFileSync(path.join(out, title, f))), f);

  // 직접 넣은 파일은 남고, 이름을 바꾸면 우리 파일만 새 이름이 된다. 복제한 영상에는 담지 않는다
  fs.writeFileSync(path.join(kept, '내 메모.txt'), '메모');
  await ok('PATCH', `/projects/${id}`, {title: '새: 제목?'});
  await ok('POST', `/projects/${id}/keep`, {open: true});
  assert.deepEqual(fs.readdirSync(kept).filter((f) => /\.mp4$|메모/.test(f)).sort(), ['내 메모.txt', '새 제목.mp4']);
  await ok('PATCH', `/projects/${id}`, {title: p.project.title});
  const copy = await ok('POST', `/projects/${id}/copy`);
  assert.ok(!fs.existsSync(path.join(app.data, 'projects', copy.id ?? copy.project.id, '완성본')));
});

test('장면 하나를 바꾸면 그 구간만 다시 만든다. 다시 쓴 설명은 고친 글을 덮지 않는다', async () => {
  const p = await get(id), old = times(), s = p.view.board[0], {pick} = p.scenes.scenes[0];
  await ok('PATCH', `/projects/${id}`, {publish: {...p.project.publish, description: '내가 쓴 설명', by: 'user'}});
  await ok('PATCH', `/projects/${id}/scenes`, [{id: s.id, motion: p.scenes.scenes[0].motion === 'out' ? 'in' : 'out'}]);
  assert.ok(pick && !(await get(id)).view.watched);
  // 고친 뒤 다시 만들기 전에는 완성할 때 모아 둔 것을 그대로 둔다
  const listed = () => fs.readdirSync(path.join(app.data, 'projects', id, '완성본', '자료')), before = listed();
  await ok('POST', `/projects/${id}/keep`, {open: true});
  assert.deepEqual(listed(), before);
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
  const told = async (file: string) => JSON.parse((await ff('ffprobe', ['-v', 'error', '-show_entries', 'format_tags=comment', '-of', 'json', file])).stdout).format.tags?.comment as string;
  assert.match(await told(path.join(folder(), 'film.mp4')), /^AI로 만든 음성이 들어 있습니다\. 영상 작업실에서 만듦\./, '예비 방식도 파일에 AI 표시를 넣는다');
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
  assert.deepEqual(fs.readdirSync(folder()).filter((f) => !/^(film\.(mp4|srt|json)|kept\.json|[0-9a-f]{16}\.mp4(\.json)?)$/.test(f)), []);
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

/* ───────── 영상의 모양 ───────── */

const lookFilm = async <T>(p: string, run: (film: Film) => Promise<T>, big = false) => { const film = await filmPage(path.join(r.dir, 'look'), {files: path.join(app.data, 'projects', p), big}); try { return await run(film); } finally { await film.close(); } };
const edit = (p: string, change: object) => ok('PATCH', `/projects/${p}/edit`, change);

test('1.0의 영상: 여는 것은 파일을 고치지 않고, 모양을 고쳤다 되돌리면 지문도 화면도 픽셀까지 그대로다', async () => {
  const p = await make(), base = path.join(app.data, 'projects', p), files = () => fs.readdirSync(base, {recursive: true, encoding: 'utf8'}).filter((f) => fs.statSync(path.join(base, f)).isFile()).sort().map((f) => `${f} ${createHash('sha256').update(fs.readFileSync(path.join(base, f))).digest('hex')}`);
  r.toOld(p, {caption_size: 1.15, transition: {kind: 'dis', seconds: 0.5}});
  const saved = files(), was = await get(p);
  await ok('GET', '/home');
  assert.deepEqual(files(), saved);
  assert.deepEqual([was.edit.look.caption.size, was.edit.look.transition.scene.kind, was.edit.template], [1.15, 'dis', null]);
  assert.ok(was.scenes.scenes.every((s: any) => s.motion === null && s.transition === null && s.look === null), '베껴 둔 값은 전체를 따른다');
  await lookFilm(p, async (film) => {
    const shoot = async () => { const props = filmProps(await get(p)); await film.open(props); return (await film.frames(props.timeline.scenes.flatMap((s) => [s.from + 3, checkedFrame(s)]))).map((b) => createHash('sha256').update(b).digest('hex')); }, old = await shoot();
    await edit(p, {look: {...was.edit.look, tone: 'mono'}});
    const now = await get(p);
    assert.notEqual(now.view.film.from, was.view.film.from);
    assert.ok(fs.readdirSync(path.join(base, 'history')).some((f) => f.startsWith('1.0-')), '고치기 전의 파일을 남긴다');
    assert.ok((await shoot()).some((h, i) => h !== old[i]));
    await edit(p, {look: was.edit.look});
    assert.deepEqual([(await get(p)).view.film.from, await shoot()], [was.view.film.from, old]);
  });
});

test('AI 요청에서 안내하는 장면과 픽셀이 달라진 장면이 같다', async () => {
  const p = await make(), was = await get(p), {look} = was.edit, ids = was.view.board.map((b: any) => b.id) as string[], place = {landscape: spotOf(1, 'landscape'), portrait: spotOf(1, 'portrait')}, photo = was.view.board.findIndex((b: any, i: number) => i > 0 && was.media.media.find((m: any) => m.id === was.scenes.scenes[i].pick)?.kind === 'photo');
  const list: [string, Try][] = [
    ['자막을 위로', {look: {...look, caption: {...look.caption, place}}}], ['흑백', {look: {...look, tone: 'mono'}}], ['출처 끄기', {look: {...look, credit: false}}], ['움직이지 않기', {look: {...look, move: 'none'}}],
    ['겹치며 넘어가기', {look: {...look, transition: {scene: {kind: 'dis', seconds: 0.5}, section: {kind: 'dis', seconds: 0.5}}}}], ['두 장면만 자막 숨기기', {scenes: [ids[0]!, ids[2]!].map((id) => ({id, look: {place: {landscape: null, portrait: null}, hidden: true, marks: []}}))}], ['사진 하나만 축소', {scenes: [{id: ids[photo]!, motion: 'out'}]}],
  ];
  await lookFilm(p, async (film) => {
    const shoot = async (change: Try = {}) => { const props = filmProps(was, change), {scenes} = props.timeline; await film.open(props); const all = await film.frames(scenes.flatMap((s) => [s.from + 4, s.from + Math.round(s.frames * 0.45), s.from + Math.round(s.frames * 0.75)])); return new Map(scenes.map((s, i) => [s.id, all.slice(i * 3, i * 3 + 3).map((b) => createHash('sha256').update(b).digest('hex')).join()])); };
    const old = await shoot();
    for (const [name, change] of list) {
      const now = await shoot(change), seen = ids.filter((id) => now.get(id) !== old.get(id)), told = changesOf(signsOf(was), signsOf(was, change)).map((x) => x.id);
      assert.deepEqual([told.length > 0, told], [true, seen], name);
    }
  });
});

test('자막은 미리보기와 mp4에서 2픽셀 안으로 같은 자리에 있고 배경도 같다. 배경 여섯 가지', async () => {
  const p = await make(), look = {...(await get(p)).edit.look, grain: false}, left = (await get(p)).view.board.filter((b: any) => b.why);
  if (left.length) await ok('PATCH', `/projects/${p}/scenes`, left.map((b: any) => ({id: b.id, kept: b.print, sure: true})));
  const {file} = await (await fetch(`${app.url}/api/projects/${p}/images`, {method: 'PUT', headers: {'x-app': '1'}, body: fs.readFileSync(path.join(import.meta.dirname, '../docs/design/media/s65-10971.jpg'))})).json() as {file: string};
  const backs = [['none', 7], ['shadow', 0], ['band', 1], ['box', 5], ['line', 6], ['image', 8]] as const;
  await lookFilm(p, async (film) => {
    for (const [kind, spot] of backs) {
      await edit(p, {look: {...look, caption: {...look.caption, place: {...look.caption.place, landscape: spotOf(spot, 'landscape')}, back: {...look.caption.back, kind, file: kind === 'image' ? file : null, opacity: 0.8}}}});
      await watch(p);
      const {job, film: made} = await render(p);
      assert.deepEqual([job.state, job.error, made?.problems, made?.way], ['done', null, [], 'web'], kind);
      const props = filmProps(await get(p)), s = props.timeline.scenes[2]!, frame = checkedFrame(s);
      await film.open(props);
      const text = (await film.draw(frame)).find((t) => t.role === 'caption')!, png = path.join(r.dir, 'preview.png');
      await film.page.screenshot({path: png, clip: {x: 0, y: 0, width: 1920, height: 1080}});
      const best = await offOf(r.dir, png, path.join(folder(p), 'film.mp4'), text, {width: 1920, height: 1080}, frame / 30);
      assert.ok(Math.abs(best.x) <= 2 && Math.abs(best.y) <= 2 && best.far < 6, `${kind} ${JSON.stringify(best)}`);
    }
  }, true);
});

/* ───────── 음악과 효과음 ───────── */

/** 이 높이의 소리가 20ms마다 얼마나 큰가 */
const track = (wave: Float32Array, rate: number, hz: number) => { const n = rate / 50; return Array.from({length: Math.floor(wave.length / n)}, (_, k) => { let c = 0, s = 0; for (let i = k * n; i < (k + 1) * n; i++) { const a = (2 * Math.PI * hz * i) / rate; c += wave[i]! * Math.cos(a); s += wave[i]! * Math.sin(a); } return (2 * Math.hypot(c, s)) / n; }); };

test('음악과 효과음: 두 방식의 완성본과, 브라우저에서 실제로 나는 미리보기의 소리가 시각과 크기까지 같다', async () => {
  set({});
  await again();
  const p = await make(), base = await get(p), HIT = 3000, wav = (name: string) => path.join(r.dir, name), left = base.view.board.filter((b: any) => b.why);
  if (left.length) await ok('PATCH', `/projects/${p}/scenes`, left.map((b: any) => ({id: b.id, kept: b.print, sure: true})));
  toneFile(wav('music.wav'), 6, SONG_HZ, () => 0.2, 44100, 2); toneFile(wav('hit.wav'), 0.4, HIT, () => 0.4);
  const add = async (name: string, kind: string) => ((await (await fetch(`${app.url}/api/projects/${p}/sounds?${new URLSearchParams({kind, allowed: '1', info: JSON.stringify({title: `시험 ${name}`, author: '만든이', page_url: 'https://example.com/a', license: 'cc-by-4.0', terms: '', content_id: 'no', received: '2026-12-31'})})}`, {method: 'PUT', headers: {'x-app': '1'}, body: new Uint8Array(fs.readFileSync(wav(`${name}.wav`)))})).json()) as {id: string}).id, song = await add('music', 'music'), hit = await add('hit', 'effect');
  await edit(p, {music: [{id: song, row: {sections: null, start: 0, below: 14, fade_in: 1, fade_out: 2, duck: true}}], effects: [{scene: base.view.board[2].id, at: 'start', row: {sound: hit}}], gaps: [{id: base.script.lines[0].id, gap: 1.5}]});
  const heard = async (name: string) => { await ff('ffmpeg', ['-y', '-v', 'error', '-i', path.join(folder(p), 'film.mp4'), '-vn', '-ar', '48000', '-c:a', 'pcm_s16le', wav(name)]); return read(wav(name)); };
  await watch(p);
  const {job, film, credit_text} = await render(p);
  assert.deepEqual([job.state, job.error, film?.problems, film?.way], ['done', null, [], 'web']);
  assert.ok(credit_text.includes('시험 music') && credit_text.includes('시험 hit'));
  assert.ok(fs.readdirSync(path.join(app.data, 'projects', p, '완성본', '음악')).length === 1);
  const web = await heard('film-web.wav'), loud = await measureLoudness(path.join(folder(p), 'film.mp4'));
  console.log(`  완성본 ${loud.input_i} LUFS, ${loud.input_tp} dBTP, 음악 ${JSON.stringify(film.measured.music)}`);
  assert.ok(Math.abs(Number(loud.input_i) + 14) < 1 && Number(loud.input_tp) <= -1.5, JSON.stringify(loud));

  // 미리보기가 스피커로 보내는 소리를 그대로 받는다
  const {browser, page} = await open(app.url);
  let preview: Float32Array, rate: number;
  try {
    await page.addInitScript(() => {
      const w = window as any, connect = AudioNode.prototype.connect as any; w.taps = [];
      (AudioNode.prototype as any).connect = function (this: AudioNode, to: any, ...rest: any[]) {
        if (to instanceof AudioDestinationNode && !w.busy) {
          w.busy = true;
          let tap = w.taps.find((t: any) => t.ctx === this.context);
          if (!tap) { const node = (this.context as AudioContext).createScriptProcessor(4096, 1, 1); tap = {ctx: this.context, node, all: []}; node.onaudioprocess = (e) => { tap.all.push([e.playbackTime, new Float32Array(e.inputBuffer.getChannelData(0))]); }; connect.call(node, to); w.taps.push(tap); }
          connect.call(this, tap.node); w.busy = false;
        }
        return connect.call(this, to, ...rest);
      };
    });
    await page.goto(`${app.url}/p/${p}/edit`);
    await page.getByRole('button', {name: '처음부터 보기'}).waitFor(); await page.waitForLoadState('networkidle'); await page.waitForTimeout(1500);
    await page.getByRole('button', {name: '처음부터 보기'}).click();
    await page.waitForTimeout((film.seconds + 2) * 1000);
    const got = await page.evaluate(() => (window as any).taps.map((t: any) => { const n = t.all.reduce((s: number, x: any) => s + x[1].length, 0), out = new Int16Array(n); let at = 0; for (const [, x] of t.all) { for (let i = 0; i < x.length; i++) out[at + i] = Math.max(-1, Math.min(1, x[i])) * 32767; at += x.length; } let text = ''; const b = new Uint8Array(out.buffer); for (let i = 0; i < b.length; i += 30000) text += String.fromCharCode(...b.subarray(i, i + 30000)); return {rate: t.ctx.sampleRate, text: btoa(text)}; })) as {rate: number; text: string}[];
    assert.equal(got.length, 1, `소리가 나가는 곳 ${got.length}개`);
    const raw = Buffer.from(got[0]!.text, 'base64'); rate = got[0]!.rate; preview = Float32Array.from({length: raw.length / 2}, (_, i) => raw.readInt16LE(i * 2) / 32767);
  } finally { await browser.close(); }
  const parts = (wave: Float32Array, hz: number) => { const [voice, song, hit] = [1000, SONG_HZ, HIT].map((f) => track(wave, hz, f)) as [number[], number[], number[]], from = voice.findIndex((x) => x > Math.max(...voice) / 2); return {voice: voice.slice(from), song: song.slice(from), hit: hit.slice(from)}; };
  const a = parts(preview, rate), b = parts(web, 48000), top = (x: number[]) => [...x].sort((m, n) => n - m)[Math.floor(x.length / 4)]!, on = (x: number[]) => x.findIndex((v) => v > Math.max(...x) / 2), dB = (x: number) => 20 * Math.log10(x);
  const same = dB(top(b.voice) / top(a.voice));
  // 화면이 한두 장 늦게 그려지면 커지고 작아지는 것도 그만큼 늦는다. 그 늦음을 재고, 맞춘 뒤의 크기를 견준다
  const best = [0, 1, 2, 3, 4, 5].map((late) => { const off: number[] = []; for (let k = 0; k < Math.min(b.song.length, a.song.length - late, (film.seconds - 0.3) * 50); k++) if (b.song[k]! > 0.004) off.push(Math.abs(dB(b.song[k]! / Math.max(1e-6, a.song[k + late]!)) - same)); return {late, count: off.length, off: off.sort((m, n) => m - n)[Math.floor(off.length * 0.95)]!}; }).sort((m, n) => m.off - n.off)[0]!, hits = dB(Math.max(...b.hit) / Math.max(...a.hit)) - same;
  console.log(`  미리보기와 완성본: 음악의 크기 차이 ${best.off.toFixed(2)}dB 안(${best.count}칸의 95%), 크기가 따라오는 늦음 ${best.late * 20}ms, 효과음 ${hits.toFixed(2)}dB, 효과음의 시각 ${on(a.hit) * 20}ms와 ${on(b.hit) * 20}ms`);
  assert.ok(best.count > 400 && best.off < 1, JSON.stringify(best)); assert.ok(Math.abs(hits) < 1, `${hits}`); assert.ok(Math.abs(on(a.hit) - on(b.hit)) <= 2);

  // 예비 방식
  for (const f of fs.readdirSync(folder(p)).filter((f) => /^[0-9a-f]{16}\.mp4$/.test(f))) fs.rmSync(path.join(folder(p), f));
  set({stall: 0.05});
  await again();
  const backup = await render(p);
  assert.deepEqual([backup.job.state, backup.job.error, backup.film.way, backup.film.problems], ['done', null, 'backup', []]);
  // 두 방식은 같은 파일을 저마다 AAC로 압축하므로 파형이 아니라 높이마다의 크기를 견준다
  const other = parts(await heard('film-backup.wav'), 48000), far = (['voice', 'song', 'hit'] as const).map((k) => { const all = b[k].flatMap((x, i) => (x > 0.004 && i < other[k].length ? [Math.abs(dB(x / Math.max(1e-6, other[k][i]!)))] : [])).sort((m, n) => m - n); return all[Math.floor(all.length * 0.95)]!; });
  console.log(`  두 방식의 크기 차이(95%): 음성 ${far[0]!.toFixed(2)}, 음악 ${far[1]!.toFixed(2)}, 효과음 ${far[2]!.toFixed(2)}dB`);
  assert.ok(far.every((x) => x < 0.5) && Math.abs(on(other.hit) - on(b.hit)) <= 1, `${far}`);
});
