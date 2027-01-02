import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import {after, before, test} from 'node:test';
import type {Page} from 'playwright-core';
import {open} from './browser.ts';
import {ready, type Ready} from './ready.ts';
import {removeFolder} from './start-app.ts';

/** 장면 편집, 전체 미리보기, 영상 만들기와 완성의 화면. claude와 웹은 가짜이고 음성은 일정한 소리다 */
let r: Ready, {ok, get, change, make} = {} as Ready, screen: Awaited<ReturnType<typeof open>>, page: Page, id = '';
const button = (name: string | RegExp) => screen.button(name), look = (name: string) => screen.look(name), tab = (name: string) => page.getByRole('tab', {name}), data = () => get(id);
const to = (where: string, p = id) => page.goto(`${r.app.url}/p/${p}/${where}`), pressed = (name: string) => page.getByRole('button', {name, pressed: true}).waitFor();
const until = async (what: string, yes: (p: any) => boolean) => { for (let i = 0; i < 1500; i++) { if (yes(await data())) return; await page.waitForTimeout(40); } assert.fail(what); };
const scene = async (n: number) => (await data()).scenes.scenes[n]!, heading = (n: number) => page.locator('section b', {hasText: new RegExp(`^${n}번 장면$`)}).first().waitFor();
const drawn = () => page.waitForLoadState('networkidle');
const head = () => page.getByRole('slider', {name: '재생 위치'}), now = async () => Number(await head().getAttribute('aria-valuenow'));
/** 타임라인의 눈금 줄을 비율로 끈다 */
const slide = async (from: number, to: number) => { const {x, y, width} = (await head().locator('xpath=..').boundingBox())!; await page.mouse.move(x + width * from, y + 9); await page.mouse.down(); await page.mouse.move(x + width * to, y + 9, {steps: 8}); await page.mouse.up(); };

before(async () => {
  r = await ready(24375, {lines: 4, find: true}); ({ok, get, change, make} = r);
  id = await make();
  // 확인할 장면 둘: 사진이 분명하지 않은 것과 검토 AI가 지적한 것
  change(id, 'scenes', (d) => { for (const s of d.scenes) Object.assign(s, {sure: true, kept: null}); Object.assign(d.scenes[1], {sure: false, reason: '주머니가 잘 보이지 않습니다'}); Object.assign(d.scenes[3], {sure: false, reason: '사람이 작게 보입니다'}); });
  screen = await open(r.app.url);
  page = screen.page;
});
after(async () => { await screen?.browser.close(); await r?.app.kill(); if (r) removeFolder(r.dir); });

test('남은 확인을 한곳에 보이고, 확인할 장면은 색이 아닌 표시로도 알 수 있다. 알림은 타임라인을 가리지 않는다', async () => {
  await to('scenes');
  const rest = page.getByRole('region', {name: '완성까지 남은 확인'}), cell = page.locator('footer button[aria-label^="2번 장면"]');
  await rest.waitFor();
  assert.match(await rest.innerText(), /장면 2개[\s\S]*전체 미리보기/);
  assert.match((await cell.getAttribute('aria-label'))!, /확인 필요/);
  assert.equal(await cell.locator('i svg').count() > 0, true);
  assert.equal(await page.locator('footer button[aria-label*="확인 필요"]').count(), 2);
  await drawn();
  await look('remaining');
  await page.getByLabel('미리보기 크기').fill('80');
  await look('remaining-tiny');
  await rest.getByRole('button', {name: '장면 2개'}).click();
  await heading(2);
  assert.match(await page.title(), /^장면별 자료, .+, 영상 작업실$/);
  // 편집과 미리보기에서 알림이 뜨는 자리
  const clear = async (name: string) => { const box = (await page.locator('[popover]:popover-open').boundingBox())!, strip = (await page.locator('footer').boundingBox())!; assert.ok(box.y + box.height <= strip.y, `${name}: 알림 ${box.y + box.height}, 타임라인 ${strip.y}`); assert.ok(strip.y - box.y - box.height < 30, name); };
  // 떠날 때 보내는 저장은 막히지 않아 글이 바뀐다. 사본으로 본다
  const copy = await make();
  await page.route('**/api/**', (route) => (route.request().method() === 'GET' ? route.continue() : route.fulfill({status: 500, json: {error: {code: 'broken', message: '시험용 실패', next: '다시 시도해 주세요.'}}})));
  for (const [width, height] of [[1440, 900], [1280, 720]] as const) {
    await page.setViewportSize({width, height});
    await to('edit', copy);
    await page.getByRole('navigation', {name: '편집 메뉴'}).getByRole('button', {name: '화면'}).click();
    await page.getByLabel('움직임 세기').fill(String(width / 40));
    await page.getByText(/시험용 실패/).first().waitFor();
    await clear(`편집 ${width}`);
    await screen.shot('toast-edit', width);
  }
  for (const [width, height] of [[1440, 900], [1280, 720]] as const) {
    await page.setViewportSize({width, height});
    await to('script', copy);
    await page.getByRole('textbox', {name: '1번 문장', exact: true}).fill(`고친 첫 문장 ${width}입니다.`);
    await page.keyboard.press('Tab');
    await page.getByText(/시험용 실패/).first().waitFor();
    await clear(`대본 ${width}`);
    await screen.shot('toast-script', width);
  }
  await page.unroute('**/api/**');
  screen.wrong.length = 0; // 일부러 실패시킨 응답은 브라우저가 콘솔에 적는다
  await page.setViewportSize({width: 1440, height: 900});
  await page.goto('about:blank');
});

test('단축키만으로 끝까지: 확인할 장면을 넘기고, 후보를 바꾸고, 미리보기에서 표시하고 마친다', async () => {
  await to('scenes');
  await button(/^확인할 장면 2개 보기/).waitFor();
  await drawn();
  await look('scenes-wall');
  // 버튼은 Tab으로 옮겨 가 Enter로 누른다
  await button(/^확인할 장면 2개 보기/).focus();
  await page.keyboard.press('Enter');
  await heading(2);
  await drawn();
  await look('scenes-edit');
  const first = (await scene(1)).pick;
  await page.keyboard.press('2');
  await until('두 번째 후보', (p) => p.scenes.scenes[1].pick !== first && p.scenes.scenes[1].pick_by === 'user');
  await page.keyboard.press('Control+z');
  await until('되돌리기', (p) => p.scenes.scenes[1].pick === first && p.scenes.scenes[1].pick_by === 'ai');
  await page.keyboard.press('Control+y');
  await until('다시 실행', (p) => p.scenes.scenes[1].pick !== first);
  await page.keyboard.press('Control+z');
  await until('되돌리기', (p) => p.scenes.scenes[1].pick === first);
  await page.keyboard.press('ArrowRight');
  await heading(3);
  await page.keyboard.press('ArrowLeft');
  await heading(2);
  await page.keyboard.press('Enter');
  await heading(4);
  await page.keyboard.press('Enter');
  await until('모두 확인', (p) => p.view.board.every((b: any) => b.why === null));
  await page.getByText('모두 확인했습니다', {exact: true}).waitFor();
  await button('편집으로').first().focus();
  await page.keyboard.press('Enter');
  await heading(4);
  await drawn();
  await look('look-caption');
  await button('전체 미리보기').first().focus();
  await page.keyboard.press('Enter');
  await heading(1);
  await button('일시 정지').waitFor();
  await page.keyboard.press('Space');
  await button('재생').waitFor();
  await page.keyboard.press('ArrowRight');
  await heading(2);
  await page.keyboard.press('x');
  await button(/^수정하기로 표시함/).waitFor();
  await look('scenes-play');
  assert.equal((await data()).view.board[1].why, '미리보기에서 수정하기로 표시했습니다');
  await page.keyboard.press('x');
  await until('표시 취소', (p) => p.view.board[1].why === null);
  await button('미리보기 완료').focus();
  await page.keyboard.press('Enter');
  await until('미리보기 완료', (p) => p.view.watched);
  await button('영상 만들기').waitFor();
  await page.keyboard.press('Escape');
  await button('단축키').click();
  await page.getByRole('dialog', {name: '단축키'}).waitFor();
  await look('scenes-keys');
  await page.keyboard.press('Escape');
});

