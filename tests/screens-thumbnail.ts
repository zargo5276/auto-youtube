import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import {after, before, test} from 'node:test';
import type {Page} from 'playwright-core';
import {LENGTHS} from '../src/schema.ts';
import {open} from './browser.ts';
import {finished, markDone} from './finished.ts';
import {faint, wide} from './look-at.ts';
import {ready, type Ready} from './ready.ts';
import {removeFolder} from './start-app.ts';

/** 완성 화면의 썸네일. 그림은 브라우저가 그리고 AI는 부르지 않는다 */
const SAMPLE = path.join(import.meta.dirname, '../samples/space-sandwich/assets'), shots = process.env.SHOTS;
let r: Ready, screen: Awaited<ReturnType<typeof open>>, page: Page, long = '', short = '';
/** 시험의 작은 사진을 실제 사진과 그 사진의 눈길 자리로 바꾼다. 얼굴이 잘리지 않는지 눈으로 볼 수 있다 */
const SHAPES: [string, number, number][] = [], sample = (name: string) => JSON.parse(fs.readFileSync(path.join(SAMPLE, `../${name}.json`), 'utf8'));
const FOCUS = new Map<string, [number, number]>(sample('media').media.flatMap((m: any) => { const at = sample('scenes').scenes.find((x: any) => x.pick === m.id)?.focus; return m.file && at ? [[m.file, at]] : []; }));
async function dress(id: string) {
  const dir = path.join(r.app.data, 'projects', id, 'assets');
  let i = 0;
  const now = (await r.get(id)).scenes.scenes.map((x: any) => x.pick), focus = new Map<string, [number, number] | null>();
  // 영상에 쓴 것부터 입혀 서로 다른 사진이 나온다
  r.change(id, 'media', (d) => { for (const m of d.media.toSorted((a: any, b: any) => Number(now.includes(b.id)) - Number(now.includes(a.id)))) if (m.kind === 'photo' && m.file && !m.drawn) { const [name, width, height] = SHAPES[i++ % SHAPES.length]!; m.file = `${m.id}-real.jpg`; Object.assign(m, {width, height}); focus.set(m.id, FOCUS.get(name) ?? null); fs.copyFileSync(path.join(SAMPLE, name), path.join(dir, m.file)); if (m.thumb) fs.copyFileSync(path.join(SAMPLE, name), path.join(dir, '../thumbs', m.thumb)); } });
  r.change(id, 'scenes', (d) => { for (const x of d.scenes) if (focus.has(x.pick)) x.focus = focus.get(x.pick); });
}
before(async () => {
  const {sizeOf} = await import('./look-at.ts');
  for (const name of fs.readdirSync(SAMPLE).filter((f) => f.endsWith('.jpg')).slice(0, 8)) { const {width, height} = sizeOf(fs.readFileSync(path.join(SAMPLE, name))); SHAPES.push([name, width, height]); }
  r = await ready(24471, {lines: 6, find: true});
  long = await finished(r, 9);
  await dress(long);
  short = await finished(r, 9);
  await dress(short);
  r.change(short, 'project', (d) => { d.format = 'short'; d.target_seconds = LENGTHS.short[0]; d.title = '주머니 속 샌드위치'; });
  await markDone(r, long);
  await markDone(r, short);
  screen = await open(r.app.url);
  page = screen.page;
});
after(async () => { await screen?.browser.close(); await r?.app.kill(); if (r) removeFolder(r.dir); });

const proofs = () => page.getByRole('group', {name: '썸네일 안'}).getByRole('button');
/** 모든 그림이 지금 값으로 그려졌다 */
const drawn = async () => { await page.waitForFunction(() => { const all = [...document.querySelectorAll<HTMLCanvasElement>('[class*=thumbs] canvas')]; return all.length === 5 && all.every((c) => c.dataset.ready) && !document.querySelector('[class*=lost]'); }); await page.waitForTimeout(250); };
const go = async (id: string) => { await page.goto(`${r.app.url}/p/${id}/done`); await page.getByRole('tab', {name: '썸네일'}).click(); await drawn(); };
const saved = async (id: string) => (await r.get(id)).project.thumbnail;
const until = async (yes: () => Promise<boolean>, what: string) => { for (let i = 0; i < 80; i++) { if (await yes()) return; await page.waitForTimeout(100); } assert.fail(what); };
const pixels = (n: number) => page.locator('[class*=proofs] canvas').nth(n).evaluate((c: HTMLCanvasElement) => c.toDataURL());
async function get(name: string) {
  const [d] = await Promise.all([page.waitForEvent('download'), screen.button(name).click()]), file = fs.readFileSync((await d.path())!);
  if (shots) fs.writeFileSync(path.join(shots, `받은-${Date.now()}-${d.suggestedFilename()}`), file);
  return {file, name: d.suggestedFilename()};
}
/** 잘리지 않은 전체 모습을 남긴다 */
const tall = async (name: string, width: number) => { if (!shots) return; await page.setViewportSize({width, height: 2600}); await page.waitForTimeout(300); await page.locator('[class*=thumbs]').screenshot({path: path.join(shots, `${name}-${width}-whole.png`)}); await page.setViewportSize({width, height: 900}); };
const look = async (name: string) => { await page.waitForTimeout(500); await screen.look(name); await tall(name, 1440); assert.deepEqual(await faint(page), []); };
const phone = async (name: string) => { await page.setViewportSize({width: 390, height: 844}); await page.waitForTimeout(200); assert.deepEqual(await wide(page), []); await screen.shot(name, 390); await tall(name, 390); await page.setViewportSize({width: 1440, height: 900}); };

