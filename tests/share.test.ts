import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {after, before, test} from 'node:test';

/**
 * 보기 전용 공유 (src/server/share.ts). 켜지 않은 것, 끈 것, 남의 것, 다시 만든 것이 열리지 않고, 열린 것에서 다른 자료가 새지 않는다.
 * 로그인 부품만 가짜이고 문(app.ts) 안쪽은 모두 진짜다.
 */
const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'studio-share-')), DATA = path.join(dir, 'data');
Object.assign(process.env, {SERVER_MODE: '1', DATA_DIR: DATA, TEMP: dir, TMP: dir});
delete process.env.ENV_FILE;
const {accountOf, inAccount, OWNER} = await import('../src/server/account.ts'), {createApp} = await import('../src/server/app.ts'), files = await import('../src/server/files.ts'), {copyExample, openExample} = await import('../src/server/example.ts'), {itemsOf} = await import('../src/server/backup.ts'), {isPage} = await import('../src/pages.ts');
const {PUBLIC} = await import('../src/server/limits.ts'), {outNow, spend} = await import('../src/server/outflow.ts');
const HOST = 'studio.example', A = accountOf('aaaaaaaaaaaaaaaa'), people = new Map([['a', A], ['owner', OWNER]]), logged: string[] = [];
const login = {
  who: async (c: any) => { const name = /who=(\w+)/.exec(c.req.header('cookie') ?? '')?.[1] ?? '', account = people.get(name); return account ? {id: name, born: 0, until: Infinity, account, email: `${name}@secret.example`} : null; },
  alive: () => true, enter: async () => { throw new Error('쓰지 않는다'); }, leave: () => true,
} as unknown as import('../src/server/login.ts').Login;
const app = createApp({ports: [24445], site: {url: new URL(`https://${HOST}`), port: 24445, login, log: (line) => logged.push(JSON.stringify(line))}});
type Ask = {method?: string; headers?: Record<string, string>; body?: unknown};
const ask = async (who: string | null, at: string, {method = 'GET', headers = {}, body}: Ask = {}) => app.fetch(new Request(`http://${HOST}${at}`, {method, ...(body !== undefined && {body: JSON.stringify(body)}), headers: {host: HOST, ...(who && {cookie: `who=${who}`}), ...(body !== undefined && {'content-type': 'application/json'}), ...(!['GET', 'HEAD'].includes(method) && {'x-app': '1', origin: `https://${HOST}`}), ...headers}}));
const json = async (res: Response) => (await res.json()) as any;
const change = (id: string, name: string, to: (d: any) => void, who = OWNER) => { const file = path.join(who.dir, 'projects', id, `${name}.json`), d = JSON.parse(fs.readFileSync(file, 'utf8')); to(d); fs.writeFileSync(file, JSON.stringify(d)); };
const turn = async (on: boolean, id = P) => { const res = await ask('owner', `/api/projects/${id}/share`, {method: on ? 'PUT' : 'DELETE'}), text = await res.text(); assert.equal(res.status, 200, text); return JSON.parse(text).share as {token: string; live: boolean} | null; };
/** 로그인하지 않은 사람에게 세 주소가 모두 같은 답인지 본다 */
const seen = async (token: string) => { const all = [`/s/${token}`, `/api/shared/${token}`, `/api/shared/${token}/film`], got = []; for (const at of all) { const res = await ask(null, at); await res.arrayBuffer(); got.push(res.status); } return got; };
const OPEN = [200, 200, 200], GONE = [404, 404, 404];
let P = '', MINE = '';

before(async () => {
  openExample();
  P = (await inAccount(OWNER, copyExample)).id;
  MINE = (await inAccount(A, copyExample)).id;
  // 새면 안 되는 것을 섞어 둔다
  change(P, 'research', (d) => { const at = d.materials[0]; d.pages.push({id: 'memo', url: null, title: '비밀메모제목', why: '', text: '비밀메모본문', by: 'user', state: 'ok'}); d.materials.push({...at, id: 'memo1', page_id: 'memo', quote: '비밀메모본문', publisher: '비밀메모발행처'}, {...at, id: 'unused', claim: '쓰지않은카드', quote: '쓰지않은인용'}); });
});
after(() => fs.rmSync(dir, {recursive: true, force: true, maxRetries: 5}));

