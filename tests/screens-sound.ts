import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import {after, before, test} from 'node:test';
import type {Page} from 'playwright-core';
import {open} from './browser.ts';
import {ready, type Ready} from './ready.ts';
import {removeFolder} from './start-app.ts';
import {SONG_HZ, toneFile} from './tone.ts';

/** 편집 단계의 소리 메뉴, 타임라인의 두 줄, 완성 화면의 출처. 시험용 음악은 계산으로 만든다 */
let r: Ready, {ok, get, change} = {} as Ready, screen: Awaited<ReturnType<typeof open>>, page: Page, id = '';
const button = (name: string | RegExp) => screen.button(name), data = () => get(id), look = async (name: string) => { await page.waitForLoadState('networkidle'); await screen.look(name); };
const until = async (what: string, yes: (p: any) => boolean) => { for (let i = 0; i < 500; i++) { if (yes(await data())) return; await page.waitForTimeout(40); } assert.fail(`${what} ${JSON.stringify((await data()).edit)}`); };
const scope = (name: string) => page.getByRole('group', {name: '적용할 범위'}).getByRole('button', {name: new RegExp(`^${name}`)});
const menu = (name: string) => page.getByRole('navigation', {name: '편집 메뉴'}).getByRole('button', {name}), at = (name: string) => path.join(r.dir, name);
/** 오른쪽 판을 끝까지 내려 두 크기로 남긴다 */
const lower = async (name: string) => { await page.getByRole('heading', {name: '효과음 제안'}).scrollIntoViewIfNeeded(); await screen.shot(name); };

before(async () => {
  r = await ready(24392, {lines: 8}); ({ok, get, change} = r);
  id = r.base;
  const card = (await data()).research.materials.find((m: any) => m.quote.includes('10 seconds'));
  const draw: Record<string, object> = {'02a': {kind: 'number', source_id: card.id, label: '다시 넣기까지', value: '10초', quote_part: 'after 10 seconds'}, '03a': {kind: 'document', source_id: card.id, highlight: 'the sandwich went back into the pocket', translation: '샌드위치는 주머니로 돌아갔다'}, '05a': {kind: 'map', country: 'United States', region: 'Florida', place: 'Cocoa Beach', region_label: '플로리다', place_label: '코코아비치'}};
  change(id, 'scenes', (d) => { for (const s of d.scenes) Object.assign(s, draw[s.id] ? {method: 'draw', draw: draw[s.id]} : {method: 'find', draw: null}); });
  await r.find(id);
  change(id, 'scenes', (d) => { for (const s of d.scenes) Object.assign(s, {sure: true, kept: null}); });
  toneFile(at('산책하는 오후.wav'), 20, SONG_HZ, (t) => 0.15 + 0.1 * Math.sin(t), 44100, 2); toneFile(at('둘째 곡.wav'), 12, 500, () => 0.2, 44100); toneFile(at('종소리.wav'), 0.5, 900, (t) => 0.4 * Math.exp(-t * 7)); fs.writeFileSync(at('가짜.mp3'), '소리가 아닌 글');
  screen = await open(r.app.url); page = screen.page;
  await page.goto(`${r.app.url}/p/${id}/edit`);
  await menu('소리').click();
});
after(async () => { await screen?.browser.close(); await r?.app.kill(); if (r) removeFolder(r.dir); });

