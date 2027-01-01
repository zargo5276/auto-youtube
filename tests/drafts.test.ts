import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import {after, before, test} from 'node:test';
import {APART, apart, isHard, readable, shapeFrom, type Shape} from '../src/draft.ts';
import {BASIC, FIRST_LOOK, hardToRead} from '../src/look.ts';
import {Look, Template} from '../src/schema.ts';
import {LOOK_ALL, THREE} from './fake-answers.ts';
import {removeFolder, startApp, tempFolder} from './start-app.ts';

/** 템플릿 추가 1: 말로 요청. claude는 가짜다 */
const dir = tempFolder();
let app: Awaited<ReturnType<typeof startApp>>;
const claude = (plan: object = {}) => { fs.rmSync(path.join(dir, 'calls.jsonl'), {force: true}); fs.writeFileSync(path.join(dir, 'fake.json'), JSON.stringify({auto: true, ...plan})); };
const calls = () => fs.readFileSync(path.join(dir, 'calls.jsonl'), 'utf8').trim().split('\n').map((l) => JSON.parse(l)).filter((c) => c.args.includes('--json-schema')).map((c) => JSON.parse(c.input).message.content.map((x: {text?: string}) => x.text ?? '').join('\n') as string);
before(async () => { claude(); app = await startApp(dir, 24393); });
after(async () => { await app?.kill(); removeFolder(dir); });
const ask = (json: object = {request: '옛날 신문 느낌'}) => app.call('POST', '/templates/words', json);
type Option = Shape & {name: string; fixed: boolean};

test('조각 11: 서로 뚜렷이 다른 후보 3개가 나오고 모두 대비 기준과 범위를 지킨다', async () => {
  const {status, body} = await ask(), all = body.options as Option[];
  assert.equal(status, 200);
  assert.equal(all.length, 3);
  for (const o of all) { Look.parse(o.look); assert.equal(hardToRead(o.look), null, o.name); assert.equal(o.fixed, false); assert.equal(o.look.logo.kind, 'none'); }
  for (const [i, a] of all.entries()) for (const b of all.slice(i + 1)) assert.ok(apart(a, b) >= APART, `${a.name}, ${b.name}: ${apart(a, b)}`);
  assert.deepEqual([all[1]!.look.caption.place.landscape, all[1]!.look.caption.place.portrait], [{x: 0, y: 1}, {x: 0, y: 0.874}], '가로와 세로에 같은 자리');
  assert.equal(calls().length, 1);
  assert.equal((await app.call('GET', '/templates')).body.templates.length, BASIC.length, '저장하기 전에는 목록이 그대로다');
});

test('범위를 벗어나거나 비슷하면 한 번 다시 시키고, 그래도 읽기 어려우면 프로그램이 맞춘다', async () => {
  const pale = {...THREE[0]!, all: {...LOOK_ALL, color: '#FFFFFF', back_color: '#EEEEEE', mark_numbers: true, mark_color: '#FFFFFF'}}, answer = {options: [pale, THREE[1], THREE[2]], cannot: null};
  claude({tasks: {template: [answer, answer]}});
  const {body} = await ask();
  assert.equal(calls().length, 2);
  assert.match(calls()[1]!, /1번 후보는 글자색이나 강조색이/);
  assert.equal(body.options[0].fixed, true);
  assert.equal(isHard(body.options[0].look), false);

  const twin = {options: [THREE[0], THREE[0], THREE[2]], cannot: null};
  claude({tasks: {template: [twin, twin]}});
  const two = (await ask()).body;
  assert.deepEqual([two.options.length, two.few], [2, true], '같은 후보를 셋이라고 속이지 않는다');

  const wild = {options: [{...THREE[0]!, all: {...LOOK_ALL, size: 500}}, {...THREE[1]!, pace: 40}, {...THREE[2]!, all: {...LOOK_ALL, back: 'image'}}], cannot: null};
  claude({tasks: {template: [wild, wild]}});
  assert.equal((await ask()).status, 500);
});

