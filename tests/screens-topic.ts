import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import {after, before, beforeEach, test} from 'node:test';
import type {Page} from 'playwright-core';
import {LIMITS} from '../src/look.ts';
import {open} from './browser.ts';
import {removeFolder, startApp, tempFolder} from './start-app.ts';

/** 주제 단계의 독립 검사에서 나온 것 가운데 화면에서만 볼 수 있는 것. 이름 앞의 번호는 topic-fix.test.ts와 같은 목록의 번호다. claude와 웹은 가짜다 */
const PORT = 24405, dir = tempFolder();
let app: Awaited<ReturnType<typeof startApp>>, screen: Awaited<ReturnType<typeof open>>, page: Page;
const claude = (plan: object = {}) => { fs.rmSync(path.join(dir, 'calls.jsonl'), {force: true}); fs.writeFileSync(path.join(dir, 'fake.json'), JSON.stringify({auto: true, ...plan})); };
const web = (mode: object = {}) => fs.writeFileSync(path.join(dir, 'web.json'), JSON.stringify(mode));
before(async () => { claude(); app = await startApp(dir, PORT); screen = await open(app.url); page = screen.page; });
beforeEach(() => { claude(); web(); fs.rmSync(path.join(app.data, 'cache'), {recursive: true, force: true}); });
after(async () => { await screen?.browser.close(); await app?.kill(); removeFolder(dir); });

const ok = async (method: string, at: string, body?: unknown) => { const r = await app.call(method, at, body); assert.ok(r.status < 300, `${method} ${at} ${r.status} ${JSON.stringify(r.body.error)}`); return r.body; };
const get = (id: string) => ok('GET', `/projects/${id}`), briefOf = async (id: string) => (await get(id)).project.brief;
const make = async (topic: string) => (await ok('POST', '/projects', {topic, format: 'long'})).id as string;
const button = (name: string | RegExp) => screen.button(name), item = (name: string) => page.getByRole('region', {name, exact: true}), radio = (name: string, n: number) => item(name).getByRole('radio').nth(n);
const show = (id: string, step: string) => page.goto(`${app.url}/p/${id}/${step}`);
const until = async (what: string, yes: () => Promise<boolean>) => { for (let i = 0; i < 100; i++) { if (await yes()) return; await page.waitForTimeout(50); } assert.fail(what); };
const briefed = async () => { const id = await make('우주에 몰래 가져간 샌드위치'); await ok('POST', `/projects/${id}/help`, {task: 'brief'}); await show(id, 'brief'); await radio('관점', 0).waitFor(); return id; };
const change = (id: string, to: (project: any) => void) => { const file = path.join(app.data, 'projects', id, 'project.json'), data = JSON.parse(fs.readFileSync(file, 'utf8')); to(data); /* 앱이 쓰다 만 파일을 읽지 않게 한 번에 바꾼다 */ fs.writeFileSync(`${file}.new`, JSON.stringify(data)); fs.renameSync(`${file}.new`, file); };

test('1. 앞 주제에서 잠근 항목은 다시 추천받은 뒤에도 알리고, 그대로 쓰기를 누르면 그만 알린다', async () => {
  const id = await briefed();
  await button('시작 질문 잠그기').click();
  await until('잠금', async () => (await briefOf(id)).question.locked);
  await ok('PATCH', `/projects/${id}`, {topic: '등대지기의 저녁 식사'});
  await page.reload();
  await page.getByText('주제나 상세 내용이 바뀌었습니다').waitFor();
  await button('관점 다시 추천').click();
  await item('시작 질문').getByText('앞의 주제에서 정한 항목입니다.').waitFor();
  assert.equal(await page.getByText('주제나 상세 내용이 바뀌었습니다').count(), 0);
  await screen.look('brief-old');
  await item('시작 질문').getByRole('button', {name: '그대로 쓰기'}).click();
  await item('시작 질문').getByText('앞의 주제에서 정한 항목입니다.').waitFor({state: 'detached'});
});

