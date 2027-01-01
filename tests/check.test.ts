import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import {test} from 'node:test';
import {checkLayout, checkPlan} from '../src/server/check.ts';
import {loadProject, ROOT} from '../src/server/files.ts';
import {trim} from '../src/server/voice.ts';
import {FIRST_LOOK, FIRST_OLD, resolve, turnsOf} from '../src/look.ts';
import {OldTemplate, type Look} from '../src/schema.ts';
import type {TextBox} from '../src/video/layout.ts';
import {checkedFrame} from '../src/video/layout.ts';
import {shownCredit, type Asset} from '../src/video/input.ts';
import {captionBox, channelOf, ratioOf} from '../src/video/template.ts';
import {buildTimeline, captionsOf, fitClip, timesOf, wrap, type SceneIn} from '../src/video/timeline.ts';

const load = () => loadProject(path.join(ROOT, 'samples/space-sandwich'));
type Loaded = ReturnType<typeof load>;
const timelineOf = ({script, scenes}: Pick<Loaded, 'script' | 'scenes'>, seconds = 2.5) => {
  const {lines, total} = timesOf(script.lines.map((l) => ({id: l.id, text: l.text, seconds, gap: 0.3})));
  return buildTimeline(lines, total, resolve(scenes.scenes, FIRST_LOOK, turnsOf(script.lines)));
};
const plan = (change: (p: Loaded) => void) => {
  const p = load();
  change(p);
  return checkPlan(p, timelineOf(p)).map((x) => x.check);
};
const media = (p: Loaded, id: string) => p.media.media.find((m) => m.id === id)!;

test('예시 영상은 합성 전 검사에 걸리지 않는다', () => assert.deepEqual(plan(() => {}), []));
test('출처, 이용 조건이 비거나 조건을 모르면 잡는다', () => {
  assert.deepEqual(plan((p) => { media(p, 'food').credit = ' '; }), ['출처']);
  assert.deepEqual(plan((p) => { media(p, 'food').license = ''; }), ['출처']);
  assert.deepEqual(plan((p) => { media(p, 'food').use = 'ask'; }), ['이용 조건']);
});
test('같은 자료의 되풀이를 번호가 달라도 잡는다', () => {
  assert.deepEqual(plan((p) => { p.scenes.scenes[6]!.pick = 'breakfast'; }), ['되풀이']);
  assert.deepEqual(plan((p) => { p.media.media.push({...media(p, 'breakfast'), id: 'other'}); p.scenes.scenes[6]!.pick = 'other'; }), ['되풀이']);
});
test('없는 자료, 바뀐 파일, 짧은 클립, 없는 근거를 잡는다', () => {
  assert.deepEqual(plan((p) => { p.scenes.scenes[0]!.pick = null; }), ['자료']);
  assert.deepEqual(plan((p) => { media(p, 'food').sha256 = '0'.repeat(64); }), ['자료']);
  assert.deepEqual(plan((p) => { p.scenes.scenes[5]!.start = 3; }), ['클립 길이']);
  assert.deepEqual(plan((p) => { p.script.lines[0]!.source_ids = ['x']; }), ['근거']);
});

/* ───────── 편집표 ───────── */

const base: Omit<SceneIn, 'id' | 'line_id' | 'text'> = {pick: null, look: null, motion: 'none', transition: {kind: 'cut', seconds: 0.5}, shift: 0, start: 0, focus: null, insert: null, caption: {text: null, split: null, breaks: [null, null]}};
const scene = (id: string, text: string, more: Partial<SceneIn> = {}): SceneIn => ({...base, id, line_id: id.slice(0, 2), text, ...more});
const four = (more: Partial<SceneIn>[] = []) => [scene('01a', '가나다라 ', more[0]), scene('01b', '마바사아자차', more[1]), scene('02a', '가나다라마바', more[2]), scene('03a', '가나다라마바', more[3])];
const {lines: said, total} = timesOf([{id: '01', text: '가나다라 마바사아자차', seconds: 5, gap: 0.3}, {id: '02', text: '가나다라마바', seconds: 3, gap: 0.6}, {id: '03', text: '가나다라마바', seconds: 3, gap: 0.3}]);