test('못 하는 것을 알리고, 고칠 때는 지금 값을 바탕으로 하나만 바꾼다', async () => {
  claude();
  const first = (await ask({request: '손글씨 자막'})).body;
  assert.match(first.cannot, /손글씨 글꼴은 없습니다/);
  const {name: _n, why: _w, fixed: _f, ...now} = first.options[2] as Option & {why: string}, {options} = (await ask({request: '자막을 크게', now})).body as {options: Option[]};
  assert.equal(options.length, 1);
  assert.deepEqual(options[0]!.look, {...now.look, caption: {...now.look.caption, size: 1.2}});
  await ask({request: '다른 느낌', before: [now]});
  assert.match(calls().at(-1)!, /<before>/);
});

test('말로 고쳐도 따로 정한 세로의 자막 위치와 전환 길이는 그대로다. 자리를 옮겨 달라면 둘 다 옮기고 알린다', async () => {
  claude();
  const {name: _n, why: _w, fixed: _f, ...first} = (await ask()).body.options[0] as Option & {why: string}, c = first.look.caption;
  for (const place of [{landscape: {x: 0.5, y: 1}, portrait: {x: 0.5, y: 0.18}}, {landscape: {x: 0.31, y: 0.77}, portrait: {x: 0.2, y: 0.4}}]) {
    const now = {...first, look: {...first.look, caption: {...c, place}, transition: {scene: {kind: 'dis', seconds: 0.3}, section: {kind: 'fade', seconds: 1}}}}, {options, cannot} = (await ask({request: '자막을 크게', now})).body;
    assert.deepEqual(options[0].look, {...now.look, caption: {...now.look.caption, size: 1.2}});
    assert.equal(cannot, null);
    claude({tasks: {template: [{options: [{...THREE[0]!, all: {...LOOK_ALL, place: 'tl'}}], cannot: null}]}});
    const moved = (await ask({request: '왼쪽 위로', now})).body;
    assert.deepEqual(moved.options[0].look.caption.place, {landscape: {x: 0, y: 0.1}, portrait: {x: 0, y: 0.18}});
    assert.match(moved.cannot, /세로의 자막 위치도/);
    // 가로가 이미 그 자리로 보이면 바뀌는 것이 없다. 조용히 넘기지 않는다
    claude({tasks: {template: [{options: [{...THREE[0]!, all: {...LOOK_ALL, ...THREE[0]!.all, place: 'bc', scene_transition: 'dis', section_transition: 'fade', transition_seconds: 1}, pace: now.pace}], cannot: null}]}});
    const still = (await ask({request: '아래 가운데로', now})).body;
    assert.deepEqual(still.options[0].look, now.look);
    assert.match(still.cannot, /바뀐 값이 없습니다/);
    claude();
  }
});

test('고친 뒤 내 템플릿으로 저장한다. 이미지와 범위를 벗어난 값은 거절하고, 만든 영상은 그대로다', async () => {
  const id = (await app.call('POST', '/projects', {topic: '빵', format: 'long'})).body.id, files = () => JSON.stringify(fs.readdirSync(path.join(app.data, 'projects', id)).map((f) => fs.readFileSync(path.join(app.data, 'projects', id, f), 'utf8'))), was = files();
  const [o] = (await ask()).body.options as Option[], sent = {name: '우리 신문', look: o!.look, pace_seconds: o!.pace, from: {kind: 'words', text: '옛날 신문 느낌'}};
  const {status, body} = await app.call('PUT', '/templates', sent), made = body.templates.at(-1);
  assert.equal(status, 200);
  assert.deepEqual([made.id, made.name, made.basic, made.look, made.pace_seconds, made.from], [body.id, '우리 신문', false, o!.look, 4.5, sent.from]);
  Template.parse(JSON.parse(fs.readFileSync(path.join(app.data, 'templates', body.id, 'template.json'), 'utf8')));
  assert.equal(files(), was);
  assert.equal((await app.call('PUT', '/templates', {...sent, pace_seconds: 99})).status, 400);
  const file = '0123456789abcdef-10x10.png';
  assert.equal((await app.call('PUT', '/templates', {...sent, look: {...o!.look, logo: {...o!.look.logo, kind: 'image', file}}})).status, 400);
  assert.equal((await app.call('POST', `/projects/${id}/edit/template`, {id: body.id})).body.edit.look.tone, 'mono');
});

