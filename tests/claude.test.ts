import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import {after, beforeEach, test} from 'node:test';
import {tempFolder} from './start-app.ts';

// 가짜 claude와 임시 폴더만 쓰도록, 불러오기 전에 정한다
const dir = tempFolder(), DATA = path.join(dir, 'data');
Object.assign(process.env, {
  DATA_DIR: DATA, ENV_FILE: path.join(dir, '.env'), CLAUDE_BIN: path.join(import.meta.dirname, 'fake-claude.ts'), TEMP: dir,
  // 섞이면 구독 대신 API로 청구되는 값들
  ANTHROPIC_API_KEY: 'x', ANTHROPIC_AUTH_TOKEN: 'x', CLAUDE_CODE_USE_BEDROCK: '1', ANTHROPIC_BASE_URL: 'http://127.0.0.1:1',
});
const {ask} = await import('../src/server/connect/ask.ts');
const {refreshPlan} = await import('../src/server/connect/claude.ts');
const {monthOf, record, usageOf, usageOfProject} = await import('../src/server/usage.ts');
const USAGE = path.join(DATA, 'usage.jsonl'), CALLS = path.join(dir, 'calls.jsonl'), project = '20261231-abcd';

const plan = (fake: object) => fs.writeFileSync(path.join(dir, 'fake.json'), JSON.stringify(fake));
const calls = () => fs.readFileSync(CALLS, 'utf8').trim().split('\n').map((l) => JSON.parse(l) as {args: string[]; env: string[]; cwd: string[]; input: string});
const asked = () => calls().filter((c) => c.args.includes('--json-schema'));
const month = () => usageOf(monthOf(new Date()), new Map([[project, '시험 영상']]));
const model = (input: number, output: number, read: number, write: number) => ({inputTokens: input, outputTokens: output, cacheReadInputTokens: read, cacheCreationInputTokens: write, webSearchRequests: 1, costUSD: 1, contextWindow: 1, maxOutputTokens: 1});
const result = (answer: unknown, more: object = {}) => ({
  type: 'result', subtype: 'success', is_error: false, result: '', structured_output: answer, total_cost_usd: 0.25,
  modelUsage: {'claude-opus-5-6': model(100, 20, 3000, 400), 'claude-haiku-5': model(7, 3, 0, 0)}, usage: {input_tokens: 999999}, ...more,
});
const good = {description: '설명', title_fix: null, title_reason: null};

beforeEach(() => { for (const f of [USAGE, CALLS]) fs.rmSync(f, {force: true}); });
after(() => fs.rmSync(dir, {recursive: true, force: true, maxRetries: 5}));

test('구독이 아니면 부르지 않는다', async () => {
  plan({auth: {loggedIn: true, authMethod: 'api_key'}, answers: [[result(good)]]});
  await assert.rejects(ask('publish', '글', {project}), {code: 'not_ready'});
  assert.equal(asked().length, 0);
  plan({auth: {loggedIn: false, authMethod: 'none'}});
  assert.equal((await refreshPlan()).login, 'signed_out');
});

test('답을 받고 모델마다의 토큰을 더한다', async () => {
  plan({answers: [[{type: 'system'}, result(good)], [result(good)]]});
  assert.deepEqual(await ask('publish', '받은 글', {project}), good);
  await ask('publish', '받은 글', {project: null});
  const {claude, roles, videos} = month();
  assert.deepEqual(claude, {calls: 2, uncounted: 0, input: 214, output: 46, cache_read: 6000, cache_write: 800, tokens: 7060, web_searches: 4, est_usd: 0.5});
  assert.equal(roles.find((r) => r.role === '기획')!.tokens, 7060);
  assert.deepEqual(videos.map((v) => [v.title, v.claude.tokens]), [['시험 영상', 3530], ['영상을 만들기 전', 3530]]);
  assert.equal(usageOfProject(project).claude.calls, 1);
});

test('환경 변수는 정한 것만 넘기고, 빈 폴더에서 지침과 함께 켠다', async () => {
  plan({answers: [[result(good)]]});
  await ask('publish', '받은 글', {project});
  const allowed = ['PATH', 'USERPROFILE', 'APPDATA', 'LOCALAPPDATA', 'SYSTEMROOT', 'TEMP'], call = asked()[0]!;
  // 윈도가 프로그램을 켤 때 스스로 채우는 이름은 우리가 넘긴 것이 아니다
  const byWindows = ['HOMEDRIVE', 'HOMEPATH', 'LOGONSERVER', 'SYSTEMDRIVE', 'USERDOMAIN', 'USERNAME', 'WINDIR'];
  assert.deepEqual(call.env.map((n) => n.toUpperCase()).filter((n) => !allowed.includes(n) && !byWindows.includes(n)), []);
  assert.deepEqual(call.cwd, []);
  assert.deepEqual(JSON.parse(call.input), {type: 'user', message: {role: 'user', content: [{type: 'text', text: '받은 글'}]}});
  const at = (flag: string) => call.args[call.args.indexOf(flag) + 1]!, guide = (name: string) => path.join(import.meta.dirname, '../src/ai', name);
  assert.deepEqual([at('--system-prompt-file'), at('--append-system-prompt-file')], [guide('publish.md'), guide('common.md')]);
  assert.deepEqual([at('--tools'), at('--input-format'), at('--output-format')], ['', 'stream-json', 'stream-json']);
  assert.equal('$schema' in JSON.parse(at('--json-schema')), false);
  assert.ok(call.args.includes('--safe-mode') && !call.args.includes('--bare'));
  assert.equal(fs.readdirSync(dir).filter((f) => f.startsWith('studio-')).length, 0, '쓴 폴더는 지운다');
});