test('장면은 빈틈없이 이어지고 길이는 음성에서 나온다', () => {
  const p = load(), t = timelineOf(p, 2.513);
  let at = 0;
  for (const s of t.scenes) { assert.equal(s.from, at); at += s.frames; }
  assert.equal(at, t.frames);
  assert.equal(t.frames, Math.round((p.script.lines.length * 2.513 + (p.script.lines.length - 1) * 0.3) * 30));
});
test('한 문장의 장면은 글자 수의 비율로 나누고, 지워진 문장의 장면은 뺀다', () => {
  const t = buildTimeline(said, total, [...four(), scene('99a', '없는 문장')]);
  assert.deepEqual(t.scenes.map((s) => s.id), ['01a', '01b', '02a', '03a']);
  assert.deepEqual(t.scenes.map((s) => s.from), [0, Math.round(5.3 * 0.4 * 30), Math.round(5.3 * 30), Math.round(8.9 * 30)]);
});
test('전환을 넣고 빼도 장면의 자리와 전체 길이, 자막의 시각이 같다', () => {
  const cut = buildTimeline(said, total, four()), wide = {width: 1500, size: 62, lines: 2};
  for (const kind of ['dis', 'fade'] as const) for (const seconds of [0.3, 0.5, 0.8, 1] as const) {
    const t = buildTimeline(said, total, four(Array(4).fill({transition: {kind, seconds}})));
    assert.equal(t.frames, cut.frames);
    assert.deepEqual(t.scenes.map((s) => [s.from, s.frames]), cut.scenes.map((s) => [s.from, s.frames]));
    assert.deepEqual(captionsOf(t, wide, em), captionsOf(cut, wide, em));
    // 앞 장면은 겹치는 만큼만 더 그린다. 3배보다 짧은 장면에는 넣지 않는다
    t.scenes.forEach((s, i) => {
      if (s.enter) assert.equal(t.scenes[i - 1]!.tail, kind === 'dis' ? s.enter.frames : Math.ceil(s.enter.frames / 2));
      assert.equal(s.enter !== null, i > 0 && s.frames >= seconds * 90);
    });
  }
});
test('경계를 옮겨도 전체 길이와 자막은 그대로고 장면은 1초보다 짧아지지 않는다', () => {
  const plainOne = buildTimeline(said, total, four()), wide = {width: 1500, size: 62, lines: 2};
  for (const shift of [-0.5, 0.5]) {
    const t = buildTimeline(said, total, four([{}, {shift}, {shift: -shift}, {shift}]));
    assert.equal(t.frames, plainOne.frames);
    assert.equal(t.scenes[1]!.from, plainOne.scenes[1]!.from + shift * 30);
    assert.deepEqual(captionsOf(t, wide, em), captionsOf(plainOne, wide, em));
  }
  const {lines, total: short} = timesOf([{id: '01', text: '', seconds: 2.2, gap: 0}]);
  const t = buildTimeline(lines, short, [scene('01a', '가나다라마바사아자'), scene('01b', '차', {shift: 0.5})]);
  assert.ok(t.scenes.every((s) => s.frames >= 30), JSON.stringify(t.scenes.map((s) => s.frames)));
});
test('짧은 클립은 늦추고, 멈추고, 그래도 모자라면 부족하다고 한다', () => {
  assert.deepEqual(fitClip(4, 0, 3), {rate: 1, freeze: 0, enough: true});
  assert.deepEqual(fitClip(3, 0, 4), {rate: 0.75, freeze: 0, enough: true});
  assert.equal(fitClip(3, 0, 4.4).enough, true);
  assert.equal(fitClip(3, 0, 4.6).enough, false);
});

/* ───────── 자막 ───────── */

