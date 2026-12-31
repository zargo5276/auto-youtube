import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import {after, before, beforeEach, test} from 'node:test';
import {setTimeout as wait} from 'node:timers/promises';
import {Script} from '../src/schema.ts';
import {hasVoiceModel} from '../src/server/voice.ts';
import {answerFor, PAGES} from './fake-answers.ts';
import {removeFolder, startApp, tempFolder} from './start-app.ts';

/** 조각 1~5 검토(docs/검토/조각-1~5.md)에서 찾은 문제. 하나마다 재현하고 다시 생기지 않는지 본다 */
const PORT = 24387, dir = tempFolder(), skip = !hasVoiceModel() && '음성 모델이 없다';
let app: Awaited<ReturnType<typeof startApp>>;
const claude = (plan: object = {}) => { fs.rmSync(path.join(dir, 'calls.jsonl'), {force: true}); fs.writeFileSync(path.join(dir, 'fake.json'), JSON.stringify({auto: true, ...plan})); };
const tasks = () => (fs.existsSync(path.join(dir, 'calls.jsonl')) ? fs.readFileSync(path.join(dir, 'calls.jsonl'), 'utf8').trim().split('\n').map((l) => JSON.parse(l)).filter((c) => c.args.includes('--json-schema')) : []).map((c) => path.basename(c.args[c.args.indexOf('--system-prompt-file') + 1], '.md'));
before(async () => { claude(); fs.writeFileSync(path.join(dir, '.env'), 'PIXABAY_API_KEY=FAKE-KEY-0000000001\n'); app = await startApp(dir, PORT); });
beforeEach(() => claude());
after(async () => { await app.kill(); removeFolder(dir); });

const ok = async (method: string, at: string, body?: unknown) => { const r = await app.call(method, at, body); assert.ok(r.status < 300, `${method} ${at} ${r.status} ${JSON.stringify(r.body.error)}`); return r.body; };
const get = (id: string) => ok('GET', `/projects/${id}`);
const done = async (id: string) => { for (;;) { const p = await get(id); if (p.job?.state !== 'running') return p; await wait(120); } };
const job = async (id: string, kind: string, options: object = {}) => { await ok('POST', `/projects/${id}/job`, {kind, ...options}); return done(id); };
const edit = async (id: string, change: (lines: any[]) => any[]) => { const p = await get(id); return app.call('PUT', `/projects/${id}/lines`, {from: p.view.prints.lines, lines: change(p.script.lines.map(({by: _, kind: __, ...l}: any) => l))}); };
const setText = (id: string, line: string, text: string) => edit(id, (all) => all.map((l) => (l.id === line ? {...l, text} : l)));
const checkAll = async (id: string) => { for (const l of (await get(id)).view.lines) if (l.need === 'check') await ok('POST', `/projects/${id}/lines/${l.id}/check`); };
const pasted = async (text: string) => { const {id} = await ok('POST', '/projects', {topic: '붙여넣기', format: 'long'}); await ok('POST', `/projects/${id}/paste`, {text}); return id as string; };
const outlined = async () => { const {id} = await ok('POST', '/projects', {topic: '우주에 몰래 가져간 샌드위치', format: 'long'}); await job(id, 'research'); await ok('PATCH', `/projects/${id}`, {direction: 'd1'}); await job(id, 'outline'); return id as string; };
const scripted = async () => { const id = await outlined(), p = await job(id, 'script'); assert.equal(p.job.state, 'done', JSON.stringify(p.job.error)); return id; };
const texts = (p: any) => p.script.lines.map((l: any) => l.text);

