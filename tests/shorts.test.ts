import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import {after, before, test} from 'node:test';
import {LIMITS} from '../src/look.ts';
import {claimWarning, cropRisk, groundless, looseIn, overlap, shareWords, shownWidth, spanOf, warningsOf} from '../src/shorts.ts';
import {letters} from '../src/ai/checks.ts';
import {fakeAi} from './fake-ai.ts';
import {finished, markDone} from './finished.ts';
import {ready, type Ready} from './ready.ts';
import {removeFolder} from './start-app.ts';
import {SONG_HZ, toneFile} from './tone.ts';

/** 완성한 롱폼을 쇼츠로 바꾸기. AI와 음성은 가짜다 */
let r: Ready, id = '', song = '';
const root = (p: string) => path.join(r.app.data, 'projects', p);
/** 폴더 안 모든 파일의 지문 */
const hashes = (p: string) => Object.fromEntries(fs.readdirSync(root(p), {recursive: true, withFileTypes: true}).filter((f) => f.isFile()).map((f) => path.join(f.parentPath, f.name)).map((f) => [path.relative(root(p), f), createHash('sha256').update(fs.readFileSync(f)).digest('hex')]));
const shorts = (p: string) => r.ok('GET', `/projects/${p}/shorts`), suggest = (p: string, again = false) => r.ok('POST', `/projects/${p}/shorts/suggest`, {again}), ends = (p: string, range: object, again = false) => r.ok('POST', `/projects/${p}/shorts/ends`, {...range, again});
const plan = async (p: string, more: object) => ({seen: (await r.get(p)).view.prints.lines, title: null, question: null, first: null, last: null, ...more});
const make = async (p: string, more: object) => r.ok('POST', `/projects/${p}/shorts`, await plan(p, more));

before(async () => {
  r = await ready(24397, {lines: 7, find: true});
  id = await finished(r, 48);
  // 음악과 효과음, 쓰지 않는 자료와 음성도 하나씩 둔다
  toneFile(path.join(r.dir, 'song.wav'), 20, SONG_HZ, () => 0.2, 44100, 2);
  const add = async (kind: string, title: string) => { const res = await fetch(`${r.app.url}/api/projects/${id}/sounds?${new URLSearchParams({kind, allowed: '1', info: JSON.stringify({title, author: '나', page_url: null, license: 'own', terms: '', content_id: 'unknown', received: '2026-12-31'})})}`, {method: 'PUT', headers: {'x-app': '1'}, body: fs.readFileSync(path.join(r.dir, 'song.wav'))}); const body = await res.json() as any; assert.equal(res.status, 200, JSON.stringify(body)); return body.id as string; };
  song = await add('music', '쓰는 곡');
  toneFile(path.join(r.dir, 'song.wav'), 12, SONG_HZ, () => 0.1, 44100, 2);
  await add('music', '쓰지 않는 곡');
  const p = await r.get(id);
  await r.ok('PATCH', `/projects/${id}/edit`, {music: [{id: song, row: {sections: null, start: 0, below: 18, fade_in: 1, fade_out: 0, duck: false}}], effects: [{scene: p.view.board[2].id, at: 'start', row: {sound: 'whoosh', below: 10}}, {scene: p.view.board.at(-1).id, at: 'start', row: {sound: 'tok', below: 10}}]});
  await markDone(r, id);
  assert.equal((await r.get(id)).state.status, 'done');
});
after(async () => { await r?.app.kill(); if (r) removeFolder(r.dir); });

/* ───────── 규칙 ───────── */

test('구간의 길이: 앞뒤 문장을 더하고 빼면 바로 달라진다. 순서가 뒤바뀌면 구간이 아니다', () => {
  const lines = [0, 1, 2, 3].map((i) => ({id: `${i}`, start: i * 4, seconds: 3}));
  assert.deepEqual(spanOf(lines, {from: '1', to: '2'}), {first: 1, last: 2, count: 2, start: 4, end: 11, seconds: 7});
  assert.equal(spanOf(lines, {from: '1', to: '3'})!.seconds, 11);
  assert.equal(spanOf(lines, {from: '3', to: '1'}), null);
  assert.equal(overlap(['1', '2', '3'], ['3', '4']), 0.5);
});

test('끊긴 말: 지나간 이야기를 가리키는 말, 잘린 첫 문장의 가리키는 말과 잇는 말만 찾는다', () => {
  const words = (texts: string[], replaced = false) => looseIn(texts.map((text, i) => ({id: `${i}`, text})), replaced).map((x) => `${x.id}:${x.words}`);
  assert.deepEqual(words(['그는 주머니를 열었습니다.', '빵이 나왔습니다.']), ['0:그는']);
  assert.deepEqual(words(['그런데 주머니가 불룩했습니다.', '빵이 나왔습니다.']), ['0:그런데']);
  assert.deepEqual(words(['존 영은 웃었습니다.', '앞에서 말한 샌드위치를 꺼냅니다.', '끝났습니다.']), ['1:앞에서 말한']);
  assert.deepEqual(words(['존 영은 집 앞에서 웃었습니다.', '두 시간 앞서 떠났습니다.', '그는 돌아왔습니다.']), [], '자리와 시간, 구간 안의 사람은 세지 않는다');
  assert.deepEqual(words(['새로 쓴 문장입니다.', '그는 웃었습니다.', '끝입니다.'], true), ['1:그는'], '첫 문장을 새로 쓰면 둘째 문장도 본다');
  assert.deepEqual(words(['존 영은 웃었습니다.', '왜 그랬을까요?']), ['1:그랬을까요?']);
  assert.deepEqual(words(['존 영은 웃었습니다.', '그 까닭은 잠시 뒤에 나옵니다.']), ['1:잠시 뒤에']);
});

