import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import {after, before, beforeEach, test} from 'node:test';
import {setTimeout as wait} from 'node:timers/promises';
import {answerFor} from './fake-answers.ts';
import {ready, type Ready} from './ready.ts';
import {removeFolder} from './start-app.ts';

/** 자료 찾기가 멈추거나, 맞는 것이 없거나, 자료처가 막힌 때. claude와 웹은 가짜이고 음성은 일정한 소리다 */
let r: Ready, {app, claude, web, calls, ok, get, done, job, change, find, make} = {} as Ready;
type Sent = {scope: string; target: string | null; raw: string; exclude?: string; must?: boolean; use?: string; edited?: string | null};
const write = async (id: string, asks: Sent[]) => { const p = await get(id); return ok('PUT', `/projects/${id}/asks`, {from: p.view.prints.asks, asks: asks.map((a) => ({exclude: '', must: false, use: 'refined', edited: null, ...a}))}); };
const picked = (p: any) => p.scenes.scenes.filter((s: any) => s.pick), mediaOf = (p: any, s: any) => p.media.media.find((m: any) => m.id === s.pick);

before(async () => { r = await ready(24373, {lines: 6}); ({app, claude, web, calls, ok, get, done, job, change, find, make} = r); });
beforeEach(() => { claude(); web(); });
after(async () => { await app?.kill(); if (r) removeFolder(r.dir); });

test('중간에 멈추면 찾은 것은 남고, 이어서 하면 남은 장면만 찾는다', async () => {
  const id = await make();
  claude({delay: 250});
  await ok('POST', `/projects/${id}/confirm`, {what: 'asks'});
  await ok('POST', `/projects/${id}/job`, {kind: 'find'});
  for (;;) { if (picked(await get(id)).length >= 2) break; await wait(20); }
  await ok('DELETE', `/projects/${id}/job`);
  const half = await get(id), kept = picked(half).map((s: any) => [s.id, s.pick]);
  assert.equal(half.job.state, 'canceled');
  assert.ok(kept.length < half.scenes.scenes.length);
  assert.equal(half.state.page, 'scenes');
  claude();
  const p = await job(id, 'find');
  assert.equal(picked(p).length, p.scenes.scenes.length);
  assert.deepEqual(kept.filter(([scene, pick]: [string, string]) => p.scenes.scenes.find((s: any) => s.id === scene).pick !== pick), []);
  const again = calls('pick').map((c) => c.text).join('\n');
  for (const [scene] of kept) assert.ok(!again.includes(`장면 ${scene} /`), `${scene}은 다시 고르지 않는다`);
});

test('사용량이 다 차면 멈추고, 이어서 하면 남은 것만 한다', async () => {
  const id = await make();
  claude({tasks: {pick: ['limit', 'limit']}});
  let p = await find(id);
  assert.deepEqual([p.job.state, p.job.resume.kind], ['limited', 'find']);
  claude();
  p = await job(id, 'find');
  assert.equal(picked(p).length, p.scenes.scenes.length);
});

test('맞는 것이 없으면 한 번 더 찾고, 그래도 없으면 까닭과 대신 쓸 것을 남긴다', async () => {
  const id = await make(), first = answerFor as (task: string, input: string) => any;
  change(id, 'scenes', (d) => { d.scenes = d.scenes.map((s: any, i: number) => (i ? {...s, pick_by: 'user', pick: null, kept: null} : s)); });
  const none = (sheet: string) => { const a = first('pick', sheet); return {picks: a.picks.map((x: any) => ({...x, choice: null, sure: false, reason: '존 영이 아닙니다.', candidates: x.candidates.map((c: any) => ({...c, relation: 'related', verdict: 'weak'}))}))}; };
  // 후보의 수를 미리 알 수 없어 넉넉히 적는다. 모르는 이름은 버려진다
  const sheet = `<scenes>\n${JSON.stringify([{id: '01a', text: ''}])}\n</scenes>\n\n<candidates-material-1>\n${JSON.stringify([...'ABCDEFGH'].map((label) => ({scene: '01a', label})))}\n</candidates-material-1>`;
  claude({tasks: {pick: [none(sheet), none(sheet)]}});
  const p = await find(id), scene = p.scenes.scenes[0];
  assert.equal(calls('pick').length, 2);
  assert.deepEqual([scene.pick, scene.reason, p.view.board[0].why, p.view.board[0].searched], [null, '존 영이 아닙니다.', '존 영이 아닙니다.', true]);
  assert.ok(scene.candidates.length > 4 && scene.candidates.every((c: any) => c.relation === 'related'));
  assert.ok(p.scenes.scenes.slice(1).every((s: any) => s.pick === null && s.pick_by === 'user'), '직접 고른 장면은 건드리지 않는다');
  claude();
  await job(id, 'find');
  assert.equal(calls('pick').length, 0, '없다고 정한 장면은 저절로 다시 찾지 않는다');
  const again = await job(id, 'find', {scenes: ['01a']});
  assert.ok(again.scenes.scenes[0].pick, '그 장면만 다시 찾을 수 있다');
  // 직접 고르기: 조건을 확인해야 하는 자료와 없는 자료는 넣지 않고, 고른 것은 다시 찾아도 그대로다
  const put = (media: string) => app.call('POST', `/projects/${id}/scenes/01a/pick`, {media}), other = again.scenes.scenes[0].candidates.find((c: any) => c.media !== again.scenes.scenes[0].pick).media;
  change(id, 'media', (d) => { d.media.push({...d.media[0], id: 'bysa', source_id: 'bysa', use: 'ask', allowed: false}); });
  assert.deepEqual([(await put('bysa')).status, (await put('nothing')).status, (await put(other)).status], [409, 404, 200]);
  const kept = await job(id, 'find', {scenes: ['01a']});
  assert.deepEqual([kept.scenes.scenes[0].pick, kept.scenes.scenes[0].pick_by], [other, 'user']);
});

