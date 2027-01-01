import assert from 'node:assert/strict';
import {spawnSync} from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import type {Edit, Effect, Media, Song, Sound} from '../src/schema.ts';
import {ff, measureLoudness} from '../src/server/ffmpeg.ts';
import {integrated, measureWav, Meter, openWav} from '../src/server/loudness.ts';
import {offOf, RATE, voiceLoudness, type Mixed} from '../src/server/mix.ts';
import {FIRST_SONG} from '../src/sound.ts';
import {piecesOf, type Piece} from '../src/video/sound.ts';
import {buildTimeline, timesOf, type SceneIn} from '../src/video/timeline.ts';
import {amplitudes, SONG_HZ, toneFile, VOICE_HZ} from './tone.ts';

/** 소리 시험들이 함께 쓰는 것: 가짜 편집표, 가짜 음원, 섞은 결과를 다시 재는 검사 */

export const db = (x: number) => 20 * Math.log10(x), near = (a: number, b: number, by: number, what = '') => assert.ok(Math.abs(a - b) <= by, `${what} ${a} ≠ ${b}`);
export const scene = (id: string, line_id: string, more: Partial<SceneIn> = {}): SceneIn => ({id, line_id, text: '가나다', pick: null, look: null, motion: 'none', transition: {kind: 'cut', seconds: 0.5}, shift: 0, start: 0, focus: null, insert: null, caption: {text: null, split: null, breaks: [null, null]}, ...more});
export const item = (id: string, kind: string, drawn: object) => ({id, kind, drawn}) as unknown as Media['media'][number];
export const song = (more: Partial<Song> = {}): Song => ({...FIRST_SONG, id: 's1', ...more});
/** 줄마다 [구간, 길이, 뒤의 쉼] */
export function film(rows: [string, number, number][], {music = [], effects = [], sounds = [], media = [], scenes}: {music?: Song[]; effects?: Effect[]; sounds?: Sound[]; media?: Media['media']; scenes?: SceneIn[]} = {}) {
  const {lines, total} = timesOf(rows.map(([section, seconds, gap], i) => ({id: `${i + 1}`, section, seconds, gap}))), timeline = buildTimeline(lines.map((l) => ({...l, text: '가나다'})), total, scenes ?? lines.map((l) => scene(`${l.id}a`, l.id)));
  const given = {edit: {music, effects} as Pick<Edit, 'music' | 'effects'>, sounds, script: {lines: lines.map((l) => ({id: l.id, section_id: l.section}))} as never, media: {v: 1 as const, media}, lines, timeline, voice: -20};
  return {...given, total, pieces: piecesOf(given)};
}
export const sound = (id: string, seconds: number, lufs: number, more: Partial<Sound> = {}): Sound => ({id, kind: 'music', file: `${id}.wav`, original: `${id}.wav`, sha256: 'a'.repeat(64), seconds, lufs, levels: Array.from({length: Math.ceil(seconds)}, () => lufs), title: id, author: '', page_url: null, license: 'own', terms: '', content_id: 'no', ai: 'no', received: '2026-12-31', proof: null, allowed: true, ...more});
export const gainAt = (pieces: Piece[], t: number) => { const f = t * 30; return pieces.filter((p) => f >= p.from && f < p.from + p.frames).reduce((n, p) => n + p.gain(f - p.from) ** 2, 0) ** 0.5; };

export const read = (file: string) => { const w = openWav(file); try { return w.read(0, w.frames)[0]; } finally { w.close(); } };

