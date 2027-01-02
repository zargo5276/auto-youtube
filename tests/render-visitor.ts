import assert from 'node:assert/strict';
import {createHash, randomBytes} from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import {after, before, test} from 'node:test';
import {setTimeout as wait} from 'node:timers/promises';
import type {Page} from 'playwright-core';
import {ff, measureLoudness} from '../src/server/ffmpeg.ts';
import {makeHash} from '../src/server/login.ts';
import {open} from './browser.ts';
import {ready, type Ready} from './ready.ts';
import {removeFolder, startApp} from './start-app.ts';

/** 서버 모드에서 진짜 브라우저가 영상을 끝까지 그린다. 같은 영상을 이 PC의 방식(숨긴 브라우저)으로도 만들어 견준다. 구간은 4초로 줄이고 밖으로 나가는 길은 막는다. WITH_SCRATCH=1이면 만드는 동안의 파일을 임시 디스크(SCRATCH_DIR)에 둔다 */
const PORT = 24452, URL_ = `http://localhost:${PORT}`, PASSWORD = '하얀 고래가 계단을 오른다 7';
let r: Ready, app: Awaited<ReturnType<typeof startApp>>, screen: Awaited<ReturnType<typeof open>>, page: Page, id = '', local = '', slow = 12_000;
const set = (mode: object = {}) => fs.writeFileSync(path.join(r.dir, 'film.json'), JSON.stringify({part: 4, ...mode}));
const kept = () => path.join(app.data, 'projects', id, 'render'), SCRATCH = process.env.WITH_SCRATCH === '1';
/** 구간이 있는 폴더 */
const folder = () => (SCRATCH ? path.join(r.dir, 'work', 'owner', id) : kept());
const made = () => (fs.existsSync(folder()) ? fs.readdirSync(folder()).filter((f) => /^[0-9a-f]{16}\.mp4$/.test(f)) : []);
/** 로그인한 화면의 눈으로 읽는다 */
const get = (on: Page = page) => on.evaluate(async (at) => (await fetch(at)).json(), `/api/projects/${id}`) as Promise<any>;
const until = async <T>(look: () => Promise<T> | T, what: string, ms = 120_000): Promise<T> => { for (const end = Date.now() + ms; ; await wait(200)) { const got = await look(); if (got) return got; assert.ok(Date.now() < end, `기다렸지만 되지 않았다: ${what}`); } };
const raw = async (file: string, at: number) => { const out = path.join(r.dir, 'frame.raw'); await ff('ffmpeg', ['-y', '-v', 'error', '-ss', String(at), '-i', file, '-frames:v', '1', '-vf', 'scale=320:180,format=gray', '-c:v', 'rawvideo', '-f', 'image2', out]); return fs.readFileSync(out); };
const shot = async (name: string) => { if (process.env.SHOTS) await page.screenshot({path: path.join(process.env.SHOTS, `${name}.png`)}); };
const watchPage = async (p: Page) => { await p.goto(`${URL_}/p/${id}/done`); };

