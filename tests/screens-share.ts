import assert from 'node:assert/strict';
import {randomBytes} from 'node:crypto';
import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import {after, before, test} from 'node:test';
import type {Page} from 'playwright-core';
import {PUBLIC} from '../src/server/limits.ts';
import {makeHash} from '../src/server/login.ts';
import {open} from './browser.ts';
import {faint, wide} from './look-at.ts';
import {removeFolder, startApp, tempFolder} from './start-app.ts';

/** 보기 전용 공유의 화면: 운영자가 켜고 끄는 창, 로그인하지 않은 사람이 보는 페이지 */
const PORT = 24474, URL_ = `http://localhost:${PORT}`, PASSWORD = '노란 우산이 지붕 위를 걷는다 4', dir = tempFolder(), shots = process.env.SHOTS;
let app: Awaited<ReturnType<typeof startApp>>, screen: Awaited<ReturnType<typeof open>>, guest: Awaited<ReturnType<typeof open>>, page: Page, seen: Page, id = '', link = '';
before(async () => {
  app = await startApp(dir, PORT, {SERVER_MODE: '1', SITE_URL: URL_, LOGIN_HASH: await makeHash(PASSWORD), LOGIN_SECRET: randomBytes(32).toString('base64url')});
  screen = await open(URL_); page = screen.page;
  guest = await open(URL_); seen = guest.page;
  for (const p of [page, seen]) await p.setExtraHTTPHeaders({'x-real-ip': '203.0.113.9'});
  await page.context().grantPermissions(['clipboard-read', 'clipboard-write'], {origin: URL_});
  await page.goto(URL_);
  await page.getByLabel('비밀번호', {exact: true}).fill(PASSWORD);
  await page.keyboard.press('Enter');
  await page.getByRole('navigation', {name: '주 메뉴'}).waitFor();
  id = await page.evaluate(async () => (await (await fetch('/api/example', {method: 'POST', headers: {'x-app': '1'}})).json()).id as string);
  screen.wrong.length = 0;
});
after(async () => { await screen?.browser.close(); await guest?.browser.close(); await app?.kill(); removeFolder(dir); });
/** 404는 브라우저가 콘솔에 적는다 */
const settle = (s: typeof screen) => { const rest = s.wrong.filter((w) => !/status of (401|404)/.test(w)); s.wrong.length = 0; assert.deepEqual(rest, []); };
const whole = async (name: string, width: number) => { if (!shots) return; const height = await seen.evaluate(() => document.querySelector('[class*=_page_]')!.scrollHeight); await seen.setViewportSize({width, height: Math.min(height, 6000)}); await seen.waitForTimeout(200); await seen.screenshot({path: path.join(shots, `${name}-${width}-whole.png`)}); await seen.setViewportSize({width, height: 900}); };

test('운영자가 완성 화면에서 켜고 주소를 복사한다', async () => {
  await page.goto(`${URL_}/p/${id}/done`);
  await screen.button('보기 전용으로 공유').click();
  await page.getByText('주소를 아는 사람은 누구나').waitFor();
  await page.getByText(/^함께 공개되는 자료 출처 \d+개$/).waitFor();
  await page.getByRole('dialog').getByText('발사 날 아침의 존 영').waitFor();
  await screen.look('share-off');
  await screen.button('공유 켜기').click();
  await page.getByLabel('공유 주소').waitFor();
  link = await page.getByLabel('공유 주소').inputValue();
  assert.match(link, new RegExp(`^${URL_}/s/[\\w-]{32}$`));
  await screen.button('주소 복사').click();
  assert.equal(await page.evaluate(() => navigator.clipboard.readText()), link);
  await page.getByText('주소를 복사했습니다').waitFor({state: 'hidden'});
  await screen.look('share-on');
  assert.deepEqual(await faint(page), []);
});

