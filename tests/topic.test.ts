import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import {after, before, beforeEach, test} from 'node:test';
import {setTimeout as wait} from 'node:timers/promises';
import {madeUp, sameTopic} from '../src/ai/checks.ts';
import {ITEMS, supplyOf, type Looked} from '../src/brief.ts';
import {LIMITS} from '../src/look.ts';
import {answerFor} from './fake-answers.ts';
import {forgetIdeas, removeFolder, startApp, tempFolder} from './start-app.ts';

/** 주제 추천과 세부 정하기 (docs/28 11장의 8, 9). claude와 웹은 가짜다 */
const PORT = 24403, dir = tempFolder();
let app: Awaited<ReturnType<typeof startApp>>;
const claude = (plan: object = {}) => { fs.rmSync(path.join(dir, 'calls.jsonl'), {force: true}); fs.writeFileSync(path.join(dir, 'fake.json'), JSON.stringify({auto: true, ...plan})); };
const web = (mode: object = {}) => fs.writeFileSync(path.join(dir, 'web.json'), JSON.stringify(mode));
const calls = () => (fs.existsSync(path.join(dir, 'calls.jsonl')) ? fs.readFileSync(path.join(dir, 'calls.jsonl'), 'utf8').trim().split('\n').map((l) => JSON.parse(l)).filter((c) => c.args.includes('--json-schema')) : []).map((c) => ({task: path.basename(c.args[c.args.indexOf('--system-prompt-file') + 1], '.md'), input: JSON.parse(c.input).message.content[0].text as string}));
const inputOf = (task: string, nth = 0) => calls().filter((c) => c.task === task)[nth]!.input;
/** 받은 글에서 태그 하나 */
const tag = (input: string, name: string) => { const body = new RegExp(`<${name}(-material-\\w+)?>\\n([\\s\\S]*?)\\n</${name}\\1>`).exec(input)?.[2]; try { return JSON.parse(body!); } catch { return body; } };
before(async () => { claude(); fs.writeFileSync(path.join(dir, '.env'), 'PIXABAY_API_KEY=FAKE-KEY-0000000001\n'); app = await startApp(dir, PORT); });
beforeEach(() => { claude(); web(); fs.rmSync(path.join(app.data, 'cache'), {recursive: true, force: true}); });
after(async () => { await app.kill(); removeFolder(dir); });

const ok = async (method: string, at: string, body?: unknown) => { const r = await app.call(method, at, body); assert.ok(r.status < 300, `${method} ${at} ${r.status} ${JSON.stringify(r.body.error)}`); return r.body; };
const make = async (topic = '', change: object = {}) => { forgetIdeas(app.data); const {id} = await ok('POST', '/projects', {topic, format: 'long'}); if (Object.keys(change).length) await ok('PATCH', `/projects/${id}`, change); return id as string; };
const get = (id: string) => ok('GET', `/projects/${id}`);
const help = (id: string, json: object) => ok('POST', `/projects/${id}/help`, json);
/** 보이는 추천 주제. 뒤에서 자료를 다 셀 때까지 기다린다 */
const ideas = async (id: string) => { for (;;) { const {project, view} = await get(id); if (!view.counting?.length) return project.ideas.filter((x: any) => !x.hidden && !x.spare); await wait(40); } };
const done = async (id: string) => { for (;;) { const p = await get(id); if (p.job?.state !== 'running') return p; await wait(120); } };
const job = async (id: string, kind: string, options: object = {}) => { await ok('POST', `/projects/${id}/job`, {kind, ...options}); const p = await done(id); assert.equal(p.job.state, 'done', JSON.stringify(p.job.error)); return p; };
/** 세부 항목까지 받은 영상 */
const briefed = async (change: object = {}) => { const id = await make('우주에 몰래 가져간 샌드위치', change); await help(id, {task: 'brief'}); return id; };
const lock = async (id: string, item: string, value?: string | string[]) => { const old = (await get(id)).project.brief[item]; return ok('PATCH', `/projects/${id}/brief`, {[item]: {...old, ...(value !== undefined && {value, by: 'user'}), locked: true}}); };

/* ───────── 기준 8: 주제 추천 ───────── */