before(async () => {
  r = await ready(PORT, {lines: 4, find: true});
  set();
  await r.app.kill(); Object.assign(r.app, await startApp(r.dir, PORT));
  id = await r.make();
  const left = (await r.get(id)).view.board.filter((b: any) => b.why);
  if (left.length) await r.ok('PATCH', `/projects/${id}/scenes`, left.map((b: any) => ({id: b.id, kept: b.print, sure: true})));
  await r.ok('POST', `/projects/${id}/confirm`, {what: 'watched'});
  // 이 PC의 방식으로 먼저 만든다
  await r.ok('POST', `/projects/${id}/job`, {kind: 'render'});
  const p = await r.done(id);
  assert.deepEqual([p.job.state, p.film.way, p.film.problems], ['done', 'web', []], JSON.stringify(p.job.error));
  local = path.join(r.dir, 'local.mp4');
  fs.copyFileSync(path.join(r.app.data, 'projects', id, 'render/film.mp4'), local);
  await r.app.kill();
  fs.rmSync(path.join(r.app.data, 'projects', id, 'render'), {recursive: true});
  fs.rmSync(path.join(r.app.data, 'projects', id, 'job.json'));
  set({away: 12});
  app = await startApp(r.dir, PORT, {...(SCRATCH && {SCRATCH_DIR: path.join(r.dir, 'work')}), SERVER_MODE: '1', SITE_URL: URL_, LOGIN_HASH: await makeHash(PASSWORD), LOGIN_SECRET: randomBytes(32).toString('base64url')});
  screen = await open(URL_, ['--host-resolver-rules=MAP * ~NOTFOUND, EXCLUDE localhost']);
  // 탭을 여러 개 열 수 있게 묶음을 따로 만든다
  page = await (await screen.browser.newContext({viewport: {width: 1440, height: 900}, extraHTTPHeaders: {'x-real-ip': '203.0.113.9'}, reducedMotion: 'reduce'})).newPage();
  page.on('pageerror', (e) => screen.wrong.push(e.message));
  page.on('console', (m) => { if (m.type() === 'error' || /Content.Security/i.test(m.text())) screen.wrong.push(m.text()); });
  await page.goto(URL_);
  await page.getByLabel('비밀번호', {exact: true}).fill(PASSWORD);
  await page.keyboard.press('Enter');
  await page.getByRole('link', {name: '설정'}).first().waitFor();
});
after(async () => { await screen?.browser.close(); await (app ?? r?.app)?.kill(); if (r) removeFolder(r.dir); });

test('휴대폰과 H.264를 압축하지 못하는 브라우저에서는 시작하기 전에 까닭과 방법을 알린다', async () => {
  const cookies = await page.context().storageState();
  for (const [options, script, say] of [[{userAgent: 'Mozilla/5.0 (Linux; Android 16; Pixel 9) AppleWebKit/537.36 Chrome/140.0 Mobile Safari/537.36'}, '', 'PC에서 만들어 주세요'], [{}, 'delete window.VideoEncoder', '이 브라우저에서는 영상을 만들 수 없습니다']] as const) {
    const context = await screen.browser.newContext({...options, storageState: cookies, viewport: {width: 1440, height: 900}});
    if (script) await context.addInitScript(script);
    const p = await context.newPage();
    await p.goto(`${URL_}/p/${id}/edit`);
    await p.getByRole('button', {name: /^(영상 만들기|다시 만들기)$/}).first().click();
    await p.getByRole('dialog').getByText(say).waitFor();
    await p.getByRole('button', {name: '닫기', exact: true}).last().click();
    assert.equal((await get(p)).job, null, '시작하지 않았다');
    await context.close();
  }
});

test('영상 만들기를 누르면 이 브라우저가 그린다. 다른 화면으로 옮겨도 이어지고, 다른 창은 그리지 않는다', async () => {
  // 짧은 영상이라 몇 초면 끝난다. 구간마다 늦춰, 그리는 도중을 볼 수 있게 한다
  await page.context().route('**/api/render/*/done', async (route) => { await wait(slow); await route.continue().catch(() => {}); });
  // 시작이 거절된 창은 나중에 다른 창의 그리기를 빼앗지 않는다
  const two = await page.context().newPage();
  await two.goto(`${URL_}/p/${id}/edit`);
  await two.route('**/api/projects/*/job', (route) => route.fulfill({status: 409, json: {error: {code: 'busy', message: '다른 작업이 진행 중입니다', next: '지금 작업이 끝나면 할 수 있습니다.'}}}));
  await two.getByRole('button', {name: '영상 만들기', exact: true}).first().click();
  await two.getByText('다른 작업이 진행 중입니다').first().waitFor();
  // 거절된 창의 첫 연락이 늦게 닿는 때
  await two.route('**/api/projects/*/draw', async (route) => { await wait(3000); await route.continue().catch(() => {}); });
  await page.goto(`${URL_}/p/${id}/edit`);
  await page.getByRole('button', {name: '영상 만들기', exact: true}).first().click();
  await page.getByText('이 창을 열어 두세요').waitFor();
  await page.locator('iframe').waitFor({state: 'attached'});
  await wait(7000);
  assert.equal(await two.locator('iframe').count(), 0, '거절된 창이 가져갔다');
  await two.unroute('**/api/projects/*/job'); await two.unroute('**/api/projects/*/draw');
  await watchPage(two);
  await two.getByText('다른 창에서 만들고 있습니다').waitFor();
  assert.equal(await two.locator('iframe').count(), 0);
  // 이 창으로 가져온 뒤 평범하게 닫으면, 기다리지 않고 남은 창이 이어 그린다
  await two.getByRole('button', {name: '이 창에서 만들기'}).click();
  await two.locator('iframe').waitFor({state: 'attached'});
  await page.getByText('다른 창에서 만들고 있습니다').waitFor();
  two.on('dialog', (d) => void d.accept());
  const from = Date.now(), closed = two.waitForEvent('close');
  await two.close({runBeforeUnload: true});
  await closed;
  await page.locator('iframe').waitFor({state: 'attached', timeout: 60_000});
  console.log(`창을 닫고 다른 창이 이어 그리기까지 ${((Date.now() - from) / 1000).toFixed(1)}초`);
  assert.ok(Date.now() - from < 15_000);
  await page.getByRole('link', {name: '설정'}).first().click();
  await page.getByRole('link', {name: /영상 만드는 중/}).waitFor();
  await shot('draw-chip');
  const n = made().length;
  await until(() => made().length > n, '다른 화면에서도 구간이 늘어난다');
  await page.getByRole('link', {name: /영상 만드는 중/}).click();
  await page.getByText('이 창을 열어 두세요').waitFor();
  await shot('draw-mine');
});

