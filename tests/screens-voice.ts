import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import {after, before, test} from 'node:test';
import type {Page} from 'playwright-core';
import {open} from './browser.ts';
import {fakeVoices, OTHER_KEYS, speech, VOICE_KEYS} from './fake-voice.ts';
import {ready, type Ready} from './ready.ts';
import {removeFolder, startApp} from './start-app.ts';

/** 목소리 메뉴와 내 목소리 더빙. 마이크에는 지어낸 파형을 넣고, 회사는 가짜다 */
const PORT = 24440;
let r: Ready, app: Ready['app'], fake: Awaited<ReturnType<typeof fakeVoices>>, screen: Awaited<ReturnType<typeof open>>, page: Page, id = '';
const data = async () => (await app.call('GET', `/projects/${id}`)).body, voices = async () => (await app.call('GET', '/my-voices')).body.voices;
const look = (name: string) => screen.look(name), button = (name: string | RegExp) => screen.button(name), shown = (text: string | RegExp) => page.getByText(text).first().waitFor();
const expectStatus = (...status: number[]) => { assert.deepEqual(screen.wrong.filter((w) => !status.some((s) => w.includes(`status of ${s}`))), []); screen.wrong.length = 0; };

before(async () => {
  fake = await fakeVoices();
  r = await ready(PORT, {lines: 5});
  id = r.base;
  fs.writeFileSync(path.join(r.dir, 'ai.json'), JSON.stringify(fake.hosts));
  fs.writeFileSync(path.join(r.dir, 'mic.wav'), speech(40, {rate: 48000, loud: 0.36}));
  fs.writeFileSync(path.join(r.dir, 'phone.wav'), speech(80, {rate: 48000, loud: 0.36}));
  fs.writeFileSync(path.join(r.dir, 'bad.wav'), speech(30, {noise: 0.05, clip: 6}));
  await r.app.kill();
  app = await startApp(r.dir, PORT);
  screen = await open(app.url, ['--use-fake-ui-for-media-stream', '--use-fake-device-for-media-stream', `--use-file-for-fake-audio-capture=${path.join(r.dir, 'mic.wav')}`]);
  page = screen.page;
  // 연 마이크를 모두 적어 둔다. rate를 적으면 무선 이어폰처럼 그 표본율의 마이크인 척한다
  await page.addInitScript(() => {
    const w = window as unknown as {mics: MediaStreamTrack[]; rate?: number}, real = navigator.mediaDevices.getUserMedia.bind(navigator.mediaDevices);
    w.mics = [];
    navigator.mediaDevices.getUserMedia = async (o) => { const s = await real(o), track = s.getAudioTracks()[0]!, was = track.getSettings.bind(track); track.getSettings = () => ({...was(), ...(w.rate && {sampleRate: w.rate})}); w.mics.push(track); return s; };
  });
});
const mics = () => page.evaluate(() => (window as unknown as {mics: MediaStreamTrack[]}).mics.map((t) => t.readyState)), stay = () => page.getByRole('dialog').getByRole('button', {name: '계속하기'}).click(), off = () => page.getByRole('dialog').getByRole('button', {name: '저장하지 않고 나가기'}).click();
after(async () => { await screen?.browser.close(); await app?.kill(); await fake?.close(); if (r) removeFolder(r.dir); });

test('왼쪽 메뉴에서 들어가 마이크로 녹음하고, 듣고, 확인한 뒤 저장한다', async () => {
  await page.goto(app.url);
  await page.getByRole('link', {name: '목소리', exact: true}).click();
  await shown('내 목소리로 대본을 읽게 합니다');
  await look('voices-first');
  await button('내 목소리 추가').click();
  await shown('먼저 녹음해 주세요');
  await look('voice-record');
  await button('녹음 시작').click();
  await page.waitForFunction(() => Number(document.querySelector('[role=meter]')?.getAttribute('aria-valuenow')) > 40);
  await look('voice-recording');
  await page.waitForTimeout(15_000);
  await button('녹음 끝내기').click();
  await shown(/초 녹음했습니다/);
  assert.ok(await button('검사하고 저장').isDisabled(), '이름과 확인이 있어야 한다');
  await page.getByLabel('목소리 이름').fill('내 차분한 목소리');
  await page.getByLabel('이 녹음은 내 목소리입니다').check();
  await look('voice-ready');
  await button('닫기').click();
  await page.getByRole('dialog').getByRole('button', {name: '계속하기'}).click();
  await button('검사하고 저장').click();
  await page.getByRole('option', {name: '내 차분한 목소리'}).waitFor();
  const [v] = await voices();
  assert.deepEqual([v.source, v.script, v.owner, v.measured.rate >= 44100, v.measured.clips, v.measured.spoken > 10], ['record', 'one', 'self', true, 0, true], JSON.stringify(v.measured));
  assert.equal(fake.got.length, 0, '밖으로 보내지 않았다');
  await look('voice-saved');
});

