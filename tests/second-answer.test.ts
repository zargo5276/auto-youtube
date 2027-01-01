import assert from 'node:assert/strict';
import {after, before, beforeEach, test} from 'node:test';
import {answerFor} from './fake-answers.ts';
import {ready, type Ready} from './ready.ts';
import {forgetIdeas, removeFolder} from './start-app.ts';

/** 답을 고쳐 달라고 다시 시킨 호출이 한도에 걸렸을 때, 일마다 첫 답을 살리는지 아니면 멈추는지. claude와 웹은 가짜다 */
let r: Ready, {app, claude, web, calls, ok, get, job, change, find, make} = {} as Ready;
before(async () => { r = await ready(24434, {lines: 6}); ({app, claude, web, calls, ok, get, job, change, find, make} = r); });
beforeEach(() => { claude(); web(); });
after(async () => { await app?.kill(); if (r) removeFolder(r.dir); });

type Answer = Record<string, any>;
/** 같은 영상의 사본에서 한 번 제대로 시켜 보고, 그때 낼 답을 고친 것을 첫 답으로, 한도를 두 번째 답으로 준다 */
const spoil = async (task: string, run: (id: string) => Promise<unknown>, edit: (a: Answer) => void, from = make) => {
  claude();
  await run(await from());
  const answer = answerFor(task, calls(task)[0]!.text) as Answer;
  edit(answer);
  claude({tasks: {[task]: [answer, 'limit']}});
  return from();
};
const fresh = async () => { forgetIdeas(app.data); return (await ok('POST', '/projects', {topic: '우주에 몰래 가져간 샌드위치', format: 'long'})).id as string; };
const limited = (p: any) => { assert.deepEqual([p.job.state, p.job.error?.code], ['limited', 'claude_limit']); return p; };
const finished = (p: any) => { assert.equal(p.job.state, 'done', JSON.stringify(p.job.error)); return p; };

test('방향: 첫 답에 방향이 하나도 없으면 다 됐다고 하지 않고 한도를 알린다', async () => {
  const id = await spoil('directions', (x) => job(x, 'research'), (a) => { a.directions = []; }, fresh);
  assert.equal(limited(await job(id, 'research')).research.directions.length, 0);
  claude();
  assert.equal(finished(await job(id, 'research')).research.directions.length, 3, '이어서 하면 방향만 받는다');
  assert.deepEqual([calls('search').length, calls('directions').length], [0, 1]);
});

test('구성: 길이만 어긋난 첫 답은 맞춰 쓰고, 구간이 없는 답은 쓰지 않는다', async () => {
  const outlined = async (id: string) => { await job(id, 'outline'); };
  const id = await spoil('outline', outlined, (a) => { a.sections[0].seconds += 30; }), p = finished(await job(id, 'outline'));
  assert.equal(p.script.sections.length, 4);
  assert.ok(Math.abs(p.script.sections.reduce((n: number, s: any) => n + s.seconds, 0) - p.project.target_seconds) < 0.5);
  const none = await spoil('outline', outlined, (a) => { a.sections = []; }), before = (await get(none)).script.sections;
  assert.deepEqual(limited(await job(none, 'outline')).script.sections, before);
});

test('대본: 짧은 첫 답은 문제를 적어 두고 쓰고, 구간이 빈 답은 쓰지 않는다', async () => {
  const again = (id: string) => job(id, 'script', {again: true});
  const id = await spoil('script', again, (a) => { a.lines[0].source_ids = []; a.lines[0].kind = 'fact'; }), p = finished(await again(id));
  assert.match(p.script.notes.join(), /출처가 없다/);
  assert.ok(p.script.lines.length > 6);
  const hole = await spoil('script', again, (a) => { a.lines = a.lines.filter((l: any) => l.section_id !== a.lines[0].section_id); }), before = (await get(hole)).script.lines;
  assert.deepEqual(limited(await again(hole)).script.lines, before);
});

test('대본 검토: 첫 검토의 지적은 남기고, 빠진 문장은 검토했다고 하지 않는다', async () => {
  const again = (id: string) => job(id, 'script', {again: true});
  let lost = '';
  const id = await spoil('review-script', again, (a) => { lost = a.results[0].evidence.shift().target_id; a.issues = [{target_id: '02', check_id: 'C5', severity: 'suggest', reason: '말이 길다', fix: '줄인다'}]; }), {reviews: {script: review}} = finished(await again(id));
  assert.equal(review.issues.length, 1);
  assert.deepEqual(review.for_human.map((h: any) => h.target_id), [lost]);
  assert.match(review.for_human[0].reason, /검토하지 못했습니다/);
});

