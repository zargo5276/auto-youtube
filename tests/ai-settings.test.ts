import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import {after, before, beforeEach, test} from 'node:test';
import {setTimeout as wait} from 'node:timers/promises';
import {FIRST_AI, FREE_AI} from '../src/models.ts';
import {fakeAi, KEYS} from './fake-ai.ts';
import {forgetIdeas, removeFolder, startApp, tempFolder} from './start-app.ts';

/** 설정에서 키를 넣고 AI를 고르는 길과, 돈이 나가기 전의 확인. 회사는 가짜 서버다 */
const dir = tempFolder(), fake = await fakeAi();
let app: Awaited<ReturnType<typeof startApp>>;
const claudeCalls = () => (fs.existsSync(path.join(dir, 'calls.jsonl')) ? fs.readFileSync(path.join(dir, 'calls.jsonl'), 'utf8').split('\n').filter((l) => l.includes('--json-schema')).length : 0);
const env = () => fs.readFileSync(path.join(dir, '.env'), 'utf8');
const ok = async (method: string, at: string, body?: unknown, headers?: Record<string, string>) => { const r = await app.call(method, at, body, headers); assert.ok(r.status < 300, `${method} ${at} ${r.status} ${JSON.stringify(r.body.error)}`); return r.body; };
const make = async (topic = '') => { forgetIdeas(app.data); return (await ok('POST', '/projects', {topic, format: 'long'})).id as string; };
const settings = async () => (await ok('GET', '/settings')).settings;
const choose = (main: object, light = main, agreed = true) => app.call('PUT', '/settings/ai', {main, light, agreed});
const key = (name: string, value: string) => app.call('PUT', '/settings/keys', {name, key: value});
const sol = {maker: 'openai', model: 'gpt-6.2-sol'}, luna = {maker: 'openai', model: 'gpt-6-luna'};

before(async () => {
  fs.writeFileSync(path.join(dir, 'fake.json'), JSON.stringify({auto: true}));
  fs.writeFileSync(path.join(dir, 'ai.json'), JSON.stringify(fake.hosts));
  fs.writeFileSync(path.join(dir, '.env'), '# 내 메모\nPIXABAY_API_KEY=FAKE-KEY-0000000001\nOTHER=그대로\n');
  app = await startApp(dir, 24431);
});
beforeEach(() => { fake.got.length = 0; fake.plan.length = 0; fs.rmSync(path.join(dir, 'calls.jsonl'), {force: true}); });
after(async () => { await app.kill(); await fake.close(); removeFolder(dir); });

test('키는 0원으로 확인한 뒤 저장하고, 끝 네 글자만 돌려준다', async () => {
  const doors = {gemini: '/gemini/v1beta/models', gemini_paid: '/gemini/v1beta/models', openai: '/openai/v1/models', anthropic: '/anthropic/v1/models', tavily: '/tavily/usage'} as const;
  for (const [name, door] of Object.entries(doors)) {
    fake.got.length = 0;
    const {status, body} = await key(name, KEYS[name as keyof typeof KEYS]);
    assert.deepEqual([status, body.verified, fake.got.map((g) => `${g.method} ${g.path}`)], [200, true, [`GET ${door}`]], name);
    if (name === 'openai') assert.deepEqual(body.models, ['gpt-6.2-sol', 'other-model'], '글을 쓰지 않는 모델은 뺀다');
  }
  const {ai} = await ok('GET', '/settings'), all = JSON.stringify([ai, await ok('GET', '/home'), await ok('GET', '/usage')]);
  assert.deepEqual([ai.keys.gemini, ai.keys.openai, ai.keys.custom], [{tail: 'AAA1'}, {tail: 'CCC3'}, null]);
  for (const k of Object.values(KEYS)) assert.ok(!all.includes(k));
  assert.ok(env().startsWith('# 내 메모\nPIXABAY_API_KEY=FAKE-KEY-0000000001\nOTHER=그대로\n'));
});

