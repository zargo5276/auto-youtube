import assert from 'node:assert/strict';
import {spawnSync} from 'node:child_process';
import {randomBytes} from 'node:crypto';
import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import {after, before, test} from 'node:test';
import {setTimeout as wait} from 'node:timers/promises';
import {makeHash} from '../src/server/login.ts';
import {removeFolder, startApp, tempFolder} from './start-app.ts';

/** 서버 모드로 진짜로 켜서 본다: 열려 있던 알림 끊기, 안전하게 끄기, 기록에 비밀이 없는지 */
const PORT = 24412, PASSWORD = '초록 기차가 바다를 건넌다 3', SECRET = randomBytes(32).toString('base64url'), dir = tempFolder(), HASH = await makeHash(PASSWORD);
const env = {SERVER_MODE: '1', SITE_URL: `http://localhost:${PORT}`, LOGIN_HASH: HASH, LOGIN_SECRET: SECRET};
let app: Awaited<ReturnType<typeof startApp>>, cookie = '';
const logs: string[] = [];
const start = async () => { app = await startApp(dir, PORT, env); };
before(async () => { fs.writeFileSync(path.join(dir, 'slow.txt'), ''); await start(); });
after(async () => { await app.kill(); removeFolder(dir); });

const ask = (method: string, at: string, body?: unknown, headers: Record<string, string> = {}) => new Promise<{status: number; text: string; headers: http.IncomingHttpHeaders}>((done, fail) => {
  const text = body === undefined ? '' : JSON.stringify(body);
  http.request({host: '127.0.0.1', port: PORT, path: at, method, headers: {host: `localhost:${PORT}`, 'x-app': '1', cookie, ...(text && {'content-type': 'application/json'}), 'content-length': Buffer.byteLength(text), ...headers}}, (res) => { const parts: Buffer[] = []; res.on('data', (b: Buffer) => parts.push(b)); res.on('end', () => done({status: res.statusCode!, text: String(Buffer.concat(parts)), headers: res.headers})); }).on('error', fail).end(text);
});
const signIn = async () => { const res = await ask('POST', '/api/login', {password: PASSWORD, keep: true}); assert.equal(res.status, 200, res.text); cookie = res.headers['set-cookie']![0]!.split(';')[0]!; };
/** 열어 둔 알림. 끊기면 ended가 끝난다 */
const listen = () => new Promise<{status: number; ended: Promise<void>}>((done, fail) => { http.get({host: '127.0.0.1', port: PORT, path: '/api/events', headers: {host: `localhost:${PORT}`, cookie}}, (res) => { res.resume(); done({status: res.statusCode!, ended: new Promise((end) => { res.once('close', end); })}); }).on('error', fail); });

test('로그인해야 알림이 열리고, 로그아웃하면 열려 있던 알림도 끊긴다', async () => {
  assert.equal((await listen()).status, 401);
  await signIn();
  const events = await listen();
  assert.equal(events.status, 200);
  const id = JSON.parse((await ask('POST', '/api/projects', {topic: '알림', format: 'long'})).text).id as string, old = cookie;
  await ask('DELETE', '/api/login');
  await signIn();
  // 다음에 바뀐 것을 알리려는 순간 끊긴다
  await ask('PATCH', `/api/projects/${id}`, {detail: '바뀜'});
  await Promise.race([events.ended, wait(3000).then(() => assert.fail('로그아웃한 뒤에도 알림이 열려 있다'))]);
  assert.equal((await ask('GET', '/api/home', undefined, {cookie: old})).status, 401);
});

test('끄라는 신호를 받으면 하던 일을 "중단됨"으로 적고, 다시 켜면 로그인과 자료가 그대로다', async () => {
  const id = JSON.parse((await ask('POST', '/api/projects', {topic: '끄기', format: 'long'})).text).id as string;
  assert.equal((await ask('POST', `/api/projects/${id}/job`, {kind: 'research'})).status, 202);
  const events = await listen();
  logs.push(...app.log);
  assert.equal(await app.close(), 0);
  await events.ended;
  const job = JSON.parse(fs.readFileSync(path.join(app.data, 'projects', id, 'job.json'), 'utf8'));
  assert.deepEqual([job.state, job.error], ['interrupted', null]);
  await start();
  const got = JSON.parse((await ask('GET', `/api/projects/${id}`)).text);
  assert.deepEqual([got.job.state, got.project.topic], ['interrupted', '끄기']);
});

test('서버의 기록과 오류에 비밀번호, 열쇠, 쿠키가 없다', async () => {
  await ask('POST', '/api/login', {password: 'WRONG-PASSWORD-IN-LOG', keep: false});
  await ask('POST', '/api/login', {password: 'WRONG-PASSWORD-IN-LOG', more: 1});
  const bad = await ask('PUT', '/api/settings/keys', {name: 'gemini', key: 'BAD KEY IN LOG'}), key = await ask('PUT', '/api/settings/keys', {name: 'gemini', key: 'AIza-FAKE-KEY-IN-LOG-0001'});
  const all = [...logs, ...app.log].join('') + bad.text + key.text;
  for (const x of [PASSWORD, HASH, SECRET, cookie.split('=')[1]!, 'WRONG-PASSWORD-IN-LOG', 'BAD KEY IN LOG', 'FAKE-KEY-IN-LOG']) assert.ok(!all.includes(x), x);
});

test('설정이 빠지면 main.ts가 까닭을 알리고 켜지지 않는다', () => {
  const run = (more: Record<string, string>, args: string[] = []) => spawnSync(process.execPath, [path.join(import.meta.dirname, '../src/server/main.ts'), ...args], {env: {...process.env, DATA_DIR: path.join(dir, 'data'), PORT: '24413', ENV_FILE: path.join(dir, '.env'), ...env, ...more}, encoding: 'utf8', timeout: 60_000});
  for (const [more, args, say] of [[{LOGIN_HASH: ''}, [], /LOGIN_HASH/], [{LOGIN_SECRET: 'x'}, [], /LOGIN_SECRET/], [{}, ['--local-ai'], /--local-ai/]] as [Record<string, string>, string[], RegExp][]) {
    const {status, stderr} = run(more, args);
    assert.equal(status, 1);
    assert.match(stderr, say);
    assert.ok(!stderr.includes(SECRET) && !stderr.includes(HASH));
  }
});

test('비밀번호를 만드는 명령', () => {
  const run = (input: string) => spawnSync(process.execPath, [path.join(import.meta.dirname, '../src/server/password.ts')], {input, encoding: 'utf8', timeout: 60_000});
  const mine = run(`짧다\n${PASSWORD}\n${PASSWORD}\n`);
  assert.equal(mine.status, 0, mine.stderr);
  assert.match(mine.stdout, /LOGIN_HASH=scrypt\.15\.8\.3\.[\w-]+\.[\w-]{43}\n/);
  assert.match(mine.stdout, /LOGIN_SECRET=[\w-]{43}\n/);
  assert.ok(!mine.stdout.includes(PASSWORD));
  assert.match(run('\n').stdout, /만든 비밀번호: \w{4}(-\w{4}){4}\n/);
});