test('처음에는 꺼져 있고, 공유하지 않은 영상은 로그인 없이 어느 길로도 열리지 않는다', async () => {
  assert.equal((await json(await ask('owner', `/api/projects/${P}/share`))).share, null);
  for (const at of [`/api/projects/${P}`, `/api/media/${P}/film/mp4`, `/api/projects/${P}/share`]) assert.equal((await ask(null, at)).status, 401, at);
  assert.deepEqual(await seen('A'.repeat(32)), GONE);
  assert.equal((await ask(null, `/s/${P}`)).status, 404);
});

test('켜면 192비트 주소가 생기고, 로그인 없이 영상과 근거와 출처를 본다. 검색과 저장을 막는다', async () => {
  const share = (await turn(true))!;
  assert.match(share.token, /^[A-Za-z0-9_-]{32}$/);
  assert.equal(Buffer.from(share.token, 'base64url').length * 8, 192);
  assert.deepEqual(await seen(share.token), OPEN);
  for (const at of [`/s/${share.token}`, `/api/shared/${share.token}`, `/api/shared/${share.token}/film`]) { const res = await ask(null, at); await res.arrayBuffer(); assert.match(res.headers.get('x-robots-tag') ?? '', /noindex/, at); assert.equal(res.headers.get('referrer-policy'), 'no-referrer'); assert.equal(res.headers.get('x-who'), null); }
  assert.equal((await ask(null, `/api/shared/${share.token}`)).headers.get('cache-control'), 'no-store');
  const page = await json(await ask(null, `/api/shared/${share.token}`));
  assert.deepEqual(Object.keys(page).sort(), ['credits', 'format', 'lines', 'made', 'notes', 'seconds', 'title']);
  assert.ok(page.lines.length > 5 && page.lines.some((l: any) => l.sources[0]?.url?.startsWith('https://') && l.sources[0].quote) && page.credits.length > 3);
  // 주소는 사이트 지도에도 처음 보내는 화면에도 적히지 않는다
  for (const at of ['/sitemap.xml', '/robots.txt', '/', `/s/${share.token}`]) { const text = await (await ask(null, at)).text(); assert.ok(!text.includes(share.token) && !text.includes(page.title), at); }
});

test('영상은 일부만 받을 수 있다. 아무것도 쓰지는 못한다', async () => {
  const {token} = (await turn(true))!, at = `/api/shared/${token}/film`, file = fs.readFileSync(path.join(OWNER.dir, 'projects', P, 'render/film.mp4'));
  const part = await ask(null, at, {headers: {range: 'bytes=100-199'}});
  assert.deepEqual([part.status, part.headers.get('content-range'), part.headers.get('accept-ranges'), part.headers.get('cache-control')], [206, `bytes 100-199/${file.length}`, 'bytes', 'no-store']);
  assert.ok(Buffer.from(await part.arrayBuffer()).equals(file.subarray(100, 200)));
  assert.equal((await ask(null, at, {headers: {range: `bytes=${file.length + 1}-`}})).status, 416);
  assert.equal((await ask(null, at, {method: 'HEAD'})).status, 200);
  for (const method of ['PUT', 'POST', 'PATCH', 'DELETE']) for (const to of [at, `/api/shared/${token}`, `/api/projects/${P}/share`]) assert.equal((await ask(null, to, {method})).status, 401, `${method} ${to}`);
});