/** 한글 한 자를 0.87, 띄어쓰기를 0.23으로 어림한다 */
const em = (text: string) => [...text].reduce((n, c) => n + (c === ' ' ? 0.23 : 0.87), 0);
const LONG = '영은 그 뒤로도 다섯 번이나 더 우주에 갔고 마지막에는 우주왕복선의 첫 비행을 이끌었으며 그 뒤에도 오랫동안 우주국에서 일했습니다';
test('긴 자막은 두 줄을 넘지 않게 나누고, 이은 글과 전체 시간은 대사와 같다', () => {
  for (const orientation of ['landscape', 'portrait'] as const) for (const size of [0.85, 1, 1.3]) {
    const {caption} = channelOf({...FIRST_LOOK, caption: {...FIRST_LOOK.caption, size}}, orientation);
    for (const text of [LONG, '짧은 글', '가'.repeat(40), `${'나'.repeat(30)} 다`]) {
      const {lines, total: seconds} = timesOf([{id: '01', text, seconds: Math.max(1, text.length / 6), gap: 0}]), t = buildTimeline(lines, seconds, [scene('01a', text)]), parts = captionsOf(t, caption, em);
      assert.equal(parts.flatMap((p) => p.lines).join('').replace(/\s/g, ''), text.replace(/\s/g, ''));
      assert.ok(parts.every((p) => p.lines.length <= caption.lines && p.lines.every((l) => em(l) * caption.size <= caption.width)), `${orientation} ${size} ${JSON.stringify(parts)}`);
      let at = 0;
      for (const p of parts) { assert.equal(p.from, at); at += p.frames; }
      assert.equal(at, t.frames);
    }
  }
});
test('4.5초를 넘는 자막은 둘로 나누고, 사용자가 정한 글과 나누기, 줄 바꿈을 따른다', () => {
  const one = (seconds: number, caption: Partial<SceneIn['caption']>) => {
    const {lines, total: all} = timesOf([{id: '01', text: '', seconds, gap: 0}]);
    return captionsOf(buildTimeline(lines, all, [scene('01a', '가나 다라 마바 사아', {caption: {...base.caption, ...caption}})]), {width: 1500, size: 62, lines: 2}, em).map((p) => p.lines);
  };
  assert.deepEqual(one(4, {}), [['가나 다라 마바 사아']]);
  assert.deepEqual(one(5, {}), [['가나 다라'], ['마바 사아']]);
  assert.deepEqual(one(5, {split: 0}), [['가나 다라 마바 사아']]);
  assert.deepEqual(one(4, {split: 3}), [['가나'], ['다라 마바 사아']]);
  assert.deepEqual(one(4, {split: 0, breaks: [6, null]}), [['가나 다라', '마바 사아']]);
  assert.deepEqual(one(4, {text: '다른 글'}), [['다른 글']]);
  assert.deepEqual(wrap('하나 둘 셋 넷 다섯 여섯', 7, em), ['하나 둘 셋', '넷 다섯 여섯']);
});

/* ───────── 템플릿 ───────── */

test('로고 이미지는 어디에 두어도 자막, 출처와 겹치지 않고 안전한 자리에 있다', () => {
  for (const orientation of ['landscape', 'portrait'] as const) for (const corner of ['tl', 'tr', 'bl', 'br'] as const) for (const [w, h] of [[480, 150], [200, 200], [150, 400]] as const) for (const width of [4, 12]) {
    const look: Look = {...FIRST_LOOK, caption: {...FIRST_LOOK.caption, size: 1.15}, logo: {...FIRST_LOOK.logo, kind: 'image', corner, width, file: `a-${w}x${h}.png`}}, {logo, caption: c, credit} = channelOf(look, orientation), name = `${orientation} ${corner} ${w}x${h} ${width}`;
    assert.ok(logo && 'box' in logo && Math.abs(logo.box.width / logo.box.height - w / h) < 0.01, name);
    const {x, y, width: lw, height: lh} = logo.box, {x: left, y: top, width: wide, height: tall} = captionBox(c, c.place, c.lines, c.width);
    const hits = (l: number, t2: number, r: number, b: number) => Math.min(r, x + lw) - Math.max(l, x) > 2 && Math.min(b, y + lh) - Math.max(t2, y) > 2;
    assert.ok(!hits(left, top, left + wide, top + tall), `자막 ${name}`);
    const credited = credit!.size * 1.2 * credit!.lines, cl = credit!.align === 'left' ? credit!.x : credit!.x - credit!.width, ct = credit!.baseline - credit!.size;
    assert.ok(!hits(cl, ct, cl + credit!.width, ct + credited), `출처 ${name}`);
    assert.ok(c.width > c.size * 5 && credit!.width > 150, name);
  }
  assert.equal(ratioOf('0123-480x150.png'), 3.2);
});
test('1.0에서 신문, 옆 자막으로 저장한 템플릿도 꽉 찬 화면으로 열린다', () => {
  for (const layout of ['full', 'paper', 'side']) assert.deepEqual(OldTemplate.parse({...FIRST_OLD, layout}), FIRST_OLD);
  assert.equal(OldTemplate.safeParse({...FIRST_OLD, layout: '없는 배치'}).success, false);
  for (const [side, width, height] of [['landscape', 1920, 1080], ['portrait', 1080, 1920]] as const) assert.deepEqual(channelOf(FIRST_LOOK, side).picture, {x: 0, y: 0, width, height});
});

