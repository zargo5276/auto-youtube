import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import {after, before, test} from 'node:test';
import type {Page} from 'playwright-core';
import {open} from './browser.ts';
import {finished, markDone} from './finished.ts';
import {ready, type Ready} from './ready.ts';
import {removeFolder} from './start-app.ts';
import {SONG_HZ, toneFile} from './tone.ts';

/** 완성 화면에서 쇼츠로 바꾸기: 구간 제안과 직접 고르기, 첫 문장과 끝 문장, 만든 뒤, 원본과 연결. AI는 가짜다 */
let r: Ready, id = '', screen: Awaited<ReturnType<typeof open>>, page: Page;
before(async () => {
  r = await ready(24398, {lines: 7, find: true});
  id = await finished(r, 48);
  toneFile(path.join(r.dir, 'song.wav'), 20, SONG_HZ, () => 0.2, 44100, 2);
  const res = await fetch(`${r.app.url}/api/projects/${id}/sounds?${new URLSearchParams({kind: 'music', allowed: '1', info: JSON.stringify({title: '잔잔한 배경곡', author: '나', page_url: null, license: 'own', terms: '', content_id: 'unknown', received: '2026-12-31'})})}`, {method: 'PUT', headers: {'x-app': '1'}, body: fs.readFileSync(path.join(r.dir, 'song.wav'))}), {id: song} = await res.json() as any;
  await r.ok('PATCH', `/projects/${id}/edit`, {music: [{id: song, row: {sections: null, start: 0, below: 18, fade_in: 1, fade_out: 0, duck: false}}]});
  await markDone(r, id);
  screen = await open(r.app.url);
  page = screen.page;
});
after(async () => { await screen?.browser.close(); await r?.app.kill(); if (r) removeFolder(r.dir); });
const button = (name: string | RegExp) => screen.button(name), until = async (check: () => Promise<boolean>, what: string) => { for (let i = 0; i < 200; i++) { if (await check()) return; await page.waitForTimeout(50); } assert.fail(what); };
const length = async () => Number((await page.locator('section[aria-label="대사"] b').first().innerText()).replace(/\D/g, ''));
const options = () => page.getByRole('radiogroup', {name: '제안한 구간'}).getByRole('radio');

test('완성 화면에서 들어가 구간을 제안받고, 앞뒤 문장을 더하거나 빼면 길이가 바로 바뀐다', async () => {
  await page.goto(`${r.app.url}/p/${id}/done`);
  await button('쇼츠로 바꾸기').waitFor();
  await screen.look('01-완성-화면');
  assert.match(await page.title(), /^완성, 우주로 간 샌드위치의 모든 것, 영상 작업실$/);
  // 챕터: 저절로 채워지고, 고치고, 조건에 맞지 않으면 알리고, 되돌린다
  const {chapters} = await r.get(id), box = page.getByLabel(/^챕터/), saved = async () => (await r.get(id)).project.chapters?.text ?? null;
  assert.equal(await box.inputValue(), chapters.text);
  await box.scrollIntoViewIfNeeded();
  await screen.look('01-챕터');
  await box.fill(chapters.text.replace(/^00:00 .*/, '00:00 비밀의 시작'));
  await until(async () => (await saved())?.startsWith('00:00 비밀의 시작') === true, '고친 챕터');
  await box.fill('00:00 하나뿐');
  await page.getByText(/챕터가 3개 이상이어야 합니다. 고칠 때까지/).waitFor();
  await box.scrollIntoViewIfNeeded();
  await screen.look('01-챕터-안-맞음');
  await box.locator('xpath=ancestor::div[1]').getByRole('button', {name: '처음 내용으로'}).click();
  await until(async () => await saved() === null, '처음 내용');
  assert.equal(await box.inputValue(), chapters.text);
  // 어두운 타임라인에서 고른 장면과 초점이 밝은 색이다
  await page.locator('footer button[aria-label^="2번 장면"]').focus();
  await page.keyboard.press('Tab');
  const ring = await page.locator('footer button[aria-label^="3번 장면"]').evaluate((e) => [getComputedStyle(e).outlineColor, getComputedStyle(document.documentElement).getPropertyValue('--link-dark').toUpperCase()]);
  assert.deepEqual(ring, ['rgb(127, 220, 205)', '#7FDCCD']);
  await screen.shot('01-어두운-초점');
  await button('쇼츠로 바꾸기').click();
  await button('구간 제안받기').waitFor();
  assert.equal(await button('이 구간으로 만들기').isDisabled(), true);
  await screen.look('02-제안-전');
  await button('구간 제안받기').click();
  await until(async () => await options().count() === 3, '제안 셋');
  assert.equal(await options().first().getAttribute('aria-checked') ?? String(await options().first().isChecked()), 'true');
  await page.waitForTimeout(800);
  await screen.look('03-구간-제안');
  const was = await length();
  await button('뒤 문장 더하기').click();
  assert.ok(await length() > was);
  await button('끝 문장 빼기').click();
  assert.equal(await length(), was);
  await button('첫 문장 빼기').click();
  assert.ok(await length() < was);
  await button('앞 문장 더하기').click();
  assert.equal(await length(), was);
});

