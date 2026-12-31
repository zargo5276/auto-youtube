import assert from 'node:assert/strict';
import fs from 'node:fs';
import http from 'node:http';
import type {AddressInfo} from 'node:net';
import path from 'node:path';
import {after, before, test} from 'node:test';
import react from '@vitejs/plugin-react';
import {chromium, type Browser, type Page} from 'playwright-core';
import {build} from 'vite';
import {FIRST_TEMPLATE, type Template} from '../src/schema.ts';
import {checkLayout} from '../src/server/check.ts';
import {locate, shapeOf} from '../src/server/map.ts';
import type {FilmProps} from '../src/video/Film.tsx';
import {type Asset, type Orientation} from '../src/video/input.ts';
import {type FrameLayout, type TextBox} from '../src/video/layout.ts';
import {channelOf} from '../src/video/template.ts';
import {buildTimeline, timesOf} from '../src/video/timeline.ts';
import {tempFolder} from './start-app.ts';

/** 진짜 글꼴로 그려 글자의 자리를 잰다. 배치 셋, 가로와 세로, 자막 크기마다 긴 자막이 나가거나 겹치지 않는지 본다 */
const dir = tempFolder(), shots = process.env.SHOTS;
let server: http.Server, browser: Browser;
const wrong: string[] = [];
before(async () => {
  await build({root: path.join(import.meta.dirname, 'film'), logLevel: 'error', configFile: false, plugins: [react()], build: {modulePreload: {polyfill: false}, outDir: path.join(dir, 'film'), emptyOutDir: true}});
  server = http.createServer((req, res) => {
    const file = path.join(dir, 'film', req.url === '/' ? 'index.html' : path.basename(req.url!) === req.url!.slice(1) ? req.url! : `assets/${path.basename(req.url!)}`);
    res.writeHead(200, {'content-type': {'.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css'}[path.extname(file)] ?? 'application/octet-stream'}).end(fs.existsSync(file) ? fs.readFileSync(file) : '');
  });
  await new Promise<void>((done) => server.listen(0, '127.0.0.1', done));
  browser = await chromium.launch({channel: 'msedge'});
});
async function openPage() {
  const page = await browser.newPage({viewport: shots ? {width: 1920, height: 1920} : {width: 100, height: 100}});
  page.on('pageerror', (e) => wrong.push(e.message));
  await page.goto(`http://127.0.0.1:${(server.address() as AddressInfo).port}/`);
  await page.evaluate(() => (window as unknown as {ready: Promise<unknown>}).ready);
  return page;
}
after(async () => { await browser?.close(); server?.close(); fs.rmSync(dir, {recursive: true, force: true}); });

const SAID = [
  '로켓은 그 빵까지 싣고 떠올랐습니다.', '하지만 의회가 화를 냈고, 다음 비행부터 규칙이 생겼습니다.',
  '영은 그 뒤로도 다섯 번이나 더 우주에 갔고, 마지막에는 우주왕복선의 첫 비행을 이끌었으며 그 뒤에도 오랫동안 우주국에서 일했습니다.', '밀리초단위로계산된오스트레일리아우주비행관제센터의 기록입니다.',
  '이 지도가 그곳입니다.', '원문에는 이렇게 적혀 있습니다.', '옮기면 이런 뜻입니다.', '숫자로 보면 이렇습니다.',
];
const pixel = 'data:image/gif;base64,R0lGODlhAQABAIAAAAAAAP///ywAAAAAAQABAAACAUwAOw==', LONG_CREDIT = 'Internet Archive Book Images and the National Library of Somewhere Far Away, Wikimedia Commons, CC BY 4.0';
const place = locate({country: 'France', region: '', place: 'Paris', region_label: '프랑스', place_label: '파리'})!;
const ASSETS: Record<string, Asset> = {
  photo: {kind: 'photo', credit: 'NASA S65-23485', src: pixel, width: 1200, height: 900}, credited: {kind: 'photo', credit: LONG_CREDIT, src: pixel, width: 900, height: 1200},
  map: {kind: 'map', credit: '지도 자료 Natural Earth', region: {text: place.region_label, at: place.region_at}, point: {text: place.place_label, at: place.point_at!}, from: place.from, to: place.to},
  document: {kind: 'document', credit: 'NASA History', heading: 'NASA History', before: 'Starting with Gemini IV, flight crews had to present a list of items they planned to take on their missions. ', highlight: 'Prohibited items naturally included sandwiches', after: ', and every later crew had to follow the same written rule before launch …', original: null},
  translated: {kind: 'document', credit: '에펠탑 공식 사이트', heading: '에펠탑 공식 사이트', before: '', highlight: '귀스타브 에펠은 1910년 1월 1일부터 70년 더 사용권을 연장받았다', after: '', original: 'Gustave Eiffel was granted an extension to his concession for another 70 years, starting on 1st January 1910'},
  number: {kind: 'number', credit: 'NASA History, NASA Gemini III', label: '샌드위치를 먹고 이야기한 시간', value: '1만 7,551초'},
};
const PICKS = ['photo', 'credited', 'photo', 'credited', 'map', 'document', 'translated', 'number'];

