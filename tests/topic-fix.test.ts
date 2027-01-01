import assert from 'node:assert/strict';
import {execFile} from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import {after, before, beforeEach, test} from 'node:test';
import {setTimeout as wait} from 'node:timers/promises';
import {pathToFileURL} from 'node:url';
import {promisify} from 'node:util';
import {checkShots, madeUp} from '../src/ai/checks.ts';
import {ITEMS} from '../src/brief.ts';
import {LIMITS} from '../src/look.ts';
import {network} from '../src/server/connect/download.ts';
import {answerFor} from './fake-answers.ts';
import {forgetIdeas, removeFolder, startApp, tempFolder} from './start-app.ts';

/** 주제 단계의 독립 검사에서 나온 것. 이름 앞의 번호는 그 목록의 번호다. 화면에서만 볼 수 있는 것은 screens-topic.ts에 있다 */
const PORT = 24404, dir = tempFolder();
let app: Awaited<ReturnType<typeof startApp>>;
const claude = (plan: object = {}) => { fs.rmSync(path.join(dir, 'calls.jsonl'), {force: true}); fs.writeFileSync(path.join(dir, 'fake.json'), JSON.stringify({auto: true, ...plan})); };
const web = (mode: object = {}) => fs.writeFileSync(path.join(dir, 'web.json'), JSON.stringify(mode));
const calls = () => (fs.existsSync(path.join(dir, 'calls.jsonl')) ? fs.readFileSync(path.join(dir, 'calls.jsonl'), 'utf8').trim().split('\n').map((l) => JSON.parse(l)).filter((c) => c.args.includes('--json-schema')) : []).map((c) => ({task: path.basename(c.args[c.args.indexOf('--system-prompt-file') + 1], '.md'), input: JSON.parse(c.input).message.content[0].text as string}));
const inputOf = (task: string, nth = 0) => calls().filter((c) => c.task === task)[nth]!.input;
const tag = (input: string, name: string) => { const body = new RegExp(`<${name}(-material-\\w+)?>\\n([\\s\\S]*?)\\n</${name}\\1>`).exec(input)?.[2]; try { return JSON.parse(body!); } catch { return body; } };
before(async () => { claude(); fs.writeFileSync(path.join(dir, '.env'), 'PIXABAY_API_KEY=FAKE-KEY-0000000001\n'); app = await startApp(dir, PORT); });
beforeEach(() => { claude(); web(); fs.rmSync(path.join(app.data, 'cache'), {recursive: true, force: true}); });
after(async () => { await app.kill(); removeFolder(dir); });

const ok = async (method: string, at: string, body?: unknown) => { const r = await app.call(method, at, body); assert.ok(r.status < 300, `${method} ${at} ${r.status} ${JSON.stringify(r.body.error)}`); return r.body; };
const make = async (topic = '', change: object = {}) => { forgetIdeas(app.data); const {id} = await ok('POST', '/projects', {topic, format: 'long'}); if (Object.keys(change).length) await ok('PATCH', `/projects/${id}`, change); return id as string; };
const get = (id: string) => ok('GET', `/projects/${id}`);
const briefOf = async (id: string) => (await get(id)).project.brief;
const help = (id: string, json: object) => ok('POST', `/projects/${id}/help`, json);
const ideas = async (id: string) => { for (;;) { const {project, view} = await get(id); if (!view.counting?.length) return project.ideas.filter((x: any) => !x.hidden && !x.spare); await wait(40); } };
const job = async (id: string, kind: string) => { await ok('POST', `/projects/${id}/job`, {kind}); for (;;) { const p = await get(id); if (p.job?.state !== 'running') { assert.equal(p.job.state, 'done', JSON.stringify(p.job.error)); return p; } await wait(120); } };
const briefed = async (change: object = {}) => { const id = await make('우주에 몰래 가져간 샌드위치', change); await help(id, {task: 'brief'}); return id; };
/** 지금 값에 바꿀 칸을 더해 보낸다 */
const put = async (id: string, change: Record<string, object>) => { const now = await briefOf(id); return ok('PATCH', `/projects/${id}/brief`, Object.fromEntries(Object.entries(change).map(([k, v]) => [k, {...now[k], ...v}]))); };
const all = () => answerFor('brief', `<items>\n${JSON.stringify(ITEMS)}\n</items>`) as {items: {item: string; options: string[]; said: string | null}[]; conflicts: unknown[]; say: string | null};
const card = (topic: string) => ({topic, question: '왜?', shows: '사진', search: {commons: topic, nasa: null, pixabay: null}});
const NAMES = '가로수 나침반 다듬이 라디오 마차 바람개비 사다리 아궁이 자전거 초롱불 카메라 타자기 풍차 화로 고무신 놋그릇 도리깨 램프 물레 부채 손수레 우물 장독대 창호지 콩나물 태엽 포스터 호미'.split(' ');

