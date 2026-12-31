import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import {after, before, test} from 'node:test';
import type {Page} from 'playwright-core';
import {open} from './browser.ts';
import {removeFolder, startApp, tempFolder} from './start-app.ts';

/** 내 영상, 주제, 설정 화면. 제작 화면은 screens-make.ts에 있다. 둘은 동시에 돈다 */
const PORT = 24382, dir = tempFolder();
const project = (id: string) => path.join(app.data, 'projects', id);

let app: Awaited<ReturnType<typeof startApp>>, screen: Awaited<ReturnType<typeof open>>, page: Page;
before(async () => {
  fs.writeFileSync(path.join(dir, 'slow.txt'), '');
  app = await startApp(dir, PORT);
  screen = await open(app.url);
  page = screen.page;
});
after(async () => {
  await screen?.browser.close();
  await app?.kill();
  removeFolder(dir);
});
const look = (name: string) => screen.look(name), button = (name: string | RegExp) => screen.button(name), ready = (text: string) => screen.ready(text);

test('처음: 영상이 없으면 주제를 묻고, 만들면 주제 화면으로 간다', async () => {
  await page.goto(app.url);
  await ready('첫 영상의 주제를 입력해 주세요');
  await look('home-empty');
  await page.getByLabel('새 영상의 주제').fill('우주에 몰래 가져간 샌드위치');
  await page.keyboard.press('Enter');
  await ready('어떤 영상을 만들까요?');
  assert.equal(await page.getByLabel('주제', {exact: true}).inputValue(), '우주에 몰래 가져간 샌드위치');
});

test('주제: 고치면 저절로 저장되고, 새로 고쳐도 남는다', async () => {
  await page.getByLabel(/^상세 내용/).fill('작은 장난 하나가 규칙을 만든 이야기로 풀어 주세요.');
  await ready('자동 저장됨');
  await look('topic-normal');
  await button('세로 쇼츠').click();
  await button('약 45초').click();
  await ready('자동 저장됨');
  await look('topic-short');
  await page.reload();
  await ready('어떤 영상을 만들까요?');
  assert.equal(await page.getByLabel(/^상세 내용/).inputValue(), '작은 장난 하나가 규칙을 만든 이야기로 풀어 주세요.');
  assert.equal(await button('약 45초').getAttribute('aria-pressed'), 'true');
  // 저장을 기다리지 않고 떠나도 남는다
  await page.getByLabel('주제', {exact: true}).fill('떠나기 직전에 고친 주제');
  await page.getByRole('link', {name: '내 영상'}).click();
  await page.getByRole('heading', {name: '떠나기 직전에 고친 주제'}).waitFor();
});

test('내 영상: 이름 변경, 복사, 휴지통과 되돌리기, 폴더 없음', async () => {
  for (const [topic, format] of [['바다에 내린 우주선은 누가 건져 올릴까', 'long'], ['발사대의 빨간 탑은 무슨 일을 할까', 'short'], ['우주 비행사는 발사 전에 무엇을 검사할까', 'long']]) await app.call('POST', '/projects', {topic, format});
  await page.reload();
  await page.getByRole('heading', {name: '우주 비행사는 발사 전에 무엇을 검사할까'}).waitFor();
  await look('home-normal');
  await button('발사대의 빨간 탑은 무슨 일을 할까 관리').click();
  await look('home-manage');
  await button('이름 변경').click();
  await page.getByLabel('영상 이름').fill('빨간 탑이 하는 일');
  await page.keyboard.press('Enter');
  await page.getByRole('heading', {name: '빨간 탑이 하는 일'}).waitFor();
  await button('빨간 탑이 하는 일 관리').click();
  await button('복사본 만들기').click();
  await page.getByRole('heading', {name: '빨간 탑이 하는 일 복사본'}).waitFor();
  await button('빨간 탑이 하는 일 복사본 관리').click();
  await button('휴지통으로 이동').click();
  await ready('휴지통으로 옮겼습니다');
  await page.getByRole('heading', {name: '빨간 탑이 하는 일 복사본'}).waitFor({state: 'detached'});
  await button('되돌리기').click();
  await page.getByRole('heading', {name: '빨간 탑이 하는 일 복사본'}).waitFor();
  await button('목록').click();
  await look('home-list');
  await button('그리드').click();
  await button('어떻게 저장되나요?').click();
  await look('home-help');
  await button('확인').click();

  const {videos} = (await app.call('GET', '/home')).body, lost = videos.find((v: {title: string}) => v.title.startsWith('바다에')).id as string;
  fs.renameSync(project(lost), path.join(dir, lost));
  fs.writeFileSync(path.join(project(videos.at(-1).id), 'project.json'), '{');
  await page.reload();
  await ready('프로젝트 폴더를 찾을 수 없습니다');
  await look('home-missing');
  fs.renameSync(path.join(dir, lost), project(lost));
  await page.reload();
  await page.getByRole('link', {name: /바다에 내린/}).waitFor();
});

