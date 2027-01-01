import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import {after, before, test} from 'node:test';
import type {Page} from 'playwright-core';
import {FIRST_LOOK} from '../src/look.ts';
import type {Asset} from '../src/video/input.ts';
import {channelOf} from '../src/video/template.ts';
import {buildTimeline, timesOf} from '../src/video/timeline.ts';
import {open} from './browser.ts';
import {fakeAi, KEYS} from './fake-ai.ts';
import {filmPage} from './film-page.ts';
import {ready, type Ready} from './ready.ts';
import {removeFolder, startApp} from './start-app.ts';

/** AI로 만들기(주문 글, 붙여넣기, 유료), 이전 대본의 요청, 요청을 바꾼 뒤의 전후 비교, 사진 위의 숫자. AI 회사와 웹은 가짜다 */
const PORT = 24438, SAMPLE = path.join(import.meta.dirname, '../src/web/sample'), shots = process.env.SHOTS;
/** 가짜 웹이 주는 사진과 바이트가 같으면 원래 출처의 자료로 다루므로 끝에 한 줄을 붙인다 */
const own = (name: string) => Buffer.concat([fs.readFileSync(path.join(SAMPLE, name)), Buffer.from('made by ai')]);
let r: Ready, app: Ready['app'], fake: Awaited<ReturnType<typeof fakeAi>>, screen: Awaited<ReturnType<typeof open>>, page: Page, id = '';
const data = async () => (await app.call('GET', `/projects/${id}`)).body, look = (name: string) => screen.look(name), button = (name: string | RegExp) => screen.button(name);
const until = async (what: string, yes: (p: any) => boolean) => { for (let i = 0; i < 400; i++) { if (yes(await data())) return; await page.waitForTimeout(80); } assert.fail(what); };
const shown = (text: string | RegExp) => page.getByText(text).first().waitFor();
const expectStatus = (status: number) => { assert.deepEqual(screen.wrong.filter((w) => !w.includes(`status of ${status}`)), []); screen.wrong.length = 0; };
const tab = async (n: number) => { const s = (await data()).view.board[n - 1].id; await page.goto(`${app.url}/p/${id}/scenes`); await page.locator(`#cell-${s}`).click(); await page.waitForURL(/material/); await button('AI로 만들기').click(); await shown('영상의 분위기 반영'); };

before(async () => {
  fake = await fakeAi();
  fake.state.image = own('launch.jpg');
  fake.state.clip = fs.readFileSync(path.join(SAMPLE, 'clip-launch.mp4'));
  r = await ready(PORT, {lines: 6, find: true});
  id = r.base;
  fs.writeFileSync(path.join(r.dir, 'ai.json'), JSON.stringify(fake.hosts));
  await r.app.kill();
  r.change(id, 'scenes', (d) => d.scenes.slice(1).forEach((s: any) => Object.assign(s, {want: 'reference', shows: '창가에 놓인 빵 한 조각', people: [], event: false})));
  app = await startApp(r.dir, PORT);
  screen = await open(app.url);
  page = screen.page;
  // 주문 글은 복사하고, 바깥 사이트는 열지 않는다
  await page.context().grantPermissions(['clipboard-read', 'clipboard-write'], {origin: app.url});
  await page.addInitScript(() => { window.open = (url) => { (window as any).opened = String(url); return null; }; });
});
after(async () => { await screen?.browser.close(); await app?.kill(); await fake?.close(); if (r) removeFolder(r.dir); });

test('실제 인물의 장면은 막고 까닭과 다른 방법을 준다. 대신 보여 줄 것을 고르면 주문 글이 나온다', async () => {
  await tab(1);
  assert.equal(await page.getByLabel('AI 이미지 주문 글').count(), 0);
  await look('make-real');
  await button('대신 보여 줄 것 추천받기').click();
  await page.getByRole('group', {name: '대신 보여 줄 것'}).waitFor();
  await look('make-ideas');
  await page.getByRole('group', {name: '대신 보여 줄 것'}).getByRole('button').first().click();
  await page.getByLabel('AI 이미지 주문 글').waitFor();
  assert.doesNotMatch(await page.getByLabel('AI 이미지 주문 글').inputValue(), /존 영/);
  await look('make-instead');
});