test('자료: 보일 자리, 잠깐 넣기, 검색, 내 파일, 이어 쓰기', async () => {
  await to('material');
  await heading(1);
  const focus = page.getByRole('slider', {name: '화면에 보일 자리'}), old = (await scene(0)).focus;
  await focus.click({position: {x: 10, y: 10}});
  await until('누른 자리', (p) => p.scenes.scenes[0].focus[0] < 0.15);
  await focus.press('ArrowRight');
  await focus.press('ArrowRight');
  await until('방향키', (p) => p.scenes.scenes[0].focus[0] > 0.05 && String(p.scenes.scenes[0].focus) !== String(old));
  await button('잠깐 넣기').first().click();
  await page.getByText(/자료를 넣었습니다$/).waitFor();
  await look('edit-insert');
  const inner = page.getByRole('slider', {name: /잠깐 넣은 화면이 나오는 때/}), at = (await scene(0)).insert.at;
  await inner.press('ArrowRight');
  await until('나오는 때', (p) => Math.abs(p.scenes.scenes[0].insert.at - at - 0.1) < 0.02);
  await button('빼기').click();
  await until('빼기', (p) => p.scenes.scenes[0].insert === null);
  await button('검색').click();
  await page.getByLabel('검색할 내용').fill('John Young portrait');
  await page.getByLabel('검색할 내용').press('Enter');
  await page.getByRole('heading', {name: /^위키미디어 \d+개$/}).waitFor();
  await drawn();
  await look('edit-search');
  await button('내 파일').click();
  await page.locator('input[type=file]').setInputFiles(path.join(import.meta.dirname, '../samples/space-sandwich/assets/s65-20428.jpg'));
  await page.getByPlaceholder('예: 직접 촬영').fill('직접 촬영');
  assert.ok(await button('이 장면에 사용').isDisabled(), '허락을 확인해야 쓸 수 있다');
  await page.getByText('직접 만들었거나 사용 허락을 받은 자료입니다').click();
  await look('edit-file');
  await button('이 장면에 사용').click();
  await until('내 파일', (p) => p.media.media.find((m: any) => m.id === p.scenes.scenes[0].pick)?.source === 'mine');
  assert.ok((await data()).credits.some((c: any) => c.source === 'mine' && c.by === '직접 촬영'));
  await button('처음 자료로 되돌리기').click();
  await until('처음 자료', (p) => p.scenes.scenes[0].pick === p.scenes.scenes[0].first_pick);
  await button('후보').click();
  await button('뒤 장면 자료 이어 쓰기').click();
  await until('이어 쓰기', (p) => p.view.board[1].continues);
  await button('되돌리기 Ctrl+Z').click();
  await until('되돌리기', (p) => !p.view.board[1].continues);
});

/* ───────── 편집 ───────── */

const menu = (name: string) => page.getByRole('navigation', {name: '편집 메뉴'}).getByRole('button', {name: new RegExp(`^${name}`)}).click(), group = (name: string) => page.getByRole('group', {name, exact: true}), choose = (where: string, name: string) => group(where).getByRole('button', {name, exact: true}).click();
const scope = (name: '영상 전체' | '이 장면만') => group('적용할 범위').getByRole('button', {name: new RegExp(`^${name}`)}), side = 'landscape', placeOf = (p: any) => p.edit.look.caption.place[side];
/** 미리보기에 그려진 자막 */
const caption = () => page.locator('[aria-label=미리보기] [data-text=caption]').first(), styleOf = (name: string) => caption().evaluate((e, n) => getComputedStyle(e).getPropertyValue(n), name), handle = () => page.getByRole('slider', {name: '자막 위치'});
const undo = async (what: string, yes: (p: any) => boolean) => { await button('되돌리기 Ctrl+Z').click(); await until(what, yes); };
const dragBy = async (dx: number, dy: number, alt = false) => { const b = (await handle().boundingBox())!, x = b.x + b.width / 2, y = b.y + b.height / 2; await page.mouse.move(x, y); await page.mouse.down(); if (alt) await page.keyboard.down('Alt'); await page.mouse.move(x + dx, y + dy, {steps: 8}); await page.mouse.up(); if (alt) await page.keyboard.up('Alt'); };

test('편집, 화면 메뉴: 영상 전체와 이 장면만. 경계와 간격을 바꿔도 음성은 그대로다', async () => {
  const {total, lines} = (await data()).view;
  await to('edit');
  await heading(1);
  await drawn();
  await menu('화면');
  await choose('화면 움직임', '이동');
  await until('전체 움직임', (p) => p.edit.look.move === 'pan' && p.scenes.scenes.every((s: any) => s.motion === null));
  await choose('구간이 바뀔 때의 전환', '디졸브');
  await until('구간 전환', (p) => p.edit.look.transition.section.kind === 'dis');
  await page.getByLabel('색감').selectOption('mono');
  await until('색감', (p) => p.edit.look.tone === 'mono');
  await page.getByLabel('움직임 세기').fill('150');
  await until('세기', (p) => p.edit.look.power === 1.5);
  await look('look-view');
  // 이 장면만. 둘째 장면으로 가서 바꾸면 나머지는 그대로다
  await button('다음 장면 →').click();
  await heading(2);
  await scope('이 장면만').click();
  await page.getByText('영상 전체 값을 따름').first().waitFor();
  await choose('화면 움직임', '축소');
  await choose('전환', '디졸브');
  await until('이 장면의 전환', (p) => p.scenes.scenes[1].motion === 'out' && p.scenes.scenes[1].transition?.kind === 'dis' && p.edit.look.move === 'pan');
  await look('look-view-one');
  const edge = page.getByRole('slider', {name: '1번과 2번 장면의 경계'}), box = (await edge.boundingBox())!;
  await page.mouse.move(box.x + 8, box.y + 30);
  await page.mouse.down();
  await page.keyboard.down('Alt');
  await page.mouse.move(box.x + 30, box.y + 30, {steps: 4});
  await page.keyboard.up('Alt');
  await page.mouse.up();
  await until('끌기', (p) => p.scenes.scenes[1].shift > 0);
  // 저장이 돌아오기 전에 또 누르면 같은 자리에서 다시 계산한다. 사람이 누르는 간격을 둔다
  for (let i = 0; i < 14; i++) { await edge.press('Alt+ArrowLeft'); await page.waitForTimeout(100); }
  await until('방향키', (p) => p.scenes.scenes[1].shift < 0);
  await page.waitForTimeout(300);
  const now = await data();
  assert.ok(now.scenes.scenes[1].shift >= -0.5 && now.view.board.every((b: any) => b.seconds >= 1), JSON.stringify(now.view.board.map((b: any) => b.seconds)));
  assert.deepEqual([now.view.total, now.view.lines], [total, lines]);
  await button('대사에 맞추기').click();
  await until('맞추기', (p) => p.scenes.scenes.every((s: any) => s.shift === 0));
  await choose('대사 뒤 간격', '길게');
  await until('간격', (p) => p.view.total > total);
  await undo('간격 되돌리기', (p) => p.view.total === total);
  // 전체를 바꿔도 따로 정한 장면은 남고, 몇 개인지 알린다. 함께 바꾸면 전체를 따른다
  await scope('영상 전체').click();
  await page.getByText(/따로 정한 장면 1개는 바뀌지 않습니다/).first().waitFor();
  await choose('화면 움직임', '확대');
  await until('예외', (p) => p.edit.look.move === 'in' && p.scenes.scenes[1].motion === 'out');
  await look('look-own');
  await button('따로 정한 장면도 움직임을 함께 바꾸기').click();
  await until('함께', (p) => p.scenes.scenes[1].motion === null);
  await undo('함께 되돌리기', (p) => p.scenes.scenes[1].motion === 'out');
  await button('따로 정한 장면도 움직임을 함께 바꾸기').click();
  await button('따로 정한 장면도 전환을 함께 바꾸기').click();
  await until('모두 전체', (p) => p.scenes.scenes.every((s: any) => s.motion === null && s.transition === null));
});