test('빈칸, 분야만, 관심만의 세 경우에 카드 여섯 개가 나오고 저장된다', async () => {
  for (const [name, topic, wish, says] of [['빈칸', '', {}, '여러 분야'], ['분야만', '', {fields: ['우주', '음식']}, '우주, 음식 분야'], ['관심만', '고양이', {}, '적은 내용']] as const) {
    claude();
    const id = await make(topic);
    await help(id, {task: 'ideas', ...wish});
    const cards = await ideas(id), sent = inputOf('ideas');
    assert.equal(cards.length, 6, name);
    assert.ok(cards.every((x: any) => x.topic && x.question && x.shows && x.looks.length && x.from === says), `${name}: ${JSON.stringify(cards[0])}`);
    assert.deepEqual([tag(sent, 'text'), tag(sent, 'fields')], [topic || undefined, 'fields' in wish ? '우주, 음식' : undefined]);
    assert.deepEqual(await ideas(id), cards, '다시 와도 남아 있다');
    assert.deepEqual(calls().map((c) => c.task), ['ideas']);
  }
});

test('빈칸이면 설정의 관심 분야를 참고하고, 무엇이든 적으면 참고하지 않는다', async () => {
  await ok('PATCH', '/settings', {interests: ['바다', '발명']});
  const id = await make();
  await help(id, {task: 'ideas'});
  assert.equal(tag(inputOf('ideas'), 'interests'), '바다, 발명');
  assert.equal((await ideas(id))[0].from, '관심 분야(바다, 발명)');
  await help(id, {task: 'ideas', fields: ['우주']});
  assert.equal(tag(inputOf('ideas', 1), 'interests'), undefined);
  assert.equal((await app.call('PATCH', '/settings', {interests: ['없는 분야']})).status, 400);
  await ok('PATCH', '/settings', {interests: []});
});

test('만든 영상과 같은 주제는 AI가 내도 서버가 빼고, 모자라면 한 번 더 받아 채운다', async () => {
  const idea = (topic: string) => ({topic, question: '왜 그랬을까?', shows: '사진', search: {commons: 'a', nasa: null, pixabay: null}});
  await make('등대지기는 저녁에 무엇을 먹었을까');
  claude({tasks: {ideas: [
    {ideas: ['등대지기는 저녁에 무엇을 먹었을까?', '등대지기는 저녁에 뭐 무엇을 먹었을까', '1889년에 세운 탑의 비밀', '가로등 켜는 사람', '가로등을 켜는 사람', '모래시계 공장', '우체통의 색'].map(idea)},
    {ideas: ['모래시계 공장', '등대지기는 저녁에 무엇을 먹었을까', '단추 가게', '종이비행기 대회', '얼음 창고', '사막의 우물'].map(idea)},
  ]}});
  const id = await make();
  await help(id, {task: 'ideas'});
  assert.deepEqual((await ideas(id)).map((x: any) => x.topic), ['가로등 켜는 사람', '모래시계 공장', '우체통의 색', '단추 가게', '종이비행기 대회', '얼음 창고']);
  assert.ok(tag(inputOf('ideas'), 'made').includes('등대지기는 저녁에 무엇을 먹었을까'));
  assert.match(inputOf('ideas', 1), /이미 만든 영상과 같다[\s\S]*조사하지 않은 숫자가 있다: 1889년에 세운 탑/);
});

test('읽을 수 없는 영상이 하나 있어도 추천은 된다', async () => {
  const broken = await make('깨질 영상'), file = path.join(app.data, 'projects', broken, 'project.json'), old = fs.readFileSync(file);
  fs.writeFileSync(file, '{');
  const id = await make();
  await help(id, {task: 'ideas'});
  assert.equal((await ideas(id)).length, 6);
  fs.writeFileSync(file, old);
});

