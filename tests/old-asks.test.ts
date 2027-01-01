import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import {after, before, test} from 'node:test';
import {printAsk} from '../src/server/view.ts';
import {ready, type Ready} from './ready.ts';
import {removeFolder} from './start-app.ts';

/** 대본을 새로 쓰면 장면과 구간의 번호가 되풀이된다. 앞의 대본에 적은 자료 요청과 AI로 만든 것이 관계없는 새 장면에 붙지 않아야 한다 */
let r: Ready;
const TEXT = '빵은 밀가루로 만듭니다. 반죽을 오래 치댑니다. 오븐에서 굽습니다. 식혀서 먹습니다.';
before(async () => { r = await ready(24436, {lines: 4}); });
after(async () => { await r?.app.kill(); if (r) removeFolder(r.dir); });
const row = (scope: string, target: string | null, raw: string, more: object = {}) => ({scope, target, raw, exclude: '', must: false, use: 'refined', edited: null, ...more});
const own = (p: any) => p.asks.asks.map((a: any) => [a.id, a.raw]);

test('붙여넣은 새 대본에는 앞의 장면, 구간 요청이 붙지 않고 "이전 대본의 요청"으로 남는다. 맞바꾸면 제자리로 돌아온다', async () => {
  const id = await r.make(), first = await r.get(id), [scene] = first.scenes.scenes, [section] = first.script.sections;
  await r.ok('PUT', `/projects/${id}/asks`, {from: first.view.prints.asks, asks: [row('video', null, '사진 위주로'), row('phrase', scene.id, '그 식당의 간판', {must: true}), row('section', section.id, '우주선 안', {exclude: '만화'})]});
  const put = await fetch(`${r.app.url}/api/projects/${id}/files?${new URLSearchParams({name: 'x.jpg', allowed: '1', tool: 'Gemini 앱', scene: scene.id})}`, {method: 'PUT', headers: {'x-app': '1'}, body: fs.readFileSync(path.join(import.meta.dirname, '../src/web/sample/launch.jpg'))}), made = ((await put.json()) as {id: string}).id;
  await r.job(id, 'refine');
  const was = await r.get(id);
  assert.ok(was.asks.asks.every((a: any) => a.refined), '모두 다듬었다');
  await r.ok('POST', `/projects/${id}/paste`, {text: TEXT});
  let p = await r.get(id);
  assert.deepEqual(own(p), [['video', '사진 위주로']], '영상 전체 요청만 남는다');
  assert.deepEqual(p.asks.old.map((o: any) => [o.scope, o.raw, o.exclude, o.must, o.place]), [['phrase', '그 식당의 간판', '', true, scene.text], ['section', '우주선 안', '만화', false, section.name]]);
  assert.equal(p.media.media.find((m: any) => m.id === made).ai.scene, null, 'AI로 만든 것도 새 장면의 후보가 아니다');

  // 구간에 다시 붙인다. 이미 요청이 있는 자리는 덮지 않는다
  const [phrase, sect] = p.asks.old, target = p.script.sections[0].id;
  assert.equal((await r.app.call('POST', `/projects/${id}/asks/old/${phrase.id}`, {to: {scope: 'phrase', target: '없는장면'}})).status, 400);
  assert.equal((await r.app.call('POST', `/projects/${id}/asks/old/${phrase.id}`, {to: {scope: 'phrase', target: 'zz'}})).status, 404);
  await r.ok('POST', `/projects/${id}/asks/old/${phrase.id}`, {to: {scope: 'section', target}});
  assert.equal((await r.app.call('POST', `/projects/${id}/asks/old/${sect.id}`, {to: {scope: 'section', target}})).status, 400);
  await r.ok('POST', `/projects/${id}/asks/old/${sect.id}`, {to: null});
  p = await r.get(id);
  assert.deepEqual([own(p), p.asks.old], [[['video', '사진 위주로'], [`section-${target}`, '그 식당의 간판']], []]);

  await r.ok('POST', `/projects/${id}/script/swap`);
  const back = await r.get(id);
  assert.deepEqual(back.asks.asks, was.asks.asks, '다듬은 것까지 그대로다');
  assert.deepEqual([back.asks.old, back.asks.questions, back.media.media.find((m: any) => m.id === made).ai.scene], [[], was.asks.questions, scene.id]);
  await r.ok('POST', `/projects/${id}/script/swap`);
  assert.deepEqual(own(await r.get(id)), own(p), '다시 맞바꾸면 새 대본의 것이다');
});

test('대본만 새로 쓰면 구간 요청은 그대로고, 구성부터 새로 만든 뒤 맞바꿔도 모두 돌아온다', async () => {
  const id = await r.make(), first = await r.get(id), [scene] = first.scenes.scenes, [section] = first.script.sections, asks = [row('phrase', scene.id, '간판'), row('section', section.id, '우주선 안')];
  await r.ok('PUT', `/projects/${id}/asks`, {from: first.view.prints.asks, asks});
  const saved = own(await r.get(id));
  await r.job(id, 'script', {again: true});
  let p = await r.get(id);
  assert.deepEqual([own(p), p.asks.old.map((o: any) => o.raw)], [[[`section-${section.id}`, '우주선 안']], ['간판']]);
  await r.ok('POST', `/projects/${id}/script/swap`);
  await r.job(id, 'outline', {again: true});
  p = await r.get(id);
  assert.deepEqual([own(p), p.asks.old.map((o: any) => o.raw)], [[[`phrase-${scene.id}`, '간판']], ['우주선 안']], '대본이 그대로면 장면 요청도 그대로다');
  await r.job(id, 'script', {again: true});
  assert.deepEqual((await r.get(id)).asks.asks, []);
  await r.ok('POST', `/projects/${id}/script/swap`);
  assert.deepEqual(own(await r.get(id)).toSorted(), saved.toSorted());
});

test('맞바꿔도 새로 적은 영상 전체 요청에 옛 질문과 답이 붙지 않는다', async () => {
  const id = await r.make(), {scenes: {scenes: [scene]}, view} = await r.get(id), question = (ask_id: string, text: string, q = 'q1') => ({id: q, ask_id, text, options: [{label: '가', effect: ''}, {label: '나', effect: ''}], recommended: '가', answer: '나'});
  await r.ok('PUT', `/projects/${id}/asks`, {from: view.prints.asks, asks: [row('video', null, '사진 위주로'), row('phrase', scene.id, '간판')]});
  await r.job(id, 'refine');
  r.change(id, 'asks', (d) => { d.questions = [question('video', '옛 질문'), question(`phrase-${scene.id}`, '장면 질문', 'q2')]; });
  await r.ok('POST', `/projects/${id}/paste`, {text: TEXT});
  let p = await r.get(id);
  await r.ok('PUT', `/projects/${id}/asks`, {from: p.view.prints.asks, asks: [row('video', null, '영상을 많이')]});
  // 새 요청을 다듬고 질문에 답한 모습
  r.change(id, 'asks', (d) => { Object.assign(d.asks[0].refined, {affects: [], from: printAsk(d.asks[0])}); d.questions = [question('video', '새 질문', 'q2')]; });
  await r.ok('POST', `/projects/${id}/script/swap`);
  p = await r.get(id);
  assert.deepEqual(p.asks.questions.map((q: any) => [q.ask_id, q.text]).toSorted(), [[`phrase-${scene.id}`, '장면 질문'], ['video', '새 질문']]);
  assert.equal(new Set(p.asks.questions.map((q: any) => q.id)).size, 2, '번호가 겹치지 않는다');
});
