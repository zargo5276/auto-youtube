import assert from 'node:assert/strict';
import {test} from 'node:test';
import type {Mark, Research, Scenes} from '../src/schema.ts';
import {FIRST_LOOK} from '../src/look.ts';
import {amountIn, sameAmount} from '../src/server/amount.ts';
import {planDrawn} from '../src/server/drawn.ts';
import {mapOf} from '../src/server/map.ts';
import {checkedMark} from '../src/server/pick.ts';
import {markPlace, markWhen, pointWhen, routeWhen, strokesOf, timeOfWord} from '../src/video/graphic.ts';
import {assetOf, SIZE} from '../src/video/input.ts';
import {graphicOf, hitsOf, measureOf} from '../src/video/overlap.ts';
import {channelOf, SAFE} from '../src/video/template.ts';
import {buildTimeline, captionsOf, runsOf, type SceneIn} from '../src/video/timeline.ts';

/** 글의 폭을 글자 수로 어림하는 가짜 화면 */
Object.assign(globalThis, {document: {createElement: () => ({getContext: () => ({font: '', measureText: (t: string) => ({width: [...t].reduce((n, c) => n + (c === ' ' ? 23 : 87), 0)})})})}});

test('숫자: 수와 자릿수, 단위, 어림하는 말까지 근거와 같아야 통과한다', () => {
  const same = (value: string, quote: string, part = quote) => sameAmount(value, quote, part);
  const good: [string, string, string?][] = [
    ['30명', '30 people joined the march', '30 people'], ['90명', 'Later 90 people came', '90'], ['10초', 'after 10 seconds it went back'], ['1만 7,551초', 'It lasted 17,551 seconds.'], ['1만 7,551초', 'The flight took 4 hours, 52 minutes and 31 seconds.'], ['4시간 52분 31초', 'The flight took 4 hours 52 minutes 31 seconds.'],
    ['150만 명', 'about 3 tons for 1.5 million people'], ['30만 명', '30만 명이 모였다'], ['3,500만 원', '공사비는 3천 5백만 원이었다'], ['300만 달러', 'It cost $3 million.'], ['$300만', 'It cost $3 million.'], ['45%', '45 percent of them'], ['1950명', '모두 1950명이 왔다'], ['3년', 'after 3 years'], ['120분', 'It took 2 hours.'],
    ['약 30명', 'about 30 people'], ['30명 이상', 'more than 30 people'], ['30명 이상', '30여 명이 모였다'], ['2km', '2000 meters away'.replace('2000', '2,000')], ['1,200그루', '1,200 trees'],
  ];
  for (const [value, quote, part] of good) assert.ok(same(value, quote, part), `${value} / ${quote}`);
  const bad: [string, string, string?][] = [
    // docs/39 2장의 다섯 경우
    ['31명', '30 people'], ['30만 명', '30 people'], ['90만 명', '90 people'], ['30톤', '30 people'], ['90톤', '90 people'], ['1950명', 'In 1950 people began to leave'], ['1950명', 'It opened in 1950'], ['1950년', 'It opened in 1950'],
    ['30명', 'more than 30 people'], ['30명', 'about 30 people'], ['30명', '30 to 40 people'], ['40명', '30 to 40 people'], ['40명', '30-40 people'], ['30명', '30 people a day'], ['30년', 'a 30-year-old man'], ['30명', '제30 명단'], ['4시간', '4 hours 52 minutes'], ['30명', '30 young trees'], ['30개', '30 sandwiches'],
    ['30명', '30 people and 90 tons', '90 tons'], ['90명', '30 people and 90 tons'], ['3배', 'three times'], ['10 seconds 뒤', '10 seconds'], ['30%p', '30 percent'], ['', '30 people'], ['30명', '1/30 people'], ['5%', '12.5%'], ['365일', '1 year'], ['3분', '전체의 3분의 1이 떠났다'], ['30kg', '30 pounds'],
  ];
  for (const [value, quote, part] of bad) assert.ok(!same(value, quote, part), `${value} / ${quote}`);
  for (const text of ['3 5명', '5백 3천 명', '30', '30명과 90명', '사람 30명']) assert.equal(amountIn(text), null, text);
});

