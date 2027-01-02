import assert from 'node:assert/strict';
import {createHash, randomBytes} from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import {after, before, test} from 'node:test';
import type {Page} from 'playwright-core';
import {EXAMPLE_ID} from '../src/example/id.ts';
import {open} from './browser.ts';
import {faint, wide} from './look-at.ts';
import {removeFolder, startApp, tempFolder} from './start-app.ts';

/**
 * Google로 들어오는 서버의 화면: 로그인 버튼과 까닭, 로그인하지 않고 예시 둘러보기, 처음 홈과 복사, 계정 자리, 사람이 바뀐 때, 한도, 계정 삭제.
 * Google은 가짜다. 브라우저가 accounts.google.com으로 가면 누구인지 적은 code를 들고 바로 돌려보낸다. 토큰은 시험용 서버(app.ts)가 대신 준다.
 */
const PORT = 24412, URL_ = `http://localhost:${PORT}`, dir = tempFolder(), secret = () => randomBytes(32).toString('base64url');
let app: Awaited<ReturnType<typeof startApp>>, screen: Awaited<ReturnType<typeof open>>, page: Page;
/** 지금 Google에서 고를 사람. null이면 취소한다 */
let person: {name: string; email: string; sub: string} | null = null;
const who = (name: string, id: string) => ({name, email: `${id}@example.com`, sub: `sub-${id}`}), A = who('김하늘', 'sky'), B = who('이바다', 'sea');
before(async () => {
  app = await startApp(dir, PORT, {SERVER_MODE: '1', SITE_URL: URL_, GOOGLE_CLIENT_ID: '1234-fake.apps.googleusercontent.com', GOOGLE_CLIENT_SECRET: `fake`, OWNER_EMAIL: 'owner@example.com', ALLOWED_EMAILS: `${A.email},${B.email}`, LOGIN_SECRET: secret(), KEYS_SECRET: secret()});
  screen = await open(URL_);
  page = screen.page;
  await page.context().route('https://accounts.google.com/**', (route) => {
    const state = new URL(route.request().url()).searchParams.get('state')!;
    return route.fulfill({status: 302, headers: {location: `${URL_}/api/auth/callback/google?${new URLSearchParams({state, ...(person ? {code: Buffer.from(JSON.stringify(person)).toString('base64url')} : {error: 'access_denied'})})}`}});
  });
});
after(async () => { await screen?.browser.close(); await app?.kill(); removeFolder(dir); });
/** 로그인하지 않은 때의 401과 가짜 Google로 간 것만 빼고 본다 */
const expected = () => { const rest = screen.wrong.filter((w) => !/status of 401|바깥 요청: https:\/\/accounts\.google\.com/.test(w)); screen.wrong.splice(0, screen.wrong.length, ...rest); };
const look = async (name: string, phone = true) => {
  expected();
  await screen.look(name);
  assert.deepEqual(await faint(page), [], `${name}: 흐린 글`);
  if (!phone) return;
  await page.setViewportSize({width: 390, height: 844});
  await page.waitForTimeout(150);
  await screen.shot(name, 390);
  const over = await wide(page);
  await page.setViewportSize({width: 1440, height: 900});
  assert.deepEqual(over, [], `${name}: 휴대전화에서 넘친다`);
};
const google = () => page.getByRole('button', {name: 'Google 계정으로 로그인'}), enter = async (p: typeof person) => { person = p; await page.goto(URL_); await google().click(); };
const P = `/p/${EXAMPLE_ID}`;
/** 자료 폴더의 모든 파일. 쓰기 전용 기록(-wal, -shm)은 로그인 부품의 것이라 빼고, 요청마다 한 줄이 느는 서버의 기록(logs)도 뺀다 */
const printOf = () => Object.fromEntries(fs.readdirSync(app.data, {recursive: true, withFileTypes: true}).filter((f) => f.isFile() && !f.parentPath.includes('models') && path.basename(f.parentPath) !== 'logs' && !f.name.startsWith('auth.db')).map((f) => { const file = path.join(f.parentPath, f.name); return [file, createHash('sha256').update(fs.readFileSync(file)).digest('hex')]; }));

