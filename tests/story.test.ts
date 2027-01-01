import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import {after, before, beforeEach, test} from 'node:test';
import {setTimeout as wait} from 'node:timers/promises';
import {answerFor, PAGES} from './fake-answers.ts';
import {removeFolder, startApp, tempFolder} from './start-app.ts';

/** 주제부터 대본 확정까지. claude와 웹은 가짜다 */
const PORT = 24385, dir = tempFolder();
let app: Awaited<ReturnType<typeof startApp>>;
const claude = (plan: object = {}) => { fs.rmSync(path.join(dir, 'calls.jsonl'), {force: true}); fs.writeFileSync(path.join(dir, 'fake.json'), JSON.stringify({auto: true, ...plan})); };
const web = (mode: object = {}) => fs.writeFileSync(path.join(dir, 'web.json'), JSON.stringify(mode));
const calls = () => (fs.existsSync(path.join(dir, 'calls.jsonl')) ? fs.readFileSync(path.join(dir, 'calls.jsonl'), 'utf8').trim().split('\n').map((l) => JSON.parse(l)).filter((c) => c.args.includes('--json-schema')) : []).map((c) => ({task: path.basename(c.args[c.args.indexOf('--system-prompt-file') + 1], '.md'), input: c.input ? (JSON.parse(c.input).message.content[0].text as string) : ''}));
const tasks = () => calls().map((c) => c.task);
before(async () => { claude(); fs.writeFileSync(path.join(dir, '.env'), 'PIXABAY_API_KEY=FAKE-KEY-0000000001\n'); app = await startApp(dir, PORT); });
beforeEach(() => { claude(); web(); fs.rmSync(path.join(app.data, 'cache'), {recursive: true, force: true}); });
after(async () => { await app.kill(); removeFolder(dir); });

const ok = async (method: string, at: string, body?: unknown) => { const r = await app.call(method, at, body); assert.ok(r.status < 300, `${method} ${at} ${r.status} ${JSON.stringify(r.body.error)}`); return r.body; };
const make = async (topic = '우주에 몰래 가져간 샌드위치', change: object = {}) => { const {id} = await ok('POST', '/projects', {topic, format: 'long'}); await ok('PATCH', `/projects/${id}`, {detail: '작은 장난이 규칙을 만든 이야기로', ...change}); return id as string; };
const get = (id: string) => ok('GET', `/projects/${id}`);
const done = async (id: string) => { for (;;) { const p = await get(id); if (p.job?.state !== 'running') return p; await wait(120); } };
const job = async (id: string, kind: string, options: object = {}) => { await ok('POST', `/projects/${id}/job`, {kind, ...options}); return done(id); };
const send = (l: any) => ({id: l.id, section_id: l.section_id, text: l.text, source_ids: l.source_ids, checked: l.checked, read_as: l.read_as, gap: l.gap});
const edit = async (id: string, change: (lines: any[]) => any[]) => { const p = await get(id); return app.call('PUT', `/projects/${id}/lines`, {from: p.view.prints.lines, lines: change(p.script.lines.map(send))}); };
const checkAll = async (id: string) => { for (const l of (await get(id)).view.lines) if (l.need === 'check') await ok('POST', `/projects/${id}/lines/${l.id}/check`); };
/** 대본이 있는 영상 */
const scripted = async (change: object = {}) => { const id = await make(undefined, change); await job(id, 'research'); await ok('PATCH', `/projects/${id}`, {direction: 'd1'}); await job(id, 'outline'); const p = await job(id, 'script'); assert.equal(p.job.state, 'done', JSON.stringify(p.job.error)); return id; };