test('편집, 자막 메뉴: 대 보기, 끌기, 방향키, 배경, 내 이미지', async () => {
  await to('edit');
  await heading(1);
  await drawn();
  const start = placeOf(await data()), top = await handle().evaluate((e) => e.getBoundingClientRect().top);
  // 올리기만 하면 보이고 저장하지 않는다
  await group('자막 위치').getByRole('button', {name: '가운데 위', exact: true}).or(group('자막 위치').getByRole('button').nth(1)).first().hover();
  await page.waitForFunction((y) => document.querySelector('[role=slider][aria-label="자막 위치"]')!.getBoundingClientRect().top < y - 100, top);
  assert.deepEqual(placeOf(await data()), start);
  await page.mouse.move(5, 5);
  await page.waitForFunction((y) => Math.abs(document.querySelector('[role=slider][aria-label="자막 위치"]')!.getBoundingClientRect().top - y) < 1, top);
  // 끌면 9곳에 붙고, Alt를 누르면 붙지 않는다
  await dragBy(4, -14, true);
  await until('조금 끌기', (p) => placeOf(p).y < start.y && placeOf(p).y > 0.85);
  await dragBy(0, 9);
  await until('붙기', (p) => placeOf(p).x === start.x && placeOf(p).y === start.y);
  await handle().press('ArrowUp');
  await handle().press('Shift+ArrowUp');
  await until('방향키', (p) => placeOf(p).y < start.y - 0.05);
  await undo('방향키 되돌리기', (p) => placeOf(p).y === start.y);
  // 세로는 따로 저장한다
  await choose('화면 방향', '세로');
  await group('자막 위치').getByRole('button').nth(4).click();
  await until('세로만', (p) => p.edit.look.caption.place.portrait.y === 0.5 && placeOf(p).y === start.y);
  await look('look-caption-tall');
  await undo('세로 되돌리기', (p) => p.edit.look.caption.place.portrait.y !== 0.5);
  await choose('화면 방향', '가로');
  // 배경
  await choose('자막 배경', '상자');
  await until('상자', (p) => p.edit.look.caption.back.kind === 'box');
  await page.locator('[aria-label=미리보기] [data-back]').waitFor();
  await page.getByLabel('모서리').fill('20');
  await page.getByLabel('크기', {exact: true}).fill('120');
  await until('크기', (p) => p.edit.look.caption.size === 1.2 && p.edit.look.caption.back.round === 20);
  assert.equal(await styleOf('font-size'), `${Math.round(62 * 1.2 * 10) / 10}px`);
  await group('글자색').getByRole('button').nth(1).click();
  await page.getByLabel('글꼴').selectOption('batang');
  await until('글꼴', (p) => p.edit.look.caption.font === 'batang' && p.edit.look.caption.color !== '#FFFFFF');
  await page.waitForFunction(() => getComputedStyle(document.querySelector('[aria-label=미리보기] [data-text=caption]') ?? document.body).fontFamily.includes('Gowun Batang'));
  await look('look-back');
  // 어두운 상자에 검은 글자: 막지 않고 알린다. 흰 글자로 바꾸면 알림이 없어진다
  const hard = page.getByText('글자색과 배경색의 밝기가 비슷해 읽기 어렵습니다');
  await hard.waitFor();
  await look('look-hard');
  await group('글자색').getByRole('button').first().click();
  await until('흰 글자', (p) => p.edit.look.caption.color === '#FFFFFF');
  await hard.waitFor({state: 'detached'});
  // 내 이미지는 넣기 전에는 저장하지 않는다
  await choose('자막 배경', '내 이미지');
  await page.getByText(/이미지를 넣기 전에는/).waitFor();
  assert.equal((await data()).edit.look.caption.back.kind, 'box');
  await page.getByLabel('내 이미지 넣기').last().setInputFiles(path.join(import.meta.dirname, '../src/web/mark.svg'));
  await page.getByRole('alert').filter({hasText: /PNG나 JPG/}).first().waitFor();
  screen.wrong.splice(0, screen.wrong.length, ...screen.wrong.filter((w) => !/ 4\d\d /.test(w)));
  await page.getByLabel('내 이미지 넣기').last().setInputFiles(path.join(import.meta.dirname, '../docs/design/media/s65-10971.jpg'));
  await until('이미지', (p) => p.edit.look.caption.back.kind === 'image' && p.edit.look.caption.back.file !== null);
  await page.getByAltText('지금 쓰는 배경 이미지').waitFor();
  await look('look-image');
  await undo('이미지 되돌리기', (p) => p.edit.look.caption.back.kind === 'box');
});

