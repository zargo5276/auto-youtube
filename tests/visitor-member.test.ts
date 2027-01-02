import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {after, before, test} from 'node:test';
import {setTimeout as wait} from 'node:timers/promises';
import {toneFile} from './tone.ts';

/** 한도가 있는 회원이 영상을 시작하고, 쉬고, 이어서 완성할 때까지. 작업은 진짜(film.ts)이고 접속한 브라우저만 시험이 대신한다. 하루 횟수와 용량을 함께 본다 */
const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'studio-test-')), DATA = path.join(dir, 'data');
Object.assign(process.env, {SERVER_MODE: '1', DATA_DIR: DATA, TEMP: dir, TMP: dir, CLAUDE_BIN: path.join(import.meta.dirname, 'fake-claude.ts')});
delete process.env.ENV_FILE;
delete process.env.FILM_BY;
const {accountOf, inAccount} = await import('../src/server/account.ts'), {createApp} = await import('../src/server/app.ts'), files = await import('../src/server/files.ts'), {ff} = await import('../src/server/ffmpeg.ts'), {limits, markFile} = await import('../src/server/film.ts'), {MEMBER} = await import('../src/server/limits.ts'), {partsOf, printScript, viewOf} = await import('../src/server/view.ts'), {countToday} = await import('../src/server/usage.ts'), {patience} = await import('../src/server/visitor.ts'), {printVoice} = await import('../src/server/view.ts');

const HOST = 'studio.example', PORT = 24456, A = accountOf('aaaaaaaaaaaaaaaa'), ID = '20270102-film', SAMPLE = path.join(import.meta.dirname, '../samples/space-sandwich'), home = path.join(A.dir, 'projects', ID), render = (name = '') => path.join(home, 'render', name);
const login = {who: async () => ({id: A.id, born: 0, until: Infinity, account: A}), alive: () => true, drop: () => {}} as unknown as import('../src/server/login.ts').Login;
const app = createApp({ports: [PORT], site: {url: new URL(`https://${HOST}`), port: PORT, login, about: {name: '시험 작업실', operator: null, contact: null}}});
const ask = async (at: string, {method = 'GET', body, raw}: {method?: string; body?: unknown; raw?: Uint8Array} = {}) => app.fetch(new Request(`http://${HOST}/api${at}`, {method, body: (raw ?? (body === undefined ? undefined : JSON.stringify(body))) as BodyInit | undefined, headers: {host: HOST, cookie: 'who=a', ...(raw && {'content-length': String(raw.byteLength)}), ...(body !== undefined && {'content-type': 'application/json'}), ...(method !== 'GET' && {'x-app': '1', origin: `https://${HOST}`})}}));
const ok = async (...a: Parameters<typeof ask>) => { const res = await ask(...a), got = await res.json() as any; assert.ok(res.status < 300, `${a[0]} ${res.status} ${JSON.stringify(got)}`); return got; };
const job = () => inAccount(A, () => files.readJob(ID)), used = () => inAccount(A, () => countToday('server')), start = () => ask(`/projects/${ID}/job`, {method: 'POST', body: {kind: 'render'}});
const until = async <T>(ready: () => T | Promise<T>, what: string, ms = 60_000): Promise<T> => { for (const end = Date.now() + ms; ; await wait(5)) { const got = await ready(); if (got) return got; assert.ok(Date.now() < end, `기다렸지만 되지 않았다: ${what} ${JSON.stringify(job())}`); } };
const ended = () => until(() => job()!.state !== 'running', '작업의 끝');
const made = () => fs.readdirSync(render()).filter((f) => /^[0-9a-f]{16}\.mp4$/.test(f));

