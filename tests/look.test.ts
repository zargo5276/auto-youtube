import assert from 'node:assert/strict';
import {test} from 'node:test';
import {BASIC, COLUMNS, diffs, editFromOld, FIRST_LOOK, FIRST_OLD, hardToRead, loosen, resolve, ROWS, spotAt, spotOf, turnsOf, withLook} from '../src/look.ts';
import {Media, type Look, type Scenes} from '../src/schema.ts';
import {assetOf, type Asset} from '../src/video/input.ts';
import {piecesOf} from '../src/video/mark.ts';
import {barsOf, freeSpot, hitsOf} from '../src/video/overlap.ts';
import {captionBox, channelOf, SAFE, spotFrom} from '../src/video/template.ts';
import {buildTimeline, timesOf, type RowIn} from '../src/video/timeline.ts';

/** 영상의 모양: 값의 세 층, 자막의 자리, 템플릿, 겹침 */

const SIDES = ['landscape', 'portrait'] as const, KINDS = ['none', 'shadow', 'band', 'box', 'line', 'image'] as const;
const like = (caption: Partial<Look['caption']>, rest: Partial<Look> = {}): Look => ({...FIRST_LOOK, ...rest, caption: {...FIRST_LOOK.caption, ...caption}});
const back = (more: Partial<Look['caption']['back']>) => ({...FIRST_LOOK.caption.back, ...more});
const row = (id: string, more: Partial<RowIn> = {}): RowIn => ({id, line_id: id.slice(0, 2), text: '가나다라 마바사', pick: null, look: null, motion: null, transition: null, shift: 0, start: 0, focus: null, insert: null, caption: {text: null, split: null, breaks: [null, null]}, ...more});
const FADE = {kind: 'fade', seconds: 0.5} as const, DIS = {kind: 'dis', seconds: 0.8} as const, CUT = {kind: 'cut', seconds: 0.5} as const;

test('장면의 값이 있으면 그것, 없으면 영상 전체의 값이다. 구간의 첫 장면만 구간의 전환을 쓴다', () => {
  const lines = [{id: '01', section_id: 'a'}, {id: '02', section_id: 'b'}, {id: '03', section_id: 'b'}], rows = [row('01a'), row('02a'), row('02b'), row('03a', {motion: 'out', transition: DIS})];
  const shown = (look: Look) => resolve(rows, look, turnsOf(lines)).map((s) => `${s.motion} ${s.transition.kind}`);
  assert.deepEqual(shown(like({}, {move: 'pan', transition: {scene: CUT, section: FADE}})), ['pan cut', 'pan fade', 'pan cut', 'out dis']);
  assert.deepEqual(shown(like({}, {move: 'none', transition: {scene: FADE, section: CUT}})), ['none fade', 'none cut', 'none fade', 'out dis'], '전체를 바꿔도 따로 정한 장면은 남는다');
});

test('1.0의 영상은 같은 화면으로 이어받고, 장면마다 베껴 둔 값은 비워 전체를 따르게 한다', () => {
  const old = {...FIRST_OLD, caption_size: 1.1, grade: false, transition: DIS}, scenes = [{motion: 'in', transition: DIS}, {motion: 'pan', transition: DIS}, {motion: 'in', transition: CUT}] as Pick<Scenes['scenes'][number], 'motion' | 'transition'>[], edit = editFromOld(old, 'story', scenes), rows = scenes.map((s, i) => row(`0${i}a`, s));
  assert.deepEqual([edit.look.caption.size, edit.look.tone, edit.look.move, edit.template], [1.1, 'none', 'in', null]);
  const loose = loosen(rows, edit.look), all = new Set<string>();
  assert.deepEqual(loose.map((s) => [s.motion, s.transition?.kind ?? null]), [[null, null], ['pan', null], [null, 'cut']]);
  assert.deepEqual(resolve(loose, edit.look, all).map((s) => [s.motion, s.transition]), scenes.map((s) => [s.motion, s.transition]), '보이는 값은 그대로다');
  // 모든 장면을 같은 값으로 바꿔 둔 영상은 그것이 영상 전체의 값이다
  assert.deepEqual(editFromOld(FIRST_OLD, 'story', scenes.map(() => ({motion: 'out' as const, transition: FADE}))).look.transition, {scene: FADE, section: FADE});
});

