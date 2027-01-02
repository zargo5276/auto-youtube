import assert from 'node:assert/strict';
import {after, before, test} from 'node:test';
import type {Page} from 'playwright-core';
import {open} from './browser.ts';
import {ready, type Ready} from './ready.ts';
import {removeFolder} from './start-app.ts';

/** 이용감: 화면마다 제목 하나, 옮긴 뒤의 초점, 본문으로 건너뛰기, 누르는 크기, 그림 설명, 화면의 밀림, 남는 오류 알림, 고장 안내 */
let r: Ready, screen: Awaited<ReturnType<typeof open>>, page: Page, id = '';
const to = (at: string) => page.goto(`${r.app.url}${at}`), quiet = () => page.waitForLoadState('networkidle');
before(async () => {
  r = await ready(24448, {lines: 4, find: true});
  id = await r.make();
  screen = await open(r.app.url);
  page = screen.page;
});
after(async () => { await screen?.browser.close(); await r?.app.kill(); if (r) removeFolder(r.dir); });

const SCREENS = ['/', '/voices', '/template', '/template/new', '/settings', ...['topic', 'script', 'ask', 'scenes', 'material', 'edit', 'play'].map((x) => `/p/@/${x}`)];

test('화면마다 h1이 하나이고, 빈 제목과 설명 없는 그림과 24px보다 작은 버튼이 없고, 밀리지 않는다', async () => {
  await page.addInitScript(() => { const w = window as unknown as {cls: number}; w.cls = 0; new PerformanceObserver((list) => { for (const e of list.getEntries() as unknown as {value: number; hadRecentInput: boolean}[]) if (!e.hadRecentInput) w.cls += e.value; }).observe({type: 'layout-shift', buffered: true}); });
  const found: string[] = [];
  for (const at of SCREENS) {
    await to(at.replace('@', id));
    await page.locator('h1').first().waitFor({state: 'attached'});
    await quiet();
    await page.waitForTimeout(300);
    found.push(...(await page.evaluate(() => {
      const wrong: string[] = [], seen = (e: Element) => (e as HTMLElement).checkVisibility({visibilityProperty: true, opacityProperty: true}) && !e.closest('[aria-hidden=true], [inert]');
      const ones = document.querySelectorAll('h1').length, cls = (window as unknown as {cls: number}).cls;
      if (ones !== 1) wrong.push(`h1 ${ones}개`);
      if (cls > 0.1) wrong.push(`밀림 ${cls.toFixed(3)}`);
      for (const e of document.querySelectorAll('h1, h2, h3, h4')) if (!e.textContent!.trim()) wrong.push(`빈 ${e.tagName}`);
      for (const e of document.querySelectorAll('img')) if (seen(e) && !e.hasAttribute('alt') && !e.hasAttribute('aria-label')) wrong.push(`설명 없는 그림 ${e.src.slice(-50)} ${e.parentElement!.className}`);
      // 글 가운데의 링크는 WCAG의 예외다. 보이는 것보다 누르는 범위가 넓은 것은 ::before, ::after로 잰다
      for (const e of document.querySelectorAll<HTMLElement>('button, [role=slider], [role=separator], input:not([type=hidden]), select, summary')) {
        // 재생 위치는 누르는 것이 눈금 줄 전체다
        if (!seen(e) || e.closest('[data-film]') || e.getAttribute('aria-label') === '재생 위치') continue;
        const b = e.getBoundingClientRect(), more = (['::before', '::after'] as const).map((x) => getComputedStyle(e, x)).filter((x) => x.content !== 'none' && x.position === 'absolute').map((x) => [parseFloat(x.width) || 0, parseFloat(x.height) || 0]);
        // 이름표로 감싼 체크 칸은 이름표까지 누를 수 있다
        const label = e.matches('input') ? e.closest('label')?.getBoundingClientRect() : undefined;
        const w = Math.max(b.width, label?.width ?? 0, ...more.map((m) => m[0]!)), h = Math.max(b.height, label?.height ?? 0, ...more.map((m) => m[1]!));
        if (b.width && (w < 23.5 || h < 23.5)) wrong.push(`작은 버튼 ${Math.round(w)}x${Math.round(h)} ${(e.getAttribute('aria-label') || e.textContent || e.className).slice(0, 24)}`);
      }
      return [...new Set(wrong)];
    })).map((x) => `${at}: ${x}`));
  }
  assert.deepEqual(found, []);
});

