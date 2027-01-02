import assert from 'node:assert/strict';
import {createHash, randomBytes} from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {setTimeout as wait} from 'node:timers/promises';
import {after, before, test} from 'node:test';
import {RenderInternals} from '@remotion/renderer';
import {chromium} from 'playwright-core';
import {fakeAi, KEYS} from './fake-ai.ts';
import {fakeVoices, speech, VOICE_KEYS} from './fake-voice.ts';
import {toneFile} from './tone.ts';

/**
 * 남의 것이 안 열린다 (docs/36 6장). 계정 A에 영상, 완성 파일, 음성, 음악, 목소리, 템플릿, 키를 넣고, 번호를 모두 아는 B로 열어 본다.
 * 로그인 부품은 아직 없어 가짜 로그인이 누구인지 정한다. 문(app.ts) 안쪽은 모두 진짜다. AI와 음성 회사는 가짜이고 돈이 드는 요청은 없다.
 */
const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'studio-test-')), DATA = path.join(dir, 'data');
Object.assign(process.env, {SERVER_MODE: '1', DATA_DIR: DATA, TEMP: dir, TMP: dir, CLAUDE_BIN: path.join(import.meta.dirname, 'fake-claude.ts')});
delete process.env.ENV_FILE;
(await import('../src/server/vault.ts')).useVault(randomBytes(32).toString('base64url'));
const {accountOf, allAccounts, inAccount, OWNER} = await import('../src/server/account.ts'), {createApp} = await import('../src/server/app.ts'), files = await import('../src/server/files.ts'), {record} = await import('../src/server/usage.ts');
const {MEMBER} = await import('../src/server/limits.ts'), {itemsOf} = await import('../src/server/backup.ts'), {hosts} = await import('../src/server/connect/reply.ts'), {ff} = await import('../src/server/ffmpeg.ts'), film = await import('../src/server/film.ts'), heavy = await import('../src/server/heavy.ts');
const jobs = await import('../src/server/jobs.ts'), media = await import('../src/server/media.ts'), {tidy} = await import('../src/server/tidy.ts'), {newProject} = await import('../src/server/templates.ts'), {lastPlan, refreshPlan} = await import('../src/server/connect/claude.ts');
type Account = ReturnType<typeof accountOf>;
type Runner = import('../src/server/jobs.ts').Runner;

const HOST = 'studio.example', PORT = 24444, A = accountOf('aaaaaaaaaaaaaaaa'), B = accountOf('bbbbbbbbbbbbbbbb'), C = accountOf('cccccccccccccccc');
/** 쿠키의 글로 사람을 찾는 가짜 로그인. 서버가 아는 표에 있는 것만 사람이 된다 */
const people = new Map([['a', A], ['b', B], ['c', C], ['owner', OWNER]]), out = new Set<string>();
const login = {
  who: async (c: any) => { const name = /who=(\w+)/.exec(c.req.header('cookie') ?? '')?.[1] ?? '', account = people.get(name); return account && !out.has(name) ? {id: name, born: 0, until: Infinity, account} : null; },
  alive: (who: {id: string}) => !out.has(who.id), enter: async () => { throw new Error('쓰지 않는다'); }, leave: () => true,
} as unknown as import('../src/server/login.ts').Login;
/** 멈추라고 하거나 열어 줄 때까지 도는 작업 */
let open = Promise.withResolvers<void>();
const hold: Runner = async (work) => { work.step('비밀 작업 A', 1, 3); work.log('비밀 기록 A'); await new Promise<void>((go, stop) => { void open.promise.then(go); work.signal.addEventListener('abort', () => stop(work.signal.reason as Error), {once: true}); }); };
const started: string[] = [];
const app = createApp({ports: [PORT], site: {url: new URL(`https://${HOST}`), port: PORT, login}, jobs: {
  render: (work) => jobs.heavyPart(work, 'render', () => { started.push(work.project); return hold(work); }), research: hold,
  script: async (work) => { work.step('대본', 1, 1); },
}});
const ai = await fakeAi(), voices = await fakeVoices();
Object.assign(hosts, ai.hosts, voices.hosts);

type Ask = {method?: string; body?: unknown; raw?: BodyInit; headers?: Record<string, string>; signal?: AbortSignal};
const ask = async (who: string | null, at: string, {method = 'GET', body, raw, headers = {}, signal}: Ask = {}) => app.fetch(new Request(`http://${HOST}${at}`, {
  method, signal, body: raw ?? (body === undefined ? undefined : JSON.stringify(body)), ...(raw !== undefined && {duplex: 'half'}),
  headers: {host: HOST, ...(who && {cookie: `who=${who}`}), ...(body !== undefined && {'content-type': 'application/json'}), ...(method !== 'GET' && {'x-app': '1', origin: `https://${HOST}`}), /* 브라우저는 올리는 파일의 크기를 늘 알린다 */ ...((typeof raw === 'string' || raw instanceof Uint8Array) && {'content-length': String(Buffer.byteLength(raw))}), ...headers},
} as RequestInit));
const json = async (res: Response) => (await res.json()) as any;
const until = async (ready: () => boolean | Promise<boolean>, what: string, ms = 10_000) => { for (const end = Date.now() + ms; !(await ready()); await wait(10)) assert.ok(Date.now() < end, `기다렸지만 되지 않았다: ${what}`); };
/** 폴더의 모든 파일과 그 내용의 지문 */
const printOf = (folder: string) => Object.fromEntries((fs.existsSync(folder) ? fs.readdirSync(folder, {recursive: true, withFileTypes: true}) : []).filter((f) => f.isFile()).map((f) => { const file = path.join(f.parentPath, f.name); return [path.relative(folder, file), createHash('sha256').update(fs.readFileSync(file)).digest('hex')]; }).sort());

