import {spawn, type ChildProcess} from 'node:child_process';
import {createHash, randomBytes} from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {setTimeout as wait} from 'node:timers/promises';
import {gzipSync} from 'node:zlib';
import {FilmFile, Media, Project, Research, Scenes, Script} from '../schema.ts';
import {ff} from '../server/ffmpeg.ts';
import {DATA, ROOT} from '../server/files.ts';
import {makeHash} from '../server/login.ts';
import {printCheck, printPick, printScript} from '../server/view.ts';
import {EXAMPLE_ID, MADE, SAMPLE} from './where.ts';

/**
 * 모두가 보는 예시 영상을 다시 만든다: npx vite build && node src/example/make.ts
 * samples/space-sandwich를 진짜 서버로 더빙하고 영상으로 만든 뒤, 그 결과 가운데 samples에 없는 것만 이 폴더의 made에 둔다.
 * 대사와 화면은 그대로이고 근거의 글만 고쳤으면 --text를 붙인다. 더빙과 영상은 두고, 근거에 기대는 표시(made의 media.json, script.json)만 새로 적는다.
 * 기본 목소리와 이 PC의 프로그램만 쓰므로 돈이 들지 않는다. 첫 화면의 영상(src/web/sample/sandwich.mp4)도 함께 바뀌고, 장면의 시각은 sandwich.ts에 옮겨 적는다.
 */
if (process.argv.includes('--text')) { textOnly(); process.exit(0); }
function textOnly() {
  const json = (dir: string, name: string) => JSON.parse(fs.readFileSync(path.join(dir, name), 'utf8')), old = Media.parse(json(MADE, 'media.json')), script = Script.parse(json(MADE, 'script.json')), {materials} = Research.parse(json(SAMPLE, 'research.json'));
  // 대사가 달라졌으면 음성도 달라져야 한다
  if (printScript(script.lines) !== printScript(Script.parse(json(SAMPLE, 'script.json')).lines)) throw new Error('대사나 근거의 번호가 바뀌었습니다. --text 없이 다시 만들어야 합니다');
  const {media, ...rest} = Media.parse(json(SAMPLE, 'media.json'));
  fs.writeFileSync(path.join(MADE, 'media.json'), JSON.stringify({...rest, media: media.map((m) => ({...m, thumb: old.media.find((x) => x.id === m.id)?.thumb ?? null}))}));
  fs.writeFileSync(path.join(MADE, 'script.json'), `${JSON.stringify({...script, lines: script.lines.map((l) => (l.checked === null ? l : {...l, checked: printCheck(l, materials)}))}, null, 2)}\n`);
}

const PORT = 24319, SITE = `http://localhost:${PORT}`, home = fs.mkdtempSync(path.join(os.tmpdir(), 'studio-example-')), data = path.join(home, 'data'), folder = path.join(data, 'projects', EXAMPLE_ID), FILM = path.join(ROOT, 'src/web/sample/sandwich.mp4');
const read = (name: string) => JSON.parse(fs.readFileSync(path.join(folder, name), 'utf8')), write = (name: string, value: unknown) => fs.writeFileSync(path.join(folder, name), JSON.stringify(value));

const DESCRIPTION = '1965년 3월 23일, 제미니 3호가 떠난 날의 이야기입니다. 존 영은 우주복 주머니에 샌드위치를 넣었고, 비행 두 시간쯤 뒤 선장 거스 그리섬에게 건넸습니다. 빵은 한 입 만에 부스러졌고, 그 뒤로 우주인은 가져갈 물건 목록을 내야 했습니다.';

fs.cpSync(SAMPLE, folder, {recursive: true});
fs.mkdirSync(path.join(folder, 'thumbs'));
const media = Media.parse(read('media.json'));
for (const m of media.media) {
  // 지도, 큰 숫자, 문서는 파일이 없다. 작업실이 만들 때 붙이는 작은 그림 대신 첫 화면의 장면 그림을 쓴다
  const drawn = {'cocoa-beach': '05', seconds: '09', rule: '11'}[m.id];
  if (!m.file && !drawn) continue;
  // 그림(svg)은 ffmpeg가 읽지 못한다. 첫 화면에 쓰는 장면 그림을 작은 그림으로 쓴다
  const scene = drawn ?? {'drawing-pocket.svg': '02', 'drawing-crumbs.svg': '08'}[m.file!], from = scene ? path.join(ROOT, `src/web/sample/sandwich-${scene}.jpg`) : path.join(folder, 'assets', m.file!);
  m.thumb = `${(m.sha256 ?? createHash('sha256').update(fs.readFileSync(from)).digest('hex')).slice(0, 16)}.jpg`;
  await ff('ffmpeg', ['-y', '-v', 'error', '-i', from, '-frames:v', '1', '-vf', "scale='min(500,iw)':-2", path.join(folder, 'thumbs', m.thumb)]);
}
write('media.json', media);
const script = Script.parse(read('script.json')), scenes = Scenes.parse(read('scenes.json')), at = new Date().toISOString();
write('scenes.json', {...scenes, scenes: scenes.scenes.map((s) => ({...s, pick_from: printPick(s)}))});
write('project.json', Project.parse({...read('project.json'), id: EXAMPLE_ID, confirmed: {script: {at, from: printScript(script.lines)}, asks: null, watched: null}, publish: {description: DESCRIPTION, first: DESCRIPTION, title_fix: null, title_reason: null, by: 'user', from: '0'.repeat(16)}}));

