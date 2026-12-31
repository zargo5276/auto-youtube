import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import {after, before, test} from 'node:test';
import type {Page} from 'playwright-core';
import {hasVoiceModel} from '../src/server/voice.ts';
import {open} from './browser.ts';
import {removeFolder, startApp, tempFolder} from './start-app.ts';

/** 제작 화면을 주제부터 더빙까지 눌러 본다. claude와 웹은 가짜이고 음성은 진짜 모델이다 */
const PORT = 24383, dir = tempFolder();
let app: Awaited<ReturnType<typeof startApp>>, screen: Awaited<ReturnType<typeof open>>, page: Page, id = '';
const claude = (plan: object = {}) => { fs.rmSync(path.join(dir, 'calls.jsonl'), {force: true}); fs.writeFileSync(path.join(dir, 'fake.json'), JSON.stringify({auto: true, ...plan})); };
before(async () => {
  claude();
  fs.writeFileSync(path.join(dir, '.env'), 'PIXABAY_API_KEY=FAKE-KEY-0000000001\n');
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
const data = async () => (await app.call('GET', `/projects/${id}`)).body;
const tab = (name: string) => page.getByRole('tab', {name}).click();
const line = (n: number) => page.getByRole('textbox', {name: `${n}번 문장`, exact: true});
const header = (p: Page) => p.locator('header');

test('주제: 추천, 다듬기, 적용과 되돌리기', async () => {
  await page.goto(app.url);
  await page.getByLabel('새 영상의 주제').fill('우주에 몰래 가져간 샌드위치');
  await page.keyboard.press('Enter');
  await ready('어떤 영상을 만들까요?');
  id = /\/p\/([^/]+)/.exec(page.url())![1]!;
  await page.getByLabel(/^상세 내용/).fill('작은 장난 하나가 규칙을 만든 이야기로 풀어 주세요.');
  await button('추천 받기').click();
  await ready('우주 음식은 왜 맛이 없었을까');
  await look('topic-ideas');
  await button(/^우주 음식은 왜/).click();
  await page.waitForFunction(() => (document.querySelector('#topic') as HTMLTextAreaElement).value.startsWith('우주 음식'));
  await button('되돌리기 Ctrl+Z').click();
  await page.waitForFunction(() => (document.querySelector('#topic') as HTMLTextAreaElement).value === '우주에 몰래 가져간 샌드위치');
  await button('AI와 다듬기').click();
  await ready('AI와 주제 다듬기');
  await button('적용').first().click();
  await ready('적용함');
  assert.equal(await page.getByLabel('주제', {exact: true}).inputValue(), '제미니 3호에 몰래 실린 샌드위치');
  await button('건너뛰기').first().click();
  await ready('건너뜀');
  await look('topic-refine');
  await button('처음 내용으로 되돌리기').click();
  await page.waitForFunction(() => (document.querySelector('#topic') as HTMLTextAreaElement).value === '우주에 몰래 가져간 샌드위치');
  await button('닫기').click();
  await button('참고할 글 추가').click();
  await look('topic-source');
  await page.getByLabel('직접 붙여넣기').fill('존 영은 발사 전에 스테이크와 달걀을 먹었다고 기록되어 있다.');
  await button('추가').click();
  await page.getByText(/^참고할 글 1개/).waitFor();
});

test('조사: 도는 것을 보고, 새로 고쳐도 이어지고, 방향을 고르고, 더 찾는다', async () => {
  claude({delay: 900});
  await button('자료 조사 시작').click();
  await ready('자료를 조사하고 있습니다');
  await page.reload();
  await ready('자료를 조사하고 있습니다');
  await page.locator('img').nth(4).waitFor();
  await look('topic-wait');
  await button('이 방향으로 구성 만들기').waitFor();
  claude();
  await page.getByRole('radio', {name: /우주 비행사는 왜/}).click();
  await page.getByRole('heading', {level: 1, name: /우주 비행사는 왜/}).waitFor();
  await page.getByRole('radio', {name: /샌드위치 하나가/}).click();
  await page.getByRole('heading', {level: 1, name: /샌드위치 하나가/}).waitFor();
  const first = page.locator('[aria-pressed=false]:has(img)').first();
  await first.click();
  await page.locator('[aria-pressed=true]:has(img)').waitFor();
  await look('topic-dirs');
  fs.writeFileSync(path.join(dir, 'web.json'), '{"busy": ["commons"]}');
  await button('자료 더 찾기').click();
  await page.getByText('참고 화면도 찾기').click();
  await page.getByLabel('찾을 내용').fill('존 영, 스테이크');
  await button('검색').click();
  await ready('찾아보지 못한 검색어가 2개 있습니다');
  fs.writeFileSync(path.join(dir, 'web.json'), '{}');
  await look('topic-more');
  await button('다시 찾기').click();
  await ready('찾아보지 못한 검색어가 2개 있습니다').catch(() => {});
  await page.getByText('찾아보지 못한 검색어가 2개 있습니다').waitFor({state: 'detached'});
  await page.getByText('읽은 글과 사용한 검색어').click();
  await page.getByRole('link', {name: 'House hearing on Gemini 3'}).waitFor();
});

test('구성: 만들고, 고치고, 순서를 바꾸고, 되돌린다. 스타일', async () => {
  claude({delay: 900});
  await button('이 방향으로 구성 만들기').click();
  await page.getByText('자료에서 사실 정리').waitFor();
  await look('topic-plotwait');
  await button('대본 작성').and(page.locator(':enabled')).waitFor();
  claude();
  await look('topic-plot');
  const name = page.getByRole('textbox', {name: '구간 이름'}).first();
  await name.fill('내가 지은 구간');
  await name.blur();
  await page.waitForFunction(() => document.querySelector('footer')!.textContent!.includes('내가 지은 구간'));
  await button('내가 지은 구간 아래로').click();
  await page.waitForFunction(() => (document.querySelectorAll('section textarea')[2] as HTMLTextAreaElement).value === '내가 지은 구간');
  await button('되돌리기 Ctrl+Z').click();
  await page.waitForFunction(() => (document.querySelectorAll('section textarea')[0] as HTMLTextAreaElement).value === '내가 지은 구간');
  // 글 칸 밖에서는 Ctrl+Z가 되돌린다
  await page.locator('body').press('Control+z');
  await page.waitForFunction(() => (document.querySelectorAll('section textarea')[0] as HTMLTextAreaElement).value === '발사 날 아침');
  await button('AI로 다시 쓰기').nth(1).click();
  await ready('이 구간만 AI가 다시 썼습니다');
  await page.getByRole('radio', {name: '우주로 몰래 간 샌드위치'}).click();
  await page.waitForFunction(() => document.querySelector('header b')!.textContent === '우주로 몰래 간 샌드위치');
  await button('스타일 변경').click();
  await page.getByRole('radio', {name: /역사 다큐/}).click();
  await ready('역사 다큐 조절');
  await look('topic-style');
  await page.getByRole('radio', {name: /이야기 해설/}).click();
  await button('스타일 적용').click();
  await page.getByRole('heading', {name: '구성', exact: true}).waitFor();
});

test('대본: 받고, 고치고, 근거를 확인하고, AI 도움과 템플릿을 쓴다', async () => {
  claude({delay: 700});
  await button('대본 작성').click();
  await ready('진행 상황');
  await look('script-wait');
  await button(/^확인할 문장 \d개 보기$/).waitFor();
  claude();
  await look('script-normal');
  await page.getByText(/^지도\s*제작 예정$/).first().waitFor();
  await line(2).fill('로켓은 시속 28,000km로 날았습니다.');
  await line(2).blur();
  await button('수정할 문장 보기').click();
  await ready('근거를 찾지 못한 숫자입니다');
  await look('script-error');
  await line(2).fill('그런데 주머니가 조금 불룩했습니다.');
  await line(2).press('Enter');
  await button(/^확인할 문장/).waitFor();
  assert.equal((await data()).script.lines[1].by, 'user');

  await line(1).click();
  await tab('AI 도움');
  await button('첫 문장 후보 3개').click();
  await page.getByRole('radio', {name: /신고하지 않은 짐/}).click();
  await look('script-hook');
  await button('취소').click();
  await button('짧게').click();
  await ready('존 영의 아침 메뉴는 스테이크였습니다.');
  await look('script-ai');
  assert.equal((await data()).script.lines[0].text, '발사 두 시간 전, 존 영은 스테이크를 먹었습니다.', '적용하기 전에는 그대로다');
  await button('적용').click();
  await ready('문장을 바꿨습니다');
  assert.equal(await line(1).textContent(), '존 영의 아침 메뉴는 스테이크였습니다.');
  await button('되돌리기 Ctrl+Z').click();
  await page.waitForFunction(() => document.querySelector('[aria-label="1번 문장"]')!.textContent!.startsWith('발사 두 시간 전'));
  // 글을 모두 지우면 문장이 없어지고, 되돌리면 돌아온다
  const count = (await data()).script.lines.length;
  await line(3).fill('');
  await line(3).blur();
  await ready('문장을 지웠습니다');
  assert.equal((await data()).script.lines.length, count - 1);
  await button('되돌리기 Ctrl+Z').click();
  await page.getByRole('textbox', {name: `${count}번 문장`}).waitFor();

  await tab('템플릿');
  await page.getByRole('radio', {name: /질문과 답/}).click();
  await look('script-tpl');
  await button('이 템플릿 적용').click();
  await page.getByRole('heading', {name: '진행 상황'}).waitFor();
  await page.getByRole('heading', {name: '진행 상황'}).waitFor({state: 'detached'});
  assert.equal((await data()).script.template.kind, 'ask');
  assert.ok((await data()).script.lines.some((l: any) => l.text === '그런데 주머니가 조금 불룩했습니다.'));
  await button('되돌리기 Ctrl+Z').click();
  await page.waitForFunction(() => !document.querySelector('aside')!.textContent!.includes('사용 중'));
  assert.equal((await data()).script.template, null);

  for (let i = 0; i < 12 && await button(/^확인할 문장/).count(); i++) {
    const left = (await data()).view.left.check;
    await button(/^확인할 문장/).click();
    await button('사실 확인 완료').click();
    await page.waitForFunction((n) => !document.querySelector('header')!.textContent!.includes(`확인할 문장 ${n}개`), left);
  }
  await button('더빙 목소리 선택').waitFor();
});

test('더빙: 목소리를 고르고, 전체 더빙하고, 한 문장만 다시 만든다', {skip: !hasVoiceModel()}, async () => {
  await button('더빙 목소리 선택').click();
  await page.getByRole('radio', {name: '낮은 여성 목소리'}).click();
  await page.getByText('목소리 조절').click();
  await look('script-voice');
  await header(page).getByRole('button', {name: '전체 더빙'}).click();
  await ready('낮은 여성 목소리로 더빙하는 중입니다');
  await page.getByText(/문장 [1-9]\d*\/\d+ 완료/).waitFor();
  await look('script-prep');
  await page.getByText('더빙한 음성에 맞춘 시각입니다').waitFor({timeout: 60_000});
  await look('script-dub');
  assert.equal((await data()).view.dubbed, true);
  await button('다시 읽기').click();
  await page.getByRole('radio', {name: '다시 읽은 음성 1'}).waitFor();
  await page.getByRole('radio', {name: '처음 만든 음성'}).click();
  await page.locator('[role=radio][aria-label="처음 만든 음성"][aria-checked=true]').waitFor();
  await line(2).fill('그런데 주머니가 꽤 불룩했습니다.');
  await line(2).blur();
  await button('음성 다시 만들기 1개').waitFor();
  await look('script-stale');
  await button('음성 다시 만들기 1개').click();
  await page.getByText('음성 다시 만들기 필요').first().waitFor({state: 'detached'});
  await page.reload();
  await page.getByText('더빙한 음성에 맞춘 시각입니다').waitFor();
  await button(/^주제/).click();
  await ready('이미 작성한 대본이 있습니다');
  await look('topic-again');
});

test('자료가 모자랄 때와 대본 붙여넣기', async () => {
  const poor = {status: 'need_material', premise: {ok: true, note: ''}, pages: [], media: [{source: 'commons', q: 'bakery', looking_for: ''}], missing: ['가게를 연 때의 기록'], notes: []};
  claude({tasks: {search: [poor]}});
  fs.writeFileSync(path.join(dir, 'web.json'), '{"none": ["commons"]}');
  ({id} = (await app.call('POST', '/projects', {topic: '우리 동네 빵집의 첫 손님', format: 'long'})).body);
  await page.goto(`${app.url}/p/${id}/topic`);
  await button('자료 조사 시작').click();
  await ready('이 주제는 자료가 부족합니다');
  await look('topic-error');
  await button('주제 수정').click();
  await button('대본 붙여넣기').click();
  await page.getByLabel('대본', {exact: true}).fill('첫 문장입니다. 둘째 문장입니다.\n\n그날 기온은 3.5도였습니다.');
  await look('topic-paste');
  await button('이 대본으로 시작').click();
  await ready('직접 붙여넣은 대본');
  await look('script-pasted');
  assert.equal((await data()).script.lines.length, 3);
});
