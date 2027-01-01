import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import {setTimeout as wait} from 'node:timers/promises';
import {FIRST_OLD} from '../src/look.ts';
import {ff} from '../src/server/ffmpeg.ts';
import {printVoice} from '../src/server/view.ts';
import {startApp, tempFolder} from './start-app.ts';

/** 대본이나 자료까지 마친 영상을 가짜로 만들어 두고 검사하는 파일들이 함께 쓴다. claude와 웹은 가짜이고 음성은 일정한 소리다 */
export async function ready(port: number, {lines, find = false}: {/** 앞의 몇 문장만 남긴다 */ lines: number; find?: boolean}) {
  const dir = tempFolder(), claude = (plan: object = {}) => { fs.rmSync(path.join(dir, 'calls.jsonl'), {force: true}); fs.writeFileSync(path.join(dir, 'fake.json'), JSON.stringify({auto: true, ...plan})); };
  const web = (mode: object = {}) => fs.writeFileSync(path.join(dir, 'web.json'), JSON.stringify(mode));
  const calls = (task: string) => (fs.existsSync(path.join(dir, 'calls.jsonl')) ? fs.readFileSync(path.join(dir, 'calls.jsonl'), 'utf8').trim().split('\n').map((l) => JSON.parse(l)) : []).filter((c) => c.args.some((a: string) => a.endsWith(`${task}.md`))).map((c) => { const content = JSON.parse(c.input).message.content as {type: string; text?: string}[]; return {text: content.map((x) => x.text ?? '').join('\n'), pictures: content.filter((x) => x.type === 'image').length}; });
  claude();
  await ff('ffmpeg', ['-y', '-v', 'error', '-i', path.join(import.meta.dirname, '../src/web/sample/clip-launch.mp4'), '-vf', 'scale=1280:960', '-t', '4', path.join(dir, 'clip.mp4')]);
  fs.writeFileSync(path.join(dir, '.env'), 'PIXABAY_API_KEY=FAKE-KEY-0000000001\n');
  const app = await startApp(dir, port);
  const ok = async (method: string, at: string, body?: unknown) => { const r = await app.call(method, at, body); assert.ok(r.status < 300, `${method} ${at} ${r.status} ${JSON.stringify(r.body.error)}`); return r.body; };
  const get = (id: string) => ok('GET', `/projects/${id}`), done = async (id: string) => { for (;;) { const p = await get(id); if (p.job?.state !== 'running') return p; await wait(120); } };
  const job = async (id: string, kind: string, options: object = {}) => { await ok('POST', `/projects/${id}/job`, {kind, ...options}); return done(id); };
  const file = (id: string, name: string) => path.join(app.data, 'projects', id, `${name}.json`);
  const change = (id: string, name: string, edit: (data: any) => void) => { const data = JSON.parse(fs.readFileSync(file(id, name), 'utf8')); edit(data); fs.writeFileSync(file(id, name), JSON.stringify(data)); };
  const search = async (id: string, options: object = {}) => { await ok('POST', `/projects/${id}/confirm`, {what: 'asks'}); return job(id, 'find', options); };

  /** 1.0이 저장하던 모양으로 바꾼다. 템플릿은 template.json에 있고, 장면마다 전환과 움직임이 베껴져 있다 */
  const toOld = (id: string, template: object = {}) => {
    fs.rmSync(file(id, 'edit'), {force: true});
    fs.writeFileSync(file(id, 'template'), JSON.stringify({...FIRST_OLD, ...template}));
    change(id, 'scenes', (d) => { d.scenes = d.scenes.map(({look: _, ...s}: any) => ({...s, motion: s.motion ?? 'in', transition: s.transition ?? {...FIRST_OLD.transition, ...(template as any).transition}})); });
  };

  const base = (await ok('POST', '/projects', {topic: '우주에 몰래 가져간 샌드위치', format: 'long'})).id as string;
  await job(base, 'research');
  await ok('PATCH', `/projects/${base}`, {direction: 'd1'});
  await job(base, 'outline');
  await job(base, 'script');
  // 검사가 빨리 끝나게 앞의 몇 문장만 남긴다
  change(base, 'script', (d) => { d.lines = d.lines.slice(0, lines); });
  change(base, 'scenes', (d) => { d.scenes = d.scenes.filter((s: any) => Number(s.line_id) <= lines); });
  for (const l of (await get(base)).view.lines) if (l.need === 'check') await ok('POST', `/projects/${base}/lines/${l.id}/check`);
  await ok('POST', `/projects/${base}/confirm`, {what: 'script'});
  const at = new Date().toISOString(), {script} = await get(base), voices = path.join(app.data, 'projects', base, 'voice');
  fs.mkdirSync(voices, {recursive: true});
  for (const l of script.lines) fs.writeFileSync(path.join(voices, `${l.id}.wav`), tone(3));
  fs.writeFileSync(file(base, 'voice'), JSON.stringify({v: 1, lines: script.lines.map((l: any) => { const from = printVoice(l.text, 0); return {line_id: l.id, take: 't1', takes: [{id: 't1', file: `${l.id}.wav`, seconds: 3, from, made: at}], out: {file: `${l.id}.wav`, seconds: 3, from}}; })}));
  assert.equal((await get(base)).state.page, 'ask');
  if (find) { const p = await search(base); assert.equal(p.job.state, 'done', JSON.stringify(p.job.error)); }
  return {app, dir, base, claude, web, calls, ok, get, done, job, file, change, toOld, find: search, /** 준비한 영상의 사본 */ make: async () => (await ok('POST', `/projects/${base}/copy`)).id as string};
}
export type Ready = Awaited<ReturnType<typeof ready>>;

/** 1000Hz 소리 */
function tone(seconds: number) {
  const rate = 44100, n = rate * seconds, b = Buffer.alloc(44 + n * 2);
  b.write('RIFF', 0); b.writeUInt32LE(36 + n * 2, 4); b.write('WAVEfmt ', 8); b.writeUInt32LE(16, 16); b.writeUInt16LE(1, 20); b.writeUInt16LE(1, 22);
  b.writeUInt32LE(rate, 24); b.writeUInt32LE(rate * 2, 28); b.writeUInt16LE(2, 32); b.writeUInt16LE(16, 34); b.write('data', 36); b.writeUInt32LE(n * 2, 40);
  for (let i = 0; i < n; i++) b.writeInt16LE(Math.round(Math.sin((2 * Math.PI * 1000 * i) / rate) * 0.28 * 32767), 44 + i * 2);
  return b;
}
