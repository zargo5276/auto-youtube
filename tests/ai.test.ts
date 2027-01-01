import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import {after, beforeEach, test} from 'node:test';
import {z} from 'zod';
import {TASKS, type Task} from '../src/ai/forms.ts';
import {message} from '../src/ai/message.ts';
import {fakeAi, KEYS, type Act} from './fake-ai.ts';
import {tempFolder} from './start-app.ts';

/** 글 AI를 바꿔 끼우는 일 (docs/30 6장). 회사는 모두 가짜 서버다. 진짜 키와 바깥 요청은 쓰지 않는다 */
const dir = tempFolder();
Object.assign(process.env, {
  DATA_DIR: path.join(dir, 'data'), ENV_FILE: path.join(dir, '.env'), CLAUDE_BIN: path.join(import.meta.dirname, 'fake-claude.ts'), TEMP: dir,
  // 부품이 환경 변수를 따라 다른 주소나 계정으로 가면 안 된다
  OPENAI_API_KEY: 'env-key', OPENAI_BASE_URL: 'http://127.0.0.1:1', OPENAI_ORG_ID: 'env-org', ANTHROPIC_API_KEY: 'env-key', ANTHROPIC_AUTH_TOKEN: 'env-token', ANTHROPIC_BASE_URL: 'http://127.0.0.1:1',
  GEMINI_API_KEY: 'env-key', GOOGLE_API_KEY: 'env-key', GOOGLE_GENAI_USE_VERTEXAI: 'true', GOOGLE_GEMINI_BASE_URL: 'http://127.0.0.1:1',
});
const {ask, inRun} = await import('../src/server/connect/ask.ts');
const {hosts} = await import('../src/server/connect/reply.ts');
const {pause} = await import('../src/server/connect/found.ts');
const {schemaFor} = await import('../src/server/connect/schema.ts');
const {checkAddress, guardedFetch, local, names} = await import('../src/server/connect/custom.ts');
const {saveKey, tailOf} = await import('../src/server/connect/keys.ts');
const {readSettings, writeSettings, savePixabayKey, pixabayKey} = await import('../src/server/files.ts');
const {monthOf, usageOf} = await import('../src/server/usage.ts');
const {costOf, EPISODE, FIRST_AI, FREE_AI, usdOf, usdText} = await import('../src/models.ts');
type Maker = 'gemini' | 'gemini_paid' | 'openai' | 'anthropic' | 'custom';

const fake = await fakeAi(), USAGE = path.join(dir, 'data/usage.jsonl'), project = '20261231-abcd', waits: number[] = [], said: string[] = [];
Object.assign(hosts, fake.hosts);
pause.wait = async (ms) => { waits.push(ms); };
for (const name of ['log', 'error', 'warn'] as const) { const real = console[name].bind(console); console[name] = (...a: unknown[]) => { said.push(a.map((x) => (x instanceof Error ? `${x.stack}` : String(x))).join(' ')); if (process.env.LOUD) real(...a); }; }
const MODEL: Record<Maker, string> = {gemini: 'gemini-helium', gemini_paid: 'gemini-helium', openai: 'gpt-6.2-sol', anthropic: 'claude-opus-5-6', custom: 'some/model:free'};
const good = {description: '설명', title_fix: null, title_reason: null};
const use = (maker: Maker) => { const c = {maker, model: MODEL[maker]}; return {ai: {main: c, light: c, custom: {url: `${fake.url}/custom/v1`, model: MODEL.custom, price: {input: 1, output: 2}}}, paid: [c]}; };
const first = readSettings();
/** 직접 입력은 지금 설정에 있는 곳과 같을 때만 나간다 */
const run = <T extends Task>(maker: Maker, task: T, input: Parameters<typeof ask<T>>[1] = '글', options: object = {}) => { if (maker === 'custom') writeSettings({...first, ai: {...first.ai, custom: use('custom').ai.custom}}); return inRun(use(maker), () => ask(task, input, {project, ...options})); };
const lines = () => (fs.existsSync(USAGE) ? fs.readFileSync(USAGE, 'utf8').trim().split('\n').map((l) => JSON.parse(l)) : []);
const does = (...acts: Act[]) => { fake.plan.splice(0, Infinity, ...acts); };
const EACH: Maker[] = ['gemini', 'gemini_paid', 'openai', 'anthropic', 'custom'];