test('자막 9곳, 배경 6가지, 가로와 세로, 글자 크기와 줄 수가 모두 안전한 자리 안이다', () => {
  let count = 0;
  for (const side of SIDES) for (const kind of KINDS) for (const size of [0.8, 1, 1.3]) for (const wide of [120, 1e4]) for (const lines of [1, 2]) for (const more of [{}, {pad: 40, thick: 20, side: 'left' as const}]) {
    const channel = channelOf(like({size, back: back({kind, file: '0123456789abcdef-600x200.png', ...more})}), side), c = channel.caption, safe = SAFE[side], boxes = ROWS[side].flatMap((y) => COLUMNS.map((x) => captionBox(c, {x, y}, lines, Math.min(c.width, wide))));
    for (const b of boxes) { count++; assert.ok(b.x >= safe.left - 0.01 && b.y >= safe.top - 0.01 && b.x + b.width <= safe.right + 0.01 && b.y + b.height <= safe.bottom + 0.01, `${side} ${kind} ${size} ${JSON.stringify(b)}`); }
    assert.equal(new Set(boxes.map((b) => Math.round(b.y))).size, 3, '위, 가운데, 아래가 서로 다르다');
  }
  assert.equal(count, 9 * 6 * 2 * 3 * 2 * 2 * 2);
});
test('끌어다 놓은 자리는 그대로 돌아오고, 9곳은 이름이 맞는다', () => {
  for (const side of SIDES) {
    const c = channelOf(FIRST_LOOK, side).caption;
    for (let i = 0; i < 9; i++) assert.equal(spotAt(spotOf(i, side), side), i);
    for (const spot of [{x: 0.2, y: 0.05}, {x: 0.77, y: 0.3}, {x: 0.5, y: 0.62}, {x: 1, y: 0.8}]) { const a = captionBox(c, spot, 2, 500), b = captionBox(c, spotFrom(c, a), 2, 500); assert.ok(Math.abs(a.x - b.x) < 2 && Math.abs(a.y - b.y) < 2, JSON.stringify([side, spot, a, b])); }
  }
});

test('처음부터 있는 템플릿의 설명은 실제로 작동하는 것만 적는다', () => {
  const says: Record<string, [RegExp, (l: Look) => boolean][]> = {
    tale: [[/천천히 확대/, (l) => l.move === 'in' && l.power > 0], [/두 화면이 겹/, (l) => l.transition.section.kind === 'dis'], [/윤곽선/, (l) => channelOf(l, 'landscape').caption.outline !== null]],
    hist: [[/따뜻한 색감/, (l) => l.tone === 'warm'], [/반투명 띠/, (l) => l.caption.back.kind === 'band' && l.caption.back.opacity < 1], [/검은 화면/, (l) => l.transition.section.kind === 'fade']],
    case: [[/흑백/, (l) => l.tone === 'mono'], [/위에서 아래로/, (l) => l.move === 'down'], [/왼쪽에 세로선/, (l) => l.caption.back.kind === 'line' && l.caption.back.side === 'left' && SIDES.every((s) => l.caption.place[s].x === 0)]],
    know: [[/원래 색/, (l) => l.tone === 'none' && !l.grain], [/움직임 없이/, (l) => l.move === 'none'], [/상자 자막/, (l) => l.caption.back.kind === 'box'], [/숫자를 강조/, (l) => l.caption.mark.numbers]],
    prod: [[/원래 색/, (l) => l.tone === 'none'], [/옆으로/, (l) => l.move === 'pan'], [/큰 글자/, (l) => l.caption.size > 1], [/그림자/, (l) => channelOf(l, 'landscape').caption.shadow]],
  };
  assert.deepEqual(BASIC.map((t) => t.id), Object.keys(says));
  for (const t of BASIC) { for (const [said, works] of says[t.id]!) assert.ok(said.test(t.say) && works(t.look), `${t.name} ${said}`); assert.equal(hardToRead(t.look), null, t.name); }
});
test('템플릿과 달라진 점은 보이는 것만 적는다', () => {
  assert.deepEqual(diffs(FIRST_LOOK, FIRST_LOOK), []);
  assert.deepEqual(diffs(FIRST_LOOK, like({back: back({round: 20, color: '#FFFFFF'})})), [], '배경이 없으면 모서리와 배경색은 보이지 않는다');
  assert.deepEqual(diffs(FIRST_LOOK, like({size: 1.1, back: back({kind: 'box'})}, {tone: 'mono'})), ['자막 배경', '자막 크기', '색감']);
});
test('읽기 어려운 색은 까닭을 알린다', () => {
  assert.equal(hardToRead(FIRST_LOOK), null);
  assert.match(hardToRead(like({back: back({kind: 'box', opacity: 0.5})}))!, /밝은 사진/);
  assert.match(hardToRead(like({back: back({kind: 'band', color: '#FFFFFF'})}))!, /배경색/);
  assert.match(hardToRead(like({color: '#1A1D21', back: back({kind: 'box'})}))!, /배경색/);
  assert.match(hardToRead(like({outline: {color: '#10131C', size: 0}}))!, /윤곽선/);
  assert.match(hardToRead(like({color: '#1A1D21'}))!, /윤곽선 색/);
  const image = like({back: back({kind: 'image', file: '0123456789abcdef-600x200.png'})});
  assert.deepEqual([hardToRead(image, [20, 20, 20]), /배경 이미지/.test(hardToRead(image, [240, 240, 240]) ?? '')], [null, true]);
});