test('녹음 시작을 두 번 눌러도 마이크는 하나만 켜고, 녹음 중에 나가려 하면 먼저 묻는다', async () => {
  await button('내 목소리 추가').click();
  const had = (await mics()).length;
  await button('녹음 시작').evaluate((b) => { (b as HTMLButtonElement).click(); (b as HTMLButtonElement).click(); });
  await button('녹음 끝내기').waitFor();
  await page.waitForTimeout(500);
  assert.deepEqual((await mics()).slice(had), ['live']);
  for (const go of [button('닫기'), button('파일 올리기'), page.getByRole('link', {name: '설정', exact: true})]) {
    await go.click();
    await page.getByRole('dialog').getByText(/녹음을 멈추고, 녹음한 것이 사라집니다/).waitFor();
    await look('voice-leaving');
    await stay();
    assert.ok(await button('녹음 끝내기').isVisible(), '계속 녹음한다');
  }
  await page.getByRole('link', {name: '설정', exact: true}).click();
  await off();
  await page.waitForURL('**/settings');
  assert.ok((await mics()).every((s) => s === 'ended'), '나가면 마이크를 끈다');
  await page.getByRole('link', {name: '목소리', exact: true}).click();
  await button('내 목소리 추가').click();
  await button('닫기').click();
  await button('내 목소리 추가').waitFor();
});

test('무선 이어폰처럼 낮은 품질로 들어온 녹음은 그 품질로 저장하고 알린다', async () => {
  await page.evaluate(() => { (window as unknown as {rate?: number}).rate = 16000; });
  await button('내 목소리 추가').click();
  await button('녹음 시작').click();
  await button('녹음 끝내기').waitFor();
  await page.waitForTimeout(13_000);
  await button('녹음 끝내기').click();
  await page.getByLabel('목소리 이름').fill('무선 이어폰');
  await page.getByLabel('이 녹음은 내 목소리입니다').check();
  await button('검사하고 저장').click();
  await page.getByRole('option', {name: '무선 이어폰'}).waitFor();
  assert.equal((await voices()).find((v: any) => v.name === '무선 이어폰').measured.rate, 16000);
  await shown('16kHz');
  await look('voice-wireless');
  await page.evaluate(() => { delete (window as unknown as {rate?: number}).rate; });
  await button('삭제').click();
  await page.getByRole('dialog').getByRole('button', {name: '삭제', exact: true}).click();
  await page.getByRole('option', {name: '무선 이어폰'}).waitFor({state: 'detached'});
});