/** A의 것. 답과 백업에 이 글이 나오면 샌 것이다 */
const P = '20270101-aaaa', V = 'vaaaaaaaa', T = 'taaaaaaa', THUMB = '00000000aaaaaaaa.jpg', IMAGE = '00000000aaaaaaaa-64x64.png', PARTS = {main: {maker: 'gemini', model: 'gemini-3.8-flash'}, light: {maker: 'gemini', model: 'gemini-3.8-flash'}, custom: null} as const;
const MINE = {gemini: 'AQ.key-of-A-0000000001', tavily: 'tvly-key-of-A-0000000002', owner: 'AQ.key-of-owner-00000003'}, SECRETS = [P, V, T, '비밀제목AAA', '비밀목소리AAA', '비밀틀AAA', '비밀노래AAA', ...Object.values(MINE)];
const clean = (text: string, what: string) => { for (const s of SECRETS) assert.ok(!text.includes(s), `${what}에 A의 것이 나왔다: ${s}`); };
const at = new Date().toISOString();

/** 저장소의 예시를 이 사람의 완성한 영상으로 넣는다 */
function put(who: Account, id: string, title: string) {
  const to = path.join(who.dir, 'projects', id), read = (name: string) => JSON.parse(fs.readFileSync(path.join(to, name), 'utf8')), write = (name: string, value: unknown) => fs.writeFileSync(path.join(to, name), JSON.stringify(value));
  fs.cpSync(path.join(import.meta.dirname, '../samples/space-sandwich'), to, {recursive: true});
  for (const d of ['render', 'voice', 'sounds', 'thumbs', '완성본']) fs.mkdirSync(path.join(to, d), {recursive: true});
  const p = read('project.json'), {lines} = read('script.json'), list = read('media.json'), photo = path.join(to, 'assets', list.media[0].file);
  fs.copyFileSync(photo, path.join(to, 'thumbs', THUMB));
  fs.copyFileSync(photo, path.join(to, IMAGE));
  write('media.json', {...list, media: list.media.map((m: any, i: number) => (i ? m : {...m, thumb: THUMB}))});
  write('project.json', {...p, id, title, ideas: [{topic: title, question: '', shows: '', from: '', thumb: THUMB, hidden: false, looks: []}]});
  toneFile(path.join(to, 'voice/one.wav'), 1, 400);
  toneFile(path.join(to, 'sounds/song.wav'), 1, 250);
  write('voice.json', {v: 1, lines: [{line_id: lines[0].id, take: 't1', takes: [{id: 't1', file: 'one.wav', seconds: 1, from: '0'.repeat(16), made: at}], out: {file: 'one.wav', seconds: 1, from: '0'.repeat(16)}}]});
  write('sounds.json', {v: 1, last_sound: 1, sounds: [{id: 's1', kind: 'music', file: 'song.wav', original: 'song.wav', sha256: '0'.repeat(64), seconds: 1, lufs: -20, levels: [-20], title: `비밀노래${title.slice(-3)}`, author: '', page_url: null, license: 'own', allowed: true, terms: '', content_id: 'no', received: '2027-01-01', proof: null}]});
  fs.copyFileSync(path.join(to, 'assets/clip-award.mp4'), path.join(to, 'render/film.mp4'));
  fs.writeFileSync(path.join(to, 'render/film.srt'), `1\n00:00:00,000 --> 00:00:01,000\n${title}\n`);
  write('render/film.json', {v: 1, from: '0'.repeat(16), seconds: 3, frames: 90, size: fs.statSync(path.join(to, 'render/film.mp4')).size, made: at, way: 'web', why: null, took: 1, problems: [], measured: {}, credits: null, parts: []});
  return {line: lines[0].id as string, photo: list.media[0].id as string};
}