/** 네 구간 가운데 셋에 두 곡을 넣어 섞고, 완성 파일에서 다시 잰다. 단위 시험은 1분, test:film은 16분으로 한다. 섞는 동안 늘어난 메모리(MB)를 돌려준다 */
export async function mixCheck(dir: string, minutes: number) {
  const at = (name: string) => path.join(dir, name), each = Math.round((minutes * 60) / 7.75 / 4);
  // 말처럼 크기가 오르내리고, 가끔 크게 튀는 음성
  const talk = toneFile(at('talk.wav'), 7.5, VOICE_HZ, (t) => (0.12 + 0.1 * Math.sin(2 * Math.PI * 2 * t)) * (t > 3 && t < 3.1 ? 3.5 : 1), 44100), rows = Array.from({length: each * 4}, (_, i): [string, number, number] => [`p${Math.floor(i / each)}`, 7.5, i % each === each - 1 ? 1.5 : 0.25]);
  for (const [id, seconds, level] of [['s1', 95, 0.3], ['s2', 240, 0.05]] as const) toneFile(at(`${id}.wav`), seconds, SONG_HZ, () => level, 48000, 2);
  const sounds = await Promise.all([['s1', 95], ['s2', 240]].map(async ([id, seconds]) => { const {parts} = await measureWav(at(`${id}.wav`)), lufs = integrated(parts)!; return sound(id as string, seconds as number, lufs); }));
  const f = film(rows, {sounds, music: [song({sections: ['p0', 'p1'], below: 16}), song({id: 's2', sections: ['p3'], below: 12})], effects: [{scene: '2a', at: 'start', sound: 'dung', below: 10}]}), voice = await voiceLoudness(rows.map(() => ({file: talk, key: 'x'}))), pieces = piecesOf({...f, voice});
  near(f.total, minutes * 60, minutes * 6, '길이');
  fs.writeFileSync(at('long.json'), JSON.stringify({given: {...f, voice}, lines: f.lines.map((l) => ({file: talk, start: l.start, seconds: l.seconds})), total: f.timeline.frames / 30, folder: at('long'), sounds: dir}));
  const ran = spawnSync(process.execPath, [path.join(import.meta.dirname, 'mix-memory.ts'), at('long.json')], {encoding: 'utf8'});
  assert.equal(ran.status, 0, ran.stderr);
  const {file, music, used, took} = JSON.parse(ran.stdout) as {file: string; music: Mixed['music']; used: number; took: number};
  console.log(`  ${minutes}분 섞기: 메모리 +${used.toFixed(0)}MB, ${took.toFixed(1)}초, 차이 ${JSON.stringify(music)}`);
  assert.ok(used < 200, `${used}MB`);
  assert.deepEqual(offOf(music), []); assert.equal(music.length, 2);
  const aac = at('long.mp4');
  await ff('ffmpeg', ['-y', '-v', 'error', '-i', file, '-c:a', 'aac', '-b:a', '320k', aac]);
  const packed = await measureLoudness(aac);
  console.log(`  완성본처럼 AAC로 압축한 뒤 ${packed.input_i} LUFS, ${packed.input_tp} dBTP`);
  near(Number(packed.input_i), -14, 0.5, 'LUFS'); assert.ok(Number(packed.input_tp) <= -1.5, `${packed.input_tp} dBTP`);

  // 완성 파일에서 두 높이를 갈라 다시 잰다. K 곡선의 무게도 함께 셈한다
  const wave = read(file), said = amplitudes(wave, RATE, VOICE_HZ), heard = amplitudes(wave, RATE, SONG_HZ), weight = (hz: number) => { const m = new Meter(RATE); m.push(Float32Array.from({length: RATE * 3}, (_, i) => Math.sin((2 * Math.PI * hz * i) / RATE))); return integrated(m.parts.slice(5))!; };
  const talking = (k: number) => f.lines.some((l) => l.start <= k / 10 && l.start + l.seconds >= k / 10 + 0.1), level = (all: number[], keep: (k: number) => boolean, hz: number) => { const mine = all.filter((_, k) => talking(k) && keep(k)); return 10 * Math.log10(mine.reduce((n, a) => n + a * a, 0) / mine.length) + weight(hz); };
  const start = (n: number) => f.lines[each * n]?.start ?? f.total;
  for (const [from, to, want] of [[8, start(1) - 2, 16], [start(1), start(2) - 6, 16], [start(3) + 2, f.total - 4, 12]] as const) { const inside = (k: number) => k > from * 10 && k < to * 10, off = level(said, inside, VOICE_HZ) - level(heard, inside, SONG_HZ); console.log(`  ${from.toFixed(0)}~${to.toFixed(0)}초: 말보다 ${off.toFixed(2)} LU 낮음 (고른 값 ${want})`); near(off, want, 1.5, `${from}초`); }
  // 미리보기가 쓰는 gain으로 어림한 음악의 크기와 완성본의 크기가 어느 때나 같은 비율이다. 음성이 튀어 눌린 곳은 뺀다
  const ratios: number[] = [], silent: number[] = [];
  for (let k = 0; k < heard.length; k += 3) {
    const t = k / 10 + 0.05, p = pieces.filter((x) => x.kind === 'music' && t * 30 >= x.from && t * 30 < x.from + x.frames);
    if (!p.length) { silent.push(heard[k]!); continue; }
    const want = p[0]!.gain(t * 30 - p[0]!.from) * (p[0]!.sound === 's1' ? 0.3 : 0.05);
    if (p.length === 1 && want > 0.002) ratios.push(db(heard[k]! / want));
  }
  const middle = [...ratios].sort((a, b) => a - b)[Math.floor(ratios.length / 2)]!, away = ratios.filter((x) => Math.abs(x - middle) > 0.5).length;
  // 음성이 갑자기 튀는 칸은 다른 높이로도 조금 번진다
  assert.ok(silent.length > minutes * 40 && silent.filter((x) => x > 0.003).length / silent.length < 0.05, '꺼 둔 구간에는 음악이 없다');
  assert.ok(ratios.length > minutes * 120 && away / ratios.length < 0.06, `${ratios.length} 가운데 ${away}곳이 다르다`);
  return used;
}