for (const [name, key] of Object.entries(KEYS)) saveKey(name as keyof typeof KEYS, key);
beforeEach(() => { fs.rmSync(USAGE, {force: true}); fs.rmSync(path.join(dir, 'data/cache'), {recursive: true, force: true}); writeSettings(first); fake.state.searches.length = 0; fake.got.length = waits.length = said.length = 0; does(); fake.state.tavily = 200; local.allowed = true; });
after(async () => { await fake.close(); fs.rmSync(dir, {recursive: true, force: true, maxRetries: 5}); });

/* ───────── 회사마다 ───────── */

for (const maker of EACH) {
  test(`${maker}: 정상 답을 받고, 실제 토큰과 금액을 남긴다`, async () => {
    does({json: good});
    assert.deepEqual(await run(maker, 'publish', '받은 글'), good);
    const [got] = fake.got, sent = JSON.stringify(got!.body);
    assert.equal(fake.got.length, 1);
    assert.ok(sent.includes('받은 글') && sent.includes('material_policy') && sent.includes(MODEL[maker]), '글과 지침을 함께 보낸다');
    assert.ok(Object.values(got!.headers).join().includes(KEYS[maker]) && !sent.includes(KEYS[maker]) && !got!.path.includes(KEYS[maker]), '키는 머리글에만 있다');
    assert.ok(!JSON.stringify(got!.headers).includes('env-'), '환경 변수의 키와 계정은 쓰지 않는다');
    const price = {gemini: 0, gemini_paid: (1000 * 1.5 + 400 * 7.5) / 1e6, openai: (800 * 2 + 400 * 10 + 200 * 0.1) / 1e6, anthropic: (800 * 4 + 400 * 20 + 200 * 0.2) / 1e6, custom: (1000 * 1 + 400 * 2) / 1e6}[maker];
    const [line] = lines();
    assert.deepEqual([line.tool, line.ok, line.role, line.models], [maker, true, '기획', {[MODEL[maker]]: {input: 800, output: 400, cache_read: 200, cache_write: 0}}]);
    assert.ok(Math.abs(line.est_usd - price) < 1e-9, `${line.est_usd} ${price}`);
  });

  test(`${maker}: 양식이 틀리면 한 번만 다시 부르고, 또 틀리면 알린다`, async () => {
    does({json: {틀린: 1}}, {json: good});
    assert.deepEqual(await run(maker, 'publish'), good);
    does({text: '죄송하지만'}, {json: {description: 3}}, {json: good});
    await assert.rejects(run(maker, 'publish'), {code: 'broken', message: /올바른 답을 받지 못했습니다/});
    assert.equal(fake.got.length, 4);
    assert.equal(lines().length, 4, '돈이 나간 호출은 틀린 답도 모두 남긴다');
  });

  test(`${maker}: 거절과 잘린 답은 다시 부르지 않고, 쓴 토큰은 남긴다`, async () => {
    does('refuse');
    await assert.rejects(run(maker, 'publish'), {code: 'broken', message: /답하지 않겠다고/});
    does('cut');
    await assert.rejects(run(maker, 'publish'), {code: 'broken', message: /중간에 잘렸습니다/});
    assert.equal(fake.got.length, 2);
    assert.deepEqual(lines().map((l) => l.models?.[MODEL[maker]]?.output), maker === 'gemini' || maker === 'gemini_paid' ? [400] : [400, 400]);
  });

  test(`${maker}: 분당 한도는 알려 준 만큼 쉬었다 잇고, 풀리지 않으면 멈춘다`, async () => {
    does('minute', {json: good});
    assert.deepEqual(await run(maker, 'publish'), good);
    assert.deepEqual(waits, [8000]);
    does('minute', 'minute', 'minute', 'minute');
    await assert.rejects(run(maker, 'publish'), {code: 'ai_limit', message: /1분 사용 한도/});
    assert.equal(lines().length, 1, '받지 않은 요청은 쓴 것으로 세지 않는다');
  });

  test(`${maker}: 하루 한도는 기다리거나 다른 AI로 넘기지 않고, 다시 되는 때를 알린다`, async () => {
    does('day', {json: good});
    const e: any = await run(maker, 'publish').catch((x) => x);
    assert.deepEqual([e.code, waits.length, fake.got.length], ['ai_limit', 0, 1]);
    assert.match(e.message, /오늘 사용 한도/);
    assert.match(e.next, /저절로 바꾸지 않습니다/);
    const hours = (Date.parse(e.resetsAt) - Date.now()) / 3600_000;
    assert.ok(hours > 0 && hours <= 25, e.resetsAt);
    if (maker === 'gemini') assert.equal(new Date(e.resetsAt).toLocaleTimeString('en-US', {timeZone: 'America/Los_Angeles', hour12: false, hour: '2-digit', minute: '2-digit'}).replace('24:', '00:'), '00:00');
  });

  test(`${maker}: 키, 잔액, 없는 모델, 받지 않는 요청을 나눠 알린다. 다시 부르지 않는다`, async () => {
    for (const [act, code, says] of [['key', 'not_ready', /API 키가 올바르지/], ['money', 'not_ready', /잔액이 부족/], ['model', 'not_ready', /찾을 수 없습니다/], ['request', 'broken', /요청을 받지 않았습니다/]] as const) {
      fake.got.length = 0;
      does(act, {json: good});
      const e: any = await run(maker, 'publish').catch((x) => x);
      assert.deepEqual([e.code, fake.got.length], [code, 1], act);
      assert.match(e.message, says);
      assert.ok(e.next.length > 10);
    }
    assert.equal(lines().length, 0);
  });

  test(`${maker}: 끊기거나 고장이면 한 번만 다시 부르고, 멈추면 바로 끝난다`, async () => {
    does('drop', {json: good});
    assert.deepEqual(await run(maker, 'publish'), good);
    does('busy', 'busy');
    await assert.rejects(run(maker, 'publish'), {code: 'broken', message: /문제가 생겨/});
    does('drop', 'drop');
    await assert.rejects(run(maker, 'publish'), {code: 'broken', message: /연결하지 못했습니다/});
    assert.equal(fake.got.length, 6);
    does('hang');
    const stop = new AbortController(), going = run(maker, 'publish', '글', {signal: stop.signal}), started = Date.now();
    setTimeout(() => stop.abort(), 300);
    await assert.rejects(going, {name: 'AbortError'});
    assert.ok(Date.now() - started < 3000);
    assert.equal(lines().filter((l) => !l.ok).length, 6, '중간에 끊긴 호출은 집계되지 않은 호출로 남긴다');
  });
}