test('틀린 키, 줄바꿈이 든 키, 연결되지 않은 키는 저장하지 않고 앞의 키를 지킨다', async () => {
  const before = env(), wrong = 'sk-wrong-key-0000-ZZZZ';
  const bad = await key('openai', wrong);
  assert.deepEqual([bad.status, bad.body.error.code], [400, 'bad_input']);
  assert.match(bad.body.error.next, /저장하지 않았습니다/);
  assert.ok(!JSON.stringify(bad.body).includes(wrong));
  fake.got.length = 0;
  for (const text of ['sk-good-0000\nPIXABAY_API_KEY=x', 'sk "a" 000000', '한글키한글키한글키', 'short']) { const r = await key('openai', text); assert.equal(r.status, 400); assert.ok(!JSON.stringify(r.body).includes('sk-good')); }
  assert.equal((await key('custom', KEYS.custom)).status, 400, '직접 입력은 주소와 함께만 받는다');
  assert.equal(fake.got.length, 0);
  assert.equal(env(), before);
  assert.deepEqual((await ok('POST', '/settings/keys/openai/check')).verified, true);
});

test('고르기: 키가 없거나 무료의 안내를 읽지 않았으면 거절하고, 앞의 설정을 지킨다', async () => {
  await ok('DELETE', '/settings/keys/anthropic');
  for (const [main, light, agreed, says] of [[{maker: 'anthropic', model: 'claude-opus-5-6'}, sol, true, /API 키가 없습니다/], [{maker: 'custom', model: 'x'}, sol, true, /주소가 없습니다/], [FREE_AI.main, FREE_AI.light, false, /안내를 확인하지/]] as const) {
    const {status, body} = await choose(main, light, agreed);
    assert.equal(status, 409, JSON.stringify(body));
    assert.match(body.error.message, says);
  }
  assert.deepEqual((await settings()).ai, FIRST_AI);
  assert.equal((await app.call('PATCH', '/settings', {ai: {...FIRST_AI, main: sol}})).status, 400, '다른 길로는 바꾸지 못한다');
  await ok('DELETE', '/settings/keys/tavily');
  assert.match((await choose(sol)).body.error.message, /Tavily/);
  assert.equal((await choose(FIRST_AI.main, luna)).status, 200, '짧은 일만 바꾸면 검색 키는 필요 없다');
  await ok('PUT', '/settings/keys', {name: 'tavily', key: KEYS.tavily});
  assert.equal((await choose(FIRST_AI.main)).status, 200);
});

test('무료로 쓰기: 추천을 묻지 않고 시작하고, 사용량에 0원으로 남는다', async () => {
  assert.equal((await choose(FREE_AI.main, FREE_AI.light)).status, 200);
  const id = await make();
  await ok('POST', `/projects/${id}/help`, {task: 'ideas'});
  assert.deepEqual([claudeCalls(), fake.got.filter((g) => g.path.startsWith('/gemini')).map((g) => g.body.model)], [0, ['gemini-4-hydrogen']]);
  const {usage} = await ok('GET', `/projects/${id}`);
  assert.deepEqual([usage.usd, usage.unknown, usage.claude.calls, usage.others[0].maker, usage.others[0].calls], [0, 0, 0, 'gemini', 1]);
});

test('유료: 누를 때마다 금액을 묻고, 확인한 번호는 그 요청 하나에만 쓴다', async () => {
  assert.equal((await choose(sol)).status, 200);
  const id = await make('우주에 몰래 가져간 샌드위치'), other = await make('등대지기의 저녁'), ask = (p: string, pay?: string, json: object = {task: 'ideas'}) => app.call('POST', `/projects/${p}/help`, json, pay ? {'x-pay': pay} : {});
  const first = await ask(id);
  assert.deepEqual([first.status, first.body.error.code, first.body.error.quote.items], [402, 'pay', [{name: 'GPT-6.2 Sol', calls: 1, usd: 0.018}]]);
  assert.equal(fake.got.length, 0, '확인 전에는 아무것도 보내지 않는다');
  const pay = first.body.error.quote.id;
  assert.equal((await ask(other, pay)).status, 402, '다른 영상의 확인으로는 시작하지 못한다');
  assert.equal((await ask(id, pay)).status, 402, '한 번 쓴 번호는 다시 쓰지 못한다');
  assert.equal((await ask(id, 'made-up')).status, 402);
  const again = (await ask(id)).body.error.quote.id;
  assert.equal((await choose(luna)).status, 200);
  assert.equal((await ask(id, again)).status, 402, '확인한 뒤에 모델을 바꾸면 다시 묻는다');
  assert.equal(fake.got.length, 0);
  assert.equal((await choose(sol)).status, 200);
  const last = (await ask(id)).body.error.quote.id;
  assert.equal((await ask(id, last)).status, 200);
  assert.equal(fake.got.filter((g) => g.path.startsWith('/openai')).length, 1);
  const {usage} = await ok('GET', `/projects/${id}`), {videos} = await ok('GET', '/home');
  assert.ok(Math.abs(usage.usd - 0.00562) < 1e-9, String(usage.usd));
  assert.deepEqual(videos.find((v: any) => v.id === id).spent, {usd: usage.usd, unknown: 0});
  assert.equal((await ok('GET', '/usage')).usd, usage.usd, '구독의 어림 금액은 넣지 않는다');
});

