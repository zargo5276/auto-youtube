import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import {after, before, test} from 'node:test';
import type {Page} from 'playwright-core';
import {ff} from '../src/server/ffmpeg.ts';
import {open} from './browser.ts';
import {ready, type Ready} from './ready.ts';
import {removeFolder} from './start-app.ts';

/** 오래 걸리는 일의 예상 시간과 알림, 재생 단축키, 잇달아 누르는 경계, 파일 추가 취소. claude와 웹은 가짜이고 음성은 일정한 소리다 */
let r: Ready, screen: Awaited<ReturnType<typeof open>>, page: Page, id = '';
const button = (name: string | RegExp) => screen.button(name), to = (where: string, p = id) => page.goto(`${r.app.url}/p/${p}/${where}`);
const until = async (what: string, yes: () => boolean | Promise<boolean>) => { for (let i = 0; i < 1000; i++) { if (await yes()) return; await page.waitForTimeout(40); } assert.fail(what); };
const told = () => page.evaluate(() => (window as any).told as {title: string; body: string; tag: string}[]), asked = () => page.evaluate(() => (window as any).asked as number);

before(async () => {
  r = await ready(24387, {lines: 4, find: true});
  id = await r.make();
  screen = await open(r.app.url);
  page = screen.page;
  // 진짜 알림 대신 무엇을 알렸는지 모은다. 허락의 답은 시험에서 정한다
  await page.addInitScript(() => {
    const w = window as any;
    w.told = []; w.asked = 0;
    w.Notification = class { static permission = localStorage.getItem('test-permission') ?? 'default'; static async requestPermission() { w.asked++; const answer = localStorage.getItem('test-answer') ?? 'granted'; localStorage.setItem('test-permission', answer); return (w.Notification.permission = answer); } onclick = null; close() {} constructor(title: string, {body, tag}: {body: string; tag: string}) { w.told.push({title, body, tag}); w.last = this; } };
  });
});
after(async () => { await screen?.browser.close(); await r?.app.kill(); if (r) removeFolder(r.dir); });

test('알림은 눌렀을 때만 허락을 묻는다. 거절해도 작업은 그대로 끝난다. 켜면 완료와 실패가 한 번씩 오고, 중지한 것은 오지 않는다', async () => {
  const slow = await r.make(), find = async () => { await r.ok('POST', `/projects/${slow}/job`, {kind: 'find', scenes: (await r.get(slow)).scenes.scenes.map((s: any) => s.id)}); };
  const over = () => until('끝', async () => (await r.get(slow)).job.state !== 'running');
  r.claude({delay: 2500});
  await to('scenes', slow);
  await page.evaluate(() => localStorage.setItem('test-answer', 'denied'));
  await find();
  await page.getByText(/^보통 몇 분 걸립니다/).first().waitFor();
  assert.equal(await asked(), 0);
  await screen.look('later-ask');
  await button('끝나면 알림 받기').click();
  await page.getByText(/이 사이트의 알림이 꺼져 있습니다/).waitFor();
  assert.equal(await asked(), 1);
  await over();
  await button('끝나면 알림 받기').waitFor({state: 'detached'});
  assert.deepEqual(await told(), []);

  await page.evaluate(() => localStorage.setItem('test-answer', 'granted'));
  // 기록이 모이면 폭으로 말한다
  fs.writeFileSync(path.join(r.app.data, 'times.json'), JSON.stringify({find: [45, 50, 75]}));
  await find();
  const scenes = (await r.get(slow)).view.board.length;
  await page.getByText(`보통 ${Math.floor(45 * scenes / 60)}~${Math.ceil(75 * scenes / 60)}분 걸립니다`).waitFor();
  await button('끝나면 알림 받기').click();
  await page.getByText(/이 창을 열어 두어야 알림이 옵니다/).waitFor();
  await screen.look('later-on');
  await over();
  await until('완료 알림', async () => (await told()).length > 0);
  await page.waitForTimeout(1500);
  const title = (await r.get(slow)).project.title;
  assert.deepEqual((await told()).map((x) => [x.title, x.body]), [['장면마다 자료를 찾았습니다', title]]);

  await find();
  await button('중지').click();
  await over();
  await page.waitForTimeout(1500);
  assert.equal((await told()).length, 1);

  // 다른 화면에 있어도 온다. 누르면 그 영상으로 간다
  r.claude({tasks: {pick: Array(20).fill('limit')}});
  await page.getByRole('link', {name: /내 영상/}).first().click();
  await find();
  await over();
  const end = (await r.get(slow)).job;
  if (end.state === 'limited') { await until('실패 알림', async () => (await told()).length === 2); assert.equal((await told())[1]!.title, end.error.message); await page.evaluate(() => (window as any).last.onclick()); await page.waitForURL(new RegExp(`/p/${slow}/`)); } else assert.fail(`가짜 실패가 나지 않았다: ${end.state}`);
  r.claude();
  await page.evaluate(() => localStorage.clear());
  screen.wrong.length = 0;
});