test('고쳐야 함 1: 수정할 문장을 고쳤다가 되돌리면 지적이 다시 열린다', async () => {
  const id = await outlined(), bad = {results: [], issues: [{target_id: '02', check_id: 'C2', severity: 'must_fix', reason: '범위가 다릅니다', fix: '줄입니다'}], for_human: []};
  claude({tasks: {'review-script': [bad, bad, bad, bad]}});
  let p = await job(id, 'script');
  assert.equal(p.view.left.fix, 1);
  const text = p.script.lines[1].text;
  p = (await setText(id, '02', '다르게 고친 문장입니다.')).body;
  assert.equal(p.view.left.fix, 0);
  p = (await setText(id, '02', text)).body;
  assert.deepEqual([p.view.left.fix, p.view.lines[1].need], [1, 'fix']);
  await checkAll(id);
  assert.match((await app.call('POST', `/projects/${id}/confirm`, {what: 'script'})).body.error.message, /수정할 곳 1개/);
});

test('고쳐야 함 2: 대본이 있는데 다시 조사해도 문장의 근거가 바뀌지 않는다', async () => {
  const id = await scripted(), before = await get(id), cardsOf = (p: any) => p.script.lines.map((l: any) => l.source_ids.map((x: string) => p.research.materials.find((m: any) => m.id === x)?.quote));
  await ok('PATCH', `/projects/${id}`, {target_seconds: 300});
  const turned = answerFor('cards', `<pages-material-1>\n${JSON.stringify(PAGES.map((x, i) => ({id: `p${i + 1}`, title: x.title, text: x.text.join('\n')})))}\n</pages-material-1>`) as any;
  turned.materials.reverse();
  claude({tasks: {cards: [turned]}});
  const p = await job(id, 'research');
  assert.equal(p.job.state, 'done', JSON.stringify(p.job.error));
  assert.deepEqual(cardsOf(p), cardsOf(before));
  assert.equal(new Set(p.research.materials.map((m: any) => m.id)).size, p.research.materials.length);
});

test('고쳐야 함 7: 음성을 다시 읽는 사이에는 휴지통으로 옮기지 않는다', {skip}, async () => {
  const id = await pasted('첫 문장을 조금 길게 읽어서 시간이 걸리게 합니다. 둘째 문장입니다.');
  const reading = app.call('POST', `/projects/${id}/lines/01/take`);
  await wait(100);
  assert.equal((await app.call('POST', `/projects/${id}/trash`)).status, 409);
  assert.equal((await reading).status, 200);
  await ok('POST', `/projects/${id}/trash`);
  assert.equal(fs.existsSync(path.join(app.data, 'projects', id)), false);
  await ok('POST', `/trash/${id}/restore`);
});

test('고쳐야 함 8: 멈춘 일은 처음 누른 대로 이어서 하고, 되돌리면 음성도 돌아온다', async () => {
  let id = await pasted('자료를 찾아볼 대본입니다.');
  claude({tasks: {directions: ['limit']}});
  let p = await job(id, 'more', {q: '존 영'});
  assert.deepEqual([p.job.state, p.job.resume], ['limited', {kind: 'more', options: {q: '존 영'}}]);
  claude();
  id = await scripted();
  // 다시 작성이 쓰기 전에 멈추면 다시 쓰고, 쓴 뒤에 멈추면 다시 쓰지 않는다
  claude({tasks: {script: ['limit']}});
  p = await job(id, 'script', {again: true});
  assert.deepEqual(p.job.resume, {kind: 'script', options: {again: true}});
  claude({tasks: {'review-script': ['limit']}});
  p = await job(id, 'script', {again: true});
  assert.deepEqual([p.job.state, p.job.resume], ['limited', {kind: 'script', options: {}}]);
  // 맞바꾸기는 장면과 음성, 검토까지 함께 되돌린다
  const file = path.join(app.data, 'projects', id, 'voice.json'), wave = path.join(app.data, 'projects', id, 'voice/a.wav');
  fs.mkdirSync(path.dirname(wave), {recursive: true});
  fs.writeFileSync(wave, 'x');
  fs.writeFileSync(file, JSON.stringify({v: 1, lines: [{line_id: '01', takes: [{id: 'a', file: 'a.wav', seconds: 1, from: '0'.repeat(16), made: new Date().toISOString()}], take: 'a', out: {file: 'a.wav', seconds: 1, from: '0'.repeat(16)}}]}));
  claude();
  const old = await get(id);
  p = await job(id, 'script', {again: true});
  assert.equal(p.voice.lines.length, 0);
  p = await ok('POST', `/projects/${id}/script/swap`);
  assert.deepEqual([p.voice.lines.length, p.scenes.scenes.length, texts(p)], [1, old.scenes.scenes.length, texts(old)]);
});