test('편집, 이 장면만: 따로 정한 장면의 자막을 끌면 그 장면만 바뀐다. 글, 나누기, 강조, 숨기기, 겹침 안내', async () => {
  await to('edit');
  await heading(1);
  await button('다음 장면 →').click();
  await heading(2);
  await scope('이 장면만').click();
  await group('자막 위치').getByRole('button').nth(0).click();
  await until('이 장면', (p) => p.scenes.scenes[1].look?.place.landscape?.x === 0);
  await look('look-one');
  await scope('영상 전체').click();
  await page.getByText(/지금 보는 2번도 따로 정한 장면입니다/).waitFor();
  const whole = placeOf(await data());
  await dragBy(150, 60, true);
  await until('끈 장면만', (p) => p.scenes.scenes[1].look.place.landscape.x > 0.05);
  assert.deepEqual(placeOf(await data()), whole);
  assert.equal(await scope('이 장면만').getAttribute('aria-pressed'), 'true');
  const word = page.getByText('강조할 낱말').locator('xpath=ancestor::section').getByRole('button').first(), name = await word.innerText();
  await word.click();
  await until('강조', (p) => p.scenes.scenes[1].look.marks[0] === name);
  await page.getByText('나누기와 줄 바꾸기').click();
  await button(/뒤에서 줄 바꾸기$/).first().click();
  await until('줄', (p) => p.scenes.scenes[1].caption.breaks[0] > 0);
  await choose('나누는 방법', '자막 나누기');
  await button(/뒤에서 자막 나누기$/).nth(1).click();
  await until('나누기', (p) => p.scenes.scenes[1].caption.split > 0);
  await look('look-cuts');
  await button('대사대로').click();
  await until('대사대로', (p) => p.scenes.scenes[1].caption.split === null);
  const said = (await scene(1)).text;
  await page.getByLabel('자막 글').fill('자막만 바꾼 글');
  await until('자막만', (p) => p.scenes.scenes[1].caption.text === '자막만 바꾼 글');
  assert.equal((await scene(1)).text, said);
  await page.getByText(/^음성은 “/).waitFor();
  await page.getByText('자막 숨기기').click();
  await until('숨기기', (p) => p.scenes.scenes[1].look.hidden);
  await caption().waitFor({state: 'detached'});
  await undo('숨기기 되돌리기', (p) => !p.scenes.scenes[1].look.hidden);
  // 가장 위로 끌면 출처와 겹친다. 겹치는 장면만 옮긴다
  await scope('영상 전체').click();
  await button('이전 장면 ←').click();
  await heading(1);
  await group('자막 위치').getByRole('button').nth(2).click();
  await until('오른쪽 위', (p) => placeOf(p).x === 1);
  assert.equal(await page.getByText(/다른 글자와 겹치는 장면/).count(), 0, '위 줄은 로고와 출처 아래다');
  await dragBy(0, -60, true);
  await until('끝까지 위로', (p) => placeOf(p).y < 0.05);
  await page.getByText(/다른 글자와 겹치는 장면 \d+개/).waitFor();
  await look('look-hits');
  const at = placeOf(await data()), own = (await data()).scenes.scenes.filter((s: any) => s.look?.place.landscape).length;
  await button('그 장면만 비켜 놓기').click();
  await until('비켜 놓기', (p) => p.scenes.scenes.filter((s: any) => s.look?.place.landscape).length > own);
  assert.deepEqual(placeOf(await data()), at);
  await page.getByText(/다른 글자와 겹치는 장면/).waitFor({state: 'detached'});
  await undo('비켜 놓기 되돌리기', (p) => p.scenes.scenes.filter((s: any) => s.look?.place.landscape).length === own);
});

test('편집, 템플릿: 바꾸기 전에 보고, 저장하고, 덮어쓰고, 누르고 있으면 템플릿 모양이 보인다', async () => {
  await to('edit');
  await heading(1);
  await menu('템플릿');
  const card = (name: string) => page.getByRole('radio', {name: new RegExp(name)});
  await menu('자막');
  await page.getByLabel('크기', {exact: true}).fill('110');
  await until('크기', (p) => p.edit.look.caption.size === 1.1);
  await menu('템플릿');
  const was = (await data()).edit, size = await styleOf('font-size');
  await button('누르고 있으면 템플릿 모양').hover();
  await page.mouse.down();
  await page.waitForFunction((s) => getComputedStyle(document.querySelector('[aria-label=미리보기] [data-text=caption]') ?? document.body).fontSize !== s, size);
  await page.mouse.up();
  await page.waitForFunction((s) => getComputedStyle(document.querySelector('[aria-label=미리보기] [data-text=caption]') ?? document.body).fontSize === s, size);
  await card('사건 기록').click();
  await page.getByText(/^“사건 기록” 비교 중$/).waitFor();
  assert.deepEqual((await data()).edit, was, '고르기만 하면 저장하지 않는다');
  await drawn();
  await look('look-template');
  await button(/^\d+개 장면에 적용$/).click();
  await until('적용', (p) => p.edit.template?.id === 'case' && p.edit.look.tone === 'mono');
  await undo('템플릿 되돌리기', (p) => JSON.stringify(p.edit) === JSON.stringify(was));
  await button('새 템플릿으로 저장').click();
  await page.getByLabel('이름').fill('우리 채널');
  await look('look-save');
  await page.getByRole('dialog').getByRole('button', {name: '저장', exact: true}).click();
  await until('저장', (p) => p.edit.template?.name === '우리 채널');
  await page.getByText('없음. 템플릿 값을 그대로 쓰고 있습니다').waitFor();
  await menu('자막');
  await page.getByLabel('크기', {exact: true}).fill('90');
  await until('크기', (p) => p.edit.look.caption.size === 0.9);
  await menu('템플릿');
  await page.getByText('자막 크기', {exact: true}).waitFor();
  await button('템플릿 값으로 되돌리기').click();
  await until('템플릿 값', (p) => p.edit.look.caption.size === was.look.caption.size);
  await undo('다시 90', (p) => p.edit.look.caption.size === 0.9);
  await button('“우리 채널”에 덮어쓰기').click();
  await until('덮어쓰기', (p) => p.edit.base.caption.size === 0.9);
});

test('편집, AI 요청: 전후를 보고 고른 장면에 적용하고 한 번에 되돌린다. 할 수 없으면 까닭을 보인다', async () => {
  await to('edit');
  await heading(1);
  await menu('AI 요청');
  const was = await data(), ask = async (text: string) => { await page.getByLabel('편집 요청').fill(text); await button('바뀔 장면 보기').click(); };
  await ask('자막을 위로 올려 줘');
  await page.getByText(/^\d+개 장면이 달라집니다$/).waitFor();
  await drawn();
  assert.deepEqual([(await data()).edit, (await data()).scenes], [was.edit, was.scenes], '보기만 하면 저장하지 않는다');
  assert.ok(await page.getByText('직접 정한 장면', {exact: true}).count() > 0);
  await look('look-ask');
  const first = page.getByRole('checkbox', {name: '1번 장면에 적용'});
  if (await first.isEnabled()) await first.uncheck();
  const apply = button(/^(선택한 )?\d+개 장면에 적용$/), count = Number(/\d+/.exec(await apply.innerText())![0]);
  await apply.click();
  await until('적용', (p) => placeOf(p).x === 0.5 && placeOf(p).y < 0.2);
  await page.getByText(`“자막을 위로 올려 줘” ${count}개 장면`).waitFor();
  assert.deepEqual((await scene(1)).look, was.scenes.scenes[1].look, '직접 정한 장면은 그대로다');
  await button('한 번에 되돌리기').click();
  await until('되돌리기', (p) => JSON.stringify([p.edit.look, p.scenes.scenes]) === JSON.stringify([was.edit.look, was.scenes.scenes]));
  await ask('로고를 빙글빙글 돌려 줘');
  await page.getByText('바뀌는 장면이 없습니다').waitFor();
  await page.getByText(/^로고를 움직이는 기능은 없습니다/).waitFor();
  await look('look-ask-none');
  await button('미리보기로 돌아가기').click();
  await caption().waitFor();
});

/* 늦게 저장하는 것과 두 창 */

test('편집: 늦게 저장하는 것이 실패하면 저장하지 못했다고 알리고 값을 지켰다가, 다음 저장과 함께 보낸다', async () => {
  const {logo, caption: {back}} = (await data()).edit.look;
  await to('edit');
  await heading(1);
  await scope('영상 전체').click();
  await menu('화면');
  await choose('로고 종류', '텍스트');
  await page.route('**/edit', (r) => (r.request().method() === 'PATCH' ? r.abort() : r.continue()));
  await page.getByLabel('로고 텍스트').fill('지켜야 할 이름');
  await page.getByText('저장하지 못함').waitFor();
  assert.equal(await page.getByLabel('로고 텍스트').inputValue(), '지켜야 할 이름');
  await page.unroute('**/edit');
  await menu('자막');
  await choose('자막 배경', '반투명 띠');
  await until('실패한 것도 저장', (p) => p.edit.look.logo.text === '지켜야 할 이름' && p.edit.look.caption.back.kind === 'band');
  await page.getByText('자동 저장됨').waitFor();
  // 다음 시험이 같은 값에서 시작하지 않게 되돌려 둔다
  await ok('PATCH', `/projects/${id}/edit`, {look: {logo, caption: {back}}});
  screen.wrong.length = 0; // 일부러 끊은 요청
});

