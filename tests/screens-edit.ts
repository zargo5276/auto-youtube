import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import {after, before, beforeEach, test} from 'node:test';
import {setTimeout as wait} from 'node:timers/promises';
import type {Page} from 'playwright-core';
import {open} from './browser.ts';
import {removeFolder, startApp, tempFolder} from './start-app.ts';

/** 저장, 되돌리기, 이어서 하기를 화면에서 눌러 본다. 조각 1~5 검토에서 찾은 문제를 하나씩 재현한다 */
const PORT = 24388, dir = tempFolder();
let app: Awaited<ReturnType<typeof startApp>>, screen: Awaited<ReturnType<typeof open>>, page: Page;
const claude = (plan: object = {}) => { fs.rmSync(path.join(dir, 'calls.jsonl'), {force: true}); fs.writeFileSync(path.join(dir, 'fake.json'), JSON.stringify({auto: true, ...plan})); };
before(async () => { claude(); app = await startApp(dir, PORT); screen = await open(app.url); page = screen.page; });
beforeEach(() => claude());
after(async () => { await screen?.browser.close(); await app?.kill(); removeFolder(dir); });

const ok = async (method: string, at: string, body?: unknown) => { const r = await app.call(method, at, body); assert.ok(r.status < 300, `${method} ${at} ${r.status} ${JSON.stringify(r.body.error)}`); return r.body; };
const get = (id: string) => ok('GET', `/projects/${id}`);
const job = async (id: string, kind: string, options: object = {}) => { await ok('POST', `/projects/${id}/job`, {kind, ...options}); for (;;) { const p = await get(id); if (p.job?.state !== 'running') return p; await wait(30); } };
const pasted = async (text: string) => { const {id} = await ok('POST', '/projects', {topic: '고치기 시험', format: 'long'}); await ok('POST', `/projects/${id}/paste`, {text}); await page.goto(`${app.url}/p/${id}/script`); await line(1).waitFor(); return id as string; };
const scripted = async () => { const {id} = await ok('POST', '/projects', {topic: '우주에 몰래 가져간 샌드위치', format: 'long'}); await job(id, 'research'); await ok('PATCH', `/projects/${id}`, {direction: 'd1'}); await job(id, 'outline'); await job(id, 'script'); await page.goto(`${app.url}/p/${id}/script`); await line(1).waitFor(); return id as string; };
const line = (n: number) => page.getByRole('textbox', {name: `${n}번 문장`, exact: true}), button = (name: string | RegExp) => screen.button(name);
const type = async (n: number, text: string) => { await line(n).fill(text); await line(n).blur(); };
const texts = async (id: string) => (await get(id)).script.lines.map((l: any) => l.text);
const until = async (check: () => Promise<boolean>, what: string) => { for (let i = 0; i < 100; i++) { if (await check()) return; await wait(50); } assert.fail(what); };
const elsewhere = async (id: string, at: string, text: string) => { const p = await get(id); await ok('PUT', `/projects/${id}/lines`, {from: p.view.prints.lines, lines: p.script.lines.map(({by: _, kind: __, ...l}: any) => (l.id === at ? {...l, text} : l))}); };

test('고쳐야 함 3: 되돌려도 그 뒤에 한 사실 확인이 남는다', async () => {
  const id = await scripted();
  await type(2, '그런데 주머니가 꽤 불룩했습니다.');
  await until(async () => (await texts(id))[1] === '그런데 주머니가 꽤 불룩했습니다.', '저장');
  for (const l of (await get(id)).view.lines) if (l.need === 'check') await ok('POST', `/projects/${id}/lines/${l.id}/check`);
  await button('더빙 목소리 선택').waitFor();
  await button('되돌리기 Ctrl+Z').click();
  await until(async () => (await texts(id))[1] !== '그런데 주머니가 꽤 불룩했습니다.', '되돌리기');
  assert.equal((await get(id)).view.left.check, 0);
});

