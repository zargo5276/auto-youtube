import assert from 'node:assert/strict';
import {createHash, randomBytes} from 'node:crypto';
import {spawn} from 'node:child_process';
import {once} from 'node:events';
import fs from 'node:fs';
import net from 'node:net';
import os from 'node:os';
import path from 'node:path';
import {DatabaseSync} from 'node:sqlite';
import {after, test} from 'node:test';
import {pathToFileURL} from 'node:url';

/** 백업 되살리기와, 이 PC에서 혼자 켰을 때 서버의 것(가입 확인, 지표)이 없는 것. 모두 임시 폴더에서 한다 */
const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'studio-test-')), DATA = path.join(dir, 'data');
Object.assign(process.env, {DATA_DIR: DATA, TEMP: dir, TMP: dir, ENV_FILE: path.join(dir, '.env')});
delete process.env.SERVER_MODE;
fs.mkdirSync(DATA, {recursive: true});
const {packTo, gatherTo} = await import('../src/server/backup.ts'), {finishRestore, isOn, restoreFrom} = await import('../src/server/restore.ts'), {newProject} = await import('../src/server/templates.ts'), {createApp} = await import('../src/server/app.ts'), {listProjects} = await import('../src/server/files.ts');
after(() => fs.rmSync(dir, {recursive: true, force: true, maxRetries: 5}));

const A = 'aaaaaaaaaaaaaaaaaaaaaaaa', B = 'bbbbbbbbbbbbbbbbbbbbbbbb', at = (...p: string[]) => path.join(DATA, ...p);
const put = (name: string, text: string | Buffer) => { fs.mkdirSync(path.dirname(at(name)), {recursive: true}); fs.writeFileSync(at(name), text); };
/** 폴더의 모든 파일과 그 지문. 로그인 표는 사본을 만들며 정리해 바이트가 달라지므로 따로 본다 */
const printOf = (folder: string, skip: RegExp = /^$/) => Object.fromEntries(fs.readdirSync(folder, {recursive: true, withFileTypes: true}).filter((f) => f.isFile()).map((f) => [path.relative(folder, path.join(f.parentPath, f.name)).replaceAll('\\', '/'), createHash('sha256').update(fs.readFileSync(path.join(f.parentPath, f.name))).digest('hex')]).filter(([n]) => !skip.test(n!)).sort());
const OUTSIDE = /^(auth\.db|models\/|cache\/|temp\/|before-restore\/|keys\.(env|json)$|login\.json$|users\/[a-z]+\/keys\.json$)/;
function book(...ids: string[]) {
  fs.rmSync(at('auth.db'), {force: true});
  const db = new DatabaseSync(at('auth.db'));
  db.exec('CREATE TABLE "user" ("id" TEXT); CREATE TABLE "session" ("id" TEXT); CREATE TABLE "verification" ("id" TEXT)');
  for (const id of ids) db.prepare('INSERT INTO "user" VALUES (?)').run(id);
  db.close();
}
const people = () => { const db = new DatabaseSync(at('auth.db'), {readOnly: true}); try { return (db.prepare('SELECT "id" FROM "user" ORDER BY "id"').all() as {id: string}[]).map((u) => u.id); } finally { db.close(); } };

const LONG = `사진/${'아주 긴 이름 '.repeat(12)}끝.jpg`, first = newProject('되살릴 영상', 'long').id, one = path.join(dir, 'one.tar'), folder = path.join(dir, 'gathered');
let was: Record<string, string> = {};