test('J, L로 5초, 쉼표와 마침표로 한 프레임, K로 재생한다. 글 칸에서는 글자가 들어간다', async () => {
  const head = page.getByRole('slider', {name: '재생 위치'}), at = async () => Number(await head.getAttribute('aria-valuenow'));
  await to('play');
  await page.locator('[data-film] .__remotion-player').waitFor();
  await page.waitForTimeout(500);
  const spot = () => page.locator('footer i[role=slider][aria-label="재생 위치"]').evaluate((el) => el.getBoundingClientRect().left);
  const first = await at();
  await page.keyboard.press('l');
  await until('5초 앞', async () => await at() === first + 5);
  await page.keyboard.press('j');
  await until('5초 뒤', async () => await at() === first);
  await page.keyboard.press('j');
  assert.equal(await at(), 0, '처음보다 앞으로 가지 않는다');
  const start = await spot();
  for (let i = 0; i < 3; i++) await page.keyboard.press('.');
  const three = await spot();
  for (let i = 0; i < 3; i++) await page.keyboard.press(',');
  assert.ok(three > start, `${start} ${three}`);
  assert.ok(Math.abs(await spot() - start) < 0.01);
  await page.keyboard.press('k');
  await page.getByRole('button', {name: '일시 정지'}).first().waitFor();
  await page.keyboard.press('.');
  await page.getByRole('button', {name: '재생', exact: true}).first().waitFor();
  await to('material');
  const words = page.locator('textarea:enabled, input[type=text]:enabled, input:not([type]):enabled').first();
  await words.waitFor();
  // 이 화면은 들어올 때 고른 장면의 가운데로 옮긴다. 그 뒤부터 본다
  await until('장면의 가운데', async () => await at() > 0);
  const was = await at();
  await words.click();
  await words.pressSequentially('jkl.,');
  assert.match(await words.inputValue(), /jkl\.,/);
  assert.equal(await at(), was);
  await page.keyboard.press('Escape');
  await to('scenes');
  await page.getByRole('button', {name: '단축키'}).click();
  await page.getByText('5초 뒤로, 5초 앞으로').waitFor();
  await screen.look('keys');
  await page.keyboard.press('Escape');
});

test('체크박스에서 누른 Space는 재생이 아니라 그 체크박스를 켜고 끈다', async () => {
  await to('edit');
  const box = page.getByLabel('자막이 놓이는 범위');
  await page.getByRole('button', {name: '재생', exact: true}).first().waitFor();
  await box.click();
  const on = await box.isChecked();
  await page.keyboard.press('Space');
  await page.waitForTimeout(300);
  assert.equal(await box.isChecked(), !on);
  assert.equal(await page.getByRole('button', {name: '일시 정지'}).count(), 0);
  if (!on) await box.click();
});

