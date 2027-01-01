import assert from 'node:assert/strict';
import {spawnSync} from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {after, test} from 'node:test';
import {ff, measureLoudness} from '../src/server/ffmpeg.ts';
import {ROOT} from '../src/server/files.ts';
import {integrated, loudest, measureWav, Meter, openWav} from '../src/server/loudness.ts';
import {Limiter, mixFilm, offOf, RATE, voiceLoudness} from '../src/server/mix.ts';
import {mixNarration} from '../src/server/voice.ts';
import type {Effect} from '../src/schema.ts';
import {EFFECT_IDS, FIRST_SONG, mergeEffects, mergeMusic, placeSongs, refusal, songIn} from '../src/sound.ts';
import {withoutSound} from '../src/web/steps.ts';
import {hintsOf, isCrowded, piecesOf, restsOf, type Piece} from '../src/video/sound.ts';
import {buildTimeline, timesOf, type SceneIn} from '../src/video/timeline.ts';
import {db, film, gainAt, item, mixCheck, near, read, scene, song, sound} from './mix-check.ts';
import {SONG_HZ, toneFile, VOICE_HZ} from './tone.ts';

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'studio-test-sound-')), at = (name: string) => path.join(tmp, name);
after(() => fs.rmSync(tmp, {recursive: true, force: true}));

test('기본 효과음: 만드는 코드와 파일이 같고, 짧고, 끝에서 뚝 끊기지 않는다', async () => {
  const dir = path.join(ROOT, 'src/effects'), names = [...EFFECT_IDS.map((x) => `${x}.wav`), 'table.json'], old = names.map((n) => fs.readFileSync(path.join(dir, n)));
  fs.mkdirSync(at('made/effects'), {recursive: true}); fs.mkdirSync(at('made/server'), {recursive: true});
  fs.copyFileSync(path.join(dir, 'make.ts'), at('made/effects/make.ts')); fs.copyFileSync(path.join(ROOT, 'src/server/loudness.ts'), at('made/server/loudness.ts'));
  assert.equal(spawnSync(process.execPath, [at('made/effects/make.ts')]).status, 0);
  names.forEach((n, i) => assert.ok(fs.readFileSync(at(`made/effects/${n}`)).equals(old[i]!), n));
  const table = JSON.parse(old.at(-1)!.toString()) as Record<string, {seconds: number; lufs: number}>;
  for (const id of EFFECT_IDS) {
    const wav = openWav(path.join(dir, `${id}.wav`)), [w] = wav.read(0, wav.frames), top = w.reduce((n, x) => Math.max(n, Math.abs(x)), 0);
    wav.close();
    assert.ok(wav.frames / wav.rate <= 1.5, id); near(top, 0.5, 0.01, id);
    assert.ok(Math.abs(w[0]!) < 0.001 && w.slice(-48).every((x) => Math.abs(x) < 0.005), `${id}: 처음과 끝이 조용하다`);
    assert.ok(Math.abs(w.reduce((n, x) => n + x, 0) / w.length) < 0.002, `${id}: 한쪽으로 치우치지 않는다`);
    near(loudest((await measureWav(path.join(dir, `${id}.wav`))).parts)!, table[id]!.lufs, 0.02, id);
  }
});

test('들리는 크기를 FFmpeg와 같게 잰다', async () => {
  for (const [hz, level, channels] of [[1000, 0.25, 1], [250, 0.05, 2], [3000, 0.4, 1]] as const) {
    const file = toneFile(at(`m${hz}.wav`), 6, hz, (t) => (t > 3 && t < 4 ? 0 : level), 44100, channels);
    near(integrated((await measureWav(file)).parts)!, Number((await measureLoudness(file, 'pan=stereo|c0=c0|c1=c0,')).input_i), 0.2, `${hz}Hz`);
  }
});

test('음악은 긴 쉼에서만 올라오고, 말보다 0.3초 먼저 내려온다', () => {
  const f = film([['a', 10, 0.3], ['a', 10, 1.5], ['b', 20, 0]], {music: [song({below: 16})], sounds: [sound('s1', 100, -14)]}), base = db(gainAt(f.pieces, 6));
  near(base, -20 - 16 + 14, 0.01, '말하는 곳');
  near(db(gainAt(f.pieces, 10.15)), base, 0.01, '짧은 쉼에서는 그대로');
  assert.deepEqual(restsOf(f.lines).map((r) => [r.from, r.to].map((x) => +x.toFixed(2))), [[20.3, 21.8]]);
  near(db(gainAt(f.pieces, 20.7)), base + 3, 0.05, '올라오는 중'); near(db(gainAt(f.pieces, 21.3)), base + 6, 0.01, '다 올라옴');
  near(db(gainAt(f.pieces, 21.5)), base + 6, 0.05, '0.3초 전부터'); near(db(gainAt(f.pieces, 21.8)), base, 0.01, '말이 시작하면 다 내려와 있다');
  const flat = film([['a', 10, 0.3], ['a', 10, 1.5], ['b', 20, 0]], {music: [song({duck: false})], sounds: [sound('s1', 100, -14)]});
  near(db(gainAt(flat.pieces, 21.3)), base, 0.01, '끄면 그대로');
});