let ids: ReturnType<typeof put>;
before(async () => {
  ids = put(A, P, '비밀제목AAA');
  fs.cpSync(path.join(A.dir, 'projects', P), path.join(A.dir, 'trash', '20270101-gone'), {recursive: true});
  const voice = path.join(A.dir, 'voices', V);
  fs.mkdirSync(voice, {recursive: true});
  fs.writeFileSync(path.join(voice, 'original.wav'), speech(70));
  fs.writeFileSync(path.join(voice, 'voice.wav'), speech(70));
  fs.writeFileSync(path.join(voice, 'voice.json'), JSON.stringify({v: 1, id: V, name: '비밀목소리AAA', made: at, owner: 'self', agreed: at, source: 'file', script: 'one', original: 'original.wav', measured: {seconds: 70, spoken: 60, rate: 48000, lufs: -20, peak: -6, clips: 0, noise: 50}, clones: [{maker: 'qwen', model: 'qwen3-tts-vc-2026-01-22', state: 'ready', remote: 'remote-A', account: '0'.repeat(16), seconds: 20, agreed: at, at}]}));
  inAccount(OWNER, () => { newProject('주인의 영상', 'long'); files.saveEnv('GEMINI_FREE_KEY', MINE.owner); files.saveEnv('GEMINI_PAID_KEY', KEYS.gemini_paid); });
  inAccount(A, () => {
    files.saveEnv('GEMINI_FREE_KEY', MINE.gemini); files.saveEnv('TAVILY_KEY', MINE.tavily); files.saveEnv('QWEN_VOICE_KEY', VOICE_KEYS.qwen);
    files.writeSettings({...files.readSettings(), interests: ['역사'], ai: PARTS});
    record({project: P, tool: 'gemini', task: 'ideas', role: null, ok: true, count: 7});
  });
  // 템플릿은 영상의 모양에서 저장한 것과 같은 양식이다
  const made = await json(await ask('a', '/api/templates', {method: 'POST', body: {project: P, name: '비밀틀AAA'}}));
  fs.renameSync(path.join(A.dir, 'templates', made.id), path.join(A.dir, 'templates', T));
  const t = path.join(A.dir, 'templates', T, 'template.json');
  fs.writeFileSync(t, JSON.stringify({...JSON.parse(fs.readFileSync(t, 'utf8')), id: T}));
  fs.copyFileSync(path.join(A.dir, 'projects', P, IMAGE), path.join(A.dir, 'templates', T, IMAGE));
});
after(async () => { open.resolve(); await ai.close(); await voices.close(); await wait(50); fs.rmSync(dir, {recursive: true, force: true, maxRetries: 5}); });

const MEDIA = () => [`/api/media/${P}/film/mp4`, `/api/media/${P}/film/mp4?save=1`, `/api/media/${P}/film/srt`, `/api/media/${P}/film/credits`, `/api/media/${P}/asset/${ids.photo}`, `/api/media/${P}/thumb/${ids.photo}`, `/api/media/${P}/view/${ids.photo}`, `/api/media/${P}/poster`, `/api/media/${P}/voice/${ids.line}`, `/api/media/${P}/voice/${ids.line}?take=t1`, `/api/media/${P}/sound/s1`, `/api/media/${P}/image/${IMAGE}`, `/api/media/${P}/idea/${THUMB}`, `/api/my-voices/${V}/sound`, `/api/templates/${T}/image/${IMAGE}`];

test('A의 것은 A에게 열린다. 아래의 시험이 헛것이 아닌지 먼저 본다', async () => {
  for (const url of MEDIA()) {
    const res = await ask('a', url);
    assert.equal(res.status, 200, url);
    assert.ok((await res.arrayBuffer()).byteLength > 0, url);
  }
  assert.equal((await ask('a', MEDIA()[0]!, {headers: {range: 'bytes=0-9'}})).status, 206);
  assert.deepEqual((await json(await ask('a', '/api/home'))).videos.map((v: any) => [v.id, v.title]), [[P, '비밀제목AAA']]);
  assert.equal((await json(await ask('a', `/api/projects/${P}`))).project.title, '비밀제목AAA');
  assert.equal((await json(await ask('a', '/api/my-voices'))).voices[0].name, '비밀목소리AAA');
});

test('누구인지 모르면 멈추고 파일을 만들지 않는다', async (t) => {
  const was = printOf(DATA), none = /누구의 일인지/;
  for (const work of [() => files.listProjects(), () => files.readSettings(), () => files.writeSettings({} as never), () => files.envValue('GEMINI_FREE_KEY'), () => files.saveEnv('X', 'y'), () => files.projectDir(P), () => newProject('주인 없는 영상', 'long'), () => record({project: null, tool: 'film', task: 'render', role: null, ok: true, count: 1}), () => jobs.startJob(P, 'research', hold), () => jobs.tell(P), () => lastPlan()]) assert.throws(work, none);
  await assert.rejects(heavy.inHeavy(async () => 1), none);
  // 로그인 없이 열리는 주소에서 실수로 자료를 열면 이용자에게는 500으로 끝난다
  const told = t.mock.method(console, 'error', () => {}), broken = createApp({ports: [PORT], site: {url: new URL(`https://${HOST}`), port: PORT, login: {...login, who: async () => { files.readSettings(); return null; }}}});
  assert.equal((await broken.fetch(new Request(`http://${HOST}/api/login`, {headers: {host: HOST}}))).status, 500);
  assert.equal(told.mock.callCount(), 1);
  assert.deepEqual(printOf(DATA), was);
  for (const id of ['', '..', '../../x', 'AAAAAAAAAAAA', 'a/b/c/d/e/f', 'short', 'owner']) assert.throws(() => accountOf(id), /모양/, id);
});