test('0원 길: 주문 글을 고치고 복사하고, 만든 그림을 붙여넣으면 그 장면에 들어가고 기록이 남는다', async () => {
  await tab(2);
  const order = page.getByLabel('AI 이미지 주문 글');
  await page.getByLabel('이 장면에서 더 원하는 것').fill('새벽빛이 들어오게');
  await page.waitForFunction(() => [...document.querySelectorAll('textarea')].some((t) => t.value.includes('새벽빛') && t.value.includes('16:9')));
  await look('make-free');
  await button('복사하고 Gemini 열기').click();
  await shown('주문 글을 복사했습니다');
  assert.equal((await page.evaluate(() => navigator.clipboard.readText())).replaceAll('\r\n', '\n'), await order.inputValue());
  assert.match(await page.evaluate(() => (window as any).opened), /^https:\/\/gemini\.google\.com/);
  const text = own('s65-10971.jpg').toString('base64'), old = (await data()).scenes.scenes[1].pick;
  await page.evaluate((b64) => { const file = new File([Uint8Array.from(atob(b64), (c) => c.charCodeAt(0))], 'x.jpg', {type: 'image/jpeg'}), box = new DataTransfer(); box.items.add(file); dispatchEvent(new ClipboardEvent('paste', {clipboardData: box, cancelable: true})); }, text);
  await until('붙여넣기', (p) => p.scenes.scenes[1].pick !== old && p.scenes.scenes[1].pick_by === 'user');
  const p = await data(), made = p.media.media.find((m: any) => m.id === p.scenes.scenes[1].pick);
  assert.equal(made.ai.tool, 'Gemini 앱');
  assert.match(made.ai.prompt, /새벽빛/);
  await shown('화면에 “AI로 만든 이미지” 표시');
  await page.waitForLoadState('networkidle');
  await look('make-pasted');
});

test('유료 길: 금액을 확인해야 나가고, 만든 것은 후보로만 들어간다. 여러 장면은 합친 금액을 본다', async () => {
  await tab(3);
  await shown('Gemini 유료 키를 넣으면 쓸 수 있습니다');
  assert.equal((await app.call('PUT', '/settings/keys', {name: 'gemini_paid', key: KEYS.gemini_paid})).status, 200);
  await tab(3);
  fake.got.length = 0;
  const old = (await data()).scenes.scenes[2].pick;
  await button(/이미지 만들기, 약/).click();
  await page.getByRole('dialog', {name: '사용할 금액을 확인해 주세요'}).waitFor();
  expectStatus(402);
  await look('make-pay');
  await button('취소').click();
  assert.equal(fake.got.filter((g) => g.path.includes('/interactions')).length, 0, '취소하면 나가지 않는다');
  await button(/이미지 만들기, 약/).click();
  await button(/로 시작$/).click();
  await until('후보', (p) => p.media.media.some((m: any) => m.ai?.model && m.ai.scene === p.scenes.scenes[2].id));
  expectStatus(402);
  assert.equal((await data()).scenes.scenes[2].pick, old, '자동으로 바꾸지 않는다');
  await page.waitForLoadState('networkidle');
  await page.waitForTimeout(1500);
  await look('make-made');
  await page.goto(`${app.url}/p/${id}/scenes`);
  await button('AI로 만들기').click();
  await page.getByRole('dialog', {name: '여러 장면을 AI로 만들기'}).waitFor();
  for (const n of [4, 5]) await page.getByRole('checkbox', {name: `${n}번 장면`, exact: true}).check();
  await shown(/예상 비용 약/);
  await look('make-many');
  await page.keyboard.press('Escape');
});

test('다듬는 사이에 고친 글은 덮지 않고 다듬은 글을 따로 보인다. 누른 종류의 글만 바뀐다', async () => {
  await tab(4);
  const order = page.getByLabel('AI 이미지 주문 글'), polish = async (during: () => Promise<void>) => {
    let go = () => {};
    const gate = new Promise<void>((ok) => { go = ok; });
    await page.route('**/scenes/*/order', async (route) => { await gate; await route.continue(); });
    await button('AI로 다듬기').click();
    await during();
    go();
    await page.waitForResponse((res) => res.url().endsWith('/order'));
    await page.unroute('**/scenes/*/order');
  }, saved = async () => (await data()).scenes.scenes[3].order;
  await polish(async () => { await order.fill('기다리며 고친 글'); });
  await shown('다듬은 글이 왔습니다');
  await look('make-held');
  assert.deepEqual([await order.inputValue(), (await saved()).image.text, (await saved()).clip], ['기다리며 고친 글', '기다리며 고친 글', null]);
  await button('다듬은 글 사용').click();
  await until('다듬은 글', (p) => p.scenes.scenes[3].order.image.text !== '기다리며 고친 글');
  assert.equal((await saved()).clip, null, '이미지에서 누르면 영상 클립의 글은 그대로다');
  // 기다리는 사이에 요청이 바뀌면 다듬은 글이 옛 요청의 것임을 알린다
  await button('자동 주문 글로 되돌리기').click();
  await until('되돌리기', (p) => p.scenes.scenes[3].order.image === null);
  await polish(async () => { await page.getByLabel('이 장면에서 더 원하는 것').fill('노을'); await until('요청', (p) => p.scenes.scenes[3].order.wish === '노을'); });
  await shown('글을 고친 뒤에 장면이나 분위기가 바뀌었습니다');
});