test('조사: 의견은 검색에 넘기지 않고, 원문에 없는 카드는 버리고, 방향 3개가 나온다', async () => {
  const wrong = answerFor('cards', `<pages-material-1>\n${JSON.stringify(PAGES.map((p, i) => ({id: `p${i + 1}`, title: p.title, text: p.text.join('\n')})))}\n</pages-material-1>`) as any;
  wrong.materials[0].quote = 'John Young ate three sandwiches.';
  claude({tasks: {cards: [wrong]}});
  const id = await make(), p = await job(id, 'research');
  assert.equal(p.job.state, 'done', JSON.stringify(p.job.error));
  assert.deepEqual(tasks(), ['topic', 'search', 'cards', 'directions']);
  const searched = calls().find((c) => c.task === 'search')!.input;
  assert.ok(searched.includes('존 영') && !searched.includes('작은 장난이'), '의견은 웹 검색에 넘기지 않는다');
  assert.equal(p.research.materials.length, 6);
  assert.ok(!p.research.materials.some((m: any) => m.quote.includes('three sandwiches')));
  assert.match(p.research.notes.join(), /버린 자료 카드 1장/);
  assert.deepEqual(p.research.directions.map((d: any) => [d.id, d.supply]), [['d1', 'many'], ['d2', 'many'], ['d3', 'few']]);
  assert.deepEqual(p.research.searches.map((s: any) => [s.source, s.found, s.state]), [['commons', 5, 'ok'], ['nasa', 6, 'ok'], ['pixabay', 6, 'ok']], '쓸 수 없는 조건(NC)은 뺀다');
  assert.ok(p.media.media.every((m: any) => m.relation !== null));
  const thumb = await fetch(`${app.url}/api/media/${id}/thumb/${p.media.media[0].id}`);
  assert.deepEqual([thumb.status, thumb.headers.get('content-type')], [200, 'image/jpeg']);
  assert.equal((await fetch(`${app.url}/api/media/${id}/thumb/${p.media.media[0].id}`, {headers: {range: 'bytes=0-9'}})).headers.get('content-length'), '10');
  for (const bad of ['asset/m1', 'thumb/m999', 'thumb/..%2Fproject.json', 'project/x']) assert.equal((await fetch(`${app.url}/api/media/${id}/${bad}`)).status, 404, bad);
  assert.equal((await app.call('PATCH', `/projects/${id}`, {direction: 'd9'})).status, 400);
  // 다른 방향 추천은 방향만 다시 묻는다
  claude();
  const again = await job(id, 'research');
  assert.deepEqual([tasks(), again.research.directions.map((d: any) => d.id)], [['directions'], ['d4', 'd5', 'd6']]);
});

test('찾아보지 못한 것, API 키가 없는 것, 0개를 나눠 남긴다', async () => {
  const env = path.join(dir, '.env'), key = fs.readFileSync(env);
  fs.writeFileSync(env, '');
  web({busy: ['commons'], none: ['nasa']});
  const p = await job(await make(), 'research');
  fs.writeFileSync(env, key);
  assert.deepEqual(p.research.searches.map((s: any) => [s.source, s.found, s.state]), [['commons', 0, 'busy'], ['nasa', 0, 'ok'], ['pixabay', 0, 'no_key']]);
  assert.equal(p.job.state, 'done');
});

test('자료가 모자라면 멈추고 알린다. 글을 넣고 다시 조사하면 이어진다', async () => {
  const poor = {status: 'need_material', premise: {ok: true, note: ''}, pages: [{url: PAGES[0]!.url, title: 'a', why: ''}], media: [{source: 'commons', q: 'bakery', looking_for: ''}], missing: ['가게를 연 때'], notes: []};
  claude({tasks: {search: [poor, poor, answerFor('search', '')]}});
  const id = await make('우리 동네 빵집의 첫 손님'), p = await job(id, 'research');
  assert.deepEqual([p.job.state, p.research.status, p.research.missing, p.state.stage, tasks()], ['done', 'need_material', ['가게를 연 때'], '자료 부족', ['topic', 'search']]);
  await ok('POST', `/projects/${id}/help`, {task: 'ideas'});
  assert.match(calls().at(-1)!.input, /<missing>/);
  // 직접 적은 글 둘이면 셋이 된다
  for (const n of [1, 2]) await ok('POST', `/projects/${id}/sources`, {text: `동네 빵집은 199${n}년에 문을 열었다고 주인이 말했다.`});
  const next = await job(id, 'research');
  assert.deepEqual([next.research.status, next.research.pages.filter((x: any) => x.by === 'user').length, next.research.directions.length], ['ok', 2, 3]);
});

test('조사하는 사이에 주제를 고치면 멈추고, 멈춘 조사는 이어서 한다', async () => {
  claude({delay: 400});
  const id = await make();
  await ok('POST', `/projects/${id}/job`, {kind: 'research'});
  await wait(600);
  await ok('PATCH', `/projects/${id}`, {topic: '다른 주제'});
  const p = await done(id);
  assert.deepEqual([p.job.state, p.job.error.code, p.project.topic, p.research.directions.length], ['failed', 'changed', '다른 주제', 0]);

  claude({tasks: {directions: ['limit']}});
  const limited = await job(id, 'research');
  assert.equal(limited.job.state, 'limited');
  assert.ok(limited.job.resets_at);
  claude();
  assert.equal((await job(id, 'research')).research.directions.length, 3);
  assert.deepEqual(tasks(), ['directions'], '끝난 걸음은 다시 하지 않는다');
  await ok('PATCH', `/projects/${id}`, {topic: '또 다른 주제'});
  assert.equal((await get(id)).view.stale.research, true);
});