test('첫 Tab에서 본문으로 건너뛰기가 보이고, 단계를 옮기면 그 화면의 제목으로 초점이 간다', async () => {
  await to(`/p/${id}/script`);
  await quiet();
  await page.keyboard.press('Tab');
  const skip = page.getByRole('link', {name: '본문으로 건너뛰기'});
  assert.equal(await skip.evaluate((e) => e === document.activeElement && e.getBoundingClientRect().top >= 0), true);
  await page.keyboard.press('Enter');
  assert.equal(await page.evaluate(() => document.activeElement!.id), 'main');
  for (const step of ['자료', '주제', '대본']) {
    await page.getByRole('list', {name: '제작 단계'}).getByRole('button', {name: new RegExp(step)}).focus();
    await page.keyboard.press('Enter');
    await page.waitForFunction(() => document.activeElement?.tagName === 'H1');
  }
  await page.goBack();
  await page.waitForTimeout(300);
  assert.notEqual(await page.evaluate(() => document.activeElement!.tagName), 'BODY');
});

test('안 된 일의 알림은 저절로 사라지지 않고 키보드로 닫는다', async () => {
  await to(`/p/${id}/script`);
  await page.route('**/api/**', (route) => (route.request().method() === 'GET' ? route.continue() : route.fulfill({status: 500, json: {error: {code: 'broken', message: '시험용 실패', next: '다시 시도해 주세요.'}}})));
  await page.getByRole('textbox', {name: '1번 문장', exact: true}).fill('알림을 보려고 고친 문장입니다.');
  await page.keyboard.press('Tab');
  const said = page.getByRole('alert').filter({hasText: '시험용 실패'}).first();
  await said.waitFor();
  await page.waitForTimeout(10_000);
  assert.equal(await said.isVisible(), true, '10초 뒤에도 남는다');
  await said.getByRole('button', {name: '닫기'}).focus();
  await page.unroute('**/api/**');
  await page.keyboard.press('Enter');
  await said.waitFor({state: 'detached'});
  screen.wrong.length = 0; // 일부러 실패시킨 응답은 브라우저가 콘솔에 적는다
});

test('화면을 그리다 오류가 나면 안내가 나오고, 내 영상으로 갈 수 있다', async () => {
  const broken = await screen.browser.newPage({viewport: {width: 1280, height: 720}}), lines: string[] = [];
  broken.on('console', (m) => lines.push(m.text()));
  // 서버의 답에서 꼭 있어야 하는 것을 빼 화면을 고장 낸다
  await broken.route(`**/api/projects/${id}`, async (route) => { const res = await route.fetch(), body = await res.json(); delete body.script.lines; await route.fulfill({response: res, json: body}); });
  await broken.goto(`${r.app.url}/p/${id}/script`);
  await broken.getByRole('heading', {name: '화면을 표시하지 못했습니다'}).waitFor();
  assert.ok(await broken.getByRole('button', {name: '새로고침'}).isVisible());
  assert.ok(lines.some((l) => l.includes('화면 오류')));
  if (process.env.SHOTS) await broken.screenshot({path: `${process.env.SHOTS}/broken-1280.png`});
  await broken.getByRole('link', {name: '내 영상으로 가기'}).click();
  await broken.getByRole('heading', {name: '내 영상', level: 1}).waitFor({state: 'attached'});
  await broken.unrouteAll({behavior: 'ignoreErrors'});
  await broken.close();
});