test('앱의 모든 주소에서 B는 A의 것을 404로만 본다. A의 파일은 하나도 바뀌지 않는다', async () => {
  const was = printOf(A.dir), values: Record<string, string> = {':p': P, ':v': V, ':t': T, ':l': ids.line, ':s': '01a', ':m': ids.photo, ':o': 'o1', ':q': 'q1', ':k': 'k1', ':at': '0', ':what': 'mp4', ':kind': 'asset', ':file': THUMB, ':id': ids.photo, ':maker': 'qwen', ':model': 'qwen3-tts-vc-2026-01-22', ':key': 'ab'.repeat(24)};
  // 이 길들은 보낸 내용의 모양을 먼저 본다. 모양 때문에 막힌 것을 남의 것이라 막힌 것으로 세지 않게 맞는 내용을 보낸다
  const more: Record<string, Ask & {query?: string}> = {
    'PATCH /api/my-voices/:v': {body: {name: '바꾼 이름'}}, 'POST /api/my-voices/:v/clones': {body: {maker: 'qwen', model: values[':model'], heard: true, agreed: true}}, 'POST /api/my-voices/:v/try': {body: {maker: 'qwen', model: values[':model']}},
    'PATCH /api/templates/:t': {body: {name: '바꾼 이름'}}, 'GET /api/media/:p/image/:file': {}, 'GET /api/templates/:t/image/:file': {},
  };
  const routes = [...new Map(app.routes.map((r) => [`${r.method} ${r.path}`, r])).values()].filter((r) => r.path.startsWith('/api') && /:(p|v|t|key)\b/.test(r.path) && r.method !== 'ALL');
  assert.ok(routes.length > 70, `훑은 주소 ${routes.length}개`);
  let seen = 0;
  for (const {method, path: pattern} of routes) {
    const url = pattern.replace(/:\w+/g, (k) => (k === ':file' && /image/.test(pattern) ? IMAGE : values[k] ?? '1')), sent = more[`${method} ${pattern}`] ?? (['GET', 'DELETE'].includes(method) ? {} : {body: {}});
    // 그리기의 마지막 길은 몇 번째 바이트인지도 함께 본다
    const res = await ask('b', method === 'PUT' && url.includes('/render/') ? `${url}?at=0` : url, {method, ...sent}), text = await res.text();
    assert.equal(res.status, 404, `${method} ${pattern}: ${res.status} ${text.slice(0, 200)}`);
    clean(text, `${method} ${pattern}`);
    seen++;
  }
  console.log(`B가 A의 번호로 불러 404를 받은 주소 ${seen}개`);
  // 번호를 주소가 아니라 내용에 적는 것
  for (const [method, url, body] of [['POST', '/api/templates', {project: P, name: '가로챈 것'}], ['POST', '/api/shape', {project: P}]] as const) assert.equal((await ask('b', url, {method, body})).status, 404, url);
  assert.equal((await ask('b', '/api/trash/20270101-gone/restore', {method: 'POST'})).status, 404);
  assert.equal((await ask('b', '/api/trash/20270101-gone', {method: 'DELETE'})).status, 404);
  assert.deepEqual(printOf(A.dir), was);
});

test('완성 영상, 사진, 음성, 음악, 이미지, ZIP은 일부만 달라고 해도 B에게 열리지 않는다', async () => {
  for (const url of [...MEDIA(), `/api/media/${P}/keep.zip`]) for (const headers of [{}, {range: 'bytes=0-9'}] as Record<string, string>[]) {
    const res = await ask('b', url, {headers}), text = await res.text();
    assert.equal(res.status, 404, url);
    clean(text, url);
  }
  // 계정을 주소나 머리말에 적어 보내도 읽지 않는다
  for (const more of [`?account=${A.id}`, `?who=a`]) assert.equal((await ask('b', `/api/projects/${P}${more}`, {headers: {'x-account': A.id, 'x-user': 'a'}})).status, 404);
  for (const at of [`/api/projects/..%2f..%2f${A.id}%2fprojects%2f${P}`, `/api/media/..%2f..%2f${A.id}%2fprojects%2f${P}/film/mp4`, `/api/my-voices/..%2f..%2f${A.id}%2fvoices%2f${V}/sound`]) assert.equal((await ask('b', at)).status, 404, at);
});

test('B의 목록, 설정, 사용량, 템플릿, 목소리에 A의 것이 없다', async () => {
  for (const url of ['/api/home', '/api/settings', '/api/usage', '/api/templates', '/api/my-voices', '/api/scripts', '/api/templates/video', '/api/plan']) { const res = await ask('b', url), text = await res.text(); assert.equal(res.status, 200, url); clean(text, url); assert.ok(!text.includes(dir) && !text.includes(JSON.stringify(dir).slice(1, -1)), `${url}에 서버의 폴더가 나왔다`); }
  const mine = await json(await ask('a', '/api/usage')), other = await json(await ask('b', '/api/usage'));
  assert.ok(JSON.stringify(mine).includes('"calls":7'), 'A에게는 쓴 횟수가 보인다');
  assert.ok(!JSON.stringify(other).includes('"calls":7'));
  const keys = (await json(await ask('b', '/api/settings'))).ai.keys;
  assert.deepEqual(Object.values(keys).filter(Boolean), [], 'A나 운영자의 키가 있다고도 알리지 않는다');
  assert.equal((await json(await ask('b', '/api/settings'))).settings.interests.length, 0);
});