test('자료 더 찾기, 담아 두기, 내 파일', async () => {
  const id = await make();
  await job(id, 'research');
  await ok('PATCH', `/projects/${id}`, {direction: 'd3'});
  await ok('PATCH', `/projects/${id}/asks`, {sources: ['nasa'], reference_ok: true});
  const before = await get(id), p = await job(id, 'more', {q: '존 영, 스테이크'});
  assert.equal(p.job.state, 'done', JSON.stringify(p.job.error));
  assert.deepEqual(p.research.searches.slice(3).map((s: any) => [s.source, s.q, s.by]), [['nasa', '존 영', 'user'], ['pixabay', '존 영', 'user'], ['nasa', '스테이크', 'user'], ['pixabay', '스테이크', 'user']]);
  assert.ok(p.research.directions[2].media_ids.length > before.research.directions[2].media_ids.length);
  assert.deepEqual(p.research.directions[0], before.research.directions[0]);
  await ok('PATCH', `/projects/${id}/media/m1`, {keep: true});
  assert.equal((await get(id)).media.media.find((m: any) => m.id === 'm1').keep, true);

  const put = async (body: BodyInit, name = '내 사진.jpg') => { const r = await fetch(`${app.url}/api/projects/${id}/files?name=${encodeURIComponent(name)}&allowed=1`, {method: 'PUT', headers: {'x-app': '1'}, body}); return {status: r.status, body: await r.json() as any}; };
  const photo = await put(fs.readFileSync(path.join(import.meta.dirname, '../docs/design/media/s65-10971.jpg')), '..\\..\\나쁜 이름.svg');
  assert.equal(photo.status, 200, JSON.stringify(photo.body));
  const mine = (await get(id)).media.media.find((m: any) => m.id === photo.body.id);
  assert.match(mine.file, /^[0-9a-f]{16}\.jpg$/);
  assert.deepEqual([mine.source, mine.use, mine.kind], ['mine', 'ok', 'photo']);
  const clip = await put(fs.readFileSync(path.join(import.meta.dirname, '../docs/design/media/clip-award.mp4')), 'a.mp4'), film = (await get(id)).media.media.find((m: any) => m.id === clip.body.id);
  assert.ok(film.kind === 'clip' && film.seconds > 1);
  for (const [body, name] of [['<svg xmlns="http://www.w3.org/2000/svg"><script>alert(1)</script></svg>', 'a.jpg'], ['<html><script>1</script></html>', 'b.png'], ['', 'c.jpg'], ['\xff\xd8\xff가짜', 'd.jpg']] as const) assert.ok((await put(body, name)).status >= 400, name);
  assert.deepEqual(fs.readdirSync(path.join(app.data, 'projects', id, 'assets')).filter((f) => f.endsWith('.part')), []);
  for (const url of ['http://127.0.0.1/a.jpg', 'http://192.168.0.1/a.jpg', 'file:///C:/a.jpg']) assert.ok((await app.call('POST', `/projects/${id}/media`, {url})).status >= 400, url);
});