test('1. 옛 추천이면 하나만 시켜도, 말로 시켜도 모두 다시 받고, 앞 주제에서 잠근 항목은 계속 알린다', async () => {
  for (const wish of [{item: 'angle'}, {request: '다룰 부분에 규칙이 생긴 과정을 넣어 줘'}]) {
    const id = await briefed(), old = await briefOf(id);
    await put(id, {question: {locked: true}});
    await ok('PATCH', `/projects/${id}`, {topic: '등대지기의 저녁 식사'});
    claude({tasks: {brief: [all()]}});
    const {brief: told} = await help(id, {task: 'brief', ...wish}), p = await get(id);
    assert.deepEqual(tag(inputOf('brief'), 'items'), ITEMS.filter((i) => i !== 'question'));
    assert.deepEqual([told.changed.length, p.view.stale.brief, p.project.brief.old, p.project.brief.question.value], [6, false, ['question'], old.question.value]);
    await help(id, {task: 'brief', item: 'angle'});
    assert.deepEqual((await briefOf(id)).old, ['question'], '다른 것을 다시 추천받아도 계속 알린다');
    await put(id, {question: {locked: true}});
    assert.deepEqual((await briefOf(id)).old, [], '그대로 쓰겠다고 하면 그만 알린다');
  }
});

test('2. 주제를 이해하는 사이 더한 다룰 부분은 다시 갈라 조사에 넣는다', async () => {
  const id = await briefed({detail: '작은 장난 이야기'}), {parts} = await briefOf(id);
  const seen = (input: string) => ({understood: {search: ['샌드위치', input], opinions: [], avoid: []}});
  claude({delay: 700, tasks: {topic: [seen('첫 번째'), seen('새로 더한 부분')]}});
  await ok('POST', `/projects/${id}/job`, {kind: 'research'});
  for (const end = Date.now() + 5000; !calls().some((c) => c.task === 'topic'); await wait(30)) assert.ok(Date.now() < end);
  await put(id, {parts: {value: [...parts.value, '샌드위치를 판 가게']}});
  for (let p = await get(id); p.job.state === 'running'; p = await get(id)) await wait(120);
  assert.equal(calls().filter((c) => c.task === 'topic').length, 2);
  assert.ok(tag(inputOf('topic', 1), 'parts').includes('샌드위치를 판 가게') && tag(inputOf('search'), 'search').includes('새로 더한 부분'));
  assert.ok((await get(id)).research.parts.includes('샌드위치를 판 가게'));
});

test('3. 방향을 되돌리면 함께 바뀐 관점, 시작 질문, 결말도 돌아오고, 다시 하면 다시 바뀐다', async () => {
  const {briefStep} = await import('../src/brief.ts'), id = await briefed();
  await job(id, 'research');
  await ok('PATCH', `/projects/${id}`, {direction: 'd1'});
  // d1 뒤에 손으로 고치고 잠그지 않은 값
  await put(id, {angle: {value: '손으로 고친 관점', by: 'user'}});
  const before = await briefOf(id), {project, was} = await ok('PATCH', `/projects/${id}`, {direction: 'd2'}), step = briefStep(was, project.brief)!;
  assert.deepEqual([was, project.brief.angle.value === before.angle.value, project.brief.angle.options.includes('손으로 고친 관점')], [before, false, true]);
  await ok('PATCH', `/projects/${id}`, {direction: 'd1', brief: step.back});
  assert.deepEqual([(await get(id)).project.direction, await briefOf(id)], ['d1', before]);
  await ok('PATCH', `/projects/${id}`, {direction: 'd2', brief: step.next});
  assert.deepEqual(await briefOf(id), project.brief);
});