test('없어진 장면에서 만든 것과 시킨 작업이 보이고, 기다리는 작업은 알리고 닫는다', async () => {
  const row = {model: 'gemini-omni-1.2-flash', prompt: '글', media: null, hidden: false, at: new Date().toISOString(), kind: 'clip', seconds: 4, state: 'working', remote: 'clip-none', error: null};
  fs.writeFileSync(r.file(id, 'makes'), JSON.stringify({v: 1, makes: [...JSON.parse(fs.readFileSync(r.file(id, 'makes'), 'utf8')).makes, {...row, id: 'k900', scene: '05z'}]}));
  let was = '';
  r.change(id, 'media', (d) => { const m = d.media.findLast((x: any) => x.ai?.model); was = m.ai.scene; m.ai.scene = '05z'; });
  await tab(5);
  await shown('지금은 없는 장면에서 요청한 영상 클립이 있습니다');
  await shown('지금은 없는 장면에서 만든 것');
  await look('make-gone');
  await button('받지 않고 닫기').click();
  const dialog = page.getByRole('dialog', {name: '받지 않고 닫을까요?'});
  await dialog.getByText(/요금이 나갔을 수 있습니다/).waitFor();
  await look('make-close');
  await dialog.getByRole('button', {name: '받지 않고 닫기'}).click();
  await until('닫기', (p) => !p.makes.some((m: any) => m.id === 'k900'));
  await dialog.waitFor({state: 'detached'});
  r.change(id, 'media', (d) => { d.media.find((x: any) => x.ai?.scene === '05z').ai.scene = was; });
});

test('완성 화면은 AI 장면의 번호와 유튜브의 AI 사용 안내를 보여 준다', async () => {
  const p = await data(), folder = path.dirname(r.file(id, 'scenes'));
  fs.mkdirSync(path.join(folder, 'render'), {recursive: true});
  fs.copyFileSync(path.join(SAMPLE, 'clip-launch.mp4'), path.join(folder, 'render/film.mp4'));
  fs.writeFileSync(path.join(folder, 'render/film.json'), JSON.stringify({v: 1, from: p.view.film.from, seconds: p.view.total, frames: Math.round(p.view.total * 30), size: 1000, made: new Date().toISOString(), way: 'web', why: null, took: 12, problems: [], measured: {}, credits: p.credits, parts: []}));
  await page.goto(`${app.url}/p/${id}/done`);
  await shown('유튜브에 올릴 때 AI 사용을 표시해 주세요');
  await shown(/AI로 만든 것이 2번 장면에 있습니다/);
  await look('done-ai');
});

