import assert from 'node:assert/strict';
import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import {after, before, test} from 'node:test';
import {setTimeout as wait} from 'node:timers/promises';
import {removeFolder, startApp, tempFolder} from './start-app.ts';

// 윈도가 다른 프로그램에 저절로 나눠 주는 범위(이 PC는 1024~15000)를 피한다
const PORT = 24381, dir = tempFolder();
let app: Awaited<ReturnType<typeof startApp>>;
before(async () => { fs.writeFileSync(path.join(dir, 'slow.txt'), ''); app = await startApp(dir, PORT); });
after(async () => { await app.kill(); removeFolder(dir); });

const make = async (topic = '시험 영상') => (await app.call('POST', '/projects', {topic, format: 'long'})).body.id as string;
const folder = (id: string) => path.join(app.data, 'projects', id);
/** fetch는 Host를 바꾸지 못하게 해서 직접 보낸다 */
const raw = (method: string, headers: Record<string, string>, at = '/api/home') => new Promise<{status: number; headers: http.IncomingHttpHeaders}>((done, fail) => {
  http.request({host: '127.0.0.1', port: PORT, path: at, method, headers}, (res) => { res.resume(); done({status: res.statusCode!, headers: res.headers}); }).on('error', fail).end();
});

test('다른 웹 페이지의 요청은 규칙마다 403이다', async () => {
  const ok = {host: `127.0.0.1:${PORT}`};
  assert.equal((await raw('GET', ok)).status, 200);
  assert.equal((await raw('GET', {host: `evil.example:${PORT}`})).status, 403, '다른 Host');
  assert.equal((await raw('GET', {host: '127.0.0.1:80'})).status, 403, '다른 포트');
  assert.equal((await raw('GET', {...ok, origin: 'https://evil.example'})).status, 403, '다른 Origin');
  assert.equal((await raw('GET', {...ok, origin: 'null'})).status, 403, '빈 Origin');
  for (const site of ['cross-site', 'same-site']) assert.equal((await raw('GET', {...ok, 'sec-fetch-site': site})).status, 403, site);
  assert.equal((await raw('GET', {...ok, 'sec-fetch-site': 'same-origin', origin: `http://127.0.0.1:${PORT}`})).status, 200);
  assert.equal((await raw('POST', ok, '/api/open')).status, 403, 'x-app이 없음');
  assert.equal((await raw('OPTIONS', {...ok, origin: 'https://evil.example', 'access-control-request-method': 'POST'})).status, 403, 'CORS 확인');
  assert.equal((await raw('GET', {host: 'evil.example'}, '/')).status, 403, '화면 파일도 같다');
  const {headers} = await raw('GET', ok);
  assert.match(String(headers['content-security-policy']), /default-src 'self'/);
  assert.equal(headers['access-control-allow-origin'], undefined);
  assert.equal(fs.existsSync(path.join(app.data, 'opened.txt')), false);
});

test('만들고, 고치고, 껐다 켜도 남아 있다', async () => {
  const id = await make('  껐다 켜기  ');
  assert.match(id, /^\d{8}-[a-z0-9]{4}$/);
  let project = (await app.call('PATCH', `/projects/${id}`, {detail: '메모', format: 'short', target_seconds: 45})).body.project;
  assert.deepEqual([project.title, project.topic, project.target_seconds], ['껐다 켜기', '껐다 켜기', 45]);
  project = (await app.call('PATCH', `/projects/${id}`, {format: 'long'})).body.project;
  assert.equal(project.target_seconds, 30, '고를 수 없는 길이는 처음 값으로');
  project = (await app.call('PATCH', `/projects/${id}`, {topic: '새 주제'})).body.project;
  assert.equal(project.title, '새 주제', '제목을 고치기 전에는 주제를 따라간다');
  await app.call('PATCH', `/projects/${id}`, {title: '내가 지은 이름'});
  project = (await app.call('PATCH', `/projects/${id}`, {topic: '또 다른 주제'})).body.project;
  assert.equal(project.title, '내가 지은 이름');
  await app.kill();
  app = await startApp(dir, PORT);
  assert.deepEqual((await app.call('GET', `/projects/${id}`)).body.project, project);
  assert.deepEqual(JSON.parse(fs.readFileSync(path.join(folder(id), 'project.json'), 'utf8')), project);
});

test('틀린 값과 이상한 번호는 거절한다', async () => {
  const id = await make();
  for (const body of [{title: ' '}, {format: 'square'}, {format: 'long', target_seconds: 45}, {created: '2020-01-01T00:00:00Z'}, {없는칸: 1}]) {
    const {status, body: answer} = await app.call('PATCH', `/projects/${id}`, body);
    assert.deepEqual([status, answer.error.code], [400, 'bad_input'], JSON.stringify(body));
  }
  assert.equal((await app.call('POST', '/projects', undefined, {'content-type': 'application/json'})).status, 400);
  for (const bad of ['..%2F..%2Fsrc', '..', 'space-sandwich', '20260101-ABCD', '20260101-abc%2F', 'C%3A%5C']) {
    const {status} = await app.call('GET', `/projects/${bad}`);
    assert.equal(status, 404, bad);
  }
  assert.equal((await app.call('GET', '/projects/20260101-abcd')).body.error.code, 'not_found');
  assert.equal((await app.call('GET', '/없는주소')).status, 404);
});

