import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import {after, before, test} from 'node:test';
import type {Page} from 'playwright-core';
import {printVoice} from '../src/server/view.ts';
import {open} from './browser.ts';
import {removeFolder, startApp, tempFolder} from './start-app.ts';

/** 자료 단계의 화면: 요청 적기, 검색 내용 확인, 찾기. claude와 웹은 가짜이고 음성은 만든 척한다 */
const PORT = 24376, dir = tempFolder();
let app: Awaited<ReturnType<typeof startApp>>, screen: Awaited<ReturnType<typeof open>>, page: Page, id = '';
const claude = (plan: object = {}) => fs.writeFileSync(path.join(dir, 'fake.json'), JSON.stringify({auto: true, ...plan}));
const ok = async (method: string, at: string, body?: unknown) => { const r = await app.call(method, at, body); assert.ok(r.status < 300, `${method} ${at} ${r.status} ${JSON.stringify(r.body.error)}`); return r.body; };
const data = () => ok('GET', `/projects/${id}`);
const job = async (kind: string) => { await ok('POST', `/projects/${id}/job`, {kind}); for (;;) { const p = await data(); if (p.job?.state !== 'running') return p; await new Promise((r) => setTimeout(r, 30)); } };
const look = (name: string) => screen.look(name), button = (name: string | RegExp) => screen.button(name), ready = (text: string) => screen.ready(text);
const until = async (what: string, yes: (p: any) => boolean) => { for (let i = 0; i < 800; i++) { if (yes(await data())) return; await page.waitForTimeout(50); } assert.fail(what); };

before(async () => {
  claude();
  app = await startApp(dir, PORT);
  id = (await ok('POST', '/projects', {topic: '우주에 몰래 가져간 샌드위치', format: 'long'})).id;
  await job('research');
  await ok('PATCH', `/projects/${id}`, {direction: 'd1'});
  await job('outline');
  await job('script');
  for (const l of (await data()).view.lines) if (l.need === 'check') await ok('POST', `/projects/${id}/lines/${l.id}/check`);
  await ok('POST', `/projects/${id}/confirm`, {what: 'script'});
  const at = new Date().toISOString(), {script} = await data();
  fs.writeFileSync(path.join(app.data, 'projects', id, 'voice.json'), JSON.stringify({v: 1, lines: script.lines.map((l: any) => { const from = printVoice(l.text, 0); return {line_id: l.id, take: 't1', takes: [{id: 't1', file: `${l.id}.wav`, seconds: 2.4, from, made: at}], out: {file: `${l.id}.wav`, seconds: 2.4, from}}; })}));
  screen = await open(app.url);
  page = screen.page;
});
after(async () => { await screen?.browser.close(); await app?.kill(); removeFolder(dir); });

test('요청 적기: 빠른 선택, 구간과 장면의 요청, 되돌리기, 창을 닫아도 남는다', async () => {
  await page.goto(`${app.url}/p/${id}/ask`);
  await ready('장면별 요청');
  // 적은 요청이 없으면 확인 화면을 거치지 않고 바로 찾는다. 찾을 곳과 자료가 적을 장면은 여기에 보인다
  await button('자료 검색').waitFor();
  await page.getByRole('heading', {name: '찾을 곳'}).waitFor();
  await page.getByText(/^자료가 적을 장면 \d+개$/).waitFor();
  assert.match(await page.title(), /^자료 요청, .+, 영상 작업실$/);
  await look('ask-empty');
  await button('사진 위주로').click();
  await until('빠른 선택', (p) => p.asks.asks[0]?.raw === '사진 위주로');
  await button('사진 위주로').click();
  await until('한 번 더 누르면 빠진다', (p) => p.asks.asks.length === 0);
  await button('되돌리기 Ctrl+Z').click();
  await until('되돌리기', (p) => p.asks.asks[0]?.raw === '사진 위주로');
  await page.getByLabel('영상 전체 요청').fill('옛날 사진 위주로, 요즘 사진은 빼고');
  await page.getByText('세부 조건').click();
  await page.getByLabel('영상 전체에서 제외할 것').fill('악수하는 장면');
  await page.locator('input[aria-label$="구간 요청"]').nth(1).fill('로켓 발사 장면은 꼭 영상으로');
  await page.getByRole('button', {name: /요청 추가/}).nth(1).click();
  await page.getByLabel('2번 장면 요청').fill('존 영이 주머니에 샌드위치를 넣는 모습');
  await page.getByLabel('2번 장면에서 제외할 것').fill('요즘 찍은 사진');
  await page.getByLabel('꼭 필요한 자료').click();
  await until('모두 저장', (p) => p.asks.asks.length === 3 && p.asks.asks.some((a: any) => a.must && a.exclude === '요즘 찍은 사진'));
  await ready('자동 저장됨');
  assert.equal(await page.getByText('작성한 요청 2개').count(), 1);
  await button('검색 내용 확인').waitFor();
  assert.equal(await button('자료 검색').count(), 0);
  await look('ask-normal');
  // 쓰던 채로 창을 닫는다
  await page.getByLabel('2번 장면 요청').fill('존 영의 주머니');
  await page.goto('about:blank');
  await until('닫기 전에 쓴 글', (p) => p.asks.asks.some((a: any) => a.raw === '존 영의 주머니'));
  await page.goto(`${app.url}/p/${id}/ask`);
  await ready('장면별 요청');
  await button('찾을 곳 변경').click();
  await page.getByRole('button', {name: '직접 선택'}).click();
  await page.getByRole('checkbox', {name: /NASA/}).click();
  await until('찾을 곳', (p) => JSON.stringify(p.asks.sources) === '["commons","nasa"]');
  await look('ask-places');
  await button('확인').click();
  await ready('위키미디어, NASA');
});