test('고쳐야 함 4: 되돌려도 다른 창에서 고친 문장은 그대로다. 지운 문장은 제자리로 돌아온다', async () => {
  const id = await pasted('하나입니다. 둘입니다. 셋입니다. 넷입니다.');
  await type(1, '하나를 고쳤습니다.');
  await until(async () => (await texts(id))[0] === '하나를 고쳤습니다.', '저장');
  await elsewhere(id, '03', '다른 창에서 셋을 고쳤습니다.');
  await page.waitForFunction(() => document.querySelector('[aria-label="3번 문장"]')!.textContent!.startsWith('다른 창'));
  await button('되돌리기 Ctrl+Z').click();
  await until(async () => (await texts(id))[0] === '하나입니다.', '되돌리기');
  assert.deepEqual(await texts(id), ['하나입니다.', '둘입니다.', '다른 창에서 셋을 고쳤습니다.', '넷입니다.']);
  await type(2, '');
  await until(async () => (await texts(id)).length === 3, '지우기');
  await elsewhere(id, '04', '넷도 고쳤습니다.');
  await page.waitForFunction(() => document.querySelector('[aria-label="3번 문장"]')!.textContent!.startsWith('넷도'));
  await button('되돌리기 Ctrl+Z').click();
  await until(async () => (await texts(id)).length === 4, '되살리기');
  assert.deepEqual(await texts(id), ['하나입니다.', '둘입니다.', '다른 창에서 셋을 고쳤습니다.', '넷도 고쳤습니다.']);
});

test('고쳐야 함 5: 쓰다가 바로 새로 고쳐도 남고, 저장 상태가 사실대로 보인다', async () => {
  const id = await pasted('하나입니다. 둘입니다.');
  await line(1).click();
  await line(1).fill('새로 고치기 직전에 쓴 글입니다.');
  await page.reload();
  await line(1).waitFor();
  await until(async () => (await texts(id))[0] === '새로 고치기 직전에 쓴 글입니다.', '새로 고치기 직전의 글');
  // 서버가 꺼진 동안 고친 글
  await app.kill();
  await line(2).fill('꺼진 사이에 쓴 글입니다.');
  await page.getByText('저장하지 못함').waitFor();
  app = await startApp(dir, PORT);
  await until(async () => (await texts(id))[1] === '꺼진 사이에 쓴 글입니다.', '다시 이어진 뒤 저장');
  await page.getByText('자동 저장됨').waitFor();
  screen.wrong.length = 0; // 서버를 끈 동안의 연결 오류
});

test('고쳐야 함 6: 제목을 비워도 다른 칸이 저장되고, 앞의 제목이 돌아온다', async () => {
  const id = await pasted('하나입니다. 둘입니다.'), title = (await get(id)).project.title;
  await page.getByLabel('제목', {exact: true}).fill('');
  await wait(800);
  assert.equal(await page.getByLabel('제목', {exact: true}).inputValue(), '', '쓰는 중에는 앞의 제목이 끼어들지 않는다');
  await page.getByRole('tab', {name: '더빙'}).click();
  await page.getByText('목소리 조절').click();
  await button('길게').click();
  await until(async () => (await get(id)).project.voice.gap === 0.6, '간격');
  assert.equal(await page.getByLabel('제목', {exact: true}).inputValue(), title);
  await page.getByText('자동 저장됨').waitFor();
});

test('고쳐야 함 8, 고치면 좋음 8: 이어서 하기는 처음 누른 대로 하고, 초기화 시각을 보인다', async () => {
  const id = await scripted(), before = await texts(id), changed = {status: 'ok', missing: [], notes: [], lines: (await get(id)).script.lines.map(({by: _, checked: __, read_as: ___, gap: ____, ...l}: any) => (l.id === '02' ? {...l, text: '이번에는 다르게 쓴 문장입니다.'} : l))};
  claude({tasks: {script: ['limit', changed, changed]}});
  await button(/^주제/).click();
  await button('대본 다시 작성').click();
  await page.getByRole('dialog').getByRole('button', {name: '대본 다시 작성'}).click();
  await page.getByText(/에 초기화됩니다/).waitFor();
  await screen.look('script-limited');
  assert.equal(await button('되돌리기 Ctrl+Z').isEnabled(), false, '대본이 바뀌지 않았으면 맞바꾸지 않는다');
  await button('이어서 하기').click();
  await until(async () => { const p = await get(id); return p.job.state === 'done' && p.script.lines[1].text === '이번에는 다르게 쓴 문장입니다.'; }, '다시 쓰기');
  await page.locator('header button[aria-label="되돌리기 Ctrl+Z"]:enabled').click();
  await until(async () => JSON.stringify(await texts(id)) === JSON.stringify(before), '맞바꾸기');
});

test('고쳐야 함 9: 구성을 만들다 자료가 모자라면 까닭과 할 일이 보인다', async () => {
  const {id} = await ok('POST', '/projects', {topic: '자료가 적은 주제', format: 'long'});
  await job(id, 'research');
  claude({tasks: {outline: [{status: 'need_material', titles: [], promise: '', sections: [], missing: ['가게를 연 때의 기록'], notes: []}]}});
  await page.goto(`${app.url}/p/${id}/directions`);
  await button('이 방향으로 구성 만들기').click();
  await page.getByText('자료가 부족해 구성을 만들지 못했습니다').waitFor();
  await page.getByText('가게를 연 때의 기록').waitFor();
  await screen.look('directions-lacking');
});