test('음악 넣기: 받지 않는 조건과 깨진 파일은 까닭을 보이고, 넣으면 모든 구간에 나온다', async () => {
  await page.getByText('음악 파일을 끌어다 놓으세요').waitFor(); await page.getByText(/MP3, M4A, AAC, WAV, OGG/).waitFor();
  const link = page.getByRole('link', {name: '오디오 보관함 열기'});
  assert.deepEqual([await link.getAttribute('href'), await link.getAttribute('target')], ['https://www.youtube.com/audiolibrary', '_blank']);
  await look('sound-empty');
  const file = page.locator('input[type=file][aria-label="파일 선택"]'), dialog = page.getByRole('dialog'), put = dialog.getByRole('button', {name: '음악 넣기'});
  await file.setInputFiles(at('가짜.mp3'));
  await dialog.getByRole('checkbox').check(); await put.click();
  await dialog.getByText('사용할 수 없는 소리 파일입니다').waitFor();
  await screen.shot('sound-dialog-bad'); screen.wrong.length = 0; // 거절한 응답은 브라우저가 콘솔에 적는다
  await dialog.getByRole('button', {name: '취소'}).click();
  assert.deepEqual((await data()).sounds, []);
  await file.setInputFiles(at('산책하는 오후.wav'));
  assert.equal(await dialog.getByLabel('제목').inputValue(), '산책하는 오후');
  assert.ok(await put.isDisabled(), '사용 허락을 확인하기 전');
  await dialog.getByRole('checkbox').check();
  await dialog.getByLabel('이용 조건').selectOption('cc-nc');
  await dialog.getByText('이 조건의 음원은 넣을 수 없습니다').waitFor(); assert.ok(await put.isDisabled());
  await look('sound-dialog-no');
  await dialog.getByLabel('이용 조건').selectOption('cc-by-4.0'); assert.ok(await put.isDisabled(), '만든 사람과 주소가 있어야 한다');
  await dialog.getByLabel(/만든 사람/).fill('김작곡'); await dialog.getByLabel(/받은 곳의 주소/).fill('https://example.com/walk');
  const asked = dialog.getByRole('group', {name: 'AI로 만든 음악인가요?'});
  assert.equal(await asked.getByRole('button', {name: '모름'}).getAttribute('aria-pressed'), 'true', '처음 값은 모름');
  await asked.getByRole('button', {name: '예', exact: true}).click();
  await dialog.getByText('분쟁에 대비해 적어 두기').click();
  await look('sound-dialog');
  await put.click();
  await until('음악', (p) => p.edit.music.length === 1 && p.edit.music[0].sections === null && p.sounds[0].ai === 'yes');
  await dialog.waitFor({state: 'detached'});
  await look('sound-music'); await lower('sound-music-lower');
});