let child: ChildProcess | null = null, cookie = '';
async function ok(method: string, url: string, body?: unknown) {
  const res = await fetch(`${SITE}/api${url}`, {method, headers: {'x-app': '1', origin: SITE, cookie, ...(body !== undefined && {'content-type': 'application/json'})}, body: body === undefined ? undefined : JSON.stringify(body)}), text = await res.text();
  cookie = res.headers.getSetCookie()[0]?.split(';')[0] ?? cookie;
  if (!res.ok) throw new Error(`${method} ${url}: ${res.status} ${text.slice(0, 400)}`);
  return JSON.parse(text);
}
try {
  const password = randomBytes(18).toString('base64url');
  child = spawn(process.execPath, [path.join(ROOT, 'src/server/main.ts')], {cwd: ROOT, stdio: 'inherit', env: {...process.env, SERVER_MODE: '1', FILM_BY: 'server', SITE_URL: SITE, PORT: String(PORT), DATA_DIR: data, ENV_FILE: path.join(data, 'keys.env'), MODELS_DIR: process.env.MODELS_DIR ?? path.join(DATA, 'models'), FILM_OFFLINE: '1', GOOGLE_CLIENT_ID: '', GOOGLE_CLIENT_SECRET: '', KEYS_SECRET: '', LOGIN_HASH: await makeHash(password), LOGIN_SECRET: randomBytes(32).toString('base64url')}});
  for (let i = 0; !(await fetch(`${SITE}/health`).then((r) => r.ok, () => false)); i++) { if (child.exitCode !== null || i > 300) throw new Error('서버가 켜지지 않았다'); await wait(200); }
  await ok('POST', '/login', {password, keep: false});
  const P = `/projects/${EXAMPLE_ID}`;
  for (const l of script.lines) await ok('POST', `${P}/lines/${l.id}/take`);
  for (const l of (await ok('GET', P)).view.lines) if (l.need === 'check') await ok('POST', `${P}/lines/${l.id}/check`);
  await ok('POST', `${P}/confirm`, {what: 'watched'});
  await ok('POST', `${P}/job`, {kind: 'render'});
  for (let job; (job = (await ok('GET', P)).job).state !== 'done'; await wait(1000)) if (job.state !== 'running') throw new Error(JSON.stringify(job.error ?? job.state));
  const {view, state, film} = await ok('GET', P);
  console.log('장면의 시작', JSON.stringify([...view.board.map((b: {start: number}) => Math.round(b.start * 100) / 100), Math.round(film.seconds * 100) / 100]), '상태', JSON.stringify(state), '점검', JSON.stringify(film.problems));
  fs.rmSync(MADE, {recursive: true, force: true});
  fs.mkdirSync(MADE);
  for (const f of ['project.json', 'script.json', 'scenes.json', 'media.json', 'voice.json', 'edit.json', 'reviews.json']) if (fs.existsSync(path.join(folder, f))) fs.copyFileSync(path.join(folder, f), path.join(MADE, f));
  fs.cpSync(path.join(folder, 'thumbs'), path.join(MADE, 'thumbs'), {recursive: true});
  // 줄여서 담고 서버가 켜질 때 wav로 되돌린다
  for (const f of fs.readdirSync(path.join(folder, 'voice'))) fs.writeFileSync(path.join(MADE, `${f}.gz`), gzipSync(fs.readFileSync(path.join(folder, 'voice', f)), {level: 9}));
  await ff('ffmpeg', ['-y', '-v', 'error', '-i', path.join(folder, 'render/film.mp4'), '-vf', 'scale=1280:720:flags=lanczos', '-c:v', 'libx264', '-preset', 'slow', '-crf', '29', '-pix_fmt', 'yuv420p', '-c:a', 'aac', '-b:a', '128k', '-movflags', '+faststart', FILM]);
  const made = FilmFile.parse(JSON.parse(fs.readFileSync(path.join(folder, 'render/film.json'), 'utf8')));
  fs.writeFileSync(path.join(MADE, 'film.json'), JSON.stringify({...made, size: fs.statSync(FILM).size, parts: []}));
  for (const f of fs.readdirSync(path.join(folder, 'render'))) if (f.endsWith('.srt')) fs.copyFileSync(path.join(folder, 'render', f), path.join(MADE, f));
  console.log(fs.readdirSync(MADE).join(', '), fs.readdirSync(path.join(folder, 'render')).join(', '));
} finally {
  if (child && child.exitCode === null) { const gone = new Promise((done) => child!.once('exit', done)); child.kill(); await gone; }
  fs.rmSync(home, {recursive: true, force: true, maxRetries: 10, retryDelay: 300});
}