test('3. 방향을 고르고 되돌리면 관점, 시작 질문, 결말과 손으로 고친 값이 함께 돌아온다', async () => {
  const id = await briefed();
  await ok('POST', `/projects/${id}/job`, {kind: 'research'});
  await until('조사', async () => (await get(id)).job.state === 'done');
  await ok('PATCH', `/projects/${id}`, {direction: 'd1'});
  await ok('PATCH', `/projects/${id}/brief`, {angle: {value: '손으로 고친 관점', by: 'user'}});
  await show(id, 'directions');
  const before = await briefOf(id), pick = page.getByRole('radiogroup', {name: '이야기 방향'}).getByRole('radio');
  await pick.nth(1).click();
  await until('둘째 방향', async () => (await get(id)).project.direction === 'd2' && (await briefOf(id)).angle.value !== '손으로 고친 관점');
  await page.waitForTimeout(300);
  await page.keyboard.press('Control+z');
  await until('되돌리기', async () => (await get(id)).project.direction === 'd1');
  assert.deepEqual(await briefOf(id), before);
});

test('4. 추천 주제가 한도에 닿으면 더 보기를 막고 까닭을 보인다', async () => {
  const id = await make('');
  change(id, (d) => { d.ideas = Array.from({length: LIMITS.ideas}, (_, i) => ({topic: `주제 ${i}`, question: '왜?', shows: '사진', from: '여러 분야', looks: [], thumb: null, hidden: false})); });
  await show(id, 'topic');
  await page.getByText(/^추천 주제는 24개까지 둘 수 있어/).waitFor();
  assert.equal(await button('주제 0, 이런 주제 더 보기').isDisabled(), true);
  await screen.look('topic-full');
});

test('5. 추천을 쓰지 않았으면 바꿨다고 말하지 않고 까닭을 보인다', async () => {
  await briefed();
  const bad = {items: [{item: 'angle', options: ['1965년의 장난'], said: null}], conflicts: [], say: '관점을 바꿨습니다.'};
  claude({tasks: {brief: [bad, bad]}});
  await page.getByLabel('말로 고치기').fill('관점을 바꿔 줘');
  await button('AI에게 요청').click();
  await page.getByText(/항목의 추천은 조사하지 않은 숫자가 들어 있어 쓰지 않았습니다/).waitFor();
  assert.equal(await page.getByText('관점을 바꿨습니다.').count(), 0);
  await screen.look('brief-dropped');
});

test('7. 직접 적은 글은 저장에 실패해도 남고, 다시 저장하면 들어간다', async () => {
  const id = await briefed(), box = page.getByRole('textbox', {name: '시작 질문 직접 적기'});
  await page.route('**/brief', (r) => (r.request().method() === 'PATCH' ? r.abort() : r.continue()));
  await button('시작 질문 직접 적기').click();
  await box.fill('지켜야 할 질문');
  await box.press('Enter');
  await page.getByText('저장하지 못함').waitFor();
  assert.equal(await box.inputValue(), '지켜야 할 질문');
  await page.unroute('**/brief');
  await box.press('Enter');
  await until('저장', async () => (await briefOf(id)).question.value === '지켜야 할 질문');
  await page.getByText('자동 저장됨').waitFor();
  screen.wrong.length = 0; // 일부러 끊은 요청
});

test('11. 다른 창에서 잠근 항목은 이 창에서 다른 것을 바꿔도 잠긴 채다', async () => {
  const id = await briefed(), {angle} = await briefOf(id);
  // 이 창이 알림을 받지 못한 때를 만든다
  await page.route('**/api/projects/*', (r) => (r.request().method() === 'GET' ? r.abort() : r.continue()));
  await ok('PATCH', `/projects/${id}/brief`, {angle: {locked: true}});
  await radio('관점', 1).click();
  await page.getByText(/항목이 다른 창에서 잠겼습니다/).waitFor();
  const now = await briefOf(id);
  assert.deepEqual([now.angle.value, now.angle.locked], [angle.value, true]);
  await page.unroute('**/api/projects/*');
  screen.wrong.length = 0; // 일부러 끊은 요청
});