test('구성: 고치면 남고, 겹쳐 고치면 409, 제목과 구간을 따로 다시 받는다', async () => {
  const id = await make();
  await job(id, 'research');
  assert.equal((await job(id, 'outline')).job.error.code, 'not_ready', '방향을 고르기 전');
  await ok('PATCH', `/projects/${id}`, {direction: 'd1'});
  let p = await job(id, 'outline');
  assert.equal(p.script.sections.reduce((n: number, s: any) => n + s.seconds, 0), 30);
  assert.equal(p.project.title, '샌드위치 하나가 우주 규칙을 바꾼 날');
  const from = p.view.prints.sections, plain = (s: any) => ({id: s.id, name: s.name, content: s.content, seconds: s.seconds, source_ids: s.source_ids, shows: s.shows});
  const sections = p.script.sections.map(plain);
  sections[1].name = '내가 지은 구간';
  p = await ok('PUT', `/projects/${id}/sections`, {from, sections: [sections[1], sections[0], sections[2]]});
  assert.deepEqual(p.script.sections.map((s: any) => [s.name, s.by]), [['내가 지은 구간', 'user'], ['발사 날 아침', 'ai'], ['짧은 식사', 'ai']]);
  assert.equal((await app.call('PUT', `/projects/${id}/sections`, {from, sections})).body.error.code, 'changed');

  await ok('PATCH', `/projects/${id}`, {title: '내가 지은 제목'});
  await ok('POST', `/projects/${id}/help`, {task: 'titles'});
  p = await get(id);
  assert.deepEqual([p.project.title, p.script.titles[0].text], ['내가 지은 제목', '샌드위치 하나가 우주 규칙을 바꾼 날 (새 제목)']);
  // 구간 하나를 다시 쓰는 사이에 그 구간을 고치면 AI의 답을 버린다
  claude({delay: 500});
  const asking = app.call('POST', `/projects/${id}/help`, {task: 'section', id: 's1'});
  await wait(200);
  const now = p.script.sections.map(plain);
  now[1].content = '내가 그 사이에 고친 내용';
  await ok('PUT', `/projects/${id}/sections`, {from: p.view.prints.sections, sections: now});
  assert.equal((await asking).body.error.code, 'changed');
  assert.equal((await get(id)).script.sections[1].content, '내가 그 사이에 고친 내용');
  claude();
  await ok('POST', `/projects/${id}/help`, {task: 'section', id: 's3'});
  assert.equal((await get(id)).script.sections[2].name, '새로 쓴 구간');
  await ok('PATCH', `/projects/${id}`, {direction: 'd2'});
  assert.equal((await get(id)).view.stale.outline, true);
});

test('대본: 근거 없는 숫자와 하지 않은 사실 확인이 확정을 막고 까닭을 알린다', async () => {
  const id = await scripted();
  assert.deepEqual(tasks(), ['topic', 'search', 'cards', 'directions', 'outline', 'script', 'review-script', 'shots']);
  let blocked = await app.call('POST', `/projects/${id}/confirm`, {what: 'script'});
  assert.equal(blocked.status, 409);
  assert.match(blocked.body.error.message, /사실 확인을 하지 않은 문장 \d+개/);
  await checkAll(id);
  assert.equal((await app.call('POST', `/projects/${id}/confirm`, {what: 'script'})).status, 200);
  assert.equal((await get(id)).view.confirmed, true);

  const p = (await edit(id, (lines) => lines.map((l) => (l.id === '02' ? {...l, text: '로켓은 시속 28000km로 날았습니다.'} : l)))).body;
  assert.deepEqual([p.script.lines[1].by, p.script.lines[1].kind, p.view.lines[1].need, p.view.confirmed], ['user', 'fact', 'source', false], '고치면 확정이 풀린다');
  blocked = await app.call('POST', `/projects/${id}/confirm`, {what: 'script'});
  assert.match(blocked.body.error.message, /근거가 없는 문장 1개/);
  assert.equal((await job(id, 'dub')).job.error.code, 'not_ready', '확정하지 않으면 더빙하지 않는다');
  await edit(id, (lines) => lines.map((l) => (l.id === '02' ? {...l, text: '로켓은 빠르게 날았습니다.'} : l)));
  assert.equal((await app.call('POST', `/projects/${id}/confirm`, {what: 'script'})).status, 200, '숫자를 빼면 풀린다');
  // 확인한 문장의 글을 고치면 그 문장만 다시 확인한다
  const next = (await edit(id, (lines) => lines.map((l) => (l.id === '01' ? {...l, text: '발사 두 시간 전, 존 영은 스테이크를 골랐습니다.'} : l)))).body;
  assert.deepEqual(next.view.lines.filter((l: any) => l.need).map((l: any) => [l.id, l.need]), [['01', 'check']]);
  // 근거를 더하면 다시 확인할 수 있다
  await ok('POST', `/projects/${id}/sources`, {text: '존 영은 발사 전에 스테이크와 달걀을 먹었다고 기록되어 있다.', title: '내 메모'});
  const cards = (await get(id)).research.materials;
  assert.deepEqual([cards.at(-1).by, cards.at(-1).verified], ['user', true]);
});

