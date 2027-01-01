import assert from 'node:assert/strict';
import {after, before, test} from 'node:test';
import type {Page} from 'playwright-core';
import {open} from './browser.ts';
import {finished, markDone} from './finished.ts';
import {faint, wide} from './look-at.ts';
import {ready, type Ready} from './ready.ts';
import {removeFolder} from './start-app.ts';

/** 1.2의 모습: 홈의 큰 영상과 한 줄, 접는 타임라인, 화면이 이어지는 움직임, 휴대전화 폭, 글자의 명암비 */
let r: Ready, screen: Awaited<ReturnType<typeof open>>, page: Page, film = '', editing = '', fresh = '';
const to = (at: string) => page.goto(`${r.app.url}${at}`), quiet = () => page.waitForLoadState('networkidle');
before(async () => {
  r = await ready(24446, {lines: 4, find: true});
  editing = await r.make();
  film = await finished(r, 13);
  await markDone(r, film);
  r.change(film, 'project', (d) => { d.title = '우주로 간 샌드위치'; });
  screen = await open(r.app.url);
  page = screen.page;
});
after(async () => { await screen?.browser.close(); await r?.app.kill(); if (r) removeFolder(r.dir); });
const phone = async (name: string) => {
  await page.setViewportSize({width: 390, height: 844});
  await quiet();
  await page.evaluate(() => document.fonts.ready);
  await screen.shot(name, 390);
  assert.deepEqual(await wide(page), [], `${name}: 옆으로 넘친다`);
  assert.deepEqual(await faint(page), [], `${name}: 글자가 흐리다`);
  assert.deepEqual(screen.wrong, [], name);
};

test('홈: 그림이 있는 영상을 크게 보이고, 방금 시작한 영상은 한 줄로 둔다', async () => {
  fresh = (await r.ok('POST', '/projects', {topic: '파도는 왜 끝없이 칠까', format: 'long'})).id;
  await to('/');
  const started = page.getByRole('region', {name: '방금 시작한 영상'}), hero = page.getByRole('region', {name: '최근에 작업한 영상'});
  await started.getByRole('heading', {name: '파도는 왜 끝없이 칠까'}).waitFor();
  await hero.getByRole('heading').waitFor();
  await hero.getByText(/13장면/).waitFor();
  assert.equal(await hero.locator('[aria-hidden] img').count(), 13);
  assert.doesNotMatch(await page.locator('main').innerText(), /0달러/);
  await quiet();
  await screen.look('v12-home');
  assert.deepEqual(await faint(page), []);
  await page.setViewportSize({width: 390, height: 844});
  const nav = page.getByRole('navigation', {name: '주 메뉴'});
  assert.equal(await nav.getByRole('link', {name: '설정'}).isVisible(), false);
  await phone('v12-home');
  await screen.button('메뉴 열기').click();
  await nav.getByRole('link', {name: '설정'}).waitFor();
  await phone('v12-menu');
  await nav.getByRole('link', {name: '설정'}).click();
  await page.getByRole('heading', {name: '저장', exact: true}).waitFor();
  assert.equal(await nav.getByRole('link', {name: '설정'}).isVisible(), false, '옮기면 접힌다');
  await phone('v12-settings');
  await to('/voices');
  await page.getByRole('heading', {level: 2}).first().waitFor();
  await phone('v12-voices');
  await to('/template');
  await page.getByRole('radio').first().waitFor();
  await phone('v12-template');
});

test('휴대전화: 완성한 영상은 보고 받을 수 있고, 편집은 PC에서 열라고 알린다', async () => {
  await to(`/p/${film}/done`);
  await page.locator('video').waitFor();
  await screen.button('제목과 설명 복사').waitFor();
  await phone('v12-done');
  const copy = (await screen.button('제목과 설명 복사').boundingBox())!;
  assert.ok(copy.y + copy.height <= 844 && copy.height >= 44, '늘 보이는 자리에 있고 손가락으로 누를 수 있다');
  await to(`/p/${film}/edit`);
  await page.getByRole('heading', {name: '편집 화면은 PC에서 열어 주세요'}).waitFor();
  await phone('v12-edit');
  await to(`/p/${fresh}/topic`);
  await page.getByRole('heading', {name: '주제와 길이를 정해 주세요'}).waitFor();
  await phone('v12-topic');
  await page.setViewportSize({width: 1440, height: 900});
});

test('타임라인: 접고 펴고, 높이를 바꾸면 새로 고쳐도 남는다', async () => {
  await to(`/p/${editing}/edit`);
  const bar = page.locator('footer'), height = async () => (await bar.boundingBox())!.height, size = page.getByRole('separator', {name: '타임라인 높이'});
  await screen.button('타임라인 접기').waitFor();
  await quiet();
  await screen.look('v12-edit');
  assert.deepEqual(await faint(page), []);
  const open = await height();
  await size.focus();
  for (let i = 0; i < 4; i++) await page.keyboard.press('ArrowUp');
  assert.equal(await height(), open + 32);
  const {x, y, width} = (await size.boundingBox())!;
  await page.mouse.move(x + width / 2, y + 4);
  await page.mouse.down();
  await page.mouse.move(x + width / 2, y + 24, {steps: 4});
  await page.mouse.up();
  assert.equal(await height(), open + 12);
  await screen.button('타임라인 접기').click();
  assert.ok((await height()) < open - 60);
  assert.ok(await page.locator('footer button[aria-label^="2번 장면"]').isVisible(), '접어도 장면 한 줄은 남는다');
  await screen.look('v12-edit-folded');
  await page.reload();
  await screen.button('타임라인 펼치기').click();
  assert.equal(await height(), open + 12);
  await size.dblclick();
  assert.equal(await height(), open);
});

test('움직임: 누른 그림이 완성 화면으로 이어지고, 지운 카드의 자리를 나머지가 채운다', async () => {
  await page.emulateMedia({reducedMotion: 'no-preference'});
  await to('/');
  const hero = page.getByRole('region', {name: '최근에 작업한 영상'});
  await hero.getByText(/13장면/).waitFor();
  // 이어지는 그림이 있었는지 움직임의 이름으로 본다
  await page.evaluate(() => { const was = document.startViewTransition.bind(document); document.startViewTransition = ((run: () => void) => { const t = was(run); void t.ready.then(() => { (window as any).moved = document.getAnimations().map((a) => (a.effect as KeyframeEffect).pseudoElement).filter(Boolean); }, () => {}); return t; }) as typeof document.startViewTransition; });
  await hero.getByRole('link', {name: '최근에 작업한 영상 열기'}).click();
  await page.locator('video').waitFor();
  await page.waitForFunction(() => (window as any).moved);
  assert.ok((await page.evaluate(() => (window as any).moved as string[])).some((n) => n.includes('new(film)')), '그림이 이어진다');
  await page.waitForTimeout(500);
  assert.equal(await page.locator('[style*=view-transition-name]').count(), 0, '이름을 남기지 않는다');
  await to('/');
  await screen.button('파도는 왜 끝없이 칠까 관리').click();
  await screen.button('휴지통으로 이동').click();
  await screen.ready('휴지통으로 옮겼습니다');
  await page.getByRole('heading', {name: '파도는 왜 끝없이 칠까'}).waitFor({state: 'detached'});
  await page.emulateMedia({reducedMotion: 'reduce'});
  assert.deepEqual(screen.wrong, []);
});