test('크기, 구간, 시작과 끝, 말이 없을 때 키우기가 저장되고 되돌아간다', async () => {
  const song = async () => (await data()).edit.music[0], {script} = await data(), sections = script.sections.filter((s: any) => script.lines.some((l: any) => l.section_id === s.id));
  await button('작게').click(); await until('작게', (p) => p.edit.music[0].below === 20);
  await page.getByText('숫자로 조절').click();
  const range = page.getByRole('slider', {name: '말보다 낮게'}); await range.focus(); await page.keyboard.press('ArrowLeft'); await page.keyboard.press('ArrowLeft'); await until('숫자', (p) => p.edit.music[0].below === 18);
  await page.getByRole('switch', {name: '말이 없을 때 음악 키우기'}).click(); await until('키우기 끔', (p) => p.edit.music[0].duck === false);
  await page.getByRole('switch', {name: sections[0].name, exact: true}).click(); await until('구간 끔', (p) => p.edit.music[0].sections?.length === sections.length - 1);
  await look('sound-sections');
  for (let i = 0; i < 3; i++) await page.keyboard.press('Control+z');
  await until('되돌리기', (p) => p.edit.music[0].sections === null && p.edit.music[0].duck);
  // 저장하지 못하면 저장된 값을 다시 보인다
  await page.reload(); await menu('소리').click(); await page.waitForLoadState('networkidle');
  await page.route('**/edit', (route) => (route.request().method() === 'PATCH' ? route.fulfill({status: 500, json: {error: {code: 'broken', message: '시험용 실패', next: '다시 시도해 주세요.'}}}) : route.continue()));
  const chosen = () => Promise.all(['작게', '보통', '크게'].map((x) => button(x).getAttribute('aria-pressed'))), before = await chosen(); assert.equal(before[2], 'false');
  await button('크게').click(); await page.getByText(/시험용 실패/).waitFor(); await page.waitForTimeout(300);
  const failed = await chosen(); await page.unroute('**/edit'); screen.wrong.length = 0; assert.deepEqual(failed, before, '저장하지 못한 값이 남지 않는다');
  // 직접 정한 간격은 쉬기를 켰다 꺼도 남는다
  const {lines} = (await data()).script, end = lines.find((l: any, i: number) => lines[i + 1] && lines[i + 1].section_id !== l.section_id), gapOf = (p: any) => p.script.lines.find((l: any) => l.id === end.id).gap, rest = page.getByRole('switch', {name: '구간 사이에서 1.5초 쉬기'});
  await ok('PATCH', `/projects/${id}/edit`, {gaps: [{id: end.id, gap: 0.6}]}); await page.reload(); await menu('소리').click();
  const shown = (on: boolean) => page.getByRole('switch', {name: '구간 사이에서 1.5초 쉬기', checked: on}).waitFor();
  await rest.click(); await until('쉬기', (p) => gapOf(p) === 1.5); await shown(true); await rest.click(); await until('직접 정한 간격', (p) => gapOf(p) === 0.6);
  await page.keyboard.press('Control+z'); await until('되돌리기', (p) => gapOf(p) === 1.5); await shown(true); await rest.click(); await until('다시 꺼도', (p) => gapOf(p) === 0.6); await shown(false);
  await ok('PATCH', `/projects/${id}/edit`, {gaps: [{id: end.id, gap: null}]}); await page.waitForLoadState('networkidle');
  const long = (await data()).view.total;
  await page.getByRole('switch', {name: '구간 사이에서 1.5초 쉬기'}).click(); await until('쉬기', (p) => p.view.total > long + 1);
  await page.getByText(/^쉬는 자리 \d+곳에서 음악이 커집니다/).waitFor();
  await page.getByRole('switch', {name: '말이 없을 때 음악 키우기'}).click(); await page.getByText(/^쉬는 자리가 \d+곳 있습니다/).waitFor(); await page.getByRole('switch', {name: '말이 없을 때 음악 키우기'}).click(); await page.getByText(/^쉬는 자리 \d+곳에서 음악이 커집니다/).waitFor();
  assert.equal((await song()).below <= 20, true);
});

test('효과음 제안: 누르기 전에는 없고, 듣고, 넣고, 모두 넣고, 되돌린다. 타임라인에 보인다', async () => {
  assert.deepEqual((await data()).edit.effects, []);
  const put = page.getByRole('button', {name: /번 장면 효과음 넣기$/}), out = page.getByRole('button', {name: /번 장면 효과음 빼기$/}), count = await put.count();
  assert.ok(count >= 3, `제안 ${count}개`);
  await page.getByRole('button', {name: /번 장면 효과음 듣기$/}).first().click(); await page.waitForTimeout(600);
  assert.deepEqual((await data()).edit.effects, [], '듣기만 하면 저장하지 않는다');
  await page.keyboard.press('Escape'); if (await page.getByRole('button', {name: '일시 정지'}).count()) await page.getByRole('button', {name: '일시 정지'}).first().click();
  await put.first().click(); await until('하나', (p) => p.edit.effects.length === 1);
  await button('모두 넣기').click(); await until('모두', (p) => p.edit.effects.length === count);
  assert.equal(await out.count(), count);
  await lower('sound-hints'); await look('sound-timeline');
  await page.keyboard.press('Control+z'); await until('되돌리기', (p) => p.edit.effects.length === 1);
  await page.keyboard.press('Control+y'); await until('다시', (p) => p.edit.effects.length === count);
});

