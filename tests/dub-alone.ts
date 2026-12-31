import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import {after, before, test} from 'node:test';
import {setTimeout as wait} from 'node:timers/promises';
import {hasVoiceModel} from '../src/server/voice.ts';
import {removeFolder, startApp, tempFolder} from './start-app.ts';

/** 더빙. claude와 웹은 가짜이고 음성은 이 PC의 진짜 모델로 만든다 */
const PORT = 24386, dir = tempFolder(), skip = !hasVoiceModel() && '음성 모델이 없다';
let app: Awaited<ReturnType<typeof startApp>>, id: string;
before(async () => { fs.writeFileSync(path.join(dir, 'fake.json'), '{"auto": true}'); app = await startApp(dir, PORT); });
after(async () => { await app.kill(); removeFolder(dir); });
const ok = async (method: string, at: string, body?: unknown) => { const r = await app.call(method, at, body); assert.ok(r.status < 300, `${method} ${at} ${r.status} ${JSON.stringify(r.body.error)}`); return r.body; };
const get = () => ok('GET', `/projects/${id}`);
const done = async () => { for (;;) { const p = await get(); if (p.job?.state !== 'running') return p; await wait(30); } };
const dub = async () => { await ok('POST', `/projects/${id}/confirm`, {what: 'script'}); await ok('POST', `/projects/${id}/job`, {kind: 'dub'}); };
const files = (p: any) => Object.fromEntries(p.voice.lines.map((v: any) => [v.line_id, v.takes.find((t: any) => t.id === v.take).file]));
const edit = async (change: (l: any) => any) => { const p = await get(); return ok('PUT', `/projects/${id}/lines`, {from: p.view.prints.lines, lines: p.script.lines.map(({by: _, kind: __, ...l}: any) => change(l))}); };

test('더빙하는 동안 다른 화면이 0.2초 안에 답하고, 멈추면 그 뒤부터 이어진다', {skip}, async () => {
  ({id} = await ok('POST', '/projects', {topic: '더빙 시험', format: 'long'}));
  await ok('POST', `/projects/${id}/paste`, {text: '첫 문장을 읽습니다. 둘째 문장도 읽습니다.\n\n셋째 문장은 조금 더 길게 읽어 봅니다. 마지막입니다.'});
  await dub();
  const slow: number[] = [];
  let p = await get();
  while (p.job.state === 'running' && p.voice.lines.length < 2) {
    for (const at of ['/home', `/projects/${id}`, '/settings']) { const from = performance.now(); await ok('GET', at); slow.push(performance.now() - from); }
    await wait(20);
    p = await get();
  }
  assert.ok(slow.length > 20, `${slow.length}번 쟀다`);
  assert.ok(Math.max(...slow) < 200, `가장 늦은 답 ${Math.round(Math.max(...slow))}ms`);
  await ok('DELETE', `/projects/${id}/job`);
  p = await get();
  assert.equal(p.job.state, 'canceled');
  const made = files(p), count = Object.keys(made).length;
  assert.ok(count >= 2 && count < 4);
  await dub();
  p = await done();
  assert.equal(p.job.state, 'done', JSON.stringify(p.job.error));
  assert.deepEqual([p.view.dubbed, p.view.guess, Object.keys(files(p)).length], [true, false, 4]);
  for (const [line, file] of Object.entries(made)) assert.equal(files(p)[line], file, '만든 것은 다시 만들지 않는다');
});

test('문장 하나를 고치면 그 문장만 다시 만든다', {skip}, async () => {
  const before = await get();
  await edit((l) => (l.id === '02' ? {...l, text: '둘째 문장을 고쳤습니다.'} : l));
  assert.deepEqual((await get()).view.lines.map((l: any) => l.voice), ['ok', 'stale', 'ok', 'ok']);
  await dub();
  const p = await done(), a = files(before), b = files(p);
  assert.equal(p.job.state, 'done', JSON.stringify(p.job.error));
  assert.deepEqual(Object.keys(b).filter((k) => a[k] !== b[k]), ['02']);
  // 문장의 시각은 앞 문장들의 길이와 간격을 더한 값이다
  const out = p.voice.lines.toSorted((x: any, y: any) => x.line_id.localeCompare(y.line_id));
  assert.ok(Math.abs(p.view.lines[2].start - (out[0].out.seconds + out[1].out.seconds + 0.6)) < 0.001);
});

test('다시 읽기는 3개까지, 고른 음성을 쓴다. 발음을 고치면 그 글로 읽는다', {skip}, async () => {
  const first = (await get()).voice.lines.find((v: any) => v.line_id === '04').take;
  for (let i = 0; i < 2; i++) await ok('POST', `/projects/${id}/lines/04/take`);
  assert.equal((await app.call('POST', `/projects/${id}/lines/04/take`)).status, 400);
  let line = (await get()).voice.lines.find((v: any) => v.line_id === '04');
  assert.equal(line.takes.length, 3);
  assert.notEqual(line.take, first);
  await ok('PATCH', `/projects/${id}/voice`, {line: '04', take: first});
  line = (await get()).voice.lines.find((v: any) => v.line_id === '04');
  assert.equal(line.take, first);
  await edit((l) => (l.id === '04' ? {...l, read_as: '진짜 마지막입니다'} : l));
  let p = await get();
  assert.deepEqual([p.view.lines[3].voice, p.script.lines[3].text, p.view.confirmed], ['stale', '마지막입니다.', true], '자막은 그대로고 확정도 풀리지 않는다');
  await ok('POST', `/projects/${id}/lines/04/take`);
  p = await get();
  assert.deepEqual([p.view.lines[3].voice, p.voice.lines.find((v: any) => v.line_id === '04').takes.length], ['ok', 1]);
  // 앞으로도 이렇게 읽기는 그 말이 든 문장만 바뀐다
  await ok('PATCH', '/settings', {readings: [{from: '셋째', to: '세 번째'}]});
  assert.deepEqual((await get()).view.lines.map((l: any) => l.voice), ['ok', 'ok', 'stale', 'ok']);
  await ok('PATCH', '/settings', {readings: []});
});

test('속도, 높낮이, 간격은 음성을 다시 만들지 않고 바뀐다', {skip}, async () => {
  const before = await get(), {voice} = before.project;
  await ok('PATCH', `/projects/${id}`, {voice: {...voice, speed: 1.1, pitch: 1, gap: 0.6}});
  let p = await get();
  for (let i = 0; i < 100 && p.voice.lines.some((v: any) => v.out.file === v.takes.find((t: any) => t.id === v.take).file); i++) { await wait(50); p = await get(); }
  assert.deepEqual(files(p), files(before));
  for (const v of p.voice.lines) { const take = v.takes.find((t: any) => t.id === v.take); assert.ok(Math.abs(v.out.seconds - take.seconds / 1.1) < 0.06, `${v.out.seconds} ${take.seconds / 1.1}`); }
  assert.equal(p.view.dubbed, true);
  const sound = await fetch(`${app.url}/api/media/${id}/voice/01`);
  assert.deepEqual([sound.status, sound.headers.get('content-type')], [200, 'audio/wav']);
  await ok('PATCH', `/projects/${id}`, {voice: {...voice, speaker: 6}});
  assert.ok((await get()).view.lines.every((l: any) => l.voice === 'stale'), '목소리를 바꾸면 모두 다시 만든다');
  assert.equal((await fetch(`${app.url}/api/voices/5`)).status, 200);
  assert.equal((await app.call('GET', '/voices/10')).status, 400);
});