test('멈춘 작업: 꺼졌다 켜지면 까닭과 이어서 할 일을 보인다', async () => {
  const id = (await app.call('GET', '/home')).body.videos[0].id as string;
  await app.call('POST', `/projects/${id}/job`, {kind: 'research'});
  await new Promise((r) => setTimeout(r, 300));
  await app.kill();
  await ready('작업실이 꺼져 있습니다');
  const {wrong} = screen;
  // 서버가 꺼져 있는 동안 브라우저가 적는 연결 오류는 정상이다
  assert.ok(wrong.every((w) => /ERR_CONNECTION|ERR_INCOMPLETE/.test(w)), wrong.join());
  await screen.shot('home-offline');
  wrong.length = 0;
  app = await startApp(dir, PORT);
  await ready('작업이 중간에 멈췄습니다');
  await page.getByText('작업실이 꺼져 있습니다').waitFor({state: 'detached'});
  wrong.length = 0;
  await look('home-stopped');
  // 잠깐 끊긴 사이에 바뀐 것도 다시 붙으면 저절로 보인다
  await app.kill();
  const file = path.join(project(id), 'project.json');
  fs.writeFileSync(file, JSON.stringify({...JSON.parse(fs.readFileSync(file, 'utf8')), title: '끊긴 사이에 바뀐 제목'}));
  app = await startApp(dir, PORT);
  await page.getByText('끊긴 사이에 바뀐 제목').first().waitFor();
  assert.ok(wrong.every((w) => /ERR_CONNECTION|ERR_INCOMPLETE/.test(w)), wrong.join());
  wrong.length = 0;
});

test('설정: 구독 비율, 사용량, API 키, 휴지통', async () => {
  const soon = new Date(Date.now() + 2 * 3600_000).toISOString(), later = new Date(Date.now() + 4 * 86400_000).toISOString();
  const {videos} = (await app.call('GET', '/home')).body, now = new Date(), last = new Date(now.getFullYear(), now.getMonth() - 1, 15);
  const claude = (role: string, project: string, at: Date, ok = true) => JSON.stringify({v: 1, at: at.toISOString(), project, tool: 'claude', task: 'script', role, ok, count: 1, ...(ok && {models: {'claude-opus-5-6': {input: 12000, output: 3400, cache_read: 210000, cache_write: 8000}}, est_usd: 0.21})});
  fs.writeFileSync(path.join(app.data, 'usage.jsonl'), [
    claude('기획', videos[0].id, now), claude('대본', videos[0].id, now), claude('대본', videos[1].id, now, false), claude('자료', videos[1].id, last),
    JSON.stringify({v: 1, at: now.toISOString(), project: videos[0].id, tool: 'nasa', task: 'search', role: null, ok: true, count: 21}), '',
  ].join('\n'));
  fs.writeFileSync(path.join(dir, 'fake.json'), JSON.stringify({usage: {rate_limits: {limits: [
    {kind: 'session', percent: 38, resets_at: soon}, {kind: 'weekly_all', percent: 21, resets_at: later},
  ], extra_usage: {is_enabled: false}}}}));
  await page.getByRole('link', {name: '설정'}).click();
  await ready('38% 사용');
  await ready('Pixabay API 키 없음');
  await page.getByText('호출 3회').waitFor();
  await look('settings-no-key');
  await button('API 키 입력').click();
  await page.getByLabel('API 키', {exact: true}).fill('FAKE-KEY-0000000001');
  await look('settings-key');
  await page.keyboard.press('Enter');
  await ready('API 키 저장됨');
  assert.ok(!(await page.content()).includes('FAKE-KEY'));
  await page.getByText('Claude 호출 내역').click();
  await page.getByText('집계되지 않은 호출 1회').waitFor();
  await look('settings-normal');
  await button('영상별').click();
  await look('settings-by-video');
  await button('이전 달').click();
  await page.getByRole('heading', {name: new RegExp(`${last.getMonth() + 1}월에 이 사이트에서 사용한 양`)}).waitFor();
  assert.equal(await button('이전 달').isDisabled(), true);
  await button('다음 달').click();

  fs.writeFileSync(path.join(dir, 'fake.json'), '{}');
  await button('새로고침').click();
  await ready('구독 사용량을 확인할 수 없습니다');
  assert.equal(await page.getByText('0% 사용').count(), 0);
  await look('settings-unknown');

  await app.call('POST', `/projects/${videos[0].id}/trash`);
  await button('저장').click();
  await button('복원').click();
  await ready('복원했습니다. 내 영상에서 볼 수 있습니다');
  await ready('비어 있음');
  await look('settings-save');
});