test('요청을 바꾸면 전과 후를 보고 고른 장면만 바꾼다', async () => {
  await page.goto(`${app.url}/p/${id}/ask`);
  await page.getByLabel('영상 전체 요청').fill('옛날 사진 위주로');
  await button('검색 내용 확인').click();
  await button('바뀔 장면 보기').click();
  await shown(/개 장면의 찾을 내용이 달라집니다/);
  await button(/^선택한 \d+개 새 자료 찾기$/).waitFor();
  await look('compare-before');
  // 일부만 비교하고 멈춘 모습. 남은 장면을 이어서 해야 다음으로 간다
  const {rows} = (await data()).trials;
  r.change(id, 'trials', (d) => { d.scenes = d.scenes.slice(0, 2); });
  await page.reload();
  await shown(`아직 비교하지 않은 장면이 ${rows.length - 2}개 있습니다`);
  assert.equal(await button(/새 자료 찾기$/).count(), 0);
  await look('compare-left');
  await button('이어서 하기').click();
  await until('이어서 하기', (p) => p.job.state === 'done' && p.trials.left === 0 && p.trials.rows.length === rows.length);
  await button(/^선택한 \d+개 새 자료 찾기$/).waitFor();
  // 직접 고른 2번은 빠져 있다
  assert.ok(!(await page.getByRole('checkbox', {name: '2번 장면', exact: true}).isChecked()));
  await button(/^선택한 \d+개 새 자료 찾기$/).click();
  await until('찾기', (p) => p.job.state === 'done' && p.trials.rows.some((x: any) => x.found));
  await button(/^선택한 \d+개 장면에 적용$/).waitFor();
  await page.waitForLoadState('networkidle');
  await look('compare-after');
  const was = (await data()).scenes.scenes.map((s: any) => s.pick), box = page.getByRole('checkbox', {name: /^\d+번 장면$/, checked: true}), first = Number(/\d+/.exec((await box.first().getAttribute('aria-label'))!)![0]) - 1;
  await box.first().uncheck();
  await button(/^선택한 \d+개 장면에 적용$/).click();
  await until('적용', (p) => p.trials.undo > 0);
  const now = (await data()).scenes.scenes.map((s: any) => s.pick);
  assert.equal(now[first], was[first], '체크를 뺀 장면은 그대로다');
  assert.equal(now[1], was[1]);
  assert.notDeepEqual(now, was);
  await button('한 번에 되돌리기').waitFor();
  await page.waitForLoadState('networkidle');
  await look('compare-applied');
  await button('한 번에 되돌리기').click();
  await until('되돌리기', (p) => p.trials.undo === 0);
  assert.deepEqual((await data()).scenes.scenes.map((s: any) => s.pick), was);
});

test('이전 대본의 요청은 목록에 있고, 장면을 골라 다시 붙인다', async () => {
  r.change(id, 'asks', (d) => { d.old = [{id: 'o1', scope: 'phrase', raw: '존 영이 주머니에 샌드위치를 넣는 모습', exclude: '요즘 사진', must: false, place: '주머니에서 샌드위치가 나왔습니다.'}]; });
  await page.goto(`${app.url}/p/${id}/ask`);
  const old = page.getByRole('region', {name: '이전 대본의 요청'});
  await old.scrollIntoViewIfNeeded();
  await look('ask-old');
  await old.getByRole('combobox').selectOption({index: 3});
  await until('다시 붙이기', (p) => p.asks.old.length === 0 && p.asks.asks.some((a: any) => a.raw.startsWith('존 영이 주머니에')));
});

test('숫자 화면: 전에 만든 모양은 그대로고, 새 모양은 실제 사진 위에 비교할 숫자를 함께 놓는다', async () => {
  const film = await filmPage(r.dir, {files: path.join(import.meta.dirname, '../docs/design/media'), big: true});
  try {
    const drawn = {credit: 'NASA', label: '제미니 3호가 난 시간', value: '4시간 52분'}, back = {src: '/files/s65-18733.jpg', width: 1200, height: 900};
    const wide = {credit: 'NASA', label: '발사 때 우주선의 무게', value: '3,237kg', versus: {label: '머큐리 우주선', value: '1,355kg'}};
    const assets: Record<string, Asset> = {old: {kind: 'number', ...drawn}, fresh: {kind: 'number', ...wide, back}, plain: {kind: 'number', ...wide}};
    for (const orientation of ['landscape', 'portrait'] as const) for (const [name, asset] of Object.entries(assets)) {
      const text = '앞선 우주선보다 두 배 넘게 무거웠습니다.', {lines, total} = timesOf([{id: '00', text, seconds: 4, gap: 0}]);
      const timeline = buildTimeline(lines, total, [{id: '00a', line_id: '00', text, pick: name, look: null, motion: 'in', transition: {kind: 'cut', seconds: 0.5}, shift: 0, start: 0, focus: null, insert: null, caption: {text: null, split: null, breaks: [null, null]}}]);
      await film.open({channel: channelOf(FIRST_LOOK, orientation), orientation, timeline, assets, maps: {}, narration: [], logo: null, back: null});
      const texts = (await film.draw(90)).map((t) => t.text).join('\n');
      assert.ok(texts.includes(asset.kind === 'number' ? asset.value : ''));
      assert.equal(texts.includes('머큐리'), name !== 'old');
      assert.equal(await film.page.locator('img[src*="s65-18733"]').count(), name === 'fresh' ? 1 : 0);
      if (shots) { await film.page.waitForTimeout(400); await film.page.screenshot({path: path.join(shots, `number-${name}-${orientation}.png`), clip: {x: 0, y: 0, width: orientation === 'landscape' ? 1920 : 1080, height: orientation === 'landscape' ? 1080 : 1920}}); }
    }
  } finally { await film.close(); }
});