test('이 장면만: 구간의 음악을 끄고, 내 효과음을 넣고, 크기를 바꾸고, 뺀다', async () => {
  await scope('이 장면만').click();
  await page.getByRole('heading', {name: '이 장면의 효과음'}).waitFor();
  await page.locator('input[type=file][aria-label="내 효과음 넣기"]').setInputFiles(at('종소리.wav'));
  const dialog = page.getByRole('dialog'); await dialog.getByLabel('이용 조건').selectOption('own'); await dialog.getByRole('checkbox').check(); await dialog.getByRole('button', {name: '효과음 넣기'}).click();
  await until('내 효과음', (p) => p.edit.effects.some((x: any) => x.sound === p.sounds.find((s: any) => s.title === '종소리')?.id));
  await dialog.waitFor({state: 'detached'});
  await look('sound-scene');
  const pick = page.getByRole('combobox', {name: '장면이 시작할 때 나는 효과음'});
  await pick.selectOption('tok'); await until('톡', (p) => p.edit.effects.some((x: any) => x.sound === 'tok' && x.at === 'start'));
  await pick.selectOption(''); await until('없음', (p) => !p.edit.effects.some((x: any) => x.sound === 'tok' && x.at === 'start'));
  await page.keyboard.press('Control+z'); await until('되돌리기', (p) => p.edit.effects.some((x: any) => x.sound === 'tok' && x.at === 'start'));
  await scope('영상 전체').click();
});

test('재생이 다음 장면으로 넘어가도 출처 창과 고른 장면이 그대로다', async () => {
  const label = scope('이 장면만'), n = async () => Number(/\((\d+)번\)/.exec((await label.textContent())!)![1]), file = page.locator('input[type=file][aria-label="내 효과음 넣기"]'), dialog = page.getByRole('dialog');
  await button('처음부터 보기').click(); await label.click();
  const from = await n(); toneFile(at('물방울.wav'), 0.4, 700, (t) => 0.3 * Math.exp(-t * 9));
  await file.setInputFiles(at('물방울.wav')); await dialog.waitFor();
  const chosen = await n(), total = (await data()).view.board, wait = (total[chosen]?.start ?? 0) - total[chosen - 1].start + 1;
  await dialog.getByLabel('제목').fill('적던 제목'); await page.waitForTimeout(Math.min(9, wait) * 1000);
  assert.ok(await dialog.isVisible(), '창이 남아 있다'); assert.equal(await dialog.getByLabel('제목').inputValue(), '적던 제목'); assert.equal(await n(), chosen, `${from}번에서 시작해 창을 열면 멈춘다`);
  await dialog.getByLabel('이용 조건').selectOption('own'); await dialog.getByRole('checkbox').check(); await dialog.getByRole('button', {name: '효과음 넣기'}).click(); await dialog.waitFor({state: 'detached'});
  await until('연 때의 장면', (p) => p.edit.effects.some((x: any) => x.scene === total[chosen - 1].id && x.sound === p.sounds.find((s: any) => s.title === '적던 제목')?.id));
  // 듣기는 앞 장면의 끝에서 시작한다. 그동안 판이 앞 장면으로 바뀌지 않는다
  await page.getByRole('button', {name: '다음 장면 →'}).click(); await page.waitForTimeout(200); const mine = await n(); assert.equal(mine, chosen + 1);
  await page.getByRole('combobox', {name: '장면이 시작할 때 나는 효과음'}).selectOption('tok'); await until('톡', (p) => p.edit.effects.some((x: any) => x.scene === total[mine - 1].id && x.sound === 'tok'));
  await page.getByRole('button', {name: '듣기', exact: true}).first().click();
  const seen = new Set<number>(); for (let i = 0; i < 40; i++) { seen.add(await n()); await page.waitForTimeout(100); }
  assert.deepEqual([...seen], [mine]); assert.equal(await page.getByRole('button', {name: '듣기', exact: true}).first().getAttribute('aria-pressed'), 'false', '끝나면 멈춘다');
  await look('sound-listen');
  // 듣는 도중 다른 장면을 고르면 그 장면으로 간다
  await page.getByRole('button', {name: '듣기', exact: true}).first().click(); await page.waitForTimeout(500); await page.getByRole('button', {name: '다음 장면 →'}).click(); await page.waitForTimeout(500); assert.equal(await n(), mine + 1);
  await scope('영상 전체').click();
});