test('B의 AI 요청에는 B의 키만 나간다. 키가 없으면 A나 운영자의 키로 대신하지 않는다', async (t) => {
  t.mock.method(console, 'error', () => {});
  const id = inAccount(B, () => { files.writeSettings({...files.readSettings(), ai: PARTS}); return newProject('B의 영상', 'long').id; }), ideas = () => ask('b', `/api/projects/${id}/help`, {method: 'POST', body: {task: 'ideas'}});
  ai.got.length = 0;
  assert.equal((await ideas()).status, 409, '키가 없다고 알린다');
  assert.equal(ai.got.length, 0, '아무 곳에도 보내지 않는다');
  for (const name of ['gemini', 'qwen']) assert.equal((await ask('b', `/api/settings/keys/${name}/check`, {method: 'POST'})).status, 409);
  inAccount(B, () => files.saveEnv('GEMINI_FREE_KEY', KEYS.gemini));
  const res = await ideas();
  assert.equal(res.status, 200, await res.text());
  assert.ok(ai.got.length > 0);
  for (const g of ai.got) { assert.equal(g.headers['x-goog-api-key'], KEYS.gemini); clean(JSON.stringify(g), '가짜 AI 회사가 받은 요청'); }
  // 사용량도 시킨 사람에게만 쌓인다
  assert.ok(fs.readFileSync(path.join(B.dir, 'usage.jsonl'), 'utf8').includes(id));
  assert.ok(!fs.readFileSync(path.join(A.dir, 'usage.jsonl'), 'utf8').includes(id));
  // 운영자의 구독은 회원이 쓸 수 없다
  inAccount(B, () => files.writeSettings({...files.readSettings(), ai: {main: {maker: 'claude', model: 'sonnet'}, light: {maker: 'claude', model: 'sonnet'}, custom: null}}));
  const calls = path.join(dir, 'calls.jsonl'), refused = await ideas();
  assert.deepEqual([refused.status, fs.existsSync(calls)], [409, false]);
  assert.match(await refused.text(), /Claude 구독이 연결되어 있지 않습니다/);
  assert.deepEqual(await inAccount(B, async () => [lastPlan(), (await refreshPlan()).limits]), [null, null]);
  assert.equal(fs.existsSync(calls), false, '구독의 비율도 묻지 않는다');
});

test('B가 받은 백업에는 B의 것만 있다. 주인의 백업에도 회원의 것이 없고, 운영자의 명령에는 키 말고 모두 있다', async () => {
  const pack = async (who: string) => { const res = await ask(who, '/api/backup.tar'); assert.equal(res.status, 200); return Buffer.from(await res.arrayBuffer()).toString('latin1'); }, coded = (s: string) => Buffer.from(s).toString('latin1');
  const [a, b, owner] = [await pack('a'), await pack('b'), await pack('owner')];
  assert.ok(a.includes(P) && a.includes(coded('비밀제목AAA')), 'A의 백업에는 A의 것이 있다');
  for (const s of SECRETS) { assert.ok(!b.includes(coded(s)), `B의 백업에 ${s}`); assert.ok(!owner.includes(coded(s)), `주인의 백업에 ${s}`); }
  for (const key of [MINE.gemini, MINE.tavily, KEYS.gemini]) assert.ok(!a.includes(key) && !b.includes(key), '자기 키도 넣지 않는다');
  assert.ok(owner.includes(coded('주인의 영상')));
  const names: string[] = [];
  for await (const item of itemsOf(DATA)) names.push(item.name);
  assert.ok(names.includes(`users/${A.id}/projects/${P}/project.json`) && names.some((n) => n.startsWith(`users/${B.id}/projects/`)));
  assert.deepEqual(names.filter((n) => /keys\.env|완성본/.test(n)), []);
});

test('A가 얻은 금액 확인 번호를 B가 쓸 수 없고, 써 보아도 A의 번호는 살아 있다', async () => {
  const id = '20270101-same', paid = {main: {maker: 'openai', model: 'gpt-6.2-sol'}, light: {maker: 'openai', model: 'gpt-6.2-sol'}, custom: null} as const;
  for (const who of [A, B]) { put(who, id, who === A ? '비밀제목AAA' : 'B의 같은 번호'); inAccount(who, () => { files.writeSettings({...files.readSettings(), ai: paid}); files.saveEnv('OPENAI_KEY', KEYS.openai); }); }
  const press = (who: string, token?: string) => ask(who, `/api/projects/${id}/job`, {method: 'POST', body: {kind: 'script'}, headers: token ? {'x-pay': token} : {}}), first = await press('a');
  assert.equal(first.status, 402);
  const token = (await json(first)).error.quote.id as string, stolen = await press('b', token);
  assert.equal(stolen.status, 402, 'B가 같은 일을 시켜도 자기 금액을 먼저 본다');
  assert.notEqual((await json(stolen)).error.quote.id, token);
  assert.equal((await press('a', token)).status, 202);
  assert.equal((await press('a', token)).status, 402, '한 번만 쓸 수 있다');
  for (const who of [A, B]) inAccount(who, () => files.writeSettings({...files.readSettings(), ai: PARTS}));
});

/** 알림을 열어 두고 받은 글을 모두 모은다 */
async function hear(who: string) {
  const res = await ask(who, '/api/events'), reader = res.body!.pipeThrough(new TextDecoderStream()).getReader(), box = {text: '', ended: false, last: () => JSON.parse(box.text.trim().split('\n').filter((l) => l.startsWith('data: ')).at(-1)!.slice(6)) as import('../src/server/jobs.ts').News, stop: () => reader.cancel()};
  void (async () => { for (;;) { const {value, done} = await reader.read(); if (done) break; box.text += value; } })().catch(() => {}).finally(() => { box.ended = true; });
  return box;
}

