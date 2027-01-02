import assert from 'node:assert/strict';
import {randomBytes} from 'node:crypto';
import {after, before, test} from 'node:test';
import type {Page, Route} from 'playwright-core';
import {open} from './browser.ts';
import {faint, wide} from './look-at.ts';
import {removeFolder, startApp, tempFolder} from './start-app.ts';

/** 서비스 화면: 이용 요금, 도움말, 약관, 처리방침, 문의, 바뀐 점, 없는 주소, 가입 확인, 운영 현황. 서버의 답(about, welcome, stats)은 가짜로 준다 */
const PORT = 24413, URL_ = `http://localhost:${PORT}`, HOME_PORT = 24414, dir = tempFolder(), home = tempFolder(), secret = () => randomBytes(32).toString('base64url');
let app: Awaited<ReturnType<typeof startApp>>, screen: Awaited<ReturnType<typeof open>>, page: Page;
const NOBODY = {name: null, operator: null, contact: null, signup: 'closed', age: 18, terms: '1', privacy: '1'}, SOMEBODY = {...NOBODY, operator: '하늘공방', contact: 'help@example.com', signup: 'invited', starts: '2027-02-01'};
let about: object = NOBODY, me: object | null = null, welcome: object = {}, stats: object | null = null;
const sent: {at: string; body: unknown}[] = [];
const json = (route: Route, body: object, status = 200) => route.fulfill({status, json: body});
before(async () => {
  app = await startApp(dir, PORT, {SERVER_MODE: '1', SITE_URL: URL_, GOOGLE_CLIENT_ID: '1234-fake.apps.googleusercontent.com', GOOGLE_CLIENT_SECRET: `fake`, OWNER_EMAIL: 'owner@example.com', ALLOWED_EMAILS: 'sky@example.com', LOGIN_SECRET: secret(), KEYS_SECRET: secret()});
  screen = await open(URL_);
  page = screen.page;
  const c = page.context();
  await c.route('**/api/about', (r) => json(r, about));
  await c.route('**/api/login', (r) => (me ? json(r, {in: true, how: 'google', me}) : json(r, {in: false, how: 'google', me: null})));
  await c.route('**/api/stats', (r) => (stats ? json(r, stats) : json(r, {error: {code: 'not_found', message: '없는 주소입니다', next: ''}}, 404)));
  await c.route('**/api/welcome', (r) => { if (r.request().method() === 'GET') return json(r, {confirmed: 'no', age: 18, terms: '2', privacy: '1'}); sent.push({at: 'welcome', body: r.request().postDataJSON()}); return 'error' in welcome ? json(r, welcome, 409) : (me = {...me, confirmed: 'yes'}, json(r, {confirmed: 'yes'})); });
  await c.route('**/api/account?*', (r) => { sent.push({at: 'account', body: r.request().method()}); me = null; return json(r, {ok: true}); });
});
after(async () => { await screen?.browser.close(); await app?.kill(); removeFolder(dir); removeFolder(home); });
const expected = (also = /$^/) => { const rest = screen.wrong.filter((w) => !/status of 401/.test(w) && !also.test(w)); screen.wrong.splice(0, screen.wrong.length, ...rest); };
/** 세 크기에서 찍고 넘침과 명암비를 본다 */
const look = async (name: string) => {
  expected();
  await screen.look(name);
  assert.deepEqual(await faint(page), [], `${name}: 흐린 글`);
  for (const [width, height] of [[1280, 720], [390, 844]] as const) {
    await page.setViewportSize({width, height});
    await page.waitForTimeout(150);
    await screen.shot(name, width);
    assert.deepEqual(await wide(page), [], `${name} ${width}: 넘친다`);
  }
  await page.setViewportSize({width: 1440, height: 900});
};
const title = (name: string) => page.getByRole('heading', {level: 1, name}).waitFor();

test('글 화면은 로그인하지 않고 열리고, 정하지 않은 값은 준비 중이라고 적는다', async () => {
  for (const [at, name] of [['pricing', '이 사이트에 내는 돈은 없습니다'], ['help', '도움말'], ['updates', '바뀐 점'], ['contact', '문의'], ['terms', '이용약관'], ['privacy', '개인정보 처리방침']] as const) {
    await page.goto(`${URL_}/${at}`);
    await title(name);
    await look(`info-${at}`);
  }
  assert.equal(await page.getByText('(준비 중)').count() > 0, true);
  await page.getByText('시행일은 준비 중입니다').waitFor();
  await page.goto(`${URL_}/contact`);
  await page.getByText('문의 이메일을 준비하고 있습니다').waitFor();
});