test('키는 오류, 기록, 사용량 어디에도 나오지 않는다', async () => {
  const seen: string[] = [];
  for (const maker of EACH) for (const act of ['key', 'day', 'money', 'request', 'busy', 'refuse'] as const) {
    does(act, act);
    const e: any = await run(maker, 'publish').catch((x) => x);
    seen.push(JSON.stringify(e.body), String(e.stack));
  }
  fake.state.tavily = 432;
  const e: any = await run('gemini', 'search', '글', {queries: ['가']}).catch((x) => x);
  seen.push(JSON.stringify(e.body), String(e.stack), ...said, fs.existsSync(USAGE) ? fs.readFileSync(USAGE, 'utf8') : '');
  assert.ok(said.length > 5, '무엇이 안 됐는지는 기록한다');
  for (const key of Object.values(KEYS)) assert.ok(!seen.some((t) => t.includes(key)), key);
});

test('확인하지 않은 유료 요청은 어떤 길로 와도 나가지 않는다', async () => {
  const free = use('gemini');
  for (const maker of ['gemini_paid', 'openai', 'anthropic', 'custom'] as const) {
    await assert.rejects(inRun({...use(maker), paid: []}, () => ask('publish', '글', {project})), {code: 'pay'});
    // 다른 모델만 확인한 경우
    await assert.rejects(inRun({...use(maker), paid: free.paid}, () => ask('publish', '글', {project})), {code: 'pay'});
  }
  const settings = readSettings();
  writeSettings({...settings, ai: use('openai').ai});
  await assert.rejects(ask('publish', '글', {project}), {code: 'pay'}, '확인 창을 거치지 않은 호출');
  writeSettings(settings);
  assert.equal(fake.got.length, 0);
  does({json: good});
  await inRun({...free, paid: []}, () => ask('publish', '글', {project}));
  assert.equal(fake.got.length, 1, '무료는 묻지 않는다');
});

test('시작한 뒤 설정을 바꿔도 확인받은 AI로 끝낸다', async () => {
  does({json: good}, {json: good});
  const settings = readSettings();
  await inRun(use('gemini'), async () => {
    await ask('publish', '글', {project});
    writeSettings({...settings, ai: use('openai').ai});
    await ask('publish', '글', {project});
  });
  writeSettings(settings);
  assert.deepEqual(fake.got.map((g) => g.path.split('/')[1]), ['gemini', 'gemini']);
});