test('번호, 폴더, 이메일, 편집 자료, 다른 영상, 직접 넣은 글과 파일 이름이 새지 않는다', async () => {
  await turn(false);
  const keep = ['project', 'script', 'research', 'media'].map((n) => [n, fs.readFileSync(path.join(OWNER.dir, 'projects', P, `${n}.json`), 'utf8')] as const), film = path.join(OWNER.dir, 'projects', P, 'render/film.json'), was = fs.readFileSync(film, 'utf8');
  change(P, 'project', (d) => { d.topic = '비밀주제'; d.detail = '비밀상세'; });
  change(P, 'script', (d) => { d.lines[0].source_ids = ['memo1']; d.notes = ['비밀노트']; });
  change(P, 'research', (d) => { d.materials[0].publisher = 'NASA someone@private.example C:\\Users\\hong\\file.txt /data/projects/x'; });
  // 완성한 영상의 출처에 직접 올린 파일이 있는 경우
  const d = JSON.parse(was);
  const view = (await import('../src/server/view.ts')), now = inAccount(OWNER, () => { const parts = view.partsOf(files.readProject(P)), v = view.viewOf(parts); return {from: v.film.from, credits: view.creditsOf(parts, v)}; });
  fs.writeFileSync(film, JSON.stringify({...d, from: now.from, credits: [...now.credits, {...now.credits[0], id: 'up', source: 'mine', title: '비밀파일이름.jpg', by: '홍길동 사진', url: 'https://drive.example/비밀파일', license: '사용 허락 확인함', ai: false}]}));
  const {token} = (await turn(true))!, text = await (await ask(null, `/api/shared/${token}`)).text(), page = JSON.parse(text);
  const script = inAccount(OWNER, () => files.readPart(P, 'script')), media = inAccount(OWNER, () => files.readPart(P, 'media'));
  for (const bad of [P, MINE, '비밀', '쓰지않은', 'secret.example', 'private.example', 'hong', 'owner', DATA, dir, JSON.stringify(dir).slice(1, -1), '/data/', '"from"', '"prompt"', ...media.media.flatMap((m) => (m.file ? [m.file] : []))]) assert.ok(!text.includes(bad), `공유한 것에 나왔다: ${bad}`);
  assert.deepEqual(page.lines[0].sources, [{name: '직접 준비한 자료', title: null, url: null, quote: null, ko: null}]);
  assert.ok(page.credits.some((c: any) => c.title === '직접 준비한 자료' && c.by === '홍길동 사진' && c.url === null));
  assert.equal(page.lines.length, script.lines.length);
  // 공유 주소로 다른 자료의 문이 열리지 않는다
  for (const at of [`/api/shared/${token}/srt`, `/api/shared/${token}/asset/breakfast`, `/api/shared/${token}/../../projects/${P}`, `/api/media/${P}/thumb/breakfast`, '/api/home', `/api/projects/${P}`, `/api/media/${P}/film/mp4`]) { const res = await ask(null, at, {headers: {'x-share': token, referer: `https://${HOST}/s/${token}`}}); assert.equal(res.status, 401, at); }
  for (const at of ['..%2f..%2fkeys', `${token}%00`, `${token}.json`, `${token}x`, token.slice(0, 31), '%2e%2e']) { const res = await ask(null, `/api/shared/${at}`); assert.ok([401, 404].includes(res.status), `${at} ${res.status}`); }
  await turn(false);
  for (const [n, raw] of keep) fs.writeFileSync(path.join(OWNER.dir, 'projects', P, `${n}.json`), raw);
  fs.writeFileSync(film, was);
});

test('끄면 바로 없는 주소가 되고, 다시 켜면 새 주소다', async () => {
  const {token} = (await turn(true))!;
  assert.deepEqual(await seen(token), OPEN);
  assert.equal(await turn(false), null);
  assert.deepEqual(await seen(token), GONE);
  const next = (await turn(true))!;
  assert.notEqual(next.token, token);
  assert.deepEqual([await seen(token), await seen(next.token)], [GONE, OPEN]);
  assert.equal((await turn(true))!.token, next.token, '켠 채로 다시 누르면 주소가 바뀌지 않는다');
});

test('회원은 자기 영상도 남의 영상도 공유하지 못하고, 운영자의 공유를 끄지도 보지도 못한다', async () => {
  const {token} = (await turn(true))!;
  for (const id of [MINE, P]) for (const method of ['GET', 'PUT', 'DELETE']) assert.equal((await ask('a', `/api/projects/${id}/share`, {method})).status, 404, `${method} ${id}`);
  for (const method of ['GET', 'PUT', 'DELETE']) assert.equal((await ask('owner', `/api/projects/${MINE}/share`, {method})).status, 404, '운영자도 회원의 영상을 공유하지 못한다');
  // 회원의 폴더에 공유 파일을 흉내 내어 두어도 읽지 않는다
  fs.mkdirSync(path.join(A.dir, 'shares'), {recursive: true});
  const file = JSON.parse(fs.readFileSync(path.join(OWNER.dir, 'shares', `${token}.json`), 'utf8'));
  fs.writeFileSync(path.join(A.dir, 'shares', `${'B'.repeat(32)}.json`), JSON.stringify({...file, project: MINE}));
  assert.deepEqual(await seen('B'.repeat(32)), GONE);
  // 공유 파일의 번호가 폴더 밖을 가리켜도 열지 않는다
  fs.writeFileSync(path.join(OWNER.dir, 'shares', `${'C'.repeat(32)}.json`), JSON.stringify({...file, project: `../users/${A.id}/projects/${MINE}`}));
  assert.deepEqual(await seen('C'.repeat(32)), GONE);
  fs.rmSync(path.join(OWNER.dir, 'shares', `${'C'.repeat(32)}.json`));
  assert.deepEqual(await seen(token), OPEN);
});