test('고쳐야 함 10: 작업실이 꺼져 중단된 일이 영상 안에서 보이고 이어진다', async () => {
  const {id} = await ok('POST', '/projects', {topic: '중단 시험', format: 'long'});
  claude({delay: 3000});
  await ok('POST', `/projects/${id}/job`, {kind: 'research'});
  await wait(300);
  await app.kill();
  claude();
  app = await startApp(dir, PORT);
  await page.goto(`${app.url}/p/${id}/topic`);
  await page.getByText('작업실이 꺼져 작업이 중간에 멈췄습니다').waitFor();
  await button('이어서 하기').click();
  await until(async () => (await get(id)).research.directions.length === 3, '이어서 하기');
  screen.wrong.length = 0;
});

test('고쳐야 함 11: 확인하면 다음 문장으로 넘어가고, 단축키로도 된다', async () => {
  const id = await scripted(), count = (await get(id)).view.left.check;
  assert.ok(count > 3);
  await button('확인 필요').first().click();
  await button('사실 확인 완료').click();
  await until(async () => (await get(id)).view.left.check === count - 1, '하나 확인');
  for (let left = count - 1; left > 0; left--) {
    await page.locator('button:enabled', {hasText: '사실 확인 완료'}).waitFor();
    await page.keyboard.press('Control+Enter');
    await until(async () => (await get(id)).view.left.check === left - 1, `남은 ${left}개`);
  }
  await page.getByText(/^사실 확인을 마쳤습니다/).waitFor();
});

test('사실 확인 목록: 다르다고 한 문장은 위에 모이고 모두 확인에서 빠진다. 제안대로 고치거나 하나씩 확인한다', async () => {
  const id = await scripted(), p = await get(id), ids = p.view.lines.filter((l: any) => l.need).map((l: any) => l.id) as string[], card = p.research.materials.find((m: any) => p.script.lines.find((l: any) => l.id === ids[0]).source_ids.includes(m.id)), url = p.research.pages.find((x: any) => x.id === card.page_id).url;
  const answer = (at: number, verdict: string, sources: object[], fix: string | null = null) => ({id: ids[at], verdict, reason: `까닭 ${at}`, fix, sources}), source = {url, title: '기록', publisher: '어느 블로그', kind: 'other', quote: card.quote, quote_ko: null};
  claude({tasks: {'fact-check': [{notes: [], lines: ids.map((_, i) => (i === 0 ? answer(0, 'wrong', [source], '제안대로 고친 문장입니다.') : i === 1 ? answer(1, 'unsure', []) : answer(i, 'right', [i === 2 ? source : {...source, publisher: '항공우주국', kind: 'public'}])))}]}});
  await button(/^확인할 문장/).click();
  await button(/^AI로 근거 찾기/).click();
  await button(`모두 확인 ${ids.length - 3}개`).waitFor();
  const top = page.getByRole('table', {name: '직접 확인할 문장'});
  assert.equal(await top.locator('tbody tr').count(), 3);
  await top.getByText('확인 못 함', {exact: true}).waitFor();
  assert.ok(await page.getByText('공신력 낮음').count() > 0);
  await screen.look('script-facts-problem');
  await button(`모두 확인 ${ids.length - 3}개`).click();
  await until(async () => (await get(id)).view.left.check === 3, '맞는 문장만 확인');
  await button('제안대로 수정').click();
  await until(async () => (await texts(id)).includes('제안대로 고친 문장입니다.'), '제안대로 수정');
  for (let left = (await get(id)).view.left.check; left > 0; left--) { await top.getByRole('button', {name: '확인 완료'}).first().click(); await until(async () => (await get(id)).view.left.check === left - 1, '하나씩 확인'); }
  await page.getByRole('dialog').waitFor({state: 'detached'});
});

test('고치면 좋음 3: 지운 문장의 번호를 다시 쓰지 않는다', async () => {
  const id = await scripted(), count = (await texts(id)).length, next = String(count + 1).padStart(2, '0');
  await type(count, '');
  await until(async () => (await texts(id)).length === count - 1, '지우기');
  await page.getByRole('tab', {name: 'AI 도움'}).click();
  await button('마지막 문장 뒤에 이어서 쓰기').click();
  await button('적용').click();
  await until(async () => (await texts(id)).length === count, '이어 쓰기');
  assert.equal((await get(id)).script.lines.at(-1).id, next);
});
