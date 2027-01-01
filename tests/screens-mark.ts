import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import {after, before, test} from 'node:test';
import type {Page} from 'playwright-core';
import {open} from './browser.ts';
import {ready, type Ready} from './ready.ts';
import {removeFolder} from './start-app.ts';

/** 사진 위 표시의 자리를 확인하고 고치는 화면. claude와 웹은 가짜다 */
let r: Ready, {ok, get, change} = {} as Ready, screen: Awaited<ReturnType<typeof open>>, page: Page, id = '', first = '';
const mark = async () => (await get(id)).scenes.scenes[0].mark, until = async (what: string, yes: (m: any) => boolean) => { for (let i = 0; i < 200; i++) { if (yes(await mark())) return; await page.waitForTimeout(50); } assert.fail(`${what}: ${JSON.stringify(await mark())}`); };
const spot = () => page.getByRole('slider', {name: '표시할 자리'}), near = (a: number, b: number) => Math.abs(a - b) < 0.02;

before(async () => {
  r = await ready(24415, {lines: 4, find: true}); ({ok, get, change} = r);
  id = r.base;
  const media = path.join(import.meta.dirname, '../samples/space-sandwich/assets/s65-20428.jpg'), put = await (await fetch(`${r.app.url}/api/projects/${id}/files?name=photo.jpg&allowed=1`, {method: 'PUT', headers: {'x-app': '1'}, body: fs.readFileSync(media)})).json() as {id: string};
  first = (await get(id)).scenes.scenes[0].id;
  await ok('POST', `/projects/${id}/scenes/${first}/pick`, {media: put.id});
  change(id, 'scenes', (d) => { Object.assign(d.scenes[0], {sure: true, kept: null, mark: {kind: 'ring', media: put.id, at: [0.5, 0.5], size: [0.12, 0.24], name: '존 영', evidence: 'John Young at breakfast', by: 'ai', ok: false}}); });
  screen = await open(r.app.url); page = screen.page;
  await page.goto(`${r.app.url}/p/${id}/scenes`);
  await page.locator('footer button[aria-label^="1번 장면"]').click();
});
after(async () => { await screen?.browser.close(); await r?.app.kill(); if (r) removeFolder(r.dir); });

test('AI가 짚은 자리는 확인하기 전까지 영상에 없다. 끌고 키보드로 고친 뒤 확인하면 들어간다', async () => {
  const section = page.getByRole('region', {name: '사진 위 표시'}), shown = () => page.locator('[data-text=screen]', {hasText: '존 영'}).count(), title = section.getByText('확인 필요');
  await title.waitFor();
  assert.equal(await shown(), 0);
  await spot().scrollIntoViewIfNeeded();
  await screen.look('mark-ask');
  const box = (await section.locator('img').boundingBox())!, [x, y] = [box.x + box.width * 0.5, box.y + box.height * 0.5];
  await page.mouse.move(x, y); await page.mouse.down(); await page.mouse.move(x - box.width * 0.195, y - box.height * 0.19, {steps: 6}); await page.mouse.up();
  await until('끌어서 옮긴 자리', (m) => near(m.at[0], 0.305) && near(m.at[1], 0.31) && m.by === 'user' && !m.ok);
  const corner = (await section.locator('i').last().boundingBox())!, wide = (await mark()).size;
  await page.mouse.move(corner.x + 9, corner.y + 9); await page.mouse.down(); await page.mouse.move(corner.x + 9 + box.width * 0.02, corner.y + 9, {steps: 4}); await page.mouse.up();
  await until('모서리로 바꾼 크기', (m) => Math.abs(m.size[0] - wide[0] - 0.04) < 0.01);
  const old = await mark();
  await spot().focus(); await page.keyboard.press('ArrowRight'); await page.keyboard.press('Shift+ArrowUp');
  await until('방향키', (m) => near(m.at[0], old.at[0] + 0.01) && Math.abs(m.size[1] - old.size[1] + 0.01) < 0.002);
  assert.ok(!(await mark()).ok, '고친 것만으로는 확인이 아니다');
  await section.getByRole('button', {name: '미리보기'}).click();
  await page.locator('[data-text=screen]', {hasText: '존 영'}).first().waitFor();
  assert.ok(!(await mark()).ok, '미리보기는 확인이 아니다');
  await section.getByRole('button', {name: '자리 확인 완료'}).click();
  await section.getByText('확인함').waitFor();
  await until('확인', (m) => m.ok);
  await screen.look('mark-ok');
});

test('이름 없는 선은 확인할 수 없고, 뺄 수 있고, 직접 넣을 수 있다', async () => {
  const section = page.getByRole('region', {name: '사진 위 표시'});
  await section.getByRole('button', {name: '표시 빼기'}).click();
  await until('빼기', (m) => m === null);
  await page.getByRole('button', {name: '사진 위에 표시하기'}).click();
  await section.getByText('확인 필요').waitFor();
  await section.getByText('가리키는 선', {exact: true}).click();
  await section.getByText('이름을 적어 주세요').waitFor();
  assert.equal(await section.getByRole('button', {name: '자리 확인 완료'}).isDisabled(), true);
  await section.getByLabel('표시 이름').fill('아침 식사');
  await section.getByRole('button', {name: '자리 확인 완료'}).click();
  await until('확인', (m) => m?.ok && m.name === '아침 식사' && m.kind === 'line');
  await screen.look('mark-line');
});