test('자료 표시는 실제로 검색해 나온 개수로 정하고, 찾아보지 못했으면 확인 안 됨이다', async () => {
  const card = (topic: string, nasa: string | null, pixabay: string | null) => ({topic, question: '왜?', shows: '사진', search: {commons: topic, nasa, pixabay}});
  const answer = {ideas: [card('세 곳을 찾는 주제', 'Gemini', 'bread'), card('두 곳에서 찾는 이야기', 'Apollo', null), card('위키만 보는 골목', null, null), card('넷째 정원', null, null), card('다섯째 우물', null, null), card('여섯째 창고', null, null)]};
  const looked = async (mode: object, key = true) => {
    const env = path.join(dir, '.env'), old = fs.readFileSync(env);
    if (!key) fs.writeFileSync(env, '');
    claude({tasks: {ideas: [answer]}});
    web(mode);
    fs.rmSync(path.join(app.data, 'cache'), {recursive: true, force: true});
    const id = await make();
    await help(id, {task: 'ideas'});
    const cards = await ideas(id);
    fs.writeFileSync(env, old);
    return {id, cards};
  };
  const states = (x: any) => x.looks.map((l: Looked) => [l.source, l.found, l.state]), supply = (x: any) => supplyOf(x.looks, 4);
  // 가짜 위키미디어는 6개 가운데 쓸 수 없는 조건 하나를 빼고 5개, 나사 6개, Pixabay 6개를 준다
  const {id, cards: all} = await looked({});
  assert.deepEqual(states(all[0]), [['commons', 5, 'ok'], ['nasa', 6, 'ok'], ['pixabay', 6, 'ok']]);
  assert.deepEqual(all.slice(0, 3).map(supply), [{supply: 'some', found: 17}, {supply: 'some', found: 11}, {supply: 'few', found: 5}]);
  const thumb = await fetch(`${app.url}/api/media/${id}/idea/${all[0].thumb}`);
  assert.deepEqual([thumb.status, thumb.headers.get('content-type')], [200, 'image/jpeg']);
  for (const bad of ['0123456789abcdef.jpg', '..%2Fproject.json']) assert.equal((await fetch(`${app.url}/api/media/${id}/idea/${bad}`)).status, 404);
  const none = (await looked({none: ['commons', 'nasa', 'pixabay']})).cards;
  assert.deepEqual([supply(none[0]), none[0].thumb], [{supply: 'few', found: 0}, null], '찾아보고 0개인 것은 적음이다');
  const busy = (await looked({busy: ['commons', 'pixabay']})).cards;
  assert.deepEqual([states(busy[0]), supply(busy[0]), supply(busy[2])], [[['commons', null, 'busy'], ['nasa', 6, 'ok'], ['pixabay', null, 'busy']], {supply: 'unknown', found: 6}, {supply: 'unknown', found: 0}]);
  const noKey = (await looked({}, false)).cards;
  assert.deepEqual([states(noKey[0])[2], supply(noKey[0])], [['pixabay', null, 'no_key'], {supply: 'some', found: 11}]);
  assert.equal(supplyOf([{source: 'commons', q: 'a', found: 12, total: 12, state: 'ok'}, {source: 'nasa', q: 'a', found: 12, total: 12, state: 'ok'}, {source: 'pixabay', q: 'a', found: null, total: null, state: 'busy'}], 4).supply, 'many', '한 곳을 못 봐도 이미 많으면 많음이다');
});

test('이런 주제 더 보기는 카드 뒤에 더하고, 관심 없음은 숨기고 다음 추천에서 뺀다', async () => {
  const id = await make();
  await help(id, {task: 'ideas'});
  const first = (await ideas(id)).map((x: any) => x.topic);
  await help(id, {task: 'ideas', like: first[1]});
  const more = (await ideas(id)).map((x: any) => x.topic);
  assert.deepEqual([more.length, more[1], more[5]], [9, first[1], first[2]]);
  assert.equal(tag(inputOf('ideas', 1), 'like'), first[1]);
  await ok('PATCH', `/projects/${id}/ideas`, {topic: first[0], hidden: true});
  assert.ok(!(await ideas(id)).some((x: any) => x.topic === first[0]));
  await help(id, {task: 'ideas'});
  assert.ok(tag(inputOf('ideas', 2), 'seen').includes(first[0]));
  const last = await ideas(id);
  assert.ok(!last.some((x: any) => more.includes(x.topic)), '보여 준 것은 다시 나오지 않는다');
  await ok('PATCH', `/projects/${id}/ideas`, {topic: first[0], hidden: false});
  assert.ok((await ideas(id)).some((x: any) => x.topic === first[0]), '되돌릴 수 있다');
});