test('새 문장: 원본의 문장과 근거에 없는 숫자나 근거 없는 사실은 쓰지 못한다', () => {
  const cards = [{id: 'c1', claim: '10초 만에 넣었다', quote: 'after 10 seconds', quote_ko: '10초 뒤'}], said = ['비행 2시간쯤, 샌드위치를 꺼냅니다.'], of = (text: string, kind: 'fact' | 'link', source_ids: string[]) => groundless({text, kind, source_ids}, said, cards).length;
  assert.equal(of('10초 만에 끝난 식사가 있었습니다.', 'fact', ['c1']), 0);
  assert.equal(of('비행 2시간 만에 샌드위치가 나왔습니다.', 'fact', ['c1']), 0);
  assert.equal(of('30초 만에 끝난 식사가 있었습니다.', 'fact', ['c1']), 1, '없는 숫자');
  assert.equal(of('존 영은 벌을 받았습니다.', 'fact', []), 1, '근거 없는 사실');
  assert.equal(of('존 영은 벌을 받았습니다.', 'fact', ['c9']), 1, '없는 근거');
  assert.equal(of('무슨 일이 있었을까요?', 'link', []), 0);
});

test('알릴 것: 3분이 넘으면 막고, 1분이 넘고 음악이 있으면 저작권을, 겹치거나 많으면 중복을 알린다', () => {
  const of = (x: object) => warningsOf({seconds: 50, music: false, lines: ['1', '2'], made: [], ...x}).map((w) => w.level), many = Array.from({length: LIMITS.shortsCount}, (_, i) => ({title: `${i}`, lines: [`9${i}`]}));
  assert.deepEqual(of({}), []);
  assert.deepEqual(of({seconds: 181, music: true}), ['stop']);
  assert.deepEqual(of({seconds: 61}), ['note']);
  assert.deepEqual(of({seconds: 61, music: true}), ['ask', 'note']);
  assert.deepEqual(of({seconds: 20}), ['note']);
  assert.deepEqual(of({made: [{title: '앞의 것', lines: ['2']}]}), ['ask']);
  assert.deepEqual(of({made: many}), ['ask']);
  assert.deepEqual([claimWarning(60, true).length, claimWarning(61, true).length, claimWarning(61, false).length], [0, 1, 0]);
});

test('세로 화면: 여럿이거나 글자가 있거나 보일 자리를 모르는 가로 자료만 확인하게 한다', () => {
  const wide = {id: 'm1', drawn: null, width: 1920, height: 1080, title: 'John Young'}, s = {focus: [0.3, 0.4] as [number, number], shows: '존 영이 서 있는 모습', candidates: []};
  assert.ok(Math.abs(shownWidth(wide) - 0.316) < 0.001);
  assert.equal(cropRisk(wide, s), null, '보일 자리를 알면 묻지 않는다');
  assert.match(cropRisk(wide, {...s, focus: null})!, /32%만 보입니다/);
  assert.match(cropRisk(wide, {...s, shows: '두 사람이 나란히 앉은 모습'})!, /옆 사람이나 글자/);
  assert.match(cropRisk({...wide, width: 3000}, s)!, /옆으로 긴/);
  assert.equal(cropRisk({...wide, width: 1080, height: 1350}, {...s, focus: null}), null, '세로 사진');
  assert.equal(cropRisk({...wide, drawn: {label: '횟수', value: '5번', quote_part: '5', source_id: 'c1', versus: null, back: null}}, {...s, focus: null}), null, '그려서 만드는 자료');
  assert.equal(cropRisk(undefined, s), null);
});

test('새 문장을 장면에 나눠도 이어 붙이면 문장과 같고, 빈 장면이 없다', () => {
  for (const [text, before] of [['우주선에 신고하지 않은 짐이 하나 있었습니다.', ['앞의 글 ', '뒤의 조금 더 긴 글입니다.']], ['끝입니다.', ['하나 ', '둘 ', '셋']], ['가 나 다', ['아주아주 긴 앞 장면의 글입니다 ', '둘 ', '셋']], ['하나 둘 셋 넷 다섯', ['짧 ', '이 장면은 아주 길고 길고 길고 길고 깁니다']]] as [string, string[]][]) {
    const made = shareWords(text, before);
    assert.equal(made.join(''), text);
    assert.ok(made.length <= before.length && made.every((x) => letters(x) > 0), JSON.stringify(made));
  }
});

/* ───────── 제안 ───────── */

test('구간 제안: 권장 길이로 겹치지 않는 셋을 까닭과 함께 받는다. 다시 열어도 남고 원본은 바뀌지 않는다', async () => {
  const was = hashes(id), {view} = await r.get(id);
  r.claude();
  const {options, made} = await suggest(id);
  assert.equal(options.length, 3);
  assert.deepEqual(made, []);
  const spans = options.map((o: any) => spanOf(view.lines, o)!);
  for (const s of spans) assert.ok(s.seconds >= 42 && s.seconds <= 63, `${s.seconds}초`);
  assert.ok(spans.every((s: any, i: number) => spans.every((x: any, j: number) => i === j || x.last < s.first || x.first > s.last)));
  assert.ok(options.every((o: any) => o.why && o.title && o.question));
  assert.deepEqual((await shorts(id)).options, options);
  await suggest(id);
  assert.equal(r.calls('shorts').length, 1, '같은 제안을 두 번 시키지 않는다');
  assert.deepEqual(hashes(id), was);
});

test('구간 제안: 겹치거나 없는 문장, 3분이 넘는 답은 다시 시키고 그래도 나쁘면 그것만 버린다', async () => {
  const p = await finished(r, 48), option = (from: string, to: string) => ({from, to, title: `${from}부터`, question: '왜?', why: '까닭입니다.'});
  await markDone(r, p);
  const bad = {options: [option('01', '15'), option('10', '24'), option('30', '99'), option('20', '34')], note: null};
  r.claude({tasks: {shorts: [bad, bad]}});
  assert.deepEqual((await suggest(p)).options.map((o: any) => o.from), ['01', '20']);
  assert.match(r.calls('shorts')[1]!.text, /10~24: 다른 구간과 겹친다[\s\S]*30~99: 없는 문장/);
  r.claude({tasks: {shorts: [{options: [option('48', '01')], note: null}, {options: [], note: null}]}});
  const {status, body} = await r.app.call('POST', `/projects/${p}/shorts/suggest`, {again: true});
  assert.deepEqual([status, body.error.message], [500, '쇼츠로 만들 만한 구간을 받지 못했습니다']);
  assert.equal((await shorts(p)).options.length, 2, '앞의 제안은 남는다');
  r.claude();
});

