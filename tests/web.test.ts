import assert from 'node:assert/strict';
import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import {after, before, beforeEach, test} from 'node:test';
import zlib from 'node:zlib';
import {removeFolder, tempFolder} from './start-app.ts';

/** 바깥에서 받는 것. 믿지 않는 주소와 자료처의 거절을 다룬다 */
const dir = tempFolder(), KEY = 'FAKE-KEY-0000000009';
process.env.DATA_DIR = path.join(dir, 'data');
process.env.ENV_FILE = path.join(dir, '.env');
const {download, isPublic, network} = await import('../src/server/connect/download.ts');
const {pause, search} = await import('../src/server/connect/found.ts');
const {readPage, textOf} = await import('../src/server/connect/page.ts');
const {useOf} = await import('../src/server/connect/commons.ts');
const real = {...network};

/** 127.0.0.2를 "인터넷", 127.0.0.1을 "이 PC"로 삼는다. 이 서버는 둘 다에서 듣는다 */
const PORT = 24384, OUT = '127.0.0.2', asked: string[] = [];
let handler: http.RequestListener = (_, res) => void res.end();
const server = http.createServer((req, res) => { asked.push(`${req.socket.localAddress?.replace('::ffff:', '')}${req.url}`); handler(req, res); });
before(() => new Promise<void>((done) => server.listen(PORT, '0.0.0.0', done)));
after(() => { server.closeAllConnections(); server.close(); removeFolder(dir); });
let names: Record<string, string[]> = {}, lookups = 0;
beforeEach(() => {
  asked.length = 0;
  lookups = 0;
  names = {'site.example': [OUT]};
  Object.assign(network, real, {isPublic: (ip: string) => ip === OUT || isPublic(ip), lookup: async (host: string) => { lookups++; return (names[host] ?? []).map((address) => ({address, family: 4})); }});
  pause.wait = async () => {};
});
const get = (url: string, limits = {}) => download(url, {bytes: 10_000, seconds: 2, ...limits});
const site = (at = '/') => `http://site.example:${PORT}${at}`;

test('안쪽 주소를 가린다', () => {
  for (const ip of ['127.0.0.1', '127.9.9.9', '10.0.0.1', '172.16.0.1', '172.31.255.255', '192.168.0.1', '169.254.169.254', '100.64.0.1', '0.0.0.0', '224.0.0.1', '255.255.255.255', '::1', '::', 'fe80::1', 'fc00::1', 'fd12::1', '::ffff:127.0.0.1', '::ffff:8.8.8.8', '64:ff9b::7f00:1', '2002:7f00:1::', '2001:db8::1', '글자'])
    assert.equal(isPublic(ip), false, ip);
  for (const ip of ['8.8.8.8', '172.32.0.1', '198.35.26.96', '2606:4700::1']) assert.equal(isPublic(ip), true, ip);
});

test('안쪽 주소와 이상한 주소는 이어지기 전에 거절한다', async () => {
  names['home.example'] = ['192.168.0.1'];
  names['mixed.example'] = [OUT, '127.0.0.1'];
  for (const url of [`http://127.0.0.1:${PORT}/`, `http://localhost:${PORT}/`, `http://2130706433:${PORT}/`, `http://0x7f.1:${PORT}/`, `http://[::1]:${PORT}/`, `http://[::ffff:127.0.0.1]:${PORT}/`, 'http://home.example/', `http://mixed.example:${PORT}/`, 'file:///C:/Windows/win.ini', 'ftp://site.example/', `http://user:pass@site.example:${PORT}/`, 'javascript:alert(1)', 'C:\\a', '']) {
    names.localhost = ['127.0.0.1'];
    await assert.rejects(get(url), {code: 'bad_input'}, url);
  }
  assert.deepEqual(asked, []);
});

test('넘겨진 주소도 다시 검사한다', async () => {
  handler = (req, res) => {
    if (req.url === '/a') return void res.writeHead(302, {location: '/b'}).end();
    if (req.url === '/b') return void res.end('여기');
    if (req.url === '/loop') return void res.writeHead(302, {location: '/loop'}).end();
    res.writeHead(302, {location: `http://127.0.0.1:${PORT}/secret`}).end();
  };
  assert.equal((await get(site('/a'))).bytes.toString(), '여기');
  await assert.rejects(get(site('/in')), {code: 'bad_input'});
  assert.ok(!asked.some((a) => a.includes('/secret')), '안쪽에 닿지 않는다');
  await assert.rejects(get(site('/loop')), {code: 'broken'});
  assert.ok(asked.filter((a) => a.includes('/loop')).length <= 6);
});