test('추천의 검색은 다른 자료 검색과 같은 길(차례, 쉬기, 하루 보관)로 나간다', async () => {
  const id = await make(), commons = () => fs.readFileSync(path.join(app.data, 'usage.jsonl'), 'utf8').trim().split('\n').map((l) => JSON.parse(l)).filter((l) => l.project === id && l.tool === 'commons').length;
  await help(id, {task: 'ideas'});
  await ideas(id);
  assert.equal(commons(), 6, '카드마다 한 번');
  const card = (await ideas(id))[0], again = await make();
  claude({tasks: {ideas: [{ideas: Array.from({length: 6}, (_, i) => ({topic: ['가로수', '나침반', '다듬이', '라디오', '마차', '바람개비'][i], question: '왜?', shows: '사진', search: {commons: card.looks[0].q, nasa: null, pixabay: null}}))}]}});
  await help(again, {task: 'ideas'});
  assert.deepEqual([(await ideas(again)).map((x: any) => x.looks[0].found), fs.readFileSync(path.join(app.data, 'usage.jsonl'), 'utf8').includes(again) && fs.readFileSync(path.join(app.data, 'usage.jsonl'), 'utf8').split('\n').some((l) => l.includes(again) && l.includes('"commons"'))], [[5, 5, 5, 5, 5, 5], false], '하루 안에 같은 검색어는 다시 묻지 않는다');
});

test('숫자와 같은 주제를 가리는 계산', () => {
  assert.deepEqual(['1889년에 세운 탑', '높이 300m의 탑', '20일 동안', '100만 명'].map((t) => madeUp(t, '').length), [1, 1, 1, 1]);
  assert.deepEqual(['아폴로 11호의 짐', '1차 세계대전', '세 번의 실패'].map((t) => madeUp(t, '').length), [0, 0, 0]);
  assert.deepEqual([madeUp('20년 뒤', '20년 뒤 철거'), madeUp('20년 뒤', '1920년의 일')], [[], ['20년']], '이용자가 적은 숫자는 쓸 수 있다');
  assert.ok(sameTopic('우주에 몰래 가져간 샌드위치', '우주로 몰래 가져간 샌드위치!') && !sameTopic('로마의 목욕탕은 물을 어떻게 데웠을까', '로마의 수도교는 물을 어떻게 옮겼을까'));
});

/* ───────── 기준 9: 세부 정하기와 이어지기 ───────── */

test('일곱 항목이 추천값으로 채워지고, 상세 내용에서 뽑은 항목은 잠긴다', async () => {
  const id = await briefed({detail: '쉬운 말로 풀어 주세요'}), {project: {brief}, view, state} = await get(id);
  assert.deepEqual([Object.keys(brief).length, state.page, view.stale.brief], [10, 'brief', false]);
  assert.deepEqual([brief.tone.value, brief.tone.locked, brief.tone.by], ['쉬운 말로 편하게', true, 'user']);
  assert.ok(ITEMS.filter((i) => i !== 'tone').every((i) => !brief[i].locked && brief[i].by === 'ai'));
  assert.deepEqual([brief.viewer.value, brief.viewer.options.length, brief.parts.value.length], [brief.viewer.options[0], 3, 4]);
});

test('조사하기 전에는 연도와 숫자가 든 보기를 쓰지 않는다', async () => {
  const bad = answerFor('brief', `<items>\n${JSON.stringify(ITEMS)}\n</items>`) as any, at = (i: string) => bad.items.find((x: any) => x.item === i);
  at('angle').options = ['1965년의 장난', '두 사람의 이야기', '지금과 비교'];
  at('parts').options = ['발사 날 아침', '10초 만의 식사', '의회의 물음', '새 규칙'];
  claude({tasks: {brief: [bad, bad]}});
  const {project: {brief}} = await get(await briefed());
  assert.deepEqual([brief.angle.options, brief.parts.value], [['두 사람의 이야기', '지금과 비교'], ['발사 날 아침', '의회의 물음', '새 규칙']]);
  assert.match(inputOf('brief', 1), /조사하지 않은 숫자 "1965년"[\s\S]*"10초"/);
});