test('파일을 올리면 검사하고, 찢어지고 시끄러운 녹음은 다시 녹음하라고 한다. 소리가 아니면 까닭이 창에 남는다', async () => {
  const add = async (file: string, name: string) => {
    await button('내 목소리 추가').click();
    await button('파일 올리기').click();
    await page.getByLabel('녹음 파일').setInputFiles(path.join(r.dir, file));
    await page.getByLabel('목소리 이름').fill(name);
    await page.getByRole('radio', {name: '허락받은 다른 사람의 목소리'}).click();
    await page.getByLabel(/허락을 받았습니다/).check();
  };
  fs.writeFileSync(path.join(r.dir, 'note.wav'), '소리가 아닌 글입니다. 이름만 WAV입니다.');
  await add('note.wav', '시끄러운 녹음');
  await button('검사하고 저장').click();
  await page.getByRole('alert').getByText('사용할 수 없는 녹음 파일입니다').waitFor();
  expectStatus(415);
  await page.getByLabel('녹음 파일').setInputFiles(path.join(r.dir, 'bad.wav'));
  assert.equal(await page.getByRole('alert').filter({hasText: /./}).count(), 0, '다른 파일을 고르면 앞의 까닭은 사라진다');
  await look('voice-file');
  await button('검사하고 저장').click();
  await shown('다시 녹음해야 합니다');
  assert.equal(await page.getByRole('group', {name: 'Qwen'}).getByRole('button', {name: '목소리 만들기'}).isDisabled(), true);
  await look('voice-bad');
  await button('삭제').click();
  await page.getByRole('dialog').getByRole('button', {name: '삭제', exact: true}).click();
  await page.getByRole('option', {name: '시끄러운 녹음'}).waitFor({state: 'detached'});
  await add('phone.wav', '아주 긴 이름을 붙인 휴대폰 녹음 목소리');
  await button('검사하고 저장').click();
  await shown('녹음 검사를 통과했습니다');
  await look('voice-good');
});

test('어디로 무엇이 가는지 보고 확인 둘을 켜야 보낸다. 키가 없으면 그 자리에서 받는다', async () => {
  const qwen = page.getByRole('group', {name: 'Qwen'}), box = page.getByRole('dialog');
  await qwen.getByRole('button', {name: '목소리 만들기'}).click();
  await box.getByText('알리바바 클라우드의 싱가포르 서버').waitFor();
  await box.getByLabel(/^Qwen API 키/).waitFor();
  await look('send-key');
  await box.getByLabel(/^Qwen API 키/).fill(VOICE_KEYS.qwen);
  await page.keyboard.press('Enter');
  await box.getByLabel(/^Qwen API 키/).waitFor({state: 'detached'});
  const go = box.getByRole('button', {name: '보내고 목소리 만들기'});
  assert.ok(await go.isDisabled());
  await box.getByLabel(/녹음을 들어 보았고/).check();
  assert.ok(await go.isDisabled(), '하나만으로는 보내지 않는다');
  await box.getByLabel(/허락을 받았고/).check();
  await look('send-ready');
  assert.equal(fake.got.filter((g) => g.body?.input?.action === 'create_voice').length, 0);
  fake.plan.push('badAudio');
  await go.click();
  await box.getByRole('alert').getByText(/녹음을 받지 않았습니다/).waitFor();
  expectStatus(400);
  await look('send-failed');
  await go.click();
  await qwen.getByText('사용 가능').waitFor();
  // 읽어 보기 전에는 더빙 목록에서 원본 녹음이 들린다고 적는다
  await page.goto(`${app.url}/p/${id}/script`);
  await page.getByRole('tab', {name: '더빙'}).click();
  if (await button('목소리 변경').count()) await button('목소리 변경').click();
  await button(/^아주 긴 이름을 붙인 휴대폰 녹음 목소리 원본 녹음 듣기$/).waitFor();
  await look('dub-original');
  await page.goto(`${app.url}/voices`);
  // 쓸 수 있는 목소리도 상태를 확인할 수 있다
  await qwen.getByRole('button', {name: '상태 확인'}).click();
  await shown('목소리를 사용할 수 있습니다');
  // 한 문장을 들어 본다
  await qwen.getByRole('button', {name: /한 문장 읽기$/}).click();
  await box.getByText('사용할 금액을 확인해 주세요').waitFor();
  expectStatus(402);
  await look('try-pay');
  await box.getByRole('button', {name: /로 시작$/}).click();
  await qwen.getByRole('button', {name: 'Qwen-Audio 3.1 Flash로 읽은 목소리 듣기'}).waitFor();
  await look('voice-on');
  // 다시 읽으면 다른 주소라 앞의 음성이 캐시에서 나오지 않는다. 화면을 다시 열어도 같다
  const tries: string[] = [], hear = async () => { await page.reload(); const wait = page.waitForRequest((q) => q.url().includes('/try/qwen/') && q.method() === 'GET'); await qwen.getByRole('button', {name: 'Qwen-Audio 3.1 Flash로 읽은 목소리 듣기'}).click(); tries.push((await wait).url()); };
  await hear();
  await qwen.getByRole('button', {name: /한 문장 읽기$/}).click();
  await box.getByRole('button', {name: /로 시작$/}).click();
  await box.waitFor({state: 'detached'});
  await page.waitForTimeout(500);
  expectStatus(402);
  await hear();
  assert.notEqual(tries[0], tries[1]);
});