test('안 셋이 서로 다르게 나오고, 고른 안의 글과 사진과 자리를 고치면 저장된다', async () => {
  await go(long);
  assert.equal(await proofs().count(), 3);
  const first = await Promise.all([0, 1, 2].map(pixels));
  assert.equal(new Set(first).size, 3, first.map((x) => `${x.length} ${x.slice(0, 40)}`).join());
  // 탭을 누르면 그림과 다운로드 버튼 둘이 타임라인에 가리지 않고 한 화면에 보인다
  await page.waitForTimeout(600);
  const covered = await page.evaluate(() => [...document.querySelectorAll('[class*=thumbs] [class*=big] canvas, [class*=thumbs] [class*=get] button')].slice(0, 3).filter((e) => { const b = e.getBoundingClientRect(); return [b.top + 2, b.bottom - 2].some((y) => !e.contains(document.elementFromPoint(b.left + b.width / 2, y))); }).map((e) => e.textContent || '그림'));
  assert.deepEqual(covered, []);
  await look('thumb-long');
  await phone('thumb-long');
  const calls = r.calls('script').length, before = await pixels(1);
  await proofs().nth(1).click();
  await page.getByLabel('썸네일 제목').fill('주머니 속\n샌드위치');
  await page.getByRole('group', {name: '글자 자리'}).getByRole('button', {name: '오른쪽'}).click();
  const photos = page.getByRole('group', {name: '썸네일의 사진'}).getByRole('button'), other = photos.and(page.locator('[aria-pressed=false]')).first();
  await other.focus();
  await page.keyboard.press('Enter');
  await until(async () => { const s = await saved(long); return s?.layout === 'half' && s.text === '주머니 속\n샌드위치' && s.looks.half?.spot === 'b' && s.looks.half.media !== null; }, '고친 것이 저장된다');
  await drawn();
  assert.notEqual(await pixels(1), before);
  await look('thumb-half');
  await page.reload();
  await page.getByRole('tab', {name: '썸네일'}).click();
  await drawn();
  assert.equal(await page.getByLabel('썸네일 제목').inputValue(), '주머니 속\n샌드위치');
  assert.equal(await proofs().nth(1).getAttribute('aria-pressed'), 'true');
  assert.equal(r.calls('script').length, calls);
});

test('받은 JPG와 PNG는 1280×720이고 2MB를 넘지 않는다', async () => {
  const {sizeOf} = await import('./look-at.ts');
  for (const want of ['JPG', 'PNG']) for (const n of [0, 1, 2]) {
    await proofs().nth(n).click();
    await drawn();
    const {file, name} = await get(`${want} 다운로드`);
    assert.ok(file.length <= 2_000_000, `${name} ${file.length}`);
    assert.deepEqual(sizeOf(file), {width: 1280, height: 720});
    assert.match(name, /^우주로 간 샌드위치의 모든 것 썸네일\.(jpg|png)$/);
  }
});

test('글이 길어 작아지면 알리고, 처음 내용으로 되돌린다', async () => {
  await proofs().nth(1).click();
  await page.getByLabel('썸네일 제목').fill('우주비행사가 주머니에 몰래 숨겨 간 샌드위치 하나 때문에 생긴 규칙');
  await page.getByText('휴대폰에서는 글자가 작아 읽기 어렵습니다').waitFor();
  await screen.button('처음 내용으로').click();
  await until(async () => (await saved(long)) === null, '처음 값으로 돌아간다');
  await page.getByText('줄을 나누고 싶은 곳에서 Enter를 누르세요').waitFor();
});

test('고칠 수 없는 사진만 있으면 까닭을 말하고 그리지 않는다', async () => {
  r.change(long, 'media', (d) => { for (const m of d.media) m.license = 'CC BY-ND 4.0'; });
  await page.goto(`${r.app.url}/p/${long}/done`);
  await page.getByRole('tab', {name: '썸네일'}).click();
  await page.getByText('썸네일에 쓸 사진이 없습니다').waitFor();
  assert.equal(await page.locator('canvas').count(), 0);
  await screen.look('thumb-none');
});

test('쇼츠는 세로로 만든다', async () => {
  const {sizeOf} = await import('./look-at.ts');
  await go(short);
  await look('thumb-short');
  await phone('thumb-short');
  for (const n of [0, 1, 2]) { await proofs().nth(n).click(); await drawn(); const {file} = await get('JPG 다운로드'); assert.ok(file.length <= 2_000_000); assert.deepEqual(sizeOf(file), {width: 1080, height: 1920}); }
});