test('잠근 항목은 AI가 바꿔 답해도, 전체 다시 추천과 조사 뒤에도 글자까지 그대로다', async () => {
  const id = await briefed(), mine = '샌드위치 두 개를  숨긴 까닭은?'.replace('  ', ' ');
  await lock(id, 'question', mine);
  await lock(id, 'viewer');
  await lock(id, 'tone', '할머니가 들려주듯, 빛바랜 사진 느낌');
  const kept = ['question', 'viewer', 'tone'], before = (await get(id)).project.brief;
  // 잠근 항목까지 바꿔서 답하는 AI
  const rude = answerFor('brief', `<items>\n${JSON.stringify(ITEMS)}\n</items>\n\n<current>\n${JSON.stringify(before)}\n</current>`) as any;
  claude({tasks: {brief: [rude]}});
  const {brief: told} = await help(id, {task: 'brief'});
  let {project: {brief}} = await get(id);
  for (const item of kept) assert.equal(JSON.stringify(brief[item]), JSON.stringify(before[item]), item);
  assert.deepEqual([told.changed.length, told.locked.sort()], [4, [...kept].sort()]);
  for (const item of ITEMS.filter((i) => !kept.includes(i))) assert.notDeepEqual(brief[item].value, before[item].value, item);
  assert.deepEqual(tag(inputOf('brief'), 'items'), ['angle', 'parts', 'leave_out', 'ending'], '잠근 항목은 묻지도 않는다');
  assert.equal(tag(inputOf('brief'), 'locked').question, mine);
  // 하나만 다시 추천하면 그 항목만 바뀐다
  const was = brief;
  claude();
  await help(id, {task: 'brief', item: 'angle'});
  ({project: {brief}} = await get(id));
  assert.deepEqual(ITEMS.filter((i) => JSON.stringify(brief[i]) !== JSON.stringify(was[i])), ['angle']);
  assert.equal((await app.call('POST', `/projects/${id}/help`, {task: 'brief', item: 'question'})).status, 400);

  // 조사한 뒤
  const again = structuredClone(rude);
  again.conflicts = [{item: 'question', note: '자료에는 하나였다고 적혀 있습니다.'}, {item: 'angle', note: '잠그지 않은 항목'}];
  claude({tasks: {brief: [again]}});
  let p = await job(id, 'research');
  for (const item of kept) assert.equal(JSON.stringify(p.project.brief[item]), JSON.stringify(before[item]), `조사 뒤 ${item}`);
  assert.deepEqual(p.view.conflicts, [{item: 'question', note: '자료에는 하나였다고 적혀 있습니다.'}], '어긋나면 고치지 않고 알린다');
  assert.ok(tag(inputOf('brief'), 'materials').length && p.view.stale.research === false);
  // 방향을 골라도 잠근 시작 질문은 그대로고, 잠그지 않은 관점과 결말은 이어받는다
  p = {project: (await ok('PATCH', `/projects/${id}`, {direction: 'd2'})).project};
  const d = (await get(id)).research.directions.find((x: any) => x.id === 'd2');
  assert.deepEqual([p.project.brief.question.value, p.project.brief.angle.value, p.project.brief.ending.value], [mine, d.angle, d.ending]);
  // 고치면 어긋남 알림이 없어진다
  await lock(id, 'question', '샌드위치를 숨긴 까닭은?');
  assert.deepEqual((await get(id)).view.conflicts, []);
});

test('말로 고치기: 부탁한 항목만 바꾸고, 잠근 항목이면 바꾸지 않고 알린다', async () => {
  const id = await briefed(), before = (await get(id)).project.brief;
  let {brief: told} = await help(id, {task: 'brief', request: '규칙이 생긴 과정을 더 자세히'});
  let {project: {brief}} = await get(id);
  assert.deepEqual([told.changed, brief.parts.value, brief.parts.locked], [['parts'], ['발사 날 아침', '규칙이 생긴 과정', '지금의 규칙'], false]);
  assert.deepEqual(ITEMS.filter((i) => JSON.stringify(brief[i]) !== JSON.stringify(before[i])), ['parts']);
  await lock(id, 'question');
  ({brief: told} = await help(id, {task: 'brief', request: '시작 질문을 바꿔 줘'}));
  ({project: {brief}} = await get(id));
  assert.deepEqual([told.changed, told.locked, brief.question.value], [[], ['question'], before.question.value]);
});