test('검색 내용 확인: 다듬는 동안, 고치기, 원래 문장, 질문', async () => {
  claude({delay: 1500});
  await button('검색 내용 확인').click();
  await ready('요청을 검색 내용으로 정리하고 있습니다');
  await look('ask-wait');
  await ready('이 내용으로 검색합니다');
  claude();
  await look('ask-check');
  assert.equal(await page.getByText('옛날 사진 위주로, 요즘 사진은 빼고', {exact: true}).count(), 1, '적은 말이 그대로 보인다');
  await button('영상 전체 수정').click();
  await page.getByLabel('검색 내용 수정').fill('1965년 사진만 찾습니다');
  await button('저장').click();
  await ready('직접 수정했습니다');
  await button('다듬은 문장 사용').click();
  await until('다듬은 문장', (p) => p.asks.asks.find((a: any) => a.id === 'video').use === 'refined');
  await button('원래 문장 사용').first().click();
  await ready('작성한 문장 그대로 검색합니다');
  await page.getByRole('radio', {name: /멀리서 본 발사/}).click();
  await until('질문의 답', (p) => p.asks.questions[0].answer === '멀리서 본 발사');
  const p = await data();
  assert.equal(p.asks.asks.find((a: any) => a.id === 'video').raw, '옛날 사진 위주로, 요즘 사진은 빼고');
  // 요청이 없는 구간을 고치면 새 요청이 된다
  await page.getByRole('button', {name: / 수정$/}).nth(1).click();
  await page.getByLabel('검색 내용 수정').fill('아침 식사 사진');
  await button('저장').click();
  await until('새 요청', (x) => x.asks.asks.some((a: any) => a.raw === '아침 식사 사진' && a.use === 'raw'));
  await look('ask-check-edited');
});

test('찾기: 채워지는 벽과 기록, 중지, 이어서, 다 찾은 벽, 새로 고침', async () => {
  claude({delay: 700});
  await button('자료 검색').click();
  await ready('장면마다 자료를 채우고 있습니다');
  await until('몇 장면', (p) => p.view.board.filter((b: any) => b.searched).length >= 3);
  await page.locator('[id^=cell-] img').first().waitFor();
  await look('ask-find');
  await button('중지').click();
  await button('이어서 검색').waitFor();
  await look('ask-stopped');
  claude();
  await button('이어서 검색').click();
  await until('모두', (p) => p.job.state === 'done' && p.view.board.every((b: any) => b.searched));
  await page.getByRole('heading', {name: '확인할 장면'}).waitFor();
  await page.reload();
  await page.getByRole('heading', {name: '확인할 장면'}).waitFor();
  await page.waitForLoadState('networkidle');
  await look('ask-done');
  await page.getByLabel('미리보기 크기').fill('80');
  await look('ask-tiny');
  // 요청을 고치면 다시 확인해야 한다
  await button('자료 요청 수정').click();
  await ready('장면별 요청');
  await button('찾은 장면 보기').waitFor();
  await page.getByLabel('영상 전체 요청').fill('바꾼 요청');
  await button('검색 내용 확인').waitFor();
  await button('되돌리기 Ctrl+Z').click();
  await button('찾은 장면 보기').click();
});

