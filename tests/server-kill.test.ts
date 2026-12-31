import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import {after, before, test} from 'node:test';
import {setTimeout as wait} from 'node:timers/promises';
import {removeFolder, startApp, tempFolder} from './start-app.ts';

const PORT = 24374, dir = tempFolder();
let app: Awaited<ReturnType<typeof startApp>>;
before(async () => { app = await startApp(dir, PORT); });
after(async () => { await app.kill(); removeFolder(dir); });

test('저장하는 중에 꺼도 파일이 읽힌다', async () => {
  const id = (await app.call('POST', '/projects', {topic: '갑자기 끄기', format: 'long'})).body.id as string;
  for (let round = 0; round < 8; round++) {
    let on = true;
    const saving = (async () => { for (let i = 0; on; i++) await app.call('PATCH', `/projects/${id}`, {detail: `${i} `.repeat(4000)}).catch(() => { on = false; }); })();
    await wait(40 + round * 23);
    await app.kill();
    await saving;
    const saved = JSON.parse(fs.readFileSync(path.join(app.data, 'projects', id, 'project.json'), 'utf8'));
    assert.equal(saved.id, id);
    app = await startApp(dir, PORT);
    assert.equal((await app.call('GET', `/projects/${id}`)).status, 200);
  }
});
