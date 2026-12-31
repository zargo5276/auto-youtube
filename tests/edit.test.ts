import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import {after, before, test} from 'node:test';
import {ready, type Ready} from './ready.ts';
import {removeFolder} from './start-app.ts';

/** 장면 편집: 자료, 움직임, 전환, 경계, 자막, 대사. claude와 웹은 가짜다 */
let r: Ready, {app, claude, calls, ok, get, change, make} = {} as Ready;
const patch = (id: string, rows: object[]) => ok('PATCH', `/projects/${id}/scenes`, rows);
const scene = (p: any, id: string) => p.scenes.scenes.find((s: any) => s.id === id), row = (p: any, id: string) => p.view.board.find((b: any) => b.id === id);
/** 확인할 장면을 모두 확인하고 미리보기까지 마친 사본 */
const watched = async () => { const id = await make(), p = await get(id); await patch(id, p.view.board.filter((b: any) => b.why).map((b: any) => ({id: b.id, kept: b.print, sure: true}))); await ok('POST', `/projects/${id}/confirm`, {what: 'watched'}); return id; };

before(async () => { r = await ready(24371, {lines: 6, find: true}); ({app, claude, calls, ok, get, change, make} = r); claude(); });
after(async () => { await app?.kill(); if (r) removeFolder(r.dir); });

test('AI가 고른 보일 자리를 저장하고, 화면 비율을 알려 준다', async () => {
  const p = await get(r.base);
  assert.ok(p.scenes.scenes.some((s: any) => String(s.focus) === '0.3,0.4'));
  const id = await make();
  change(id, 'scenes', (d) => { Object.assign(d.scenes[0], {pick: null, pick_from: null, pick_by: null, first_pick: null}); });
  claude();
  await r.job(id, 'find');
  assert.match(calls('pick')[0]!.text, /16:9 가로/);
});

test('장면 하나를 바꿔도 나머지 지문은 같다. 되돌리면 미리보기도 다시 살아난다', async () => {
  const id = await watched(), p = await get(id), at = p.view.board[2].id;
  assert.equal(p.view.watched, true);
  let now = await patch(id, [{id: at, focus: [0.9, 0.1]}]);
  assert.deepEqual([now.view.watched, now.view.board.filter((b: any) => b.changed).map((b: any) => b.id)], [false, [at]]);
  assert.deepEqual(Object.keys(p.view.film.scenes).filter((k) => p.view.film.scenes[k] !== now.view.film.scenes[k]), [at]);
  now = await patch(id, [{id: at, focus: scene(p, at).focus}]);
  assert.deepEqual([now.view.watched, now.view.film.from], [true, p.view.film.from]);
});

test('움직임, 전환, 경계, 자막을 바꿔도 음성과 전체 길이는 그대로다', async () => {
  const id = await watched(), p = await get(id), [, b, c] = p.view.board;
  const now = await patch(id, [{id: b.id, motion: 'pan', transition: {kind: 'dis', seconds: 0.5}, shift: 0.3}, {id: c.id, shift: -0.4, caption: {text: '자막만 바꾼다', split: null, breaks: [null, null]}}]);
  assert.deepEqual([now.view.total, now.view.lines], [p.view.total, p.view.lines]);
  assert.ok(now.view.board.every((x: any) => x.seconds >= 1), '1초보다 짧아지지 않는다');
  assert.equal(Math.round(now.view.board.reduce((n: number, x: any) => n + x.seconds, 0) * 30), Math.round(now.view.total * 30));
  assert.deepEqual(now.script.lines, p.script.lines, '자막만 바꾸면 대본은 그대로다');
  for (const bad of [{shift: 9}, {motion: 'spin'}, {focus: [2, 0]}, {없는칸: 1}]) assert.equal((await app.call('PATCH', `/projects/${id}/scenes`, [{id: b.id, ...bad}])).status, 400, JSON.stringify(bad));
  assert.equal((await app.call('PATCH', `/projects/${id}/scenes`, [{id: '99z', motion: 'in'}])).status, 409);
});

test('클립이 늘어난 장면보다 짧으면 확인할 장면이 된다', async () => {
  const id = await watched(), p = await get(id), s = p.view.board[1];
  change(id, 'media', (d) => { Object.assign(d.media.find((m: any) => m.id === scene(p, s.id).pick), {kind: 'clip', seconds: 1}); });
  const now = await get(id);
  assert.match(row(now, s.id).why, /클립이 장면보다 짧습니다/);
  assert.equal((await app.call('POST', `/projects/${id}/confirm`, {what: 'watched'})).body.error.code, 'not_ready');
});

test('빈 장면은 앞 장면의 자료를 이어 쓰고, 두 장면이 한 화면으로 이어진다', async () => {
  const id = await make();
  change(id, 'scenes', (d) => { Object.assign(d.scenes[2], {pick: null, pick_by: null, sure: false, reason: '맞는 자료가 없습니다'}); });
  const p = await get(id), [, before, empty] = p.view.board, from = scene(p, before.id);
  assert.equal(empty.why, '맞는 자료가 없습니다');
  const now = await patch(id, [{id: empty.id, pick: from.pick, pick_by: 'user', pick_from: empty.picked, sure: true, reason: '앞 장면의 자료를 이어 씁니다', motion: from.motion, focus: from.focus, start: from.start, transition: {kind: 'cut', seconds: 0.5}, insert: null}]);
  assert.deepEqual([row(now, empty.id).why, row(now, empty.id).continues, row(now, empty.id).tips], [null, true, []]);
});