test('같은 파일을 다시 올리면 적어 둔 출처가 채워지고, 올리는 중에 닫으면 아무것도 들어가지 않는다', async () => {
  const was = await data(), dialog = page.getByRole('dialog'), file = page.locator('input[type=file][aria-label="다른 음악 더 넣기"]');
  await file.setInputFiles(at('산책하는 오후.wav')); await dialog.getByText('전에 올린 파일입니다').waitFor();
  assert.deepEqual([await dialog.getByLabel(/만든 사람/).inputValue(), await dialog.getByLabel('이용 조건').inputValue(), await dialog.getByLabel(/받은 곳의 주소/).inputValue()], ['김작곡', 'cc-by-4.0', 'https://example.com/walk']);
  await look('sound-again'); await dialog.getByRole('button', {name: '취소'}).click();
  toneFile(at('긴 곡.wav'), 60, 400, () => 0.2, 44100, 2);
  await file.setInputFiles(at('긴 곡.wav')); await dialog.getByRole('checkbox').check();
  // 전송을 느리게 해 올리는 중을 만든다
  const cdp = await page.context().newCDPSession(page); await cdp.send('Network.enable'); await cdp.send('Network.emulateNetworkConditions', {offline: false, latency: 0, downloadThroughput: -1, uploadThroughput: 1_000_000});
  await dialog.getByRole('button', {name: '음악 넣기'}).click(); await dialog.getByRole('button', {name: '올리기 취소'}).waitFor(); await page.waitForTimeout(500);
  await page.keyboard.press('Escape'); await dialog.waitFor({state: 'detached'});
  await cdp.send('Network.emulateNetworkConditions', {offline: false, latency: 0, downloadThroughput: -1, uploadThroughput: -1}); await cdp.detach();
  await page.waitForTimeout(3000); const now = await data();
  assert.deepEqual([now.sounds, now.edit], [was.sounds, was.edit]); assert.deepEqual(fs.readdirSync(path.join(r.app.data, 'projects', id, 'sounds')).filter((f) => /part|out/.test(f)), []);
  screen.wrong.length = 0;
});