test('기다리는 사이 주제가 바뀌면 답을 쓰지 않고, 직접 바꾼 항목은 남기고 알린다', async () => {
  const id = await briefed();
  claude({delay: 600});
  let asking = app.call('POST', `/projects/${id}/help`, {task: 'brief'});
  await wait(200);
  await lock(id, 'ending', '내가 쓴 결말');
  const {brief: told} = (await asking).body;
  assert.deepEqual(told.missed, ['ending']);
  assert.deepEqual([(await get(id)).project.brief.ending.value, told.changed.length], ['내가 쓴 결말', 6]);
  const before = (await get(id)).project.brief;
  asking = app.call('POST', `/projects/${id}/help`, {task: 'brief'});
  await wait(200);
  await ok('PATCH', `/projects/${id}`, {topic: '새 주제'});
  const {status, body} = await asking;
  assert.deepEqual([status, body.error.code], [409, 'changed']);
  const p = await get(id);
  assert.deepEqual([p.project.brief, p.view.stale.brief], [before, true]);
});

test('일곱 항목이 조사, 방향, 구성, 대본에 이어지고 분위기는 찾을 조건에 들어가지 않는다', async () => {
  const id = await briefed(), mood = '빛바랜 사진 느낌';
  await lock(id, 'tone', `차분하게, ${mood}`);
  const shots = (input: string) => { const a = answerFor('shots', input) as any; for (const x of a.phrases) x.must_match.push(mood); return a; };
  claude();
  let p = await job(id, 'research');
  assert.deepEqual(calls().map((c) => c.task), ['search', 'cards', 'brief', 'directions'], '직접 쓴 글이 없으면 의견을 가르지 않는다');
  const search = inputOf('search');
  assert.deepEqual([tag(search, 'search'), tag(search, 'avoid')], [['우주에 몰래 가져간 샌드위치', '발사 날 아침', '샌드위치가 우주로 간 길', '꺼내 먹은 순간', '그 뒤에 생긴 규칙'], ['어려운 비행 기술', '두 사람의 가족 이야기']]);
  assert.ok(!search.includes(mood), '말투와 분위기는 웹 검색에 넘기지 않는다');
  assert.match(p.project.brief.parts.value[0], /\(자료\)$/, '잠그지 않은 항목은 조사한 내용으로 다시 추천한다');
  assert.equal(p.view.stale.research, false, '다시 추천한 것으로 다시 조사하라고 하지 않는다');
  assert.deepEqual(tag(inputOf('directions'), 'brief').tone, {value: `차분하게, ${mood}`, locked: true});
  await ok('PATCH', `/projects/${id}`, {direction: 'd1'});
  await job(id, 'outline');
  p = await get(id);
  const sent = tag(inputOf('outline'), 'brief');
  assert.deepEqual(sent, Object.fromEntries(ITEMS.map((i) => [i, p.project.brief[i].value])));
  assert.equal(p.view.stale.outline, false);
  claude({tasks: {shots: [shots(`<lines>\n${JSON.stringify([{id: '01', text: '가'}])}\n</lines>`)]}});
  p = await job(id, 'script');
  for (const task of ['script', 'review-script']) assert.deepEqual(tag(inputOf(task), 'brief'), sent, task);
  assert.equal(tag(inputOf('shots'), 'mood'), `차분하게, ${mood}`);
  assert.match(inputOf('shots', 1), /분위기 "빛바랜 사진 느낌"는 prefer에만 적는다/);
  assert.ok(p.scenes.scenes.length && p.scenes.scenes.every((s: any) => !JSON.stringify([s.must_match, s.queries]).includes(mood)));
  // 구성을 만든 뒤에 항목을 바꾸면 구성이 옛것이고, 조사하지 않은 부분을 더하면 다시 조사한다
  await lock(id, 'ending', '다른 결말');
  p = await get(id);
  assert.deepEqual([p.view.stale.outline, p.view.stale.research], [true, false]);
  await lock(id, 'parts', [...p.project.brief.parts.value].reverse());
  assert.equal((await get(id)).view.stale.research, false, '순서만 바꾼 것은 다시 조사하지 않는다');
  await lock(id, 'parts', [...p.project.brief.parts.value, '샌드위치를 만든 가게']);
  assert.equal((await get(id)).view.stale.research, true);
});

test('두 번 시켜도 분위기를 조건에 넣으면 서버가 뺀다', async () => {
  const id = await briefed(), mood = '빛바랜 사진 느낌';
  await lock(id, 'tone', mood);
  await job(id, 'research');
  await ok('PATCH', `/projects/${id}`, {direction: 'd1'});
  await job(id, 'outline');
  const first = await job(id, 'script'), lines = first.script.lines;
  const answer = answerFor('shots', `<lines>\n${JSON.stringify(lines)}\n</lines>`) as any;
  for (const x of answer.phrases) x.must_match = ['존 영', mood];
  claude({tasks: {shots: [answer, answer]}});
  fs.rmSync(path.join(app.data, 'projects', id, 'scenes.json'));
  const p = await job(id, 'script');
  assert.ok(p.scenes.scenes.every((s: any) => s.must_match.join() === '존 영' && s.prefer.includes(mood)));
});

