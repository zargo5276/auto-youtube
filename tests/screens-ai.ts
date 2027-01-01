import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import {after, before, test} from 'node:test';
import {open} from './browser.ts';
import {fakeAi, KEYS} from './fake-ai.ts';
import {removeFolder, startApp, tempFolder} from './start-app.ts';

/** 설정의 글 AI와 금액 확인 창. 회사는 가짜 서버다 */
const dir = tempFolder(), fake = await fakeAi();
let app: Awaited<ReturnType<typeof startApp>>, page: Awaited<ReturnType<typeof open>>;
before(async () => {
  fs.writeFileSync(path.join(dir, 'fake.json'), JSON.stringify({auto: true}));
  fs.writeFileSync(path.join(dir, 'ai.json'), JSON.stringify(fake.hosts));
  app = await startApp(dir, 24432);
  page = await open(app.url);
});
after(async () => { await page?.browser.close(); await app.kill(); await fake.close(); removeFolder(dir); });
const shown = async (text: string | RegExp) => page.page.getByText(text).first().waitFor();
/** 서버가 402나 400으로 답하면 브라우저가 콘솔에 적는다. 우리가 일부러 만든 것만 지운다 */
const expectStatus = (status: number) => { const rest = page.wrong.filter((w) => !w.includes(`status of ${status}`)); assert.deepEqual(rest, []); page.wrong.length = 0; };

test('처음에는 Claude 구독이고, 무료로 바꾸려면 안내를 확인하고 키 두 개를 넣는다', async () => {
  const {page: p, look, button} = page;
  await p.goto(`${app.url}/settings`);
  await shown('Claude가 직접 검색');
  await look('ai-first');
  await button('무료로 사용하기').click();
  await shown('무료 Gemini에 보낸 글은 구글이 볼 수 있습니다');
  assert.ok(await button('이 구성으로 바꾸기').isDisabled());
  await look('ai-free');
  const box = p.getByRole('dialog');
  await box.getByLabel(/^Gemini 무료 API 키/).fill('wrong-key-000000');
  await box.getByRole('button', {name: '저장', exact: true}).first().click();
  await box.getByRole('alert').getByText(/API 키가 올바르지 않습니다/).waitFor();
  assert.equal(await box.getByText(/Pay-as-you-go/).count(), 1);
  expectStatus(400);
  await p.waitForTimeout(4500);
  assert.equal(await box.getByRole('alert').count(), 1, '까닭은 고칠 때까지 남는다');
  await look('ai-key-wrong');
  await box.getByLabel(/^Gemini 무료 API 키/).fill(KEYS.gemini);
  assert.equal(await box.getByRole('alert').count(), 0);
  await box.getByRole('button', {name: '저장', exact: true}).first().click();
  await box.getByLabel(/^Gemini 무료 API 키/).waitFor({state: 'detached'});
  await box.getByLabel(/^Tavily API 키/).fill(KEYS.tavily);
  await p.keyboard.press('Enter');
  await box.getByLabel(/^Tavily API 키/).waitFor({state: 'detached'});
  assert.ok(await button('이 구성으로 바꾸기').isDisabled(), '안내를 확인해야 한다');
  await box.getByLabel('내용을 확인했습니다').check();
  await look('ai-free-ready');
  await button('이 구성으로 바꾸기').click();
  await box.waitFor({state: 'detached'});
  await shown('끝 4자 AAA1');
  await look('ai-free-on');
  const html = await p.content();
  for (const key of Object.values(KEYS)) assert.ok(!html.includes(key));
});

