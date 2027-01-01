import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import {after, before, test} from 'node:test';
import {ff, measureLoudness} from '../src/server/ffmpeg.ts';
import {hasVoiceModel} from '../src/server/voice.ts';
import {finished, markDone} from './finished.ts';
import {read} from './mix-check.ts';
import {ready, type Ready} from './ready.ts';
import {removeFolder} from './start-app.ts';
import {amplitudes, SONG_HZ, toneFile} from './tone.ts';

/** 롱폼에서 만든 쇼츠를 실제 영상 파일로 만든다. 음성은 가짜 소리이고, 음성 모델이 있으면 바뀐 문장만 읽는지도 본다 */
let r: Ready, id = '';
before(async () => {
  r = await ready(24399, {lines: 7, find: true});
  id = await finished(r, 48);
  toneFile(path.join(r.dir, 'song.wav'), 20, SONG_HZ, () => 0.2, 44100, 2);
  const res = await fetch(`${r.app.url}/api/projects/${id}/sounds?${new URLSearchParams({kind: 'music', allowed: '1', info: JSON.stringify({title: '배경곡', author: '나', page_url: null, license: 'own', terms: '', content_id: 'unknown', received: '2026-12-31'})})}`, {method: 'PUT', headers: {'x-app': '1'}, body: fs.readFileSync(path.join(r.dir, 'song.wav'))}), {id: song} = await res.json() as any;
  await r.ok('PATCH', `/projects/${id}/edit`, {music: [{id: song, row: {sections: null, start: 0, below: 10, fade_in: 0, fade_out: 0, duck: false}}]});
  await markDone(r, id);
});
after(async () => { await r?.app.kill(); if (r) removeFolder(r.dir); });
const make = async (more: object) => (await r.ok('POST', `/projects/${id}/shorts`, {seen: (await r.get(id)).view.prints.lines, title: null, question: null, first: null, last: null, ...more})).id as string;
const confirm = async (p: string) => { const left = (await r.get(p)).view.board.filter((b: any) => b.why); if (left.length) await r.ok('PATCH', `/projects/${p}/scenes`, left.map((b: any) => ({id: b.id, kept: b.print, sure: true}))); };

test('쇼츠 한 편: 1080x1920, 권장 길이, -14 LUFS, 끝에서 음악이 줄어든다', async () => {
  const p = await make({from: '16', to: '29'});
  await confirm(p);
  await r.ok('POST', `/projects/${p}/confirm`, {what: 'watched'});
  await r.ok('POST', `/projects/${p}/job`, {kind: 'render'});
  const {job, film, view, state} = await r.done(p), file = path.join(r.app.data, 'projects', p, 'render/film.mp4');
  assert.equal(job.state, 'done', JSON.stringify(job.error));
  const {streams, format} = JSON.parse((await ff('ffprobe', ['-v', 'error', '-show_entries', 'stream=codec_type,codec_name,width,height,r_frame_rate:format=duration', '-of', 'json', file])).stdout), video = streams.find((s: any) => s.codec_type === 'video'), loud = await measureLoudness(file), wav = path.join(r.dir, 'film.wav');
  await ff('ffmpeg', ['-y', '-v', 'error', '-i', file, '-ar', '48000', wav]);
  console.log(JSON.stringify({video, duration: format.duration, total: view.total, loud, way: film.way, took: film.took}));
  assert.deepEqual([video.width, video.height, film.problems, state.status], [1080, 1920, [], 'done']);
  assert.ok(Math.abs(Number(format.duration) - view.total) < 0.2 && view.total >= 44 && view.total <= 60);
  assert.ok(Math.abs(Number(loud.input_i) + 14) < 1 && Number(loud.input_tp) <= -0.9, JSON.stringify(loud));
  const song = amplitudes(read(wav), 48000, SONG_HZ), middle = song.slice(200, 300).reduce((a, b) => a + b, 0) / 100;
  assert.ok(middle > 0.001 && song.at(-2)! < middle * 0.3, `끝의 음악 ${song.at(-2)} / 가운데 ${middle}`);
  if (process.env.SHOTS) for (const [n, at] of [1, 15, 30, 44].entries()) await ff('ffmpeg', ['-y', '-v', 'error', '-ss', String(at), '-i', file, '-frames:v', '1', '-vf', 'scale=540:960', path.join(process.env.SHOTS, `film-${n + 1}.png`)]);
});

test('첫 문장을 바꾼 쇼츠의 더빙은 그 문장만 읽고 나머지 파일은 그대로 둔다', {skip: !hasVoiceModel() && '음성 모델이 없다'}, async () => {
  const {options: [o]} = await r.ok('POST', `/projects/${id}/shorts/suggest`, {again: false}), {ends} = await r.ok('POST', `/projects/${id}/shorts/ends`, {from: o.from, to: o.to, again: false}), {text, kind, source_ids} = ends[`${o.from}-${o.to}`].first[0];
  const p = await make({from: o.from, to: o.to, first: {text, kind, source_ids}}), {script} = await r.get(p), at = (l: any) => path.join(r.app.data, 'projects', p, 'voice', `${l.id}.wav`), was = script.lines.slice(1).map((l: any) => fs.statSync(at(l)).mtimeMs);
  await r.ok('POST', `/projects/${p}/lines/${script.lines[0].id}/check`);
  await r.ok('POST', `/projects/${p}/confirm`, {what: 'script'});
  r.claude();
  await r.ok('POST', `/projects/${p}/job`, {kind: 'dub'});
  const {job, voice, view} = await r.done(p);
  assert.equal(job.state, 'done', JSON.stringify(job.error));
  assert.equal(view.dubbed, true);
  assert.deepEqual(script.lines.slice(1).map((l: any) => fs.statSync(at(l)).mtimeMs), was);
  assert.ok(voice.lines.find((v: any) => v.line_id === script.lines[0].id).out.seconds > 0.5);
  assert.equal(r.calls('shots').length, 0, '장면을 다시 나누지 않는다');
  console.log(`새 문장 ${voice.lines.find((v: any) => v.line_id === script.lines[0].id).out.seconds}초`);
});