test('오래 걸리는 일은 한 번의 확인으로 끝까지 하고, 확인하지 않으면 시작하지 않는다', async () => {
  const id = await make('우주에 몰래 가져간 샌드위치'), start = (pay?: string) => app.call('POST', `/projects/${id}/job`, {kind: 'research'}, pay ? {'x-pay': pay} : {});
  const asked = await start();
  assert.equal(asked.status, 402);
  assert.ok(asked.body.error.quote.items[0].calls >= 3 && asked.body.error.quote.usd > 0.1);
  assert.equal((await ok('GET', `/projects/${id}`)).job, null, '일이 생기지 않는다');
  await ok('POST', `/projects/${id}/job`, {kind: 'research'}, {'x-pay': asked.body.error.quote.id});
  for (let p = await ok('GET', `/projects/${id}`); ; p = await ok('GET', `/projects/${id}`)) {
    if (p.job.state === 'running') { await wait(100); continue; }
    assert.notEqual(p.job.error?.code, 'pay', '도중에 다시 막히지 않는다');
    break;
  }
  assert.ok(fake.got.some((g) => g.path === '/tavily/search') && fake.got.some((g) => g.path.startsWith('/openai')));
  assert.equal(claudeCalls(), 0);
  // 조사하기 전에 넣은 글은 AI를 부르지 않으므로 묻지 않는다
  assert.equal((await app.call('POST', `/projects/${await make('등대')}/sources`, {text: '직접 적은 글입니다. '.repeat(5)})).status, 200);
});

test('하루 한도에 걸리면 멈춘 까닭과 다시 되는 때가 남고, 다른 AI를 부르지 않는다', async () => {
  assert.equal((await choose(FREE_AI.main, FREE_AI.light)).status, 200);
  const id = await make('우주에 몰래 가져간 샌드위치');
  fake.plan.push('day');
  const {status, body} = await app.call('POST', `/projects/${id}/help`, {task: 'ideas'});
  assert.deepEqual([status, body.error.code], [429, 'ai_limit']);
  fake.plan.push('day', 'day', 'day');
  await ok('POST', `/projects/${id}/job`, {kind: 'research'});
  let p; do { await wait(100); p = await ok('GET', `/projects/${id}`); } while (p.job.state === 'running');
  assert.deepEqual([p.job.state, p.job.error.code, claudeCalls()], ['limited', 'ai_limit', 0]);
  assert.ok(Date.parse(p.job.resets_at) > Date.now());
});

