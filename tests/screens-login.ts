import assert from 'node:assert/strict';
import {randomBytes} from 'node:crypto';
import fs from 'node:fs';
import {after, before, test} from 'node:test';
import type {Page} from 'playwright-core';
import {makeHash} from '../src/server/login.ts';
import {open} from './browser.ts';
import {removeFolder, startApp, tempFolder} from './start-app.ts';

/** 서버 모드의 화면: 로그인, 쓰던 중에 로그인이 끝난 때, 로그아웃, 서버에서 달라지는 말과 버튼. 휴대전화 폭도 본다 */
const PORT = 24411, URL_ = `http://localhost:${PORT}`, PASSWORD = '노란 우산이 지붕 위를 걷는다 4', dir = tempFolder();
let app: Awaited<ReturnType<typeof startApp>>, screen: Awaited<ReturnType<typeof open>>, page: Page;
before(async () => {
  app = await startApp(dir, PORT, {SERVER_MODE: '1', SITE_URL: URL_, LOGIN_HASH: await makeHash(PASSWORD), LOGIN_SECRET: randomBytes(32).toString('base64url')});
  screen = await open(URL_);
  page = screen.page;
  // 앞에 있는 프록시가 적어 주는 주소
  await page.setExtraHTTPHeaders({'x-real-ip': '203.0.113.9'});
});
after(async () => { await screen?.browser.close(); await app?.kill(); removeFolder(dir); });
/** 로그인하지 않은 때의 401과 429는 브라우저가 콘솔에 적는다. 그것만 빼고 본다 */
const expected = () => { const rest = screen.wrong.filter((w) => !/status of (401|429)/.test(w)); screen.wrong.splice(0, screen.wrong.length, ...rest); };
const phone = async (name: string) => {
  await page.setViewportSize({width: 390, height: 844});
  await screen.shot(name, 390);
  assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), `${name}: 옆으로 넘친다`);
  await page.setViewportSize({width: 1440, height: 900});
};
const enter = async (password: string) => { await page.getByLabel('비밀번호', {exact: true}).fill(password); await page.keyboard.press('Enter'); };

test('로그인하지 않으면 로그인 화면만 보이고, 틀리면 까닭을 알린다', async () => {
  await page.goto(`${URL_}/settings`);
  await page.getByRole('heading', {name: '로그인'}).waitFor();
  assert.equal(await page.getByRole('heading').count(), 1);
  assert.equal(await screen.button('로그인').isDisabled(), true);
  assert.equal(await page.locator('#password').evaluate((e) => e === document.activeElement), true, '바로 적을 수 있다');
  await screen.look('login');
  await phone('login');
  await enter('이 비밀번호는 틀립니다');
  await screen.ready('비밀번호가 맞지 않습니다');
  assert.equal(await page.locator('#password').getAttribute('aria-invalid'), 'true');
  await screen.button('비밀번호 보기').click();
  assert.equal(await page.locator('#password').getAttribute('type'), 'text');
  await screen.button('비밀번호 가리기').click();
  expected();
  await screen.look('login-wrong');
  await phone('login-wrong');
});

test('로그인하면 열려던 화면이 나오고, 서버에서 쓸 수 없는 것은 보이지 않는다', async () => {
  await page.getByLabel(/이 기기에서 로그인 유지/).check();
  await enter(PASSWORD);
  await page.getByRole('heading', {name: '저장', exact: true}).waitFor();
  const cookie = (await page.context().cookies()).find((c) => c.name === '__Host-studio')!;
  assert.deepEqual([cookie.httpOnly, cookie.secure, cookie.sameSite], [true, true, 'Strict']);
  assert.ok(!(await page.evaluate(() => document.cookie)).includes('studio'));
  assert.equal(await page.getByText('폴더 열기').count(), 0);
  assert.doesNotMatch(await page.locator('body').innerText(), /이 PC|\.env/);
  await page.getByRole('heading', {name: '저장', exact: true}).scrollIntoViewIfNeeded();
  await screen.look('settings-server');
  const [file] = await Promise.all([page.waitForEvent('download'), screen.button('백업 파일 다운로드').click()]);
  assert.match(file.suggestedFilename(), /\.tar$/);
  assert.ok(fs.statSync((await file.path())!).size % 512 === 0);
  await page.goto(URL_);
  await screen.ready('글을 쓸 AI를 먼저 골라 주세요');
  assert.doesNotMatch(await page.locator('body').innerText(), /이 PC|폴더 열기/);
  await screen.look('home-server');
});

test('쓰던 중에 로그인이 끝나면 화면을 덮고, 다시 로그인하면 쓰던 글이 그대로 이어진다', async () => {
  await page.getByLabel('새 영상의 주제').fill('비 오는 날의 기차역');
  await page.keyboard.press('Enter');
  await screen.ready('어떤 영상을 만들까요?');
  await page.context().clearCookies();
  await page.getByLabel(/^상세 내용/).fill('로그인이 끝난 뒤에 적은 글');
  await page.getByRole('heading', {name: '다시 로그인해 주세요'}).waitFor();
  expected();
  await screen.look('login-again');
  await enter(PASSWORD);
  await page.getByRole('heading', {name: '다시 로그인해 주세요'}).waitFor({state: 'detached'});
  assert.equal(await page.getByLabel(/^상세 내용/).inputValue(), '로그인이 끝난 뒤에 적은 글');
  await page.getByLabel(/^상세 내용/).press('End');
  await page.keyboard.type('!');
  await screen.ready('자동 저장됨');
  await page.reload();
  await screen.ready('어떤 영상을 만들까요?');
  assert.equal(await page.getByLabel(/^상세 내용/).inputValue(), '로그인이 끝난 뒤에 적은 글!');
  expected();
});

test('로그아웃하면 뒤로 가도 아무것도 보이지 않고, 여러 번 틀리면 기다리게 한다', async () => {
  await page.goto(`${URL_}/settings#login`);
  await screen.button('모든 기기에서 로그아웃').click();
  await screen.look('logout-all');
  await screen.button('취소').click();
  // 디스크가 가득 차도 로그아웃되고, 적지 못한 것을 알린다
  fs.writeFileSync(`${dir}/full.txt`, '');
  await screen.button('로그아웃').click();
  await screen.ready('로그아웃했지만 서버에 기록하지 못했습니다');
  await screen.look('logout-unsaved');
  fs.rmSync(`${dir}/full.txt`);
  await enter(PASSWORD);
  await page.getByRole('heading', {name: '내 영상'}).waitFor();
  await page.goto(`${URL_}/settings#login`);
  await screen.button('로그아웃').click();
  await page.getByRole('heading', {name: '로그인', exact: true}).waitFor();
  await page.locator('#password').waitFor();
  await page.goBack();
  await page.locator('#password').waitFor();
  assert.doesNotMatch(await page.locator('body').innerText(), /비 오는 날/);
  for (let i = 0; i < 6; i++) { await enter(`틀린 비밀번호 ${i}`); await page.locator('#why').waitFor(); }
  await page.getByText(/분 뒤에|초 뒤에/).first().waitFor();
  expected();
  await screen.look('login-wait');
  await phone('login-wait');
});
