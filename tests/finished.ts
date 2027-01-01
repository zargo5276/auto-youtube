import fs from 'node:fs';
import path from 'node:path';
import {printCheck, printScript} from '../src/server/view.ts';
import {ff} from '../src/server/ffmpeg.ts';
import type {Ready} from './ready.ts';
import {toneFile, VOICE_HZ} from './tone.ts';

/** 자료까지 마친 짧은 영상을 문장 수를 늘린 긴 롱폼으로 바꾸고, 완성한 것으로 적어 둔다. 영상을 실제로 만들지는 않는다 */
export async function finished(r: Ready, count: number, {seconds = 3}: {seconds?: number} = {}) {
  const id = await r.make(), {project, script, scenes, research} = await r.get(id), old = script.lines, no = (i: number) => String(i + 1).padStart(2, '0'), voices = path.join(r.app.data, 'projects', id, 'voice'), at = new Date().toISOString();
  const lines = Array.from({length: count}, (_, i) => { const from = old[i % old.length], turn = Math.floor(i / old.length); return {...from, id: no(i), section_id: script.sections[Math.floor((i / count) * script.sections.length)].id, text: turn ? `${from.text.slice(0, -1)}, ${'가나다라마바사아자차카타파하'[turn - 1]} 장면입니다.` : from.text}; }).map((l) => ({...l, checked: l.source_ids.length ? printCheck(l, research.materials) : null}));
  r.change(id, 'script', (d) => Object.assign(d, {lines, last_line: count}));
  const {print} = await import('../src/server/files.ts'), {printPick, printKept, printVoice} = await import('../src/server/view.ts');
  r.change(id, 'scenes', (d) => { d.scenes = lines.flatMap((l, i) => { const mine = scenes.scenes.filter((s: any) => s.line_id === old[i % old.length].id); return mine.map((s: any, n: number) => { const text = n < mine.length - 1 ? s.text : l.text.slice(mine.slice(0, -1).reduce((k: number, x: any) => k + x.text.length, 0)), next = {...s, id: `${l.id}${'abc'[n]}`, line_id: l.id, text, from: print(l.text), sure: true}; return {...next, pick_from: printPick(next), kept: printKept(next)}; }); }); });
  fs.rmSync(voices, {recursive: true, force: true});
  fs.mkdirSync(voices, {recursive: true});
  for (const l of lines) toneFile(path.join(voices, `${l.id}.wav`), seconds, VOICE_HZ, () => 0.25, 24000);
  r.change(id, 'voice', (d) => { d.lines = lines.map((l) => { const from = printVoice(l.text, project.voice.speaker); return {line_id: l.id, take: `${l.id}-1`, takes: [{id: `${l.id}-1`, file: `${l.id}.wav`, seconds, from, made: at}], out: {file: `${l.id}.wav`, seconds, from}}; }); });
  r.change(id, 'reviews', (d) => { d.script.from = printScript(lines); });
  r.change(id, 'project', (d) => { d.title = '우주로 간 샌드위치의 모든 것'; d.confirmed.script = {at, from: printScript(lines)}; });
  return id;
}
/** 지금 모습 그대로 완성한 것으로 적는다. 화면 시험에서 틀 수 있게 짧은 진짜 영상을 둔다 */
export async function markDone(r: Ready, id: string) {
  await r.ok('POST', `/projects/${id}/confirm`, {what: 'watched'});
  const {view} = await r.get(id), dir = path.join(r.app.data, 'projects', id, 'render'), film = path.join(dir, 'film.mp4');
  fs.mkdirSync(dir, {recursive: true});
  await ff('ffmpeg', ['-y', '-v', 'error', '-i', path.join(r.dir, 'clip.mp4'), '-t', '2', '-vf', 'scale=640:360', '-an', film]);
  fs.writeFileSync(path.join(dir, 'film.srt'), '');
  fs.writeFileSync(path.join(dir, 'film.json'), JSON.stringify({v: 1, from: view.film.from, seconds: view.total, frames: Math.round(view.total * 30), size: fs.statSync(film).size, made: new Date().toISOString(), way: 'web', why: null, took: 1, problems: [], measured: {}, credits: null, parts: []}));
}
