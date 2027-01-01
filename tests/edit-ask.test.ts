import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import {after, before, test} from 'node:test';
import {sideOf, spotOf, type Side} from '../src/look.ts';
import {pickedOf, type Proposal} from '../src/proposal.ts';
import {songIn} from '../src/sound.ts';
import {changesOf, signsOf, timelineWith, type Whole} from '../src/video/rows.ts';
import {channelOf} from '../src/video/template.ts';
import {ready, type Ready} from './ready.ts';
import {removeFolder, startApp} from './start-app.ts';
import {SONG_HZ, toneFile} from './tone.ts';

/** AI 편집 요청: 요청 20개에서 안내한 장면과 실제로 달라진 장면이 같고, 적용하기 전에는 아무것도 저장하지 않는다. claude는 가짜다 */
let r: Ready, id = '', ids: string[] = [];
type Data = Whole & {view: Whole['view'] & {prints: unknown}; script: Whole['script']};
const get = async (): Promise<Data> => r.get(id);
before(async () => { r = await ready(24390, {lines: 7, find: true}); id = await r.make(); ids = (await get()).view.board.map((b) => b.id); });
after(async () => { await r?.app.kill(); if (r) removeFolder(r.dir); });

const KEYS = ['place', 'font', 'size', 'color', 'outline_color', 'outline_size', 'back', 'back_color', 'back_opacity', 'back_pad', 'back_round', 'line_side', 'line_color', 'line_thick', 'mark_numbers', 'mark_color', 'move', 'power', 'scene_transition', 'section_transition', 'transition_seconds', 'tone', 'grain', 'credit'];
type Answer = {all: object | null; scenes: object[]; sound: object | null; say: string; cannot: string | null};
const all = (more: object): Answer => ({all: {...Object.fromEntries(KEYS.map((k) => [k, null])), ...more}, scenes: [], sound: null, say: '바꿉니다.', cannot: null});
const some = (...rows: ({at: number[]} & Record<string, unknown>)[]): Answer => ({all: null, scenes: rows.map(({at, ...more}) => ({ids: at.map((i) => ids[i]), place: null, hide: null, marks: null, move: null, transition: null, transition_seconds: null, shift: null, gap: null, ...more})), sound: null, say: '바꿉니다.', cannot: null});
const no = (cannot: string) => ({all: null, scenes: [], sound: null, say: '', cannot});

/** 소리만 바꾸는 답 */
const heard = (music: object | null, ...effects: ({at: number[]} & Record<string, unknown>)[]): Answer => ({all: null, scenes: [], sound: {music: music && {on: null, sections: null, song: null, below: null, duck: null, ...music}, effects: effects.map(({at, when = null, ...more}) => ({ids: at.map((i) => ids[i]), sound: null, below: null, ...more, at: when}))}, say: '소리를 바꿉니다.', cannot: null});

const files = () => { const dir = path.join(r.app.data, 'projects', id); return fs.readdirSync(dir, {recursive: true, encoding: 'utf8'}).filter((f) => fs.statSync(path.join(dir, f)).isFile()).sort().map((f) => `${f} ${createHash('sha256').update(fs.readFileSync(path.join(dir, f))).digest('hex')}`); };
const ask = async (answers: unknown[], target: unknown = null, side: Side = 'landscape') => { r.claude({tasks: {edit: answers}}); return r.app.call('POST', `/projects/${id}/edit/ask`, {text: '이렇게 바꿔 줘', target, side}); };
const beforeOf = (d: Data) => ({edit: d.edit, scenes: d.scenes.scenes, lines: d.script.lines, side: sideOf(d.project)});
/** 안내를 만드는 함수를 쓰지 않고, 틀이 받는 값이 달라진 장면을 센다 */
function drawn(d: Data) {
  const {timeline, look} = timelineWith(d), side = sideOf(d.project), {caption: {place, ...caption}, ...channel} = channelOf(look, side), next = (i: number) => { const after = timeline.scenes[i + 1]; return after ? after.said.from - timeline.scenes[i]!.said.from : 0; };
  return new Map(timeline.scenes.map((s, i) => [s.id, JSON.stringify([caption, channel, s.look?.place[side] ?? place, s.look?.hidden ?? false, s.look?.marks ?? [], s.motion, s.enter, s.from - s.said.from, next(i)])]));
}