test('완성한 뒤에 고쳐도 공유한 것은 그대로고, 다시 만들면 멈췄다가 눌러야 같은 주소로 새것이 열린다', async () => {
  const {token} = (await turn(true))!, first = await json(await ask(null, `/api/shared/${token}`)), text = (d: any) => d.lines[0].text;
  const script = path.join(OWNER.dir, 'projects', P, 'script.json'), raw = fs.readFileSync(script, 'utf8'), film = path.join(OWNER.dir, 'projects', P, 'render/film.json'), was = fs.readFileSync(film, 'utf8');
  change(P, 'script', (d) => { d.lines[0].text = '아직 공개하지 않은 새 문장입니다.'; });
  assert.equal(text(await json(await ask(null, `/api/shared/${token}`))), text(first));
  const refused = await ask('owner', `/api/projects/${P}/share`, {method: 'PUT'});
  assert.equal(refused.status, 409, '근거가 영상과 맞지 않으면 켜지 못한다');
  fs.writeFileSync(script, raw);
  fs.writeFileSync(film, JSON.stringify({...JSON.parse(was), made: '2027-02-01T00:00:00.000Z'}));
  assert.deepEqual(await seen(token), GONE);
  assert.deepEqual((await json(await ask('owner', `/api/projects/${P}/share`))).share.live, false);
  const next = (await turn(true))!;
  assert.deepEqual([next.token, next.live, await seen(token)], [token, true, OPEN]);
  fs.writeFileSync(film, was);
  // 완성 파일이 없어진 때
  await turn(true);
  const mp4 = path.join(OWNER.dir, 'projects', P, 'render/film.mp4');
  fs.renameSync(mp4, `${mp4}.away`);
  assert.deepEqual(await seen(token), GONE);
  fs.renameSync(`${mp4}.away`, mp4);
});

/** 완성 영상의 출처를 바꿔 두고, 끝나면 되돌릴 것을 준다 */
const withCredits = (more: object[]) => { const at = path.join(OWNER.dir, 'projects', P, 'render/film.json'), was = fs.readFileSync(at, 'utf8'), d = JSON.parse(was); fs.writeFileSync(at, JSON.stringify({...d, credits: more.map((m, i) => ({id: `x${i}`, scenes: [1], starts: [0], title: '제목', source: 'nasa', license: 'CC0', license_url: null, by: null, url: null, ai: false, ...m}))})); return () => fs.writeFileSync(at, was); };
const creditsOf = async (token: string) => (await json(await ask(null, `/api/shared/${token}`))).credits;

test('올린 음악과 효과음의 제목은 적어야 하는 조건일 때만 나가고, 켜기 전에 같은 것을 보여 준다', async () => {
  const back = withCredits([
    {source: 'music', title: '비밀 데모 최종.mp3', by: '홍길동', license: '직접 만듦'}, {source: 'effect', title: '회의녹음.wav', license: 'Pixabay 콘텐츠 라이선스', url: 'https://pixabay.com/x'},
    {source: 'music', title: 'Blue Sky', by: 'Kim', license: 'CC BY 4.0', license_url: 'https://creativecommons.org/licenses/by/4.0/', url: 'https://music.example/blue'}, {source: 'music', title: 'Rain', by: 'Lee', license: '출처를 적으면 쓸 수 있음'},
    {source: 'mine', title: 'IMG_0001.png', ai: true, url: 'https://drive.example/a'},
  ]);
  await turn(false);
  const before = (await json(await ask('owner', `/api/projects/${P}/share`))).credits, {token} = (await turn(true))!, sent = await creditsOf(token);
  assert.deepEqual(sent, before, '보여 준 것과 나간 것이 같다');
  assert.deepEqual(sent.map((c: any) => [c.title, c.by, c.url]), [['직접 준비한 음악', null, null], ['직접 준비한 효과음', null, null], ['Blue Sky', 'Kim', 'https://music.example/blue'], ['Rain', 'Lee', null], ['직접 준비한 자료', null, null]]);
  back();
});

