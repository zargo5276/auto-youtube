import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import {after, before, test} from 'node:test';
import {FIRST_LOOK, LIMITS, spotOf} from '../src/look.ts';
import type {Look} from '../src/schema.ts';
import {checkLayout} from '../src/server/check.ts';
import {locate, shapeOf} from '../src/server/map.ts';
import type {FilmProps} from '../src/video/Film.tsx';
import {SIZE, type Asset, type Orientation} from '../src/video/input.ts';
import {checkedFrame, type FrameLayout} from '../src/video/layout.ts';
import {channelOf, SAFE} from '../src/video/template.ts';
import {buildTimeline, timesOf} from '../src/video/timeline.ts';
import {filmPage, offOf, type Film} from './film-page.ts';
import {tempFolder} from './start-app.ts';

/** 진짜 글꼴로 그려 글자의 자리를 잰다. 가로와 세로, 자막 크기마다 긴 자막이 나가거나 겹치지 않는지 본다 */
const dir = tempFolder(), shots = process.env.SHOTS;
let film: Film;
before(async () => { film = await filmPage(dir, {big: true}); });
after(async () => { await film?.close(); fs.rmSync(dir, {recursive: true, force: true}); });

const SAID = [
  '로켓은 그 빵까지 싣고 떠올랐습니다.', '하지만 의회가 화를 냈고, 다음 비행부터 규칙이 생겼습니다.',
  '영은 그 뒤로도 다섯 번이나 더 우주에 갔고, 마지막에는 우주왕복선의 첫 비행을 이끌었으며 그 뒤에도 오랫동안 우주국에서 일했습니다.', '밀리초단위로계산된오스트레일리아우주비행관제센터의 기록입니다.',
  '이 지도가 그곳입니다.', '원문에는 이렇게 적혀 있습니다.', '옮기면 이런 뜻입니다.', '숫자로 보면 이렇습니다.', '견주면 이만큼입니다.',
];
const pixel = 'data:image/gif;base64,R0lGODlhAQABAIAAAAAAAP///ywAAAAAAQABAAACAUwAOw==', LONG_CREDIT = 'Internet Archive Book Images and the National Library of Somewhere Far Away, Wikimedia Commons, CC BY 4.0';
const place = locate({country: 'France', region: '', place: 'Paris', region_label: '프랑스', place_label: '파리'})!;
const ASSETS: Record<string, Asset> = {
  photo: {kind: 'photo', credit: 'NASA S65-23485', src: pixel, width: 1200, height: 900}, credited: {kind: 'photo', credit: LONG_CREDIT, src: pixel, width: 900, height: 1200},
  map: {kind: 'map', credit: '지도 자료 Natural Earth', region: {text: place.region_label, at: place.region_at}, point: {text: place.place_label, at: place.point_at!}, from: place.from, to: place.to},
  document: {kind: 'document', credit: 'NASA History', heading: 'NASA History', before: 'Starting with Gemini IV, flight crews had to present a list of items they planned to take on their missions. ', highlight: 'Prohibited items naturally included sandwiches', after: ', and every later crew had to follow the same written rule before launch …', original: null},
  translated: {kind: 'document', credit: '에펠탑 공식 사이트', heading: '에펠탑 공식 사이트', before: '', highlight: '귀스타브 에펠은 1910년 1월 1일부터 70년 더 사용권을 연장받았다', after: '', original: 'Gustave Eiffel was granted an extension to his concession for another 70 years, starting on 1st January 1910'},
  number: {kind: 'number', credit: 'NASA History, NASA Gemini III', label: '샌드위치를 먹고 이야기한 시간', value: '1만 7,551초'},
  versus: {kind: 'number', credit: 'NASA History, 사진 NASA', label: '샌드위치를 먹은 시간', value: '10초', versus: {label: '비행한 시간', value: '1만 7,551초'}, back: {src: pixel, width: 1200, height: 900}},
};
const PICKS = ['photo', 'credited', 'photo', 'credited', 'map', 'document', 'translated', 'number', 'versus'];