test('Google 값이 있으면 Google 버튼만 나온다. 색과 글은 Google이 정한 대로이고, 크기는 정해진 비율 그대로 1.3배다', async () => {
  await page.goto(URL_);
  await google().waitFor();
  assert.equal(await page.locator('#password').count(), 0);
  assert.deepEqual(await google().evaluate((b) => { const s = getComputedStyle(b), i = b.querySelector('img')!; return [s.backgroundColor, s.color, s.height, s.paddingLeft, i.width, i.height, i.naturalWidth > 0]; }), ['rgb(255, 255, 255)', 'rgb(31, 31, 31)', '52px', '15.6px', 26, 26, true]);
  await look('google-login');
});

test('들어오지 못하면 까닭을 버튼 위에 알리고, 새로 고치면 다시 나오지 않는다', async () => {
  for (const [name, title] of [['not_allowed', '초대받은 계정이 아닙니다'], ['not_verified', '이메일 확인이 끝나지 않은 계정입니다'], ['other_account', '처음 가입할 때와 다른 Google 계정입니다'], ['email_changed', 'Google 계정의 이메일이 바뀌었습니다'], ['owner_unsure', '운영자로 쓸 수 없는 계정입니다'], ['expired', '시간이 지나 로그인하지 못했습니다'], ['failed', '로그인하지 못했습니다'], ['toString', '로그인하지 못했습니다'], ['removed', '계정을 삭제했습니다']]) {
    await page.goto(`${URL_}/?login=${name}`);
    await screen.ready(title!);
    assert.equal(page.url(), `${URL_}/`);
  }
  await page.reload();
  await google().waitFor();
  assert.equal(await page.getByText('계정을 삭제했습니다').count(), 0);
  // 진짜 길로 돌아온 것: 취소와 허락하지 않은 이메일
  await enter(null);
  await screen.ready('로그인을 취소했습니다');
  await look('google-canceled');
  await enter(who('모르는 사람', 'stranger'));
  await screen.ready('초대받은 계정이 아닙니다');
  await look('google-not-allowed');
});

test('로그인하지 않고 예시의 모든 단계를 둘러본다. 고치려 하면 알리고, 서버에 쓰는 요청과 바깥 요청이 없고, 파일이 바뀌지 않는다', async () => {
  const was = printOf(), sent: string[] = [], lost: string[] = [], seen = (r: import('playwright-core').Request) => { if (r.method() !== 'GET') sent.push(`${r.method()} ${r.url()}`); }, got = (r: import('playwright-core').Response) => { if (r.status() >= 400) { lost.push(`${r.status()} ${r.url()}`); console.log(lost.at(-1)); } };
  await page.goto(URL_);
  page.on('request', seen);
  page.on('response', got);
  await page.getByRole('link', {name: '예시로 둘러보기', exact: true}).click();
  await screen.ready('예시 영상, 보기 전용');
  await page.getByText('발사 두 시간 전').first().waitFor();
  assert.doesNotMatch(await page.locator('body').innerText(), /내 영상으로 돌아가기|로그아웃/);
  await look('tour-script');
  // 글 칸에 적으려 하면
  const box = page.locator('main textarea:visible, main input:visible:not([type=checkbox]):not([type=range])').first(), text = await box.inputValue();
  await box.click();
  await page.keyboard.press('End');
  await page.keyboard.type('고침');
  await page.keyboard.press('Backspace');
  assert.equal(await box.inputValue(), text);
  await page.getByText(/예시 영상은 볼 수만 있습니다/).waitFor();
  for (const [step, name] of [['자료', 'scenes'], ['편집', 'edit'], ['완성', 'done'], ['주제', 'topic']] as const) {
    await page.getByRole('list', {name: '제작 단계'}).getByRole('button', {name: new RegExp(step)}).click();
    await page.waitForLoadState('networkidle');
    await page.waitForTimeout(600);
    await look(`tour-${name}`);
    // 보이는 버튼을 모두 눌러 본다. 무엇을 눌러도 고쳐지지 않는다
    const buttons = page.locator('main button:visible:enabled'), count = await buttons.count(), here = page.url();
    for (let i = 0; i < Math.min(count, 60); i++) {
      if (await page.locator('dialog[open]').count()) await page.keyboard.press('Escape');
      if (page.url() !== here) { await page.goto(here); await page.waitForLoadState('networkidle'); }
      const b = buttons.nth(i);
      if (!(await b.isVisible().catch(() => false)) || !(await b.isEnabled().catch(() => false)) || /다운로드/.test(await b.innerText().catch(() => ''))) continue;
      await b.click({timeout: 2000}).catch(() => {});
    }
    if (await page.locator('dialog[open]').count()) await page.keyboard.press('Escape');
    if (page.url() !== here) await page.goto(here);
  }
  await page.goto(`${URL_}${P}/material`);
  await page.waitForLoadState('networkidle');
  await look('tour-material');
  await page.goto(`${URL_}${P}/play`);
  await page.waitForLoadState('networkidle');
  await look('tour-play');
  page.off('request', seen);
  page.off('response', got);
  assert.deepEqual(sent, [], '서버에 쓰는 요청이 없다');
  assert.deepEqual(lost, [], '실패한 요청이 없다');
  assert.deepEqual(printOf(), was, '자료 폴더가 그대로다');
  await page.getByRole('link', {name: '로그인하고 내 영상 만들기'}).click();
  await google().waitFor();
});