test('고쳐야 함 9: 구성이나 대본에서 자료가 모자라면 알리고, 다시 되면 풀린다', async () => {
  const id = await outlined(), poor = {status: 'need_material', titles: [], promise: '', sections: [], missing: ['규칙이 생긴 때의 기록'], notes: []};
  claude({tasks: {outline: [poor], script: [{status: 'need_material', lines: [], missing: ['규칙의 원문'], notes: []}]}});
  let p = await job(id, 'outline');
  assert.deepEqual([p.job.state, p.research.status, p.research.missing, p.state.stage], ['done', 'need_material', ['규칙이 생긴 때의 기록'], '자료 부족']);
  p = await job(id, 'script');
  assert.deepEqual([p.research.status, p.research.missing], ['need_material', ['규칙의 원문']]);
  p = await job(id, 'script');
  assert.deepEqual([p.research.status, p.research.missing, p.script.lines.length > 0], ['ok', [], true]);
});

test('고쳐야 함 12: 붙여넣은 대본의 날짜, 주소, 약자, 따옴표, 말줄임표를 지킨다', async () => {
  const split = async (text: string) => texts(await get(await pasted(text)));
  for (const [text, want] of [
    ['2024. 5. 1. 서울에서 열렸습니다. 다음 문장입니다.', ['2024. 5. 1. 서울에서 열렸습니다.', '다음 문장입니다.']],
    ['www.naver.com에서 찾았습니다. 끝입니다.', ['www.naver.com에서 찾았습니다.', '끝입니다.']],
    ['그는 U.S.A.로 갔습니다. 끝입니다.', ['그는 U.S.A.로 갔습니다.', '끝입니다.']],
    ['"왜 그래?"라고 물었습니다. "가자." 그가 말했습니다.', ['"왜 그래?"라고 물었습니다.', '"가자."', '그가 말했습니다.']],
    ['...그런데 아무도 없었습니다. 정말요?! 네…', ['...그런데 아무도 없었습니다.', '정말요?!', '네…']],
    ['1965년입니다.그리고 끝났습니다. 3.5초였어요.', ['1965년입니다.', '그리고 끝났습니다.', '3.5초였어요.']],
    ['1. 첫째 이야기입니다. 2. 둘째입니다.', ['1. 첫째 이야기입니다.', '2. 둘째입니다.']],
    ['한 문장입니다.\n---\n다음 문장입니다.', ['한 문장입니다.', '다음 문장입니다.']],
  ] as const) assert.deepEqual(await split(text), want, text);
  const {id} = await ok('POST', '/projects', {topic: '긴 글', format: 'long'});
  for (const [text, about] of [['가나다. '.repeat(601), /600개/], ['가'.repeat(1001), /1,000자/]] as const) {
    const r = await app.call('POST', `/projects/${id}/paste`, {text});
    assert.deepEqual([r.status, about.test(r.body.error.message)], [400, true], r.body.error?.message);
  }
});

test('고쳐야 함 13: 켜 둔 사이에 로그인이 API 방식으로 바뀌면 부르지 않는다', async () => {
  const id = await scripted();
  await ok('POST', `/projects/${id}/help`, {task: 'line', id: '01', job: 'shorter'});
  claude({auth: {loggedIn: true, authMethod: 'api_key'}});
  assert.equal((await app.call('POST', `/projects/${id}/help`, {task: 'line', id: '01', job: 'shorter'})).status, 409);
  assert.deepEqual(tasks(), []);
});