test('첫 문장과 끝 문장 제안: 근거에 없는 숫자와 근거 없는 사실은 화면에 나오지 않는다', async () => {
  const {options: [o]} = await shorts(id), {script} = await r.get(id), at = script.lines.findIndex((l: any) => l.id === o.from), cards = script.lines.slice(at, at + 5).flatMap((l: any) => l.source_ids), line = (text: string, source_ids: string[]) => ({text, kind: 'fact', source_ids, why: '까닭입니다.'});
  const answer = {first: [line('700명이 지켜봤습니다.', [cards[0]]), line('숨긴 짐이 하나 있었습니다.', [cards[0], 'c999'])], last: [line('모두 벌을 받았습니다.', [])], loose: [{id: script.lines[at + 1].id, words: '없는 말'}]};
  r.claude({tasks: {'shorts-ends': [answer, answer]}});
  const {ends: all} = await ends(id, {from: o.from, to: o.to}), made = all[`${o.from}-${o.to}`];
  assert.match(r.calls('shorts-ends')[1]!.text, /없는 숫자 "700명"[\s\S]*근거가 없다: 모두 벌을/);
  assert.deepEqual([made.first.map((x: any) => x.text), made.first[0].source_ids, made.last, made.loose], [['숨긴 짐이 하나 있었습니다.'], [cards[0]], [], []]);
  r.claude();
  assert.equal((await ends(id, {from: o.from, to: o.to}, true)).ends[`${o.from}-${o.to}`].first.length, 2);
});

/* ───────── 새 영상 ───────── */

test('그대로 만들기: 원본은 바이트까지 그대로이고, 쓰는 것만 옮겨 바로 미리보기로 갈 수 있다. 원본을 지워도 산다', async () => {
  const was = hashes(id), before = await r.get(id), {options: [o]} = await shorts(id);
  r.claude();
  const made = await make(id, {from: o.from, to: o.to, title: o.title, question: o.question}), p = await r.get(made.id), at = spanOf(before.view.lines, o)!;
  assert.deepEqual(hashes(id), was, '원본의 모든 파일');
  assert.equal(fs.existsSync(path.join(r.app.data, 'temp', made.id)), false);
  assert.deepEqual([p.project.format, p.project.target_seconds, p.project.title, p.script.promise], ['short', 45, o.title, o.question]);
  assert.deepEqual(p.project.origin.lines, before.script.lines.slice(at.first, at.last + 1).map((l: any) => ({id: l.id, no: before.script.lines.indexOf(l) + 1, text: l.text})));
  assert.deepEqual([p.project.origin.project, p.project.origin.title], [id, before.project.title]);
  assert.ok(Math.abs(p.view.total - at.seconds) < 0.01);
  assert.deepEqual([p.view.confirmed, p.view.dubbed, p.view.asked, p.view.left, p.view.stale], [true, true, true, {source: 0, check: 0, fix: 0}, {research: false, brief: false, outline: false}]);
  assert.deepEqual([p.state.page, made.page, made.changed], [made.check ? 'scenes' : 'edit', p.state.page, 0]);
  assert.equal(r.calls('').length, 0, 'AI를 부르지 않았다');
  assert.ok(p.view.lines.filter((l: any) => l.fact).length === before.view.lines.slice(at.first, at.last + 1).filter((l: any) => l.fact).length);
  // 필요한 것만
  const list = (dir: string) => { const at = path.join(root(made.id), dir); return fs.existsSync(at) ? fs.readdirSync(at).sort() : []; };
  assert.deepEqual(list('voice'), p.script.lines.map((l: any) => `${l.id}.wav`));
  const used = new Set(p.scenes.scenes.flatMap((s: any) => [s.pick, s.insert?.media]));
  assert.deepEqual(list('assets'), p.media.media.filter((m: any) => used.has(m.id) && m.file).map((m: any) => m.file).sort());
  assert.deepEqual(p.sounds.map((s: any) => s.title), ['쓰는 곡']);
  assert.equal(list('sounds').length, 2);
  assert.deepEqual([p.edit.music[0].fade_out, p.edit.effects.map((x: any) => x.sound)], [LIMITS.shortsFade, at.first === 0 ? ['whoosh'] : []]);
  // 원본을 지워도 파일이 모두 열린다
  const copy = await r.ok('POST', `/projects/${id}/copy`), other = await make(await (async () => { await markDone(r, copy.id); return copy.id; })(), {from: o.from, to: o.to});
  await r.ok('POST', `/projects/${copy.id}/trash`);
  const alone = await r.get(other.id);
  assert.equal(alone.view.dubbed, true);
  for (const at of [`voice/${alone.script.lines[0].id}`, `asset/${alone.media.media.find((m: any) => m.file).id}`, `sound/${song}`]) assert.equal((await fetch(`${r.app.url}/api/media/${other.id}/${at}`)).status, 200, at);
});

test('첫 문장과 끝 문장을 바꾸면 그 둘만 다시 확인하고 읽는다. 가운데는 글, 확인, 음성이 그대로다', async () => {
  const {options, ends: all} = await shorts(id), o = options[0], {first: [first], last: [, last]} = all[`${o.from}-${o.to}`], send = ({text, kind, source_ids}: any) => ({text, kind, source_ids}), was = hashes(id), before = await r.get(id);
  const made = await make(id, {from: o.from, to: o.to, first: send(first), last: send(last)}), p = await r.get(made.id), {lines} = p.script, at = spanOf(before.view.lines, o)!;
  assert.deepEqual(hashes(id), was);
  assert.equal(made.changed, 2);
  assert.deepEqual([lines[0].text, lines.at(-1).text], [first.text, last.text]);
  assert.deepEqual([lines[0].source_ids, lines[0].checked, lines[0].kind], [first.source_ids, null, 'fact'], '근거를 물려받고 다시 확인한다');
  assert.deepEqual(lines.slice(1, -1), before.script.lines.slice(at.first + 1, at.last));
  assert.deepEqual(p.view.lines.map((l: any) => l.voice), ['none', ...lines.slice(1, -1).map(() => 'ok'), 'none']);
  assert.deepEqual([p.view.left.check, p.view.confirmed, p.state.page, p.view.board.some((b: any) => b.old)], [2, false, 'script', false]);
  assert.equal(p.view.board.find((b: any) => b.line_id === lines[0].id).why, '문장을 새로 썼습니다. 이 화면이 맞는지 확인해 주세요');
  // 근거를 확인하면 확정할 수 있고, 장면을 다시 나누지 않는다
  for (const l of [lines[0], lines.at(-1)]) await r.ok('POST', `/projects/${made.id}/lines/${l.id}/check`);
  await r.ok('POST', `/projects/${made.id}/confirm`, {what: 'script'});
  assert.equal((await r.get(made.id)).view.confirmed, true);
});