test('경계에서 Alt와 방향키를 쉬지 않고 눌러도 누른 만큼 모두 옮겨지고, 저장은 한 번이다', async () => {
  const p = await r.make(), shift = async () => (await r.get(p)).scenes.scenes[1].shift;
  await to('edit', p);
  const edge = page.getByRole('slider', {name: '1번과 2번 장면의 경계'});
  await edge.waitFor();
  const sent: string[] = [];
  page.on('request', (q) => { if (q.method() !== 'GET' && q.url().includes(p)) sent.push(q.url()); });
  await edge.focus();
  // 쉬지 않고 누른다
  await page.keyboard.down('Alt');
  for (let i = 0; i < 4; i++) await page.keyboard.press('ArrowRight');
  await page.keyboard.up('Alt');
  assert.equal(await edge.getAttribute('aria-valuenow'), '40', '저장하기 전에도 보인다');
  await until('네 번', async () => await shift() === 0.4);
  await page.waitForTimeout(700);
  assert.equal(sent.length, 1, sent.join(' '));
  // 저장이 늦게 돌아오는 동안 또 눌러도 이어진다
  await page.route(`**/${p}/**`, async (route) => { if (route.request().method() !== 'GET') await new Promise((go) => setTimeout(go, 1200)); await route.continue(); });
  await page.keyboard.press('Alt+ArrowLeft');
  await page.waitForTimeout(700);
  for (let i = 0; i < 5; i++) await page.keyboard.press('Alt+ArrowLeft');
  await until('여섯 번', async () => await shift() === -0.2);
  await page.unroute(`**/${p}/**`);
  await page.waitForTimeout(600);
  assert.equal(await edge.getAttribute('aria-valuenow'), '-20');
  // 범위의 끝에서 멈춘다
  for (let i = 0; i < 12; i++) await page.keyboard.press('Alt+ArrowLeft');
  await until('끝', async () => await shift() === -0.5);
  // 기다리는 것이 있을 때 되돌리기를 누르면 그것부터 저장하고 되돌린다
  await page.keyboard.press('Alt+ArrowRight');
  await button(/^되돌리기/).click();
  await until('되돌리기', async () => await shift() === -0.5);
  // 편집 메뉴의 버튼도 같다
  await page.getByRole('button', {name: /^2번 장면/}).first().click();
  await page.getByRole('navigation', {name: '편집 메뉴'}).getByRole('button', {name: /^화면/}).click();
  await page.getByRole('button', {name: /이 장면만/}).or(page.getByRole('radio', {name: /이 장면만/})).first().click();
  for (let i = 0; i < 5; i++) await button('0.1초 늦게').click();
  await until('버튼', async () => await shift() === 0);
});

test('영상을 넣는 동안 창을 닫으면 서버의 형식 바꾸기도 멈추고, 파일이 남지 않는다', async () => {
  const file = path.join(r.dir, 'long.mov'), before = (await r.get(id)).media.media.length;
  await ff('ffmpeg', ['-y', '-v', 'error', '-stream_loop', '14', '-i', path.join(r.dir, 'clip.mp4'), '-an', '-vf', 'scale=640:480', '-c:v', 'prores_ks', '-profile:v', '0', file]);
  await to('directions');
  await button(/자료 더 찾기/).first().click();
  await button('내 파일 추가').first().click();
  const dialog = page.getByRole('dialog', {name: '내 파일 추가'});
  await dialog.locator('input[type=file]').setInputFiles(file);
  await dialog.getByRole('checkbox').check();
  await dialog.getByRole('button', {name: '추가', exact: true}).click();
  await dialog.getByText(/형식을 바꾸느라/).waitFor();
  const assets = path.join(r.app.data, 'projects', id, 'assets');
  await until('바꾸는 중', () => fs.readdirSync(assets).some((f) => f.endsWith('.part') || f.includes('.part.')));
  await dialog.getByRole('button', {name: '취소'}).click();
  await page.getByText('파일 추가를 취소했습니다').waitFor();
  await until('치움', () => !fs.readdirSync(assets).some((f) => f.includes('.part')));
  assert.equal((await r.get(id)).media.media.length, before);
});
