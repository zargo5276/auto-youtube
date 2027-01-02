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
  const [{at, ...gone}, ...more] = (await app.call('GET', '/settings')).body.storage.trash;
  assert.deepEqual([gone, more, Math.abs(Date.now() - at) < 60_000], [{id, title: '원본', left: null}, [], true], '언제 옮겼는지도 알린다. 이 PC에서는 저절로 지우지 않는다');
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

test('영상 템플릿: 저장, 기본, 이름, 삭제. 무엇을 해도 전에 만든 영상은 그대로다', async () => {
  const make = async () => (await app.call('POST', '/projects', {topic: '템플릿 시험', format: 'long'})).body.id as string, editOf = async (id: string) => (await app.call('GET', `/projects/${id}`)).body.edit, list = async () => (await app.call('GET', '/templates')).body;
  const first = await make(), start = await list(), put = (id: string, body: BodyInit) => fetch(`${app.url}/api/projects/${id}/images`, {method: 'PUT', headers: {'x-app': '1'}, body});
  assert.deepEqual([start.templates.map((t: any) => t.basic), start.used, (await editOf(first)).template], [[true, true, true, true, true], 'tale', {id: 'tale', name: '이야기 해설'}]);
  // 스크립트가 든 그림(SVG)과 이미지가 아닌 것은 받지 않는다
  for (const bad of ['<svg xmlns="http://www.w3.org/2000/svg"><script>alert(1)</script></svg>', '\xff\xd8\xff가짜', '']) assert.ok((await put(first, bad)).status >= 400, bad);
  const jpg = fs.readFileSync(path.join(import.meta.dirname, '../docs/design/media/s65-10971.jpg')), up = await put(first, jpg), {file} = await up.json() as {file: string};
  assert.deepEqual([up.status, file.replace(/^[0-9a-f]{16}/, '#')], [200, '#-1034x1280.jpg']);
  const {look} = await editOf(first), next = {...look, tone: 'mono', logo: {...look.logo, kind: 'image', file}}, change = (id: string, json: unknown) => app.call('PATCH', `/projects/${id}/edit`, json);
  assert.equal((await change(first, {look: {...next, logo: {...next.logo, file: '../../.env'}}})).status, 400);
  assert.equal((await change(first, {look: {...next, 다른칸: 1}})).status, 400);
  assert.equal((await change(first, {look: next})).status, 200);

  const {id: mine} = (await app.call('POST', '/templates', {project: first, name: '우리 채널'})).body;
  assert.deepEqual([(await editOf(first)).template.id, (await app.call('POST', `/templates/${mine}/use`)).body.used], [mine, mine]);
  const second = await make(), was = await editOf(second), shown = async () => { const res = await fetch(`${app.url}/api/media/${second}/image/${file}`); return Buffer.from(await res.arrayBuffer()).equals(jpg); };
  assert.deepEqual([was.look, was.base, await shown()], [next, next, true], '새 영상은 기본 템플릿의 값과 이미지를 베껴 간다');

  // 템플릿을 덮어쓰고, 이름을 바꾸고, 지운다
  await change(first, {look: {...next, tone: 'warm', logo: {...next.logo, kind: 'none', file: null}}});
  assert.equal((await app.call('POST', '/templates', {project: first, into: mine})).status, 200);
  assert.equal((await list()).templates.find((t: any) => t.id === mine).look.tone, 'warm');
  assert.equal((await app.call('PATCH', `/templates/${mine}`, {name: '새 이름'})).status, 200);
  assert.equal((await app.call('DELETE', `/templates/${mine}`)).status, 200);
  assert.deepEqual([(await editOf(second)).look, await shown(), (await list()).used], [next, true, 'tale']);
  for (const [method, body] of [['PATCH', {name: '바꿈'}], ['DELETE', undefined]] as const) assert.equal((await app.call(method, '/templates/tale', body)).status, 400, '처음부터 있는 것은 바꿀 수 없다');
  assert.equal((await app.call('POST', '/templates/none/use')).status, 404);
  assert.equal((await fetch(`${app.url}/api/media/${second}/image/..%2Fproject.json`)).status, 404);
  // 템플릿을 고르면 값과 이미지를 베끼고, 장면을 나누기 전이면 장면 길이도 따른다
  const {body} = await app.call('POST', `/projects/${second}/edit/template`, {id: 'hist'});
  assert.deepEqual([body.edit.template.id, body.edit.look.tone, body.project.pace_seconds], ['hist', 'warm', 4.5]);
});

test('편집: 바뀐 칸만 받아, 두 창이 다른 칸을 고치면 둘 다 남는다', async () => {
  const id = await make(), change = async (json: unknown) => { const r = await app.call('PATCH', `/projects/${id}/edit`, json); assert.equal(r.status, 200, JSON.stringify(r.body)); return r.body.edit.look; };
  await change({look: {tone: 'mono'}});
  await change({look: {caption: {size: 1.2, back: {kind: 'box'}, place: {portrait: {x: 0, y: 0.5}}}}});
  const look = await change({look: {logo: {kind: 'text', text: '채널'}, transition: {section: {kind: 'fade'}}}});
  assert.deepEqual([look.tone, look.caption.size, look.caption.back.kind, look.caption.place.portrait, look.caption.place.landscape.y, look.logo.text, look.transition.section], ['mono', 1.2, 'box', {x: 0, y: 0.5}, 1, '채널', {kind: 'fade', seconds: 0.5}]);
});