test('A가 영상을 만드는 동안 B는 대본을 쓰고, B의 알림에는 A의 것이 없다. 같은 번호의 작업을 B가 중지해도 A의 것은 계속 돈다', async () => {
  const id = '20270101-same', start = (who: string, kind: string) => ask(who, `/api/projects/${id}/job`, {method: 'POST', body: {kind}}), a = await hear('a'), b = await hear('b');
  open = Promise.withResolvers();
  // 영상 만들기를 누를 때의 확인은 다른 시험이 본다. 여기서는 바로 작업을 세운다
  const render: Runner = (work) => jobs.heavyPart(work, 'render', () => hold(work));
  inAccount(A, () => jobs.startJob(id, 'render', render));
  await until(() => a.text.includes('비밀 작업 A'), 'A의 알림');
  assert.equal((await start('b', 'script')).status, 202);
  await until(async () => (await json(await ask('b', `/api/projects/${id}`))).job?.state === 'done', 'B의 대본');
  assert.equal((await json(await ask('a', `/api/projects/${id}`))).job.state, 'running');
  // B도 만들려고 하면 몇 명이 앞에 있는지만 안다
  inAccount(B, () => jobs.startJob(id, 'render', render));
  await until(() => b.text.includes('"ahead":1'), 'B의 차례');
  inAccount(C, () => { put(C, '20270101-cccc', 'C의 영상'); jobs.startJob('20270101-cccc', 'render', render); });
  await until(() => inAccount(C, () => files.readJob('20270101-cccc'))?.ahead === 2, 'C의 차례');
  // 같은 번호의 영상을 B가 중지하고, 휴지통에 넣고, 되돌린다
  assert.equal((await ask('b', `/api/projects/${id}/job`, {method: 'DELETE'})).status, 200);
  assert.equal((await json(await ask('b', `/api/projects/${id}`))).job.state, 'canceled');
  await until(() => inAccount(C, () => files.readJob('20270101-cccc'))?.ahead === 1, 'B가 빠진 뒤의 C');
  assert.equal((await ask('b', `/api/projects/${id}/trash`, {method: 'POST'})).status, 200);
  assert.equal((await ask('b', `/api/trash/${id}/restore`, {method: 'POST'})).status, 200);
  assert.equal((await json(await ask('a', `/api/projects/${id}`))).job.state, 'running');
  assert.equal((await ask('a', `/api/projects/${id}/trash`, {method: 'POST'})).status, 409, 'A는 자기 작업이 끝나야 옮긴다');
  await wait(1200);
  assert.ok(!/비밀|aaaa/.test(b.text), `B의 알림에 A의 것이 있다: ${b.text}`);
  assert.equal(a.last().job?.project, id);
  // 로그아웃하면 열려 있던 알림도 끊긴다
  out.add('b');
  inAccount(B, () => jobs.tell(id));
  await until(() => b.ended, 'B의 알림이 끊기기');
  out.delete('b');
  open.resolve();
  await until(async () => (await json(await ask('a', `/api/projects/${id}`))).job.state === 'done', 'A의 끝');
  await until(() => inAccount(C, () => files.readJob('20270101-cccc'))?.state === 'done', 'C의 끝');
  assert.equal(heavy.isHeavyBusy(), false);
  await a.stop();
});

test('한꺼번에 알려도 저마다 자기 것만 받고, 모아 보내는 것도 섞이지 않는다', async () => {
  // 앞의 시험이 알린 뒤 쉬는 시간이 끝나기를 기다린다
  await wait(1100);
  const got = {a: [] as string[], b: [] as string[]}, leave = [jobs.listen(A, (n) => got.a.push(...n.changed)), jobs.listen(B, (n) => got.b.push(...n.changed))];
  for (let i = 0; i < 50; i++) { inAccount(A, () => jobs.tell(`a${i}`)); inAccount(B, () => jobs.tell(`b${i}`)); }
  await wait(1300);
  for (const stop of leave) stop();
  for (const [who, x] of [[A, 'a'], [B, 'b']] as const) {
    const mine = Array.from({length: 50}, (_, i) => `${x}${i}`), rest = [...new Set(got[x])].filter((n) => !mine.includes(n));
    assert.deepEqual(mine.filter((n) => !got[x].includes(n)), []);
    // PC가 바쁘면 앞의 시험이 알린 것이 늦게 오기도 한다. 그것도 자기 영상이어야 한다
    assert.deepEqual(rest.filter((n) => !fs.existsSync(path.join(who.dir, 'projects', n))), [], `${x}에게 온 남의 것`);
  }
});

test('한 사람은 줄에 하나만 세우고, 기다리다 그만두면 빠진다. 무거운 일 안에서 또 불러도 멈추지 않는다', async () => {
  const gate = Promise.withResolvers<void>(), order: string[] = [], run = (who: Account, name: string, more: Parameters<typeof heavy.inHeavy>[1] = {}) => inAccount(who, () => heavy.inHeavy(async () => { order.push(name); if (name === 'a1') await gate.promise; }, more));
  const first = run(A, 'a1'), stop = new AbortController(), counts: number[] = [], second = run(B, 'b1', {signal: stop.signal}), third = run(C, 'c1', {onWait: (n) => counts.push(n)}), more = run(A, 'a2');
  await assert.rejects(run(A, 'a3', {once: true}), /앞서 시작한 작업/);
  stop.abort(new Error('그만'));
  await assert.rejects(second, /그만/);
  gate.resolve();
  await Promise.all([first, third, more]);
  assert.deepEqual([order, counts], [['a1', 'c1', 'a2'], [2, 1]]);
  assert.equal(await inAccount(A, () => heavy.inHeavy(() => heavy.inHeavy(async () => 'ok'))), 'ok');
  await assert.rejects(inAccount(A, () => heavy.inHeavy(async () => { throw new Error('실패'); })), /실패/);
  assert.equal(heavy.isHeavyBusy(), false, '실패해도 다음 차례로 넘어간다');
});