test('요청 20개: 안내한 장면과 실제로 달라진 장면이 같고, 한 번에 되돌아간다', async () => {
  const photos = async () => { const d = await get(); return d.scenes.scenes.flatMap((s, i) => (d.media.media.find((m) => m.id === s.pick)?.kind === 'photo' ? [i] : [])); }, [p0, p1] = await photos() as [number, number], {script: {lines}, scenes: {scenes}} = await get(), word = scenes[2]!.text.trim().split(' ')[0]!, gapped = scenes.findLastIndex((s) => s.line_id === lines.at(-2)!.id);
  const list: [name: string, answer: Answer][] = [
    ['자막을 위로', all({place: 'tc'})], ['자막을 왼쪽 아래로', all({place: 'bl'})], ['자막을 크게', all({size: 120})], ['상자 배경', all({back: 'box', back_opacity: 85})], ['글 왼쪽에 노란 선', all({back: 'line', line_side: 'left', line_color: '#f4d35e'})],
    ['명조로', all({font: 'batang'})], ['글자색', all({color: '#F4D35E'})], ['흑백', all({tone: 'mono'})], ['필름 질감 끄기', all({grain: false})], ['출처 숨기기', all({credit: false})],
    ['장면이 바뀔 때 겹치게', all({scene_transition: 'dis', section_transition: 'dis', transition_seconds: 0.3})], ['3번만 가운데로', some({at: [2], place: 'mc'})], ['낱말 강조', some({at: [2], marks: [word]})], ['1번과 4번 자막 숨기기', some({at: [0, 3], hide: true})],
    ['사진 하나는 멈추기', some({at: [p0], move: 'none'})], ['사진 둘은 옆으로', some({at: [p0, p1], move: 'pan'})], ['화면을 먼저 바꾸기', some({at: [2], shift: -0.2})], ['한 문장 뒤를 길게', some({at: [gapped], gap: 0.6})], ['검은 화면으로 넘어가기', some({at: [4], transition: 'fade', transition_seconds: 0.3})],
    ['자막은 가운데, 3번은 숨기기', {...some({at: [2], hide: true}), all: all({place: 'mc'}).all}],
  ];
  assert.equal(list.length, 20);
  for (const [name, answer] of list) {
    const was = await get(), saved = files(), {status, body} = await ask([answer]);
    assert.equal(status, 200, `${name} ${JSON.stringify(body)}`);
    assert.deepEqual(files(), saved, `${name}: 적용하기 전에는 저장하지 않는다`);
    const change = pickedOf(body as Proposal, new Set(), beforeOf(was)), told = changesOf(signsOf(was), signsOf(was, change)).map((x) => x.id), old = drawn(was);
    assert.equal((await r.app.call('PATCH', `/projects/${id}/edit`, change)).status, 200, name);
    const now = await get(), seen = [...drawn(now)].filter(([k, v]) => old.get(k) !== v).map(([k]) => k);
    assert.ok(told.length > 0, name);
    assert.deepEqual(told, seen, `${name}: 안내 ${told.length}, 실제 ${seen.length}`);
    // 되돌리기는 바꾼 칸의 앞의 값을 한 번에 보낸다
    const back = {...(change.look && {look: was.edit.look}), scenes: change.scenes.map(({id: s, ...row}) => ({id: s, ...Object.fromEntries(Object.keys(row).map((k) => [k, (was.scenes.scenes.find((x) => x.id === s) as any)[k]]))})), gaps: change.gaps.map((g) => ({id: g.id, gap: was.script.lines.find((l) => l.id === g.id)!.gap}))};
    assert.equal((await r.app.call('PATCH', `/projects/${id}/edit`, back)).status, 200);
    assert.deepEqual([...drawn(await get())], [...old], `${name}: 되돌리기`);
  }
});

test('들어줄 수 없는 요청은 까닭을 보이고 아무 장면도 바꾸지 않는다', async () => {
  const saved = files(), was = await get();
  for (const why of ['로고를 움직이는 기능은 없습니다.', '음악을 찾아 넣을 수는 없습니다.']) {
    const {body} = await ask([no(why)]), change = pickedOf(body, new Set(), beforeOf(was));
    assert.deepEqual([body.cannot, body.look, changesOf(signsOf(was), signsOf(was, change))], [why, null, []]);
  }
  assert.deepEqual(files(), saved);
});