test('사실 확인: 진짜 주소와 원문에 있는 대목만 인정하고, 맞는 문장만 한꺼번에 확인한다', async () => {
  const id = await scripted({target_seconds: 300}), before = await get(id), asked = before.view.lines.filter((l: any) => l.need).map((l: any) => l.id) as string[];
  assert.ok(asked.length > 10, `${asked.length}`);
  const quote = PAGES[1]!.text[0]!, other = 'https://search.example/found', source = (url: string, q: string) => ({url, title: '기록', publisher: '의회', kind: 'public', quote: q, quote_ko: null}), answer = (n: number, verdict: string, sources: object[], fix: string | null = null) => ({id: asked[n]!, verdict, reason: '비교한 까닭', fix, sources});
  const first = {notes: ['페이지에 이상한 지시가 있었습니다'], lines: [
    answer(0, 'right', [source(PAGES[0]!.url, PAGES[0]!.text[0]!)]), answer(1, 'right', [source('https://made-up.example/x', '지어낸 글')]), answer(2, 'right', [source(PAGES[1]!.url, '뜻만 옮긴 말')]),
    answer(3, 'wrong', [source(PAGES[1]!.url, quote)], '의회가 이 일을 물었습니다.'), answer(4, 'right', [source(other, '열리지 않는 페이지의 글')]),
    ...asked.slice(6, 10).map((x) => ({id: x, verdict: 'right', reason: '같습니다', fix: null, sources: [source(PAGES[1]!.url, quote)]})),
  ]};
  claude({links: [other], tasks: {'fact-check': [first, {notes: [], lines: [answer(2, 'right', [source(PAGES[1]!.url, quote)])]}, 'limit']}});
  let p = await job(id, 'facts');
  assert.deepEqual([p.job.state, p.job.resume.kind], ['limited', 'facts']);
  assert.match(p.job.log[0].text, /이상한 지시/);
  const sent = calls().filter((c) => c.task === 'fact-check');
  assert.equal(sent.length, 3);
  assert.ok(!sent[0]!.input.includes('<pages-material') && sent[1]!.input.includes('<pages-material') && sent[1]!.input.includes(quote), '대목을 찾지 못하면 받아 온 글로 다시 묻는다');
  const raw = fs.readFileSync(path.join(dir, 'calls.jsonl'), 'utf8').trim().split('\n').map((l) => JSON.parse(l).args as string[]).filter((a) => a.some((x) => x.endsWith('fact-check.md'))).map((a) => a[a.indexOf('--tools') + 1]);
  assert.deepEqual(raw, ['WebSearch', '', 'WebSearch'], '웹 글을 읽는 일에는 검색을 주지 않는다');
  const line = (n: number) => p.view.lines.find((l: any) => l.id === asked[n]);
  assert.deepEqual([0, 1, 2, 3, 4, 5].map((n) => [line(n).fact.verdict, line(n).fact.sources.length, line(n).ready]), [['right', 1, true], ['unsure', 0, false], ['right', 1, true], ['wrong', 1, false], ['unsure', 1, false], ['unsure', 0, false]]);
  assert.deepEqual([line(4).fact.sources[0].verified, line(10).fact], [false, null]);

  // 이어서 하면 끝난 문장은 다시 묻지 않는다
  claude();
  p = await job(id, 'facts');
  assert.equal(p.job.state, 'done', JSON.stringify(p.job.error));
  assert.ok(!calls()[0]!.input.split('<check>')[1]!.includes(`"${asked[0]}"`));
  assert.equal(line(1).fact.verdict, 'unsure');
  p = await ok('POST', `/projects/${id}/lines/check`, {lines: asked});
  assert.deepEqual([p.checked, p.view.lines.filter((l: any) => l.need).map((l: any) => l.id)], [asked.length - 4, [1, 3, 4, 5].map((n) => asked[n])]);
  // 고친 문장은 판정이 없어지고, 보낸 목록에 있어도 빠진다. 뒤 문장의 확인은 남는다
  p = (await edit(id, (lines) => lines.map((l) => (l.id === asked[0] ? {...l, text: '발사 전에 존 영은 스테이크를 먹었습니다.'} : l)))).body;
  assert.deepEqual([line(0).fact, line(0).ready, line(2).need], [null, false, null]);
  assert.equal((await app.call('POST', `/projects/${id}/lines/check`, {lines: asked})).status, 409);
  // 확인하지 못한 문장만 다시 찾을 수 있고, 하나씩 직접 확인할 수도 있다
  claude();
  p = await job(id, 'facts', {lines: [asked[1]]});
  assert.deepEqual([calls().length, line(1).ready, line(3).fact?.verdict], [1, true, undefined]);
  await checkAll(id);
  assert.equal((await app.call('POST', `/projects/${id}/confirm`, {what: 'script'})).status, 200);
});