test('운영자가 적은 값은 그대로 들어가고, 처음 받는 글꼴은 작은 것뿐이다', async () => {
  about = SOMEBODY;
  const fonts: string[] = [], note = (r: {url(): string}) => { if (r.url().endsWith('.woff2')) fonts.push(r.url().split('/').at(-1)!); };
  page.on('request', note);
  await page.goto(`${URL_}/privacy`);
  await page.getByText('1판. 2027년 2월 1일부터 시행합니다.').waitFor();
  await page.waitForLoadState('load');
  page.off('request', note);
  assert.ok(fonts.length > 0 && fonts.every((f) => f.startsWith('read-')), fonts.join());
  assert.ok(await page.getByText('책임자는 하늘공방').isVisible());
  assert.equal(await page.getByText('준비 중').count(), 0);
  await page.goto(`${URL_}/contact`);
  await page.locator('section a[href="mailto:help@example.com"]').waitFor();
  await look('info-contact-full');
  await page.goto(URL_);
  await page.getByText('지금은 초대받은 계정만 가입할 수 있습니다.').waitFor();
  await page.getByText('만든 사람: 하늘공방').waitFor();
  await page.getByRole('navigation', {name: '아래 메뉴'}).getByRole('link', {name: '개인정보 처리방침'}).waitFor();
});

test('첫 화면의 메뉴로 오가고, 키보드로 금액을 고르고, 목차가 읽는 곳을 따라온다', async () => {
  await page.goto(URL_);
  await page.getByRole('navigation', {name: '사이트 메뉴'}).getByRole('link', {name: '이용 요금'}).click();
  await title('이 사이트에 내는 돈은 없습니다');
  const total = page.locator('[aria-live=polite] strong');
  assert.equal(await total.textContent(), '0원');
  await page.getByRole('radio', {name: /Gemini 무료/}).focus();
  await page.keyboard.press('ArrowDown');
  assert.match((await total.textContent())!, /^약 [\d,]+원$/);
  const before = await total.textContent();
  await page.getByRole('button', {name: 'AI 이미지 더하기'}).press('Enter');
  assert.notEqual(await total.textContent(), before);
  await page.getByRole('link', {name: '도움말의 시작하기'}).click();
  await title('도움말');
  const toc = page.getByRole('navigation', {name: '목차'});
  await toc.getByRole('link', {name: '올리기'}).press('Enter');
  await toc.locator('[aria-current=true]', {hasText: '올리기'}).waitFor();
  const ask = page.getByText('유튜브 수익 심사를 통과하나요?');
  await ask.press('Enter');
  await page.getByText('약속할 수 없습니다.').waitFor();
  await page.getByRole('link', {name: '영상 작업실, 처음으로'}).press('Enter');
  await page.getByRole('button', {name: 'Google 계정으로 로그인'}).waitFor();
  await page.goto(`${URL_}/terms`);
  await title('이용약관');
  await page.keyboard.press('Tab');
  assert.equal(await page.evaluate(() => document.activeElement!.textContent), '본문으로 건너뛰기');
});

test('없는 주소는 없다고 알리고, 회원의 화면 주소는 첫 화면을 보인다', async () => {
  await page.goto(`${URL_}/no/such`);
  await title('없는 페이지입니다');
  // 합친 뒤의 서버는 404로 답한다
  expected(/status of 404/);
  await look('info-missing');
  await page.getByRole('main').getByRole('link', {name: '첫 화면으로'}).click();
  await page.getByRole('button', {name: 'Google 계정으로 로그인'}).waitFor();
  for (const at of ['settings', 'welcome', 'admin']) { await page.goto(`${URL_}/${at}`); await page.getByRole('button', {name: 'Google 계정으로 로그인'}).waitFor(); }
});

test('가입한 뒤 나이와 약관을 확인해야 들어가고, 그만두면 계정을 지운다', async () => {
  me = {name: '김하늘', email: 'sky@example.com', owner: false, confirmed: 'no'};
  await page.goto(URL_);
  await title('시작하기 전에 확인해 주세요');
  const go = page.getByRole('button', {name: '가입하고 시작'});
  assert.ok(await go.isDisabled());
  await look('welcome');
  await page.getByLabel('만 18세 이상입니다.').check();
  assert.ok(await go.isDisabled());
  await page.getByLabel('이용약관을 읽었고 동의합니다.').check();
  welcome = {error: {code: 'changed', message: '그 사이에 내용이 바뀌었습니다', next: '바뀐 내용을 다시 확인해 주세요.', id: 'abcde12345'}};
  await go.click();
  await page.getByText('그 사이에 내용이 바뀌었습니다').waitFor();
  await page.getByText('(문의 번호 abcde12345)').waitFor();
  assert.ok(await go.isDisabled(), '다시 동의를 받는다');
  expected(/status of 409/);
  assert.deepEqual(sent.splice(0), [{at: 'welcome', body: {age: true, terms: '2', privacy: '1'}}]);
  await page.getByRole('button', {name: '그만두기'}).click();
  await page.getByRole('dialog', {name: '가입을 그만둘까요?'}).waitFor();
  assert.deepEqual(sent, [], '묻기 전에는 지우지 않는다');
  await page.getByRole('button', {name: '취소'}).click();
  await page.getByRole('button', {name: '그만두기'}).click();
  await page.getByRole('button', {name: '계정 지우기'}).click();
  await page.getByText('가입을 그만두었습니다').waitFor();
  assert.deepEqual(sent.splice(0), [{at: 'account', body: 'DELETE'}]);
  // 글 화면은 확인하기 전에도 읽을 수 있다
  me = {name: '김하늘', email: 'sky@example.com', owner: false, confirmed: 'again'};
  await page.goto(`${URL_}/terms`);
  await title('이용약관');
  await page.goto(URL_);
  await title('바뀐 내용을 확인해 주세요');
  await look('welcome-again');
  assert.equal(await page.getByRole('button', {name: '그만두기'}).count(), 0);
  assert.equal(await page.getByRole('link', {name: '백업 파일 다운로드'}).getAttribute('href'), '/api/backup.tar');
  await page.getByRole('button', {name: '계정 삭제'}).click();
  await page.getByRole('dialog', {name: '계정을 삭제할까요?'}).waitFor();
  await page.keyboard.press('Escape');
});

