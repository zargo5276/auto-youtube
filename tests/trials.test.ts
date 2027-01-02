import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import {after, before, test} from 'node:test';
import {ready, type Ready} from './ready.ts';
import {removeFolder} from './start-app.ts';

/** 자료를 찾은 뒤에 요청을 바꾸면 걸리는 장면의 전과 후를 보고 고른 장면만 바꾼다. 체크를 뺀 장면의 자료는 바뀌지 않는다 (docs/28 조각 10) */
let r: Ready;
before(async () => { r = await ready(24437, {lines: 6, find: true}); });
after(async () => { await r?.app.kill(); if (r) removeFolder(r.dir); });
/**
 * 이 장면이 처음에 쓰는 자료를 검색에는 나오지 않는 올린 사진으로 바꿔 둔다. 앱은 후보를 섞어 보여 주고 가짜 웹의 사진은 되풀이되어,
 * 그대로 두면 새로 찾은 것이 우연히 처음과 같을 때가 있다
 */
const useOwn = async (id: string, scene: string) => {
  const file = fs.readFileSync(path.join(import.meta.dirname, '../src/web/sample/launch.jpg')), {id: media} = await (await fetch(`${r.app.url}/api/projects/${id}/files?${new URLSearchParams({name: '올린 사진', allowed: '1'})}`, {method: 'PUT', headers: {'x-app': '1'}, body: new Uint8Array(Buffer.concat([file, Buffer.from(scene)]))})).json() as {id: string};
  r.change(id, 'scenes', (d) => { Object.assign(d.scenes.find((s: any) => s.id === scene), {pick: media, first_pick: media, mark: null}); });
};
const ask = (scope: string, target: string | null, raw: string) => ({scope, target, raw, exclude: '', must: false, use: 'refined', edited: null});
const write = async (id: string, asks: object[]) => { const p = await r.get(id); await r.ok('PUT', `/projects/${id}/asks`, {from: p.view.prints.asks, asks}); await r.job(id, 'refine'); };
const picks = (p: any) => Object.fromEntries(p.scenes.scenes.map((s: any) => [s.id, s.pick])), scenesFile = (id: string) => fs.readFileSync(r.file(id, 'scenes'), 'utf8');