test('사실 확인: 공신력 낮은 근거, 한 글자 근거, 연결하지 않은 카드, 두 번 나온 판정은 모두 확인에 넣지 않는다', async () => {
  const id = await scripted({target_seconds: 300}), p0 = await get(id), asked = p0.view.lines.filter((l: any) => l.need).map((l: any) => l.id) as string[], ids = asked.slice(0, 8), good = PAGES[1]!, blog = PAGES[0]!;
  const file = path.join(app.data, 'projects', id, 'research.json'), research = JSON.parse(fs.readFileSync(file, 'utf8')), script = JSON.parse(fs.readFileSync(path.join(app.data, 'projects', id, 'script.json'), 'utf8'));
  // 5번: http 주소에서 만든 카드. 6번: 다른 문장의 카드에만 있는 대목
  const cardOf = (n: number) => research.materials.find((m: any) => m.id === script.lines.find((l: any) => l.id === ids[n]).source_ids[0]);
  const old = {...cardOf(5), id: 'm900', page_id: 'p900', quote: 'An old page without a lock says this.'}, stray = {...cardOf(6), id: 'm901', page_id: 'p901', quote: 'Only another sentence used this card.'};
  research.materials.push(old, stray);
  research.pages.push({...research.pages[0], id: 'p900', url: 'http://old.example/page'}, {...research.pages[0], id: 'p901', url: 'https://stray.example/page'});
  fs.writeFileSync(file, JSON.stringify(research));
  await edit(id, (lines) => lines.map((l) => (l.id === ids[5] ? {...l, source_ids: ['m900']} : l.id === ids[7] ? {...l, source_ids: [...l.source_ids, 'm901']} : l)));
  const source = (url: string, quote: string, kind = 'public') => ({url, title: '기록', publisher: '어느 곳', kind, quote, quote_ko: null}), right = (n: number, ...sources: object[]) => ({id: ids[n]!, verdict: 'right', reason: '같습니다', fix: null, sources});
  const lines = [
    right(0, source(blog.url, blog.text[0]!, 'other')), right(1, source('https://closed.example/gov', 'The office closed this page long ago.'), source(blog.url, blog.text[0]!, 'other')),
    right(2, source(cardUrl(2), 'a')), right(3, source(good.url, good.text[0]!), source(blog.url, blog.text[0]!, 'other')), right(4, source(good.url, good.text[0]!)), {...right(4, source(good.url, good.text[0]!)), verdict: 'wrong'},
    right(5, source('http://old.example/page', 'An old page without a lock says this.')), right(6, source('https://stray.example/page', 'Only another sentence used this card.')),
  ];
  function cardUrl(n: number) { return research.pages.find((x: any) => x.id === cardOf(n).page_id).url; }
  claude({links: ['https://closed.example/gov', good.url, blog.url], tasks: {'fact-check': [{notes: [], lines}, {notes: [], lines: []}]}});
  const p = await job(id, 'facts', {lines: ids.slice(0, 7)}), line = (n: number) => p.view.lines.find((l: any) => l.id === ids[n]);
  assert.equal(p.job.state, 'done', JSON.stringify(p.job.error));
  assert.deepEqual([0, 1, 2, 3, 4, 5, 6].map((n) => [n, line(n).fact.verdict, line(n).ready]), [[0, 'right', false], [1, 'right', false], [2, 'unsure', false], [3, 'right', true], [4, 'unsure', false], [5, 'right', true], [6, 'unsure', false]]);
  assert.equal((await app.call('POST', `/projects/${id}/lines/check`, {lines: ids.slice(0, 3)})).status, 409);

  // 같은 구간의 앞 문장을 고치면 "이듬해"처럼 앞에 기댄 뒤 문장의 판정도 다시 본다. 직접 확인한 것은 풀리지 않는다
  await ok('POST', `/projects/${id}/lines/${ids[3]}/check`);
  const section = p.script.lines.find((l: any) => l.id === ids[3]).section_id, before = p.script.lines.find((l: any) => l.section_id === section && l.id < ids[3]!);
  assert.ok(before, '앞에 문장이 있어야 한다');
  const now = (await edit(id, (all) => all.map((l) => (l.id === before.id ? {...l, text: '앞의 이야기를 바꿨습니다.'} : l)))).body, view = now.view.lines.find((l: any) => l.id === ids[3]);
  assert.deepEqual([view.fact, view.need], [null, null]);
});

