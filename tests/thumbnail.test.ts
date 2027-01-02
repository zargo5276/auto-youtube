import assert from 'node:assert/strict';
import {test} from 'node:test';
import {Project} from '../src/schema.ts';
import {aimOf, cropOf, firstPhotos, fit, LAYOUTS, LEAD, mayEdit, phoneSize, photosOf, placesOf, plansOf, shortTitle, SIZE, spotsOf, THUMB} from '../src/thumbnail.ts';

/** 한글 한 글자는 92, 빈칸은 25로 어림한다 */
const measure = (line: string) => [...line].reduce((n, c) => n + (c === ' ' ? 25 : 92), 0);
const item = (id: string, more: object = {}) => ({id, kind: 'photo', source: 'nasa', title: id, license: 'NASA 이용 지침', use: 'credit', credit: '', drawn: null, ai: null, file: `${id}.jpg`, thumb: null, width: 1600, height: 1200, allowed: false, ...more}) as any;
const sides = ['long', 'short'] as const;

test('고칠 수 없는 이용 조건의 사진은 후보에서 뺀다', () => {
  for (const license of ['CC BY-ND 4.0', 'CC BY-NC 2.0', 'CC BY-NC-ND 4.0', 'CC BY-SA 4.0', 'Attribution-NoDerivs', 'Non-Commercial', '변경 금지', '출처 표시, 비영리']) assert.equal(mayEdit({license, use: 'credit'}), false, license);
  for (const license of ['CC BY 4.0', 'CC0', '퍼블릭 도메인', 'NASA 이용 지침', 'Pixabay 콘텐츠 라이선스', '사용 허락 확인함', 'NASA 자료. 미국에서 대체로 저작권이 없다.']) assert.equal(mayEdit({license, use: 'ok'}), true, license);
  assert.equal(mayEdit({license: '이용 조건 모름', use: 'ask'}), false);
});

test('완성 영상의 출처에 있는 사진만 나온다. 클립, 지도, 음악은 아니다', () => {
  const media = [item('a'), item('unused'), item('clip', {kind: 'clip'}), item('map', {kind: 'map', drawn: {}}), item('nd', {license: 'CC BY-ND 4.0'}), item('gone', {file: null})];
  const {photos, held} = photosOf(['a', 'clip', 'map', 'nd', 'gone', 'song'].map((id) => ({id})), media);
  assert.deepEqual([photos.map((m) => m.id), held], [['a'], 1]);
});

test('짧은 제목: 짧으면 그대로, 길면 쉼표나 물음표에서, 그래도 길면 낱말에서 끊는다', () => {
  assert.equal(shortTitle('우주로 간 샌드위치'), '우주로 간 샌드위치');
  assert.equal(shortTitle('샌드위치 하나가 우주로 갔다, 그리고 의회가 예산 청문회에서 이 일을 물었다'), '샌드위치 하나가 우주로 갔다');
  assert.equal(shortTitle('우주비행사가 주머니에 숨겨 간 음식 때문에 의회가 열린 놀라운 사건의 전말', ['우주로 간 샌드위치']), '우주로 간 샌드위치');
  const cut = shortTitle('우주비행사가 주머니에 숨겨 간 음식 때문에 의회가 열린 놀라운 사건의 전말');
  assert.ok(cut.replace(/\s/g, '').length <= 18 && '우주비행사가 주머니에 숨겨 간 음식 때문에 의회가 열린 놀라운 사건의 전말'.startsWith(`${cut} `), cut);
  assert.ok(shortTitle('가'.repeat(90)).length <= THUMB.most);
});

test('세 배치와 모든 글자 자리에서 글이 상자를 넘지 않고, 짧은 제목은 폭 168px에서도 읽힌다', () => {
  for (const side of sides) for (const layout of LAYOUTS) for (const {value} of spotsOf(layout, side)) {
    const p = placesOf(layout, value, side), {w, h} = SIZE[side];
    for (const box of [p.photo, p.text, ...(p.panel ? [p.panel] : [])]) assert.ok(box.x >= 0 && box.y >= 0 && box.x + box.w <= w && box.y + box.h <= h, `${side} ${layout} ${value}`);
    for (const text of ['우주로 간 샌드위치', '샌드위치 하나가 규칙을 바꾼 날', '왜?', '우주비행사의\n점심']) {
      const {size, lines} = fit(text, p.text, p, measure);
      assert.equal(lines.join(' '), text.replace('\n', ' '));
      assert.ok(lines.every((l) => measure(l) * size / 100 <= p.text.w + 0.5) && lines.length * size * LEAD <= p.text.h + 0.5);
      assert.ok(phoneSize(size, side) >= THUMB.read, `${side} ${layout}: ${text} ${phoneSize(size, side)}`);
    }
    // 오른쪽 아래에는 유튜브가 영상 길이를 적는다. 글 상자가 그 자리에 닿지 않는다
    if (side === 'long' && layout !== 'half') assert.ok(p.text.x + p.text.w <= w - 160 || p.text.y + p.text.h <= h - 60, `${layout} ${value}`);
  }
});