test('영상 템플릿: 바꾸면 바로 보이고, 저장하면 새 영상부터 쓴다', async () => {
  await page.goto(`${app.url}/template`);
  const wide = page.getByRole('region', {name: '미리보기'}).locator('[data-text=caption]').first(), tall = page.getByRole('region', {name: '미리보기'}).locator('[data-text=caption]').last(), logo = page.getByRole('region', {name: '미리보기'}).locator('[data-text=logo]');
  await wide.waitFor();
  const styleOf = (at: typeof wide) => at.evaluate((e) => ({size: Math.round(parseFloat(getComputedStyle(e).fontSize)), family: getComputedStyle(e).fontFamily, align: getComputedStyle(e).textAlign}));
  await page.getByLabel('로고 텍스트').fill('한 입 역사');
  await page.waitForFunction(() => document.querySelectorAll('section [data-text=logo]').length === 2);
  assert.equal(await logo.first().textContent(), '한 입 역사');
  await look('look-normal');
  assert.deepEqual([await styleOf(wide), (await styleOf(tall)).size], [{size: 62, family: 'Pretendard', align: 'center'}, 64]);
  await page.getByRole('radio', {name: /^신문/}).click();
  await page.waitForFunction(() => getComputedStyle(document.querySelector('section [data-text=caption]')!).fontFamily.includes('Noto Serif KR'));
  await look('look-paper');
  await page.getByRole('radio', {name: /^옆 자막/}).click();
  await page.waitForFunction(() => getComputedStyle(document.querySelector('section [data-text=caption]')!).textAlign === 'left');
  await look('look-side');
  await page.getByRole('radio', {name: /^꽉 찬 화면/}).click();
  await page.getByLabel('글자 크기').fill('115');
  await page.waitForFunction(() => Math.round(parseFloat(getComputedStyle(document.querySelector('section [data-text=caption]')!).fontSize)) === 71);
  await page.getByText('쇼츠에서 가려지는 영역').click();
  await page.getByText('화면에 출처 표시').click();
  await page.waitForFunction(() => !document.querySelector('section [data-text=credit]'));
  await button('디졸브').click();
  await button('이미지').click();
  await page.getByLabel('로고 이미지 파일').setInputFiles(path.join(import.meta.dirname, '../src/web/mark.svg'));
  await page.getByRole('status').filter({hasText: /PNG|JPG/}).or(page.getByText(/JPG.*주세요/)).first().waitFor();
  assert.match(screen.wrong.splice(0).join(), /^콘솔: Failed to load resource.*415[^,]*$/);
  await page.getByLabel('로고 이미지 파일').setInputFiles(path.join(import.meta.dirname, '../docs/design/media/s65-10971.jpg'));
  await page.getByAltText('지금 로고').waitFor();
  await button('오른쪽 아래').click();
  await page.waitForFunction(() => document.querySelectorAll('section img[src*="/template/logo/"]').length === 2);
  await look('look-image');
  // 저장하기 전에는 다른 화면에 다녀와도 고치던 값이 남고, 파일은 그대로다
  await page.getByRole('link', {name: '내 영상'}).click();
  await page.getByRole('link', {name: '영상 템플릿'}).first().click();
  await page.getByAltText('지금 로고').waitFor();
  assert.equal((await app.call('GET', '/template')).body.template.logo.kind, 'none');
  await button('템플릿 저장').click();
  await ready('영상 템플릿을 저장했습니다. 새 영상부터 적용됩니다');
  const {template} = (await app.call('GET', '/template')).body;
  assert.deepEqual([template.caption_size, template.credit, template.transition.kind, template.logo.kind, template.logo.corner], [1.15, false, 'dis', 'image', 'br']);
});