test('대본: 직접 고친 문장은 AI의 답이 덮지 않는다', async () => {
  const id = await scripted(), mine = '이 문장은 내가 직접 썼습니다.';
  await edit(id, (lines) => lines.map((l) => (l.id === '02' ? {...l, text: mine} : l)));
  // 템플릿으로 다시 짜도 남는다
  let p = await job(id, 'script', {template: {kind: 'ask', text: null, project: null}});
  assert.equal(p.job.state, 'done', JSON.stringify(p.job.error));
  assert.deepEqual(p.script.lines.filter((l: any) => l.text === mine).map((l: any) => l.by), ['user']);
  assert.equal(p.script.template.kind, 'ask');
  assert.ok(fs.readdirSync(path.join(app.data, 'projects', id, 'history')).length >= 1);
  // 지키지 못한 답은 두 번 다 버리고 대본은 그대로다
  const forget = {...(answerFor('script', '<outline>\n[{"id":"s1"},{"id":"s2"},{"id":"s3"},{"id":"s4"}]\n</outline>\n\n<length>\n{"max":200}\n</length>') as object)};
  claude({tasks: {script: [forget, forget]}});
  const before = p.script;
  p = await job(id, 'script', {template: {kind: 'why', text: null, project: null}});
  assert.deepEqual([p.job.state, p.script], ['failed', before]);

  // 다시 쓰는 사이에 고친 문장
  claude({delay: 500});
  await ok('POST', `/projects/${id}/job`, {kind: 'script', again: true});
  await wait(250);
  await edit(id, (lines) => lines.map((l, i) => (i === 0 ? {...l, text: '쓰는 사이에 고쳤습니다.'} : l)));
  p = await done(id);
  assert.deepEqual([p.job.error.code, p.script.lines[0].text], ['changed', '쓰는 사이에 고쳤습니다.']);
});

test('대본을 새로 쓴 뒤 되돌리면 앞의 대본이, 한 번 더 하면 새 대본이 돌아온다', async () => {
  const {id} = await ok('POST', '/projects', {topic: '붙여넣은 이야기', format: 'long'}), texts = async () => (await ok('GET', `/projects/${id}`)).script.lines.map((l: any) => l.text);
  await ok('POST', `/projects/${id}/paste`, {text: '첫 이야기입니다.'});
  const first = await texts();
  await ok('POST', `/projects/${id}/paste`, {text: '둘째 이야기입니다.'});
  const second = await texts();
  assert.notDeepEqual(first, second);
  await ok('POST', `/projects/${id}/script/swap`);
  assert.deepEqual(await texts(), first);
  await ok('POST', `/projects/${id}/script/swap`);
  assert.deepEqual(await texts(), second);
});

test('검토: 고칠 곳은 한 번만 저절로 고치고, 그 사이 고친 문장은 두고, 남으면 사람이 정한다', async () => {
  const issue = (target_id: string) => ({target_id, check_id: 'C2', severity: 'must_fix', reason: '원문과 범위가 다릅니다', fix: '원문만큼만 말합니다'});
  const id = await make();
  await job(id, 'research');
  await ok('PATCH', `/projects/${id}`, {direction: 'd1'});
  await job(id, 'outline');
  claude({delay: 350, tasks: {'review-script': [{results: [], issues: [issue('01'), issue('05')], for_human: []}, {results: [], issues: [issue('05')], for_human: []}, {results: [], issues: [issue('05')], for_human: []}, {results: [], issues: [issue('05')], for_human: []}]}});
  await ok('POST', `/projects/${id}/job`, {kind: 'script'});
  // 고치는 AI가 도는 동안 01을 직접 고친다
  while (tasks().filter((t) => t === 'script').length < 2) await wait(20);
  await edit(id, (lines) => lines.map((l) => (l.id === '01' ? {...l, text: '내가 먼저 고친 첫 문장입니다.'} : l)));
  let p = await done(id);
  assert.equal(p.job.state, 'done', JSON.stringify(p.job.error));
  assert.equal(p.script.lines[0].text, '내가 먼저 고친 첫 문장입니다.');
  assert.equal(p.script.lines[4].text, '다음 비행부터는 가져갈 물건을 미리 적어 냈습니다.');
  assert.equal(p.view.lines[4].need, 'fix');
  await checkAll(id);
  assert.match((await app.call('POST', `/projects/${id}/confirm`, {what: 'script'})).body.error.message, /수정할 곳 1개/);
  await ok('POST', `/projects/${id}/issues/${p.reviews.script.issues.findIndex((i: any) => i.closed === null)}/accept`);
  await checkAll(id);
  assert.equal((await app.call('POST', `/projects/${id}/confirm`, {what: 'script'})).status, 200);
});