test('시작과 끝은 점점, 짧은 곡은 1초 겹쳐 되풀이, 구간마다 켜고 끈다', () => {
  const rows: [string, number, number][] = [['a', 20, 0], ['b', 20, 0], ['c', 20, 0]], sounds = [sound('s1', 12, -14), sound('s2', 100, -14)];
  const all = film(rows, {music: [song({fade_in: 1, fade_out: 3})], sounds}).pieces, base = gainAt(all, 6);
  assert.deepEqual(all.map((p) => [p.from / 30, p.frames / 30]), [[0, 12], [11, 12], [22, 12], [33, 12], [44, 12], [55, 5]]);
  assert.equal(gainAt(all, 0), 0); assert.ok(gainAt(all, 0.5) < base && gainAt(all, 58.5) < base && gainAt(all, 59.95) < base * 0.05);
  for (const t of [11, 11.2, 11.5, 11.9, 22.5]) near(gainAt(all, t), base, base * 0.01, `이음새 ${t}초`);
  const some = film(rows, {music: [song({sections: ['a']}), song({id: 's2', sections: ['c']})], sounds});
  assert.equal(gainAt(some.pieces, 30), 0); assert.ok(some.pieces.every((p) => (p.sound === 's1' ? p.from + p.frames <= 600 : p.from >= 1200)));
  assert.deepEqual(film(rows, {music: [song()]}).pieces, [], '파일이 없는 곡은 그것만 빠진다');
  // 조용한 앞부분만 쓰는 곡은 그 부분의 크기로 맞춘다
  const quiet = film(rows, {music: [song()], sounds: [sound('s1', 200, -14, {levels: Array.from({length: 200}, (_, i) => (i < 80 ? -30 : -12))})]});
  near(db(gainAt(quiet.pieces, 30)), -20 - 16 + 30, 0.05);
});

test('구간마다 한 곡: 바뀐 곡만 돌려주고, 모든 구간이면 null이다', () => {
  const ids = ['a', 'b', 'c'], music = [song(), song({id: 's2', sections: []})];
  const off = placeSongs(music, ids, {b: null});
  assert.deepEqual(off, [{id: 's1', row: {sections: ['a', 'c']}}]);
  const next = mergeMusic(music, off).next;
  assert.equal(songIn(next, 'b'), null); assert.equal(songIn(next, 'c')!.id, 's1');
  assert.deepEqual(placeSongs(next, ids, {b: 's1'}), [{id: 's1', row: {sections: null}}]);
  assert.deepEqual(placeSongs(next, ids, {b: 's2'}), [{id: 's2', row: {sections: ['b']}}]);
  assert.ok(mergeMusic([], [{id: 's9', row: {below: 12}}]).missing); assert.ok(mergeEffects([], [{scene: '1a', at: 'start', row: {below: 12}}]).missing);
  assert.deepEqual(mergeMusic(next, [{id: 's1', row: null}]).next.map((m) => m.id), ['s2']);
});