test('로그인하지 않은 사람이 영상, 문장별 근거, 출처를 보고, 시각을 누르면 그 문장부터 재생한다', async () => {
  const asked: string[] = [];
  seen.on('request', (r) => asked.push(new URL(r.url()).pathname));
  await seen.goto(link);
  await seen.getByRole('heading', {level: 1}).waitFor();
  await seen.waitForFunction(() => document.querySelector('video')!.readyState >= 2);
  await seen.getByRole('heading', {name: '문장별 근거'}).waitFor();
  assert.equal(await seen.getByRole('textbox').count(), 0);
  await guest.look('shared');
  assert.deepEqual(await faint(seen), []);
  await whole('shared', 1440);
  const times = seen.getByRole('button', {name: /부터 재생$/});
  await times.nth(3).focus();
  await seen.keyboard.press('Enter');
  await seen.waitForFunction(() => document.querySelectorAll('ol li')[3]!.getAttribute('aria-current') === 'true');
  await seen.evaluate(() => document.querySelector('video')!.pause());
  await guest.shot('shared-line');
  await seen.setViewportSize({width: 390, height: 844});
  await seen.waitForTimeout(200);
  assert.deepEqual(await wide(seen), []);
  await guest.shot('shared', 390);
  await whole('shared', 390);
  await seen.setViewportSize({width: 1440, height: 900});
  // 이 페이지는 공유한 것 말고는 아무것도 묻지 않는다
  assert.deepEqual([...new Set(asked.filter((p) => p.startsWith('/api/')).map((p) => p.replace(/[\w-]{32}/, ':t')))].sort().filter((p) => p !== '/api/login'), ['/api/shared/:t', '/api/shared/:t/film']);
  settle(guest);
});

test('한도를 넘으면 까닭이 영상 자리에 나온다', async () => {
  await seen.route('**/api/shared/*/film', (r) => r.fulfill({status: 429, contentType: 'application/json', body: JSON.stringify({error: {code: 'too_many', message: '오늘 보낼 수 있는 영상의 양을 모두 썼습니다', next: '내일 다시 열어 주세요.'}})}));
  await seen.goto(link);
  await seen.getByText('오늘 보낼 수 있는 영상의 양을 모두 썼습니다. 내일 다시 열어 주세요.').waitFor();
  await seen.getByRole('heading', {name: '문장별 근거'}).waitFor();
  await guest.shot('shared-limit');
  await seen.unroute('**/api/shared/*/film');
  guest.wrong.length = 0;
});

test('진짜 연결에서도 정한 수까지만 열리고, 떠난 사람의 자리는 비고, 끄면 보내던 것이 끊긴다', async () => {
  // 연결의 완충보다 큰 파일이어야 보내는 도중이 생긴다
  const big = 60_000_000, folder = path.join(app.data, 'projects', id, 'render'), info = JSON.parse(fs.readFileSync(path.join(folder, 'film.json'), 'utf8')), film = path.join(folder, 'film.mp4'), was = fs.readFileSync(film);
  fs.writeFileSync(film, Buffer.concat([was, Buffer.alloc(big - was.length)]));
  fs.writeFileSync(path.join(folder, 'film.json'), JSON.stringify({...info, size: big}));
  const token = await page.evaluate(async (p) => (await (await fetch(`/api/projects/${p}/share`, {method: 'PUT', headers: {'x-app': '1'}})).json()).share.token as string, id);
  const open1 = () => new Promise<{res: http.IncomingMessage; cut: Promise<boolean>}>((yes, no) => http.get(`${URL_}/api/shared/${token}/film`, {agent: false, headers: {'x-real-ip': '203.0.113.50'}}, (res) => { res.pause(); res.on('error', () => {}); yes({res, cut: new Promise((done) => { res.on('close', () => done(!res.complete)); })}); }).on('error', no));
  const held = await Promise.all(Array.from({length: PUBLIC.each}, open1));
  assert.ok(held.every((x) => x.res.statusCode === 200));
  const over = await open1(); assert.equal(over.res.statusCode, 429); over.res.destroy();
  held[0]!.res.destroy();
  let again = 0; for (let i = 0; i < 40 && again !== 200; i++) { await page.waitForTimeout(50); const x = await open1(); again = x.res.statusCode!; x.res.destroy(); }
  assert.equal(again, 200, '떠난 사람의 자리가 빈다');
  await page.evaluate(async (p) => { await fetch(`/api/projects/${p}/share`, {method: 'DELETE', headers: {'x-app': '1'}}); }, id);
  for (const x of held.slice(1, 4)) { x.res.resume(); assert.equal(await x.cut, true, '다 받기 전에 끊긴다'); }
  for (const x of held) x.res.destroy();
  fs.writeFileSync(film, was);
  fs.writeFileSync(path.join(folder, 'film.json'), JSON.stringify(info));
  await page.reload();
  await screen.button('보기 전용으로 공유').click();
  await screen.button('공유 켜기').click();
  link = await page.getByLabel('공유 주소').inputValue();
  await seen.goto(link);
});

test('끄면 보던 사람이 새로 고쳤을 때 없는 페이지가 나온다', async () => {
  await screen.button('공유 끄기').click();
  await screen.ready('공유를 껐습니다. 이제 그 주소는 열리지 않습니다');
  settle(screen);
  const res = await seen.goto(link);
  assert.equal(res!.status(), 404);
  await seen.getByRole('heading', {name: '없는 페이지입니다'}).waitFor();
  settle(guest);
});