test('4. 추천 주제가 한도에 닿으면 AI를 부르지 않고 알리고, 한도까지는 남은 만큼만 받는다', async () => {
  const id = await make(), file = path.join(app.data, 'projects', id, 'project.json'), old = JSON.parse(fs.readFileSync(file, 'utf8'));
  const fill = (n: number) => fs.writeFileSync(file, JSON.stringify({...old, ideas: NAMES.slice(0, n).map((topic) => ({topic, question: '왜?', shows: '사진', from: '여러 분야', looks: [], thumb: null, hidden: false}))}));
  fill(LIMITS.ideas);
  const {status, body} = await app.call('POST', `/projects/${id}/help`, {task: 'ideas', like: '가로수'});
  assert.deepEqual([status, calls().length], [400, 0]);
  assert.match(body.error.message, /24개까지/);
  fill(LIMITS.ideas - 1);
  await help(id, {task: 'ideas', like: '가로수'});
  assert.equal((await ideas(id)).length, LIMITS.ideas);
});

test('5. 쓸 수 없는 보기뿐이면 까닭을 돌려주고, 바뀐 것이 없으면 AI의 말을 쓰지 않는다', async () => {
  const id = await briefed(), before = await briefOf(id), bad = {items: [{item: 'angle', options: ['1965년의 장난'], said: null}], conflicts: [], say: '관점을 1965년의 장난으로 바꿨습니다.'};
  claude({tasks: {brief: [bad, bad]}});
  const {brief: told} = await help(id, {task: 'brief', request: '관점을 바꿔 줘'});
  assert.deepEqual([told.changed, told.dropped, told.say], [[], [{item: 'angle', why: '조사하지 않은 숫자가 들어 있어'}], null]);
  assert.deepEqual((await briefOf(id)).angle, before.angle);
  // 뺄 부분도 쓸 수 없는 보기뿐이면 비우지 않는다
  const none = {items: [{item: 'leave_out', options: ['1965년의 일'], said: null}], conflicts: [], say: null};
  claude({tasks: {brief: [none, none]}});
  assert.equal((await help(id, {task: 'brief', item: 'leave_out'})).brief.dropped.length, 1);
  assert.deepEqual((await briefOf(id)).leave_out, before.leave_out);
});

test('6. 이름에 든 숫자는 걸지 않고, 쉼표와 단위의 모양만 다른 수는 같은 수로 본다', () => {
  const names = ['3·1 만세운동', '6·25 배급표', 'V-2 개발에 숨은 이야기', 'B-29 만든 공장', 'U-2 조종사', '아폴로 11호의 짐', '1차 세계대전'];
  assert.deepEqual(names.filter((t) => madeUp(t, '').length), []);
  const real = ['3만 명', '25배', '3만', '100만 명', '5천 원', '10초 만의 식사', '무게가 25배로', '3조 원', '1,700명', '빵 3개를', '12개월 동안', '2배나 비싼', '1965년의 장난', '3번이나 실패', '5분간'];
  assert.deepEqual(real.filter((t) => madeUp(t, '').length !== 1), []);
  const same: [string, string][] = [['1700명', '1,700 people'], ['1,700명', '1700 people'], ['3만 명', '30,000 people'], ['200만 명', '2 million people'], ['1965년', '1965-03-23']];
  assert.deepEqual(same.filter(([t, known]) => madeUp(t, known).length), []);
  assert.deepEqual([madeUp('3만 명', '3 people'), madeUp('20년 뒤', '1920년의 일'), madeUp('170명', '1,700 people')], [['3만 명'], ['20년'], ['170명']]);
});

