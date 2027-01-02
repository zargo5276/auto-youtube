import assert from 'node:assert/strict';
import {randomBytes} from 'node:crypto';
import {after, before, test} from 'node:test';
import type {Page} from 'playwright-core';
import {open} from './browser.ts';
import {removeFolder, startApp, tempFolder} from './start-app.ts';

/** 처음 가입한 회원이 진짜 서버에서 확인하고 홈까지 가는 길. 다른 화면 시험은 로그인하는 대로 확인한 것으로 치므로 여기서만 본다. Google은 가짜다 */
const PORT = 24498, URL_ = `http://localhost:${PORT}`, dir = tempFolder(), secret = () => randomBytes(32).toString('base64url'), EMAIL = 'new@example.com';
let app: Awaited<ReturnType<typeof startApp>>, screen: Awaited<ReturnType<typeof open>>, page: Page;
before(async () => {
  app = await startApp(dir, PORT, {ASK_AGREE: '1', SERVER_MODE: '1', SITE_URL: URL_, GOOGLE_CLIENT_ID: '1234-fake.apps.googleusercontent.com', GOOGLE_CLIENT_SECRET: `fake`, OWNER_EMAIL: 'owner@example.com', ALLOWED_EMAILS: EMAIL, OPERATOR_NAME: '하늘공방', CONTACT_EMAIL: 'help@example.com', LOGIN_SECRET: secret(), KEYS_SECRET: secret()});
  screen = await open(URL_);
  page = screen.page;
  await page.context().route('https://accounts.google.com/**', (route) => {
    const state = new URL(route.request().url()).searchParams.get('state')!, code = Buffer.from(JSON.stringify({name: '새 사람', email: EMAIL, sub: 'sub-new'})).toString('base64url');
    return route.fulfill({status: 302, headers: {location: `${URL_}/api/auth/callback/google?${new URLSearchParams({state, code})}`}});
  });
});
after(async () => { await screen?.browser.close(); await app?.kill(); removeFolder(dir); });
const enter = async () => { await page.goto(URL_); await page.getByRole('button', {name: 'Google 계정으로 로그인'}).click(); await page.getByRole('heading', {name: '시작하기 전에 확인해 주세요'}).waitFor(); };
const home = () => page.evaluate(() => fetch('/api/home', {headers: {'x-app': '1'}}).then((r) => r.status));

test('가입한 회원은 두 가지를 확인해야 작업실에 들어가고, 다시 들어올 때는 묻지 않는다', async () => {
  await enter();
  assert.equal(await home(), 403);
  const go = page.getByRole('button', {name: '가입하고 시작'});
  assert.ok(await go.isDisabled());
  await page.getByLabel('만 18세 이상입니다.').check();
  assert.ok(await go.isDisabled());
  await page.getByLabel('이용약관을 읽었고 동의합니다.').check();
  await go.click();
  await page.getByRole('heading', {name: '첫 영상까지 3단계'}).waitFor();
  assert.equal(await home(), 200);
  await page.reload();
  await page.getByRole('heading', {name: '첫 영상까지 3단계'}).waitFor();
});

test('약관과 문의에는 서버에 적은 운영자와 이메일이 나온다', async () => {
  await page.goto(`${URL_}/terms`);
  await page.getByText('하늘공방').first().waitFor();
  await page.goto(`${URL_}/contact`);
  await page.getByText('help@example.com').first().waitFor();
});

test('그만두면 계정을 지우고, 다시 들어오면 처음부터 확인한다', async () => {
  await page.evaluate(() => fetch('/api/account?sure=1', {method: 'DELETE', headers: {'x-app': '1'}}));
  await enter();
  await page.getByRole('button', {name: '그만두기'}).click();
  await page.getByRole('button', {name: '계정 지우기'}).click();
  await page.getByRole('button', {name: 'Google 계정으로 로그인'}).waitFor();
  assert.equal(await home(), 401);
  await enter();
  assert.equal(await home(), 403);
});