test('거절: 근거에 없는 새 문장, 한 문장, 3분이 넘는 구간, 바뀐 대본, 세로 영상, 완성하지 않은 영상. 반쪽 폴더도 남지 않는다', async () => {
  const {options: [o]} = await shorts(id), count = () => fs.readdirSync(path.join(r.app.data, 'projects')).length, n = count(), send = async (p: string, more: object) => { const {status, body} = await r.app.call('POST', `/projects/${p}/shorts`, await plan(p, more)); return [status, body.error?.message]; };
  assert.deepEqual(await send(id, {from: o.from, to: o.to, first: {text: '900명이 봤습니다.', kind: 'fact', source_ids: []}}), [400, '새 문장에 원본의 근거에 없는 내용이 있습니다']);
  assert.deepEqual(await send(id, {from: '03', to: '03'}), [400, '문장을 두 개 이상 골라 주세요']);
  assert.deepEqual(await send(id, {from: '05', to: '03'}), [400, '문장을 두 개 이상 골라 주세요']);
  assert.deepEqual(await send(id, {from: o.from, to: o.to, seen: '0'.repeat(16)}), [409, '그 사이에 원본의 대본이 바뀌었습니다']);
  const long = await finished(r, 62);
  await markDone(r, long);
  assert.deepEqual(await send(long, {from: '01', to: '62'}), [400, '쇼츠는 3분까지 올릴 수 있습니다']);
  assert.deepEqual(await send(r.base, {from: '01', to: '03'}), [409, '완성한 영상만 쇼츠로 바꿀 수 있습니다']);
  const [short] = (await shorts(id)).made;
  assert.deepEqual(await send(short.id, {from: o.from, to: o.to}), [400, '가로 영상만 쇼츠로 바꿀 수 있습니다']);
  // 쓰던 파일이 없으면 만들다 만 것을 치운다
  const file = path.join(root(long), 'voice', '02.wav');
  fs.rmSync(file);
  assert.equal((await send(long, {from: '01', to: '10'}))[0], 409);
  assert.equal(count(), n + 1);
  assert.deepEqual(fs.readdirSync(path.join(r.app.data, 'temp')), []);
});

test('이어지던 자료의 중간에서 자르면 보일 자리와 클립의 시각을 이어받고, 잘릴 만한 장면만 묻는다', async () => {
  const p = await finished(r, 20), {scenes: {scenes}, media} = await r.get(p), clip = media.media.find((m: any) => m.kind === 'clip' && m.file) ?? null, [photo, other] = media.media.filter((m: any) => m.kind === 'photo' && m.file && !m.drawn), {printKept, printPick} = await import('../src/server/view.ts');
  const own = (line: string) => scenes.filter((s: any) => s.line_id === line), before = own('02').at(-1), next = own('03')[0];
  r.change(p, 'media', (d) => { for (const m of d.media) if (m.id === photo.id) Object.assign(m, {width: 1920, height: 1080}); });
  r.change(p, 'scenes', (d) => { for (const s of d.scenes) { if (s.pick === photo.id) s.pick = other.id; if ([before.id, next.id].includes(s.id)) Object.assign(s, {pick: photo.id, focus: s.id === before.id ? [0.2, 0.5] : null, motion: 'none', transition: {kind: 'cut', seconds: 0.5}, insert: null}); if (own('05').some((x: any) => x.id === s.id)) Object.assign(s, {pick: photo.id, focus: null}); s.pick_from = printPick(s); s.kept = printKept(s); } });
  await markDone(r, p);
  const made = await r.get((await make(p, {from: '03', to: '12'})).id), find = (id: string) => made.scenes.scenes.find((s: any) => s.id === id);
  assert.deepEqual(find(next.id).focus, [0.2, 0.5]);
  assert.match(made.view.board.find((b: any) => b.id === own('05')[0].id).why, /32%만 보입니다/);
  if (own('05').length > 1) assert.equal(made.view.board.find((b: any) => b.id === own('05')[1].id).why, null, '같은 자료가 이어지면 한 번만 묻는다');
  assert.ok(clip === null || clip.file);
  // 확인하면 넘어간다
  const ask = made.view.board.filter((b: any) => b.why);
  await r.ok('PATCH', `/projects/${made.project.id}/scenes`, ask.map((b: any) => ({id: b.id, focus: [0.4, 0.5], kept: b.print, sure: true})));
  assert.equal((await r.get(made.project.id)).view.board.filter((b: any) => b.why).length, 0);
});

test('쇼츠의 설명은 원본을 알려 주고, 목록에 원본의 제목이 나온다. 이미 만든 쇼츠를 센다', async () => {
  const {made} = await shorts(id);
  assert.ok(made.length >= 2);
  const {publish} = await r.ok('POST', `/projects/${made[0].id}/help`, {task: 'publish'});
  assert.match(publish.description, /전체 이야기는 “우주로 간 샌드위치의 모든 것” 영상에/);
  assert.equal((await r.ok('GET', '/home')).videos.find((v: any) => v.id === made[0].id).from, '우주로 간 샌드위치의 모든 것');
  // 이 칸이 없던 영상도 그대로 열린다
  const old = await r.make();
  r.change(old, 'project', (d) => { delete d.origin; });
  assert.equal((await r.get(old)).project.origin, null);
});