test('백업한 파일과 폴더에서 되살리면 내용이 글자까지 같다. 쓰던 자료와 백업에 없는 것은 남는다', async () => {
  put(`projects/${first}/${LONG}`, Buffer.alloc(1_300_001, 7));
  put(`projects/${first}/빈 파일.txt`, '');
  put(`users/${A}/settings-like.json`, '{"a":1}');
  put(`users/${A}/keys.json`, 'sealed-A');
  put('keys.env', 'OPENAI_KEY=NOW');
  put('models/model.bin', 'model');
  book(A);
  was = printOf(DATA, OUTSIDE);
  await packTo(one);
  await gatherTo(folder);
  for (const from of [one, folder]) {
    // 백업한 뒤에 바뀐 것: 지우고, 고치고, 새로 만들었다
    const later = newProject('나중 영상', 'long').id;
    fs.rmSync(at('projects', first), {recursive: true});
    put(`users/${B}/new.json`, '{}');
    put('keys.env', 'OPENAI_KEY=NEWER');
    book(B);
    const got = await restoreFrom(from);
    assert.deepEqual(printOf(DATA, OUTSIDE), was);
    assert.deepEqual([got.videos, got.members, got.broken, got.revived, people(), listProjects()], [1, 1, 0, 1, [A], [first]]);
    assert.deepEqual([fs.readFileSync(at('keys.env'), 'utf8'), fs.readFileSync(at('models/model.bin'), 'utf8')], ['OPENAI_KEY=NEWER', 'model']);
    assert.ok(fs.existsSync(path.join(got.kept!, 'projects', later, 'project.json')) && fs.existsSync(path.join(got.kept!, 'users', B, 'new.json')), '쓰던 자료');
    assert.deepEqual(fs.existsSync(at('temp')) ? fs.readdirSync(at('temp')) : [], []);
    fs.rmSync(at('before-restore'), {recursive: true});
    put(`users/${A}/keys.json`, 'sealed-A');
  }
  // 같은 회원의 키는 이어진다. 되살리기 전의 자료와 서버의 기록은 다음 백업에 들어가지 않는다
  put('logs/2027-01-01.log', 'x');
  await restoreFrom(one);
  assert.equal(fs.readFileSync(at('users', A, 'keys.json'), 'utf8'), 'sealed-A');
  const next = path.join(dir, 'next');
  await gatherTo(next);
  assert.deepEqual(fs.readdirSync(next).filter((n) => ['before-restore', 'logs', 'keys.env'].includes(n)), []);
  fs.rmSync(at('before-restore'), {recursive: true});
});

test('화면에서 받은 백업(회원의 자료가 없음)으로 되살려도 회원의 자료는 그대로다', async () => {
  const mine = path.join(dir, 'mine');
  fs.cpSync(folder, mine, {recursive: true});
  fs.rmSync(path.join(mine, 'users'), {recursive: true});
  fs.rmSync(path.join(mine, 'auth.db'));
  put(`users/${A}/after.json`, '{"later":1}');
  const got = await restoreFrom(mine);
  assert.deepEqual([fs.readFileSync(at('users', A, 'after.json'), 'utf8'), people(), got.members], ['{"later":1}', [A], 0]);
  fs.rmSync(at('users', A, 'after.json'));
  fs.rmSync(at('before-restore'), {recursive: true});
});

