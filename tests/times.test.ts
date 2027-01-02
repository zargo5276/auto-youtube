import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {setTimeout as wait} from 'node:timers/promises';
import {after, test} from 'node:test';

/** 예상 시간: 지난 기록으로 넓게 어림한다. 멈췄다 이은 것과 차례를 기다린 시간은 세지 않고, 사람마다 따로다 */
const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'studio-test-')), DATA = path.join(dir, 'data');
Object.assign(process.env, {SERVER_MODE: '1', DATA_DIR: DATA, TEMP: dir, TMP: dir});
const {accountOf, inAccount} = await import('../src/server/account.ts'), {newProject} = await import('../src/server/templates.ts'), {AppError, readJob} = await import('../src/server/files.ts'), {news, startJob, stopJob} = await import('../src/server/jobs.ts'), {recordTime, usualTime} = await import('../src/server/times.ts');
after(() => fs.rmSync(dir, {recursive: true, force: true, maxRetries: 5}));
const A = accountOf('aaaaaaaaaaaaaaaa'), B = accountOf('bbbbbbbbbbbbbbbb'), file = (a: typeof A) => path.join(a.dir, 'times.json'), times = (a: typeof A) => JSON.parse(fs.readFileSync(file(a), 'utf8'));

test('세 번 모이기 전에는 어림하지 않는다. 할 양에 맞춰 늘리고, 유난히 빠르거나 느린 하나는 뺀다', () => {
  inAccount(A, () => {
    recordTime('render', 60, 120); recordTime('render', 120, 240);
    assert.equal(usualTime('render', 60), null);
    recordTime('render', 60, 240);
    assert.deepEqual(usualTime('render', 60), [120, 240]);
    assert.deepEqual(usualTime('render', 600), [1200, 2400]);
    assert.equal(usualTime('render', 0), null, '할 양을 아직 모른다');
    for (const t of [1, 6000]) recordTime('render', 60, t);
    assert.deepEqual(usualTime('render', 60), [120, 240]);
    for (let i = 0; i < 20; i++) recordTime('script', 1, 100);
    assert.deepEqual(usualTime('script', 1), [100, 150], '같은 값만 있어도 폭을 둔다');
    assert.equal(times(A).script.length, 8);
  });
  assert.equal(inAccount(B, () => usualTime('render', 60)), null);
  fs.writeFileSync(file(A), '{깨진');
  assert.equal(inAccount(A, () => usualTime('render', 60)), null);
  fs.rmSync(file(A));
});

test('끝난 작업만 기록한다. 기다린 시간은 빼고, 실패한 뒤 이어서 한 것은 적지 않는다. 도는 작업의 소식에 예상 시간이 함께 간다', async () => {
  await inAccount(A, async () => {
    const {id} = newProject('시간', 'long'), end = async () => { while (news(A).job) await wait(10); };
    startJob(id, 'dub', async (w) => { w.wait(1); w.wait(1); await wait(400); w.wait(null); w.size!(2); await wait(100); });
    await end();
    assert.ok(times(A).dub[0] >= 0.045 && times(A).dub[0] < 0.15, String(times(A).dub));
    startJob(id, 'dub', async (w) => { w.size!(2); throw new AppError('broken', '실패', '다시'); });
    await end();
    assert.equal(readJob(id)!.state, 'failed');
    startJob(id, 'dub', async (w) => { w.size!(1); });
    await end();
    assert.equal(times(A).dub.length, 1);
    // 양을 알리지 않은 더빙은 적지 않는다
    startJob(id, 'dub', async () => {});
    await end();
    assert.equal(times(A).dub.length, 1);
    fs.writeFileSync(file(A), JSON.stringify({dub: [10, 12, 14]}));
    startJob(id, 'dub', async (w) => { await wait(50); w.size!(30); w.step('더빙', 0, 30); await new Promise<void>((done) => w.signal.addEventListener('abort', () => done())); });
    assert.equal(news(A).job!.usual, null);
    await wait(100);
    assert.deepEqual(news(A).job!.usual, [300, 450]);
    await stopJob(id);
    assert.equal(times(A).dub.length, 3, '중지한 것은 적지 않는다');
  });
});