test('처음 들어오면 예시가 먼저 보이고, 복사하면 고칠 수 있다. 옆 메뉴 아래에 누구인지 나온다', async () => {
  await enter(A);
  await page.getByRole('heading', {name: '우주로 간 샌드위치'}).waitFor();
  const me = page.getByRole('region', {name: '내 계정'});
  assert.match(await me.innerText(), /김하늘\s+sky@example\.com\s+사용량\s*로그아웃\s*모든 기기에서 로그아웃/);
  await look('first-home');
  await page.getByRole('link', {name: /대본/}).first().click();
  await screen.ready('예시 영상, 보기 전용');
  await look('tour-member', false);
  await screen.button('내 계정').click();
  await look('me-compact', false);
  await page.keyboard.press('Escape');
  await screen.button('내 영상으로 복사').click();
  await page.waitForURL((u) => !u.pathname.includes(EXAMPLE_ID) && u.pathname.startsWith('/p/'));
  await screen.ready('자동 저장됨');
  assert.equal(await page.getByText('예시 영상, 보기 전용').count(), 0);
  await page.goto(URL_);
  await page.getByRole('region', {name: '최근에 작업한 영상'}).waitFor();
  await look('home-member');
  // 휴대전화에서는 메뉴를 열면 나온다
  await page.setViewportSize({width: 390, height: 844});
  assert.equal(await me.isVisible(), false);
  await page.getByRole('button', {name: '메뉴 열기'}).click();
  await me.getByRole('button', {name: '로그아웃', exact: true}).waitFor();
  await screen.shot('menu-phone', 390);
  assert.deepEqual(await wide(page), []);
  await page.setViewportSize({width: 1440, height: 900});
});

test('설정에 쓸 수 있는 만큼이 나오고, 휴지통에서 완전히 삭제한다', async () => {
  await page.getByRole('button', {name: /관리$/}).first().click();
  await screen.button('휴지통으로 이동').click();
  await page.getByRole('heading', {name: '우주로 간 샌드위치'}).waitFor();
  await page.goto(`${URL_}/settings#save`);
  await page.getByText('3편 중 1편').waitFor();
  await page.getByText(/저절로 삭제/).waitFor();
  await look('settings-limits');
  // 서버에서 쓸 수 없는 Claude 구독은 설정에서도, AI를 고르는 곳에서도 보이지 않는다
  assert.doesNotMatch(await page.locator('main').innerText(), /Claude (구독|호출)/);
  await page.getByRole('button', {name: '조사, 세부 정하기, 대본, 자료 고르기, 검토, AI 편집 요청 AI 변경'}).click();
  assert.deepEqual(await page.locator('#maker option').evaluateAll((all) => all.map((o) => o.textContent)).then((all) => all.filter((x) => /구독/.test(x!))), []);
  await look('pick-ai', false);
  await page.keyboard.press('Escape');
  await screen.button('우주로 간 샌드위치 완전히 삭제').click();
  await look('trash-forever', false);
  await page.locator('dialog').getByRole('button', {name: '완전히 삭제'}).click();
  await screen.ready('비어 있음');
  await page.getByText('3편 중 0편').waitFor();
});

test('차례를 기다리는 동안 앞에 몇 명이 있는지 보인다', async () => {
  const id = await page.evaluate(async () => ((await (await fetch('/api/example', {method: 'POST', headers: {'x-app': '1'}})).json()) as {id: string}).id);
  let kind = 'render';
  await page.route(`**/api/projects/${id}`, async (route) => { const res = await route.fetch(), body = await res.json(), at = new Date().toISOString(); await route.fulfill({response: res, json: {...body, job: {v: 1, kind, state: 'running', step: '', done: 0, total: 0, log: [], started: at, updated: at, resets_at: null, ahead: 2, resume: null, error: null}}}); });
  await page.goto(`${URL_}/p/${id}/done`);
  await screen.ready('앞에 2명이 있습니다');
  await look('waiting-film');
  kind = 'dub';
  await page.goto(`${URL_}/p/${id}/script`);
  await page.getByRole('button', {name: '더빙', exact: true}).or(page.getByRole('tab', {name: '더빙'})).first().click();
  await screen.ready('앞에 2명이 있습니다');
  await look('waiting-dub', false);
  await page.unroute(`**/api/projects/${id}`);
});

