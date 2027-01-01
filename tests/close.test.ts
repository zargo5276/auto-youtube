import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import {after, test} from 'node:test';
import {setTimeout as wait} from 'node:timers/promises';
import {fakeAi, KEYS} from './fake-ai.ts';
import {removeFolder, tempFolder} from './start-app.ts';

/** 꺼지는 순간에 답을 기다리던 짧은 유료 글 AI 요청. 한 번 끄면 되돌릴 수 없어 파일을 따로 둔다 */
const dir = tempFolder(), fake = await fakeAi(), USAGE = path.join(dir, 'data/usage.jsonl');
Object.assign(process.env, {DATA_DIR: path.join(dir, 'data'), ENV_FILE: path.join(dir, '.env'), TEMP: dir});
const {ask} = await import('../src/server/connect/ask.ts'), {hosts} = await import('../src/server/connect/reply.ts'), {saveKey} = await import('../src/server/connect/keys.ts'), {readSettings, writeSettings} = await import('../src/server/files.ts');
const {NeedsPay, withPermit} = await import('../src/server/quote.ts'), {closeDown, patience} = await import('../src/server/close.ts');
Object.assign(hosts, fake.hosts);
saveKey('openai', KEYS.openai);
const first = readSettings(), choice = {maker: 'openai' as const, model: 'gpt-6.2-sol'};
writeSettings({...first, ai: {...first.ai, main: choice, light: choice}});
after(async () => { await fake.close(); removeFolder(dir); });
const lines = () => (fs.existsSync(USAGE) ? fs.readFileSync(USAGE, 'utf8').trim().split('\n').map((l) => JSON.parse(l)) : []);
/** 금액을 보고 확인한 것처럼 두 번 보낸다 */
const press = () => {
  const go = (token?: string) => withPermit(token, 'x', [{task: 'publish'}], () => ask('publish', '글', {project: '20261231-abcd'}));
  try { return go(); } catch (e) { assert.ok(e instanceof NeedsPay); return go(e.quote.id); }
};

test('꺼질 때 도는 짧은 유료 요청은 답과 금액을 받은 뒤에 꺼지고, 끝내 못 받으면 "금액 모름"으로 적는다', async () => {
  const good = {description: '설명', title_fix: null, title_reason: null};
  fake.plan.push({json: good}, 'hang');
  fake.state.slowText = 900;
  const got = press(), lost = press().then(() => null, (e: Error) => e);
  while (fake.got.length < 2) await wait(20);
  patience.paid = 2;
  const began = Date.now();
  await closeDown({close: () => undefined as never});
  assert.ok(Date.now() - began < 6000);
  assert.equal(lines().length, 2, '꺼지기 전에 둘 다 적었다');
  assert.deepEqual(await got, good);
  assert.match((await lost)!.message, /다시 시작/);
  const [paid, unknown] = lines();
  assert.ok(paid.ok && paid.est_usd > 0);
  assert.deepEqual([unknown.ok, unknown.est_usd, unknown.count], [false, undefined, 1]);
  // 꺼지는 중에는 새로 보내지 않고, 보내지 않은 것은 적지 않는다
  await assert.rejects(async () => press());
  assert.deepEqual([fake.got.length, lines().length], [2, 2]);
});