/** 시험이 대신하는 창. 구간을 n개 그리고 돌아온다. 그릴 것이 없으면 작업이 끝날 때까지 본다 */
const clips = new Map<number, Buffer>();
async function draw(n = Infinity) {
  const tab = randomUUID();
  let last: string | null = null;
  for (let i = 0; i < n && job()!.state === 'running'; await wait(20)) {
    const {key} = await ok(`/projects/${ID}/draw`, {method: 'POST', body: {tab, key: last, frame: 0, hidden: false, failed: null, take: false}});
    if (!key || key === last) continue;
    const {first, last: end} = await ok(`/render/${key}`), frames = end - first + 1;
    if (!clips.has(frames)) { const out = path.join(dir, `${frames}.mp4`); await ff('ffmpeg', ['-y', '-v', 'error', '-stream_loop', '-1', '-i', path.join(SAMPLE, 'assets/clip-launch.mp4'), '-an', '-r', '30', '-vf', 'scale=1920:1080', '-frames:v', String(frames), '-c:v', 'libx264', '-pix_fmt', 'yuv420p', '-preset', 'ultrafast', '-movflags', '+faststart', out]); clips.set(frames, fs.readFileSync(out)); }
    const all = clips.get(frames)!;
    for (let at = 0; at < all.length; at += 4 * 1024 ** 2) await ok(`/render/${key}?at=${at}`, {method: 'PUT', raw: all.subarray(at, at + 4 * 1024 ** 2)});
    await ok(`/render/${key}/done`, {method: 'POST', body: {layout: [], captions: []}});
    last = key; i++;
  }
}
/** 지금 화면의 모양 그대로 모두 확인한 것으로 한다 */
function settle() {
  inAccount(A, () => {
    const view = viewOf(partsOf(files.readProject(ID))), scenes = JSON.parse(fs.readFileSync(path.join(home, 'scenes.json'), 'utf8'));
    for (const b of view.board) { const s = scenes.scenes.find((x: any) => x.id === b.id); if (s && b.why) Object.assign(s, {sure: true, kept: b.print}); }
    fs.writeFileSync(path.join(home, 'scenes.json'), JSON.stringify(scenes));
  });
}

before(async () => {
  fs.cpSync(SAMPLE, home, {recursive: true});
  for (const d of ['render', 'voice']) fs.mkdirSync(path.join(home, d), {recursive: true});
  const read = (name: string) => JSON.parse(fs.readFileSync(path.join(home, name), 'utf8')), write = (name: string, value: unknown) => fs.writeFileSync(path.join(home, name), JSON.stringify(value)), at = new Date().toISOString(), {lines} = read('script.json');
  write('project.json', {...read('project.json'), id: ID, confirmed: {script: {at, from: printScript(lines)}, asks: null, watched: null}});
  const pictures = read('media.json');
  Object.assign(pictures.media.find((m: any) => m.id === 'pocket'), {ai: {tool: '시험 그림 AI', model: 'fake-image-1', prompt: '주문 글', scene: null, made: at.slice(0, 10), label: false}});
  write('media.json', pictures);
  write('reviews.json', {v: 1, script: {at, from: printScript(lines), results: [], for_human: [], issues: []}, scenes: null, facts: []});
  for (const l of lines) toneFile(path.join(home, 'voice', `${l.id}.wav`), 1, 400);
  write('voice.json', {v: 1, lines: lines.map((l: any) => { const from = printVoice(l.text, 0); return {line_id: l.id, take: 't1', takes: [{id: 't1', file: `${l.id}.wav`, seconds: 1, from, made: at}], out: {file: `${l.id}.wav`, seconds: 1, from}}; })});
  settle();
  const {view} = await ok(`/projects/${ID}`);
  console.log(JSON.stringify({unsure: view.left, why: view.board.filter((b: any) => b.why).map((b: any) => [b.id, b.why]), voices: view.lines.map((l: any) => [l.voice, l.need]), confirmed: view.confirmed, dubbed: view.dubbed, total: view.total}));
  for (const l of view.lines) if (l.need === 'check') await ok(`/projects/${ID}/lines/${l.id}/check`, {method: 'POST'});
  await ok(`/projects/${ID}/confirm`, {method: 'POST', body: {what: 'watched'}});
  Object.assign(limits, {part: 6, longest: 9});
});
after(async () => { await ask(`/projects/${ID}/job`, {method: 'DELETE'}); fs.rmSync(dir, {recursive: true, force: true, maxRetries: 5}); });