test('직접 쓴 부분은 의견과 가른 뒤에만 웹 검색에 넘긴다', async () => {
  const id = await briefed();
  await lock(id, 'parts', ['우리 할아버지가 본 발사', '그 뒤에 생긴 규칙']);
  const p = await job(id, 'research');
  assert.deepEqual(calls().map((c) => c.task).slice(0, 3), ['brief', 'topic', 'search']);
  assert.ok(tag(inputOf('topic'), 'parts').includes('우리 할아버지가 본 발사') && !inputOf('search').includes('할아버지'));
  assert.deepEqual([p.project.brief.parts.value, p.view.stale.research], [['우리 할아버지가 본 발사', '그 뒤에 생긴 규칙'], false]);
});

test('세부 항목의 한도는 화면과 같은 곳에서 오고, 넘으면 하나도 바꾸지 않는다', async () => {
  const id = await briefed(), {brief} = (await get(id)).project, put = (change: object) => app.call('PATCH', `/projects/${id}/brief`, change).then((r) => r.status);
  assert.equal(await put({angle: {...brief.angle, value: 'ㄱ'.repeat(LIMITS.brief)}, tone: {...brief.tone, value: 'ㄱ'.repeat(LIMITS.brief + 1)}}), 400);
  assert.equal(await put({parts: {...brief.parts, value: []}}), 400);
  assert.equal(await put({parts: {...brief.parts, value: Array.from({length: LIMITS.parts + 1}, (_, i) => `부분 ${i}`)}}), 400);
  assert.deepEqual((await get(id)).project.brief, brief);
  assert.equal(await put({leave_out: {...brief.leave_out, value: []}}), 200);
  assert.equal((await app.call('PATCH', `/projects/${await make('새 주제')}/brief`, {angle: brief.angle})).status, 409);
});

test('1.0에서 만든 영상은 새 칸 없이 그대로 열리고, 여는 것만으로 파일이 바뀌지 않는다', async () => {
  const id = await briefed(), folder = path.join(app.data, 'projects', id);
  await job(id, 'research');
  await ok('PATCH', `/projects/${id}`, {direction: 'd1'});
  await job(id, 'outline');
  const change = (name: string, to: (data: any) => void) => { const file = path.join(folder, name), data = JSON.parse(fs.readFileSync(file, 'utf8')); to(data); fs.writeFileSync(file, JSON.stringify(data)); };
  change('project.json', (d) => { delete d.ideas; delete d.brief; if (d.understood) delete d.understood.avoid; });
  change('research.json', (d) => { delete d.parts; delete d.conflicts; for (const x of d.directions) { delete x.angle; delete x.ending; } });
  // 그때의 구성 지문은 고른 방향만 보았다
  const {print} = await import('../src/server/files.ts'), d1 = JSON.parse(fs.readFileSync(path.join(folder, 'research.json'), 'utf8')).directions[0];
  change('script.json', (d) => { d.outline_from = print(d1.title, d1.question, d1.summary); });
  const files = () => fs.readdirSync(folder, {withFileTypes: true}).filter((f) => f.isFile()).map((f) => { const at = path.join(folder, f.name); return [f.name, fs.statSync(at).mtimeMs, fs.readFileSync(at, 'utf8')]; }), was = files();
  const p = await get(id);
  await ok('GET', '/home');
  assert.deepEqual([p.project.brief, p.project.ideas, p.view.conflicts, p.view.stale], [null, [], [], {research: false, brief: false, outline: false}]);
  assert.deepEqual(files(), was);
  // 방향을 바꾸고 다시 조사해도 세부 항목을 묻지 않는다
  await ok('PATCH', `/projects/${id}`, {direction: 'd2', topic: '다른 주제'});
  claude();
  const again = await job(id, 'research');
  assert.deepEqual([calls().map((c) => c.task), again.project.brief], [['search', 'cards', 'directions'], null]);
});