test('내 목소리로 더빙한다: 금액을 보고 취소하면 보내지 않고, 시작하면 끝까지 읽는다', async () => {
  await page.goto(`${app.url}/p/${id}/script`);
  await page.getByRole('tab', {name: '더빙'}).click();
  await button('목소리 변경').click();
  await page.getByRole('radio', {name: '아주 긴 이름을 붙인 휴대폰 녹음 목소리'}).click();
  await shown(/남은 문장의 예상 비용은 0\.01달러 미만/);
  await look('dub-mine');
  const start = button('전체 다시 더빙'), spoken = () => fake.got.filter((g) => g.path.endsWith('SpeechSynthesizer')).length, before = spoken(), box = page.getByRole('dialog');
  await start.click();
  await box.getByText('사용할 금액을 확인해 주세요').waitFor();
  expectStatus(402);
  await look('dub-pay');
  await box.getByRole('button', {name: '취소'}).click();
  await shown(/요금은 나가지 않았습니다/);
  assert.equal(spoken(), before);
  await start.click();
  await box.getByRole('button', {name: /로 시작$/}).click();
  for (let i = 0; i < 200 && !((await data()).view.dubbed && (await data()).job.state === 'done'); i++) await page.waitForTimeout(100);
  const p = await data();
  assert.deepEqual([p.view.dubbed, p.job.state, spoken() - before], [true, 'done', 5]);
  expectStatus(402);
  await page.reload();
  await page.waitForTimeout(400);
  await look('dub-done');
  // 되돌리는 사이에 온 새 상태를 놓치지 않는다. 저장의 답을 늦춰, 새로 받는 중에 답이 오게 한다
  const stale = () => page.getByText('음성 다시 만들기 필요').count(), undo = () => page.keyboard.press('Control+z');
  await page.getByRole('tab', {name: '더빙'}).click();
  await button('목소리 변경').click();
  await page.getByRole('radio', {name: '남성 목소리', exact: true}).click();
  await button('문장별 음성 보기').click();
  await shown('음성 다시 만들기 필요');
  await page.waitForTimeout(1000);
  await page.route(`**/api/projects/${id}`, async (route) => { const get = route.request().method() === 'GET', res = await route.fetch(); await page.waitForTimeout(get ? 1500 : 600); await route.fulfill({response: res}).catch(() => {}); });
  await page.locator('body').click({position: {x: 700, y: 8}});
  await undo();
  await page.waitForTimeout(4000);
  assert.equal(await stale(), 0);
  await page.unroute(`**/api/projects/${id}`);
});

test('완성 화면은 누구의 목소리인지에 맞춰 유튜브 안내와 설명 글을 적는다', async () => {
  const p = await data(), folder = path.dirname(r.file(id, 'scenes'));
  fs.mkdirSync(path.join(folder, 'render'), {recursive: true});
  fs.copyFileSync(path.join(import.meta.dirname, '../src/web/sample/clip-launch.mp4'), path.join(folder, 'render/film.mp4'));
  fs.writeFileSync(path.join(folder, 'render/film.json'), JSON.stringify({v: 1, from: p.view.film.from, seconds: p.view.total, frames: Math.round(p.view.total * 30), size: 1000, made: new Date().toISOString(), way: 'web', why: null, took: 12, problems: [], measured: {}, credits: p.credits, parts: []}));
  await page.goto(`${app.url}/p/${id}/done`);
  await shown('다른 사람의 목소리를 복제한 영상입니다');
  await shown('음성은 허락받은 사람의 목소리를 복제한 AI로 만들었습니다.');
  await look('done-allowed');
  const {voice} = p.project;
  await app.call('PATCH', `/projects/${id}`, {voice: {...voice, mine: {...voice.mine, owner: 'self'}}});
  await shown(/유튜브가 AI 사용을 표시하지 않아도 되는 예/);
  await shown('음성은 제 목소리를 복제한 AI로 만들었습니다.');
  assert.equal((await data()).view.film.from, p.view.film.from, '누구의 목소리인지만 바꾸면 영상을 다시 만들지 않는다');
  await look('done-self');
});