test('자료를 한도보다 많이 쓴 회원도 영상을 만든다. 쉬었다 이으면 횟수를 다시 세지 않고 만든 구간을 그대로 쓴다', async () => {
  const big = path.join(home, 'sounds/큰파일.bin');
  fs.mkdirSync(path.dirname(big), {recursive: true});
  fs.closeSync(fs.openSync(big, 'w')); fs.truncateSync(big, MEMBER.bytes + 1024);
  const away = patience.away;
  assert.equal((await start()).status, 202);
  await Promise.race([draw(1), ended()]);
  assert.equal(job()!.state, 'running', JSON.stringify(job()!.error));
  patience.away = 0.3;
  await ended();
  assert.deepEqual([job()!.state, used(), made().length], ['interrupted', 1, 1]);
  patience.away = away;
  const [name] = made(), time = fs.statSync(render(name)).mtimeMs, times = async () => { assert.equal((await start()).status, 202); await draw(1); };
  await times();
  assert.ok(made().length === 2 && fs.statSync(render(name)).mtimeMs === time);
  // 쉬는 것은 몇 번이든 횟수를 세지 않는다
  for (let i = 0; i < 7; i++) { patience.away = 0.05; await ended(); assert.equal(job()!.state, 'interrupted'); patience.away = away; assert.equal((await start()).status, 202); }
  // 디스크에 있는 기록도 믿지 않는다. 지나치게 큰 것은 그 구간을 다시 그린다
  patience.away = 0.05; await ended(); patience.away = away;
  fs.writeFileSync(render(`${name}.json`), JSON.stringify({layout: Array.from({length: 40_000}, () => ({frame: 1, texts: [{role: 'screen', text: '겹침', lines: 1, size: 9, left: 0, top: 0, right: 99, bottom: 99}]})), captions: []}));
  assert.equal((await start()).status, 202);
  await draw();
  await ended();
  assert.deepEqual([job()!.state, used()], ['done', 1], JSON.stringify(job()!.error));
  assert.ok(fs.existsSync(render('film.mp4')) && !fs.existsSync(render('begun.json')));
  const again = (await ok(`/projects/${ID}`)).film;
  assert.ok(again.problems.length <= 205);
  // 완성 파일의 정보에 AI로 만든 음성과 장면, 쓴 모델이 적혀 있다
  const tags = async (file: string) => { const t = JSON.parse((await ff('ffprobe', ['-v', 'error', '-show_entries', 'format_tags=comment,description', '-of', 'json', file])).stdout).format.tags; assert.equal(t.comment, t.description); return t.comment as string; }, told = await tags(render('film.mp4')), notice = (await ok(`/projects/${ID}`)).ai_notice, ai = [...new Set((again.credits as {ai: boolean; scenes: number[]}[]).filter((c) => c.ai).flatMap((c) => c.scenes))].sort((a, b) => a - b);
  console.log(told, JSON.stringify(notice));
  assert.match(told, /^AI로 만든 음성이 들어 있습니다\. 시험 작업실에서 만듦\. 음성 모델: sherpa-onnx-supertonic-3/);
  assert.ok(ai.length > 0 && ai.every((n) => told.includes(`${n}번`)) && told.includes('시험 그림 AI fake-image-1') && !told.includes('주문 글'), told);
  assert.deepEqual([again.marked, notice.marked, notice.scenes], [true, true, ai]);
  assert.match(notice.text, /^이 영상의 음성은 AI로 만들었습니다\..*파일 정보에도 적어 두었습니다\./);
  for (const x of ['example.com', '샌드위치', ID]) assert.ok(!told.includes(x), x);
  // 예비 방식은 다 만든 파일에 넣는다. 그림과 소리는 한 바이트도 달라지지 않는다
  const copy = path.join(dir, 'copy.mp4'), streams = async (file: string) => (await ff('ffprobe', ['-v', 'error', '-show_packets', '-show_data_hash', 'md5', '-show_entries', 'packet=stream_index,data_hash', '-of', 'csv', file])).stdout.split(/\r?\n/).sort().join('\n');
  fs.copyFileSync(render('film.mp4'), copy);
  await markFile(copy, '다른 글');
  assert.deepEqual([await tags(copy), await streams(copy)], ['다른 글', await streams(render('film.mp4'))]);
  fs.rmSync(big);
});

test('붙이다가 중지하고 다시 시작하기를 되풀이하면 몇 번 뒤에는 하루 횟수를 센다', async () => {
  const before = used(), spent: number[] = [];
  assert.equal((await start()).status, 202);
  for (let i = 0; i < 9; i++) {
    void draw().catch(() => {});
    await until(() => job()!.step === '자막과 음성 맞추기' || job()!.state !== 'running', '붙이기');
    await ask(`/projects/${ID}/job`, {method: 'DELETE'});
    assert.equal(job()!.state, 'canceled', JSON.stringify(job()!.error));
    spent.push(used() - before);
    assert.equal((await start()).status, 202);
  }
  console.log('중지할 때마다 센 횟수', spent.join());
  assert.deepEqual(spent.slice(0, 5), [1, 1, 1, 1, 1], '몇 번 중지했다 잇는 것은 그대로다');
  assert.equal(spent.at(-1), 2);
  await draw(); await ended();
  assert.equal(job()!.state, 'done', JSON.stringify(job()!.error));
});