test('편집: 방향키나 글을 바꾸고 곧바로 다른 것을 바꾸거나 화면을 떠나도 모두 남는다', async () => {
  const back = async () => { await to('edit'); await heading(1); await scope('영상 전체').click(); await menu('자막'); };
  await back();
  await group('자막 위치').getByRole('button').nth(7).click();
  await until('아래 가운데', (p) => placeOf(p).x === 0.5 && placeOf(p).y === 1);
  // 방향키 직후 다른 값
  await handle().press('ArrowUp');
  await choose('자막 배경', '반투명 띠');
  await until('둘 다', (p) => p.edit.look.caption.back.kind === 'band' && placeOf(p).y < 1);
  await page.waitForTimeout(900);
  let p = await data();
  assert.ok(p.edit.look.caption.back.kind === 'band' && placeOf(p).y < 1, '늦게 저장한 것이 앞의 것을 덮지 않는다');
  await undo('배경만 되돌리기', (x) => x.edit.look.caption.back.kind !== 'band' && placeOf(x).y === placeOf(p).y);
  // 방향키 직후 단계를 옮기면
  await handle().press('ArrowUp');
  await page.getByRole('list', {name: '제작 단계'}).getByRole('button', {name: /대본/}).first().click();
  await until('떠나도 저장', (x) => placeOf(x).y < placeOf(p).y);
  // 방향키 직후 창을 닫으면
  await back();
  p = await data();
  await handle().press('ArrowUp');
  await page.goto('about:blank');
  await until('닫아도 저장', (x) => placeOf(x).y < placeOf(p).y);
  // 로고 이름을 쓰다가 창을 닫으면
  await back();
  await menu('화면');
  await choose('로고 종류', '텍스트');
  await page.getByLabel('로고 텍스트').pressSequentially('우리 채널 이름');
  await page.goto('about:blank');
  await until('로고 글', (x) => x.edit.look.logo.text === '우리 채널 이름');
  // 자막 글을 쓰다가 창을 닫으면
  await back();
  const said = (await scene(0)).caption;
  await scope('이 장면만').click();
  await page.getByLabel('자막 글').fill('쓰다가 닫은 자막');
  await page.goto('about:blank');
  await until('자막 글', (x) => x.scenes.scenes[0].caption.text === '쓰다가 닫은 자막');
  await ok('PATCH', `/projects/${id}/scenes`, [{id: (await scene(0)).id, caption: said}]);
  // 자료 단계의 보일 자리
  await to('material');
  await heading(1);
  const focus = page.getByRole('slider', {name: '화면에 보일 자리'}), old = String((await scene(0)).focus);
  await focus.press('ArrowRight');
  await page.goto('about:blank');
  await until('보일 자리', (x) => String(x.scenes.scenes[0].focus) !== old);
});

test('편집: 강조할 낱말을 잇달아 누르면 모두 남고, 다른 창에서 바꾼 칸을 덮지 않는다', async () => {
  await to('edit');
  await heading(1);
  await scope('이 장면만').click();
  const words = page.getByText('강조할 낱말').locator('xpath=ancestor::section').getByRole('button'), count = Math.min(3, await words.count());
  assert.ok(count >= 2);
  await words.evaluateAll((all, n) => { for (const b of all.slice(0, n)) (b as HTMLButtonElement).click(); }, count);
  await until('모두 강조', (p) => p.scenes.scenes[0].look?.marks.length === count);
  await scope('영상 전체').click();
  // 이 창이 모르는 사이 다른 창이 색감을 바꿨다
  await ok('PATCH', `/projects/${id}/edit`, {look: {tone: 'warm'}});
  await page.getByLabel('크기', {exact: true}).fill('105');
  await until('크기', (p) => p.edit.look.caption.size === 1.05);
  assert.equal((await data()).edit.look.tone, 'warm');
});

test('편집, 로고: 양 끝의 크기와 불투명도, 16자가 저장된다', async () => {
  await to('edit');
  await heading(1);
  await menu('화면');
  await choose('로고 종류', '텍스트');
  await page.getByLabel('로고 텍스트').fill('가나다라마바사아자차카타파하거너');
  await until('16자', (p) => p.edit.look.logo.text.length === 16);
  await look('look-logo');
  await choose('로고 종류', '이미지');
  await page.locator('input[type=file]').first().setInputFiles(path.join(import.meta.dirname, '../docs/design/media/s65-10971.jpg'));
  await until('이미지', (p) => p.edit.look.logo.kind === 'image' && p.edit.look.logo.file !== null);
  for (const [name, key] of [['로고 크기', 'width'], ['불투명도', 'opacity']] as const) for (const end of ['End', 'Home']) {
    const slider = page.getByLabel(name), want = Number(await slider.getAttribute(end === 'End' ? 'max' : 'min'));
    await slider.press(end);
    await until(`${name} ${want}`, (p) => p.edit.look.logo[key] === want);
  }
  await ok('PATCH', `/projects/${id}/edit`, {look: {logo: {kind: 'none'}}});
});

test('편집, AI 요청: 보고 있는 방향으로 계산하고, 기다리는 사이 모양이 바뀌면 까닭과 다시 요청 버튼을 보인다', async () => {
  await to('edit');
  await heading(1);
  await menu('AI 요청');
  await choose('화면 방향', '세로');
  await page.getByLabel('편집 요청').fill('자막을 위로 올려 줘');
  await button('바뀔 장면 보기').click();
  await page.getByText(/^\d+개 장면이 달라집니다$/).waitFor();
  const was = await data();
  await button(/^(선택한 )?\d+개 장면에 적용$/).click();
  await until('세로만', (p) => p.edit.look.caption.place.portrait.y < 0.2);
  assert.deepEqual(placeOf(await data()), placeOf(was), '안내하지 않은 방향은 그대로다');
  await choose('화면 방향', '가로');
  r.claude({delay: 1500});
  await page.getByLabel('편집 요청').fill('흑백으로 바꿔 줘');
  await button('바뀔 장면 보기').click();
  await page.waitForTimeout(500);
  await ok('PATCH', `/projects/${id}/edit`, {look: {power: 0.7}});
  await menu('화면');
  await page.getByLabel('움직임 세기').fill('40');
  await until('기다리는 사이', (p) => p.edit.look.power === 0.4);
  await menu('AI 요청');
  await page.getByText('요청한 뒤에 모양이 바뀌어 이 제안은 쓸 수 없습니다').waitFor();
  await look('look-ask-stale');
  r.claude();
  await button('다시 요청').click();
  await page.getByText(/^\d+개 장면이 달라집니다$/).waitFor();
  await button('취소').click();
});

test('대사를 고치면 음성을 다시 만들라고 알리고, 숫자가 들어가면 사실 확인으로 이끈다', async () => {
  await to('material');
  await heading(1);
  await page.keyboard.press('ArrowRight');
  await heading(2);
  const before = await data();
  await page.getByLabel('이 장면의 대사').fill('고쳐 적은 대사입니다');
  await page.getByText('음성 다시 만들기 필요', {exact: true}).waitFor();
  await look('edit-stale');
  if ((await data()).view.left.check) { await button('확인할 문장 1개 보기').waitFor(); await button('사실 확인 완료').click(); }
  await button(/^음성 1개 다시 만들기$/).waitFor();
  await page.getByLabel('이 장면의 대사').fill(before.scenes.scenes[1].text.trim());
  await until('제 대사', (p) => p.view.dubbed);
  await page.getByLabel('이 장면의 대사').fill('1965년에 고쳐 적은 대사입니다');
  await until('확인할 문장', (p) => p.view.lines.some((l: any) => l.need));
  await button('확인할 문장 1개 보기').waitFor();
  await look('edit-unsure');
  await page.getByLabel('이 장면의 대사').fill(before.scenes.scenes[1].text.trim());
  await until('되돌린 대사', (p) => p.view.dubbed && p.view.lines.every((l: any) => !l.need));
});