test('새로 고치면 같은 구간부터 잇고, 창을 닫으면 쉬다가 이어서 만들면 끝까지 완성한다', async () => {
  page.on('dialog', (d) => void d.accept());
  const first = made(), times = Object.fromEntries(first.map((f) => [f, fs.statSync(path.join(folder(), f)).mtimeMs]));
  assert.ok(first.length >= 1);
  assert.equal((await get()).job.step, '장면 합성', `그리는 도중이다. 만든 구간 ${first.length}개`);
  // 닫히는 창의 마지막 연락이 늦게 닿는 일은 가끔만 생겨 여러 번 본다
  const waits: string[] = [];
  for (let i = 0; i < 6; i++) {
    await page.reload();
    const from = Date.now();
    await until(async () => await page.locator('iframe').count() > 0, `다시 그린다 ${i}: ${await page.getByText('다른 창에서 만들고 있습니다').count() ? '다른 창이 그린다고 한다' : ''}`, 20_000);
    waits.push(((Date.now() - from) / 1000).toFixed(1));
    await wait(1500);
  }
  console.log('새로 고친 뒤 다시 그리기까지(초)', waits.join());
  // 인터넷이 잠깐 끊겨도 이어진다
  await page.context().setOffline(true); await wait(4000); await page.context().setOffline(false);
  await page.goto('about:blank');
  await wait(14_000);
  // 여기부터는 가려진 창처럼 시계와 그리기 신호를 멈춘다. 일꾼의 시계(clock.ts)로 끝까지 그려야 한다
  await page.addInitScript(() => { if (location.pathname === '/render.html') { window.setTimeout = (() => 0) as unknown as typeof window.setTimeout; window.requestAnimationFrame = () => 0; } });
  await watchPage(page);
  await page.getByText('영상 만들기를 쉬고 있습니다').waitFor();
  await shot('draw-rest');
  const rested = await get();
  assert.equal(rested.job.state, 'interrupted');
  slow = 0;
  await page.getByRole('button', {name: '이어서 만들기'}).first().click();
  const p = await until(async () => { const x = await get(); return ['done', 'failed', 'canceled'].includes(x.job.state) && x; }, '완성', 300_000);
  assert.equal(p.job.state, 'done', JSON.stringify(p.job.error));
  for (const f of first) assert.equal(fs.statSync(path.join(folder(), f)).mtimeMs, times[f], '만든 구간을 다시 만들지 않았다');
  assert.deepEqual([p.film.way, p.film.why, p.film.problems], ['web', null, []]);
});