test('고른 장면만 바뀐다. 직접 정한 장면은 처음에 빠져 있고, 고르지 않은 장면은 지금 모습 그대로다', async () => {
  const side = sideOf((await get()).project), mine = {place: {landscape: null, portrait: null, [side]: {x: 0, y: 1}}, hidden: false, marks: []};
  await r.app.call('PATCH', `/projects/${id}/edit`, {scenes: [{id: ids[1], look: mine}]});
  const was = await get(), {body} = await ask([all({place: 'tc'})]), off = new Set([...body.own as string[], ids[3]!]), change = pickedOf(body, off, beforeOf(was));
  assert.deepEqual(body.own, [ids[1]]);
  await r.app.call('PATCH', `/projects/${id}/edit`, change);
  const now = await get(), old = drawn(was), seen = [...drawn(now)].filter(([k, v]) => old.get(k) !== v).map(([k]) => k);
  // 영상 전체의 자리는 바뀌었지만 뺀 둘은 앞의 자리에 묶였다
  assert.deepEqual(seen, ids.filter((x) => !off.has(x)));
  assert.deepEqual(changesOf(signsOf(was), signsOf(was, change)).map((x) => x.id), seen);
  await r.app.call('PATCH', `/projects/${id}/edit`, {look: was.edit.look, scenes: [{id: ids[1], look: null}, {id: ids[3], look: null}]});
});

test('구간이나 장면을 고르면 그 안에서만 바꾼다. 장면마다 다르게 할 수 없는 것은 까닭을 알린다', async () => {
  const was = await get(), {body} = await ask([all({place: 'tc', tone: 'mono'})], {scene: ids[2]});
  assert.deepEqual([body.look, body.scenes.map((s: any) => s.id)], [null, [ids[2]]]);
  assert.match(body.cannot, /장면마다 다르게 할 수 없습니다/);
  assert.deepEqual(changesOf(signsOf(was), signsOf(was, pickedOf(body, new Set(), beforeOf(was)))).map((x) => x.id), [ids[2]]);
  assert.equal((await ask([], {section: 's99'})).status, 404);
});

test('범위를 벗어난 답은 한 번 다시 시키고, 그래도 틀리면 쓰지 않는다', async () => {
  const saved = files(), wrong = all({size: 500}), other = some({at: [0], place: 'tc'});
  assert.deepEqual((await ask([wrong, all({size: 110})])).body.look.caption.size, 1.1);
  assert.equal(r.calls('edit').length, 2);
  for (const bad of [wrong, all({color: 'red'}), all({back: 'image'}), {...other, scenes: [{...other.scenes[0], ids: ['99z']}]}]) assert.equal((await ask([bad, bad])).status, 500, JSON.stringify(bad).slice(0, 80));
  assert.equal((await ask([other, other], {scene: ids[1]})).status, 500, '고른 대상 밖은 바꾸지 않는다');
  assert.deepEqual(files(), saved);
});

test('보고 있는 방향의 자막만 안내하고 바꾼다', async () => {
  const was = await get(), {body} = await ask([all({place: 'tc'})], null, 'portrait'), before = {...beforeOf(was), side: 'portrait' as const}, change = pickedOf(body, new Set(), before);
  assert.deepEqual(body.look.caption.place, {...was.edit.look.caption.place, portrait: spotOf(1, 'portrait')});
  assert.equal(changesOf(signsOf(was, {side: 'portrait'}), signsOf(was, {...change, side: 'portrait'})).length, ids.length, '보고 있는 방향에서는 모두 달라진다');
  assert.equal(changesOf(signsOf(was), signsOf(was, change)).length, 0, '다른 방향은 그대로다');
  const one = (await ask([some({at: [1], place: 'mc'})], null, 'portrait')).body.scenes[0].look.place;
  assert.deepEqual(one, {landscape: null, portrait: spotOf(4, 'portrait')});
});

test('직접 숨긴 자막을 다시 보이게 하는 장면은 직접 정한 장면이라 처음에 빠져 있다', async () => {
  await r.app.call('PATCH', `/projects/${id}/edit`, {scenes: [{id: ids[1], look: {place: {landscape: null, portrait: null}, hidden: true, marks: []}}]});
  assert.deepEqual((await ask([some({at: [0, 1], hide: false})])).body.own, [ids[1]]);
  await r.app.call('PATCH', `/projects/${id}/edit`, {scenes: [{id: ids[1], look: null}]});
});

test('저장할 수 없이 긴 강조 낱말은 제안에 넣지 않는다', async () => {
  const was = await get(), first = was.scenes.scenes[0]!, long = '아주긴낱말'.repeat(9);
  await r.app.call('PATCH', `/projects/${id}/scenes`, [{id: ids[0], caption: {text: `${long} 끝`, split: null, breaks: [null, null]}}]);
  const {body} = await ask([some({at: [0], marks: [long, '끝']})]);
  assert.deepEqual(body.scenes[0].look.marks, ['끝']);
  assert.equal((await r.app.call('PATCH', `/projects/${id}/edit`, pickedOf(body, new Set(), beforeOf(await get())))).status, 200, '제안한 것은 그대로 적용된다');
  await r.app.call('PATCH', `/projects/${id}/scenes`, [{id: ids[0], caption: first.caption, look: null}]);
});