async function problems(t: Look, orientation: Orientation, name: string) {
  const {lines, total} = timesOf(SAID.map((text, i) => ({id: `0${i}`, text, seconds: Math.max(2, text.length / 7), gap: 0.3})));
  const timeline = buildTimeline(lines, total, lines.map((l, i) => ({id: `${l.id}a`, line_id: l.id, text: l.text, pick: PICKS[i]!, look: null, motion: 'in', transition: {kind: 'dis', seconds: 0.5}, shift: 0, start: 0, focus: null, insert: null, caption: {text: null, split: null, breaks: [null, null]}})));
  // 필름 질감은 글자의 자리와 관계없고 그리는 데 오래 걸린다
  const channel = channelOf({...t, grain: Boolean(shots)}, orientation), props: FilmProps = {channel, orientation, timeline, assets: ASSETS, maps: {map: shapeOf(place)!}, narration: [], logo: t.logo.kind === 'image' ? pixel : null, back: null}, layout: FrameLayout[] = [];
  const frames = (await film.open(props)).sort((a, b) => a - b);
  for (const frame of frames) {
    const texts = await film.draw(frame);
    layout.push({frame, texts});
    if (shots) await film.page.screenshot({path: path.join(shots, `film-${name}-${frame}.jpg`), type: 'jpeg', quality: 60, clip: {x: 0, y: 0, width: orientation === 'landscape' ? 1920 : 1080, height: orientation === 'landscape' ? 1080 : 1920}});
  }
  return checkLayout(layout, timeline, ASSETS, channel, orientation).map((p) => `${name} ${p.check} | ${p.where} | ${p.message}`);
}

test('글자 크기와 가로, 세로를 바꿔도 글자가 나가거나 겹치지 않는다', async () => {
  const found: string[] = [];
  for (const orientation of ['landscape', 'portrait'] as const) for (const size of [1, 1.3]) {
    found.push(...await problems({...FIRST_LOOK, caption: {...FIRST_LOOK.caption, size}, logo: {...FIRST_LOOK.logo, kind: 'text', text: '열여섯글자짜리로고이름입니다요요'.slice(0, 16)}}, orientation, `${orientation}-${size}`));
  }
  for (const orientation of ['landscape', 'portrait'] as const) for (const corner of ['tr', 'bl', 'br'] as const) {
    found.push(...await problems({...FIRST_LOOK, caption: {...FIRST_LOOK.caption, size: 1.15}, logo: {kind: 'image', text: '', file: '0123456789abcdef-300x150.png', corner, width: 20, opacity: 100}}, orientation, `${orientation}-${corner}`));
  }
  assert.deepEqual(found, []);
});

test('자막 9곳, 배경 6가지, 가로와 세로: 글과 배경이 안전한 자리 안에 그려지고, 배경마다 mp4를 뽑는 방식과 자리가 같다', async () => {
  const image = `data:image/png;base64,${fs.readFileSync(path.join(import.meta.dirname, '../docs/design/media/s65-10971.jpg')).toString('base64')}`, texts = [SAID[2]!, '짧은 자막입니다.'], wrong: string[] = [];
  const {lines, total} = timesOf(texts.map((text, i) => ({id: `0${i}`, text, seconds: 6, gap: 0})));
  const timeline = buildTimeline(lines, total, lines.map((l) => ({id: `${l.id}a`, line_id: l.id, text: l.text, pick: 'number', look: null, motion: 'none', transition: {kind: 'cut', seconds: 0.5}, shift: 0, start: 0, focus: null, insert: null, caption: {text: null, split: null, breaks: [null, null]}})));
  for (const orientation of ['landscape', 'portrait'] as const) for (const kind of ['none', 'shadow', 'band', 'box', 'line', 'image'] as const) for (let spot = 0; spot < 9; spot++) {
    const look: Look = {...FIRST_LOOK, grain: false, credit: false, caption: {...FIRST_LOOK.caption, size: 1.15, place: {...FIRST_LOOK.caption.place, [orientation]: spotOf(spot, orientation)}, back: {...FIRST_LOOK.caption.back, kind, opacity: 0.8, file: '0123456789abcdef-1034x1280.png'}}};
    const props: FilmProps = {channel: channelOf(look, orientation), orientation, timeline, assets: ASSETS, maps: {}, narration: [], logo: null, back: kind === 'image' ? image : null}, safe = SAFE[orientation], name = `${orientation} ${kind} ${spot}`;
    await film.open(props);
    for (const s of timeline.scenes) {
      const frame = checkedFrame(s), text = (await film.draw(frame)).find((t) => t.role === 'caption');
      // 띠는 화면 끝까지 이어지는 것이 모양이라 위아래만 본다
      const back = await film.page.evaluate(() => { const all = [...document.querySelectorAll('[data-back]')].map((e) => e.getBoundingClientRect()); return all.length ? {left: Math.min(...all.map((r) => r.left)), right: Math.max(...all.map((r) => r.right)), top: Math.min(...all.map((r) => r.top)), bottom: Math.max(...all.map((r) => r.bottom))} : null; });
      if (!text) { wrong.push(`${name} 자막이 없다`); continue; }
      if ((back !== null) !== !['none', 'shadow'].includes(kind)) wrong.push(`${name} 배경이 ${back ? '있다' : '없다'}`);
      for (const [what, b] of [['글', text], ['배경', back]] as const) if (b && (b.top < safe.top - 1 || b.bottom > safe.bottom + 1 || (!(what === '배경' && kind === 'band') && (b.left < safe.left - 1 || b.right > safe.right + 1)))) wrong.push(`${name} ${what} ${JSON.stringify(b)}`);
      if (spot === 3 && s === timeline.scenes[0]) {
        const [preview, made] = [path.join(dir, 'preview.png'), path.join(dir, 'made.png')];
        await film.page.screenshot({path: preview, clip: {x: 0, y: 0, ...SIZE[orientation]}});
        fs.writeFileSync(made, (await film.frames([frame]))[0]!);
        const off = await offOf(dir, preview, made, text, SIZE[orientation]);
        if (Math.abs(off.x) > 2 || Math.abs(off.y) > 2 || off.far > 6) wrong.push(`${name} 미리보기와 다르다 ${JSON.stringify(off)}`);
      }
    }
  }
  assert.deepEqual(wrong, []);
});