test('검사한 뒤에 이름이 다른 곳을 가리켜도 검사한 IP로 간다', async () => {
  handler = (_, res) => void res.end('ok');
  network.lookup = async () => [{address: lookups++ ? '127.0.0.1' : OUT, family: 4}];
  await get(site('/first'));
  assert.deepEqual([asked, lookups], [[`${OUT}/first`], 1], '이름은 한 번만 푼다');
  await assert.rejects(get(site('/second')), {code: 'bad_input'}, '바뀐 뒤에는 거절한다');
  assert.equal(asked.length, 1);
});

test('너무 큰 답, 눌러 보낸 큰 답, 늦는 답을 끊는다', async () => {
  handler = (req, res) => {
    if (req.url === '/said') return void res.writeHead(200, {'content-length': '999999'}).end('x');
    if (req.url === '/zip') return void res.writeHead(200, {'content-encoding': 'gzip'}).end(zlib.gzipSync(Buffer.alloc(5_000_000)));
    if (req.url === '/fine') return void res.writeHead(200, {'content-encoding': 'gzip'}).end(zlib.gzipSync('작은 글'));
    if (req.url === '/slow') return void res.write('조금');
    res.writeHead(200);
    const pour = setInterval(() => res.write(Buffer.alloc(4000)), 2);
    res.on('close', () => clearInterval(pour));
  };
  for (const at of ['/said', '/zip', '/endless']) await assert.rejects(get(site(at)), /너무 큽니다/, at);
  assert.equal((await get(site('/fine'))).bytes.toString(), '작은 글');
  const started = Date.now();
  await assert.rejects(get(site('/slow'), {seconds: 0.4}), /너무 늦습니다/);
  assert.ok(Date.now() - started < 1500);
});

test('보내는 요청에 개인 정보가 없다', async () => {
  let sent: http.IncomingHttpHeaders = {};
  handler = (req, res) => { sent = req.headers; res.end('ok'); };
  await get(site());
  assert.deepEqual(Object.keys(sent).sort(), ['accept-encoding', 'accept-language', 'connection', 'host', 'user-agent']);
  assert.equal(sent['user-agent'], 'Mozilla/5.0 (compatible; ResearchReader/1.0)');
});

test('페이지에서 글만 남기고, 꼬아 놓은 페이지에 오래 걸리지 않는다', async () => {
  const long = '본문의 문장입니다. '.repeat(40);
  const {title, text} = textOf(`<title>제목 &amp; 부제</title><nav>메뉴</nav><script>if (a<b) "나쁜 글"</script><!-- 숨김 <p>주석</p> --><header>머리</header><main><h1>큰 제목</h1><p>${long}A&#8217;s &lt;b&gt;</p></main><footer>바닥</footer>`);
  assert.deepEqual([title, text.split('\n')[0], text.endsWith('A’s <b>')], ['제목 & 부제', '큰 제목', true]);
  assert.doesNotMatch(text, /메뉴|나쁜|주석|머리|바닥/);
  const started = Date.now();
  for (const part of ['<nav>', '<', '<a ', '<script>', '<!--', '<article><p>', '</nav>', '&']) textOf(part.repeat(2_000_000 / part.length));
  assert.ok(Date.now() - started < 6000, `${Date.now() - started}ms`);

  handler = (req, res) => {
    if (req.url === '/pdf') return void res.writeHead(200, {'content-type': 'application/pdf'}).end('%PDF');
    if (req.url === '/euc') return void res.writeHead(200, {'content-type': 'text/html; charset=euc-kr'}).end(Buffer.concat(Array.from({length: 60}, () => Buffer.from([0xb0, 0xa1, 0xb3, 0xaa]))));
    res.writeHead(403, {'content-type': 'text/html'}).end('no');
  };
  network.open = (url, limits, signal) => real.open(url, {...limits, bytes: 10_000}, signal);
  await assert.rejects(readPage(site('/pdf')), {code: 'bad_file'});
  await assert.rejects(readPage(site('/no')), /403/);
  assert.match((await readPage(site('/euc'))).text, /^가나가나/);
});

const answer = (body: unknown, status = 200) => ({status, location: null, type: 'application/json', bytes: Buffer.from(typeof body === 'string' ? body : JSON.stringify(body))});
const ID = '20260101-aaaa', busy = {error: {code: 'cirrussearch-too-busy-error', info: ''}};
const commons = {query: {pages: [{pageid: 7, title: 'File:A.jpg', index: 1, imageinfo: [{url: 'https://upload.wikimedia.org/a.jpg', descriptionurl: 'https://commons.wikimedia.org/wiki/File:A.jpg', thumburl: 'https://upload.wikimedia.org/thumb/a.jpg/500px-a.jpg', width: 4000, height: 3000, mime: 'image/jpeg', extmetadata: {LicenseShortName: {value: 'CC BY 4.0'}, ObjectName: {value: 'A label QS:Len,"A"'}, DateTimeOriginal: {value: '1889 date QS:P571,+1889'}}}]}]}};