test('만드는 중, 멈춤, 완성, 다시 만들기', async () => {
  const at = new Date().toISOString(), p = await data(), print = p.view.film.from, folder = path.join(r.app.data, 'projects', id), total = p.view.board.length;
  const job = (x: object) => fs.writeFileSync(path.join(folder, 'job.json'), JSON.stringify({...p.job, kind: 'render', state: 'running', step: '장면 합성', done: 2, total, started: at, updated: at, log: [], error: null, resume: null, resets_at: null, ...x}));
  job({});
  await to('done');
  await screen.ready(`${total}개 장면 중 2개 완료`);
  assert.ok(await button('다운로드').isDisabled());
  await drawn();
  await look('done-wait');
  job({state: 'failed', error: {code: 'not_ready', message: '빈 메모리가 부족합니다. 지금 0.6GB, 필요한 양 1.1GB', next: '쓰지 않는 프로그램을 닫고 다시 눌러 주세요.'}});
  await page.reload();
  await screen.ready('영상 만들기가 멈췄습니다');
  await look('done-error');
  // 완성 파일은 작은 영상으로 대신한다
  job({state: 'done', done: total});
  fs.mkdirSync(path.join(folder, 'render'), {recursive: true});
  fs.copyFileSync(path.join(r.dir, 'clip.mp4'), path.join(folder, 'render/film.mp4'));
  fs.writeFileSync(path.join(folder, 'render/film.srt'), '1\n00:00:00,000 --> 00:00:01,000\n글\n');
  fs.writeFileSync(path.join(folder, 'render/film.json'), JSON.stringify({v: 1, from: print, seconds: p.view.total, frames: Math.round(p.view.total * 30), size: 1000, made: at, way: 'web', why: null, took: 12, problems: [], measured: {}, credits: p.credits, parts: []}));
  await page.reload();
  await screen.ready('영상 점검을 마쳤습니다. 문제가 없습니다');
  // 마친 단계는 모두 같은 확인 표시다
  assert.deepEqual(await page.getByRole('list', {name: '제작 단계'}).locator('em').evaluateAll((all) => all.filter((e) => /^\d$/.test(e.textContent!.trim())).length), 0);
  // 완성한 뒤에 적은 요청은 편집, 완성, 내 영상에서 알린다
  const row = p.scenes.scenes.find((s: any) => s.by !== 'user'), kept0 = p.asks.asks.map(({scope, target, raw, exclude, must, use, edited}: any) => ({scope, target, raw, exclude, must, use, edited}));
  await ok('PUT', `/projects/${id}/asks`, {from: (await data()).view.prints.asks, asks: [...kept0, {scope: 'phrase', target: row.id, raw: '하늘이 보이게', exclude: '', must: false, use: 'refined', edited: null}]});
  for (const where of ['done', 'edit']) { await to(where); await button('검색하지 않은 요청 1개 보기').waitFor(); await drawn(); await look(`${where}-asks`); }
  await page.goto(r.app.url);
  await page.getByRole('link', {name: '검색하지 않은 요청 1개 보기'}).first().waitFor();
  await drawn();
  await look('home-asks');
  await page.getByRole('link', {name: '검색하지 않은 요청 1개 보기'}).first().click();
  await page.waitForURL(/\/ask$/);
  await ok('PUT', `/projects/${id}/asks`, {from: (await data()).view.prints.asks, asks: kept0});
  await to('done');
  await screen.ready('영상 점검을 마쳤습니다. 문제가 없습니다');
  await button('AI로 쓰기').click();
  await until('설명', (x) => x.project.publish !== null);
  await drawn();
  await look('done');
  await page.getByLabel(/^설명/).fill('내가 고친 설명');
  await until('고친 설명', (x) => x.project.publish.description === '내가 고친 설명');
  await button('AI로 다시 쓰기').click();
  await page.getByRole('heading', {name: /AI 제안/}).nth(1).waitFor();
  assert.equal((await data()).project.publish.description, '내가 고친 설명');
  await button('적용').nth(1).click();
  await until('적용', (x) => x.project.publish.description.startsWith('1965년'));
  await tab('출처').click();
  assert.equal(await page.locator('aside table tr').count(), (await data()).credits.length);
  await look('done-sources');
  await tab('파일').click();
  await look('done-files');
  for (const name of ['영상 파일', '자막 파일', '자료 출처']) {
    const [file] = await Promise.all([page.waitForEvent('download'), button(`${name} 다운로드`).click()]);
    assert.match(file.suggestedFilename(), /\.(mp4|srt|txt)$/);
    await file.delete();
  }
  const [zip] = await Promise.all([page.waitForEvent('download'), button('모두 다운로드(ZIP)').click()]);
  assert.match(zip.suggestedFilename(), /\.zip$/);
  await zip.delete();
  await button('저장 폴더 열기').click();
  for (let i = 0; i < 100 && !fs.existsSync(path.join(r.app.data, 'opened.txt')); i++) await page.waitForTimeout(50);
  assert.ok(fs.readFileSync(path.join(r.app.data, 'opened.txt'), 'utf8').trim().endsWith(path.join(id, '완성본')));
  assert.ok(fs.readdirSync(path.join(r.app.data, 'projects', id, '완성본', '자료')).length > 0);
  // 완성 화면의 타임라인도 끌어서 옮긴다. 위의 영상이 그 시각으로 따라온다
  await slide(0.05, 0.2);
  const want = p.view.total * 0.2, video = () => page.locator('video').first().evaluate((v: HTMLVideoElement) => v.currentTime);
  for (let i = 0; i < 100 && Math.abs(await video() - want) > 0.15; i++) await page.waitForTimeout(50);
  assert.ok(Math.abs(await video() - want) <= 0.15, `${await video()}초, 바란 것은 ${want}초`);
  // 모으지 못하면 까닭과 다시 할 버튼이 보인다
  const kept = path.join(r.app.data, 'projects', id, '완성본');
  fs.rmSync(kept, {recursive: true});
  fs.writeFileSync(kept, '');
  await button('저장 폴더 열기').click();
  await page.getByText('저장 폴더에 파일을 모으지 못했습니다').first().waitFor();
  // 일부러 낸 실패의 응답은 콘솔 오류로 세지 않는다
  screen.wrong.splice(0, screen.wrong.length, ...screen.wrong.filter((w) => !/50\d/.test(w)));
  await look('done-keep-failed');
  fs.rmSync(kept);
  await button('다시 모으기').click();
  await button('다시 모으기').waitFor({state: 'detached'});
  await page.getByText(/이 폴더의 크기는/).waitFor();
  await ok('PATCH', `/projects/${id}/scenes`, [{id: p.view.board[0].id, motion: 'down'}]);
  await tab('업로드 정보').click();
  await screen.ready('영상을 다시 만들어야 합니다');
  await button('수정 전 영상 다운로드').waitFor();
  await look('done-stale');
  // 자료를 바꿔도 받는 출처는 만든 영상의 것이다
  const old = await data(), used = new Set(old.scenes.scenes.map((s: any) => s.pick)), other = old.media.media.find((m: any) => m.kind === 'photo' && m.use !== 'ask' && !used.has(m.id) && !old.credits.some((c: any) => c.title === m.title));
  await ok('POST', `/projects/${id}/scenes/${old.view.board[0].id}/pick`, {media: other.id});
  await tab('출처').click();
  await screen.ready('수정 전 영상의 출처입니다');
  assert.equal(await page.locator('aside table').getByText(other.title, {exact: true}).count(), 0);
  await look('done-stale-sources');
  await tab('파일').click();
  assert.equal(await page.locator('aside table').getByText('수정 전', {exact: true}).count(), 3);
  await look('done-stale-files');
  // 검색하지 않은 요청이 있어도 다시 만들기를 막지 않고 한 번 알린다. 여기서는 시작만 하고 멈춘다
  await ok('PUT', `/projects/${id}/asks`, {from: old.view.prints.asks, asks: [...kept0, {scope: 'phrase', target: row.id, raw: '하늘이 보이게', exclude: '', must: false, use: 'refined', edited: null}]});
  await ok('POST', `/projects/${id}/confirm`, {what: 'watched'});
  await to('edit');
  await button('다시 만들기').click();
  await page.getByText('검색하지 않은 요청 1개는 이번 영상에 들어가지 않습니다').waitFor();
  assert.equal((await data()).job.kind, 'render');
  await ok('DELETE', `/projects/${id}/job`);
});