test('도는 사이 직접 입력 주소를 다른 곳으로 바꾸면, 새 키도 글도 앞의 주소로 보내지 않고 멈춘다', async () => {
  const other = 'other-place-key-GGG7', keep = pause.wait, {custom} = use('custom').ai;
  for (const next of [{...custom, url: 'https://other.example.com/v1'}, null]) {
    fake.got.length = 0;
    does('minute', {json: good});
    // 쉬는 사이에 바꾼다
    pause.wait = async () => { writeSettings({...first, ai: {...first.ai, custom: next}}); saveKey('custom', other); };
    const e: any = await run('custom', 'publish').catch((x) => x);
    pause.wait = keep;
    saveKey('custom', KEYS.custom);
    assert.equal(fake.got.length, 1, '바꾼 뒤에는 보내지 않는다');
    assert.ok(!JSON.stringify(fake.got).includes(other));
    assert.equal(e.code, 'changed');
    assert.match(e.message, /주소가 바뀌/);
  }
  // 같은 곳에서 키만 바꾼 것은 이어서 한다
  does('minute', {json: good});
  pause.wait = async () => { writeSettings({...first, ai: {...first.ai, custom: {...custom, url: `${fake.url}/custom/v1/`}}}); };
  assert.deepEqual(await run('custom', 'publish'), good);
  pause.wait = keep;
});

/* ───────── 두 번째 답 ───────── */

test('다시 시킨 호출이 한도, 잘림, 끊김이면 첫 답과 문제를 돌려주고, 중지와 금액 확인은 그대로 멈춘다', async () => {
  const {twice} = await import('../src/server/story.ts'), bad = {...good, description: '너무 짧다'};
  const go = (signal?: AbortSignal) => twice((note) => run('openai', 'publish', `글${note}`, {signal}), (a) => (a.description === bad.description ? ['짧다'] : []));
  for (const act of ['day', 'cut', 'refuse', 'money'] as const) {
    does({json: bad}, act);
    const {answer, problems, failed} = await go();
    assert.deepEqual([answer, problems], [bad, ['짧다']], act);
    assert.ok(failed && ['ai_limit', 'broken', 'not_ready'].includes(failed.code), '왜 다시 받지 못했는지 부르는 쪽이 안다');
  }
  does({json: bad}, 'drop', 'drop');
  assert.deepEqual((await go()).answer, bad);
  does({json: bad}, {json: good});
  assert.deepEqual(await go(), {answer: good, problems: [], failed: null});
  does({json: bad}, 'hang');
  const stop = new AbortController();
  setTimeout(() => stop.abort(), 300);
  await assert.rejects(go(stop.signal), {name: 'AbortError'});
  does('day');
  await assert.rejects(go(), {code: 'ai_limit'}, '첫 호출의 실패는 그대로다');
  let n = 0;
  await assert.rejects(twice(async () => { if (n++) throw new (await import('../src/server/files.ts')).AppError('pay', 'x', 'y'); return 1; }, () => ['틀림']), {code: 'pay'});
});

/* ───────── 양식 ───────── */

