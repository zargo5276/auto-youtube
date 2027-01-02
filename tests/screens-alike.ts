import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import {after, before, test} from 'node:test';
import {setTimeout as wait} from 'node:timers/promises';
import type {Page} from 'playwright-core';
import {open} from './browser.ts';
import {faint, wide} from './look-at.ts';
import {removeFolder, startApp, tempFolder} from './start-app.ts';

/** 구성 화면의 비슷한 영상 알림과 내 관점, 세부 정하기와 대본의 짧은 주의. claude와 웹은 가짜다 */
const dir = tempFolder(), PORT = 24472;
let app: Awaited<ReturnType<typeof startApp>>, screen: Awaited<ReturnType<typeof open>>, page: Page, id = '';
const ok = async (method: string, at: string, body?: unknown) => { const r = await app.call(method, at, body); assert.ok(r.status < 300, `${method} ${at} ${r.status} ${JSON.stringify(r.body.error)}`); return r.body; };
const get = (p: string) => ok('GET', `/projects/${p}`), job = async (p: string, kind: string) => { await ok('POST', `/projects/${p}/job`, {kind}); for (;;) { const now = await get(p); if (now.job?.state !== 'running') { assert.equal(now.job.state, 'done', JSON.stringify(now.job.error)); return; } await wait(100); } };
const change = (p: string, name: string, to: (d: any) => void) => { const file = path.join(app.data, 'projects', p, `${name}.json`), d = JSON.parse(fs.readFileSync(file, 'utf8')); to(d); fs.writeFileSync(file, JSON.stringify(d)); };
const show = (p: string, step: string) => page.goto(`${app.url}/p/${p}/${step}`), notice = (title: string) => page.getByText(title, {exact: true});
const calls = () => (fs.existsSync(path.join(dir, 'calls.jsonl')) ? fs.readFileSync(path.join(dir, 'calls.jsonl'), 'utf8').split('\n').length : 0);
const phone = async (name: string) => { await page.setViewportSize({width: 390, height: 844}); await page.waitForTimeout(200); assert.deepEqual(await wide(page), []); await screen.shot(name, 390); await page.setViewportSize({width: 1440, height: 900}); };
/** 구성까지 마친 영상 */
async function outlined() {
  const p = (await ok('POST', '/projects', {topic: '우주에 몰래 가져간 샌드위치', format: 'long'})).id as string;
  await ok('POST', `/projects/${p}/help`, {task: 'brief'});
  await job(p, 'research');
  await ok('PATCH', `/projects/${p}`, {direction: 'd1'});
  await job(p, 'outline');
  return p;
}
before(async () => {
  fs.writeFileSync(path.join(dir, 'fake.json'), JSON.stringify({auto: true}));
  fs.writeFileSync(path.join(dir, 'web.json'), '{}');
  app = await startApp(dir, PORT);
  id = await outlined();
  const more: [string, string[]][] = [['가라앉은 배의 마지막 밤', ['출항 날 아침', '우주로 간 샌드위치 가게', '갑판의 식사', '그 뒤']], ['연필 끝의 지우개', ['책상 위의 색', '지우개 공장', '특허 다툼']], ['고래가 부르는 노래', ['고래의 노래', '항구의 소리', '바다 밑 마이크']]];
  for (const [title, names] of more) { const p = (await ok('POST', `/projects/${id}/copy`)).id; change(p, 'project', (d) => { d.title = title; d.brief.question.value = `${title}에는 무엇이 있었을까?`; }); change(p, 'script', (d) => { d.sections = names.map((name, i) => ({...d.sections[0], id: `s${i + 1}`, name})); }); }
  screen = await open(app.url);
  page = screen.page;
});
after(async () => { await screen?.browser.close(); await app?.kill(); removeFolder(dir); });

test('겹치는 영상과 구간을 말하고, 권한 대로 순서를 바꾸면 사라진다. AI는 부르지 않는다', async () => {
  const was = calls();
  await show(id, 'outline');
  await notice('최근 영상과 이야기 순서가 겹칩니다').waitFor();
  await page.getByRole('link', {name: '가라앉은 배의 마지막 밤'}).waitFor();
  assert.equal(await page.getByRole('link', {name: '고래가 부르는 노래'}).count(), 0);
  assert.doesNotMatch(await page.locator('main').innerText(), /안전합니다|수익이 막|정지/);
  await screen.look('alike');
  assert.deepEqual(await faint(page), []);
  await phone('alike');
  assert.equal(await screen.button('대본 작성').isEnabled(), true, '알림이 다음으로 가는 길을 막지 않는다');
  await screen.button(/“그 뒤”부터 시작하기/).click();
  await notice('최근 영상과 이야기 순서가 겹칩니다').waitFor({state: 'detached'});
  assert.equal((await get(id)).script.sections[0].name, '그 뒤');
  await screen.button(/되돌리기/).first().click();
  await notice('최근 영상과 이야기 순서가 겹칩니다').waitFor();
  assert.equal(calls(), was);
});

test('구성 화면에서 관점을 적으러 가면 바로 적는 칸이 열리고, 적으면 권하지 않는다', async () => {
  await show(id, 'outline');
  await notice('이 이야기를 왜 하나요?').waitFor();
  await screen.button('관점 직접 적기').click();
  await page.waitForURL(/\/brief$/);
  const box = page.getByLabel('관점 직접 적기').and(page.locator('input'));
  await box.waitFor();
  assert.equal(await box.evaluate((e) => e === document.activeElement), true);
  await screen.look('angle-write');
  await box.fill('규칙은 사고보다 장난에서 먼저 생긴다고 말하고 싶다');
  await page.keyboard.press('Enter');
  await page.getByRole('radio', {name: '규칙은 사고보다 장난에서 먼저 생긴다고 말하고 싶다'}).waitFor();
  assert.equal(await page.getByText('이 이야기를 왜 하나요?').count(), 0);
  const {angle} = (await get(id)).project.brief;
  assert.deepEqual([angle.by, angle.locked], ['user', true]);
  await show(id, 'outline');
  await page.getByRole('heading', {name: '구성', exact: true, level: 2}).waitFor();
  assert.equal(await notice('이 이야기를 왜 하나요?').count(), 0);
});

test('세부 정하기에서 관점을 권하되 꼭 적게 하지 않는다. 조언하는 주제에만 주의가 뜬다', async () => {
  const p = (await ok('POST', '/projects', {topic: '혈압을 낮추는 음식', format: 'long'})).id;
  await ok('POST', `/projects/${p}/help`, {task: 'brief'});
  await show(p, 'brief');
  await notice('건강을 조언하는 주제로 보입니다').waitFor();
  await page.getByText('이 이야기를 왜 하나요?').waitFor();
  assert.equal(await screen.button('이대로 자료 조사 시작').isEnabled(), true);
  await screen.look('caution');
  assert.deepEqual(await faint(page), []);
  await phone('caution');
  await show(id, 'brief');
  await page.getByRole('radiogroup', {name: '관점'}).waitFor();
  assert.equal(await page.getByText(/조언하는 주제로 보입니다/).count(), 0);
});