test('이 PC의 방식으로 만든 것과 화면과 소리가 같다', async () => {
  const film = path.join(kept(), 'film.mp4'), probe = async (file: string) => JSON.parse((await ff('ffprobe', ['-v', 'error', '-count_frames', '-show_entries', 'stream=codec_type,codec_name,width,height,r_frame_rate,nb_read_frames', '-of', 'json', file])).stdout).streams;
  const streams = await probe(film);
  assert.deepEqual(streams, await probe(local));
  // 이어 붙인 곳까지 처음부터 끝까지 풀어 본다. 깨진 곳이 있으면 여기서 말한다
  const all = path.join(r.dir, 'all.avi'), decoded = await ff('ffmpeg', ['-y', '-v', 'error', '-i', film, '-an', '-vf', 'scale=32:18', '-c:v', 'rawvideo', '-f', 'avi', all]);
  assert.equal(decoded.stderr, '');
  const seconds = (await get()).film.seconds as number, offs: number[] = [];
  for (let at = 0.5; at < seconds; at += 1) { const [a, b] = [await raw(film, at), await raw(local, at)]; offs.push(a.reduce((n, x, i) => n + Math.abs(x - b[i]!), 0) / a.length); }
  console.log(`화면의 차이(0~255) 최대 ${Math.max(...offs).toFixed(2)}, 견준 화면 ${offs.length}장`);
  assert.ok(Math.max(...offs) < 1.5, offs.map((x) => x.toFixed(2)).join());
  const sound = async (file: string) => { const out = path.join(r.dir, 'sound.wav'); await ff('ffmpeg', ['-y', '-v', 'error', '-i', file, '-vn', '-c:a', 'pcm_s16le', '-f', 'wav', out]); return createHash('sha256').update(fs.readFileSync(out)).digest('hex'); };
  console.log('소리', JSON.stringify(await measureLoudness(film)));
  assert.equal(await sound(film), await sound(local));
  console.log('콘솔', JSON.stringify([...new Set(screen.wrong)]));
  if (process.env.SHOTS) fs.copyFileSync(film, path.join(process.env.SHOTS, 'visitor.mp4'));
});

test('임시 디스크를 쓰면 자료 폴더에는 완성본만 남고, 임시 디스크가 비어도 받고 다시 만들 수 있다', {skip: !SCRATCH}, async () => {
  assert.deepEqual(fs.readdirSync(kept()).sort(), ['film.json', 'film.mp4', 'film.srt', 'kept.json']);
  assert.equal(fs.existsSync(path.join(kept(), '../완성본')), false);
  assert.ok(made().length >= 2 && fs.existsSync(path.join(folder(), '완성본')));
  const size = (dir: string): number => fs.readdirSync(dir, {withFileTypes: true}).reduce((n, f) => n + (f.isDirectory() ? size(path.join(dir, f.name)) : fs.statSync(path.join(dir, f.name)).size), 0);
  console.log(`완성본 ${(size(kept()) / 1e6).toFixed(1)}MB, 임시 디스크 ${(size(folder()) / 1e6).toFixed(1)}MB`);
  // 서버가 다시 켜지며 임시 디스크가 비었다
  fs.rmSync(path.join(r.dir, 'work'), {recursive: true, force: true});
  const before = fs.statSync(path.join(kept(), 'film.mp4')).mtimeMs, zip = await page.evaluate(async (at) => { const res = await fetch(at); return [res.status, (await res.arrayBuffer()).byteLength]; }, `/api/media/${id}/keep.zip`);
  assert.equal(zip[0], 200);
  assert.ok(zip[1]! > fs.statSync(path.join(kept(), 'film.mp4')).size);
  fs.rmSync(path.join(r.dir, 'work'), {recursive: true, force: true});
  await watchPage(page);
  await page.evaluate(async (at) => { const res = await fetch(at, {method: 'POST', headers: {'content-type': 'application/json', 'x-app': '1'}, body: '{"kind":"render"}'}); if (!res.ok) throw new Error(await res.text()); }, `/api/projects/${id}/job`);
  await page.reload();
  const p = await until(async () => { const x = await get(); return x.job.state !== 'running' && x; }, '처음부터 다시', 300_000);
  assert.deepEqual([p.job.state, p.film.problems], ['done', []], JSON.stringify(p.job.error));
  assert.ok(fs.statSync(path.join(kept(), 'film.mp4')).mtimeMs > before && made().length >= 2);
});