test('세 안의 사진 자리는 서로 다르고, 사진이 넉넉하면 안마다 다른 사진이 들어간다', () => {
  for (const side of sides) assert.equal(new Set(LAYOUTS.map((l) => JSON.stringify(placesOf(l, 'a', side).photo))).size, 3);
  const many = firstPhotos([item('wide', {width: 2000, height: 800}), item('square', {width: 1500, height: 1500}), item('film', {width: 1920, height: 1080}), item('tiny', {width: 200, height: 150})], 'long');
  assert.deepEqual(many, {full: 'film', half: 'square', band: 'wide'});
  assert.deepEqual(firstPhotos([item('one')], 'long'), {full: 'one', half: 'one', band: 'one'});
  assert.deepEqual(firstPhotos([], 'long'), {full: null, half: null, band: null});
});

test('사진은 늘어나지 않고 잘리며, 보일 부분을 옮겨도 사진 밖으로 나가지 않는다', () => {
  for (const focus of [null, 0, 50, 100]) for (const photo of [{width: 1000, height: 2000}, {width: 3000, height: 500}, {width: 1600, height: 900}]) {
    const box = {w: 1280, h: 720}, c = cropOf(photo, box, focus);
    assert.ok(Math.abs(c.w / c.h - 1280 / 720) < 1e-9 && c.x >= 0 && c.y >= 0 && c.x + c.w <= photo.width + 1e-6 && c.y + c.h <= photo.height + 1e-6);
  }
  assert.equal(cropOf({width: 1600, height: 900}, {w: 1280, h: 720}, null).axis, null);
});

test('정하지 않았으면 장면에 저장된 눈길 자리가 보이고, 이용자가 옮긴 것이 그보다 먼저다', () => {
  const photo = {width: 1658, height: 2560};
  for (const side of sides) for (const layout of LAYOUTS) for (const y of [0.05, 0.3, 0.6, 0.95]) {
    const {photo: box} = placesOf(layout, 'a', side), c = cropOf(photo, box, null, [0.5, y], aimOf(layout, 'a'));
    assert.ok(c.y <= y * 2560 && c.y + c.h >= y * 2560 && c.y >= 0 && c.y + c.h <= 2560 + 1e-6, `${side} ${layout} ${y}`);
  }
  assert.equal(cropOf(photo, {w: 1232, h: 428}, 80, [0.5, 0.1]).focus, 80);
});

test('종이 띠에는 세로 사진보다 가로 사진이 먼저 간다. 가로 사진이 하나뿐이면 세로 사진을 길게 자르지 않고 되풀이한다', () => {
  const tall = (id: string) => item(id, {width: 1669, height: 2560}), wide = (id: string) => item(id, {width: 2560, height: 1678});
  const two = firstPhotos([tall('a'), tall('b'), wide('c'), tall('d'), wide('e')], 'long');
  assert.deepEqual([two.full, two.band].toSorted(), ['c', 'e']);
  assert.deepEqual(firstPhotos([tall('a'), wide('c'), tall('d')], 'long'), {full: 'c', half: 'a', band: 'c'});
  // 눈길 자리를 모르거나 글에 가릴 사진은 뒤로 미룬다
  assert.equal(firstPhotos([tall('low'), tall('high')], 'short', new Map([['low', [0.5, 0.6]], ['high', [0.5, 0.3]]])).full, 'high');
  const known = firstPhotos([wide('none'), wide('a'), wide('b'), wide('c')], 'long', new Map(['a', 'b', 'c'].map((id) => [id, [0.5, 0.3]])));
  assert.deepEqual(Object.values(known).toSorted(), ['a', 'b', 'c']);
});

test('고친 것은 그 배치에만 남고, 영상에서 빠진 사진은 처음 사진으로 돌아간다', () => {
  const photos = [item('a'), item('b'), item('c')], about = {title: '우주로 간 샌드위치', titles: [], photos, side: 'long' as const};
  const plans = plansOf({layout: 'half', text: '새 제목', looks: {half: {media: 'b', spot: 'b', focus: 70}}}, about), half = plans.find((p) => p.layout === 'half')!;
  assert.deepEqual(half, {layout: 'half', text: '새 제목', media: 'b', spot: 'b', focus: 70, center: null});
  assert.ok(plans.every((p) => p.text === '새 제목') && plans[0]!.spot === 'a');
  const gone = plansOf({layout: 'half', text: null, looks: {half: {media: 'gone', spot: 'c', focus: 70}}}, about).find((p) => p.layout === 'half')!;
  assert.ok(gone.media !== 'gone' && gone.focus === null && gone.spot === 'a' && gone.text === '우주로 간 샌드위치');
});

test('썸네일 칸이 없는 옛 영상도 그대로 열린다', async () => {
  const fs = await import('node:fs'), old = JSON.parse(fs.readFileSync('samples/space-sandwich/project.json', 'utf8'));
  assert.ok(!('thumbnail' in old));
  assert.equal(Project.parse(old).thumbnail, null);
});