test('음성 앞뒤의 조용한 부분을 자르고, 소리가 없으면 멈춘다', () => {
  const s = new Float32Array(3000).fill(0.5, 1000, 2000);
  assert.equal(trim(s, 1000).length, 1000 + 40 + 39);
  assert.throws(() => trim(new Float32Array(100), 1000));
});

const text = (role: string, t: string, more: Partial<TextBox> = {}): TextBox => ({role, text: t, lines: 1, size: 60, left: 600, right: 1300, top: 930, bottom: 1010, ...more});
const layoutChecks = (change: (texts: TextBox[]) => void, orientation: 'landscape' | 'portrait' = 'landscape', first: Asset = {kind: 'photo', credit: 'NASA', src: '', width: 1, height: 1}) => {
  const p = load(), t = timelineOf(p), one = {...t, scenes: t.scenes.slice(0, 1)}, words = one.scenes[0]!.text;
  const texts = orientation === 'landscape'
    ? [text('caption', words), text('credit', 'NASA', {left: 1700, right: 1820, top: 60, bottom: 90}), text('screen', '코코아비치', {top: 400, bottom: 480})]
    : [text('caption', words, {left: 100, right: 800, top: 1100, bottom: 1200}), text('credit', 'NASA', {left: 64, right: 200, top: 300, bottom: 340})];
  change(texts);
  return checkLayout([{frame: checkedFrame(one.scenes[0]!), texts}], one, {breakfast: first}, channelOf(FIRST_LOOK, orientation), orientation).map((x) => x.check);
};
test('바른 글자 자리는 통과한다', () => {
  assert.deepEqual(layoutChecks(() => {}), []);
  assert.deepEqual(layoutChecks(() => {}, 'portrait'), []);
});
test('자막이 세 줄이거나, 밖으로 나가거나, 대사와 다르면 잡는다', () => {
  assert.deepEqual(layoutChecks((t) => { t[0]!.lines = 3; }), ['자막']);
  assert.deepEqual(layoutChecks((t) => { t[0]!.bottom = 1060; }), ['자막']);
  assert.deepEqual(layoutChecks((t) => { Object.assign(t[0]!, {left: 100, right: 1640}); }), ['자막']);
  assert.deepEqual(layoutChecks((t) => { t[0]!.bottom = 1300; }, 'portrait'), ['자막']);
  assert.deepEqual(layoutChecks((t) => { t[0]!.text = '다른 말입니다'; }), ['자막']);
});
test('화면에 출처가 없거나, 겹치거나, 자막과 같은 말이면 잡는다', () => {
  assert.deepEqual(layoutChecks((t) => { t.splice(1, 1); }), ['출처']);
  assert.deepEqual(layoutChecks((t) => { t[2]!.top = 900; t[2]!.bottom = 1000; }), ['글자 자리']);
  assert.deepEqual(layoutChecks((t) => { t[2]!.text = '존 영이 스테이크를'; }), ['같은 말']);
});

test('화면의 출처는 이름이 길어도 받은 곳과 이용 조건이 남는다', () => {
  assert.equal(shownCredit('Agence Rol. Agence photographique (commanditaire), Wikimedia Commons, Public domain', 2), 'Agence Rol. Agence photographique…, Wikimedia Commons, Public domain');
  assert.equal(shownCredit('Unknown author Unknown author, Wikimedia Commons, CC BY 2.0', 2), '작가 모름, Wikimedia Commons, CC BY 2.0');
  assert.equal(shownCredit('NASA S65-1', 1), 'NASA S65-1');
});

test('큰 숫자 화면은 자막과 같은 숫자를 보여도 된다. 다른 화면은 잡는다', () => {
  const same = (t: TextBox[]) => { t[2]!.text = '존 영이 스테이크를'; };
  assert.deepEqual(layoutChecks(same, 'landscape', {kind: 'number', credit: 'NASA', label: '값', value: '30초'}), []);
  assert.deepEqual(layoutChecks(same), ['같은 말']);
});