test('숫자와 횟수, 고른 낱말을 강조한다', () => {
  const on = (text: string, numbers: boolean, words: string[] = []) => piecesOf(text, numbers, words).filter((p) => p.on).map((p) => p.text);
  assert.deepEqual(on('1889년에 7천 톤, 두 시간 동안 다섯 번', true), ['1889년', '7천 톤', '두 시간', '다섯 번']);
  assert.deepEqual(on('에펠은 탑을 지켰습니다', false, ['에펠', '없는 말']), ['에펠']);
  assert.equal(piecesOf('두 사람이 3번', true, ['사람']).map((p) => p.text).join(''), '두 사람이 3번');
});

/** 글자의 폭은 브라우저가 잰다. 여기서는 한글 한 자를 0.87로 어림한다. 진짜 글꼴과 견주는 것은 screens-film이 한다 */
Object.assign(globalThis, {document: {createElement: () => ({getContext: () => ({font: '', measureText: (t: string) => ({width: [...t].reduce((n, c) => n + (c === ' ' ? 23 : 87), 0)})})})}});
test('지도, 숫자, 문서의 글자와 겹치는 장면을 찾고, 그 장면만 빈자리로 옮길 수 있다', () => {
  const assets: Record<string, Asset> = {photo: {kind: 'photo', credit: 'NASA', src: '', width: 1200, height: 900}, number: {kind: 'number', credit: '', label: '남은 시간', value: '20년'}, document: {kind: 'document', credit: '', heading: 'A', before: '', highlight: '글 '.repeat(120), after: '', original: null}};
  for (const orientation of SIDES) {
    const picks = ['photo', 'number', 'document'], {lines, total} = timesOf(picks.map((_, i) => ({id: `0${i}`, text: '가나다라 마바사', seconds: 3, gap: 0.3})));
    const film = (look: Look, own: Partial<RowIn> = {}) => ({channel: channelOf(look, orientation), orientation, assets, maps: {}, narration: [], logo: null, back: null, timeline: buildTimeline(lines, total, resolve(picks.map((pick, i) => row(`0${i}a`, {pick, ...(i === 1 && own)})), look, new Set()))});
    assert.ok(!hitsOf(film(FIRST_LOOK)).has('00a'), '사진 위의 자막은 겹치지 않는다');
    const middle = like({place: {...FIRST_LOOK.caption.place, [orientation]: spotOf(4, orientation)}}), hits = hitsOf(film(middle));
    assert.deepEqual([hits.get('01a'), hits.get('02a')], [['큰 숫자'], ['문서 글']], orientation);
    const free = freeSpot(film(middle), '01a')!;
    assert.ok(free && !hitsOf(film(middle, {look: withLook(null, {place: {[orientation]: free}})})).has('01a'));
    assert.ok(!hitsOf(film(middle, {look: withLook(null, {hidden: true})})).has('01a'), '숨긴 자막은 겹치지 않는다');
  }
});

