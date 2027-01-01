import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import {after, before, beforeEach, test} from 'node:test';
import {setTimeout as wait} from 'node:timers/promises';
import {ready, type Ready} from './ready.ts';
import {removeFolder} from './start-app.ts';

/** 자료 요청, 검색 내용 확인, 자료 찾기. claude와 웹은 가짜이고 음성은 일정한 소리다 */
let r: Ready, {app, claude, web, calls, ok, get, done, job, change, find, make} = {} as Ready;
type Sent = {scope: string; target: string | null; raw: string; exclude?: string; must?: boolean; use?: string; edited?: string | null};
const write = async (id: string, asks: Sent[]) => { const p = await get(id); return ok('PUT', `/projects/${id}/asks`, {from: p.view.prints.asks, asks: asks.map((a) => ({exclude: '', must: false, use: 'refined', edited: null, ...a}))}); };
const picked = (p: any) => p.scenes.scenes.filter((s: any) => s.pick), mediaOf = (p: any, s: any) => p.media.media.find((m: any) => m.id === s.pick);

before(async () => { r = await ready(24389, {lines: 6}); ({app, claude, web, calls, ok, get, done, job, change, find, make} = r); });
beforeEach(() => { claude(); web(); });
after(async () => { await app?.kill(); if (r) removeFolder(r.dir); });

test('요청: 다듬어도 적은 말은 그대로다. 확인해야 찾고, 고치면 확인이 풀린다', async () => {
  const id = await make(), raw = '옛날 사진 위주로, 요즘 사진은 빼고';
  let p = await write(id, [{scope: 'video', target: null, raw, exclude: '악수하는 장면'}, {scope: 'section', target: 's2', raw: '로켓 발사 장면은 꼭 영상으로', must: true}]);
  assert.equal((await app.call('POST', `/projects/${id}/confirm`, {what: 'asks'})).body.error.code, 'not_ready', '다듬기 전에는 확인할 수 없다');
  p = await job(id, 'refine');
  assert.deepEqual([p.job.state, p.state.page, p.asks.asks.map((a: any) => a.raw), p.asks.questions.map((q: any) => [q.id, q.answer])], ['done', 'check', [raw, '로켓 발사 장면은 꼭 영상으로'], [['q1', null]]]);
  assert.match(p.asks.asks[0].refined.sentence, /찾겠습니다/);
  p = await job(id, 'find');
  assert.equal(p.job.error.code, 'not_ready', '확인하지 않으면 찾지 않는다');
  await ok('POST', `/projects/${id}/questions/q1`, {answer: '멀리서 본 발사'});
  assert.equal((await app.call('POST', `/projects/${id}/questions/q1`, {answer: '보기에 없는 말'})).status, 400);
  await ok('POST', `/projects/${id}/confirm`, {what: 'asks'});
  assert.equal((await get(id)).view.asked, true);
  // 고친 문장으로 찾는다. 적은 말은 남는다
  p = await write(id, [{scope: 'video', target: null, raw, exclude: '악수하는 장면', use: 'edited', edited: '1965년 사진만 찾아 주세요'}, {scope: 'section', target: 's2', raw: '로켓 발사 장면은 꼭 영상으로', must: true, use: 'raw'}]);
  assert.deepEqual([p.view.asked, p.asks.asks[0].raw, p.asks.asks[0].refined !== null], [false, raw, true]);
  p = await find(id);
  assert.equal(p.job.state, 'done', JSON.stringify(p.job.error));
  const sent = calls('shots').map((c) => c.text).join('\n');
  assert.match(sent, /1965년 사진만 찾아 주세요/);
  assert.match(sent, /멀리서 본 발사/);
  assert.doesNotMatch(sent, /그날의 실제 사진으로 찾겠습니다/);
  assert.deepEqual(p.asks.asks.map((a: any) => a.raw), [raw, '로켓 발사 장면은 꼭 영상으로']);
});

test('다듬는 사이에 요청을 고치면 고친 말이 남고, 그 요청은 다시 다듬어야 한다', async () => {
  const id = await make();
  await write(id, [{scope: 'video', target: null, raw: '옛날 사진'}, {scope: 'phrase', target: '02a', raw: '주머니'}]);
  claude({delay: 600});
  await ok('POST', `/projects/${id}/job`, {kind: 'refine'});
  await wait(300);
  await write(id, [{scope: 'video', target: null, raw: '내가 바꾼 요청'}, {scope: 'phrase', target: '02a', raw: '주머니'}]);
  const p = await done(id);
  assert.deepEqual(p.asks.asks.map((a: any) => [a.raw, a.refined !== null]), [['내가 바꾼 요청', false], ['주머니', true]]);
  assert.equal(p.state.page, 'ask');
});