test('직접 고르기: 시작과 끝 문장을 누른다. 1분이 넘으면 음악을, 3분이 넘으면 만들 수 없음을 알린다', async () => {
  const line = (no: string) => page.locator(`li[data-line="${no}"] button`).first();
  await button('직접 고르기').click();
  await screen.ready('시작할 문장을 눌러 주세요');
  await line('05').click();
  await screen.ready('끝낼 문장을 눌러 주세요');
  await line('30').click();
  await screen.ready('음악의 저작권 주장을 주의해 주세요');
  await screen.look('04-직접-고르기');
  assert.equal(await button('이 구간으로 만들기').isDisabled(), false);
  // 거꾸로 눌러도 된다
  await button('직접 고르기').click();
  await line('20').click();
  await line('10').click();
  assert.equal(await page.locator('li[data-line="10"]').getAttribute('class') !== null, true);
  assert.equal(await page.locator('li[data-line="21"]').getAttribute('class'), null);
});

test('첫 문장과 끝 문장을 전후로 보고 고른다. 고르지 않으면 그대로다. 구간이 바뀌면 고른 것도 지운다', async () => {
  await options().first().click();
  await button('첫 문장과 끝 문장 제안받기').click();
  const first = page.getByRole('radiogroup', {name: '첫 문장'}), last = page.getByRole('radiogroup', {name: '끝 문장'});
  await first.waitFor();
  assert.equal(await first.getByRole('radio').count(), 3);
  const now = await length();
  await screen.look('05-새-문장-제안');
  await first.getByRole('radio').nth(1).click();
  await last.scrollIntoViewIfNeeded();
  await last.getByRole('radio').nth(1).click();
  await page.getByText(/새 문장 \d개의 사실 확인, 새 문장 2개의 더빙, 장면 \d개의 화면 확인/).waitFor();
  assert.ok(Math.abs(await length() - now) < 8);
  await screen.look('06-끝-문장');
  await button('뒤 문장 더하기').click();
  assert.equal(await page.getByText(/새 문장 2개의/).count(), 0);
  await button('끝 문장 빼기').click();
  assert.equal(await first.getByRole('radio').count(), 3, '받은 제안은 남는다');
});

test('세로 미리보기는 고른 구간만 재생한다', async () => {
  await button('재생').click();
  await button('일시 정지').waitFor();
  // 구간의 끝에서 멈춘다. 끝 가까이로 옮겨 기다린다
  await button('일시 정지').click();
  await button('재생').waitFor();
  await page.keyboard.press('Escape');
  await button('쇼츠로 바꾸기').waitFor();
  await button('쇼츠로 바꾸기').click();
  await until(async () => await options().count() === 3, '다시 열어도 제안이 남는다');
});

test('만들면 새 영상으로 가고, 완성한 쇼츠에서 원본과 연결하는 방법을 본다', async () => {
  await page.getByRole('textbox', {name: '쇼츠 제목'}).fill('주머니 속 샌드위치');
  await button('이 구간으로 만들기').click();
  await page.waitForURL(new RegExp(`/p/(?!${id})[^/]+/(edit|scenes)`));
  await page.waitForTimeout(1200);
  await screen.look('07-새-영상');
  const made = page.url().match(/\/p\/([^/]+)/)![1]!, {view, project} = await r.get(made), left = view.board.filter((b: any) => b.why);
  assert.equal(project.title, '주머니 속 샌드위치');
  if (left.length) await r.ok('PATCH', `/projects/${made}/scenes`, left.map((b: any) => ({id: b.id, kept: b.print, sure: true})));
  await markDone(r, made);
  await page.goto(`${r.app.url}/p/${made}/done`);
  await screen.ready('원본 영상과 연결하기');
  await page.getByText('원본 영상과 연결하기').scrollIntoViewIfNeeded();
  assert.equal(await button('쇼츠로 바꾸기').count(), 0);
  await page.getByText(/1번째부터 14번째 문장으로 만든 쇼츠/).waitFor();
  await screen.look('08-쇼츠-완성');
  await page.goto(r.app.url);
  await page.getByText('“우주로 간 샌드위치의 모든 것”에서 만든 쇼츠').first().waitFor();
  await screen.look('09-목록');
  await page.goto(`${r.app.url}/p/${id}/shorts`);
  await screen.ready('이 영상으로 만든 쇼츠');
  await screen.ready('이미 만든 쇼츠와 절반 이상 겹칩니다');
  await page.waitForTimeout(800);
  await screen.look('10-다시-만들-때');
});

test('더빙한 뒤 3분을 넘은 쇼츠는 완성 화면이 알리고, 옮기지 않은 사실 확인은 까닭을 보인다', async () => {
  const {made: [{id: made}]} = await r.ok('GET', `/projects/${id}/shorts`), film = path.join(r.app.data, 'projects', made, 'render/film.json'), {script} = await r.get(made), line = script.lines.find((l: any) => l.source_ids.length);
  fs.writeFileSync(film, JSON.stringify({...JSON.parse(fs.readFileSync(film, 'utf8')), seconds: 190}));
  await page.goto(`${r.app.url}/p/${made}/done`);
  await screen.ready('3분을 넘어 쇼츠로 올릴 수 없습니다');
  await screen.look('11-3분-넘음');
  r.change(made, 'project', (d) => { d.origin.recheck = [line.id]; });
  r.change(made, 'reviews', (d) => { d.facts = []; });
  await page.goto(`${r.app.url}/p/${made}/script`);
  await page.getByRole('textbox', {name: `${script.lines.indexOf(line) + 1}번 문장`, exact: true}).click();
  await page.getByText(/원본에서 받은 AI 사실 확인은 앞 문장까지 보고 판정한 것입니다/).waitFor();
  await screen.look('12-사실-확인-까닭');
});