async function problems(page: Page, t: Template, orientation: Orientation, name: string) {
  const {lines, total} = timesOf(SAID.map((text, i) => ({id: `0${i}`, text, seconds: Math.max(2, text.length / 7), gap: 0.3})));
  const timeline = buildTimeline(lines, total, lines.map((l, i) => ({id: `${l.id}a`, line_id: l.id, text: l.text, pick: PICKS[i]!, motion: 'in', transition: {kind: 'dis', seconds: 0.5}, shift: 0, start: 0, focus: null, insert: null, caption: {text: null, split: null, breaks: [null, null]}})));
  // 필름 질감은 글자의 자리와 관계없고 그리는 데 오래 걸린다
  const channel = channelOf({...t, grain: Boolean(shots)}, orientation), props: FilmProps = {channel, orientation, timeline, assets: ASSETS, maps: {map: shapeOf(place)!}, narration: [], logo: t.logo.kind === 'image' ? pixel : null}, layout: FrameLayout[] = [];
  const frames = (await page.evaluate((p) => (window as unknown as {open(p: FilmProps): number[]}).open(p), props)).sort((a, b) => a - b);
  for (const frame of frames) {
    const texts = await page.evaluate((f) => (window as unknown as {draw(f: number): Promise<TextBox[]>}).draw(f), frame);
    layout.push({frame, texts});
    if (shots) await page.screenshot({path: path.join(shots, `film-${name}-${frame}.jpg`), type: 'jpeg', quality: 60, clip: {x: 0, y: 0, width: orientation === 'landscape' ? 1920 : 1080, height: orientation === 'landscape' ? 1080 : 1920}});
  }
  return checkLayout(layout, timeline, ASSETS, channel, orientation).map((p) => `${name} ${p.check} | ${p.where} | ${p.message}`);
}

for (const layout of ['full', 'paper', 'side'] as const) {
  test(`${layout}: 글자 크기와 가로, 세로를 바꿔도 글자가 나가거나 겹치지 않는다`, async () => {
    const found: string[] = [], page = await openPage();
    for (const orientation of ['landscape', 'portrait'] as const) for (const caption_size of [1, 1.15]) {
      found.push(...await problems(page, {...FIRST_TEMPLATE, layout, caption_size, logo: {...FIRST_TEMPLATE.logo, kind: 'text', text: '열두글자짜리로고이름입니다'.slice(0, 12)}}, orientation, `${layout}-${orientation}-${caption_size}`));
    }
    for (const orientation of ['landscape', 'portrait'] as const) for (const corner of ['tr', 'bl', 'br'] as const) {
      found.push(...await problems(page, {...FIRST_TEMPLATE, layout, caption_size: 1.15, logo: {kind: 'image', text: '', file: '0123456789abcdef-300x150.png', corner, width: 12, opacity: 100}}, orientation, `${layout}-${orientation}-${corner}`));
    }
    assert.deepEqual(found, []);
    assert.deepEqual(wrong, []);
  });
}