test('없어진 장면의 효과음을 알리고 뺄 수 있고, 지운 파일이 있어도 되돌리기가 막히지 않는다', async () => {
  const was = (await data()).edit, bell = (await data()).sounds.find((s: any) => s.title === '종소리').id;
  change(id, 'edit', (d) => { d.effects.push({scene: '99b', at: 'start', sound: bell, below: 10}); }); await page.reload(); await menu('소리').click();
  await page.getByText('장면이 없어져 나지 않는 효과음').scrollIntoViewIfNeeded(); await screen.shot('sound-gone');
  await page.getByRole('button', {name: '없어진 장면의 효과음 빼기: 종소리'}).click(); await until('뺐다', (p) => JSON.stringify(p.edit) === JSON.stringify(was));
  // 크기를 바꾸고, 음악을 빼고, 파일을 지운 뒤 되돌린다
  const song = was.music[0].id, below = was.music[0].below, look0 = was.look.grain;
  await menu('화면').click(); await page.getByRole('switch', {name: '필름 질감'}).click(); await until('질감', (p) => p.edit.look.grain !== look0);
  await menu('소리').click(); await button('작게').click(); await until('작게', (p) => p.edit.music[0].below === 20 && below !== 20);
  await page.getByRole('button', {name: /^음악 빼기/}).click(); await until('빼기', (p) => !p.edit.music.length);
  await page.getByRole('button', {name: /^파일 지우기/}).click(); await until('지우기', (p) => !p.sounds.some((s: any) => s.id === song));
  await page.keyboard.press('Control+z'); await until('그 앞의 것', (p) => p.edit.look.grain === look0);
  // 목록에서 지우지 못한 것은 건너뛰고 그 앞의 것을 되돌린다
  await page.keyboard.press('Control+y'); await until('다시', (p) => p.edit.look.grain !== look0);
  const scene = (await data()).view.board[0].id, line = (await data()).view.board[0].line_id;
  await scope('이 장면만').click(); while (await page.getByRole('button', {name: '이전 장면 ←'}).isEnabled()) await page.getByRole('button', {name: '이전 장면 ←'}).click();
  const pick = page.getByRole('combobox', {name: '장면이 시작할 때 나는 효과음'}), old = was.effects.find((x: any) => x.scene === scene && x.at === 'start')?.sound ?? '';
  await pick.selectOption(old === 'pen' ? 'dung' : 'pen'); await until('펜', (p) => p.edit.effects.some((x: any) => x.scene === scene && x.sound === (old === 'pen' ? 'dung' : 'pen')));
  await pick.selectOption(''); await until('없음', (p) => !p.edit.effects.some((x: any) => x.scene === scene && x.at === 'start'));
  const kept = JSON.stringify((await data()).scenes); change(id, 'scenes', (d) => { d.scenes = d.scenes.filter((s: any) => s.line_id !== line); });
  await page.keyboard.press('Control+z'); await page.getByText(/단계 \d+개는 건너뛰었습니다/).waitFor(); await until('막히지 않는다', (p) => p.edit.look.grain === look0);
  fs.writeFileSync(r.file(id, 'scenes'), kept); screen.wrong.length = 0;
  await page.reload(); await menu('소리').click();
  // 뒤의 시험이 쓸 음악을 다시 넣는다
  await page.locator('input[type=file][aria-label="파일 선택"]').setInputFiles(at('산책하는 오후.wav')); const dialog = page.getByRole('dialog');
  await dialog.getByLabel('이용 조건').selectOption('cc-by-4.0'); await dialog.getByLabel(/만든 사람/).fill('김작곡'); await dialog.getByLabel(/받은 곳의 주소/).fill('https://example.com/walk'); await dialog.getByRole('checkbox').check(); await dialog.getByRole('button', {name: '음악 넣기'}).click(); await dialog.waitFor({state: 'detached'});
  await until('다시 넣은 음악', (p) => p.edit.music.length === 1 && p.edit.music[0].id !== song);
});

test('AI 요청으로 음악을 작게 하고 한 번에 되돌린다', async () => {
  const was = (await data()).edit;
  await menu('AI 요청').click();
  await page.getByLabel('편집 요청').fill('음악을 작게 해 줘'); await button('바뀔 장면 보기').click();
  await page.getByText(/^\d+개 장면이 달라집니다$/).waitFor(); assert.deepEqual((await data()).edit, was);
  await look('sound-ask');
  await button(/^\d+개 장면에 적용$/).click(); await until('작게', (p) => p.edit.music[0].below === 20);
  await button('한 번에 되돌리기').click(); await until('되돌리기', (p) => JSON.stringify(p.edit) === JSON.stringify(was));
});