test('글에 섞인 경로와 이메일, 안에서만 열리는 주소는 나가지 않고 보통 주소와 글은 남는다', async () => {
  const gone = ['C:\\Users\\hong gil\\내 문서\\비밀 계획.docx', 'D:/작업 폴더/비밀 초안', 'file:///C:/Users/hong/비밀.txt', 'file:///home/hong/비밀', '\\\\server\\공유 폴더\\비밀.xlsx', '홍길동@회사.한국', 'hong@비밀.com', '~/비밀/a.txt', '/c/Users/hong/비밀.txt', '/Users/hong/비밀.txt'];
  const urls = ['http://0.0.0.0/비밀', 'http://169.254.169.254/latest', 'http://10.0.0.3/a', 'http://2130706433/a', 'http://[::1]/a', 'http://[fd00::1]/a', 'http://nas.local/a', 'http://router.lan/a', 'http://wiki.internal/a', 'http://localhost./a', 'http://intranet/a', 'ftp://files.example/a', 'file:///c:/a', 'https://x.example/u/hong@secret.kr'];
  const fine = ['https://www.nasa.gov/a?b=1', 'https://medium.com/@john.doe/story', 'https://ko.wikipedia.org/wiki/%EC%9A%B0%EC%A3%BC'], words = '오전 9:24에 발사했다. 비율은 3:2이고 A/B 시험과 and/or, 24/7은 경로가 아니다.';
  const back = withCredits([...gone.map((g) => ({title: `앞 ${g}`})), ...urls.map((url) => ({title: '주소', url})), ...fine.map((url) => ({title: '보통', url})), {title: words}, {title: `자세히 ${fine[0]} 와 ${urls[0]}`}, {title: '질문', url: 'https://x.example/a?mail=hong@secret.kr'}]);
  await turn(false);
  const sent = await creditsOf((await turn(true))!.token), text = JSON.stringify(sent);
  sent.slice(0, gone.length).forEach((c: any, i: number) => assert.equal(c.title, '앞', gone[i]));
  sent.slice(gone.length, gone.length + urls.length).forEach((c: any, i: number) => assert.equal(c.url, null, urls[i]));
  assert.deepEqual(sent.slice(gone.length + urls.length).map((c: any) => [c.title, c.url]), [...fine.map((url) => ['보통', url]), [words, null], [`자세히 ${fine[0]} 와`, null], ['질문', 'https://x.example/a']]);
  for (const bad of ['비밀', 'hong', '홍길동', 'secret']) assert.ok(!text.includes(bad), bad);
  back();
});