test('같은 때 같은 곳에서 찍은 비슷한 자료는 제안으로 알린다. 확인할 장면은 아니다', async () => {
  const id = await watched(), p = await get(id), [a, , c] = p.view.board, same = {kind: 'photo', source: 'commons', author: 'Agence Rol', date: '1924'};
  change(id, 'media', (d) => { for (const [s, title] of [[a, 'Tour Eiffel, antenne TSF 1'], [c, 'Tour Eiffel, antenne TSF 2']] as const) Object.assign(d.media.find((m: any) => m.id === scene(p, s.id).pick), {...same, title}); });
  change(id, 'scenes', (d) => { for (const s of d.scenes) s.kept = null; });
  const tips = row(await get(id), c.id).tips;
  assert.equal(tips.length, 1);
  assert.match(tips[0].reason, /^1번 장면과 같은 때/);
});

test('대사를 고치면 대본도 바뀌고 그 문장의 음성만 다시 필요하다', async () => {
  const id = await watched(), p = await get(id), s = p.view.board[0], line = p.script.lines.find((l: any) => l.id === s.line_id);
  const now = await patch(id, [{id: s.id, text: '아주 새로운 첫마디를 적었습니다'}]);
  assert.match(now.script.lines.find((l: any) => l.id === line.id).text, /^아주 새로운 첫마디를 적었습니다/);
  assert.deepEqual(now.view.lines.filter((l: any) => l.voice !== 'ready' && l.voice !== 'ok').map((l: any) => l.id), [line.id], JSON.stringify(now.view.lines.map((l: any) => l.voice)));
  assert.deepEqual([now.view.confirmed, now.view.dubbed, now.state.page, scene(now, s.id).pick], [true, false, 'scenes', scene(p, s.id).pick]);
  // 사실을 말하는 문장이면 그 문장만 사실 확인을 다시 받는다
  assert.deepEqual(now.view.lines.filter((l: any) => l.need).map((l: any) => [l.id, l.need]), [[line.id, 'check']]);
  const back = await patch(id, [{id: s.id, text: s.text}]);
  assert.deepEqual(back.view.lines.filter((l: any) => l.need), [], '되돌리면 확인도 돌아온다');
  assert.deepEqual([back.view.dubbed, back.script.lines.map((l: any) => l.text)], [true, p.script.lines.map((l: any) => l.text)]);
});

test('장면 편집의 검색은 AI를 부르지 않고, 잠깐 넣기는 고른 자료를 바꾸지 않는다', async () => {
  const id = await make(), p = await get(id), s = p.view.board[1];
  claude();
  const {groups} = await ok('POST', `/projects/${id}/search`, {q: 'John Young portrait'}), found = groups.flatMap((g: any) => g.ids), now = await get(id);
  assert.ok(found.length > 0 && found.every((m: string) => now.media.media.some((x: any) => x.id === m && x.thumb)));
  assert.equal(fs.existsSync(path.join(r.dir, 'calls.jsonl')), false);
  const other = now.media.media.find((m: any) => found.includes(m.id) && m.use !== 'ask' && m.kind === 'photo');
  await ok('POST', `/projects/${id}/scenes/${s.id}/pick`, {media: other.id, at: 1.2});
  const last = await get(id);
  assert.deepEqual([scene(last, s.id).pick, scene(last, s.id).insert], [scene(p, s.id).pick, {media: other.id, at: 1.2}]);
  assert.ok(last.credits.some((c: any) => c.id === other.id && c.scenes.includes(2)), '잠깐 넣은 자료도 출처에 들어간다');
});

test('음성의 소리 크기는 문장마다 나온다', async () => {
  const {lines} = await ok('GET', `/projects/${r.base}/waves`);
  assert.equal(lines.length, 6);
  assert.ok(lines.every((l: any) => l.levels.length === 60 && l.levels.every((n: number) => n > 0.2 && n <= 1)));
});

test('내 영상의 목록에는 첫 장면의 그림이 나온다. 자료가 없으면 비어 있다', async () => {
  const id = await make(), first = (await get(id)).scenes.scenes[0].pick, shown = async () => (await ok('GET', '/home')).videos.find((v: any) => v.id === id).thumb;
  assert.equal(await shown(), first);
  change(id, 'scenes', (d) => { for (const s of d.scenes) Object.assign(s, {pick: null, pick_from: null, pick_by: null, first_pick: null}); });
  assert.equal(await shown(), null);
});

test('근거가 없거나 확인하지 않은 문장이 있으면 미리보기 확인과 영상 만들기 전에 알린다', async () => {
  const id = await make(), p = await get(id), refused = async (at: string, body: object) => { const x = await app.call('POST', `/projects/${id}/${at}`, body); return [x.status, x.body.error?.message]; };
  await patch(id, p.view.board.filter((b: any) => b.why).map((b: any) => ({id: b.id, kept: b.print, sure: true})));
  await patch(id, [{id: p.view.board[0].id, text: '1965년에 새로 적은 말입니다'}]);
  assert.deepEqual(await refused('confirm', {what: 'watched'}), [409, '확인할 문장이 1개 있습니다']);
  assert.deepEqual(await refused('job', {kind: 'render'}), [409, '확인할 문장이 1개 있습니다']);
  assert.match((await get(id)).state.stage, /문장 확인 1개/);
  await ok('POST', `/projects/${id}/lines/${p.view.board[0].line_id}/check`);
  assert.deepEqual(await refused('confirm', {what: 'watched'}), [409, '확인할 장면이 1개 있습니다'], '대사가 바뀐 장면의 자료도 다시 본다');
  const row = (await get(id)).view.board[0];
  await patch(id, [{id: row.id, kept: row.print, sure: true}]);
  assert.equal((await refused('confirm', {what: 'watched'}))[0], 200);
});