test('두 곡을 구간마다 고르고, 파일이 없어지면 알리고 뺄 수 있다. 완성 화면에 출처가 나온다', async () => {
  await menu('소리').click();
  await page.locator('input[type=file][aria-label="다른 음악 더 넣기"]').setInputFiles(at('둘째 곡.wav'));
  const dialog = page.getByRole('dialog'); await dialog.getByRole('checkbox').check(); await dialog.getByRole('button', {name: '음악 넣기'}).click(); await dialog.waitFor({state: 'detached'});
  await until('두 곡', (p) => p.edit.music.length === 2);
  await page.getByText(/음악이 나올 구간을 골라 주세요/).waitFor(); await page.getByText('나오는 구간 없음').waitFor();
  await page.waitForFunction(() => document.activeElement?.getAttribute('aria-label')?.endsWith('에 넣을 음악')); await look('sound-two-none');
  const {script, sounds} = await data(), last = script.sections.find((s: any) => s.id === script.lines.at(-1).section_id), second = sounds.find((s: any) => s.title === '둘째 곡');
  await page.getByRole('combobox', {name: `${last.name}에 넣을 음악`}).selectOption({label: '둘째 곡'}); await until('구간의 곡', (p) => p.edit.music.find((m: any) => m.id === second.id).sections?.includes(last.id));
  assert.equal(await page.getByText('나오는 구간 없음').count(), 0); await look('sound-two');
  // 완성 화면. 앞에서 지우고 다시 넣은 곡이라 AI 음악이라고 다시 적는다
  await ok('PATCH', `/projects/${id}/sounds/${sounds.find((s: any) => s.title === '산책하는 오후').id}`, {ai: 'yes'});
  const now = await data(), folder = path.join(r.app.data, 'projects', id), made = new Date().toISOString();
  fs.mkdirSync(path.join(folder, 'render'), {recursive: true}); fs.copyFileSync(at('clip.mp4'), path.join(folder, 'render/film.mp4')); fs.writeFileSync(path.join(folder, 'render/film.srt'), '1\n00:00:00,000 --> 00:00:01,000\n글\n');
  fs.writeFileSync(path.join(folder, 'render/film.json'), JSON.stringify({v: 1, from: now.view.film.from, seconds: now.view.total, frames: Math.round(now.view.total * 30), size: 1000, made, way: 'web', why: null, took: 12, problems: [], measured: {}, credits: now.credits, parts: []}));
  await page.goto(`${r.app.url}/p/${id}/done`);
  await page.getByText(/AI로 만든 음악이 있습니다: “산책하는 오후”/).waitFor(); await page.getByText(/AI로 만든 음악인지 적지 않은 곡이 있습니다: “둘째 곡”/).waitFor();
  await look('sound-done-ai');
  await page.getByRole('tab', {name: '출처'}).click();
  await page.getByText('산책하는 오후').first().waitFor(); await page.getByText('CC BY 4.0').first().waitFor();
  await look('sound-done');
  await page.getByText('산책하는 오후').first().scrollIntoViewIfNeeded(); await screen.shot('sound-done-credits');
  fs.rmSync(path.join(folder, 'sounds', second.file));
  await page.goto(`${r.app.url}/p/${id}/edit`); await menu('소리').click();
  await page.getByText('파일을 찾을 수 없는 소리가 1개 있습니다').waitFor(); await look('sound-lost');
  await button('영상에서 빼기').click(); await until('뺐다', (p) => p.edit.music.length === 1 && p.lost_sounds.length === 0);
});

test('대본을 새로 쓰면 효과음을 뺐다고 알리고, 되돌리면 이전 대본과 함께 돌아온다', async () => {
  const was = (await data()).edit.effects; assert.ok(was.length > 0);
  await page.goto(`${r.app.url}/p/${id}/outline`); await button('대본 다시 작성').click(); await page.getByRole('dialog').getByText(/더빙, 효과음은 지워지고/).waitFor();
  await page.getByRole('dialog').getByRole('button', {name: '대본 다시 작성'}).click();
  await page.getByText(`새로 쓴 내용에 맞지 않아 효과음 ${was.length}개를 뺐습니다. 되돌리기를 누르면 이전 대본과 함께 돌아옵니다`).waitFor({timeout: 40_000}); await screen.shot('sound-rewritten');
  assert.deepEqual((await data()).edit.effects, []);
  await page.getByRole('status').getByRole('button', {name: '되돌리기'}).click(); await until('함께 돌아온다', (p) => JSON.stringify(p.edit.effects) === JSON.stringify(was));
});