test('비교할 것이 있는 숫자만 사진 위에 얹고, 전에 만든 숫자 화면은 넘기는 값이 그대로다', () => {
  const drawn = {label: '남은 나무', value: '1,200그루', quote_part: '1,200', source_id: 'x1'}, m = {kind: 'number', credit: 'NASA', width: 1920, height: 1080, file: null, ai: null} as unknown as Parameters<typeof assetOf>[0];
  const old = Media.shape.media.element.shape.drawn.parse(drawn);
  assert.deepEqual(assetOf({...m, drawn: old}, [], () => ''), {kind: 'number', credit: 'NASA', label: '남은 나무', value: '1,200그루'});
  assert.deepEqual(assetOf({...m, file: 'a.jpg', drawn: {...drawn, versus: {label: '처음', value: '3,000그루'}, back: 'm2'}}, [], () => '/a.jpg'), {kind: 'number', credit: 'NASA', label: '남은 나무', value: '1,200그루', versus: {label: '처음', value: '3,000그루'}, back: {src: '/a.jpg', width: 1920, height: 1080}});
  assert.deepEqual(barsOf('1,200그루', '3,000그루'), [0.4, 1]);
  assert.deepEqual(barsOf('1만 7,551초', '10초')?.[0], 1);
  assert.equal(barsOf('10초', '3명'), null, '단위가 다르면 막대로 견주지 않는다');
});

test('막대는 확실히 하나의 수로 읽을 때만 그린다', () => {
  const ratio = (a: string, b: string) => { const bars = barsOf(a, b); return bars && Math.round((bars[0] / bars[1]) * 1000) / 1000; };
  const good: [string, string, number][] = [
    ['1억 5천만 원', '2천만 원', 7.5], ['천만 명', '5백만 명', 2], ['백만 원', '50만 원', 2], ['3조 2천억 원', '8천억 원', 4], ['1만 7,551초', '10초', 1755.1], ['3천 5백 명', '700명', 5], ['1.5억 원', '3천만 원', 5], ['2.5천만 원', '5백만 원', 5],
    ['45.5%', '91%', 0.5], ['0.5%', '2%', 0.25], ['1,200그루', '3,000그루', 0.4], ['12,345.5km', '24,691km', 0.5], ['약 30톤', '10톤', 3], ['$1,200', '$300', 4], ['120km/h', '60km/h', 2], ['100년', '20년', 5], ['1억 원', '5,000만 원', 2], ['1,500여 명', '300명', 5],
  ];
  for (const [a, b, want] of good) assert.equal(ratio(a, b), want, `${a} / ${b}`);
  const bad: [string, string][] = [
    ['1시간 20분', '2시간 5분'], ['5피트 9인치', '6피트 1인치'], ['12분의 1', '3분의 1'], ['12분의 일', '3분의 일'], ['1/3', '1/12'], ['3~5명', '10~20명'], ['3-5명', '10-20명'], ['3에서 5명', '2에서 9명'], ['-5%', '10%'], ['−5%', '−10%'], ['영하 5도', '영하 20도'],
    ['1시간 반', '2시간 반'], ['2시간반', '4시간반'], ['3 대 1', '5 대 1'], ['3:1', '5:1'], ['1965년', '2020년'], ['2위', '10위'], ['3번째', '9번째'], ['15도', '30도'], ['10초', '3명'], ['1,20명', '300명'], ['1만 20000명', '3만명'], ['5천 1200원', '6천원'], ['만 20세', '만 35세'], ['몇 명', '3명'], ['0명', '0명'], ['', ''], ['1.2.3명', '3명'], ['1.5억 3천만 원', '2억 원'],
  ];
  for (const [a, b] of bad) assert.equal(barsOf(a, b), null, `${a} / ${b}`);
});