test('이름 변경, 복사, 폴더 열기, 휴지통과 복원', async () => {
  const id = await make('원본');
  fs.mkdirSync(path.join(folder(id), 'assets'));
  fs.writeFileSync(path.join(folder(id), 'assets/a.jpg'), 'x');
  const copy = (await app.call('POST', `/projects/${id}/copy`)).body.id as string;
  assert.notEqual(copy, id);
  assert.equal(fs.readFileSync(path.join(folder(copy), 'assets/a.jpg'), 'utf8'), 'x');
  assert.deepEqual([(await app.call('GET', `/projects/${copy}`)).body.project.title, (await app.call('GET', `/projects/${id}`)).body.project.title], ['원본 복사본', '원본']);
  await app.call('POST', `/projects/${id}/open`);
  assert.equal(fs.readFileSync(path.join(app.data, 'opened.txt'), 'utf8').trim(), folder(id));

  assert.equal((await app.call('POST', `/projects/${id}/trash`)).status, 200);
  assert.equal(fs.existsSync(folder(id)), false);
  let home = (await app.call('GET', '/home')).body;
  assert.ok(![...home.videos, ...home.lost].some((v: {id: string}) => v.id === id), '휴지통에 넣은 것은 "폴더 없음"이 아니다');
  assert.deepEqual((await app.call('GET', '/settings')).body.storage.trash, [{id, title: '원본'}]);
  assert.equal((await app.call('POST', `/trash/${id}/restore`)).status, 200);
  assert.equal((await app.call('POST', `/trash/${id}/restore`)).status, 404);
  home = (await app.call('GET', '/home')).body;
  assert.ok(home.videos.some((v: {id: string}) => v.id === id));
});

test('폴더를 옮기면 "폴더 없음", 되돌리면 다시 보인다', async () => {
  const id = await make('옮길 영상'), away = path.join(dir, id);
  await app.call('GET', '/home');
  fs.renameSync(folder(id), away);
  let home = (await app.call('GET', '/home')).body;
  assert.deepEqual(home.lost, [{id, title: '옮길 영상'}]);
  fs.renameSync(away, folder(id));
  home = (await app.call('GET', '/home')).body;
  assert.deepEqual([home.lost, home.videos.some((v: {id: string}) => v.id === id)], [[], true]);
  fs.renameSync(folder(id), away);
  await app.call('DELETE', `/library/${id}`);
  assert.deepEqual((await app.call('GET', '/home')).body.lost, []);
});

test('시험 영상 폴더는 보이지 않고, 새 버전이나 망가진 파일은 덮어쓰지 않는다', async () => {
  const old = path.join(app.data, 'projects/space-sandwich'), newer = await make('새 버전'), torn = await make('망가짐');
  fs.mkdirSync(old, {recursive: true});
  fs.writeFileSync(path.join(old, 'project.json'), '{"title":"옛 영상"}');
  const file = path.join(folder(newer), 'project.json'), text = JSON.stringify({...JSON.parse(fs.readFileSync(file, 'utf8')), v: 2, 새칸: 1});
  fs.writeFileSync(file, text);
  fs.writeFileSync(path.join(folder(torn), 'project.json'), '{"v":1,');
  const home = (await app.call('GET', '/home')).body, messages = Object.fromEntries(home.broken.map((b: {id: string; message: string}) => [b.id, b.message]));
  assert.deepEqual(Object.keys(messages).sort(), [newer, torn].sort());
  assert.match(messages[newer]!, /더 새로운 버전/);
  assert.equal((await app.call('PATCH', `/projects/${newer}`, {title: '바꾸기'})).body.error.code, 'newer_version');
  assert.equal(fs.readFileSync(file, 'utf8'), text);
  fs.rmSync(folder(newer), {recursive: true});
  fs.rmSync(folder(torn), {recursive: true});
});