const change = async (name: string, edit: (x: any) => void) => { const file = path.join(app.data, 'projects', id, `${name}.json`), x = JSON.parse(fs.readFileSync(file, 'utf8')); edit(x); fs.writeFileSync(file, JSON.stringify(x)); };

test('못 찾은 장면은 대신 쓸 것을 골라 넣는다', async () => {
  await change('scenes', (x) => { const s = x.scenes[2]; s.candidates = s.candidates.map((c: any) => ({...c, relation: 'related', verdict: 'weak', problem: null})); s.pick = null; s.pick_by = null; s.reason = '존 영이 아닌 다른 비행사만 있습니다.'; });
  await page.reload();
  await ready('한 가지만 선택해 주세요');
  assert.ok(await button('선택한 자료 사용').isDisabled());
  await look('ask-again');
  await page.getByRole('radio').first().click();
  await button('선택한 자료 사용').click();
  await until('직접 고름', (p) => p.scenes.scenes[2].pick !== null && p.scenes.scenes[2].pick_by === 'user');
  await page.getByRole('heading', {name: '확인할 장면'}).waitFor();
});

test('멈춘 까닭: 사용량 소진과 Pixabay 제한', async () => {
  const set = (x: object) => change('job', (j) => Object.assign(j, x)), at = new Date().toISOString();
  await change('scenes', (x) => { for (const s of x.scenes.slice(6)) Object.assign(s, {pick: null, pick_from: null, pick_by: null}); });
  await set({state: 'limited', resets_at: new Date(Date.now() + 3_600_000).toISOString(), resume: {kind: 'find', options: {}}, error: {code: 'claude_limit', message: 'Claude 사용량이 모두 찼습니다', next: '초기화되면 이어서 할 수 있습니다.'}});
  await page.goto(`${app.url}/p/${id}/scenes`);
  await ready('자료 고르기가 멈췄습니다');
  await look('ask-full');
  await set({state: 'running', step: 'Pixabay 대기', resets_at: null, resume: null, error: null, updated: at});
  await page.reload();
  await button('Pixabay 없이 계속하기').waitFor();
  await look('ask-error');
});

test('요청이 비었으면 누르자마자 검색한다. 저장되기 전에 적은 글이 있으면 확인부터 한다', async () => {
  const copy = (await ok('POST', `/projects/${id}/copy`)).id as string, file = (name: string) => path.join(app.data, 'projects', copy, `${name}.json`), edit = (name: string, change: (x: any) => void) => { const x = JSON.parse(fs.readFileSync(file(name), 'utf8')); change(x); fs.writeFileSync(file(name), JSON.stringify(x)); };
  claude();
  fs.rmSync(file('job'), {force: true});
  edit('asks', (x) => { x.asks = []; x.questions = []; });
  edit('project', (x) => { x.confirmed.asks = null; });
  edit('scenes', (x) => { for (const s of x.scenes) Object.assign(s, {pick: null, pick_from: null, pick_by: null, kept: null, candidates: []}); });
  const again = (await ok('POST', `/projects/${copy}/copy`)).id as string;
  await page.goto(`${app.url}/p/${copy}/ask`);
  await page.getByLabel('영상 전체 요청').pressSequentially('바로 적은 글');
  await button(/^(자료 검색|검색 내용 확인)$/).click();
  await page.waitForURL(/\/check$/);
  await page.goto(`${app.url}/p/${again}/ask`);
  await button('자료 검색').click();
  await page.waitForURL(/\/scenes$/);
  for (let i = 0; i < 800; i++) { const p = await ok('GET', `/projects/${again}`); if (p.job.state !== 'running') { assert.equal(p.job.state, 'done', JSON.stringify(p.job.error)); assert.ok(p.view.board.every((b: any) => b.searched)); return; } await page.waitForTimeout(50); }
  assert.fail('검색이 끝나지 않았다');
});