test('타임라인: 어느 단계에서나 같은 그림이 보이고, 끌거나 키보드로 시각을 옮기면 화면이 따라온다', async () => {
  const p = await make(), {view: {board, total}, scenes, media} = await get(p), pictures = () => page.locator('footer img').evaluateAll((all) => all.map((i) => i.getAttribute('src')));
  const thumbs = board.map((b: any) => { const pick = scenes.scenes.find((s: any) => s.id === b.id).pick; return `/api/media/${p}/thumb/${media.media.find((m: any) => m.id === pick).id}`; });
  for (const where of ['topic', 'directions', 'outline', 'script', 'ask', 'scenes', 'material', 'edit', 'play']) {
    await to(where, p);
    await head().waitFor();
    assert.deepEqual(await pictures(), thumbs, where);
  }
  // 재생 화면이 없는 단계에서는 끌면 작은 미리보기가 열리고 그 시각의 장면이 보인다
  for (const where of ['topic', 'script']) {
    await to(where, p);
    await head().waitFor();
    const small = page.getByRole('region', {name: '작은 미리보기'});
    assert.equal(await small.count(), 0);
    await slide(0.1, 0.8);
    await small.waitFor();
    assert.ok(Math.abs(await now() - total * 0.8) <= 1.1, `${where} ${await now()}`);
    await small.locator(`img[src*="/asset/"], video[src*="/asset/"]`).first().waitFor();
    await drawn();
    await look(`strip-${where}`);
    await button('미리보기 닫기').click();
    await small.waitFor({state: 'detached'});
  }
  await head().focus();
  const keys: [string, number][] = [['Home', 0], ['ArrowRight', 1], ['Shift+ArrowRight', 6], ['ArrowLeft', 5], ['End', Math.round(total)], ['Home', 0]];
  for (const [key, want] of keys) { await page.keyboard.press(key); await page.waitForFunction((n) => document.querySelector('footer [aria-label="재생 위치"]')!.getAttribute('aria-valuenow') === String(n), want); }

  // 자료: 장면 칸을 짧게 누르면 고르고, 끌면 시각만 옮긴다. 경계를 끌면 시각이 아니라 경계가 움직인다
  await to('material', p);
  await head().waitFor();
  const cell = page.locator('footer button[aria-label^="3번 장면"]'), box = (await cell.boundingBox())!, mid = [box.x + box.width / 2, box.y + box.height / 2] as const;
  await cell.click();
  await heading(3);
  const before = await now();
  await page.mouse.move(...mid);
  await page.mouse.down();
  await page.mouse.move(mid[0] - box.width, mid[1], {steps: 6});
  assert.match(await head().innerText(), /^\d:\d\d\.\d$/);
  await page.mouse.up();
  await heading(3);
  assert.ok(await now() < before, '끌면 시각이 옮겨진다');
  const edge = (await page.getByRole('slider', {name: '1번과 2번 장면의 경계'}).boundingBox())!, stay = await now();
  await page.mouse.move(edge.x + edge.width / 2, edge.y + edge.height / 2);
  await page.mouse.down();
  await page.mouse.move(edge.x + edge.width / 2 + 14, edge.y + edge.height / 2, {steps: 4});
  await page.mouse.up();
  for (let i = 0; i < 100 && (await get(p)).scenes.scenes[1].shift === 0; i++) await page.waitForTimeout(50);
  assert.ok((await get(p)).scenes.scenes[1].shift > 0);
  assert.equal(await now(), stay);

  // 대본이 바뀌어 그림과 어긋난 문장은 빈 칸으로 가려진다. 나머지 그림은 그대로다
  const old = await get(p);
  await ok('PUT', `/projects/${p}/lines`, {from: old.view.prints.lines, lines: old.script.lines.map(({by: _, kind: __, ...l}: any) => (l.id === board[1].line_id ? {...l, text: '전혀 다른 이야기로 바꾼 문장입니다.'} : l))});
  await to('script', p);
  await page.locator('footer button', {hasText: '다시 찾기'}).first().waitFor();
  const rest = await get(p), stale = rest.view.board.filter((b: any) => b.old).length;
  assert.ok(stale > 0);
  assert.deepEqual([await page.locator('footer button', {hasText: '다시 찾기'}).count(), (await pictures()).length], [stale, rest.view.board.length - stale]);
  await look('strip-stale');
  await page.goto(r.app.url);
  const {id: empty} = await ok('POST', '/projects', {topic: '아직 자료가 없는 영상', format: 'long'});
  await to('topic', empty);
  await page.locator('footer').waitFor();
  assert.deepEqual([await head().count(), await page.locator('footer img').count()], [0, 0]);
  await look('strip-empty');
});

test('작은 미리보기는 어느 단계에서도 누를 것을 가리지 않는다. 좁은 화면과 세로 영상도 같다', async () => {
  const wide = await make(), tall = await make();
  change(tall, 'project', (d) => { d.format = 'short'; });
  /** 미리보기 밖의 보이는 버튼과 칸 가운데 다른 것에 덮인 것 */
  const covered = () => page.evaluate(() => {
    const box = document.querySelector('[aria-label="작은 미리보기"]')!, area = box.getBoundingClientRect(), bad: string[] = [];
    if (area.width < 190 || area.height < 100 || area.bottom > document.querySelector('footer')!.getBoundingClientRect().top + 1) bad.push(`미리보기 ${Math.round(area.width)}x${Math.round(area.height)}`);
    for (const e of document.querySelectorAll('main button, main input, main textarea, header button')) {
      const r = e.getBoundingClientRect(), x = r.x + r.width / 2, y = r.y + r.height / 2;
      if (!box.contains(e) && r.width && x > area.left && x < area.right && y > area.top && y < area.bottom && box.contains(document.elementFromPoint(x, y))) bad.push(e.textContent || e.ariaLabel || e.tagName);
    }
    return bad;
  });
  try {
    for (const [width, height] of [[1440, 900], [1280, 720]] as const) for (const p of [wide, tall]) for (const where of ['topic', 'brief', 'directions', 'outline', 'script', 'ask', 'check', 'scenes']) {
      await page.setViewportSize({width, height});
      await to(where, p);
      await head().waitFor();
      await button('재생').click();
      await page.getByRole('region', {name: '작은 미리보기'}).waitFor();
      await button('일시 정지').first().click();
      assert.deepEqual(await covered(), [], `${where} ${width}`);
    }
  } finally { await page.setViewportSize({width: 1440, height: 900}); }
  await to('topic', wide);
  await head().waitFor();
  await button('재생').click();
  await button('일시 정지').waitFor();
  // 재생 중에 끝까지 끌면 처음부터 다시 나오지 않고 끝에 멈춘다
  await slide(0.2, 1);
  await page.waitForTimeout(700);
  assert.deepEqual([await now(), await button('재생').count()], [Math.round((await get(wide)).view.total), 1]);
  await look('monitor-topic');
  await to('directions', wide);
  await head().waitFor();
  await slide(0.1, 0.5);
  await page.getByRole('region', {name: '작은 미리보기'}).waitFor();
  await look('monitor-directions');
});