test('유료 AI: 제안과 새 문장, 문장을 바꾼 뒤의 더빙은 금액을 확인해야 시작한다', async () => {
  const fake = await fakeAi(), settings = path.join(r.app.data, 'settings.json'), had = fs.existsSync(settings) ? fs.readFileSync(settings) : null, {options: [o], ends: all, made} = await shorts(id);
  try {
    const now = (await r.ok('GET', '/settings')).settings, paid = {maker: 'openai', model: 'gpt-6.2-sol'};
    fs.writeFileSync(settings, JSON.stringify({...now, ai: {main: paid, light: paid, custom: null}}));
    for (const [at, body] of [['suggest', {again: true}], ['ends', {from: o.from, to: o.to, again: true}]] as const) {
      const {status, body: got} = await r.app.call('POST', `/projects/${id}/shorts/${at}`, body);
      assert.equal(status, 402, at);
      assert.ok(got.error.quote.usd > 0 && got.error.quote.items[0].calls === 2);
    }
    const {first: [first]} = all[`${o.from}-${o.to}`], changed = (await make(id, {from: o.from, to: o.to, first: {text: first.text, kind: first.kind, source_ids: first.source_ids}})).id;
    assert.equal((await r.app.call('POST', `/projects/${changed}/job`, {kind: 'dub'})).status, 402, '검토가 남은 더빙');
    assert.notEqual((await r.app.call('POST', `/projects/${made[0].id}/job`, {kind: 'dub'})).status, 402, '바뀐 문장이 없으면 이 PC에서만 한다');
    await r.done(made[0].id);
    assert.equal(fake.got.length, 0);
  } finally {
    if (had) fs.writeFileSync(settings, had); else fs.rmSync(settings);
    await fake.close();
  }
});

/* ───────── 독립 검사에서 나온 것 ───────── */

/** 시험마다 따로 쓰는 완성한 롱폼. change로 고친 뒤 완성한 것으로 적는다 */
const fresh = async (count: number, change?: (p: string, now: any) => void | Promise<void>, more = {}) => { const p = await finished(r, count, more); await change?.(p, await r.get(p)); await markDone(r, p); return p; };
const plain = (text: string, kind = 'link', source_ids: string[] = []) => ({text, kind, source_ids});
const refused = async (p: string, more: object) => { const {status, body} = await r.app.call('POST', `/projects/${p}/shorts`, await plan(p, more)); return [status, body.error?.message]; };

test('검사 1. 근거가 있거나 사실이던 문장을 바꾼 것은 AI가 뭐라 적었든 사실로 두고 확인한다', async () => {
  const p = await fresh(20), {script: {lines}} = await r.get(p), fact = lines.findIndex((l: any) => l.kind === 'fact' && l.source_ids.length), to = lines[fact + 6].id, from = lines[fact].id, card = lines[fact].source_ids[0];
  for (const first of [plain('숨긴 샌드위치가 있었습니다.', 'link', [card]), plain('숨긴 샌드위치가 있었습니다.', 'opinion', [card]), plain('주머니에 무언가 있었습니다.')]) {
    const made = await r.get((await make(p, {from, to, first})).id);
    assert.deepEqual([made.script.lines[0].kind, made.script.lines[0].source_ids, made.view.lines[0].need], ['fact', first.source_ids.length ? [card] : lines[fact].source_ids, 'check']);
    assert.equal((await r.app.call('POST', `/projects/${made.project.id}/confirm`, {what: 'script'})).status, 409, '확인하기 전에는 확정하지 못한다');
  }
});

test('검사 2. 앞 문장이 바뀌거나 잘린 문장의 "맞음"은 옮기지 않고 까닭을 남긴다. 앞이 같은 문장의 판정은 옮긴다', async () => {
  const {printFact} = await import('../src/server/view.ts');
  const p = await fresh(20, (id, {script: {lines}, research}) => r.change(id, 'reviews', (d) => { d.facts = lines.filter((l: any) => l.source_ids.length).map((l: any) => ({line_id: l.id, verdict: 'right', reason: '맞습니다', fix: null, sources: [], from: printFact(l, lines, research.materials), at: new Date().toISOString()})); }));
  const {script: {lines}, view} = await r.get(p), of = async (more: object) => { const x = await r.get((await make(p, more)).id); return {had: x.view.lines.filter((l: any) => l.fact).map((l: any) => l.id), recheck: x.project.origin.recheck}; }, judged = view.lines.filter((l: any) => l.fact).map((l: any) => l.id), section = (id: string) => lines.find((l: any) => l.id === id).section_id;
  assert.ok(judged.length > 3);
  const head = await of({from: '01', to: '12'}), cut = await of({from: '03', to: '20'}), mine = judged.filter((l: string) => Number(l) >= 3);
  assert.deepEqual([head.had, head.recheck], [judged.filter((l: string) => Number(l) <= 12), []]);
  const same = mine.filter((l: string) => section(l) !== section('03'));
  assert.ok(same.length && same.length < mine.length);
  assert.deepEqual([cut.had, cut.recheck], [same, mine.filter((l: string) => !same.includes(l))]);
  const swapped = await of({from: '01', to: '12', first: plain('무슨 일이 있었을까요?')});
  assert.ok(swapped.had.every((l: string) => section(l) !== section('01')));
});

test('검사 3. 이어지던 클립의 가운데에서 잘라도 이어질 장면 전체보다 클립이 짧지 않다', async () => {
  const {printKept, printPick} = await import('../src/server/view.ts');
  const p = await fresh(12, async (id, {media, scenes: {scenes}}) => {
    const m = media.media.find((x: any) => x.kind === 'photo' && x.file && !x.drawn);
    // 02~05를 한 클립(10.5초)이 잇는다. 04에서 자르면 6.6초 지점부터는 두 문장을 채우지 못한다
    r.change(id, 'media', (d) => { for (const x of d.media) if (x.id === m.id) Object.assign(x, {kind: 'clip', seconds: 10.5}); });
    r.change(id, 'scenes', (d) => { for (const s of d.scenes) { const inside = ['02', '03', '04', '05'].includes(s.line_id); if (s.pick === m.id && !inside) s.pick = scenes.find((x: any) => x.pick !== m.id && x.pick).pick; if (inside) Object.assign(s, {pick: m.id, start: 0, focus: [0.5, 0.5], insert: null, transition: {kind: 'cut', seconds: 0.5}}); s.pick_from = printPick(s); s.kept = printKept(s); } });
  });
  assert.equal((await r.get(p)).view.board.filter((b: any) => b.why).length, 0);
  for (const from of ['03', '04', '05']) assert.deepEqual((await r.get((await make(p, {from, to: '10'})).id)).view.board.map((b: any) => b.why).filter((w: any) => /짧습니다/.test(w)), [], from);
});