test('되돌리기와 창 닫기도 다른 창에서 잠근 항목을 바꾸지 않고, 내가 잠근 것은 되돌려진다', async () => {
  const id = await briefed(), {angle} = await briefOf(id), undo = () => page.keyboard.press('Control+z');
  await radio('관점', 1).click();
  await until('고르기', async () => (await briefOf(id)).angle.value === angle.options[1]);
  // 내가 잠그고 되돌리고, 다시 하고 또 되돌린다
  await button('관점 잠그기').click();
  await until('잠금', async () => (await briefOf(id)).angle.locked);
  await undo();
  await until('잠금 되돌리기', async () => !(await briefOf(id)).angle.locked);
  await page.keyboard.press('Control+y');
  await until('다시 잠금', async () => (await briefOf(id)).angle.locked);
  await undo();
  await until('또 되돌리기', async () => !(await briefOf(id)).angle.locked);
  // 다른 창에서 잠근다. 이 창이 알림을 받아 잠긴 것을 보고 있어도 되돌리기는 막힌다
  await ok('PATCH', `/projects/${id}/brief`, {angle: {locked: true}});
  await button('관점 잠금 풀기').waitFor();
  await undo();
  await page.getByText(/항목이 다른 창에서 잠겼습니다/).waitFor();
  assert.equal((await briefOf(id)).angle.value, angle.options[1]);
  // 쓰던 글이 있는 채로 창을 닫는다. 그 사이 다른 창에서 잠갔다
  await page.route('**/api/projects/*', (r) => (r.request().method() === 'GET' ? r.abort() : r.continue()));
  await button('결말 직접 적기').click();
  await page.getByRole('textbox', {name: '결말 직접 적기'}).fill('여기서 적던 결말');
  await ok('PATCH', `/projects/${id}/brief`, {ending: {locked: true}});
  const {ending} = await briefOf(id), sent = page.waitForResponse((r) => r.url().endsWith('/brief') && r.request().method() === 'PATCH');
  await page.evaluate(() => dispatchEvent(new Event('pagehide')));
  assert.equal((await sent).status(), 409);
  assert.deepEqual((await briefOf(id)).ending, ending);
  await page.unroute('**/api/projects/*');
  screen.wrong.length = 0; // 일부러 낸 거절과 끊은 요청
});

test('12. 자료를 세는 동안에도 카드를 고를 수 있다', async () => {
  const id = await make('');
  web({delay: 1500});
  await show(id, 'topic');
  await button('주제 추천받기').click();
  const card = page.getByRole('article').first();
  await card.getByText('자료 확인 중').waitFor();
  assert.equal(await card.getByRole('button').first().isEnabled(), true);
  await card.getByRole('button').first().click();
  await radio('관점', 0).waitFor();
});

test('16. 직접 적은 값은 다른 보기를 골라도 보기에 남아 다시 고를 수 있다', async () => {
  const id = await briefed();
  await button('관점 직접 적기').click();
  await page.getByRole('textbox', {name: '관점 직접 적기'}).fill('직접 적은 관점');
  await page.keyboard.press('Enter');
  await until('저장', async () => (await briefOf(id)).angle.value === '직접 적은 관점');
  await button('관점 잠금 풀기').click();
  await until('풀림', async () => !(await briefOf(id)).angle.locked);
  await radio('관점', 2).click();
  await until('다른 보기', async () => (await briefOf(id)).angle.value !== '직접 적은 관점');
  await item('관점').getByRole('radio', {name: '직접 적은 관점'}).click();
  await until('다시 고르기', async () => (await briefOf(id)).angle.value === '직접 적은 관점');
});

test('17. 1.0에서 AI와 다듬은 영상은 다듬기 전의 글을 볼 수 있다', async () => {
  const id = await make('다듬은 주제');
  await show(id, 'topic');
  await page.locator('#topic').waitFor();
  assert.equal(await button('다듬기 전의 글 보기').count(), 0);
  change(id, (d) => { d.original = {topic: '처음 적은 주제', detail: '처음 적은 상세 내용'}; });
  await page.reload();
  await button('다듬기 전의 글 보기').click();
  await page.getByRole('dialog').getByText('처음 적은 상세 내용').waitFor();
  await screen.look('topic-original');
});

test('20. 관심 없음을 누르면 남은 여분이 들어오고, 여분이 없으면 다시 추천받으라고 알린다', async () => {
  const id = await make('');
  await ok('POST', `/projects/${id}/help`, {task: 'ideas'});
  await show(id, 'topic');
  const cards = page.getByRole('article'), hide = () => cards.first().getByRole('button', {name: /관심 없음$/}).click(), spare = async () => (await get(id)).project.ideas.filter((x: any) => x.spare).length;
  await cards.nth(5).waitFor();
  const had = await spare();
  assert.ok(had > 0);
  for (let left = had; left; left--) { await hide(); await page.getByText(/다른 주제로 채웠습니다/).first().waitFor(); await until('여분', async () => (await spare()) === left - 1); }
  assert.equal(await cards.count(), 6);
  await hide();
  await page.getByText(/“다시 추천받기”를 누르면 다른 주제가 나옵니다/).first().waitFor();
  await until('빼기만 한다', async () => (await cards.count()) === 5);
});