test('어떤 색을 고쳐도 읽을 수 있게 된다. 이미 읽히면 그대로 둔다', () => {
  const colors = ['#FFFFFF', '#1A1D21', '#808080', '#F4D35E', '#C8323A', '#12463F'];
  for (const kind of ['none', 'shadow', 'band', 'box', 'line'] as const) for (const color of colors) for (const other of colors) for (const [opacity, size] of [[0.4, 0], [1, 1.5]] as const) {
    const c = FIRST_LOOK.caption, look: Look = {...FIRST_LOOK, caption: {...c, color, outline: {color: other, size}, back: {...c.back, kind, color: other, opacity}, mark: {numbers: true, color: other}}}, fixed = readable(look);
    assert.equal(isHard(fixed), false, `${kind} ${color} ${other} ${opacity}`);
    Look.parse(fixed);
    if (!isHard(look)) assert.deepEqual(fixed, look);
  }
  assert.deepEqual(shapeFrom([{field: 'tone', text: '', at: [], sure: 'sure', change: {tone: 'mono'}, pace: null}, {field: 'pace', text: '', at: [], sure: 'sure', change: null, pace: 5}], new Set(['tone'])), {look: FIRST_LOOK, pace: 5});
});

test('참고 영상에서 고른 배울 점은 구성과 대본의 요청에 자료로 들어가고, 없으면 칸도 없다', async () => {
  claude();
  const ok = async (method: string, at: string, json?: object) => { const r = await app.call(method, at, json); assert.ok(r.status < 300, `${at} ${JSON.stringify(r.body)}`); return r.body; };
  const {id} = await ok('POST', '/projects', {topic: '우주에 몰래 가져간 샌드위치', format: 'long'});
  const job = async (kind: string, options: object = {}) => { await ok('POST', `/projects/${id}/job`, {kind, ...options}); for (;;) { const p = await ok('GET', `/projects/${id}`); if (p.job?.state !== 'running') { assert.equal(p.job.state, 'done', JSON.stringify(p.job.error)); return p; } await new Promise((r) => setTimeout(r, 100)); } };
  await job('research');
  await ok('PATCH', `/projects/${id}`, {direction: 'd1'});
  claude();
  await job('outline');
  assert.ok(calls().every((c) => !c.includes('<reference-material')), '넣지 않았으면 보내지 않는다');
  await ok('PATCH', `/projects/${id}`, {reference: {url: 'https://www.youtube.com/watch?v=abcdefghijk', title: '참고', at: new Date().toISOString(), lessons: [{part: 'opening', text: '이상한 물건 하나로 시작합니다.'}, {part: 'pace', text: '사건이 벌어지면 화면을 빨리 바꿉니다.'}]}});
  claude();
  await job('outline', {again: true});
  await job('script', {again: true});
  const sent = calls().filter((c) => /<reference-material-[0-9a-f]{8}>[^<]*도입: 이상한 물건 하나로 시작합니다\./.test(c));
  const shots = calls().filter((c) => c.includes('문장을 장면으로 나누고'));
  assert.ok(shots.length > 0 && shots.every((c) => /<reference-material-[0-9a-f]{8}>[^<]*장면 전환 속도: 사건이 벌어지면/.test(c) && !c.includes('이상한 물건 하나로 시작합니다')), '장면을 나눌 때는 전환 속도만 넘긴다');
  assert.ok(sent.some((c) => c.includes('제목 3개와 구성을 만든다')) && sent.some((c) => c.includes('대본을 쓴다')), String(sent.length));
});