test('마이크를 막으면 까닭과 다른 방법을 알려 준다', async () => {
  const other = await open(app.url);
  await other.page.goto(`${app.url}/voices`);
  await other.button('내 목소리 추가').click();
  await other.button('녹음 시작').click();
  await other.page.getByText(/마이크를 사용할 수 없습니다|연결된 마이크가 없습니다/).first().waitFor();
  await other.look('mic-denied');
  await other.browser.close();
});

test('다른 계정의 키로는 지웠다고 하지 않고, 찾지 못한 기록은 이용자가 지운다', async () => {
  await page.goto(`${app.url}/voices`);
  await page.getByRole('option', {name: '내 차분한 목소리'}).click();
  const qwen = page.getByRole('group', {name: 'Qwen'}), box = page.getByRole('dialog'), before = fake.state.qwen.size, v = (await voices()).find((x: any) => x.name === '내 차분한 목소리');
  await app.call('POST', `/my-voices/${v.id}/clones`, {maker: 'qwen', model: 'qwen-audio-3.1-tts-flash', heard: true, agreed: true});
  await app.call('PUT', '/settings/keys', {name: 'qwen', key: OTHER_KEYS.qwen});
  await page.reload();
  await page.getByRole('option', {name: '내 차분한 목소리'}).click();
  await qwen.getByRole('button', {name: '회사에서 삭제'}).click();
  await box.getByRole('button', {name: '삭제', exact: true}).click();
  await shown(/만들 때와 다른 API 키입니다/);
  screen.wrong.length = 0;
  await qwen.getByRole('button', {name: '상태 확인'}).click();
  await qwen.getByText(/찾지 못했습니다.*남아 있을 수 있습니다/).waitFor();
  assert.equal(await qwen.getByText('사용 가능').count(), 0);
  await look('voice-lost');
  await qwen.getByRole('button', {name: '기록 삭제'}).click();
  await box.getByText(/다른 계정에 남아 있을 수 있습니다/).waitFor();
  await look('voice-forget');
  await box.getByRole('button', {name: '기록만 삭제'}).click();
  await qwen.getByRole('button', {name: '목소리 만들기'}).waitFor();
  assert.equal(fake.state.qwen.size, before + 1, '앞의 계정에는 남아 있다');
  for (const [remote, tag] of [...fake.state.qwen].slice(before)) { void tag; fake.state.qwen.delete(remote); }
  await app.call('PUT', '/settings/keys', {name: 'qwen', key: VOICE_KEYS.qwen});
});

test('사용량에 회사와 글자 수가 나오고, 회사에서 지우지 못하면 이 PC에서만 지울지 고른다', async () => {
  await page.goto(`${app.url}/settings`);
  await shown('내 목소리 더빙');
  await page.getByText('내 목소리 더빙').first().scrollIntoViewIfNeeded();
  await look('voice-usage');
  await page.goto(`${app.url}/voices`);
  await page.getByRole('option', {name: '아주 긴 이름을 붙인 휴대폰 녹음 목소리'}).click();
  await button('삭제').click();
  const box = page.getByRole('dialog');
  fake.plan.push('busy');
  await box.getByRole('button', {name: '삭제', exact: true}).click();
  await box.getByRole('alert').getByText(/Qwen에서 목소리를 삭제하지 못했습니다/).waitFor();
  expectStatus(500);
  await look('remove-failed');
  await box.getByRole('button', {name: '이 PC에서만 삭제'}).click();
  await shown('회사에 목소리가 남아 있습니다');
  await look('voice-left');
  await page.getByRole('group', {name: 'Qwen'}).getByRole('button', {name: '회사에서 삭제'}).click();
  await box.getByRole('button', {name: '삭제', exact: true}).click();
  await page.getByRole('option', {name: '아주 긴 이름을 붙인 휴대폰 녹음 목소리'}).waitFor({state: 'detached'});
  assert.equal(fake.state.qwen.size, 0);
});