test('올리다 그만두면 바꾸던 ffmpeg도 꺼지고 조각이 남지 않는다. 너무 오래 걸려도 끈다', async (t) => {
  for (const what of ['file', 'bytes'] as const) t.mock.property(MEMBER, what, 1024 ** 3);
  const big = path.join(dir, 'big.mov'), assets = path.join(B.dir, 'projects/20270101-same/assets'), was = fs.readdirSync(assets).sort();
  // 브라우저가 재생하지 못하는 옛 형식이라 H.264로 바꿔야 한다
  await ff('ffmpeg', ['-y', '-v', 'error', '-stream_loop', '20', '-i', path.join(import.meta.dirname, '../samples/space-sandwich/assets/clip-launch.mp4'), '-t', '40', '-an', '-vf', 'scale=1280:720', '-c:v', 'prores_ks', '-profile:v', '0', big]);
  const real = RenderInternals.callFf, tasks: {args: string[]; task: ReturnType<typeof real>}[] = [];
  t.mock.method(RenderInternals, 'callFf', (o: Parameters<typeof real>[0]) => { const task = real(o); tasks.push({args: o.args.map(String), task}); return task; });
  const turning = () => tasks.find((x) => x.args.includes('libx264')), put = (signal?: AbortSignal) => ask('b', `/api/projects/20270101-same/files?name=big.mp4&allowed=1`, {method: 'PUT', raw: fs.readFileSync(big), signal});
  const stop = new AbortController(), sent = put(stop.signal).catch((e: unknown) => e);
  await until(() => Boolean(turning()), '바꾸기 시작', 30_000);
  await wait(300);
  const {task} = turning()!;
  assert.equal(task.exitCode, null, '아직 바꾸는 중이다');
  stop.abort();
  const end = await task.then(() => null, (e: {signal?: string}) => e);
  assert.ok(end, '스스로 끝난 것이 아니라 꺼졌다');
  await sent;
  await until(() => !heavy.isHeavyBusy(), '차례를 넘기기');
  await until(() => String(fs.readdirSync(assets).sort()) === String(was), '조각 지우기');
  tasks.length = 0;
  t.mock.property(media.limits, 'convert', 0.3);
  const late = await put();
  assert.equal(late.status, 415);
  assert.match(await late.text(), /너무 오래 걸려/);
  assert.deepEqual(fs.readdirSync(assets).sort(), was);
});

test('그리는 구간의 암호를 알아도 B는 열지 못하고, 숨은 화면은 그 영상의 것만 연다', async (t) => {
  const key = {value: '', pass: ''}, seen: Record<string, number> = {}, inside = (at: string, cookie: string, more: RequestInit = {}) => app.fetch(new Request(`http://127.0.0.1:${PORT}${at}`, {...more, headers: {host: `127.0.0.1:${PORT}`, cookie, ...more.headers}}));
  t.mock.method(chromium, 'launchPersistentContext', async () => ({
    addCookies: async (all: {name: string; value: string}[]) => { key.value = all.find((c) => c.name === film.ROOM)!.value; key.pass = all.find((c) => c.name === film.PASS)!.value; }, close: async () => {},
    pages: () => [{on: () => {}, once: () => {}, exposeFunction: async () => {}, evaluate: async () => {}, goto: async () => {
      const room = `/api/render/${key.value}`, both = `${film.PASS}=${PASS_OF_APP()}; ${film.ROOM}=${key.value}`;
      seen['B가 읽기'] = (await ask('b', room)).status;
      seen['B가 쓰기'] = (await ask('b', `${room}?at=0`, {method: 'PUT', raw: 'x'})).status;
      seen['암호 없이'] = (await inside(room, `${film.ROOM}=${key.value}`)).status;
      seen['구간 없이'] = (await inside(`/api/media/${P}/film/mp4`, `${film.PASS}=${PASS_OF_APP()}`)).status;
      seen['그 구간'] = (await inside(room, both)).status;
      seen['그 영상'] = (await inside(`/api/media/${P}/asset/${ids.photo}`, both)).status;
      seen['같은 사람의 다른 영상'] = (await inside(`/api/media/20270101-same/asset/${ids.photo}`, both)).status;
      seen['다른 구간'] = (await inside(`/api/render/${'cd'.repeat(24)}`, both)).status;
      seen['설정'] = (await inside('/api/settings', both)).status;
    }}],
  }) as never);
  // 앱마다 켤 때 새로 정하는 암호라 밖에서는 모른다. 이 앱이 영상을 만들 때 넘기는 것을 가로챈다
  const PASS_OF_APP = () => pass, pass = await passOf(t);
  const part = path.join(dir, 'part.mp4');
  await inAccount(A, () => film.drawPart({origin: `http://127.0.0.1:${PORT}`, pass}, P, {} as never, {first: 0, last: 1}, part, new AbortController().signal, () => {}));
  assert.deepEqual(seen, {'B가 읽기': 404, 'B가 쓰기': 404, '암호 없이': 403, '구간 없이': 403, '그 구간': 200, '그 영상': 200, '같은 사람의 다른 영상': 403, '다른 구간': 403, '설정': 403});
  assert.equal((await inside(`/api/media/${P}/asset/${ids.photo}`, `${film.PASS}=${pass}; ${film.ROOM}=${key.value}`)).status, 403, '다 그리면 닫힌다');
});
/** 문은 암호의 값을 알려 주지 않는다. 시험에서는 견주는 순간의 글을 본다 */
async function passOf(t: import('node:test').TestContext): Promise<string> {
  const from = t.mock.method(Buffer, 'from');
  await app.fetch(new Request(`http://127.0.0.1:${PORT}/api/home`, {headers: {host: `127.0.0.1:${PORT}`, cookie: `${film.PASS}=${'z'.repeat(64)}`}}));
  const all = from.mock.calls.map((c) => String(c.arguments[0])), found = all.find((x) => /^[0-9a-f]{64}$/.test(x));
  from.mock.restore();
  assert.ok(found);
  return found;
}

