import assert from 'node:assert/strict';
import {spawnSync} from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {after, test} from 'node:test';

/** 만드는 동안의 파일을 임시 디스크에 두는 것. 끝까지 만드는 것은 render-visitor.ts를 WITH_SCRATCH=1로 본다 */
const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'studio-test-')), DATA = path.join(dir, 'data'), WORK = path.join(dir, 'work');
Object.assign(process.env, {DATA_DIR: DATA, SERVER_MODE: '1', SCRATCH_DIR: WORK});
fs.mkdirSync(DATA, {recursive: true});
const {accountOf, inAccount, OWNER} = await import('../src/server/account.ts'), s = await import('../src/server/scratch.ts'), {disk, holdDisk} = await import('../src/server/limits.ts');
const A = accountOf('aaaaaaaaaaaaaaaa'), B = accountOf('bbbbbbbbbbbbbbbb'), MB = 1024 ** 2, day = 86_400_000;
after(() => fs.rmSync(dir, {recursive: true, force: true, maxRetries: 5}));
const put = (who: typeof A, project: string, ago = 0) => inAccount(who, () => { const at = s.scratchOf(project)!; fs.mkdirSync(at, {recursive: true}); fs.writeFileSync(path.join(at, 'x.mp4'), 'x'); const t = new Date(Date.now() - ago); fs.utimesSync(path.join(at, 'x.mp4'), t, t); fs.utimesSync(at, t, t); return at; });

test('자료 폴더와 겹치거나 덜 적은 폴더로는 켜지지 않는다. 적지 않으면 쓰지 않는다', () => {
  const run = (value: string) => spawnSync(process.execPath, ['-e', `import('${new URL('../src/server/scratch.ts', import.meta.url)}').then((m) => console.log(m.SCRATCH, m.isApart()))`], {env: {...process.env, SCRATCH_DIR: value}, encoding: 'utf8'});
  for (const bad of [DATA, path.join(DATA, 'x'), dir, 'work']) { const {status, stderr} = run(bad); assert.notEqual(status, 0, bad); assert.match(stderr, /SCRATCH_DIR/); }
  assert.equal(run('').stdout.trim(), 'null false');
});

test('사람마다 폴더가 다르고, 오래된 것부터 지우되 만드는 중인 것은 두고, 계정과 함께 지운다', () => {
  const a = put(A, 'p1', 3 * day), b = put(B, 'p1', day), c = put(OWNER, 'p2', day / 2), busy = put(A, 'p3', 9 * day);
  assert.equal(new Set([a, b, c, busy]).size, 4);
  s.sweepScratch((p) => p === 'p3');
  assert.deepEqual([a, b, c, busy].map((x) => fs.existsSync(x)), [false, true, true, true]);
  s.sweepScratch((p) => p === 'p3', () => fs.existsSync(b));
  assert.deepEqual([b, c, busy].map((x) => fs.existsSync(x)), [false, true, true]);
  s.dropMine(A);
  assert.deepEqual([busy, c].map((x) => fs.existsSync(x)), [false, true]);
});

test('완성본을 옮기다 그만두거나 꺼져도 앞의 영상은 그대로다', async () => {
  const from = path.join(WORK, 'new.mp4'), to = path.join(DATA, 'render', 'new.mp4');
  fs.writeFileSync(from, Buffer.alloc(5 * MB, 7));
  const part = await s.bring(from, to);
  assert.deepEqual([part, fs.readFileSync(part).equals(fs.readFileSync(from))], [`${to}.part`, true]);
  fs.rmSync(part);
  await assert.rejects(s.bring(from, to, AbortSignal.abort()));
  assert.deepEqual(fs.readdirSync(path.dirname(to)), []);
  await assert.rejects(s.bring(path.join(WORK, 'none.mp4'), to));
  assert.deepEqual(fs.readdirSync(path.dirname(to)), []);
});

test('디스크가 둘이면 볼륨에는 완성본의 크기만, 임시 디스크에는 만드는 동안의 크기를 본다', (t) => {
  const real = fs.statSync;
  t.mock.method(fs, 'statSync', ((at: string, ...rest: []) => (at === WORK ? {...real(at), dev: -1} : real(at, ...rest))) as never);
  let volume = 1000 * MB, temp = 3000 * MB;
  t.mock.method(disk, 'free', () => volume); t.mock.method(s.scratch, 'free', () => temp);
  assert.equal(s.isApart(), true);
  const one = holdDisk(2700 * MB, 900 * MB);
  assert.throws(() => holdDisk(100 * MB, 10 * MB), /서버의 저장 공간이 부족해/);
  volume = 5000 * MB;
  assert.throws(() => holdDisk(300 * MB, 100 * MB), /임시 저장 공간이 부족해/);
  one(100 * MB, 900 * MB);
  holdDisk(300 * MB, 100 * MB)(0);
  one(0);
  // 지난 영상의 것을 지우면 자리가 나는 때
  const old = put(OWNER, 'old', day);
  temp = 500 * MB;
  t.mock.method(s.scratch, 'free', () => (fs.existsSync(old) ? 500 : 3000) * MB);
  holdDisk(2700 * MB, 900 * MB, () => false)(0);
  assert.equal(fs.existsSync(old), false);
});

test('임시 폴더가 같은 디스크면 완성본을 옮기는 동안의 것까지 센다', (t) => {
  t.mock.method(disk, 'free', () => 3000 * MB);
  assert.equal(s.isApart(), false);
  assert.throws(() => holdDisk(2100 * MB, 900 * MB), /필요한 양 3000MB/);
  holdDisk(2000 * MB, 800 * MB)(0);
});