test('찾기: 모든 장면에 자료가 채워지고, 이용 조건을 모르거나 겹치는 것은 고르지 않는다', async () => {
  const id = await make();
  change(id, 'scenes', (d) => { d.scenes.find((s: any) => s.id === '03a').media = 'clip'; });
  const p = await find(id);
  assert.equal(p.job.state, 'done', JSON.stringify(p.job.error));
  assert.equal(picked(p).length, p.scenes.scenes.length, JSON.stringify(p.scenes.scenes.filter((s: any) => !s.pick)));
  const used = picked(p).map((s: any) => mediaOf(p, s));
  assert.equal(new Set(used.map((m: any) => m.id)).size, used.length, '같은 자료를 두 번 쓰지 않는다');
  for (const m of used) {
    assert.ok(m.use !== 'ask' && m.credit && m.license && (m.page_url || m.source === 'made'), JSON.stringify(m));
    if (m.source !== 'made') assert.ok(m.file && m.sha256 && fs.existsSync(path.join(app.data, 'projects', id, 'assets', m.file)));
  }
  assert.equal(mediaOf(p, p.scenes.scenes.find((s: any) => s.id === '03a')).kind, 'clip');
  const shown = calls('pick').map((c) => c.text).join('\n');
  assert.match(shown, /장면 01a \/ 후보 A/);
  assert.match(shown, /후보 [A-H] \/ 가운데/, '영상 클립은 그림 세 장으로 보인다');
  assert.doesNotMatch(shown, /BY-SA|John Young suit/, '조건을 모르는 자료와 검색어는 보이지 않는다');
  assert.ok(calls('pick').every((c) => c.pictures > 0));
  // 확인이 필요하다고 한 장면만 까닭이 남는다
  const why = p.view.board.filter((b: any) => b.why);
  assert.ok(why.length === 1 && why[0].text.includes('불룩') && /확인이 필요합니다|먼저 고른 자료를 쓸 수 없어/.test(why[0].why), JSON.stringify(why));
  assert.equal(p.state.stage, '확인 필요 1개');
  // 쓰지 않은 클립의 파일은 남지 않는다
  assert.deepEqual(p.media.media.filter((m: any) => m.kind === 'clip' && m.file && !used.includes(m)), []);
  // 다시 켜면 할 일이 없다
  claude();
  await job(id, 'find');
  assert.deepEqual([calls('pick').length, calls('review-scenes').length], [0, 0]);
});

test('직접 그리기: 좌표를 못 찾은 지도와 원문에 없는 숫자는 사진을 찾는다', async () => {
  const id = await make(), {materials} = (await get(id)).research, card = materials.find((m: any) => m.quote.includes('10 seconds'));
  const other = materials.find((m: any) => m.id !== card.id && /\d{2,}/.test(m.quote)), digits = /\d{2,}/.exec(other.quote)![0], versus = {source_id: other.id, label: '견줄 시간', value: `${digits}초`, quote_part: digits};
  const draw = {
    '01a': {kind: 'map', country: 'Nowhere', region: '', place: 'Atlantis', region_label: '없는 나라', place_label: '아틀란티스'},
    '02a': {kind: 'number', source_id: card.id, label: '다시 넣기까지', value: '12초', quote_part: 'after 10 seconds', versus},
    '03a': {kind: 'number', source_id: card.id, label: '다시 넣기까지', value: '10초', quote_part: 'after 10 seconds', versus},
    '06a': {kind: 'number', source_id: card.id, label: '다시 넣기까지', value: '10초', quote_part: 'after 10 seconds', versus: null},
    '04a': {kind: 'document', source_id: card.id, highlight: 'the sandwich went back  into the pocket', translation: '샌드위치는 주머니로 돌아갔다'},
    '05a': {kind: 'map', country: 'United States', region: 'Florida', place: 'Cocoa Beach', region_label: '플로리다', place_label: '코코아비치'},
  } as Record<string, object>;
  change(id, 'scenes', (d) => { for (const s of d.scenes) Object.assign(s, draw[s.id] ? {method: 'draw', draw: draw[s.id]} : {method: 'find', draw: null}); });
  const p = await find(id), kind = (scene: string) => { const s = p.scenes.scenes.find((x: any) => x.id === scene); return mediaOf(p, s)?.kind; };
  assert.deepEqual(['01a', '02a'].map((s) => ['photo', 'clip'].includes(kind(s))), [true, true]);
  assert.deepEqual(['03a', '04a'].map(kind), ['number', 'document']);
  assert.ok(['map', 'photo', 'clip'].includes(kind('05a')));
  assert.ok(['photo', 'clip'].includes(kind('06a')), '견줄 것이 없는 숫자는 만들지 않는다');
  // 숫자는 고른 실제 사진 위에 얹고, 그 사진의 파일과 출처를 함께 적는다
  const number = p.media.media.find((m: any) => m.id === p.scenes.scenes.find((s: any) => s.id === '03a').pick), back = p.media.media.find((m: any) => m.id === number.drawn.back);
  assert.deepEqual([number.file, number.sha256, number.width, number.drawn.versus], [back.file, back.sha256, back.width, {label: versus.label, value: versus.value}]);
  assert.ok(number.credit.includes(back.credit));
  assert.ok(p.credits.some((c: any) => c.id === back.id) && p.credits.some((c: any) => c.id === number.id));
  assert.match(await (await fetch(`${app.url}/api/media/${id}/thumb/${number.id}`)).text(), /<image href="data:image/);
  const page = p.media.media.find((m: any) => m.kind === 'document');
  assert.equal(page.drawn.highlight, 'the sandwich went back into the pocket', '원문의 글자 그대로');
  const svg = await fetch(`${app.url}/api/media/${id}/thumb/${page.id}`);
  assert.deepEqual([svg.headers.get('content-type'), (await svg.text()).includes('<script')], ['image/svg+xml', false]);
  assert.match(calls('review-scenes').map((c) => c.text).join('\n'), /"screen"/, '직접 만든 화면도 원문과 견줘 검토한다');
});