test('자료는 브라우저에 남지 않고, 잠깐 남는 사진과 영상도 다른 로그인에는 나오지 않는다. 로그아웃하면 지우라고 한다', async () => {
  for (const url of [`/api/projects/${P}`, '/api/home', '/api/settings', ...MEDIA()]) { const res = await ask('a', url); await res.arrayBuffer(); const kept = res.headers.get('cache-control') ?? ''; assert.match(res.headers.get('vary') ?? '', /cookie/i, url); assert.ok(MEDIA().includes(url) ? /no-store|private/.test(kept) : kept === 'no-store', `${url} ${kept}`); }
  const {makeLogin, makeHash, hashOf} = await import('../src/server/login.ts'), real = makeLogin({hash: hashOf(await makeHash('초록 기린이 계단을 오른다 9'))!, secret: randomBytes(32).toString('hex')}, path.join(dir, 'login.json'));
  const headers = new Headers(), c = {req: {raw: new Request('http://x'), header: () => undefined, url: 'https://x/'}, header: (k: string, v: string) => { headers.append(k, v); }};
  real.leave(c as never, {id: 'x', born: 0, until: 1, account: OWNER}, false);
  assert.match(headers.get('clear-site-data')!, /"cache", "storage"/);
});

test('두 사람이 동시에 200번씩 저장해도 서로의 폴더에 들어간 것이 없다', async (t) => {
  t.mock.property(MEMBER, 'videos', 100);
  const id = '20270101-same', save = async (who: string, i: number) => { const res = await ask(who, `/api/projects/${id}`, {method: 'PATCH', body: {detail: `${who}의 글 ${i}`}}); assert.equal(res.status, 200); assert.equal((await json(res)).project.detail, `${who}의 글 ${i}`); }, made = (who: string) => ask(who, '/api/projects', {method: 'POST', body: {topic: `${who}의 새 영상`, format: 'long'}});
  await Promise.all(Array.from({length: 200}, (_, i) => [save('a', i), save('b', i)]).flat());
  await Promise.all(Array.from({length: 10}, () => [made('a'), made('b')]).flat());
  for (const [who, name] of [[A, 'a'], [B, 'b']] as const) {
    const all = fs.readdirSync(path.join(who.dir, 'projects')).map((p) => fs.readFileSync(path.join(who.dir, 'projects', p, 'project.json'), 'utf8')), other = name === 'a' ? 'b' : 'a';
    assert.equal(all.filter((x) => x.includes(`${name}의 새 영상`)).length, 10);
    assert.ok(!all.some((x) => x.includes(`${other}의 `)), name);
  }
});

test('서버를 다시 켜면 모든 사람의 멈춘 작업이 "중단됨"이 된다', () => {
  const id = '20270101-same';
  for (const who of [A, B]) inAccount(who, () => files.writeJob(id, {...files.readJob(id)!, state: 'running'}));
  tidy();
  assert.deepEqual(allAccounts().map((x) => x.id).sort(), [A.id, B.id, C.id, OWNER.id].sort());
  for (const who of [A, B]) assert.equal(inAccount(who, () => files.readJob(id))!.state, 'interrupted');
});

test('서버가 꺼질 때 기다리던 사람의 작업도 "중단됨"이 된다', async () => {
  const id = '20270101-same', run: Runner = (work) => jobs.heavyPart(work, 'render', () => hold(work));
  open = Promise.withResolvers();
  for (const who of [A, B]) inAccount(who, () => jobs.startJob(id, 'render', run));
  await until(() => inAccount(B, () => files.readJob(id))?.ahead === 1, 'B의 차례');
  await jobs.closeJobs();
  for (const who of [A, B]) assert.equal(inAccount(who, () => files.readJob(id))!.state, 'interrupted');
  assert.equal((await ask('b', `/api/projects/${id}/job`, {method: 'POST', body: {kind: 'research'}})).status, 409);
});