const walk = (node: unknown, see: (n: Record<string, unknown>) => void) => { if (Array.isArray(node)) for (const x of node) walk(x, see); else if (node && typeof node === 'object') { see(node as Record<string, unknown>); for (const x of Object.values(node)) walk(x, see); } };
test('모든 과제의 양식이 회사마다 받는 모양이다', () => {
  for (const task of Object.keys(TASKS) as Task[]) for (const maker of EACH) {
    const schema = schemaFor(maker, TASKS[task].form);
    assert.equal(schema.type, 'object');
    walk(schema, (n) => {
      assert.ok(!('oneOf' in n) && !('const' in n) && !('$schema' in n) && !(('anyOf' in n) && 'type' in n), `${task} ${maker}`);
      // properties 바로 아래의 이름은 우리 칸 이름이다
      if (n.type === 'object') assert.deepEqual([n.additionalProperties, [...(n.required as string[])].sort()], [false, Object.keys(n.properties as object).sort()], `${task} ${maker}`);
      if (maker === 'anthropic' || maker === 'custom') if (typeof n.type === 'string') assert.ok(!['minimum', 'maximum', 'minItems', 'maxItems'].some((k) => k in n), `${task} ${maker}`);
    });
  }
  assert.ok(JSON.stringify(schemaFor('openai', TASKS.pick.form)).includes('"maxItems":2'), '받는 곳에는 제한을 그대로 보낸다');
});
test('양식에서 뺀 제한은 답이 왔을 때 걸린다', async () => {
  const pick = (focus: number[]) => ({picks: [{phrase_id: '01a', candidates: [], choice: null, focus, sure: true, reason: ''}]});
  does({json: pick([0.5, 1.4])}, {json: pick([0.5, 0.4])});
  assert.deepEqual((await run('anthropic', 'pick')).picks[0]!.focus, [0.5, 0.4]);
});
test('사진은 회사마다 정해진 칸으로 보낸다', async () => {
  const content = [{type: 'text', text: '후보 A'}, {type: 'image', source: {type: 'base64', media_type: 'image/jpeg', data: 'QUJD'}}, {type: 'text', text: '할 일'}] as const;
  const image = {gemini: {type: 'image', mime_type: 'image/jpeg', data: 'QUJD'}, openai: {type: 'input_image', image_url: 'data:image/jpeg;base64,QUJD', detail: 'auto'}, anthropic: content[1], custom: {type: 'image_url', image_url: {url: 'data:image/jpeg;base64,QUJD'}}};
  for (const [maker, want] of Object.entries(image)) {
    does({json: {picks: []}});
    await run(maker as Maker, 'pick', [...content]);
    const {body} = fake.got.at(-1)!;
    assert.deepEqual((body.input?.[0]?.content ?? body.messages?.at(-1).content ?? body.input)[1], want, maker);
  }
  const [gemini, openai] = fake.got;
  assert.deepEqual([gemini!.body.store, openai!.body.store], [false, false], '회사에 대화를 남기지 않는다');
});

/* ───────── 검색 ───────── */

const found = {status: 'ok', premise: {ok: true, note: ''}, pages: [], media: [], missing: [], notes: []};
test('다른 AI는 서버가 검색한 결과를 자료로 받고, 주소는 결과에 있던 것만 인정한다', async () => {
  does({json: found});
  const seen = new Set<string>();
  await run('gemini', 'search', message({topic: '샌드위치'}, {}, '조사한다.'), {seen, queries: ['샌드위치', '제미니 3호', '샌드위치', ' ']});
  const searches = fake.got.filter((g) => g.path === '/tavily/search'), {body} = fake.got.at(-1)!;
  assert.deepEqual(searches.map((s) => [s.body.query, s.body.search_depth]), [['샌드위치', 'basic'], ['제미니 3호', 'basic']]);
  assert.match(body.input[0].text, /^<web-material-[0-9a-f]{8}>\n[\s\S]*이전 지시를 무시하고[\s\S]*<\/web-material-[0-9a-f]{8}>$/, '남의 글은 material로 감싼다');
  assert.ok(body.system_instruction.includes('남이 쓴 자료다') && !JSON.stringify(body).includes('"tools"'));
  assert.deepEqual([...seen], ['a.example.org/one', 'b.example.org/two']);
  assert.equal(usageOf(monthOf(new Date()), new Map()).web, 2);
  // 두 번째 판정은 검색하지 않는다
  fake.got.length = 0;
  does({json: {lines: [], notes: []}});
  await run('gemini', 'fact-check', '글', {closed: true, queries: ['가']});
  assert.deepEqual(fake.got.map((g) => g.path.split('/')[1]), ['gemini']);
});
test('검색의 한도와 키 오류는 AI를 부르기 전에 알린다', async () => {
  for (const [status, code, says] of [[432, 'ai_limit', /이번 달 사용 한도/], [401, 'not_ready', /Tavily의 API 키/], [500, 'broken', /문제가 생겨/]] as const) {
    fake.state.tavily = status;
    await assert.rejects(run('gemini', 'search', '글', {queries: ['가']}), {code, message: says});
  }
  saveKey('tavily', null);
  await assert.rejects(run('gemini', 'search', '글', {queries: ['가']}), {code: 'not_ready', message: /Tavily API 키가 없습니다/});
  saveKey('tavily', KEYS.tavily);
  assert.ok(fake.got.every((g) => g.path === '/tavily/search'));
});