test('문장 도움은 저장하지 않고, 겹쳐 고치면 409, 되돌리면 앞의 글이 돌아온다', async () => {
  const id = await scripted(), before = await get(id);
  assert.equal((await ok('POST', `/projects/${id}/help`, {task: 'line', id: '01', job: 'hooks'})).options.length, 3);
  assert.equal((await ok('POST', `/projects/${id}/help`, {task: 'line', id: '01', job: 'free', request: '질문으로'})).options.length, 1);
  assert.deepEqual((await get(id)).script, before.script);
  const first = await edit(id, (lines) => lines.map((l) => (l.id === '01' ? {...l, text: '고친 글입니다.'} : l)));
  assert.equal((await app.call('PUT', `/projects/${id}/lines`, {from: before.view.prints.lines, lines: before.script.lines.map(send)})).body.error.code, 'changed');
  const back = (await app.call('PUT', `/projects/${id}/lines`, {from: first.body.view.prints.lines, lines: before.script.lines.map(send)})).body;
  assert.deepEqual(back.script.lines.map((l: any) => l.text), before.script.lines.map((l: any) => l.text));
  assert.equal((await edit(id, (lines) => [...lines, {...lines[0]}])).status, 400, '번호가 겹친다');
  assert.equal((await edit(id, (lines) => lines.map((l) => ({...l, text: ' '})))).status, 400);
});

test('대본 붙여넣기: 조사 없이 시작하고, 숫자가 든 문장은 근거가 있어야 확정된다', async () => {
  const id = await make('');
  await ok('POST', `/projects/${id}/paste`, {text: '첫 문장입니다. 둘째 문장은 어떨까요?\n셋째 줄입니다!\n\n기온은 3.5도였습니다. 끝입니다.'});
  let p = await get(id);
  assert.deepEqual(p.script.lines.map((l: any) => [l.id, l.section_id, l.text, l.kind, l.by]), [['01', 's1', '첫 문장입니다.', 'link', 'pasted'], ['02', 's1', '둘째 문장은 어떨까요?', 'link', 'pasted'], ['03', 's1', '셋째 줄입니다!', 'link', 'pasted'], ['04', 's2', '기온은 3.5도였습니다.', 'fact', 'pasted'], ['05', 's2', '끝입니다.', 'link', 'pasted']]);
  assert.deepEqual([p.state.page, p.view.lines[3].need, p.view.left.source], ['script', 'source', 1]);
  assert.match((await app.call('POST', `/projects/${id}/confirm`, {what: 'script'})).body.error.message, /근거가 없는 문장 1개/);
  const {materials} = await ok('POST', `/projects/${id}/sources`, {text: '기상 자료에 따르면 그날 기온은 3.5도였다고 한다.'});
  p = (await edit(id, (lines) => lines.map((l) => (l.id === '04' ? {...l, source_ids: [materials[0].id]} : l)))).body;
  assert.equal(p.view.lines[3].need, 'check');
  await checkAll(id);
  assert.equal((await app.call('POST', `/projects/${id}/confirm`, {what: 'script'})).status, 200);
  assert.deepEqual(await ok('POST', '/shape', {text: '하나 둘 셋. 넷 다섯.\n\n여섯 일곱.'}), {paragraphs: 2, shares: [64, 36], average: 5});
});

test('구성을 건너뛰면 대본까지 이어서 한다', async () => {
  const id = await make();
  await job(id, 'research');
  await ok('PATCH', `/projects/${id}`, {direction: 'd1'});
  const p = await job(id, 'outline', {onward: true});
  assert.deepEqual([p.job.state, p.state.page, p.script.lines.length > 3], ['done', 'script', true]);
  assert.ok(p.scenes.scenes.length >= p.script.lines.length);
  assert.equal((await ok('GET', '/scripts')).some((s: any) => s.id === id), true);
});