test('고른 대상에 넣지 못한 전환은 까닭을 적고, 직접 정한 전환을 바꾸는 장면은 표시한다', async () => {
  const one = async (answer: Answer, at: number) => (await ask([answer], {scene: ids[at]})).body as Proposal;
  assert.match((await one(all({scene_transition: 'dis'}), 0)).cannot ?? '', /첫 장면/);
  assert.match((await one(some({at: [0], transition: 'dis'}), 0)).cannot ?? '', /첫 장면/);
  assert.match((await one(all({section_transition: 'fade'}), 1)).cannot ?? '', /구간이 바뀌는 장면이 없어/);
  await r.app.call('PATCH', `/projects/${id}/edit`, {scenes: [{id: ids[2], transition: {kind: 'fade', seconds: 0.5}}]});
  const {scenes, own, cannot} = await one(all({scene_transition: 'dis'}), 2);
  assert.deepEqual([scenes, own, cannot], [[{id: ids[2], transition: {kind: 'dis', seconds: 0.5}}], [ids[2]], null]);
  await r.app.call('PATCH', `/projects/${id}/edit`, {scenes: [{id: ids[2], transition: null}]});
});

test('음악과 효과음: 넣어 둔 것만 바꾸고, 안내와 실제가 같고, 못 하는 것은 까닭을 적는다', async () => {
  const none = (await ask([heard({on: true})])).body as Proposal;
  assert.deepEqual([none.music, none.cannot], [[], '올려 둔 음악이 없습니다. 소리 메뉴에서 음악 파일을 먼저 넣어 주세요.']);
  const add = async (name: string) => { toneFile(path.join(r.dir, `${name}.wav`), 8, SONG_HZ + name.length * 50, () => 0.2, 44100); const res = await fetch(`${r.app.url}/api/projects/${id}/sounds?${new URLSearchParams({kind: 'music', allowed: '1', info: JSON.stringify({title: name, author: '', page_url: null, license: 'own', terms: '', content_id: 'no', received: '2026-12-31'})})}`, {method: 'PUT', headers: {'x-app': '1'}, body: new Uint8Array(fs.readFileSync(path.join(r.dir, `${name}.wav`)))}); assert.equal(res.status, 200); return ((await res.json()) as {id: string}).id; };
  const song = await add('배경'), sections = [...new Set((await get()).script.lines.map((l) => l.section_id))], first = sections[0]!, patch = (c: object) => r.app.call('PATCH', `/projects/${id}/edit`, c);
  const run = async (answer: Answer, target: unknown = null) => {
    const was = await get(), saved = files(), {status, body} = await ask([answer], target);
    assert.equal(status, 200, JSON.stringify(body)); assert.deepEqual(files(), saved, '적용하기 전에는 저장하지 않는다');
    const change = pickedOf(body as Proposal, new Set(), beforeOf(was)), told = changesOf(signsOf(was), signsOf(was, change)); if (Object.keys(change).length > 2) assert.equal((await patch(change)).status, 200);
    const now = await get(); assert.deepEqual([...signsOf(now)], [...signsOf(was, change)], '안내한 그대로 저장된다');
    return {p: body as Proposal, told, now};
  };
  const on = await run(heard({on: true})); assert.equal(on.told.length, ids.length); assert.deepEqual(on.now.edit.music, [{id: song, sections: null, start: 0, below: 16, fade_in: 1, fade_out: 3, duck: true}]);
  assert.match(r.calls('edit').at(-1)!.text, /"sound_limits":\s*\{\s*"below":\s*\[\s*10,\s*30\s*\]/, '한계 값은 LIMITS에서 채워 보낸다');
  const quiet = await run(heard({below: 20, duck: false})); assert.deepEqual(quiet.now.edit.music.map((m) => [m.below, m.duck]), [[20, false]]);
  assert.ok(quiet.told[0]!.parts.some((x) => x.name === '배경 음악' && /말이 없을 때 키우기 끔/.test(x.to)), JSON.stringify(quiet.told[0]));
  if (sections.length > 1) {
    const cut = await run(heard({on: false, sections: [first]})), mine = (await get()).script.lines.filter((l) => l.section_id === first).map((l) => l.id);
    assert.deepEqual(cut.told.map((x) => x.id), cut.now.scenes.scenes.filter((s) => mine.includes(s.line_id)).map((s) => s.id)); assert.deepEqual(cut.now.edit.music[0]!.sections, sections.slice(1));
    await run(heard({on: true}), {section: first}); assert.equal((await get()).edit.music[0]!.sections, null);
    assert.match((await run(heard({below: 12}), {section: first})).p.cannot ?? '', /곡마다 하나/); assert.equal((await get()).edit.music[0]!.below, 20);
  }
  assert.match((await run(heard({on: false}), {scene: ids[0]})).p.cannot ?? '', /음악은 구간마다/);
  const other = await add('다른 곡'), two = await run(heard({on: true, song: other, sections: [first]})); assert.deepEqual(songIn(two.now.edit.music, first)?.id, other);
  const hit = await run(heard(null, {at: [1], sound: 'tok'}, {at: [2], sound: 'pen', below: 8})); assert.deepEqual(hit.told.map((x) => x.id), [ids[1], ids[2]]); assert.deepEqual(hit.now.edit.effects.map((x) => [x.scene, x.sound, x.below]), [[ids[1], 'tok', 10], [ids[2], 'pen', 8]]);
  // 고르지 않은 장면에는 넣지 않는다
  const was = await get(), more = (await ask([heard(null, {at: [3, 4], sound: 'dung'})])).body as Proposal; assert.deepEqual(pickedOf(more, new Set([ids[3]!]), beforeOf(was)).effects?.map((x) => x.scene), [ids[4]]);
  const full = await run(heard(null, {at: [0, 3, 4, 5], sound: 'dung'})); assert.match(full.p.cannot ?? '', /1분에 4개까지/); assert.equal(full.now.edit.effects.length, 4);
  assert.deepEqual((await run(heard(null, {at: ids.map((_, i) => i)}))).now.edit.effects, []);
  const kept = files();
  for (const bad of [heard({below: 40}), heard({on: true, song: 's99'}), heard({on: false, sections: ['없음']}), heard(null, {at: [0], sound: 'bang'}), heard(null, {at: [0], sound: song})]) assert.equal((await ask([bad, bad])).status, 500, JSON.stringify(bad.sound));
  assert.equal((await ask([heard(null, {at: [1], sound: 'tok'}), heard(null, {at: [1], sound: 'tok'})], {scene: ids[0]})).status, 500, '고른 대상 밖');
  assert.deepEqual(files(), kept);
  await patch({music: [{id: song, row: null}, {id: other, row: null}]});
});

test('거절한 요청은 아무것도 쓰지 않고, 쓰는 도중 꺼지면 모두 바뀌거나 하나도 바뀌지 않는다', async () => {
  const was = await get(), saved = files(), {look} = was.edit, mono = {...look, tone: 'mono' as const, move: 'none' as const}, call = (body: unknown) => r.app.call('PATCH', `/projects/${id}/edit`, body);
  const first = was.script.lines[0]!.id;
  for (const bad of [{look: mono, scenes: [{id: '99z', motion: 'in'}]}, {look: mono, gaps: [{id: 'zz', gap: 0.6}]}, {scenes: [{id: ids[0], motion: 'in'}], gaps: [{id: 'zz', gap: 0.6}]}, {look: {...mono, logo: {...look.logo, kind: 'image'}}, scenes: [{id: ids[0], motion: 'in'}]}]) {
    assert.ok((await call(bad)).status >= 400, JSON.stringify(bad).slice(-60));
    assert.deepEqual(files(), saved, JSON.stringify(bad).slice(-60));
  }
  // 전체를 바꾸면서 뺀 장면을 지금 모습에 묶는 저장과, 그것을 되돌리는 저장
  const pin = {look: mono, scenes: [{id: ids[1]!, motion: look.move}], gaps: [{id: first, gap: 0.6 as const}]}, back = {look, scenes: [{id: ids[1]!, motion: null}], gaps: [{id: first, gap: was.script.lines[0]!.gap}]};
  let crashed = 0;
  for (const [from, change] of [[drawn(was), pin], [drawn({...was, ...(await (async () => { await call(pin); const d = await get(); await call(back); return d; })())}), back]] as const) {
    if (change === back) await call(pin);
    for (let n = 1; ; n++) {
      fs.writeFileSync(path.join(r.dir, 'crash.txt'), String(n));
      const answered = await call(change).then(() => true, () => false);
      fs.rmSync(path.join(r.dir, 'crash.txt'), {force: true});
      if (answered) break;
      crashed++;
      Object.assign(r.app, await startApp(r.dir, 24390));
      const now = drawn(await get());
      assert.deepEqual([...now], [...from], `${n}번째 파일에서 꺼지면 앞의 모습 그대로다`);
    }
  }
  assert.ok(crashed >= 6, `${crashed}번 꺼 봤다`);
  assert.deepEqual([...drawn(await get())], [...drawn(was)]);
});