test('로고: 화면에서 고를 수 있는 양 끝과 1.0의 가장 작은 로고를 저장한다', async () => {
  const id = await make(), {look} = (await app.call('GET', `/projects/${id}`)).body.edit, set = async (logo: object) => (await app.call('PATCH', `/projects/${id}/edit`, {look: {...look, logo: {...look.logo, ...logo}}})).status;
  for (const logo of [{kind: 'text', text: '열여섯글자짜리채널이름입니다요요'.slice(0, 16)}, {width: 20, opacity: 20}, {width: 4, opacity: 100}, {width: 5}]) assert.equal(await set(logo), 200, JSON.stringify(logo));
  for (const logo of [{text: '가'.repeat(17)}, {width: 21}, {opacity: 19}, {file: '../../.env'}, {file: 'logo.png'}]) assert.equal(await set(logo), 400, JSON.stringify(logo));
});

test('깨진 템플릿 하나는 목록에서 빼고 알린다. 나머지와 새 영상은 그대로 되고, 파일은 지우지 않는다', async () => {
  const id = await make(), made: string[] = [];
  for (const name of ['첫째', '둘째', '셋째']) made.push((await app.call('POST', '/templates', {project: id, name})).body.id);
  const file = (t: string) => path.join(app.data, 'templates', t, 'template.json'), names = async () => { const {status, body} = await app.call('GET', '/templates'); assert.equal(status, 200); return {mine: body.templates.filter((t: any) => !t.basic).map((t: any) => t.name), broken: body.broken}; };
  // 차례는 파일에 적은 때를 따른다. 폴더를 옮기거나 되돌려도 그대로다
  for (const t of [...made].reverse()) { const dir = path.dirname(file(t)); fs.cpSync(dir, `${dir}.bak`, {recursive: true}); fs.rmSync(dir, {recursive: true}); fs.cpSync(`${dir}.bak`, dir, {recursive: true}); fs.rmSync(`${dir}.bak`, {recursive: true}); }
  await app.call('PATCH', `/templates/${made[0]}`, {name: '첫째 새 이름'});
  assert.deepEqual((await names()).mine, ['첫째 새 이름', '둘째', '셋째']);
  await app.call('POST', `/templates/${made[1]}/use`);
  const half = fs.readFileSync(file(made[1]!), 'utf8').slice(0, 300), odd = JSON.stringify({...JSON.parse(fs.readFileSync(file(made[2]!), 'utf8')), look: {}});
  fs.writeFileSync(file(made[1]!), half);
  fs.writeFileSync(file(made[2]!), odd);
  const {mine, broken} = await names();
  assert.deepEqual([mine, broken.map((b: any) => b.name).sort()], [['첫째 새 이름'], [made[1], '셋째'].sort()]);
  assert.match(await make('깨진 뒤의 새 영상'), /^\d{8}-/);
  assert.equal((await app.call('POST', '/templates', {project: id, name: '넷째'})).status, 200);
  assert.deepEqual([fs.readFileSync(file(made[1]!), 'utf8'), fs.readFileSync(file(made[2]!), 'utf8')], [half, odd]);
  for (const t of (await app.call('GET', '/templates')).body.templates) if (!t.basic) await app.call('DELETE', `/templates/${t.id}`);
  fs.rmSync(path.join(app.data, 'templates'), {recursive: true});
});

test('1.0의 템플릿을 옮기는 도중에 꺼져도 “내 템플릿”이 사라지지 않는다', async () => {
  const id = await make(), jpg = fs.readFileSync(path.join(import.meta.dirname, '../docs/design/media/s65-10971.jpg')), logo = '0123456789abcdef-1034x1280.jpg', home = path.join(app.data, 'templates'), old = path.join(app.data, 'template.json');
  fs.mkdirSync(path.join(app.data, 'logo'), {recursive: true});
  fs.writeFileSync(path.join(app.data, 'logo', logo), jpg);
  const text = JSON.stringify({v: 1, layout: 'full', logo: {kind: 'image', text: '', file: logo, corner: 'tr', width: 4, opacity: 30}, caption_size: 1.1, motion: 1, transition: {kind: 'dis', seconds: 0.5}, grade: true, grain: true, credit: true});
  fs.writeFileSync(old, text);
  let crashed = 0;
  for (let n = 1; ; n++) {
    fs.writeFileSync(path.join(dir, 'crash.txt'), String(n));
    const made = await app.call('POST', '/templates', {project: id, name: '새 템플릿'}).then(() => true, () => false);
    fs.rmSync(path.join(dir, 'crash.txt'), {force: true});
    if (!made) { crashed++; app = await startApp(dir, PORT); }
    const mine = (await app.call('GET', '/templates')).body.templates.find((t: any) => t.id === 'mine');
    assert.deepEqual([mine?.name, mine?.look.logo.file, mine?.look.logo.width], ['내 템플릿', logo, 4], `${n}번째`);
    assert.equal((await fetch(`${app.url}/api/templates/mine/image/${logo}`)).status, 200, `${n}번째 이미지`);
    if (made) break;
  }
  assert.ok(crashed >= 2 && fs.existsSync(path.join(home, 'mine', logo)), `${crashed}번 꺼 봤다`);
  assert.equal(fs.readFileSync(old, 'utf8'), text, '원본은 남긴다');
  // 이름이 다른 로고는 1.0에서도 보여 줄 수 없었다. 로고 없이 연다
  fs.rmSync(home, {recursive: true});
  fs.writeFileSync(old, text.replace(logo, 'my-logo.png'));
  const {look} = (await app.call('GET', '/templates')).body.templates.find((t: any) => t.id === 'mine');
  assert.deepEqual([look.logo.kind, look.logo.file], ['none', null]);
  fs.rmSync(old);
});