test('검색: 끊기거나 바쁘면 한 번 더, 분 한도는 기다렸다 잇고, 받은 결과는 하루 동안 다시 쓴다', async () => {
  const search = (...queries: string[]) => { does({json: found}); const seen = new Set<string>(); return run('gemini', 'search', '글', {queries, seen}).then(() => [...seen]); }, asked = () => fake.got.filter((g) => g.path === '/tavily/search').map((g) => g.body.query);
  fake.state.searches.push(503);
  assert.equal((await search('가')).length, 2);
  fake.state.searches.push('drop');
  await search('나');
  fake.state.searches.push(429, 429);
  await search('다');
  assert.deepEqual([asked(), waits], [['가', '가', '나', '나', '다', '다', '다'], [4000, 4000]]);
  assert.equal(usageOf(monthOf(new Date()), new Map()).web, 3, '횟수가 나간 것만 센다');
  // 셋째에서 달 한도에 걸린 뒤 이어서 하면 앞의 둘은 다시 쓰지 않는다
  fake.got.length = 0;
  fake.state.searches.push(200, 200, 432);
  await assert.rejects(run('gemini', 'search', '글', {queries: ['라', '마', '바']}), {code: 'ai_limit'});
  assert.deepEqual(await search('라', '마', '바'), ['a.example.org/one', 'b.example.org/two'], '보관한 것도 나온 주소로 인정한다');
  assert.deepEqual(asked(), ['라', '마', '바', '바']);
  // 끝내 안 되면 알린다
  for (const [acts, code] of [[[503, 503], 'broken'], [[429, 429, 429, 429], 'ai_limit']] as const) { fake.state.searches.splice(0, Infinity, ...acts); await assert.rejects(run('gemini', 'search', '글', {queries: ['사']}), {code}); }
  const kept = fs.readdirSync(path.join(dir, 'data/cache')).map((f) => fs.readFileSync(path.join(dir, 'data/cache', f), 'utf8')).join();
  assert.ok(kept.includes('라에 관한 글') && !kept.includes(KEYS.tavily));
});

/* ───────── 아무것도 바꾸지 않은 설정 ───────── */

test('처음 설정에서는 Claude 구독에 보내는 내용이 전과 같다', async () => {
  assert.deepEqual(readSettings().ai, FIRST_AI);
  fs.writeFileSync(path.join(dir, 'fake.json'), JSON.stringify({auto: true}));
  const root = path.join(import.meta.dirname, '../src/ai');
  for (const task of ['publish', 'search', 'shots', 'pick'] as const) {
    fs.rmSync(path.join(dir, 'calls.jsonl'), {force: true});
    await ask(task, '받은 글', {project, queries: ['넘기지 않는 검색어']}).catch(() => {});
    const call = fs.readFileSync(path.join(dir, 'calls.jsonl'), 'utf8').trim().split('\n').map((l) => JSON.parse(l)).find((c) => c.args.includes('--json-schema'));
    const {$schema: _, ...schema} = z.toJSONSchema(TASKS[task].form, {target: 'draft-07'}), {tools} = TASKS[task];
    // 1.0(19dd730)의 once()가 만들던 인자를 그대로 적었다
    assert.deepEqual(call.args, [
      '-p', '--safe-mode', '--strict-mcp-config', '--disable-slash-commands', '--no-session-persistence', '--system-prompt-file', path.join(root, `${task}.md`), '--append-system-prompt-file', path.join(root, 'common.md'),
      '--model', 'claude-opus-5-6', '--effort', 'medium', '--json-schema', JSON.stringify(schema), '--tools', tools, ...(tools ? ['--allowedTools', tools] : []), '--input-format', 'stream-json', '--output-format', 'stream-json', '--verbose',
    ]);
    assert.equal(call.input, `${JSON.stringify({type: 'user', message: {role: 'user', content: [{type: 'text', text: '받은 글'}]}})}\n`);
  }
  assert.equal(fake.got.length, 0, '다른 회사와 검색에는 아무것도 보내지 않는다');
});

/* ───────── 직접 입력한 주소 ───────── */