type Draw = Scenes['scenes'][number]['draw'];
const research = (...quotes: string[]) => ({pages: [{id: 'p1', url: 'https://a.example/'}], materials: quotes.map((quote, i) => ({id: `c${i + 1}`, page_id: 'p1', claim: '', quote, quote_ko: null, publisher: '기록', published: null, source_type: 'official'}))}) as unknown as Research;

test('숫자 화면: 만 배나 단위가 틀린 값, 연도로 만든 수량은 그리지 않는다', () => {
  const all = research('30 people joined the first march.', 'Later 90 people came.', 'In 1950 people began to leave.');
  const plan = (value: string, other: string, source = 'c1', part = '30 people') => planDrawn({kind: 'number', source_id: source, label: '첫 행진', value, quote_part: part, versus: {source_id: 'c2', label: '다음 행진', value: other, quote_part: '90 people'}} as Draw, all);
  assert.equal(plan('30명', '90명')?.kind, 'number');
  assert.deepEqual([plan('31명', '90명'), plan('30만 명', '90만 명'), plan('30톤', '90톤'), plan('1950명', '90명', 'c3', '1950'), plan('30명', '90톤')], [null, null, null, null, null]);
});

const city = (place: string, label: string, country = 'France', region = '') => ({country, region, place, label}), PARIS = city('Paris', '파리'), LYON = city('Lyon', '리옹'), MARSEILLE = city('Marseille', '마르세유');
const route = (from: object, to: object, more: object = {}) => ({kind: 'route', source_id: 'c1', quote_part: 'from Paris to Marseille', from, to, via: [], path: 'direction', ...more}) as Draw;
test('지도 경로: 좌표는 프로그램이 찾고, 실제 길을 모르면 점선이다. 못 찾거나 원문에 없으면 그리지 않는다', () => {
  const all = research('He travelled from Paris to Marseille by train, stopping at Lyon.'), stops = 'from Paris to Marseille by train, stopping at Lyon';
  const plain = planDrawn(route(PARIS, MARSEILLE), all)!, drawn = plain.drawn as {stops: {label: string; at: [number, number]}[]; solid: boolean};
  assert.deepEqual([plain.kind, drawn.solid, drawn.stops.map((s) => s.label)], ['map', false, ['파리', '마르세유']]);
  assert.ok(Math.abs(drawn.stops[0]!.at[0] - 2.35) < 0.3 && Math.abs(drawn.stops[0]!.at[1] - 48.86) < 0.3, JSON.stringify(drawn.stops));
  assert.equal((planDrawn(route(PARIS, MARSEILLE, {path: 'stops'}), all)!.drawn as typeof drawn).solid, false, '들른 곳을 적지 않았으면 실선이 아니다');
  assert.equal((planDrawn(route(PARIS, MARSEILLE, {path: 'stops', via: [LYON], quote_part: stops}), all)!.drawn as typeof drawn).solid, true);
  const none: [string, Draw][] = [
    ['없는 도시', route(PARIS, city('Atlantis', '아틀란티스'))], ['방향이 거꾸로', route(MARSEILLE, PARIS)], ['대목에 없는 들른 곳', route(PARIS, MARSEILLE, {via: [LYON]})], ['원문에 없는 대목', route(PARIS, MARSEILLE, {quote_part: 'from Paris to Rome'})], ['나라만 앎', route({...PARIS, place: ''}, MARSEILLE)], ['같은 곳', route(PARIS, PARIS)],
  ];
  for (const [name, draw] of none) assert.equal(planDrawn(draw, all), null, name);
  assert.equal(planDrawn(route(city('Tokyo', '도쿄', 'Japan'), city('San Francisco', '샌프란시스코', 'United States', 'California'), {quote_part: 'from Tokyo to San Francisco'}), research('She sailed from Tokyo to San Francisco.')), null, '태평양을 건너는 길');
});

test('점선은 꺾여도 이어지고 끝을 넘지 않는다', () => {
  const points = [[0, 0], [100, 0], [100, 50]] as const, long = (lines: (readonly [number, number])[][]) => lines.reduce((n, l) => n + l.slice(1).reduce((m, p, i) => m + Math.hypot(p[0] - l[i]![0], p[1] - l[i]![1]), 0), 0);
  assert.deepEqual(strokesOf([...points], 150, null), [[[0, 0], [100, 0], [100, 50]]]);
  assert.deepEqual(strokesOf([...points], 120, null), [[[0, 0], [100, 0], [100, 20]]]);
  assert.deepEqual([strokesOf([...points], 0, null), strokesOf([...points], 0, [30, 20])], [[], []]);
  assert.equal(long(strokesOf([...points], 150, [30, 20])), 90);
});