test('검사 4, 7. 처음 자료의 파일도 옮겨 되돌릴 수 있다. 옮기지 않는 후보는 목록에서 빠지고, 쓰지 않는 그림이 없어도 만든다', async () => {
  const {printKept, printPick} = await import('../src/server/view.ts');
  let was = '', lone = '', gone = '';
  const p = await fresh(12, (id, {media, scenes: {scenes}}) => {
    const /* 가짜 자료는 여럿이 같은 파일을 쓰기도 한다. 지울 그림이 쓰는 그림과 겹치지 않게 파일이 다른 것만 고른다 */ seen = new Set<string>(), photos = media.media.filter((m: any) => { if (m.kind !== 'photo' || !m.file || m.drawn || seen.has(m.file) || seen.has(m.thumb)) return false; seen.add(m.file).add(m.thumb); return true; }), s = scenes.find((x: any) => x.line_id === '02');
    [was, lone, gone] = photos.filter((m: any) => m.id !== s.pick).map((m: any) => m.id) as [string, string, string];
    const now = photos.find((m: any) => ![was, lone, gone].includes(m.id)).id, row = s.candidates[0] ?? {media: was, sees: '', why: ''};
    r.change(id, 'scenes', (d) => { for (const x of d.scenes) { Object.assign(x, {pick: now, first_pick: x.id === s.id ? was : now, candidates: x.id === s.id ? [was, lone, gone].map((m) => ({...row, media: m})) : [], insert: null, start: 0}); x.pick_from = printPick(x); x.kept = printKept(x); } });
    r.change(id, 'media', (d) => { for (const m of d.media) if (m.id === lone) m.file_url = null; });
    for (const [dir, m] of [['assets', gone], ['thumbs', gone]] as const) fs.rmSync(path.join(root(id), dir, media.media.find((x: any) => x.id === m)[dir === 'assets' ? 'file' : 'thumb']), {force: true});
  });
  const made = await r.get((await make(p, {from: '01', to: '10'})).id), s = made.scenes.scenes.find((x: any) => x.line_id === '02'), file = made.media.media.find((m: any) => m.id === was)?.file;
  assert.ok(file && fs.existsSync(path.join(root(made.project.id), 'assets', file)));
  assert.deepEqual([s.first_pick, s.candidates.map((c: any) => c.media)], [was, [was, gone]]);
  assert.equal(made.media.media.find((m: any) => m.id === gone).thumb, null);
  await r.ok('PATCH', `/projects/${made.project.id}/scenes`, [{id: s.id, pick: was, pick_by: 'ai', pick_from: made.view.board.find((b: any) => b.id === s.id).picked, reviewed: null, focus: null, start: 0, kept: null}]);
  // 처음 자료의 파일이 원본에도 없으면 되돌리는 버튼이 나오지 않게 비운다
  fs.rmSync(path.join(root(p), 'assets', file));
  assert.equal((await r.get((await make(p, {from: '01', to: '10'})).id)).scenes.scenes.find((x: any) => x.id === s.id).first_pick, null);
});

test('검사 5. "그대로 사용"으로 닫은 지적은 문장을 바꾼 쇼츠에서 되살아나지 않는다', async () => {
  const issue = (target_id: string, closed: string | null) => ({target_id, check_id: 'C2', severity: 'must_fix', reason: '숫자가 다릅니다', fix: '고치기', closed, seen: null});
  const p = await fresh(20, (id) => r.change(id, 'reviews', (d) => { d.script.issues = [issue('05', '그대로 사용'), issue('19', '그대로 사용')]; }));
  const made = await r.get((await make(p, {from: '01', to: '10', first: plain('무슨 일이 있었을까요?')})).id), {reviews, project: {id: s}} = made;
  assert.deepEqual(reviews.script?.issues.map((i: any) => [i.target_id, i.closed]), [['05', '그대로 사용']]);
  assert.notEqual(reviews.script.from, (await import('../src/server/view.ts')).printScript(made.script.lines), '다시 검토한다');
  if (made.view.lines[0].need === 'check') await r.ok('POST', `/projects/${s}/lines/01/check`);
  await r.ok('POST', `/projects/${s}/confirm`, {what: 'script'});
  r.claude({tasks: {'review-script': [{results: [], issues: [{target_id: '05', check_id: 'C2', severity: 'must_fix', reason: '숫자가 다릅니다', fix: '고치기'}], for_human: []}, {results: [], issues: [{target_id: '05', check_id: 'C2', severity: 'must_fix', reason: '숫자가 다릅니다', fix: '고치기'}], for_human: []}]}});
  await r.ok('POST', `/projects/${s}/job`, {kind: 'dub'});
  const after = await r.done(s);
  assert.equal(after.view.left.fix, 0);
  assert.notEqual(after.job.error?.code, 'needs_fix');
  r.claude();
});

test('검사 6. 새 문장까지 넣은 길이가 3분을 넘으면 만들지 않는다', async () => {
  const p = await fresh(54), long = '무슨 일이 있었는지 아무도 알지 못했고 그래서 모두가 오래도록 궁금해했던 바로 그 이야기를 이제부터 아주 천천히 처음부터 끝까지 하나도 빠짐없이 들려드리려고 합니다.', {view} = await r.get(p);
  assert.ok(view.total > 170 && view.total < 180, `${view.total}`);
  assert.deepEqual(await refused(p, {from: '01', to: '54', first: plain(long), last: plain(long.replace('무슨', '어떤'))}), [400, '쇼츠는 3분까지 올릴 수 있습니다']);
});