test('한 주소에서 정한 수까지만 함께 연다. 다 받거나 닫으면 자리가 나고, 조각으로 보는 재생과 로그인한 사람은 막히지 않는다', async (t) => {
  const each = PUBLIC.each; PUBLIC.each = 4; t.after(() => { PUBLIC.each = each; });
  const {token} = (await turn(true))!, film = `/api/shared/${token}/film`, from = (ip: string, more = {}) => ({headers: {'x-real-ip': ip, ...more}});
  // 공유 영상과 예시 영상을 함께 센다
  const example = `/api/media/${(await import('../src/server/example.ts')).EXAMPLE_ID}/film/mp4`, held = [await ask(null, film, from('203.0.113.7')), await ask(null, film, from('203.0.113.7')), await ask(null, example, from('203.0.113.7')), await ask(null, example, from('203.0.113.7'))];
  assert.deepEqual(held.map((r) => r.status), [200, 200, 200, 200]);
  const no = await ask(null, film, from('203.0.113.7'));
  assert.deepEqual([no.status, (await json(no)).error.code, Number(no.headers.get('retry-after')) > 0], [429, 'too_many', true]);
  assert.equal((await ask(null, example, from('203.0.113.7'))).status, 429);
  const other = await ask(null, film, from('203.0.113.8')); assert.equal(other.status, 200); await other.body!.cancel();
  // 로그인한 사람의 것과 예시에는 걸지 않는다
  for (const at of [`/api/media/${P}/film/mp4`, example]) { const res = await ask('owner', at, from('203.0.113.7')); assert.equal(res.status, 200); await res.body!.cancel(); }
  await held[0]!.body!.cancel();
  await held[1]!.arrayBuffer();
  // 조각으로 나눠 보는 재생: 앞의 것을 닫고 다음 것을 여는 일을 되풀이한다
  for (let i = 0; i < 60; i++) { const res = await ask(null, film, from('203.0.113.7', {range: `bytes=${i * 1000}-${i % 2 ? '' : i * 1000 + 999}`})); assert.equal(res.status, 206, `${i}번째 조각`); if (i % 2) await res.body!.cancel(); else assert.equal((await res.arrayBuffer()).byteLength, 1000); }
  for (const r of held.slice(2)) await r.body!.cancel();
  for (let i = 0; i < 9; i++) assert.equal((await ask(null, film, {method: 'HEAD', ...from('203.0.113.7')})).status, 200);
  assert.equal(outNow().open, 0);
  // 프록시가 주소를 알려 주지 않으면 한 사람 때문에 모두가 막히지 않는다
  const many = await Promise.all(Array.from({length: 7}, () => ask(null, film)));
  assert.ok(many.every((r) => r.status === 200));
  for (const r of many) await r.body!.cancel();
});

test('하루에 보내는 양은 실제로 보낸 바이트로 세고, 다 쓰면 로그인하지 않은 영상만 멈춘다', async () => {
  const {token} = (await turn(true))!, film = `/api/shared/${token}/film`, before = outNow().sent;
  await (await ask(null, film, {headers: {range: 'bytes=0-4999'}})).arrayBuffer();
  assert.equal(outNow().sent - before, 5000);
  const early = await ask(null, film), reader = early.body!.getReader(), first = (await reader.read()).value!.byteLength; await reader.cancel();
  assert.equal(outNow().sent - before, 5000 + first, '닫으면 받은 만큼만 센다');
  await (await ask('owner', `/api/media/${P}/film/mp4`)).arrayBuffer();
  assert.equal(outNow().sent - before, 5000 + first, '로그인한 사람의 것은 세지 않는다');
  const day = PUBLIC.day, rest = day - outNow().sent;
  spend(rest - 10);
  await assert.rejects(ask(null, film).then((r) => r.arrayBuffer()), '보내는 도중에 다 쓰면 끊는다');
  const no = await ask(null, film), {error} = await json(no);
  assert.deepEqual([no.status, error.message], [429, '오늘 보낼 수 있는 영상의 양을 모두 썼습니다']);
  assert.equal((await ask(null, `/api/shared/${token}`)).status, 200, '글은 그대로 보인다');
  const mine = await ask('owner', `/api/media/${P}/film/mp4`); assert.equal(mine.status, 200); await mine.body!.cancel();
  spend(-outNow().sent);
  assert.equal(outNow().open, 0);
});

test('영상 조각마다 공유 파일을 다시 읽지 않지만, 끄면 바로 닫히고 보내던 것도 끊긴다', async () => {
  const {token} = (await turn(true))!, film = `/api/shared/${token}/film`, file = path.join(OWNER.dir, 'shares', `${token}.json`), read = fs.readFileSync;
  // 막 쓴 파일은 담아 두지 않는다. 조금 전에 쓴 것으로 만든다
  for (const f of [file, path.join(OWNER.dir, 'projects', P, 'render/film.json')]) fs.utimesSync(f, new Date(), new Date(Date.now() - 60_000));
  let reads = 0;
  await (await ask(null, film, {headers: {range: 'bytes=0-9'}})).arrayBuffer();
  fs.readFileSync = ((...a: Parameters<typeof read>) => { if (/shares|film\.json/.test(String(a[0]))) reads++; return read(...a); }) as typeof read;
  try { for (let i = 0; i < 20; i++) await (await ask(null, film, {headers: {range: `bytes=${i}-${i + 9}`}})).arrayBuffer(); } finally { fs.readFileSync = read; }
  assert.equal(reads, 0);
  const going = await ask(null, film), reader = going.body!.getReader();
  await reader.read();
  await turn(false);
  await assert.rejects(async () => { for (;;) if ((await reader.read()).done) return; });
  assert.deepEqual([await seen(token), fs.existsSync(file), outNow().open], [GONE, false, 0]);
});

