import assert from 'node:assert/strict';
import {randomBytes} from 'node:crypto';
import fs from 'node:fs';
import {after, before, test} from 'node:test';
import type {Page} from 'playwright-core';
import {makeHash} from '../src/server/login.ts';
import {open} from './browser.ts';
import {faint, wide} from './look-at.ts';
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
  await page.getByRole('heading', {name: '출처를 확인하며 만드는 해설 영상'}).waitFor();
  assert.equal(await page.getByRole('form', {name: '로그인'}).count(), 1);
  assert.doesNotMatch(await page.locator('body').innerText(), /내 영상|설정/);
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

test('첫 화면: 로그인 전에는 작은 글꼴과 프로그램만 받고, 움직임을 줄이면 예시를 저절로 재생하지 않는다', async () => {
  const got: string[] = [];
  // 앞 시험에서 비밀번호를 적을 때 미리 받던 작업실 파일이 섞이지 않게 먼저 떠난다
  await page.goto('about:blank');
  page.on('response', (res) => got.push(new URL(res.url()).pathname));
  await page.goto(URL_);
  await page.getByRole('heading', {name: '출처를 확인하며 만드는 해설 영상'}).waitFor();
  await page.waitForLoadState('networkidle');
  await page.waitForTimeout(1600);
  assert.deepEqual(got.filter((p) => /Pretendard|Gowun|App-|Film-|\.mp4/.test(p)), []);
  assert.deepEqual(await page.evaluate(() => [...document.fonts].filter((f) => f.status === 'loaded' && /* 받지 않고 기기에 있는 것을 쓴다 */ !f.family.includes('Studio Wait')).map((f) => `${f.family.replaceAll('"', '')} ${f.weight}`).sort()), ['Studio First 400', 'Studio First 600', 'Studio First Display 700']);
  assert.equal(await page.getByLabel('예시 영상', {exact: true}).evaluate((v: HTMLVideoElement) => v.paused && v.currentTime === 0), true);
  await page.getByText('제미니-타이탄 3호의 조종사 존 W. 영이').first().waitFor();
  assert.deepEqual(await faint(page), []);
  // 장면을 누르면 그 장면에서 멈춘 그림과 근거가 나온다
  await page.getByRole('button', {name: /샌드위치는 다른 동료가/}).click();
  await page.getByText('영은 동료 우주비행사이자 예비 조 선장인').first().waitFor();
  await page.waitForFunction(() => document.querySelector<HTMLVideoElement>('video[aria-label="예시 영상"]')!.currentTime > 9);
  assert.equal(await page.getByLabel('예시 영상', {exact: true}).evaluate((v: HTMLVideoElement) => v.paused), true);
  await page.setViewportSize({width: 390, height: 844});
  assert.deepEqual(await wide(page), []);
  await page.setViewportSize({width: 1440, height: 900});
  await page.goto(`${URL_}/settings`);
  await page.locator('#password').waitFor();
  expected();
});

test('첫 화면의 움직임: 소리 없이 한 번 재생하고, 멈추면 근거가 나오고, 끝나면 되풀이하지 않는다', async () => {
  const moving = await screen.browser.newPage({viewport: {width: 1280, height: 720}, reducedMotion: 'no-preference'}), button = (name: string) => moving.getByRole('button', {name, exact: true}), video = moving.getByLabel('예시 영상', {exact: true});
  await moving.goto(URL_);
  await button('멈추기').waitFor();
  assert.deepEqual(await video.evaluate((v: HTMLVideoElement) => [v.muted, v.loop]), [true, false]);
  assert.equal(await moving.getByText('제미니-타이탄 3호의 조종사 존 W. 영이').first().isVisible(), true, '첫 장면의 근거가 함께 보인다');
  await moving.getByText('그런데 이 사람, 주머니에 샌드위치를 하나 챙겼어요.').first().waitFor();
  await moving.getByText('영은 발사대로 나가면서').first().waitFor();
  await button('멈추기').click();
  assert.equal(await moving.getByText('영은 발사대로 나가면서').first().isVisible(), true, '멈춰도 그 장면의 근거가 남는다');
  await button('이어서 보기').click();
  await video.evaluate((v: HTMLVideoElement) => { v.currentTime = v.duration - 0.4; });
  await button('소리와 함께 다시 보기').waitFor();
  await moving.getByText('간 첫 우주비행사였다').first().waitFor();
  await moving.waitForTimeout(400);
  assert.equal(await video.evaluate((v: HTMLVideoElement) => v.paused && v.ended), true);
  await button('소리와 함께 다시 보기').click();
  await button('멈추기').waitFor();
  assert.equal(await video.evaluate((v: HTMLVideoElement) => v.muted), false);
  await moving.close();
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
  await screen.ready('주제와 길이를 정해 주세요');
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
  await screen.ready('주제와 길이를 정해 주세요');
  assert.equal(await page.getByLabel(/^상세 내용/).inputValue(), '로그인이 끝난 뒤에 적은 글!');
  expected();
});

test('로그아웃하면 뒤로 가도 아무것도 보이지 않고, 여러 번 틀리면 기다리게 한다', async () => {
  await page.goto(`${URL_}/settings#login`);
  await page.locator('main').getByRole('button', {name: '모든 기기에서 로그아웃'}).click();
  await screen.look('logout-all');
  await screen.button('취소').click();
  // 디스크가 가득 차도 로그아웃되고, 적지 못한 것을 알린다
  fs.writeFileSync(`${dir}/full.txt`, '');
  await page.locator('main').getByRole('button', {name: '로그아웃', exact: true}).click();
  await screen.ready('로그아웃했지만 서버에 기록하지 못했습니다');
  await screen.look('logout-unsaved');
  fs.rmSync(`${dir}/full.txt`);
  await enter(PASSWORD);
  await page.getByRole('heading', {name: '내 영상'}).waitFor();
  await page.goto(`${URL_}/settings#login`);
  await page.locator('main').getByRole('button', {name: '로그아웃', exact: true}).click();
  await page.getByRole('form', {name: '로그인'}).waitFor();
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