test('검사 8. 원본의 대본 확정이 풀려 있으면 쇼츠도 확정하지 않는다', async () => {
  const p = await fresh(12);
  r.change(p, 'project', (d) => { d.confirmed.script = null; });
  r.change(p, 'reviews', (d) => { d.script.from = 'f'.repeat(16); });
  const {status} = await r.app.call('GET', `/projects/${p}/shorts`);
  if (status !== 200) return assert.equal(status, 409);
  const made = await r.get((await make(p, {from: '01', to: '10'})).id);
  assert.deepEqual([made.view.confirmed, made.reviews.script.from], [false, 'f'.repeat(16)]);
});

test('검사 9, 10. 겹침은 문장의 글로 보고, 원본의 몇 번째 문장인지는 순서로 적는다', async () => {
  const p = await fresh(20), {id: s} = await make(p, {from: '03', to: '12'});
  assert.deepEqual((await r.get(s)).project.origin.lines.map((l: any) => l.no), [3, 4, 5, 6, 7, 8, 9, 10, 11, 12]);
  assert.deepEqual((await shorts(p)).made.map((m: any) => m.lines), [['03', '04', '05', '06', '07', '08', '09', '10', '11', '12']]);
  // 같은 번호에 다른 글이 들어간 새 대본
  r.change(s, 'project', (d) => { for (const l of d.origin.lines) l.text = `옛 대본의 ${l.id}`; });
  assert.deepEqual((await shorts(p)).made.map((m: any) => m.lines), [[]]);
  r.claude();
  await suggest(p);
  assert.doesNotMatch(r.calls('shorts')[0]!.text, /<made>/, '새 대본에 없는 구간은 피할 것이 아니다');
});

test('검사 11. 받아 둔 제안의 문장이 대본에 없으면 그 제안은 내지 않는다', async () => {
  const p = await fresh(20), dir = path.join(r.app.data, 'cache');
  r.claude();
  await suggest(p);
  for (const f of fs.readdirSync(dir)) { const at = path.join(dir, f), text = fs.readFileSync(at, 'utf8'); if (text.includes('"options"') && !text.includes('"98"')) fs.writeFileSync(at, text.replace(/"to":\s*"\d+"/, '"to":"98"')); }
  assert.ok((await shorts(p)).options.every((o: any) => o.to !== '98'));
});

test('검사 14. 바뀐 문장의 쉬는 시간과 그 전 값이 남는다', async () => {
  const p = await fresh(12, (id) => r.change(id, 'script', (d) => { Object.assign(d.lines[9], {gap: 1.5, gap_was: 0.6}); }));
  const {script} = await r.get((await make(p, {from: '01', to: '10', last: plain('이제 끝입니다.')})).id);
  assert.deepEqual([script.lines.at(-1).gap, script.lines.at(-1).gap_was], [1.5, 0.6]);
});

test('검사 12. 음성을 다시 맞추는 동안에는 만들지 않는다', async () => {
  const p = await fresh(48), {project} = await r.get(p), body = await plan(p, {from: '01', to: '10'});
  await r.ok('PATCH', `/projects/${p}`, {voice: {...project.voice, speed: 1.1}});
  const {status, body: got} = await r.app.call('POST', `/projects/${p}/shorts`, body);
  assert.deepEqual([status, got.error.message], [409, '이 영상의 작업이 진행 중입니다']);
});

/* ───────── AI로 만든 것, 숫자 화면, 요청 ───────── */

const aiBy = (scene: string | null, label = true) => ({tool: 'Gemini 앱', model: null, prompt: '창가에 놓인 빵', scene, made: '2026-12-31', label});

test('AI로 만든 자료는 표시와 주문 글이 따라온다. 만드는 중인 유료 작업과 비교하던 것은 옮기지 않는다', async () => {
  const {printKept, printPick} = await import('../src/server/view.ts');
  let used = '', spare = '', other = '', here = '', away = '';
  const p = await fresh(12, (id, {media, scenes: {scenes}}) => {
    const photos = media.media.filter((m: any) => m.kind === 'photo' && m.file && !m.drawn).map((m: any) => m.id);
    [used, spare, other] = photos; here = scenes.find((s: any) => s.line_id === '02').id; away = scenes.find((s: any) => s.line_id === '12').id;
    const plainOne = photos[3] ?? photos[0];
    // used는 구간 밖 장면을 위해 만든 것을 02에서 쓴다. spare는 02의 후보, other는 구간 밖 장면의 후보다
    r.change(id, 'media', (d) => { for (const m of d.media) { const ai = m.id === used ? aiBy(away) : m.id === spare ? aiBy(here, false) : m.id === other ? aiBy(away) : null; if (ai) Object.assign(m, {ai, source: 'mine', file_url: null, license: 'AI로 만든 이미지', use: 'ok', credit: 'AI로 만든 이미지, Gemini 앱', title: 'AI로 만든 이미지'}); } });
    r.change(id, 'scenes', (d) => { for (const s of d.scenes) { Object.assign(s, {pick: s.id === here ? used : plainOne, first_pick: null, candidates: [], insert: null, start: 0}); if (s.id === here) s.order = {wish: '새벽빛', mood: true, image: {text: '내가 고친 글', base: '처음 글'}, clip: null}; s.pick_from = printPick(s); s.kept = printKept(s); } });
    const row = {scene: here, kind: 'clip', model: 'veo', prompt: '빵', seconds: 5, media: null, error: null, hidden: false, at: new Date().toISOString()};
    fs.writeFileSync(path.join(root(id), 'makes.json'), JSON.stringify({v: 1, makes: [{...row, id: 'k1', state: 'working', remote: 'operations/1'}, {...row, id: 'k2', kind: 'image', seconds: null, state: 'done', remote: null, media: spare}]}));
    fs.writeFileSync(path.join(root(id), 'trials.json'), JSON.stringify({v: 1, from: 'a'.repeat(16), scenes: [], undo: [], got: [other]}));
  });
  const was = hashes(p), usage = path.join(r.app.data, 'usage.jsonl'), spent = () => (fs.existsSync(usage) ? fs.readFileSync(usage, 'utf8') : ''), before = spent();
  const made = await r.get((await make(p, {from: '01', to: '10'})).id), s = made.project.id, of = (id: string) => made.media.media.find((m: any) => m.id === id);
  assert.deepEqual(of(used).ai, aiBy(null), '없는 장면의 번호만 비운다');
  assert.deepEqual(of(spare).ai, aiBy(here, false), '끈 표시도 그대로');
  assert.ok(fs.existsSync(path.join(root(s), 'assets', of(spare).file)), '다시 받을 수 없으니 파일까지 옮긴다');
  assert.equal(of(other), undefined, '구간 밖 장면의 후보');
  assert.ok(made.credits.find((c: any) => c.id === used).ai);
  assert.match(made.credit_text, /AI로 만든 이미지, Gemini 앱/);
  assert.deepEqual(made.scenes.scenes.find((x: any) => x.id === here).order.image, {text: '내가 고친 글', base: '처음 글'});
  assert.deepEqual(made.makes, []);
  for (const f of ['makes.json', 'trials.json']) assert.ok(!fs.existsSync(path.join(root(s), f)), f);
  assert.equal(spent(), before, '사용량이 늘지 않는다');
  assert.deepEqual(hashes(p), was);
});

