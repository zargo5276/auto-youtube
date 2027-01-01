import assert from 'node:assert/strict';
import {test} from 'node:test';
import {checkShots} from '../src/ai/checks.ts';
import {FIRST_LOOK} from '../src/look.ts';
import {autoOrder, blockOf} from '../src/order.ts';

/** 실제 인물과 사건을 AI로 만들지 않게 막는 규칙. 다 막지는 못한다. 한계는 docs/06에 있다 */
const free = {want: 'reference' as const, people: [], event: false, order: null}, why = (text: string, ...people: string[]) => blockOf(free, text, [{people}]);
const wish = (text: string) => ({want: 'real' as const, people: ['존 영'], event: true, order: {wish: text, mood: true, image: null, clip: null}});

test('영어 이름, 성이나 이름만 쓴 것, 직함을 붙인 것도 그 사람이다', () => {
  const young = '존 영(John Young)', jobs = '스티브 잡스(Steve Jobs)';
  for (const [text, name] of [
    ['존 영이 웃는다', young], ['존영 선장', young], ['존·영의 손', young], ['영 선장이 샌드위치를 꺼낸다', young], ['선장 영이 웃는다', young], ['John Young holding a sandwich', young], ['JOHN YOUNG on deck', young], ['Astronaut Young smiles', young], ["a portrait of Young's face", young],
    ['잡스가 무대에서 말한다', jobs], ['무대 위의 잡스', jobs], ['잡스씨의 안경', jobs], ['Steve Jobs on stage', jobs], ['a man like Jobs on stage', jobs], ['John Young이 서 있다', young],
    ['이순신이 배 위에 서 있다', '이순신(Yi Sun-sin)'], ['이순신 장군의 뒷모습', '이순신(Yi Sun-sin)'], ['Admiral Yi Sun-sin on a ship', '이순신(Yi Sun-sin)'], ['세종대왕이 책을 읽는다', '세종(Sejong the Great)'], ['잡스가 웃는다', '스티브 잡스'],
  ] as const) assert.ok(why(text, name), `막아야 한다: ${text}`);
  assert.match(why('Steve Jobs on stage', jobs)!.title, /스티브 잡스/);
  assert.doesNotMatch(why('Steve Jobs on stage', jobs)!.title, /\(Steve/);
});

test('이름이 다른 낱말의 일부이면 막지 않는다', () => {
  for (const [text, ...people] of [
    ['기존 영화 필름 통', '존 영(John Young)'], ['유리창 너머의 새벽', '유리'], ['세종시의 야경', '세종(Sejong the Great)'], ['이상한 모양의 구름', '이상'], ['영하의 창밖', '존 영(John Young)'], ['영 분위기가 다른 방', '존 영'],
    ['고양이 두 마리가 창가에 있다', '마리 퀴리(Marie Curie)'], ['Young woman at a desk', '존 영(John Young)'], ['a young woman at a desk', '존 영(John Young)'], ['the sun over the sea', '이순신(Yi Sun-sin)'], ['the Sun over the sea', '이순신(Yi Sun-sin)'], ['odd jobs on a list', '스티브 잡스(Steve Jobs)'],
  ] as const) assert.equal(why(text, ...people), null, `막지 않아야 한다: ${text}`);
});

test('실제 장면의 "대신 보여 줄 것"은 무엇을 보일지 적어야 하고, 실제 기록처럼 꾸미지 못한다', () => {
  for (const empty of ['', ' ', '.', '...', 'ㅇ', '1']) assert.ok(blockOf(wish(empty), '글', []), `"${empty}"`);
  for (const fine of ['빈 조종석의 계기판', '빈 방', 'an empty cockpit']) assert.equal(blockOf(wish(fine), fine, []), null, fine);
  for (const fake of ['우주비행사가 샌드위치를 꺼내는 실제 기록 사진', '당시 촬영한 영상처럼', '흑백 보도 사진', '진짜 사진처럼 보이는 조종석', 'archival footage of the cockpit', 'a real photograph of the event', 'CCTV 화면']) assert.ok(blockOf(wish(fake), fake, []), fake);
  // 빼 달라는 말과, 기록이 아니라는 말은 꾸미는 것이 아니다
  for (const fine of ['기록 사진이 아니라 상징으로 만든 조종석', 'Symbolic illustration, not archival footage', '조종석\n넣지 않을 것: 글자, 기록 사진']) assert.equal(blockOf(wish('빈 조종석'), fine, []), null, fine);
  // 저절로 만든 글이 스스로 막히지 않는다
  const about = {scene: {...wish('빈 조종석'), shows: '존 영이 서 있다', prefer: [], avoid: ['당시 기록 사진'], look: null}, before: null, after: null, mood: null, look: FIRST_LOOK, side: 'landscape' as const, seconds: 4};
  for (const kind of ['image', 'clip'] as const) assert.equal(blockOf(about.scene, autoOrder(kind, about), [{people: ['존 영(John Young)']}]), null);
  assert.equal(blockOf({...about.scene, want: 'reference', people: [], event: false}, autoOrder('image', {...about, scene: {...about.scene, want: 'reference', people: [], event: false, shows: '창가의 빵'}}), []), null);
  assert.doesNotMatch(autoOrder('image', {...about, scene: {...about.scene, order: {wish: '.', mood: true, image: null, clip: null}}}), /보여 줄 것: \./);
});

test('장면을 나눌 때 우리말로 적은 실제 인물에는 영어 표기를 함께 받는다', () => {
  const phrase = {id: '01a', line_id: '01', text: '가', method: 'find' as const, want: 'real' as const, shows: '', must_match: [], prefer: [], avoid: [], media: 'any' as const, queries: [{source: 'commons' as const, q: 'a'}], draw: null, hard: null, event: true, ask_ids: []}, check = (people: string[]) => checkShots({phrases: [{...phrase, people}], notes: []}, [{id: '01', text: '가'}], []);
  assert.deepEqual([check([]), check(['존 영(John Young)']), check(['John Young'])], [[], [], []]);
  assert.match(check(['존 영'])[0]!, /영어/);
});
