import assert from 'node:assert/strict';
import http from 'node:http';
import {test} from 'node:test';
import {BLOCKED, listenAnywhere} from '../src/server/port.ts';

test('적어 둔 포트는 정말 fetch가 막는 것이다', async () => {
  for (const port of BLOCKED) await assert.rejects(fetch(`http://127.0.0.1:${port}`), (e: Error) => /bad port/.test(String((e.cause as Error)?.message)), String(port));
});
test('빈 포트가 브라우저에서 막힌 번호이면 다시 받는다', async (t) => {
  const server = http.createServer(), given = [4045, 6000, 24999], real = server.address.bind(server);
  t.mock.method(server, 'address', () => ({...(real() as object), port: given.shift()}) as ReturnType<typeof real>);
  assert.equal(await listenAnywhere(server, '127.0.0.1'), 24999);
  assert.deepEqual(given, []);
  await new Promise((done) => server.close(done));
});