test('위키미디어: 200으로 온 오류는 0개가 아니라 다시 하고, 끝내 안 되면 "바쁨"이다', async () => {
  const waits: number[] = [];
  pause.wait = async (ms) => void waits.push(ms);
  let left = 2;
  network.open = async () => answer(left-- > 0 ? busy : commons);
  const ok = await search(ID, 'commons', '조금 바쁨');
  assert.deepEqual([ok.state, ok.items.length, waits], ['ok', 1, [2000, 5000]]);
  assert.deepEqual([ok.items[0]!.title, ok.items[0]!.date], ['A', '1889']);
  assert.equal(ok.items[0]!.file_url, 'https://upload.wikimedia.org/thumb/a.jpg/1920px-a.jpg');
  left = 99;
  waits.length = 0;
  assert.deepEqual([(await search(ID, 'commons', '계속 바쁨')).state, waits], ['busy', [2000, 5000, 15_000, 30_000]]);
  // 끝까지 기다린 바로 뒤에는 한 번만 더 해 보고 넘어간다
  waits.length = 0;
  assert.deepEqual([(await search(ID, 'commons', '이어서 바쁨')).state, waits], ['busy', [2000]]);
  // 여럿이 함께 찾아도 한 번에 하나씩 묻는다
  let now = 0, most = 0;
  network.open = async () => { most = Math.max(most, ++now); await new Promise((r) => setTimeout(r, 5)); now--; return answer(commons); };
  await Promise.all(['가', '나', '다'].map((q) => search(ID, 'commons', q)));
  assert.equal(most, 1);
  network.open = async () => answer({batchcomplete: true});
  assert.deepEqual(await search(ID, 'commons', '정말 없음'), {state: 'ok', items: [], total: 0});
  // 실패는 저장하지 않아 다음에 다시 찾고, 찾은 것은 하루 동안 다시 묻지 않는다
  network.open = async () => { throw new Error('부르면 안 된다'); };
  assert.equal((await search(ID, 'commons', '조금 바쁨')).items.length, 1);
  assert.equal((await search(ID, 'commons', '계속 바쁨')).state, 'failed');
});

test('Pixabay: 키가 없으면 부르지 않고, 키는 오류, 기록, 저장한 것에 남지 않는다', async () => {
  const said: string[] = [], log = console.error, called: string[] = [];
  console.error = (...a: unknown[]) => void said.push(a.map((x) => (x instanceof Error ? `${x.stack} ${JSON.stringify(x)}` : String(x))).join(' '));
  try {
    network.open = async (url) => { called.push(url.href); return answer({hits: []}); };
    assert.equal((await search(ID, 'pixabay', 'rain')).state, 'no_key');
    assert.equal(called.length, 0);
    fs.writeFileSync(process.env.ENV_FILE!, `PIXABAY_API_KEY=${KEY}\n`);
    assert.deepEqual(await search(ID, 'pixabay', 'rain'), {state: 'ok', items: [], total: 0});
    assert.ok(called[0]!.includes(KEY));
    for (const [q, open] of [
      ['a', async (url: URL) => { throw new Error(`connect failed ${url.href}`); }], ['b', async () => answer(`[ERROR 400] key ${KEY}`, 400)], ['c', async () => answer(`<html>${KEY}`)], ['d', async (url: URL) => ({...answer(''), status: 302, location: `http://127.0.0.1/?${url.searchParams}`})],
    ] as const) {
      network.open = open as typeof network.open;
      assert.equal((await search(ID, 'pixabay', q)).state, 'failed', q);
    }
    network.open = async () => answer('limit', 429);
    assert.equal((await search(ID, 'pixabay', 'e')).state, 'busy');
  } finally { console.error = log; }
  const kept = fs.readdirSync(process.env.DATA_DIR!, {recursive: true, encoding: 'utf8'}).map((f) => path.join(process.env.DATA_DIR!, f)).filter((f) => fs.statSync(f).isFile()).map((f) => fs.readFileSync(f, 'utf8'));
  assert.ok(said.length >= 4 && kept.length > 1);
  assert.ok(![...said, ...kept].some((t) => t.includes(KEY)));
});

test('이용 조건을 나눈다', () => {
  assert.deepEqual(['Public domain', 'CC0', 'CC BY 4.0', 'CC BY-SA 3.0', 'CC BY-NC 2.0', 'CC BY-ND 4.0', 'GFDL', '이용 조건 모름'].map(useOf), ['ok', 'ok', 'credit', 'ask', null, null, 'ask', 'ask']);
});