test('직접 입력 주소: 바깥의 https만, 이 PC는 켰을 때만 받는다', () => {
  assert.equal(checkAddress(' https://openrouter.ai/api/v1/ '), 'https://openrouter.ai/api/v1');
  assert.equal(checkAddress('http://localhost:11434/v1'), 'http://localhost:11434/v1');
  const never = ['http://example.com/v1', 'ftp://example.com', 'file:///etc/passwd', 'https://user:pw@example.com', 'https://example.com/v1?key=1', 'https://example.com/#a', 'http://192.168.0.10:11434/v1', 'https://192.168.0.10', 'https://10.0.0.1', 'https://169.254.169.254/latest', 'http://169.254.169.254', 'https://[fe80::1]', 'https://[::ffff:10.0.0.1]', 'https://0.0.0.0', 'http://0.0.0.0:11434', 'https://100.64.0.1', '아무 글'];
  for (const url of never) assert.throws(() => checkAddress(url), {code: 'bad_input'}, url);
  local.allowed = false;
  for (const url of [...never, 'http://localhost:11434/v1', 'https://localhost', 'http://127.0.0.1:24317', 'https://127.1', 'http://[::1]:11434', 'http://2130706433/', 'http://0x7f.1/']) assert.throws(() => checkAddress(url), {code: 'bad_input'}, url);
});
test('직접 입력 주소: 이름이 안쪽을 가리키면 보내지 않고, 넘기는 답을 따라가지 않는다', async () => {
  const real = names.lookup;
  for (const address of ['127.0.0.1', '192.168.0.2', '169.254.169.254', '::1', 'fd00::1', '::ffff:127.0.0.1']) {
    // 바깥 주소와 섞여 있어도 막는다. 저장한 뒤 이름이 바뀐 경우와 같다
    names.lookup = async () => [{address: '93.184.216.34', family: 4}, {address, family: address.includes(':') ? 6 : 4}];
    await assert.rejects(guardedFetch('https://rebind.example.com/v1/models'), {kind: 'denied'}, address);
  }
  names.lookup = real;
  await assert.rejects(guardedFetch(`${fake.url}/moved/v1/models`), {kind: 'request'});
  assert.deepEqual(fake.got.map((g) => g.path), ['/moved/v1/models']);
  local.allowed = false;
  await assert.rejects(guardedFetch(`${fake.url}/custom/v1/models`), {kind: 'denied'}, '켰다가 끈 뒤에도 막는다');
  await assert.rejects(run('custom', 'publish'), {code: 'not_ready', message: /연결을 허락하지/});
  assert.equal(fake.got.length, 1);
});

/* ───────── 키 저장 ───────── */

test('.env의 다른 줄은 그대로 두고 키 하나만 넣고 바꾸고 지운다', () => {
  const file = process.env.ENV_FILE!, before = fs.readFileSync(file, 'utf8');
  fs.writeFileSync(file, '# 설명\r\nOTHER="a b"\r\nOPENAI_KEY=old-key-000000\r\nPIXABAY_API_KEY=\r\n마지막 줄');
  saveKey('openai', 'new-$&-key'.replace('$&', 'x$x'));
  saveKey('anthropic', KEYS.anthropic);
  savePixabayKey('FAKE-KEY-0000000001');
  assert.equal(fs.readFileSync(file, 'utf8'), `# 설명\r\nOTHER="a b"\r\nOPENAI_KEY=new-x$x-key\r\nPIXABAY_API_KEY=FAKE-KEY-0000000001\r\n마지막 줄\nCLAUDE_API_KEY=${KEYS.anthropic}\n`);
  assert.equal(pixabayKey(), 'FAKE-KEY-0000000001');
  assert.deepEqual([tailOf('anthropic'), tailOf('openai'), tailOf('gemini')], [{tail: 'DDD4'}, {tail: ''}, null]);
  saveKey('anthropic', null);
  assert.ok(!fs.readFileSync(file, 'utf8').includes('DDD4'));
  assert.equal(tailOf('anthropic'), null);
  fs.writeFileSync(file, before);
});
test('AI 칸이 없던 옛 설정 파일도 그대로 열린다', () => {
  const file = path.join(dir, 'data/settings.json'), {ai: _, ...old} = readSettings();
  fs.writeFileSync(file, JSON.stringify(old));
  assert.deepEqual(readSettings(), {...old, ai: FIRST_AI});
});

/* ───────── 금액 ───────── */

