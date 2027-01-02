import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {after, test} from 'node:test';
import {RenderInternals} from '@remotion/renderer';

/** 이 PC에서 켰을 때: 여러 영상을 함께 넣어도 바꾸기는 하나씩 하고, 메모리가 모자라면 거절하지 않고 적게 쓰는 방법으로 바꾼다 */
const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'studio-test-'));
Object.assign(process.env, {DATA_DIR: path.join(dir, 'data'), TEMP: dir, TMP: dir});
delete process.env.SERVER_MODE;
const {newProject} = await import('../src/server/templates.ts'), {addFile, memory} = await import('../src/server/media.ts'), {ff} = await import('../src/server/ffmpeg.ts');
after(() => fs.rmSync(dir, {recursive: true, force: true, maxRetries: 5}));

test('바꾸기는 하나씩 돌고, 앞의 것이 실패하거나 취소돼도 뒤의 것이 이어진다', async (t) => {
  const from = path.join(import.meta.dirname, '../samples/space-sandwich/assets'), files = ['clip-launch', 'clip-award', 'clip-parade'].map((n) => ({n, file: path.join(dir, `${n}.mov`)}));
  for (const {n, file} of files) await ff('ffmpeg', ['-y', '-v', 'error', '-i', path.join(from, `${n}.mp4`), '-t', '2', '-an', '-c:v', 'prores_ks', '-profile:v', '0', file]);
  const real = RenderInternals.callFf, ways: string[] = [];
  let now = 0, most = 0;
  t.mock.method(RenderInternals, 'callFf', (o: Parameters<typeof real>[0]) => {
    const task = real(o), args = o.args.map(String).join(' ');
    if (args.includes('libx264')) { ways.push(args); most = Math.max(most, ++now); const end = () => { now--; }; void task.then(end, end); }
    return task;
  });
  const {id} = newProject('함께 넣기', 'long'), frees = [8 * 1024 ** 3, 0, 0], stop = new AbortController();
  memory.free = () => frees.shift() ?? 0;
  const put = ({n, file}: {n: string; file: string}, signal?: AbortSignal) => addFile(id, new Blob([fs.readFileSync(file)]).stream() as never, {title: n, allowed: true, credit: ''}, signal);
  const all = Promise.allSettled([put(files[0]!), put(files[1]!, stop.signal), put(files[2]!)]);
  while (!ways.length) await new Promise((go) => setTimeout(go, 5));
  stop.abort();
  assert.deepEqual((await all).map((x) => x.status), ['fulfilled', 'rejected', 'fulfilled']);
  assert.equal(most, 1);
  assert.deepEqual([ways[0]!.includes('sliced-threads'), ways.at(-1)!.includes('sliced-threads')], [false, true]);
});