test('검색 결과의 주소: 괄호가 든 주소는 살리고, 주소를 감싼 괄호와 문장 부호는 뺀다', async () => {
  const {addressesIn} = await import('../src/server/connect/claude.ts');
  assert.deepEqual(addressesIn(JSON.stringify('[문서](https://en.wikipedia.org/wiki/Gemini_3_(spacecraft)) (참고: https://a.example/x). https://b.example/y, <https://c.example/z>')), ['https://en.wikipedia.org/wiki/Gemini_3_(spacecraft)', 'https://a.example/x', 'https://b.example/y', 'https://c.example/z']);
});

test('그림은 이름과 함께 보내고, 웹 검색은 search에만 켠다', async () => {
  const picks = {picks: []}, found = {status: 'ok', premise: {ok: true, note: ''}, pages: [], media: [], missing: [], notes: []};
  plan({answers: [[result(picks)], [result(found)]]});
  const content = [{type: 'text', text: '장면 03a / 후보 A'}, {type: 'image', source: {type: 'base64', media_type: 'image/jpeg', data: 'AAAA'}}, {type: 'text', text: '할 일'}] as const;
  assert.deepEqual(await ask('pick', [...content], {project}), picks);
  await ask('search', '글', {project});
  const [pick, search] = asked();
  assert.deepEqual(JSON.parse(pick!.input).message.content, content);
  assert.equal(pick!.args.includes('--allowedTools'), false);
  assert.deepEqual([search!.args[search!.args.indexOf('--tools') + 1], search!.args[search!.args.indexOf('--allowedTools') + 1]], ['WebSearch', 'WebSearch']);
});

test('답이 끊긴 호출은 "집계되지 않은 호출"이고 한 번만 다시 부른다', async () => {
  plan({answers: ['cut', [result(good)]]});
  assert.deepEqual(await ask('publish', '글', {project}), good);
  assert.deepEqual([month().claude.calls, month().claude.uncounted, month().claude.tokens], [2, 1, 3530]);
  plan({answers: [[], [], [result({틀린: 1})], [result(good, {is_error: true})]]});
  await assert.rejects(ask('publish', '글', {project}), {code: 'broken'});
  assert.equal(asked().length, 4);
});

test('사용량이 다 차면 다시 부르지 않고 초기화 시각을 알린다', async () => {
  plan({answers: [[{type: 'rate_limit_event', rate_limit_info: {status: 'rejected', resetsAt: 1798713600}}, result(undefined, {is_error: true, api_error_status: 429})]]});
  await assert.rejects(ask('publish', '글', {project}), {code: 'claude_limit', resetsAt: new Date(1798713600_000).toISOString()});
  assert.equal(asked().length, 1);
});

test('멈추면 기다리지 않고 끝나고, 한 번에 둘까지만 부른다', async () => {
  plan({answers: ['hang', 'hang', 'hang']});
  const stop = new AbortController(), jobs = [1, 2, 3].map(() => ask('publish', '글', {project, signal: stop.signal}));
  const settled = Promise.allSettled(jobs);
  while (!fs.existsSync(CALLS) || asked().length < 2) await new Promise((r) => setTimeout(r, 50));
  await new Promise((r) => setTimeout(r, 500));
  assert.equal(asked().length, 2);
  const started = Date.now();
  stop.abort();
  assert.ok((await settled).every((s) => s.status === 'rejected'));
  assert.ok(Date.now() - started < 2000);
  assert.equal(month().claude.uncounted, 2);
});

test('구독 비율: 읽으면 그대로, 못 읽으면 0%가 아니라 null', async () => {
  const limits = [{kind: 'session', group: 'session', percent: 38, resets_at: '2026-12-31T07:40:00Z', severity: 'normal', is_active: true}, {kind: 'weekly_all', group: 'weekly', percent: 21, resets_at: null, scope: null, severity: 'normal', is_active: false}];
  plan({usage: {session: {}, rate_limits: {limits, extra_usage: {is_enabled: false, monthly_limit: null, used_credits: null, utilization: null}}}});
  const read = await refreshPlan();
  assert.deepEqual(read.limits, [{kind: 'session', model: null, percent: 38, resets_at: '2026-12-31T07:40:00Z'}, {kind: 'weekly_all', model: null, percent: 21, resets_at: null}]);
  assert.equal(read.extra, false);
  for (const usage of [undefined, {rate_limits: null}, {rate_limits: {limits: null}}, {rate_limits: {limits: []}}, {rate_limits: {limits: [{kind: 'session'}]}}]) {
    plan({usage});
    const {login, limits: none} = await refreshPlan();
    assert.deepEqual([login, none], ['ok', null], JSON.stringify(usage));
  }
});

test('끊긴 줄이 있어도 다음 기록을 버리지 않고, 달마다 나눠 센다', () => {
  const line = {project: null, tool: 'pixabay', task: 'search', role: null, ok: true, count: 3} as const;
  record(line);
  fs.appendFileSync(USAGE, '{"v":1,"at":"2026-');
  record(line);
  fs.appendFileSync(USAGE, `${JSON.stringify({v: 1, at: new Date(2026, 10, 30, 23, 59).toISOString(), ...line})}\n`);
  assert.equal(month().searches, 6);
  assert.equal(usageOf('2026-11', new Map()).searches, 3);
  assert.equal(month().first, '2026-11');
});