test('쓰던 중에 로그인이 끝나면 새 탭에서 로그인하고, 쓰던 글이 그대로 이어진다', async () => {
  await page.goto(URL_);
  await page.getByLabel('새 영상의 주제').fill('비 오는 날의 기차역');
  await page.keyboard.press('Enter');
  await screen.ready('주제와 길이를 정해 주세요');
  await look('new-topic');
  await page.context().clearCookies();
  await page.getByLabel(/^상세 내용/).fill('로그인이 끝난 뒤에 적은 글');
  await page.getByRole('heading', {name: '다시 로그인해 주세요'}).waitFor();
  await look('google-again');
  person = A;
  const [tab] = await Promise.all([page.waitForEvent('popup'), google().click()]);
  await tab.getByRole('heading', {name: '내 영상', exact: true}).waitFor();
  await tab.close();
  await page.getByRole('heading', {name: '다시 로그인해 주세요'}).waitFor({state: 'detached'});
  assert.equal(await page.getByLabel(/^상세 내용/).inputValue(), '로그인이 끝난 뒤에 적은 글');
  await page.getByLabel(/^상세 내용/).press('End');
  await page.keyboard.type('!');
  await screen.ready('자동 저장됨');
  expected();
});

test('다른 사람으로 로그인하면 열어 둔 탭에서도 앞사람의 것이 사라진다', async () => {
  await page.goto(URL_);
  await page.getByText('비 오는 날의 기차역').first().waitFor();
  const [tab] = await Promise.all([page.waitForEvent('popup'), page.evaluate(() => void window.open('/'))]);
  await tab.getByRole('button', {name: '로그아웃', exact: true}).click();
  await tab.getByRole('button', {name: 'Google 계정으로 로그인'}).waitFor();
  person = B;
  await tab.getByRole('button', {name: 'Google 계정으로 로그인'}).click();
  await tab.getByText('sea@example.com').waitFor();
  assert.doesNotMatch(await tab.locator('body').innerText(), /기차역|김하늘/);
  // 앞의 탭은 다음에 서버와 말할 때 처음부터 다시 연다
  await page.bringToFront();
  await page.evaluate(() => document.querySelector<HTMLAnchorElement>('nav a[href="/template"]')?.click());
  await page.getByText('sea@example.com').waitFor({timeout: 40_000});
  assert.doesNotMatch(await page.locator('body').innerText(), /기차역|김하늘/);
  assert.equal(await page.evaluate(() => Object.keys(localStorage).length + Object.keys(sessionStorage).length), 0);
  await tab.close();
  expected();
});

test('계정을 삭제하면 첫 화면으로 돌아와 알리고, 그 사람의 폴더가 없다', async () => {
  const users = () => (fs.existsSync(path.join(app.data, 'users')) ? fs.readdirSync(path.join(app.data, 'users')).length : 0);
  await page.goto(URL_);
  await page.getByLabel('새 영상의 주제').fill('바다의 영상');
  await page.keyboard.press('Enter');
  await screen.ready('주제와 길이를 정해 주세요');
  const had = users();
  await page.goto(`${URL_}/settings#login`);
  await page.getByRole('heading', {name: '계정 삭제'}).scrollIntoViewIfNeeded();
  await look('settings-account');
  await screen.button('계정 삭제').click();
  const dialog = page.locator('dialog'), last = dialog.getByRole('button', {name: '계정 삭제', exact: true});
  assert.equal(await last.isDisabled(), true);
  await dialog.getByRole('textbox').fill('삭제');
  await look('remove-account');
  await last.click();
  await screen.ready('계정을 삭제했습니다');
  assert.equal(users(), had - 1);
  await look('account-removed', false);
});

test('서버의 기록에 이메일, 이름, 열쇠가 없다', () => {
  const log = app.log.join('');
  for (const x of ['@example.com', '김하늘', '이바다', 'GOCSPX']) assert.ok(!log.includes(x), x);
});