test('직접 입력: 안쪽 주소를 거절하고, 다른 곳으로 바꾸면 앞의 키를 보내지 않는다', async () => {
  const put = (url: string, value: string | null = null, price: object | null = {input: 0, output: 0}) => app.call('PUT', '/settings/custom', {url, model: 'some/model:free', key: value, price});
  for (const url of ['http://192.168.0.1/v1', 'https://169.254.169.254/v1', 'http://example.com/v1', 'https://a:b@example.com/v1']) { const r = await put(url, KEYS.custom); assert.equal(r.status, 400, url); assert.ok(!JSON.stringify(r.body).includes(KEYS.custom)); }
  assert.equal(fake.got.length, 0);
  assert.equal((await put(`${fake.url}/moved/v1`)).status >= 400, true, '다른 주소로 넘기는 곳은 받지 않는다');
  assert.equal((await put(`${fake.url}/custom/v1`, KEYS.custom)).status, 200);
  assert.deepEqual((await ok('GET', '/settings')).ai.keys.custom, {tail: 'EEE5'});
  fake.got.length = 0;
  // 포트가 달라도 다른 곳이다
  const second = await fakeAi();
  assert.equal((await put(`${second.url}/nolist/v1`)).body.verified, false);
  assert.ok(second.got.length === 1 && !JSON.stringify(second.got[0]!.headers).includes(KEYS.custom));
  assert.equal((await ok('GET', '/settings')).ai.keys.custom, null);
  await second.close();
  assert.equal((await put(`${fake.url}/custom/v1`, KEYS.custom)).status, 200);
  const own = {maker: 'custom', model: 'some/model:free'};
  assert.equal((await choose(own)).status, 200);
  assert.equal((await app.call('POST', `/projects/${await make()}/help`, {task: 'ideas'})).status, 200, '값을 0으로 적은 곳은 묻지 않는다');
  assert.equal((await app.call('DELETE', '/settings/keys/custom')).status, 409, '쓰고 있는 주소는 지우지 못한다');
  await put(`${fake.url}/custom/v1`, null, null);
  const {status, body} = await app.call('POST', `/projects/${await make()}/help`, {task: 'ideas'});
  assert.deepEqual([status, body.error.quote.usd, body.error.quote.items[0].usd], [402, null, null], '값을 비우면 모른다고 알린다');
});

test('쓰던 키를 지워도 AI를 저절로 바꾸지 않고, 시작할 때 까닭을 알린다', async () => {
  assert.equal((await choose(FREE_AI.main, FREE_AI.light)).status, 200);
  await ok('DELETE', '/settings/keys/gemini');
  assert.equal((await settings()).ai.main.maker, 'gemini');
  const {status, body} = await app.call('POST', `/projects/${await make()}/help`, {task: 'ideas'});
  assert.deepEqual([status, body.error.message, claudeCalls()], [409, 'Gemini 무료 API 키가 없습니다', 0]);
  assert.equal((await choose(FIRST_AI.main)).status, 200);
});

test('한 칸만 보낸 설정은 그 칸만 바뀌고, 고친 칸만 보내는 양식은 어디에도 기본값을 채우지 않는다', async () => {
  await ok('PATCH', '/settings', {interests: ['우주', '역사']});
  await ok('PATCH', '/settings', {readings: [{from: 'NASA', to: '나사'}]});
  const {interests, readings} = await settings();
  assert.deepEqual([interests, readings], [['우주', '역사'], [{from: 'NASA', to: '나사'}]]);
  await ok('PATCH', '/settings', {interests: [], readings: []});
  assert.deepEqual((await settings()).interests, [], '일부러 비운 것은 비운다');
  // 있어도 되고 없어도 되는 칸 안에 기본값이 있으면, 보내지 않은 칸이 기본값으로 온다
  const all = await import('../src/schema.ts'), traps: string[] = [], seen = new Set<unknown>();
  const walk = (node: any, at: string) => {
    const d = node?.def;
    if (!d || seen.has(node)) return;
    seen.add(node);
    if (d.type === 'optional') for (let x = d.innerType; x; x = x.def.innerType) if (x.def.type === 'default') traps.push(at);
    for (const x of [d.innerType, d.element, d.valueType, d.in, d.out, d.left, d.right, ...(d.options ?? []), ...(Array.isArray(d.items) ? d.items : [])]) walk(x, at);
    for (const [k, x] of Object.entries(d.shape ?? {})) walk(x, `${at}.${k}`);
  };
  const inApp = {asks: all.Asks.pick({sources: true, reference_ok: true}).partial(), sound: all.SoundPatch, edit: all.Edit.pick({template: true, base: true}).partial()};
  for (const [name, form] of Object.entries({...all, ...inApp})) walk(form, name);
  assert.ok(seen.size > 300, `${seen.size}`);
  assert.deepEqual(traps, []);
});

test('직접 입력: 확인하는 사이 키를 지우거나 바꾸면 앞의 키를 되살리지 않는다', async () => {
  const put = (key: string | null) => app.call('PUT', '/settings/custom', {url: `${fake.url}/slow/v1`, model: 'some/model:free', key, price: null});
  assert.equal((await put(KEYS.custom)).status, 200);
  const going = put(null);
  await wait(200);
  await ok('DELETE', '/settings/keys/custom');
  const {status, body} = await going;
  assert.deepEqual([status, body.error?.code], [409, 'changed']);
  assert.deepEqual([(await ok('GET', '/settings')).ai.keys.custom, (await settings()).ai.custom], [null, null]);
});