test('운영 현황은 운영자에게만 있고 합계만 보인다', async () => {
  // 로그인은 가짜라 작업실의 다른 요청은 모두 거절된다. 지표만 본다
  await page.context().route(/\/api\/(?!about|login|stats)/, (r) => r.abort());
  me = {name: '운영자', email: 'owner@example.com', owner: true, confirmed: 'yes'};
  stats = {path: {joined: 8, confirmed: 8, key: 5, script: 5, film: 5, download: 4}, joined_week: 2, film_week: 3, second_film: 1, scenes: {picked: 60, changed: 13}, rates: {film: 0.625, film_week: 0.375, second_film: 0.2, changed: 0.217}, visits: {home: 120, example: 45}, failed: {render: 2, find: 1}, disk: {used: 0.41}, cost: null, signup: 'invited', missing: ['CONTACT_EMAIL']};
  await page.goto(`${URL_}/admin`);
  await page.getByText('가장 많이 멈춘 곳은').waitFor();
  assert.match((await page.getByText('가장 많이 멈춘 곳은').textContent())!, /키 연결 앞.*3명/);
  await page.getByText('완성한 사람의 20%').waitFor();
  await page.getByText('CONTACT_EMAIL').waitFor();
  expected(/ERR_FAILED/);
  await look('admin');
  // 완성한 회원만 적다
  const all = stats;
  stats = {...all, second_film: null, scenes: {picked: null, changed: null}, rates: {...(all as {rates: object}).rates, second_film: null, changed: null}};
  await page.getByRole('button', {name: '새로 읽기'}).click();
  await page.getByText('영상을 완성한 회원이 5명 모이면 보입니다').first().waitFor();
  assert.equal(await page.getByText('영상을 완성한 회원이 5명 모이면 보입니다').count(), 2);
  assert.equal(await page.getByText('가입한 사람의 37.5%').count(), 1);
  // 회원이 적다. 0명으로 보이지 않는다
  stats = {...stats, path: {joined: null, confirmed: null, key: null, script: null, film: null, download: null}, joined_week: null, film_week: null, rates: {film: null, film_week: null, second_film: null, changed: null}};
  await page.getByRole('button', {name: '새로 읽기'}).click();
  await page.getByText('회원이 5명 모이면 보입니다. 그 전에는').waitFor();
  assert.equal(await page.getByText(/^0(명|개)$|NaN|null/).count(), 0);
  assert.equal(await page.getByText('아직 숨김').count(), 3);
  expected(/ERR_FAILED/);
  await look('admin-few');
  me = {name: '김하늘', email: 'owner@example.com', owner: false, confirmed: 'yes'};
  await page.goto(`${URL_}/admin`);
  await page.waitForURL(`${URL_}/`);
  assert.equal(await page.getByText('가입부터 다운로드까지').count(), 0);
  expected(/ERR_FAILED/);
});

test('이 PC에서 혼자 켜면 도움말과 바뀐 점만 있다', async () => {
  const mine = await startApp(home, HOME_PORT, {}), alone = await open(`http://127.0.0.1:${HOME_PORT}`), {page: p} = alone;
  try {
    for (const at of ['pricing', 'contact', 'terms', 'privacy', 'welcome', 'admin', 'no/such']) { await p.goto(`http://127.0.0.1:${HOME_PORT}/${at}`); await p.getByRole('heading', {name: '없는 페이지입니다'}).waitFor(); }
    await p.getByRole('main').getByRole('link', {name: '도움말'}).click();
    await p.getByRole('heading', {level: 1, name: '도움말'}).waitFor();
    assert.equal(await p.getByText(/약관|개인정보 처리방침|이용 요금/).count(), 0);
    await p.getByRole('banner').getByRole('link', {name: '바뀐 점'}).click();
    await p.getByRole('heading', {level: 1, name: '바뀐 점'}).waitFor();
    await p.getByRole('link', {name: '내 영상으로'}).click();
    await p.getByRole('navigation', {name: '주 메뉴'}).getByRole('link', {name: '도움말'}).waitFor();
  } finally { await alone.browser.close(); await mine.kill(); }
});