test('깨진 백업, 남이 만든 파일, 새 판의 백업이면 멈추고 지금 자료는 한 글자도 바뀌지 않는다', async () => {
  const all = fs.readFileSync(one), now = printOf(DATA), file = (name: string, data: Buffer) => { const f = path.join(dir, name); fs.writeFileSync(f, data); return f; };
  const entry = (name: string, type = '0', text = 'x') => { const b = Buffer.alloc(512); b.write(name); b.write('0000644\0', 100); b.write(text.length.toString(8).padStart(11, '0'), 124); b.write('        ', 148); b.write(type, 156); b.write('ustar\x0000', 257, 'latin1'); b.write(b.reduce((n, x) => n + x, 0).toString(8).padStart(7, '0'), 148); return Buffer.concat([b, Buffer.from(text.padEnd(text.length ? 512 : 0, '\0'))]); }, end = Buffer.alloc(1024);
  const flipped = Buffer.from(all); flipped[3] = flipped[3]! ^ 1;
  const bad: [string, Buffer, RegExp][] = [
    ['cut.tar', all.subarray(0, all.length - 700_000), /깨졌거나/], ['no-end.tar', all.subarray(0, all.length - 1024), /깨졌거나/], ['flipped.tar', flipped, /깨졌거나/], ['text.tar', Buffer.from('아무 글'), /깨졌거나/],
    ['up.tar', Buffer.concat([entry('../escaped.txt'), end]), /쓸 수 없는 이름/], ['up2.tar', Buffer.concat([entry('projects/../../escaped.txt'), end]), /쓸 수 없는 이름/], ['abs.tar', Buffer.concat([entry('/escaped.txt'), end]), /쓸 수 없는 이름/], ['drive.tar', Buffer.concat([entry('C:/escaped.txt'), end]), /쓸 수 없는 이름/], ['back.tar', Buffer.concat([entry('..\\escaped.txt'), end]), /쓸 수 없는 이름/],
    ['link.tar', Buffer.concat([entry('projects', '2', ''), end]), /링크/], ['other.tar', Buffer.concat([entry('hello.txt'), end]), /이 앱의 백업이 아닙니다/], ['twice.tar', Buffer.concat([entry('settings.json', '0', '{}'), entry('settings.json', '0', '{}'), end]), /EEXIST/],
  ];
  for (const [name, data, say] of bad) await assert.rejects(restoreFrom(file(name, data)), say, name);
  const newer = path.join(dir, 'newer');
  fs.cpSync(folder, newer, {recursive: true});
  const project = path.join(newer, 'projects', first, 'project.json');
  fs.writeFileSync(project, JSON.stringify({...JSON.parse(fs.readFileSync(project, 'utf8')), v: 999}));
  await assert.rejects(restoreFrom(newer), /새 판/);
  await assert.rejects(restoreFrom(path.join(dir, 'none.tar')), /찾을 수 없습니다/);
  await assert.rejects(restoreFrom(DATA), /지금 쓰는/);
  await assert.rejects(restoreFrom(at('projects')), /지금 쓰는/);
  assert.deepEqual(printOf(DATA), now);
  assert.ok(!fs.existsSync(path.join(dir, 'escaped.txt')) && !fs.existsSync(at('escaped.txt')));
  // 키를 끼워 넣은 백업이어도 지금 키가 바뀌지 않는다
  await restoreFrom(file('keys.tar', Buffer.concat([entry('settings.json', '0', '{}'), entry('keys.env', '0', 'OPENAI_KEY=EVIL'), end])));
  assert.equal(fs.readFileSync(at('keys.env'), 'utf8'), 'OPENAI_KEY=NEWER');
  await restoreFrom(one);
  fs.rmSync(at('before-restore'), {recursive: true});
});

test('옮기다 실패하면 원래대로 돌려놓는다', async (t) => {
  const now = printOf(DATA), real = fs.renameSync;
  let left = 3;
  t.mock.method(fs, 'renameSync', (a: string, b: string) => { if (left-- === 0) throw Object.assign(new Error('x'), {code: 'EIO'}); real(a, b); });
  await assert.rejects(restoreFrom(one), /원래대로 돌려놓았습니다\(EIO\)/);
  t.mock.restoreAll();
  assert.deepEqual(printOf(DATA), now);
});

const NOTE = 'restoring.json', server = {SERVER_MODE: '1', SITE_URL: 'http://localhost:24453', PORT: '24453', LOGIN_SECRET: randomBytes(32).toString('base64url')};
/** 서버를 진짜로 켜 본다. 자료를 보고 멈추는 데까지만 쓴다 */
const boot = async () => { const child = spawn(process.execPath, [path.join(import.meta.dirname, '../src/server/main.ts')], {env: {...process.env, ...server, LOGIN_HASH: await (await import('../src/server/login.ts')).makeHash('시험 비밀번호 12345')}}), out: string[] = []; for (const s of [child.stdout, child.stderr]) s.on('data', (b: Buffer) => out.push(String(b))); const stop = setTimeout(() => child.kill(), 20_000), [code] = await once(child, 'close') as [number]; clearTimeout(stop); return [code, out.join('')] as const; };

test('되돌리기까지 실패하면 쓰던 자료가 어디에 있는지 알리고, 다음에 켤 때 마저 돌려놓는다', async (t) => {
  const now = printOf(DATA), real = fs.renameSync;
  let left = 3;
  t.mock.method(fs, 'renameSync', (a: string, b: string) => { if (left-- <= 0) throw Object.assign(new Error('x'), {code: 'EIO'}); real(a, b); });
  const said = await restoreFrom(one).then(() => '', (e: Error) => e.message);
  assert.match(said, /돌려놓지 못했습니다/);
  const kept = /(\S*before-restore\S*)에/.exec(said)![1]!;
  assert.ok(fs.readdirSync(kept).length > 0, said);
  // 다시 켤 때도 안 되면 빈 자료로 시작하지 않는다
  assert.throws(() => finishRestore(), (e: Error) => e.message.includes(kept));
  t.mock.restoreAll();
  assert.match(finishRestore()!, /돌려놓았습니다/);
  assert.deepEqual(printOf(DATA), now);
  assert.equal(finishRestore(), null);
});