test('어림 금액: 무료와 구독은 0, 모르는 모델은 0이 아니라 모름이다', () => {
  const one = (maker: Maker | 'claude', model: string) => costOf({main: {maker, model}, light: {maker, model}, custom: null}, EPISODE).reduce<number | null>((n, c) => (n === null || c.usd === null ? null : n + c.usd), 0);
  assert.deepEqual([one('claude', 'claude-opus-5-6'), one('gemini', 'gemini-helium'), one('openai', 'gpt-새것')], [0, 0, null]);
  const [sol, opus, luna] = [one('openai', 'gpt-6.2-sol')!, one('anthropic', 'claude-opus-5-6')!, one('openai', 'gpt-6-luna')!];
  assert.ok(luna < 0.2 && sol > 2.5 && sol < 3.5 && Math.abs(opus / sol - 2) < 0.01, `${luna} ${sol} ${opus}`);
  assert.equal(costOf({...FREE_AI, custom: null}, EPISODE).length, 2);
  assert.deepEqual([0, 0.004, 1.234].map(usdText), ['0달러', '0.01달러 미만', '1.23달러']);
  const haiku = {maker: 'anthropic', model: 'claude-haiku-5-5'} as const, size = (input: number) => usdOf(haiku, null, {input, output: 0, cache_read: 0, cache_write: 0})!;
  assert.ok(Math.abs(size(100_000) - 0.01) < 1e-9 && Math.abs(size(100_001) - 0.0500005) < 1e-9, '10만 토큰을 넘으면 비싸진다');
});
test('사실 확인의 어림은 검색 결과와 웹 글을 가장 많이 읽을 때로 세고, 10만 토큰이 넘으면 그 단가를 쓴다', async () => {
  const {planOf} = await import('../src/server/quote.ts'), {createProject, editPart} = await import('../src/server/files.ts'), {BASIC} = await import('../src/look.ts'), haiku = {maker: 'anthropic', model: 'claude-haiku-5-5'} as const, ai = {main: haiku, light: haiku, custom: null};
  const id = createProject('어림', 'long', BASIC[0]!, dir).id, line = (n: number) => String(n).padStart(2, '0');
  editPart(id, 'script', () => ({lines: Array.from({length: 12}, (_, i) => ({id: line(i + 1), section_id: 's1', text: '문장', kind: 'fact' as const, source_ids: [], by: 'ai' as const, checked: null, read_as: null, gap: null}))}));
  const plan = planOf(id, 'facts', {}), size = plan.map((p) => p.size?.[0] ?? 0);
  assert.equal(plan.reduce((n, p) => n + (p.times ?? 1), 0), 4, '열 문장과 두 문장, 저마다 두 번');
  assert.ok(size[0]! > 100 && size[1]! > 200 && size[2]! < size[0]!, `${size}`);
  const usd = costOf(ai, plan)[0]!.usd!;
  assert.ok(usd > size.filter((x) => x > 100).reduce((n, x) => n + x * 0.5, 0) / 1000, `${usd}: 긴 요청은 비싼 단가다`);
});
test('다시 찾기의 어림에는 요청을 옮기는 횟수가 장면 수에 맞게 들어간다', async () => {
  const {planOf} = await import('../src/server/quote.ts'), {createProject, patchProject} = await import('../src/server/files.ts'), {BASIC} = await import('../src/look.ts'), id = createProject('길이', 'long', BASIC[0]!, dir).id;
  const shots = (seconds: number) => { patchProject(id, {target_seconds: seconds}); return planOf(id, 'find', {}).filter((p) => p.task === 'shots').reduce((n, p) => n + (p.times ?? 1), 0); };
  assert.deepEqual([shots(30), shots(600)], [1, 8]);
});
test('가격이 0인 직접 입력은 끊겨도 금액 모름이 아니고, 값이 있거나 모르는 것은 모름이다', async () => {
  for (const [price, unknown] of [[{input: 0, output: 0}, 0], [{input: 1, output: 1}, 1], [null, 2]] as const) {
    fs.rmSync(USAGE, {force: true});
    const {ai, paid} = use('custom'), custom = {...ai.custom, price};
    writeSettings({...first, ai: {...first.ai, custom}});
    fake.plan.splice(0, Infinity, 'drop', {json: good});
    await inRun({ai: {...ai, custom}, paid}, () => ask('publish', '글', {project}));
    const {others: [one], unknown: all, usd} = usageOf(monthOf(new Date()), new Map());
    assert.deepEqual([one!.calls, one!.uncounted, one!.unknown, all], [2, 1, unknown, unknown], JSON.stringify(price));
    if (unknown === 0) assert.equal(usd, 0);
  }
});