test('8. 주제나 대사에 나오는 낱말은 분위기에 있어도 찾을 조건으로 남기고, 검색어에 남은 분위기는 뺀다', async () => {
  const mood = '타이타닉처럼 웅장하게, 빛바랜 사진 느낌', shot = (must_match: string[], q: string) => ({phrases: [{id: 'a', line_id: '01', text: '배가 떠났다', method: 'find', want: 'real', shows: '배', must_match, prefer: [], avoid: [], media: 'any', queries: [{source: 'commons', q}], draw: null, hard: null, people: [], ask_ids: []}], notes: []}) as any;
  const lines = [{id: '01', text: '배가 떠났다'}];
  assert.deepEqual(checkShots(shot(['타이타닉'], '타이타닉'), lines, [], mood, '타이타닉의 마지막 식사').filter((x) => x.includes('분위기')), []);
  assert.equal(checkShots(shot(['빛바랜 사진 느낌'], '타이타닉 빛바랜 사진 느낌'), lines, [], mood, '타이타닉의 마지막 식사').filter((x) => x.includes('분위기')).length, 2);
  const id = await make('타이타닉의 마지막 식사');
  await help(id, {task: 'brief'});
  await put(id, {tone: {value: mood, by: 'user', locked: true}});
  await job(id, 'research');
  await ok('PATCH', `/projects/${id}`, {direction: 'd1'});
  await job(id, 'outline');
  const {script} = await job(id, 'script'), answer = answerFor('shots', `<lines>\n${JSON.stringify(script.lines)}\n</lines>`) as any;
  for (const x of answer.phrases) { x.must_match = ['타이타닉', '빛바랜 사진 느낌']; x.queries = [{source: 'commons', q: '타이타닉 빛바랜 사진 느낌'}, {source: 'commons', q: '빛바랜 사진 느낌'}]; }
  claude({tasks: {shots: [answer, answer]}});
  fs.rmSync(path.join(app.data, 'projects', id, 'scenes.json'));
  const {scenes: {scenes}} = await job(id, 'script');
  assert.deepEqual([...new Set(scenes.map((s: any) => JSON.stringify([s.must_match, s.queries.map((q: any) => q.q)])))], [JSON.stringify([['타이타닉'], ['타이타닉']])]);
});

test('9. 이용자가 말한 첫 보기를 쓸 수 없으면 AI의 다음 보기를 잠그지 않는다', async () => {
  const answer = all(), angle = answer.items.find((x) => x.item === 'angle')!;
  Object.assign(angle, {said: '장난 이야기로', options: ['ㄱ'.repeat(LIMITS.brief + 1), '두 사람의 이야기', '지금과 비교']});
  claude({tasks: {brief: [answer, answer]}});
  const brief = await briefOf(await briefed({detail: '장난 이야기로 풀어 주세요'}));
  assert.deepEqual([brief.angle.value, brief.angle.by, brief.angle.locked], ['두 사람의 이야기', 'ai', false]);
});

test('10. 말로 부탁해 바뀐 다룰 부분도 의견과 가른 뒤에 검색하고, 주제 추천의 검색어에는 개인적인 말을 넣지 않게 한다', async () => {
  const id = await briefed();
  claude({tasks: {brief: [{items: [{item: 'parts', options: ['우리 할아버지가 본 발사', '그 뒤에 생긴 규칙'], said: null}], conflicts: [], say: null}]}});
  await help(id, {task: 'brief', request: '우리 할아버지 이야기를 넣어 줘'});
  claude();
  await job(id, 'research');
  assert.equal(calls()[0]!.task, 'topic');
  assert.ok(!inputOf('search').includes('할아버지'));
  assert.match(fs.readFileSync(path.join(import.meta.dirname, '../src/ai/ideas.md'), 'utf8'), /개인적인 말[^\n]*검색어에도 넣지 않는다/);
});

test('11. 바뀐 칸만 보내므로 다른 창의 잠금이 풀리지 않고, 잠긴 줄 모르고 바꾸면 거절한다', async () => {
  const id = await briefed(), before = await briefOf(id);
  await put(id, {angle: {locked: true}});
  const {status, body} = await app.call('PATCH', `/projects/${id}/brief`, {angle: {value: before.angle.options[1], seen: false}, tone: {value: '담담하게', seen: false}});
  assert.deepEqual([status, body.error.code], [409, 'changed']);
  assert.deepEqual([(await briefOf(id)).angle, (await briefOf(id)).tone], [{...before.angle, locked: true}, before.tone], '하나라도 잠겼으면 하나도 바꾸지 않는다');
  await ok('PATCH', `/projects/${id}/brief`, {angle: {options: ['가', '나'], seen: true}});
  assert.equal((await briefOf(id)).angle.locked, true);
});