test('걸리는 장면이 모두 보이고, 고른 장면만 바뀌고, 한 번에 되돌아간다', async () => {
  const id = await r.make(), lines = (await r.get(id)).script.lines, one = lines[0].section_id;
  await useOwn(id, (await r.get(id)).scenes.scenes.filter((s: any) => lines.find((l: any) => l.id === s.line_id).section_id === one)[1].id);
  const first = await r.get(id), {scenes} = first.scenes, section = first.script.sections.find((s: any) => first.script.lines.some((l: any) => l.section_id === s.id)).id;
  const inside = scenes.filter((s: any) => first.script.lines.find((l: any) => l.id === s.line_id).section_id === section).map((s: any) => s.id);
  assert.ok(inside.length >= 2);
  // 첫 장면은 직접 고른 것이다
  await r.ok('PATCH', `/projects/${id}/scenes`, [{id: inside[0], pick_by: 'user'}]);
  await write(id, [ask('section', section, '옛날 자료만')]);
  const was = scenesFile(id);
  let p = await r.job(id, 'compare');
  assert.equal(p.job.state, 'done', JSON.stringify(p.job.error));
  assert.deepEqual(p.trials.rows.map((x: any) => x.id).toSorted(), inside.toSorted(), '걸리는 장면이 모두, 걸리지 않는 장면은 없다');
  assert.deepEqual([p.trials.rows.every((x: any) => x.changed && !x.found), p.trials.rows.find((x: any) => x.id === inside[0]).own, p.trials.rows.find((x: any) => x.id === inside[1]).own], [true, true, false]);
  assert.equal(scenesFile(id), was, '비교만으로는 장면을 바꾸지 않는다');

  const target = inside.slice(1), calls = r.calls('pick').length;
  p = await r.job(id, 'compare', {scenes: target});
  assert.equal(p.job.state, 'done', JSON.stringify(p.job.error));
  assert.equal(scenesFile(id), was);
  assert.ok(r.calls('pick').length > calls);
  const found = p.trials.rows.filter((x: any) => x.found), other = picks(p);
  assert.deepEqual(found.map((x: any) => x.id).toSorted(), target.toSorted(), '고른 장면만 찾는다');
  for (const x of found) assert.ok(!Object.entries(other).some(([s, m]) => s !== x.id && m === x.draft.pick), '다른 장면이 쓰는 자료를 새로 고르지 않는다');

  const chosen = found.filter((x: any) => x.draft.pick && x.draft.pick !== other[x.id]).slice(0, 1).map((x: any) => x.id);
  assert.equal(chosen.length, 1);
  assert.equal((await r.app.call('POST', `/projects/${id}/trials/apply`, {scenes: [inside[0]]})).status, 409, '새 자료를 찾지 않은 장면은 바꾸지 못한다');
  assert.deepEqual(await r.ok('POST', `/projects/${id}/trials/apply`, {scenes: chosen}), {count: 1});
  p = await r.get(id);
  for (const s of p.scenes.scenes) {
    const old = scenes.find((x: any) => x.id === s.id);
    if (chosen.includes(s.id)) { assert.notEqual(s.pick, old.pick); assert.match(s.shows, /\//); } else assert.deepEqual([s.pick, s.shows, s.must_match, s.queries], [old.pick, old.shows, old.must_match, old.queries], s.id);
  }
  assert.deepEqual([p.view.asked, p.state.asks, p.trials.rows, p.trials.undo], [true, 0, [], 1], '요청을 확인한 것이 되고 남은 일이 없다');
  // 다시 찾아도 고르지 않은 장면은 그대로다
  const after = picks(p);
  p = await r.job(id, 'find');
  assert.deepEqual(picks(p), after);

  await r.ok('POST', `/projects/${id}/trials/undo`);
  p = await r.get(id);
  assert.deepEqual(picks(p), picks(first));
  assert.equal(p.trials.undo, 0);
  const used = p.media.media.find((m: any) => m.id === p.scenes.scenes.find((s: any) => s.id === chosen[0]).pick);
  assert.ok(used.file || used.drawn, '되돌린 자료의 파일이 남아 있다');
});

test('비교한 뒤에 장면이나 요청이 바뀌면 아무것도 바꾸지 않고 알린다. 멈춰도 찾은 것은 남는다', async () => {
  const id = await r.make();
  await useOwn(id, (await r.get(id)).scenes.scenes[0].id);
  const {scenes} = (await r.get(id)).scenes;
  await write(id, [ask('video', null, '사진 위주로')]);
  let p = await r.job(id, 'compare');
  assert.equal(p.trials.rows.length, scenes.length, '영상 전체 요청은 모든 장면에 걸린다');
  p = await r.job(id, 'compare', {scenes: scenes.slice(0, 2).map((s: any) => s.id)});
  const good = p.trials.rows.filter((x: any) => x.found && x.draft.pick && x.draft.pick !== scenes.find((s: any) => s.id === x.id).pick).map((x: any) => x.id), was = scenesFile(id);
  assert.ok(good.length);
  // 다른 창에서 그 장면을 확인했다
  r.change(id, 'scenes', (d) => { d.scenes.find((s: any) => s.id === good[0]).pick_by = 'user'; });
  const changed = await r.app.call('POST', `/projects/${id}/trials/apply`, {scenes: good});
  assert.deepEqual([changed.status, changed.body.error.code], [409, 'changed']);
  assert.equal((await r.get(id)).trials.rows.find((x: any) => x.id === good[0]).stale, true);
  fs.writeFileSync(r.file(id, 'scenes'), was);
  await write(id, [ask('video', null, '영상을 많이')]);
  assert.equal((await r.get(id)).trials.fresh, false);
  assert.equal((await r.app.call('POST', `/projects/${id}/trials/apply`, {scenes: good})).status, 409);
  assert.equal(scenesFile(id), was);
  p = await r.job(id, 'compare');
  assert.deepEqual([p.trials.fresh, p.trials.rows.some((x: any) => x.found)], [true, false], '새 요청으로 다시 비교한다');
  await r.ok('DELETE', `/projects/${id}/trials`);
  assert.deepEqual([(await r.get(id)).trials.rows, scenesFile(id)], [[], was]);
});

test('비교를 버리거나 적용하거나 다시 해도 올린 파일, AI로 만든 것, 전부터 받아 둔 것은 지우지 않는다. 비교하면서 받은 것만 정리한다', async () => {
  const SAMPLE = path.join(import.meta.dirname, '../src/web/sample');
  for (const way of ['drop', 'apply', 'again']) {
    const id = await r.make(), first = await r.get(id), scene = first.scenes.scenes[0].id, here = () => new Set(fs.readdirSync(path.join(path.dirname(r.file(id, 'scenes')), 'assets')));
    const put = async (name: string, more: object) => ((await (await fetch(`${r.app.url}/api/projects/${id}/files?${new URLSearchParams({name: 'x.jpg', allowed: '1', ...more})}`, {method: 'PUT', headers: {'x-app': '1'}, body: new Uint8Array(Buffer.concat([fs.readFileSync(path.join(SAMPLE, name)), Buffer.from('mine')]))})).json()) as any).id as string;
    const keep = [await put('launch.jpg', {}), await put('s65-10971.jpg', {tool: 'Gemini 앱', scene})];
    // 전에 받아 두고 지금은 쓰지 않는 자료
    const old = first.scenes.scenes.at(-1), received = first.media.media.find((m: any) => m.id === old.pick);
    if (received.file && received.source !== 'made') { r.change(id, 'scenes', (d) => { d.scenes.at(-1).pick = null; }); keep.push(received.id); }
    const was = here();
    await write(id, [ask('video', null, '사진 위주로')]);
    let p = await r.job(id, 'compare');
    const ids = p.trials.rows.map((x: any) => x.id);
    p = await r.job(id, 'compare', {scenes: ids});
    const fresh = [...here()].filter((f) => !was.has(f));
    assert.ok(fresh.length, '새로 받은 것이 있다');
    r.change(id, 'trials', (d) => { for (const x of d.scenes) x.draft.candidates.push(...keep.map((media) => ({media, relation: 'real', verdict: 'weak', sees: '', problem: null}))); });
    if (way === 'drop') await r.ok('DELETE', `/projects/${id}/trials`);
    if (way === 'apply') await r.ok('POST', `/projects/${id}/trials/apply`, {scenes: []});
    if (way === 'again') { await write(id, [ask('video', null, '영상 위주로')]); await r.job(id, 'compare'); }
    const {media} = (await r.get(id)).media;
    for (const m of keep) { const file = media.find((x: any) => x.id === m).file; assert.ok(file && here().has(file), `${way} ${m}`); }
    assert.deepEqual([...was].filter((f) => !here().has(f)), [], way);
    assert.deepEqual(fresh.filter((f) => here().has(f) && !media.some((m: any) => m.file === f)), [], '표에 없는 파일을 남기지 않는다');
    assert.ok(fresh.some((f) => !here().has(f)), `${way}: 비교하면서 받은 것은 정리한다`);
  }
});

test('일부만 비교하고 멈췄으면 적용하지 않고 이어서 하게 한다. 비교하지 않은 장면이 말없이 바뀌지 않는다', async () => {
  const id = await r.make();
  await write(id, [ask('video', null, '사진 위주로')]);
  let p = await r.job(id, 'compare');
  const all = p.trials.rows.length, was = scenesFile(id);
  assert.equal(p.trials.left, 0);
  // 앞의 한 묶음만 끝나고 멈춘 모습
  r.change(id, 'trials', (d) => { d.scenes = d.scenes.slice(0, 2); });
  assert.equal((await r.get(id)).trials.left, all - 2);
  const no = await r.app.call('POST', `/projects/${id}/trials/apply`, {scenes: []});
  assert.deepEqual([no.status, no.body.error.code, /이어서 하기/.test(no.body.error.next)], [409, 'not_ready', true]);
  assert.deepEqual([scenesFile(id), (await r.get(id)).view.asked], [was, false], '요청을 확인한 것으로 적지 않는다');
  p = await r.job(id, 'compare');
  assert.deepEqual([p.trials.left, p.trials.rows.length], [0, all]);
  // 고르지 않은 장면이라도 비교한 뒤에 바뀌었으면 다시 본다
  r.change(id, 'scenes', (d) => { d.scenes[0].prefer.push('바뀜'); });
  assert.equal((await r.app.call('POST', `/projects/${id}/trials/apply`, {scenes: []})).body.error.code, 'changed');
  p = await r.job(id, 'compare');
  await r.ok('POST', `/projects/${id}/trials/apply`, {scenes: []});
  const picked = picks(await r.get(id));
  assert.deepEqual(picks(await r.job(id, 'find')), picked);
});