const drawn = {map: {region_at: [0, 0], point_at: [1, 1]}, number: {value: '1'}, document: {highlight: '가', source_id: 'c1'}};
test('효과음: 제안은 정한 자리에만, 1분에 4개까지. 누르지 않으면 소리가 없다', () => {
  const media = [item('m1', 'map', drawn.map), item('m2', 'number', drawn.number), item('m3', 'document', drawn.document), item('m4', 'photo', null as never)], rows: [string, number, number][] = [['a', 6, 0], ['a', 6, 0], ['a', 6, 0], ['a', 6, 0], ['b', 6, 0], ['b', 6, 0]];
  const scenes = [scene('1a', '1', {pick: 'm1'}), scene('2a', '2', {pick: 'm2'}), scene('3a', '3', {pick: 'm3'}), scene('4a', '4', {pick: 'm4', transition: {kind: 'dis', seconds: 0.5}}), scene('5a', '5', {pick: 'm4', transition: {kind: 'fade', seconds: 0.5}}), scene('6a', '6', {pick: 'm1'})];
  const f = film(rows, {media, scenes}), hints = hintsOf(f, 4);
  assert.deepEqual(f.pieces, []);
  assert.deepEqual(hints.map((h) => [h.scene, h.at, h.sound, +h.time.toFixed(2)]), [['1a', 'reveal', 'tok', 1.2], ['2a', 'start', 'dung', 6], ['5a', 'start', 'whoosh', 24], ['6a', 'reveal', 'tok', 31.2]]);
  assert.ok(hintsOf(f, 99).some((h) => h.scene === '3a' && h.sound === 'pen' && +h.time.toFixed(2) === 13.8) && !hintsOf(f, 99).some((h) => h.scene === '4a'));
  const many = film(Array.from({length: 60}, () => ['a', 6, 0] as [string, number, number]), {media, scenes: Array.from({length: 60}, (_, i) => scene(`${i + 1}a`, `${i + 1}`, {pick: i % 2 ? 'm1' : 'm2'}))}), got = hintsOf(many, 4);
  assert.ok(got.length > 15 && !isCrowded(got.map((h) => h.time), 4), `${got.length}개`);
});

test('대사의 길이가 바뀌어도 효과음은 제 장면에서 난다', () => {
  const media = [item('m1', 'map', drawn.map), item('m3', 'document', drawn.document)], scenes = [scene('1a', '1'), scene('2a', '2', {pick: 'm1'}), scene('3a', '3', {pick: 'm3'})];
  const effects: Effect[] = [{scene: '2a', at: 'reveal', sound: 'tok', below: 10}, {scene: '3a', at: 'reveal', sound: 'pen', below: 10}, {scene: '3a', at: 'start', sound: 'whoosh', below: 10}, {scene: '없음', at: 'start', sound: 'dung', below: 10}];
  for (const first of [5, 9.4]) {
    const f = film([['a', first, 0.3], ['a', 6, 0.3], ['a', 8, 0]], {media, scenes, effects}), [, two, three] = f.timeline.scenes;
    assert.deepEqual(f.pieces.map((p) => p.from), [two!.from + 36, three!.from + Math.round(three!.frames * 0.3), three!.from]);
  }
  // 지도를 사진으로 바꾸면 장면이 시작할 때 난다
  const f = film([['a', 5, 0.3], ['a', 6, 0.3], ['a', 8, 0]], {media: [], scenes, effects});
  assert.equal(f.pieces[0]!.from, f.timeline.scenes[1]!.from);
});

test('꼭대기만 누른다: 넘치지 않는 소리는 그대로고, 나눠 넣어도 같다', () => {
  const n = RATE * 3, x = Float32Array.from({length: n}, (_, i) => Math.sin((2 * Math.PI * 997 * i) / RATE) * (i > RATE && i < RATE * 1.2 ? 1.6 : 0.4)), run = (sizes: number[]) => { const l = new Limiter(0.8), out = new Float32Array(n); for (let i = 0, k = 0; i < n; k++) { const s = Math.min(sizes[k % sizes.length]!, n - i); out.set(l.push(x.slice(i, i + s), x.slice(i, i + s))[0], i); i += s; } return out; }, a = run([n]), b = run([48000, 333, 7]);
  for (let i = 0; i < n; i++) if (Math.abs(a[i]! - b[i]!) > 1e-5) assert.fail(`${i}`);
  assert.ok(a.every((v) => Math.abs(v) <= 0.8001));
  for (let i = 0; i < RATE * 0.9; i++) if (Math.abs(a[i + Limiter.DELAY]! - x[i]!) > 1e-6) assert.fail(`${i}`);
});

test('음악과 효과음이 없으면 전과 바이트까지 같다', async () => {
  const lines = [{file: toneFile(at('v1.wav'), 3, VOICE_HZ, () => 0.2, 44100), start: 0, seconds: 3}, {file: at('v1.wav'), start: 3.3, seconds: 3}];
  const now = await mixFilm({lines, total: 6.3, folder: at('now'), pieces: [], fileOf: () => null}), old = await mixNarration(lines, 6.3, at('old'));
  assert.ok(fs.readFileSync(now.file).equals(fs.readFileSync(old)));
});

test('섞은 결과: 음성과 음악의 차이, -14 LUFS, 미리보기와 같은 시각과 크기', () => mixCheck(tmp, 1).then(() => {}));