const scene = (id: string, text: string, more: Partial<SceneIn> = {}): SceneIn => ({id, line_id: id.slice(0, 2), text, pick: 'm1', look: null, motion: 'in', transition: {kind: 'cut', seconds: 0.5}, shift: 0, start: 0, focus: null, insert: null, caption: {text: null, split: null, breaks: [null, null]}, ...more});
const MARK: Mark = {kind: 'ring', media: 'm1', at: [0.5, 0.4], size: [0.2, 0.3], name: '주머니', evidence: '', by: 'ai', ok: true}, filmOf = (seconds: number, ...scenes: SceneIn[]) => buildTimeline(scenes.map((s, i) => ({id: s.line_id, text: s.text, start: i * seconds, seconds})), scenes.length * seconds, scenes);

test('나타나는 때: 그 말을 하는 때이고, 다 나타난 뒤 1초가 남는다. 전에 만든 화면은 그때 그대로다', () => {
  const said = [{text: '가나다라 마바사아', from: 0, seconds: 8}];
  assert.equal(timeOfWord(said, '마바'), 4);
  assert.equal(timeOfWord(said, '없는 말'), null);
  assert.deepEqual(pointWhen(undefined, said, 2), {at: 1.2, still: false}, '1.1까지 만든 지도');
  assert.deepEqual(pointWhen('마바', said, 8), {at: 4, still: false});
  assert.deepEqual(pointWhen('사아', [{text: '가나사아', from: 0, seconds: 4}], 4), {at: 2, still: false});
  assert.ok(pointWhen('아', [{text: '가나다라마바사아', from: 0, seconds: 4}], 4).at <= 4 - 1 - 0.6);
  assert.deepEqual([pointWhen('마바', said, 2), markWhen({name: ''}, said, 2.4)], [{at: 0, still: true}, {at: 0, still: true}]);
  const way = routeWhen([{text: '가나'}, {text: '마바'}], said, 8);
  assert.deepEqual([way.from, way.to, way.still], [0.2, 4, false]);
  const short = routeWhen([{text: '가나'}, {text: '사아'}], [{text: '가나다라마바사아', from: 0, seconds: 4}], 4);
  assert.ok(short.to + 0.3 <= 3.0001 && short.line >= short.from + 0.3, JSON.stringify(short));
  assert.equal(routeWhen([{text: '가'}, {text: '나'}], said, 3.4).still, true);
});

test('사진 위 표시: 확인한 것만 편집표에 들어가고, 이름은 자막과 로고를 피한다', () => {
  for (const mark of [{...MARK, ok: false}, {...MARK, media: 'm2'}, null]) assert.ok(!('mark' in filmOf(4, scene('01a', '주머니에 있다', {mark})).scenes[0]!), JSON.stringify(mark));
  const plain = filmOf(4, scene('01a', '주머니에 있다')), marked = filmOf(4, scene('01a', '주머니에 있다', {mark: MARK}));
  assert.deepEqual({...marked.scenes[0], mark: undefined}, {...plain.scenes[0], mark: undefined}, '길이와 자리는 그대로다');
  assert.deepEqual(runsOf(filmOf(4, scene('01a', '가나'), scene('02a', '다라', {mark: MARK})).scenes).map((r) => r.mark), [MARK], '이어지는 장면의 표시');
  for (const orientation of ['landscape', 'portrait'] as const) for (const kind of ['ring', 'underline', 'line'] as const) for (const y of [0.3, 0.35, 0.4]) {
    const channel = channelOf(FIRST_LOOK, orientation), timeline = filmOf(4, scene('01a', '그 주머니에 샌드위치가 있었습니다', {mark: {...MARK, kind, at: [0.5, y], size: [0.2, 0.2]}})), captions = captionsOf(timeline, channel.caption, measureOf(channel.caption));
    const props = {channel, orientation, timeline, maps: {}, assets: {m1: {kind: 'photo' as const, credit: 'NASA', src: '', width: 1600, height: 1200}}}, {mark} = graphicOf(props, captions, timeline.scenes[0]!, {media: 'm1', from: 0, frames: 120});
    const box = mark!.place.name!.box, safe = SAFE[orientation];
    assert.ok(box.x >= safe.left && box.y >= safe.top && box.x + box.width <= safe.right && box.y + box.height <= safe.bottom, `${orientation} ${kind} ${y}`);
    assert.deepEqual([...hitsOf({...props, narration: [], logo: null, back: null})], [], `${orientation} ${kind} ${y}`);
  }
});