test('장면 나누기: 받은 문장의 장면은 남기고 멈추고, 이어서 하면 빠진 문장만 나눈다', async () => {
  const split = async (id: string) => { change(id, 'scenes', (d) => { d.scenes = []; }); await ok('PUT', `/projects/${id}/asks`, {from: (await get(id)).view.prints.asks, asks: [{scope: 'video', target: null, raw: '옛날 사진', exclude: '', must: false, use: 'refined', edited: null}]}); return job(id, 'refine'); };
  const id = await spoil('shots', split, (a) => { a.phrases = a.phrases.filter((x: any) => x.line_id !== '02'); });
  const p = limited(await split(id)), lines = new Set(p.scenes.scenes.map((s: any) => s.line_id));
  assert.deepEqual([lines.has('01'), lines.has('02')], [true, false]);
  claude();
  await job(id, 'refine');
  assert.match(calls('shots')[0]!.text, /"id": ?"02"/);
  assert.doesNotMatch(calls('shots')[0]!.text.split('<materials')[0]!, /"lines"[^\]]*"id": ?"01"/);
  assert.ok((await get(id)).scenes.scenes.some((s: any) => s.line_id === '02'));
});

test('자료 고르기: 답에서 빠진 장면을 맞는 자료가 없다고 적지 않는다', async () => {
  let lost = '';
  // 묶음을 둘씩 함께 하므로 한 묶음만 찾는다
  const some = (x: string) => find(x, {scenes: ['01a', '02a', '03a']});
  const id = await spoil('pick', some, (a) => { lost = a.picks.pop().phrase_id; }), p = limited(await some(id)), at = (x: string) => p.scenes.scenes.find((s: any) => s.id === x);
  assert.deepEqual([at(lost).pick, at(lost).pick_from], [null, null], '다음에 다시 찾는다');
  assert.ok(p.scenes.scenes.some((s: any) => s.pick), '답이 온 장면은 남는다');
  claude();
  assert.ok(finished(await some(id)).scenes.scenes.find((s: any) => s.id === lost).pick);
});

test('화면 검토: 답에서 빠진 장면은 검토한 것으로 남기지 않는다', async () => {
  let lost = '';
  const id = await spoil('review-scenes', find, (a) => { lost = a.results[0].evidence.pop().target_id; }), p = limited(await find(id)), reviewed = p.scenes.scenes.filter((s: any) => s.reviewed).map((s: any) => s.id);
  assert.ok(reviewed.length > 0 && !reviewed.includes(lost), `${lost} / ${reviewed}`);
  claude();
  assert.ok(finished(await job(id, 'find')).scenes.scenes.find((s: any) => s.id === lost).reviewed);
});

test('짧은 일: 쓸 수 있는 첫 답은 보이고, 하나도 쓸 수 없으면 한도를 알린다', async () => {
  const help = (id: string, json: object) => app.call('POST', `/projects/${id}/help`, json);
  // 추천 주제
  const card = (topic: string) => ({topic, question: '왜 그랬을까?', shows: '기록 사진', search: {commons: topic, nasa: null, pixabay: null}});
  claude({tasks: {ideas: [{ideas: [card('등대 렌즈를 계단처럼 깎은 까닭')]}, 'limit']}});
  let id = await fresh();
  assert.equal((await help(id, {task: 'ideas'})).status, 200);
  assert.deepEqual((await get(id)).project.ideas.map((x: any) => x.topic), ['등대 렌즈를 계단처럼 깎은 까닭']);
  claude({tasks: {ideas: [{ideas: []}, 'limit']}});
  assert.equal((await help(await fresh(), {task: 'ideas'})).body.error.code, 'claude_limit');
  // 세부 항목
  const brief = (x: string) => help(x, {task: 'brief'});
  id = await spoil('brief', brief, (a) => { a.items[1].options.push('가'.repeat(400)); }, fresh);
  assert.equal((await brief(id)).status, 200);
  id = await spoil('brief', brief, (a) => { a.items = a.items.slice(0, 3); }, fresh);
  assert.equal((await brief(id)).body.error.code, 'claude_limit');
  assert.equal((await get(id)).project.brief, null);
  // 문장 도움
  claude({tasks: {line: [{options: [], note: null}, 'limit']}});
  assert.equal((await help(await make(), {task: 'line', id: '01', job: 'shorter'})).body.error.code, 'claude_limit');
});