test('가장 큰 로고: 출처와 겹치지 않고, 자막과 겹치면 겹친다고 알린다', async () => {
  const wrong: string[] = [], {lines, total} = timesOf([{id: '00', text: SAID[2]!, seconds: 6, gap: 0}]);
  const timeline = buildTimeline(lines, total, lines.map((l) => ({id: `${l.id}a`, line_id: l.id, text: l.text, pick: 'credited', look: null, motion: 'none', transition: {kind: 'cut', seconds: 0.5}, shift: 0, start: 0, focus: null, insert: null, caption: {text: null, split: null, breaks: [null, null]}})));
  type Rect = {left: number; right: number; top: number; bottom: number};
  const crosses = (a: Rect, b: Rect) => Math.min(a.right, b.right) - Math.max(a.left, b.left) > 4 && Math.min(a.bottom, b.bottom) - Math.max(a.top, b.top) > 4;
  let crossed = 0;
  // 정사각 로고는 높이가, 옆으로 긴 로고는 폭이 가장 크다
  for (const orientation of ['landscape', 'portrait'] as const) for (const corner of ['tl', 'tr', 'bl', 'br'] as const) for (const file of ['0123456789abcdef-300x300.png', '0123456789abcdef-300x120.png']) for (let spot = 0; spot < 9; spot++) {
    const look: Look = {...FIRST_LOOK, grain: false, caption: {...FIRST_LOOK.caption, size: LIMITS.size[1], place: {...FIRST_LOOK.caption.place, [orientation]: spotOf(spot, orientation)}}, logo: {kind: 'image', text: '', file, corner, width: LIMITS.logoWidth[1], opacity: 100}};
    const channel = channelOf(look, orientation), props: FilmProps = {channel, orientation, timeline, assets: ASSETS, maps: {}, narration: [], logo: pixel, back: null}, box = (channel.logo as {box: {x: number; y: number; width: number; height: number}}).box, logo = {left: box.x, right: box.x + box.width, top: box.y, bottom: box.y + box.height}, name = `${orientation} ${corner} ${file.slice(17)} ${spot}`;
    await film.open(props);
    const texts = await film.draw(checkedFrame(timeline.scenes[0]!)), caption = texts.find((t) => t.role === 'caption')!, credit = texts.find((t) => t.role === 'credit')!, said = await film.page.evaluate(() => (window as unknown as {hits: () => string[]}).hits());
    if (crosses(logo, credit)) wrong.push(`${name} 로고와 출처가 겹친다`);
    for (const [what, b] of [['로고', logo], ['출처', credit]] as const) if (crosses(caption, b)) { crossed++; if (!said.includes(what)) wrong.push(`${name} 자막과 ${what}가 겹치는데 알리지 않는다`); }
  }
  assert.deepEqual(wrong, []);
  console.log(`자막이 로고나 출처와 겹친 자리 ${crossed}곳`);
});