test('실제 자료가 필요한 장면에 관련 자료를 고른 답은 받지 않는다', async () => {
  const id = await make();
  change(id, 'scenes', (d) => { d.scenes = d.scenes.map((s: any, i: number) => (i ? {...s, pick_by: 'user'} : s)); });
  const wrong = {picks: [{phrase_id: '01a', choice: 'A', sure: true, reason: '비슷합니다.', candidates: [...'ABCDEFGH'].map((label) => ({label, sees: '다른 사람', relation: 'related', verdict: 'fit', problem: null}))}]};
  claude({tasks: {pick: [wrong, wrong, wrong, wrong]}});
  assert.equal((await find(id)).scenes.scenes[0].pick, null);
});

test('자료처가 막혀 찾지 못한 장면은 없다고 정하지 않고, 그곳을 빼고 이어 찾을 수 있다', async () => {
  const id = await make();
  change(id, 'scenes', (d) => { d.scenes = d.scenes.map((s: any, i: number) => (i ? {...s, pick_by: 'user'} : {...s, queries: [{source: 'pixabay', q: `steak ${id}`}]})); });
  change(id, 'media', (d) => { d.media = []; });
  web({busy: ['pixabay']});
  let p = await find(id);
  assert.deepEqual([p.scenes.scenes[0].pick, p.view.board[0].searched], [null, false]);
  p = await job(id, 'find', {without: ['pixabay']});
  assert.equal(mediaOf(p, p.scenes.scenes[0]).source, 'commons');
});

test('자료처가 잠깐 바빠 찾아보지 못한 장면은 끝에 저절로 한 번 더 찾는다', async () => {
  const id = await make();
  change(id, 'scenes', (d) => { d.scenes = d.scenes.map((s: any, i: number) => (i ? {...s, pick_by: 'user'} : {...s, queries: [{source: 'commons', q: `Busy ${id}`}]})); });
  change(id, 'media', (d) => { d.media = []; });
  web({busy: ['commons'], delay: 60});
  await ok('POST', `/projects/${id}/confirm`, {what: 'asks'});
  await ok('POST', `/projects/${id}/job`, {kind: 'find'});
  for (;;) { if ((await get(id)).job.log.some((l: any) => l.text.includes('남겨 두었습니다'))) break; await wait(5); }
  web();
  assert.ok((await done(id)).scenes.scenes[0].pick);
});

test('요청을 바꾸면 걸린 장면만 다시 찾는다. 새로 못 찾으면 앞의 자료를 지우지 않는다', async () => {
  const id = await make(), before = await find(id), was = before.scenes.scenes;
  await write(id, [{scope: 'phrase', target: '02a', raw: '주머니를 가까이', use: 'raw'}]);
  claude({tasks: {pick: [{picks: []}, {picks: []}, {picks: []}, {picks: []}]}});
  const p = await find(id), now = p.scenes.scenes;
  assert.deepEqual(now.filter((s: any, i: number) => s.pick !== was[i].pick || s.asked !== was[i].asked).map((s: any) => s.id), ['02a']);
  assert.equal(now.find((s: any) => s.id === '02a').pick, was.find((s: any) => s.id === '02a').pick);
  assert.match(p.view.board.find((b: any) => b.id === '02a').why, /이전 자료를 두었습니다/);
  assert.equal(calls('review-scenes').length, 0);
});

test('완성한 뒤에 적기만 한 요청의 수를 알린다. 검색하면 0이 되고, 직접 고른 장면에는 세지 않는다', async () => {
  const id = await make(), p = await find(id), asks = async () => { const {state} = await get(id), card = (await ok('GET', '/home')).videos.find((v: any) => v.id === id); assert.equal(card.asks, state.asks, '카드도 같은 수다'); return [state.page, state.asks]; };
  fs.mkdirSync(path.join(app.data, 'projects', id, 'render'), {recursive: true});
  fs.writeFileSync(path.join(app.data, 'projects', id, 'render/film.json'), JSON.stringify({v: 1, from: '0123456789abcdef', seconds: p.view.total, frames: 30, size: 1, made: new Date().toISOString(), way: 'web', why: null, took: 1, problems: [], measured: {}, credits: [], parts: []}));
  fs.copyFileSync(path.join(r.dir, 'clip.mp4'), path.join(app.data, 'projects', id, 'render/film.mp4'));
  change(id, 'scenes', (d) => { for (const s of d.scenes) Object.assign(s, {sure: true, kept: null}); });
  assert.deepEqual(await asks(), ['edit', 0]);
  const [first, second] = p.scenes.scenes;
  await write(id, [{scope: 'phrase', target: first.id, raw: '파란 하늘이 보이게'}, {scope: 'phrase', target: second.id, raw: '사람이 크게'}]);
  assert.deepEqual(await asks(), ['edit', 2], '할 일은 편집 그대로이고 수만 알린다');
  await job(id, 'refine');
  assert.deepEqual(await asks(), ['edit', 2], '다듬기만 한 것은 검색한 것이 아니다');
  change(id, 'scenes', (d) => { Object.assign(d.scenes[1], {by: 'user'}); });
  assert.deepEqual(await asks(), ['edit', 1], '직접 고른 장면만 남은 요청은 세지 않는다');
  await find(id);
  assert.equal((await asks())[1], 0);
});