test('사진 위 표시: 세로에서 잘려 나가면 그리지 않는다', () => {
  const at = (orientation: 'landscape' | 'portrait', x: number) => markPlace({...MARK, at: [x, 0.4], size: [0.1, 0.1]}, {width: 1600, height: 1000}, null, {screen: SIZE[orientation], portrait: orientation === 'portrait', safe: SAFE[orientation], taken: []});
  assert.ok(at('landscape', 0.1) && at('portrait', 0.5));
  assert.equal(at('portrait', 0.1), null);
});

test('AI가 짚은 자리는 실제 사진에서만 제안이 되고, 설명에 적힌 이름만 옮긴다', () => {
  const m = {id: 'm1', kind: 'photo' as const, drawn: null, ai: null, title: 'Gemini crew', description: 'John Young, second from left, with the pocket open'}, ask = {kind: 'ring' as const, at: [0.5, 0.4], size: [0.1, 0.2], name: '존 영', evidence: 'John Young, second from left'}, about = {relation: 'real', seconds: 4, people: ['존 영(John Young)']};
  const got = checkedMark(ask, m, about)!;
  assert.deepEqual([got.ok, got.by, got.name, got.media], [false, 'ai', '존 영', 'm1']);
  assert.equal(checkedMark({...ask, evidence: 'Gus Grissom'}, m, about)!.name, '', '설명에 없는 근거');
  assert.equal(checkedMark(ask, m, {...about, people: []})!.name, '', '같은 사람인지 알 수 없는 이름');
  assert.equal(checkedMark({...ask, kind: 'line', evidence: ''}, m, about)!.kind, 'ring');
  for (const [x, y, z] of [[null, m, about], [ask, {...m, kind: 'clip' as const}, about], [ask, {...m, ai: {} as never}, about], [ask, m, {...about, relation: 'related'}], [ask, m, {...about, seconds: 2}], [{...ask, size: [0.8, 0.8]}, m, about]] as const) assert.equal(checkedMark(x as typeof ask, y, z), null);
});

test('지도 경로의 이름은 안전한 자리 안에 있고 서로, 선, 자막과 겹치지 않는다', () => {
  const all = research('He travelled from Paris to Marseille by train.', 'She flew from Marseille to Paris.', 'They moved from Paris to Strasbourg.');
  const draws = [route(PARIS, MARSEILLE), route(MARSEILLE, PARIS, {source_id: 'c2', quote_part: 'from Marseille to Paris'}), route(PARIS, city('Strasbourg', '스트라스부르'), {source_id: 'c3', quote_part: 'from Paris to Strasbourg'})];
  for (const draw of draws) for (const orientation of ['landscape', 'portrait'] as const) {
    const item = {...planDrawn(draw, all)!, id: 'm1', ai: null, width: 1, height: 1, file: null} as unknown as Parameters<typeof assetOf>[0], channel = channelOf(FIRST_LOOK, orientation), timeline = filmOf(5, scene('01a', '그는 파리를 떠나 마르세유로 갔습니다')), captions = captionsOf(timeline, channel.caption, measureOf(channel.caption));
    const props = {channel, orientation, timeline, maps: {m1: mapOf(item)!}, assets: {m1: assetOf(item, all.materials, () => '')!}}, {route: way} = graphicOf(props, captions, timeline.scenes[0]!, {media: 'm1', from: 0, frames: 150}), safe = SAFE[orientation], boxes = [...way!.place.stops.map((s) => s.name.box), way!.place.note!.box];
    for (const b of boxes) assert.ok(b.x >= safe.left && b.y >= safe.top && b.x + b.width <= safe.right && b.y + b.height <= safe.bottom);
    boxes.forEach((a, i) => boxes.slice(i + 1).forEach((b) => assert.ok(a.x + a.width <= b.x || b.x + b.width <= a.x || a.y + a.height <= b.y || b.y + b.height <= a.y)));
    assert.deepEqual([...hitsOf({...props, narration: [], logo: null, back: null})], [], `${JSON.stringify(boxes)} ${JSON.stringify(way!.place.stops)}`);
  }
});