test('유료 모델을 고르고, 시작할 때 금액을 확인하고, 취소하면 나가지 않는다', async () => {
  const {page: p, look, button} = page;
  await button('GPT 키 입력').click();
  await p.getByRole('textbox', {name: 'GPT API 키'}).fill(KEYS.openai);
  await p.keyboard.press('Enter');
  await shown('끝 4자 CCC3');
  await button('조사, 세부 정하기, 대본, 자료 고르기, 검토, AI 편집 요청 AI 변경').click();
  await p.getByLabel('회사').selectOption('openai');
  await shown('GPT-6.2 Sol');
  await look('ai-pick');
  await p.getByRole('radio', {name: /다른 모델/}).click();
  await button('목록 불러오기').click();
  await button('2개 불러옴').waitFor();
  await look('ai-pick-other');
  await p.getByRole('radio', {name: /GPT-6.2 Sol/}).click();
  await button('이 AI로 바꾸기').click();
  await p.getByRole('dialog').waitFor({state: 'detached'});
  await button('주제 추천, 문장 수정, 요청 정리, 설명 글 AI 변경').click();
  await p.getByLabel('회사').selectOption('openai');
  await button('이 AI로 바꾸기').click();
  await p.getByRole('dialog').waitFor({state: 'detached'});
  await shown('시작할 때마다 예상 금액을 먼저');
  await look('ai-paid-on');

  const {body: {id}} = await app.call('POST', '/projects', {topic: '', format: 'long'});
  fake.got.length = 0;
  await p.goto(`${app.url}/p/${id}/topic`);
  await button('주제 추천받기').click();
  await shown('사용할 금액을 확인해 주세요');
  expectStatus(402);
  await look('pay-small');
  await button('취소').click();
  await shown(/요금은 나가지 않았습니다/);
  assert.equal(fake.got.length, 0);
  await look('pay-canceled');
  // Enter를 누르고 있거나 연달아 눌러도 금액을 보기 전에 시작되지 않는다
  await button('주제 추천받기').focus();
  await p.keyboard.down('Enter');
  await shown('사용할 금액을 확인해 주세요');
  assert.equal(await p.evaluate(() => { const at = document.activeElement!; return at.tagName === 'BUTTON' ? at.getAttribute('aria-label') ?? at.textContent : null; }), null, '처음 초점은 버튼에 있지 않다');
  for (let i = 0; i < 12; i++) { await p.keyboard.down('Enter'); await p.waitForTimeout(40); }
  await p.keyboard.up('Enter');
  for (let i = 0; i < 4; i++) await p.keyboard.press(i % 2 ? 'Enter' : 'Space');
  await p.waitForTimeout(300);
  assert.equal(fake.got.length, 0, '보지 못한 금액으로 시작하지 않는다');
  assert.equal(await p.getByRole('dialog').count(), 1, '창은 그대로 있다');
  // 키보드로는 버튼까지 옮겨 가서 누른다
  await button(/로 시작$/).focus();
  await p.keyboard.press('Enter');
  await p.getByRole('dialog').waitFor({state: 'detached'});
  await shown('우주 음식은 왜 봉지에 담았을까');
  assert.equal(fake.got.filter((g) => g.path.startsWith('/openai')).length, 1);
  await shown('0.01달러 미만');
  expectStatus(402);
  await p.getByTitle('사용량 보기').click();
  await look('ai-cost');
  assert.equal(await p.getByRole('dialog').getByText(/Claude Code|Claude 구독/).count(), 0, '쓰지 않는 구독의 안내는 없다');
  await p.goto(`${app.url}/settings`);
  await shown('받은 토큰 수나 읽은 글자 수에 가격표를 곱한 값입니다');
  await p.locator('#usage').scrollIntoViewIfNeeded();
  await look('ai-usage');
  await button('영상별').click();
  await look('ai-usage-video');
});

test('직접 입력한 AI를 넣고, 키를 지우면 다른 AI로 바꾸지 않고 알린다', async () => {
  const {page: p, look, button} = page;
  await button('직접 입력 키 입력').click();
  await p.getByLabel('주소').fill('http://192.168.0.5/v1');
  await p.getByLabel('모델 이름').fill('some/model:free');
  await button('확인하고 저장').click();
  await p.getByRole('dialog').getByRole('alert').getByText(/사용할 수 없는 주소입니다/).waitFor();
  expectStatus(400);
  await look('ai-custom-wrong');
  await p.getByLabel('주소').fill(`${fake.url}/custom/v1`);
  await p.getByLabel('API 키', {exact: true}).fill(KEYS.custom);
  await look('ai-custom');
  await button('확인하고 저장').click();
  await p.getByRole('dialog').waitFor({state: 'detached'});
  await shown('some/model:free');
  await button('GPT 키 삭제').click();
  await look('ai-remove');
  await button('삭제').click();
  await shown('GPT API 키가 없습니다');
  await p.locator('#ai').scrollIntoViewIfNeeded();
  await look('ai-lost');
  assert.ok(!(await p.content()).includes(KEYS.custom));
});

test('Claude를 쓰지 않으면 Claude Code를 설치하라고 하지 않고, 쓰면 안내한다', async () => {
  const {page: p, look} = page, sol = {maker: 'openai', model: 'gpt-6.2-sol'};
  fs.writeFileSync(path.join(dir, 'fake.json'), JSON.stringify({auto: true, auth: {loggedIn: false}}));
  await app.call('PUT', '/settings/keys', {name: 'openai', key: KEYS.openai});
  assert.equal((await app.call('PUT', '/settings/ai', {main: sol, light: sol, agreed: false})).status, 200);
  await p.goto(`${app.url}/settings`);
  await p.locator('#claude').getByRole('button', {name: '새로고침'}).click();
  await shown('지금 고른 AI는 Claude 구독을 쓰지 않아 연결하지 않아도 됩니다.');
  await shown('사용하지 않음');
  assert.equal(await p.getByText('Claude에 로그인되어 있지 않습니다').count(), 0);
  await p.locator('#claude').scrollIntoViewIfNeeded();
  await look('ai-no-claude');
  const claude = {maker: 'claude', model: 'claude-opus-5-6'};
  await app.call('PUT', '/settings/ai', {main: sol, light: claude, agreed: false});
  await p.reload();
  await shown('Claude에 로그인되어 있지 않습니다');
});