test('270장면: 장면을 넘기며 재생해도 1초에 28장 이상이고, 목록은 원본을 부르지 않는다', async () => {
  const big = await make(), COUNT = 270;
  // 한 문장에 장면 하나씩. 자료와 음성은 있는 것을 돌려 쓴다
  const old = await get(big), lines = Array.from({length: COUNT}, (_, i) => ({...old.script.lines[i % 4], id: String(i + 1).padStart(3, '0'), text: `${i + 1}번째 장면에서 보이는 대사입니다`, section_id: old.script.sections[Math.floor((i / COUNT) * old.script.sections.length)].id, kind: 'link', source_ids: [], checked: null}));
  const {print} = await import('../src/server/files.ts'), {printVoice, printScript} = await import('../src/server/view.ts'), picks = old.scenes.scenes.filter((s: any) => s.pick), at = new Date().toISOString();
  change(big, 'script', (d) => { d.lines = lines; d.last_line = COUNT; });
  change(big, 'scenes', (d) => { d.scenes = lines.map((l, i) => ({...picks[i % picks.length], id: `${l.id}a`, line_id: l.id, text: l.text, from: print(l.text), kept: null, sure: true})); });
  change(big, 'voice', (d) => { const files = d.lines.map((v: any) => v.out.file); d.lines = lines.map((l, i) => { const from = printVoice(l.text, 0), file = files[i % 4]; return {line_id: l.id, take: 't1', takes: [{id: 't1', file, seconds: 3, from, made: at}], out: {file, seconds: 3, from}}; }); });
  change(big, 'project', (d) => { d.confirmed.script = {at, from: printScript(lines as any)}; });
  const asked: string[] = [];
  page.on('request', (q) => asked.push(q.url()));
  await to('scenes', big);
  await screen.ready(`전체 ${COUNT}`);
  await drawn();
  await page.locator('[id^=cell-]').last().scrollIntoViewIfNeeded();
  await drawn();
  assert.deepEqual(asked.filter((u) => u.includes('/asset/')), []);
  await look('scenes-many');
  // 움직임을 켠 채로 벽과 타임라인을 넘긴다. 확인할 장면의 어두움이나 밝아지는 움직임이 화면을 끊지 않는지 본다
  await page.emulateMedia({reducedMotion: 'no-preference'});
  for (const [what, across] of [['벽', false], ['타임라인', true]] as const) {
    const {rate, worst} = await page.evaluate(async (side) => {
      const all = [...document.querySelectorAll<HTMLElement>('body *')], box = side ? document.querySelector<HTMLElement>('footer [class*=wide]')! : all.find((e) => e.querySelector('[id^=cell-]') && e.scrollHeight > e.clientHeight + 200 && ['auto', 'scroll'].includes(getComputedStyle(e).overflowY))!;
      const gaps: number[] = [], began = performance.now();
      let last = began;
      await new Promise<void>((done) => { const step = (now: number) => { gaps.push(now - last); last = now; const k = (now - began) / 4000, far = Math.abs(Math.sin(k * Math.PI * 2)); if (side) box.scrollLeft = far * (box.scrollWidth - box.clientWidth); else box.scrollTop = far * (box.scrollHeight - box.clientHeight); if (k < 1) requestAnimationFrame(step); else done(); }; requestAnimationFrame(step); });
      return {rate: gaps.length / 4, worst: Math.max(...gaps.slice(2))};
    }, across);
    console.log(`270장면 ${what} 넘기기: 1초에 ${rate.toFixed(1)}장, 가장 긴 한 장 ${worst.toFixed(0)}ms`);
    assert.ok(rate >= 28, `${what}: 1초에 ${rate.toFixed(1)}장`);
  }
  await page.emulateMedia({reducedMotion: 'reduce'});
  await page.locator(`#cell-${lines[134]!.id}a`).click();
  await heading(135);
  await drawn();
  await look('edit-many');
  await to('play', big);
  await heading(1);
  await drawn();
  await page.waitForTimeout(1500);
  if (await button('일시 정지').count()) await page.keyboard.press('Space');
  await button('재생').waitFor();
  // 재생기의 시각이 그려지는 횟수를 센다
  await page.evaluate(() => { const w = window as any, head = document.querySelector('footer i[class*=head]') as HTMLElement; w.seen = 0; new MutationObserver(() => { w.seen++; }).observe(head, {attributes: true, attributeFilter: ['style']}); });
  await page.keyboard.press('Space');
  await button('일시 정지').waitFor();
  const count = () => page.evaluate(() => (window as any).seen as number);
  await page.waitForTimeout(1000);
  const from = await count(), began = Date.now();
  await page.waitForTimeout(8000);
  const rate = ((await count()) - from) / ((Date.now() - began) / 1000);
  await page.keyboard.press('Space');
  console.log(`270장면 재생: 1초에 ${rate.toFixed(1)}장`);
  assert.ok(rate >= 28, `1초에 ${rate.toFixed(1)}장`);
  // 옆으로 넘기는 타임라인이 재생 위치를 따라간다
  await to('script', big);
  await head().waitFor();
  const seen = () => page.evaluate(() => { const box = document.querySelector('footer [class*=wide]')!.getBoundingClientRect(), x = document.querySelector('footer [role=slider][aria-label="재생 위치"]')!.getBoundingClientRect(), at = x.left + x.width / 2; return at >= box.left - 2 && at <= box.right + 2; });
  await head().focus();
  for (const key of ['End', 'Home']) { await page.keyboard.press(key); await page.waitForTimeout(100); assert.ok(await seen(), key); }
  // 화면 끝의 바로 앞에서 재생하면 넘어가는 순간 다음 쪽으로 넘긴다
  const edge = await page.evaluate(() => { const box = document.querySelector('footer [class*=wide]')!; return box.clientWidth / box.firstElementChild!.clientWidth; }), total = (await get(big)).view.total;
  await page.evaluate(() => { document.querySelector('footer [class*=wide]')!.scrollLeft = 0; });
  const strip = (await page.locator('footer [class*=wide]').boundingBox())!;
  await page.mouse.click(strip.x + strip.width - 12, strip.y + 9);
  await button('재생').click();
  await page.waitForFunction((t) => Number(document.querySelector('footer [aria-label="재생 위치"]')!.getAttribute('aria-valuenow')) > t, edge * total + 1);
  assert.ok(await seen(), '재생');
  await page.keyboard.press('Space');
});