test('숫자 화면은 뒤에 깐 사진의 파일과 출처까지 옮긴다', async () => {
  const {printKept, printPick} = await import('../src/server/view.ts');
  let back = '';
  const p = await fresh(12, (id, {media, scenes: {scenes}, research}) => {
    const [photo, rest] = media.media.filter((m: any) => m.kind === 'photo' && m.file && !m.drawn), at = scenes.find((s: any) => s.line_id === '02').id, card = research.materials[0];
    back = photo.id;
    r.change(id, 'media', (d) => { d.media.push({...photo, id: 'm900', source: 'made', source_id: null, kind: 'number', title: '횟수 5번, 전에는 2번', file_url: null, credit: `${card.publisher}, 사진 ${photo.credit}`, drawn: {label: '횟수', value: '5번', quote_part: '5', source_id: card.id, versus: {label: '전에는', value: '2번'}, back}}); });
    r.change(id, 'scenes', (d) => { for (const s of d.scenes) { Object.assign(s, {pick: s.id === at ? 'm900' : rest.id, first_pick: null, candidates: [], insert: null, start: 0}); s.pick_from = printPick(s); s.kept = printKept(s); } });
  });
  const was = await r.get(p), made = await r.get((await make(p, {from: '01', to: '10'})).id), of = (id: string) => made.media.media.find((m: any) => m.id === id), credit = (x: any) => x.credits.find((c: any) => c.id === back);
  assert.ok(credit(was));
  assert.deepEqual(of('m900').drawn, was.media.media.find((m: any) => m.id === 'm900').drawn);
  assert.equal(credit(made)?.by, credit(was).by);
  assert.ok(fs.existsSync(path.join(root(made.project.id), 'assets', of('m900').file)));
  assert.equal(made.view.board.find((b: any) => b.id === made.scenes.scenes.find((s: any) => s.pick === 'm900').id).why, null, '세로에서도 다시 묻지 않는다');
});

test('요청: 남은 장면과 구간, 영상 전체의 것만 옮긴다. 없어진 자리와 이전 대본의 요청은 두고 온다', async () => {
  const {printAsks} = await import('../src/server/view.ts');
  const p = await fresh(20, (id, {scenes: {scenes}, script}) => {
    const at = (line: string) => scenes.find((s: any) => s.line_id === line).id, ask = (scope: string, target: string | null) => ({id: target === null ? scope : `${scope}-${target}`, scope, target, raw: '가까이', exclude: '', must: false, refined: null, use: 'raw', edited: null}), of = (line: string) => script.lines.find((l: any) => l.id === line).section_id;
    const asks = {v: 1, sources: 'auto', reference_ok: false, keep_picked: true, asks: [ask('video', null), ask('section', of('01')), ask('section', of('20')), ask('phrase', at('02')), ask('phrase', at('19'))], questions: [], old: [{id: 'o1', scope: 'phrase', place: '옛 글', raw: '옛 요청', exclude: '', must: false}]};
    fs.writeFileSync(path.join(root(id), 'asks.json'), JSON.stringify(asks));
    r.change(id, 'project', (d) => { d.confirmed.asks = {at: new Date().toISOString(), from: printAsks(asks as any)}; });
  });
  const {asks: was, scenes, script} = await r.get(p), made = await r.get((await make(p, {from: '01', to: '08'})).id), lines = script.lines.slice(0, 8);
  assert.equal(was.old.length, 1);
  assert.notEqual(lines.at(-1).section_id, script.lines[19].section_id);
  assert.deepEqual(made.asks.asks.map((a: any) => a.id), ['video', `section-${lines[0].section_id}`, `phrase-${scenes.scenes.find((s: any) => s.line_id === '02').id}`]);
  assert.deepEqual(made.asks.old, []);
  assert.equal(made.view.asked, true, '확인한 요청은 다시 묻지 않는다');
});

test('실제 인물: 옮기지 않은 장면의 사람도 쇼츠에서 AI로 만들지 않는다', async () => {
  const {castOf, peopleIn} = await import('../src/real.ts');
  const p = await fresh(12, (id, {scenes: {scenes}}) => r.change(id, 'scenes', (d) => { for (const s of d.scenes) s.people = s.line_id === '12' ? ['거스 그리섬'] : s.line_id === '02' ? ['존 영'] : []; assert.ok(scenes.length); }));
  const {project, scenes: {scenes}} = await r.get((await make(p, {from: '01', to: '10', first: plain('존 영은 왜 그랬을까요?')})).id);
  assert.deepEqual(project.origin.people.toSorted(), ['거스 그리섬', '존 영']);
  assert.deepEqual(scenes.find((s: any) => s.line_id === '02').people, ['존 영']);
  assert.deepEqual(scenes[0].people, ['존 영'], '새 문장에 나온 사람을 장면에도 적는다');
  assert.deepEqual(peopleIn('거스 그리섬이 웃는다', castOf(project, scenes)), ['거스 그리섬']);
  assert.deepEqual(peopleIn('거스 그리섬이 웃는다', scenes), []);
});