test('12. 자료를 세는 일을 기다리지 않고 추천을 돌려주고, 세는 동안 카드를 고를 수 있다', async () => {
  web({delay: 4000});
  const id = await make(), from = Date.now();
  await help(id, {task: 'ideas'});
  const took = Date.now() - from, p = await get(id);
  assert.ok(took < 4000, `${took}ms`);
  assert.deepEqual([p.view.counting.length, p.project.ideas[0].looks[0].state], [6, 'wait']);
  await ok('PATCH', `/projects/${id}`, {topic: p.project.ideas[0].topic});
  web();
  const cards = await ideas(id);
  assert.ok(cards.every((x: any) => x.looks.every((l: any) => l.state !== 'wait')) && (await get(id)).project.topic === cards[0].topic, '세고 나서도 고른 주제가 그대로다');
});

test('14. 만든 영상이 많으면 최근 것부터 여든 개를 넘긴다', async () => {
  const first = path.join(app.data, 'projects', await make('본보기')), made: string[] = [];
  for (let i = 0; i < 81; i++) { const id = `20200101-${String(i).padStart(4, '0')}`, to = path.join(app.data, 'projects', id); fs.mkdirSync(to); fs.writeFileSync(path.join(to, 'project.json'), JSON.stringify({...JSON.parse(fs.readFileSync(path.join(first, 'project.json'), 'utf8')), id, title: `옛 영상 ${i}`, topic: `옛 영상 ${i}`})); made.push(to); }
  await make('방금 만든 영상');
  await help(await make(), {task: 'ideas'});
  const sent = tag(inputOf('ideas'), 'made');
  for (const to of made) fs.rmSync(to, {recursive: true});
  assert.deepEqual([sent.length, sent.includes('방금 만든 영상'), sent.includes('옛 영상 0')], [80, true, false]);
});

test('15. 조사한 자료를 보고 다시 추천한 다룰 부분은 또 조사하라고 하지 않고, 말로 부탁한 것은 조사하라고 한다', async () => {
  const id = await briefed();
  await job(id, 'research');
  claude({tasks: {brief: [{items: [{item: 'parts', options: ['자료에서 나온 부분', '둘째 부분', '셋째 부분'], said: null}], conflicts: [], say: null}]}});
  await help(id, {task: 'brief', item: 'parts'});
  assert.ok(tag(inputOf('brief'), 'materials').length);
  assert.deepEqual([(await briefOf(id)).parts.value[0], (await get(id)).view.stale.research], ['자료에서 나온 부분', false]);
  claude();
  await help(id, {task: 'brief', request: '규칙이 생긴 과정을 더 자세히'});
  assert.equal((await get(id)).view.stale.research, true);
});

test('16. 다른 보기를 골라도 직접 적은 값은 보기에 남는다', async () => {
  const {choose} = await import('../src/brief.ts'), options = ['가', '나', '다'];
  assert.deepEqual(choose({value: '직접 적은 것', options}, '나', 8), {value: '나', options: ['직접 적은 것', '가', '나', '다']});
  assert.deepEqual(choose({value: '가', options}, '나', 8), {value: '나', options});
  assert.deepEqual(choose({value: ['가', '직접 더한 것'], options}, ['가'], 8), {value: ['가'], options: ['직접 더한 것', '가', '나', '다']});
  assert.equal(choose({value: '직접', options: [...'12345678']}, '1', 8).options.length, 8);
});

test('18. 저장하다 멈춘 표시는 복사본에 담지 않는다', async () => {
  const {id} = await ok('POST', '/projects', {topic: '복사할 영상', format: 'long'}), data = path.join(app.data, 'projects');
  // 복사하는 바로 그때 여러 파일의 저장이 시작된 때를 만든다. 자료 폴더의 자리는 처음 읽을 때 정해지므로 따로 켠다
  const code = `import fs from 'node:fs'; import path from 'node:path'; const cp = fs.promises.cp; const [id, data, files] = process.argv.slice(1);
    fs.promises.cp = async (...a) => { fs.writeFileSync(path.join(data, id, 'saving.json'), '{"project.json": null}'); return cp(...a); };
    const {copyProject} = await import(files); console.log((await copyProject(id)).id);`;
  const {stdout} = await promisify(execFile)(process.execPath, ['--input-type=module', '-e', code, id, data, pathToFileURL(path.join(import.meta.dirname, '../src/server/files.ts')).href], {env: {...process.env, DATA_DIR: app.data, ENV_FILE: path.join(dir, '.env')}}), copy = stdout.trim().split('\n').at(-1)!;
  assert.deepEqual([fs.existsSync(path.join(data, copy, 'project.json')), fs.existsSync(path.join(data, copy, 'saving.json')), (await get(copy)).project.topic], [true, false, '복사할 영상']);
});