test('읽지 못하게 된 공유 파일은 열리지 않고, 기록에 주소가 남지 않고, 끄거나 다시 켜면 지워져 되살아나지 않는다', async () => {
  const home = path.join(OWNER.dir, 'shares'), {token} = (await turn(true))!, file = path.join(home, `${token}.json`), good = fs.readFileSync(file, 'utf8'), said: string[] = [], was = console.error;
  console.error = (...a) => { said.push(a.map(String).join(' ')); };
  try {
    for (const bad of [good.replace('"v": 1', '"v": 9').replace('"v":1', '"v":9'), good.slice(0, -40), '{']) for (const on of [false, true]) {
      fs.writeFileSync(file, bad);
      assert.deepEqual(await seen(token), GONE);
      const now = await turn(on);
      assert.equal(fs.existsSync(file), false);
      assert.notEqual(now?.token, token);
      assert.deepEqual(fs.readdirSync(home).length, on ? 1 : 0);
    }
  } finally { console.error = was; }
  assert.ok(said.length && !said.join().includes(token), said.join());
  // 다른 영상의 것은 지우지 않는다
  const copy = (await json(await ask('owner', `/api/projects/${P}/copy`, {method: 'POST'}))).id, other = path.join(home, `${'D'.repeat(32)}.json`);
  fs.writeFileSync(other, good.replaceAll(P, copy).replace(/"v": ?1/, '"v":9'));
  await turn(false);
  assert.equal(fs.existsSync(other), true);
  fs.rmSync(other);
});

test('휴지통으로 옮기지 못해도 공유는 먼저 꺼져 있다', async () => {
  const {token} = (await turn(true))!, rename = fs.renameSync;
  fs.renameSync = ((a: string, b: string) => { if (String(b).includes('trash')) throw Object.assign(new Error('EPERM'), {code: 'EPERM'}); return rename(a, b); }) as typeof rename;
  const was = console.error; console.error = () => {};
  try { assert.ok((await ask('owner', `/api/projects/${P}/trash`, {method: 'POST'})).status >= 400); } finally { fs.renameSync = rename; console.error = was; }
  assert.deepEqual(await seen(token), GONE);
  assert.equal((await ask('owner', `/api/projects/${P}`)).status, 200);
});

test('휴지통에 넣으면 공유가 지워지고 되돌려도 꺼져 있다. 사본과 백업에는 공유가 없다', async () => {
  const {token} = (await turn(true))!, copy = (await json(await ask('owner', `/api/projects/${P}/copy`, {method: 'POST'}))).id;
  assert.equal((await json(await ask('owner', `/api/projects/${copy}/share`))).share, null);
  const names: string[] = [];
  for await (const item of itemsOf(DATA)) names.push(item.name);
  assert.ok(names.includes(`projects/${P}/project.json`));
  assert.deepEqual(names.filter((n) => n.startsWith('shares') || n.includes(token)), []);
  assert.equal((await ask('owner', `/api/projects/${P}/trash`, {method: 'POST'})).status, 200);
  assert.deepEqual(await seen(token), GONE);
  assert.equal((await ask('owner', `/api/trash/${P}/restore`, {method: 'POST'})).status, 200);
  assert.deepEqual(await seen(token), GONE);
  assert.equal((await json(await ask('owner', `/api/projects/${P}/share`))).share, null);
});

test('서버의 기록에는 공유 주소가 적히지 않고, 이 PC에서 켠 작업실에는 이 화면이 없다', async () => {
  const {token} = (await turn(true))!;
  await seen(token);
  await turn(false);
  await seen(token);
  const all = logged.join('\n');
  assert.ok(!all.includes(token) && !all.includes(P), all.slice(0, 400));
  assert.ok(all.includes('/s/:s') && all.includes('/api/shared/:token'));
  assert.deepEqual([isPage(`/s/${token}`, true), isPage(`/s/${token}`, false), isPage('/s/short', true)], [true, false, false]);
});