test('고치면 좋음 1: 구성을 건너뛰고 다시 쓴 뒤 되돌리면 구성, 제목, 약속까지 돌아온다', async () => {
  const id = await scripted(), outline = answerFor('outline', '<length>\n{"seconds":30}\n</length>') as any, old = await get(id);
  Object.assign(outline, {promise: '새 약속', titles: [{text: '새 제목', source_ids: []}]});
  for (const s of outline.sections) s.source_ids = [];
  outline.sections[0].name = '새 구간';
  claude({tasks: {outline: [outline, outline]}});
  let p = await job(id, 'outline', {onward: true, again: true});
  assert.deepEqual([p.job.state, p.project.title, p.script.promise, p.script.sections[0].name], ['done', '새 제목', '새 약속', '새 구간']);
  p = await ok('POST', `/projects/${id}/script/swap`);
  assert.deepEqual([p.project.title, p.script], [old.project.title, old.script]);
});

test('고치면 좋음 2: 주제 제안을 되돌리면 적용하기 직전의 글로 돌아간다', async () => {
  const {id} = await ok('POST', '/projects', {topic: '처음 주제', format: 'long'});
  await ok('PATCH', `/projects/${id}`, {detail: '상세'});
  await ok('POST', `/projects/${id}/help`, {task: 'topic'});
  await ok('PATCH', `/projects/${id}/suggestions`, {at: 1, state: 'applied'});
  await ok('PATCH', `/projects/${id}`, {topic: '내가 고친 주제'});
  await ok('PATCH', `/projects/${id}/suggestions`, {at: 0, state: 'applied'});
  assert.equal((await ok('PATCH', `/projects/${id}/suggestions`, {at: 0, state: 'open'})).project.topic, '내가 고친 주제');
});

test('고치면 좋음 4: 같은 문장을 동시에 두 번 읽어도 둘 다 남는다', {skip}, async () => {
  const id = await pasted('같은 문장을 두 번 읽습니다.');
  const all = await Promise.all([1, 2].map(() => app.call('POST', `/projects/${id}/lines/01/take`)));
  assert.deepEqual(all.map((r) => r.status), [200, 200]);
  assert.equal((await get(id)).voice.lines[0].takes.length, 2);
});

test('고치면 좋음 7: 검색 결과에 없는 주소와 틀린 주소는 그것만 버린다', async () => {
  const {id} = await ok('POST', '/projects', {topic: '우주 샌드위치', format: 'long'}), search = answerFor('search', '') as any;
  search.pages.push({url: 'https://made-up.example/1', title: '지어낸 주소', why: ''}, {url: 'https://a b.example/', title: '틀린 주소', why: ''});
  claude({links: PAGES.map((p) => p.url), tasks: {search: [search]}});
  const p = await job(id, 'research');
  assert.equal(p.job.state, 'done', JSON.stringify(p.job.error));
  assert.deepEqual(p.research.pages.map((x: any) => x.url), PAGES.map((x) => x.url));
});

test('고치면 좋음 9: Claude를 부르려고 기다리는 중에도 바로 멈춘다', async () => {
  const id = await scripted(), {id: other} = await ok('POST', '/projects', {topic: '다른 영상', format: 'long'});
  claude({delay: 3000});
  const helps = [1, 2].map(() => app.call('POST', `/projects/${id}/help`, {task: 'line', id: '01', job: 'shorter'}));
  await wait(700);
  await ok('POST', `/projects/${other}/job`, {kind: 'research'});
  await wait(200);
  const from = performance.now();
  await ok('DELETE', `/projects/${other}/job`);
  assert.ok(performance.now() - from < 500, `${Math.round(performance.now() - from)}ms`);
  assert.equal((await get(other)).job.state, 'canceled');
  await Promise.all(helps);
});

test('저장 양식: 전에 만든 job.json도 읽는다', async () => {
  const id = await pasted('한 문장입니다.'), at = new Date().toISOString();
  fs.writeFileSync(path.join(app.data, 'projects', id, 'job.json'), JSON.stringify({v: 1, kind: 'script', state: 'interrupted', step: '', done: 0, total: 0, log: [], started: at, updated: at, resets_at: null, error: null}));
  assert.equal((await get(id)).job.state, 'interrupted');
  assert.ok(Script.safeParse(JSON.parse(fs.readFileSync(path.join(app.data, 'projects', id, 'script.json'), 'utf8'))).success);
});