test('19. 자료의 양은 자료처가 알려 준 전체 개수로 어림하고, 필요한 장면 수로 가른다', async () => {
  web({total: {commons: 157, nasa: 40, pixabay: 500}});
  claude({tasks: {ideas: [{ideas: NAMES.slice(0, 6).map((t) => ({...card(t), search: {commons: t, nasa: 'Gemini', pixabay: 'bread'}}))}]}});
  const id = await make(), asked = () => fs.readFileSync(path.join(dir, 'web.txt'), 'utf8').split('\n').filter((l) => /w\/api\.php|search$|pixabay\.com\/api/.test(l)).length, from = asked();
  await help(id, {task: 'ideas'});
  const looks = (await ideas(id))[0].looks;
  // 위키미디어는 6개 가운데 5개를 쓸 수 있다: 157 × 5/6
  assert.deepEqual(looks.map((l: any) => [l.source, l.found, l.total]), [['commons', 5, 131], ['nasa', 6, 40], ['pixabay', 6, 500]]);
  assert.equal(asked() - from, 9, '위키미디어 여섯 번, 같은 검색어는 한 번, Pixabay는 사진과 영상');
  const {supplyOf} = await import('../src/brief.ts'), of = (commons: number | null, pixabay: number | null = 0) => supplyOf([{source: 'commons', q: 'a', found: commons, total: commons, state: commons === null ? 'busy' : 'ok'}, {source: 'pixabay', q: 'a', found: pixabay, total: pixabay, state: 'ok'}], 20);
  assert.deepEqual([of(100), of(99), of(30), of(29), of(null)].map((x) => x.supply), ['many', 'some', 'some', 'few', 'unknown']);
  assert.deepEqual(of(0, 500), {supply: 'some', found: 40}, '흔한 장면만 많으면 많음이 아니다');
});

test('19. 자료처의 답에서 전체 개수를 읽고, 옛 모양으로 보관한 것은 읽지 않는다', async () => {
  const {searchCommons} = await import('../src/server/connect/commons.ts'), {searchNasa} = await import('../src/server/connect/nasa.ts'), open = network.open, asked: URL[] = [];
  network.open = async (url) => { asked.push(url); return {status: 200, location: null, type: 'application/json', bytes: Buffer.from(JSON.stringify(url.hostname.includes('nasa') ? {collection: {metadata: {total_hits: 0}, items: []}} : {query: {searchinfo: {totalhits: 0}}}))}; };
  try {
    assert.deepEqual([await searchCommons('없는 것', {page: 1, kind: 'any'}), await searchNasa('none', {page: 1, kind: 'any'})], [{items: [], total: 0}, {items: [], total: 0}]);
    assert.equal(asked[0]!.searchParams.get('gsrinfo'), 'totalhits');
  } finally { network.open = open; }
  assert.match(fs.readFileSync(path.join(import.meta.dirname, '../src/server/connect/found.ts'), 'utf8'), /cached\(`2 \$\{source\}/);
});

test('20. "관심 없음"의 빈자리는 남은 여분으로 채우고, 여분이 없으면 빼기만 한다. AI는 부르지 않는다', async () => {
  claude({tasks: {ideas: [{ideas: NAMES.slice(0, 7).map(card)}]}});
  const id = await make();
  await help(id, {task: 'ideas'});
  const names = async () => (await ideas(id)).map((x: any) => x.topic), hide = (topic: string, hidden = true) => ok('PATCH', `/projects/${id}/ideas`, {topic, hidden});
  assert.deepEqual(await names(), NAMES.slice(0, 6));
  await hide(NAMES[1]!);
  assert.deepEqual(await names(), [NAMES[0], NAMES[6], ...NAMES.slice(2, 6)], '뺀 자리에 들어온다');
  assert.equal((await ideas(id))[1].looks[0].state, 'ok', '들어온 카드의 자료도 센다');
  await hide(NAMES[2]!);
  assert.equal((await names()).length, 5);
  await hide(NAMES[2]!, false);
  assert.ok((await names()).includes(NAMES[2]));
  assert.equal(calls().length, 1);
});