test('섞은 파일에서 소리가 시작하는 시각이 미리보기의 장과 같다', async () => {
  const media = [item('m1', 'map', drawn.map)], f = film([['a', 5, 0.3], ['a', 6, 0]], {media, scenes: [scene('1a', '1'), scene('2a', '2', {pick: 'm1'})], effects: [{scene: '2a', at: 'reveal', sound: 's7', below: 4}], sounds: [sound('s7', 0.5, -12, {kind: 'effect'})]});
  toneFile(at('silent.wav'), 6, VOICE_HZ, () => 0.0001); toneFile(at('s7.wav'), 0.5, SONG_HZ, () => 0.3, 48000, 2);
  const {file} = await mixFilm({lines: f.lines.map((l) => ({file: at('silent.wav'), start: l.start, seconds: l.seconds})), total: f.total, folder: at('hit'), pieces: f.pieces, fileOf: (id) => at(`${id}.wav`)}), w = read(file), first = w.findIndex((x) => Math.abs(x) > 0.02);
  near(first / RATE, f.pieces[0]!.from / 30, 0.002); near(f.pieces[0]!.from / 30, 6.5, 0.02);
});

test('이용 조건: NC, ND, SA는 까닭과 함께 거절한다', () => {
  const told = {title: '곡', author: '누구', license: 'own' as const, terms: '', page_url: null};
  assert.equal(refusal(told), null);
  for (const license of ['cc-nc', 'cc-nd', 'cc-sa'] as const) assert.ok(refusal({...told, license})!.next.length > 5);
  for (const terms of ['CC BY-NC 4.0', 'cc by-sa', 'NonCommercial', '비영리 목적만', 'BY ND']) assert.ok(refusal({...told, license: 'other', terms}), terms);
  for (const terms of ['상업적 이용 금지', '상업적 사용 불가', '상업적으로 사용할 수 없음', '개인 용도로만 사용', '개인 이용에 한함', 'no commercial use', 'Personal use only', 'not for commercial use', '수정 금지', '2차적 저작물 작성 금지', '상업, 비상업 모두 금지', '편집 불가']) assert.ok(refusal({...told, license: 'other', terms}), terms);
  for (const terms of ['상업, 비상업 모두 이용 가능', '영리·비영리 모두 허용', '비영리 및 영리 목적으로 사용 가능', '비영리뿐 아니라 영리도 가능', 'Free for commercial and non-commercial use', '상업적 이용 가능, 재배포 금지', '상업적 이용 가능(음원만 재판매 금지)', '수정과 편집 허용. 재배포 금지', '개인 작곡가에게 10만 원에 구입', '수익을 내는 영상에 사용 가능']) assert.equal(refusal({...told, license: 'other', terms}), null, terms);
  assert.equal(refusal({...told, license: 'other', terms: '작곡가에게 메일로 허락받음'}), null); assert.ok(refusal({...told, license: 'other'}));
  assert.ok(refusal({...told, license: 'cc-by-4.0'})); assert.equal(refusal({...told, license: 'cc-by-4.0', page_url: 'https://example.com/a'}), null); assert.ok(refusal({...told, title: ' '}));
});

test('지운 음원을 다시 부르는 되돌리기만 빠지고, 함께 바꾼 것과 다른 단계는 남는다', () => {
  const step = (back: object, next: object) => ({back, next}), tok = {scene: '01a', at: 'start', row: {sound: 'tok'}}, bell = {scene: '02a', at: 'start', row: {sound: 's1'}}, off = {...bell, row: null};
  const kept = step({edit: {effects: [{...tok, row: null}]}}, {edit: {effects: [tok]}}), lines = step({lines: []}, {lines: []});
  assert.deepEqual(withoutSound([kept, lines, step({edit: {music: [{id: 's1', row: null}]}}, {edit: {music: [{id: 's1', row: {below: 16}}]}}), step({edit: {effects: [bell]}}, {edit: {effects: [off]}})], 's1'), [kept, lines]);
  assert.deepEqual(withoutSound([step({edit: {effects: [off, {...tok, row: null}], look: {grain: true}}}, {edit: {effects: [bell, tok], look: {grain: false}}})], 's1'), [step({edit: {look: {grain: true}, effects: [{...tok, row: null}]}}, {edit: {look: {grain: false}, effects: [tok]}})]);
});

test('소리의 한계 값은 LIMITS 한 곳에만 있다', () => {
  const src = (name: string) => fs.readFileSync(path.join(ROOT, 'src', name), 'utf8'), guide = src('ai/edit.md');
  assert.doesNotMatch(src('video/sound.ts'), /\b5 \* FPS/); assert.doesNotMatch(guide, /10~30|4~20|1분에 \d/); assert.doesNotMatch(guide, /말할 때 줄이기/);
});