/* ───────── 주제 추천 ───────── */

test('다른 영상에서 최근에 보여 준 주제를 AI에 알리고, 그래도 온 것은 뺀다', async () => {
  const card = (topic: string, commons: string) => ({topic, question: '왜 그랬을까?', shows: '기록 사진', search: {commons, nasa: null, pixabay: null}});
  const say = (...cards: object[]) => fs.writeFileSync(path.join(dir, 'fake.json'), JSON.stringify({auto: true, tasks: {ideas: [{ideas: cards}, {ideas: cards}]}}));
  const shown = async (id: string) => (await ok('GET', `/projects/${id}`)).project.ideas.filter((x: any) => !x.hidden && !x.spare).map((x: any) => x.topic);
  const one = await make();
  say(card('등대 렌즈를 계단처럼 깎은 까닭', 'Fresnel lens'), card('치즈 장인은 왜 치즈를 두드릴까', 'cheese hammer'));
  await ok('POST', `/projects/${one}/help`, {task: 'ideas'});
  assert.equal((await shown(one)).length, 2);
  const {id: two} = await ok('POST', '/projects', {topic: '', format: 'long'});
  fs.rmSync(path.join(dir, 'calls.jsonl'));
  // 앞은 거의 같은 글, 가운데는 글이 다르지만 같은 소재, 뒤만 새 것이다
  say(card('등대 렌즈를 계단처럼 깎은 까닭은', 'lighthouse lens'), card('망치 소리로 숙성을 듣는 사람', 'Cheese Hammer'), card('우표에 톱니가 생긴 날', 'stamp perforation'));
  await ok('POST', `/projects/${two}/help`, {task: 'ideas'});
  assert.deepEqual(await shown(two), ['우표에 톱니가 생긴 날']);
  const sent = fs.readFileSync(path.join(dir, 'calls.jsonl'), 'utf8');
  assert.ok(sent.includes('등대 렌즈를 계단처럼 깎은 까닭') && sent.includes('치즈 장인은 왜 치즈를 두드릴까'));
  // 새 것이 하나도 없으면 빈손으로 두지 않는다
  const {id: three} = await ok('POST', '/projects', {topic: '', format: 'long'});
  fs.rmSync(path.join(dir, 'calls.jsonl'));
  say(card('우표에 톱니가 생긴 날', 'stamp perforation'));
  await ok('POST', `/projects/${three}/help`, {task: 'ideas'});
  assert.deepEqual(await shown(three), ['우표에 톱니가 생긴 날']);
});
test('피하는 주제는 최근 60개까지다', async () => {
  const root = path.join(app.data, 'projects'), id = await make(), base = JSON.parse(fs.readFileSync(path.join(root, id, 'project.json'), 'utf8')), made: string[] = [];
  for (let i = 0; i < 9; i++) {
    const name = `2020010${i + 1}-zzzz`, to = path.join(root, name);
    fs.mkdirSync(to);
    made.push(to);
    fs.writeFileSync(path.join(to, 'project.json'), JSON.stringify({...base, id: name, updated: `2020-01-0${i + 1}T00:00:00.000Z`, ideas: Array.from({length: 8}, (_, n) => ({topic: `옛 이야기 ${i}번 묶음 ${n}번째`, question: '?', shows: '?', from: '여러 분야', hidden: false, spare: false, thumb: null, looks: []}))}));
  }
  fs.writeFileSync(path.join(dir, 'fake.json'), JSON.stringify({auto: true}));
  fs.rmSync(path.join(dir, 'calls.jsonl'), {force: true});
  await ok('POST', `/projects/${id}/help`, {task: 'ideas'});
  const sent = fs.readFileSync(path.join(dir, 'calls.jsonl'), 'utf8'), seen = new Set([...sent.matchAll(/옛 이야기 (\d)번 묶음 \d번째/g)].map((m) => m[0]));
  for (const to of made) fs.rmSync(to, {recursive: true});
  assert.equal(seen.size, 60);
  assert.ok(!seen.has('옛 이야기 0번 묶음 0번째') && seen.has('옛 이야기 8번 묶음 7번째'), '오래된 것부터 뺀다');
});