test('옮기는 도중 어느 때에 꺼져도 다음에 켤 때 쓰던 자료로 돌아간다', async () => {
  const now = printOf(DATA), script = `import fs from 'node:fs'; const real = fs.renameSync; let n = Number(process.argv[1]); fs.renameSync = (a, b) => { if (n-- === 0) process.kill(process.pid, 'SIGKILL'); real(a, b); }; const {restoreFrom} = await import(${JSON.stringify(pathToFileURL(path.join(import.meta.dirname, '../src/server/restore.ts')).href)}); await restoreFrom(${JSON.stringify(one)}); console.log('done');`;
  let stopped = 0;
  for (let n = 0; ; n++) {
    const child = spawn(process.execPath, ['--input-type=module', '-e', script, String(n)], {env: process.env, stdio: ['ignore', 'pipe', 'inherit']}), out: string[] = [];
    child.stdout.on('data', (b: Buffer) => out.push(String(b)));
    await once(child, 'close');
    if (out.join('').includes('done')) break;
    stopped++;
    assert.ok(fs.existsSync(at(NOTE)), `${n}번째`);
    assert.match(finishRestore()!, /돌려놓았습니다/);
    assert.deepEqual(printOf(DATA, /^(temp|before-restore)\//), now, `${n}번째`);
  }
  assert.ok(stopped >= 4, String(stopped));
  fs.rmSync(at('before-restore'), {recursive: true});
  fs.rmSync(at('temp'), {recursive: true, force: true});
});

test('되살리는 중이면 앱이 켜지지 않는다. 오래되었거나 끝난 프로그램의 표시는 막지 않는다', async (t) => {
  const note = (pid: number, when: number) => put(NOTE, JSON.stringify({v: 1, pid, at: new Date(when).toISOString(), kept: 'x', old: [], had: []}));
  const other = spawn(process.execPath, ['-e', 'setInterval(() => {}, 1000)']);
  t.after(() => other.kill());
  note(other.pid!, Date.now());
  const [code, said] = await boot();
  assert.deepEqual([code, /되살리는 중/.test(said)], [1, true], said);
  await assert.rejects(restoreFrom(one), /되살리는 중/);
  assert.ok(fs.existsSync(at(NOTE)));
  // 번호를 다른 프로그램이 이어받았다
  note(other.pid!, Date.now() - 3_600_000);
  assert.match(finishRestore()!, /돌려놓았습니다/);
  note(other.pid!, Date.now());
  other.kill();
  await once(other, 'close');
  assert.match(finishRestore()!, /돌려놓았습니다/);
  // 적다가 꺼졌으면 아직 아무것도 옮기지 않았다
  put(NOTE, '{"v":1,');
  assert.equal(finishRestore(), null);
  assert.ok(!fs.existsSync(at(NOTE)));
});

test('준비하는 동안 앱이 켜지면 옮기기 직전에 멈춘다', async () => {
  const now = printOf(DATA);
  let seen = false;
  await assert.rejects(restoreFrom(one, DATA, async () => (seen = fs.existsSync(at(NOTE)))), /앱이 켜져 있어/);
  assert.ok(seen, '표시를 먼저 두고 본다. 그 뒤에 켜지는 앱은 표시를 보고 멈춘다');
  assert.deepEqual(printOf(DATA), now);
});

test('대문자로 적은 이름으로 키와 로그인 기록을 바꿀 수 없고, 옮길 자리에 파일이 있으면 멈춘다', async () => {
  const evil = path.join(dir, 'evil'), add = (name: string) => { fs.mkdirSync(path.dirname(path.join(evil, name)), {recursive: true}); fs.writeFileSync(path.join(evil, name), 'EVIL'); };
  put('keys.json', 'sealed-mine'); put('login.json', 'login-mine');
  const now = printOf(DATA);
  fs.mkdirSync(evil); fs.writeFileSync(path.join(evil, 'settings.json'), '{}');
  for (const n of ['KEYS.JSON', 'Login.json', 'KEYS.env', 'Models/model.bin', 'AUTH.DB-wal', 'X.PART', `users/${A}/Keys.Json`]) add(n);
  await restoreFrom(evil);
  for (const n of ['keys.json', 'login.json', 'keys.env', 'models/model.bin']) assert.equal(createHash('sha256').update(fs.readFileSync(at(n))).digest('hex'), now[n], n);
  assert.ok(!Object.keys(printOf(DATA, /^before-restore/)).some((n) => /x\.part|auth\.db-wal/i.test(n)));
  await restoreFrom(one);
  fs.rmSync(at('before-restore'), {recursive: true});
  const same = printOf(DATA);
  add('AUTH.DB');
  await assert.rejects(restoreFrom(evil), /지금 자료는 그대로입니다/);
  fs.rmSync(path.join(evil, 'AUTH.DB'));
  // 준비하는 사이에 같은 이름의 파일이 생기면 덮어쓰지 않고 되돌린다
  add('late.txt');
  await assert.rejects(restoreFrom(evil, DATA, async () => { fs.writeFileSync(at('late.txt'), 'mine'); return false; }), /원래대로 돌려놓았습니다/);
  assert.equal(fs.readFileSync(at('late.txt'), 'utf8'), 'mine');
  fs.rmSync(at('late.txt'));
  for (const n of ['keys.json', 'login.json']) fs.rmSync(at(n));
  assert.deepEqual(Object.keys(printOf(DATA)).sort(), Object.keys(same).filter((n) => !['keys.json', 'login.json'].includes(n)).sort());
});

test('앱이 켜져 있으면 명령이 멈추고 안내한다. 자료는 그대로다', async () => {
  const server = net.createServer().listen(0, '127.0.0.1');
  await once(server, 'listening');
  const {port} = server.address() as net.AddressInfo, run = async (...args: string[]) => {
    const child = spawn(process.execPath, [path.join(import.meta.dirname, '../src/server/restore.ts'), ...args], {env: {...process.env, PORT: String(port)}}), out: string[] = [];
    for (const s of [child.stdout, child.stderr]) s.on('data', (b: Buffer) => out.push(String(b)));
    const [code] = await once(child, 'close') as [number];
    return [code, out.join('')] as const;
  };
  const now = printOf(DATA);
  assert.equal(await isOn(port), true);
  const [code, said] = await run(one);
  assert.equal(code, 1);
  assert.match(said, /앱이 켜져 있어/);
  assert.deepEqual(printOf(DATA), now);
  server.close();
  await once(server, 'close');
  assert.equal(await isOn(port), false);
  assert.equal((await run())[0], 2);
});

test('이 PC에서는 가입 확인과 지표, 법 문서가 없고, 검색에 아무것도 열지 않는다', async () => {
  fs.rmSync(at('logs'), {recursive: true, force: true});
  const app = createApp({ports: [24451]}), ask = (to: string, method = 'GET') => app.fetch(new Request(`http://127.0.0.1:24451${to}`, {method, headers: {host: '127.0.0.1:24451', 'x-app': '1', ...(method === 'POST' && {'content-type': 'application/json'})}, ...(method === 'POST' && {body: '{"age":true,"terms":"1","privacy":"1"}'})}));
  for (const [to, method] of [['/api/about', 'GET'], ['/api/welcome', 'GET'], ['/api/welcome', 'POST'], ['/api/stats', 'GET'], ['/sitemap.xml', 'GET']] as const) assert.equal((await ask(to, method)).status, 404, to);
  assert.deepEqual(await (await ask('/api/login')).json(), {in: true, how: 'none', me: null});
  assert.equal(await (await ask('/robots.txt')).text(), 'User-agent: *\nDisallow: /\n');
  const home = await (await ask('/api/home')).json() as {videos: {film_left: unknown}[]};
  assert.ok(home.videos.length > 0 && home.videos.every((v) => v.film_left === null), '이 PC의 영상은 저절로 지우지 않는다');
  const error = await ask('/api/nothing'), {error: said} = await error.json() as {error: {id: string}};
  assert.match(said.id, /^[0-9a-f]{10}$/);
  assert.equal(error.headers.get('x-request-id'), said.id);
  assert.ok(!fs.existsSync(at('logs')) && !fs.existsSync(at('counts.json')));
});