test('일은 하나만 돌고, 알림이 오고, 멈출 수 있고, 꺼지면 중단됨이 된다', async () => {
  const id = await make('조사할 영상'), other = await make('다른 영상'), kind = {kind: 'research'};
  const events = await fetch(`${app.url}/api/events`), reader = events.body!.getReader();
  assert.equal((await app.call('POST', `/projects/${id}/job`, {kind: 'render'})).body.error.code, 'not_ready');
  assert.equal((await app.call('POST', `/projects/${id}/job`, kind)).status, 202);
  assert.equal((await app.call('POST', `/projects/${other}/job`, kind)).body.error.code, 'busy');
  assert.equal((await app.call('POST', `/projects/${id}/trash`)).body.error.code, 'busy', '도는 영상은 옮기지 못한다');
  assert.equal((await app.call('PATCH', `/projects/${id}`, {detail: '도는 동안 고치기'})).status, 200);
  await wait(1300);
  let heard = '';
  while (!heard.includes('자료 조사')) heard += Buffer.from((await reader.read()).value!).toString();
  assert.ok(heard.split('data:').length < 8, `1초에 한 번까지만 보낸다 (${heard.split('data:').length - 1}번)`);
  await reader.cancel();
  await app.call('DELETE', `/projects/${id}/job`);
  assert.equal((await app.call('GET', `/projects/${id}`)).body.job.state, 'canceled');
  assert.equal((await app.call('GET', `/projects/${id}`)).body.project.detail, '도는 동안 고치기');

  assert.equal((await app.call('POST', `/projects/${id}/job`, kind)).status, 202, '멈춘 뒤에는 다시 켤 수 있다');
  await wait(100);
  await app.kill();
  app = await startApp(dir, PORT);
  assert.equal((await app.call('GET', `/projects/${id}`)).body.job.state, 'interrupted');
  const card = (await app.call('GET', '/home')).body.videos.find((v: {id: string}) => v.id === id);
  assert.equal(card.status, 'stopped');
});

test('Pixabay API 키는 .env에만 남고 응답에 나오지 않는다', async () => {
  const env = path.join(dir, '.env'), first = 'FAKE-KEY-0000000001', second = 'FAKE-KEY-0000000002';
  fs.writeFileSync(env, `# 메모\r\nOTHER=1\r\n`);
  const heard: string[] = [];
  const call = async (...args: Parameters<typeof app.call>) => { const r = await app.call(...args); heard.push(JSON.stringify(r)); return r; };
  assert.equal((await call('GET', '/settings')).body.pixabay, false);
  assert.deepEqual((await call('PUT', '/settings/pixabay', {key: first})).body, {pixabay: true});
  assert.deepEqual((await call('PUT', '/settings/pixabay', {key: ` ${second} `})).body, {pixabay: true});
  assert.equal(fs.readFileSync(env, 'utf8'), `# 메모\r\nOTHER=1\r\nPIXABAY_API_KEY=${second}\n`);
  assert.equal((await call('PUT', '/settings/pixabay', {key: `${first}\nEVIL=1`})).status, 400);
  assert.equal((await call('PUT', '/settings/pixabay', {key: first, 다른칸: 1})).status, 400);
  assert.equal((await call('GET', '/settings')).body.pixabay, true);
  assert.ok(!heard.join().includes('FAKE-KEY'));
  const kept = fs.readdirSync(app.data, {recursive: true, encoding: 'utf8'}).filter((f) => fs.statSync(path.join(app.data, f)).isFile());
  assert.ok(!kept.some((f) => fs.readFileSync(path.join(app.data, f), 'utf8').includes('FAKE-KEY')));
});

test('영상 템플릿: 새 영상부터 쓰고, 전에 만든 영상의 템플릿과 로고는 그대로다', async () => {
  const make = async () => (await app.call('POST', '/projects', {topic: '템플릿 시험', format: 'long'})).body.id as string, templateOf = async (id: string) => (await app.call('GET', `/projects/${id}`)).body.template;
  const first = await make(), {template} = (await app.call('GET', '/template')).body, put = (body: BodyInit) => fetch(`${app.url}/api/template/logo`, {method: 'PUT', headers: {'x-app': '1'}, body});
  // 스크립트가 든 그림(SVG)과 이미지가 아닌 것은 받지 않는다
  for (const bad of ['<svg xmlns="http://www.w3.org/2000/svg"><script>alert(1)</script></svg>', '\xff\xd8\xff가짜', '']) assert.ok((await put(bad)).status >= 400, bad);
  const jpg = fs.readFileSync(path.join(import.meta.dirname, '../docs/design/media/s65-10971.jpg')), up = await put(jpg), {file} = await up.json() as {file: string};
  assert.deepEqual([up.status, file.replace(/^[0-9a-f]{16}/, '#')], [200, '#-1034x1280.jpg']);
  const next = {...template, layout: 'paper', caption_size: 1.1, logo: {...template.logo, kind: 'image', file}};
  assert.equal((await app.call('PUT', '/template', {...next, logo: {...next.logo, file: '../../.env'}})).status, 400);
  assert.equal((await app.call('PUT', '/template', {...next, logo: {...next.logo, file: `${'0'.repeat(16)}-1x1.png`}})).status, 404);
  assert.equal((await app.call('PUT', '/template', next)).status, 200);
  const second = await make();
  assert.deepEqual([await templateOf(first), await templateOf(second)], [template, next]);
  // 템플릿의 로고를 바꿔도 영상에 베껴 둔 로고는 남는다
  assert.equal((await app.call('PUT', '/template', template)).status, 200);
  assert.equal((await fetch(`${app.url}/api/template/logo/${file}`)).status, 404);
  const kept = await fetch(`${app.url}/api/template/logo/${file}?p=${second}`);
  assert.deepEqual([kept.status, Buffer.from(await kept.arrayBuffer()).equals(jpg)], [200, true]);
  assert.equal((await fetch(`${app.url}/api/template/logo/..%2Fproject.json?p=${second}`)).status, 404);
});
