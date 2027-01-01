import {randomBytes} from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import {setTimeout as wait} from 'node:timers/promises';
import {chromium} from 'playwright-core';
import {voiceIn} from '../my-voice.ts';
import {VERSION, type FilmFile, type Media} from '../schema.ts';
import type {FilmProps} from '../video/Film.tsx';
import {assetOf, FPS, type Asset} from '../video/input.ts';
import {CAPTIONS_LOG, LAYOUT_LOG, type FrameLayout} from '../video/layout.ts';
import {restsOf} from '../video/sound.ts';
import {channelOf} from '../video/template.ts';
import {runsOf, type CaptionPart, type Timeline} from '../video/timeline.ts';
import {checkFile, checkLayout, checkPlan} from './check.ts';
import {ff} from './ffmpeg.ts';
import {account, type Account} from './account.ts';
import {AppError, DATA, FULL, isFull, imageFile, KEPT, print, projectDir, readFilm, readProject, rename, safeName, SERVER_MODE, writeJson, writeText} from './files.ts';
import {isHeavyBusy} from './heavy.ts';
import {quietEnv} from './env.ts';
import {heavyPart, type Work} from './jobs.ts';
import {keepFilm} from './keep.ts';
import {mapsOf} from './map.ts';
import {canPlay} from './media.ts';
import {freeMemory} from './memory.ts';
import {renderFilm} from './render.ts';
import {writePublish} from './story.ts';
import {record} from './usage.ts';
import {mixFilm, offOf, soundFile, voiceLoudness} from './mix.ts';
import {lostSounds} from './sounds.ts';
import {chaptersIn, creditsOf, partsOf, piecesWith, timelineOf, viewOf, type View} from './view.ts';
import {voiceFile} from './voice.ts';

/** 영상 만들기. 지킬 것과 까닭은 docs/13 8장에 있다. 지문이 같은 구간은 건너뛰므로, 멈춘 뒤에 이어서 하거나 장면 하나만 고쳐도 그 구간만 다시 만든다 */

/** 검사에서 바꾸는 자리 */
export const limits = {
  /** 구간 하나의 길이(초)와, 끊을 곳을 찾는 한계 */
  part: 60, longest: 90,
  /** 구간을 시작할 때 있어야 하는 빈 메모리(바이트) */
  memory: 1.1 * 1024 ** 3, free: () => freeMemory(),
  /** 이만큼 진행이 없으면 멈춘 것으로 본다(초) */
  stall: 120,
  /** FILM_OFFLINE=1이면 숨은 화면이 바깥으로 나가지 못한다. 점검(check-server.ts)만 쓴다 */
  browser: process.env.FILM_OFFLINE === '1' ? ['--host-resolver-rules=MAP * ~NOTFOUND, EXCLUDE 127.0.0.1'] : [] as string[],
};
/** 그리는 방식이 바뀌면 올린다. 전에 만든 구간을 다시 쓰지 않는다 */
const DRAWING = 4;
const SIGNAL = 'https://www.remotion.pro/';

/* ───────── 시작 전 ───────── */

const gb = (bytes: number) => (Math.floor((bytes / 1024 ** 3) * 10) / 10).toFixed(1);
function assertMemory() {
  const free = limits.free();
  if (free < limits.memory) throw new AppError('not_ready', `빈 메모리가 부족합니다. 지금 ${gb(free)}GB, 필요한 양 ${gb(limits.memory)}GB`, SERVER_MODE ? '1분쯤 뒤에 다시 눌러 주세요. 계속되면 서버의 메모리 한도를 늘려 주세요.' : '쓰지 않는 프로그램을 닫고 다시 눌러 주세요.');
}
/** 근거가 없거나 확인하지 않은 문장. 대사를 고친 뒤에 생긴다 */
export function assertSure({left: {source, check, fix}}: View) {
  if (source + check + fix) throw new AppError('not_ready', `확인할 문장이 ${source + check + fix}개 있습니다`, source + fix ? '대본에서 근거를 적거나 문장을 고쳐 주세요.' : '근거와 맞는지 확인해 주세요.');
}
/** 만들 수 있는지 본다. 버튼을 누른 자리에서 바로 알린다 */
export function assertCanFilm(id: string) {
  const parts = partsOf(readProject(id)), view = viewOf(parts), left = view.board.filter((b) => b.why).length, empty = view.board.filter((b) => !b.searched && !parts.scenes.scenes.some((s) => s.id === b.id && s.pick)).length;
  assertSure(view);
  if (!view.confirmed || !view.dubbed) throw new AppError('not_ready', '더빙하지 않은 문장이 있습니다', '대본에서 전체 더빙을 먼저 눌러 주세요.');
  if (left + empty) throw new AppError('not_ready', `확인할 장면이 ${left + empty}개 남았습니다`, '장면을 모두 확인한 뒤 다시 눌러 주세요.');
  if (!view.watched) throw new AppError('not_ready', '전체 미리보기를 마치지 않았습니다', '전체 미리보기에서 미리보기 완료를 눌러 주세요.');
  // 소리를 말없이 빼고 만들지 않는다
  const lost = lostSounds(id, parts.edit, parts.sounds.sounds).length;
  if (lost) throw new AppError('not_ready', `넣은 소리 가운데 파일을 찾을 수 없는 것이 ${lost}개 있습니다`, '편집의 소리에서 빼거나 다시 넣어 주세요.');
  // 앞사람의 영상을 만드는 중이면 그 메모리가 곧 비므로 거절하지 않고 줄을 세운다. 차례가 오면 다시 본다
  if (!isHeavyBusy()) assertMemory();
  return {parts, view};
}

/* ───────── 구간 ───────── */

export type Part = {first: number; last: number};
/** 1분쯤마다 끊는다. 전환이 컷인 경계에서만 끊고, 그런 곳이 없으면 장면 가운데에서 끊는다. 가운데는 전환이 끝난 뒤다 */
export function partsOfFilm({scenes, frames}: Timeline): Part[] {
  const runs = runsOf(scenes), cuts = runs.filter((s) => !s.enter).map((s) => s.from), middles = runs.map((s) => s.from + Math.floor(s.frames / 2)), out: Part[] = [];
  for (let first = 0; first < frames;) {
    const from = first, aim = from + limits.part * FPS, inReach = (at: number) => at > from + (limits.part * FPS) / 2 && at <= from + limits.longest * FPS;
    const next = frames - from <= limits.longest * FPS ? frames : [cuts, middles].map((all) => all.filter(inReach).sort((a, b) => Math.abs(a - aim) - Math.abs(b - aim))[0]).find((at) => at !== undefined) ?? aim;
    out.push({first, last: next - 1});
    first = next;
  }
  return out;
}

/** 이 구간에 보이는 것 모두의 지문 */
function printPart({channel, orientation, timeline, assets, maps, logo, back}: FilmProps, {first, last}: Part, files: Map<string, string | null>) {
  const touches = (from: number, frames: number) => from <= last && from + frames > first;
  const runs = runsOf(timeline.scenes).filter((s) => touches(s.from, s.frames + s.tail)), said = timeline.scenes.filter((s) => touches(s.said.from, s.said.frames)), used = [...new Set(runs.flatMap((s) => [s.pick, s.insert?.media ?? null]))].filter((x) => x !== null);
  return print(DRAWING, channel, orientation, first, last, logo, back, runs, said.map((s) => [s.said, s.text, s.caption, s.look]), used.map((id) => [assets[id], maps[id], files.get(id)]));
}

/** 숨은 화면이 받아 갈 할 일과 결과를 쓸 파일. 이름은 매번 바뀌는 암호다 */
const rooms = new Map<string, {/** 이 구간의 주인. 남이 암호를 알아도 열지 못한다 */ who: Account; project: string; task: {props: FilmProps} & Part; file: number; /** 디스크가 가득 찼을 때 */ stop: () => void}>();
const roomOf = (key: string) => {
  const room = rooms.get(key);
  if (!room || room.who.id !== account().id) throw new AppError('not_found', '없는 주소입니다', '화면을 새로 고쳐 주세요.');
  return room;
};
/** 숨은 화면이 연 구간의 주인과 영상. 문(app.ts)이 이 사람의 이 영상만 열어 준다 */
export const ownerOf = (key: string): {who: Account; project: string} | null => rooms.get(key) ?? null;
export const taskOf = (key: string) => roomOf(key).task;
/** 머리 부분을 나중에 고쳐 쓰므로 적힌 위치에 쓴다 */
export function receivePart(key: string, at: number, bytes: Uint8Array) {
  const room = roomOf(key);
  try {
    fs.writeSync(room.file, bytes, 0, bytes.length, at);
  } catch (e) {
    if (isFull(e)) room.stop();
    throw e;
  }
}

/** 숨은 화면이 열 주소와, 서버 모드에서 문을 지날 암호 */
export type Door = {origin: string; pass?: string};
type Seen = {layout: FrameLayout[]; captions: CaptionPart[]};
/** 숨길 브라우저. 리눅스에서 Edge가 H.264로 압축하지 못하면 FILM_BROWSER=chrome으로 바꾼다 */
export const BROWSER = process.env.FILM_BROWSER || 'msedge';
/** 숨은 화면이 서버 모드의 문을 지나는 쿠키의 이름. 값은 켤 때마다 바뀌고 이 프로그램 안에서만 안다 */
export const PASS = 'inside';
/** 어느 구간을 그리는 화면인지 알리는 쿠키. 이것으로 누구의 일인지 정한다 */
export const ROOM = 'room';
/** 숨긴 Edge를 새로 켜서 한 구간을 소리 없이 뽑는다. 창마다 폴더가 따로라 앞 구간의 것이 메모리에 쌓이지 않는다 */
export async function drawPart({origin, pass}: Door, project: string, props: FilmProps, part: Part, out: string, stop: AbortSignal, onFrame: (frame: number) => void): Promise<Seen> {
  const key = randomBytes(24).toString('hex'), home = path.join(DATA, 'temp', `edge-${key.slice(0, 12)}`), seen: Seen = {layout: [], captions: []}, late = new AbortController(), signal = AbortSignal.any([stop, late.signal]);
  fs.mkdirSync(home, {recursive: true});
  rooms.set(key, {who: account(), project, task: {props, ...part}, file: fs.openSync(`${out}.part`, 'w'), stop: () => late.abort(FULL)});
  let watch = setTimeout(() => {}, 0);
  const alive = () => { clearTimeout(watch); watch = setTimeout(() => late.abort(new Error('진행이 없어 멈췄습니다')), limits.stall * 1000); };
  alive();
  let close = async () => {};
  try {
    const context = await chromium.launchPersistentContext(home, {channel: BROWSER, headless: true, args: limits.browser, env: quietEnv({TEMP: home, TMP: home, TMPDIR: home})});
    close = () => context.close();
    if (pass) await context.addCookies([[PASS, pass], [ROOM, key]].map(([name, value]) => ({name: name!, value: value!, url: origin, httpOnly: true, sameSite: 'Strict' as const})));
    signal.throwIfAborted();
    const page = context.pages()[0] ?? await context.newPage(), signals = new Set<unknown>();
    const stopped = new Promise<never>((_, fail) => { signal.addEventListener('abort', () => fail(signal.reason), {once: true}); page.once('crash', () => fail(new Error('숨은 화면이 멈췄습니다'))); page.once('close', () => fail(new Error('숨은 화면이 닫혔습니다'))); });
    stopped.catch(() => {});
    page.on('console', (m) => {
      const text = m.text();
      if (text.startsWith(LAYOUT_LOG)) seen.layout.push(JSON.parse(text.slice(LAYOUT_LOG.length)) as FrameLayout);
      else if (text.startsWith(CAPTIONS_LOG)) seen.captions = JSON.parse(text.slice(CAPTIONS_LOG.length)) as CaptionPart[];
      else if (m.type() === 'error') console.error(`숨은 화면: ${text.slice(0, 300)}`);
    });
    page.on('request', (r) => { if (r.url().startsWith(SIGNAL)) signals.add(r); });
    page.on('requestfinished', (r) => signals.delete(r));
    page.on('requestfailed', (r) => signals.delete(r));
    await page.exposeFunction('onFrame', (n: number) => { alive(); onFrame(n); });
    const work = async () => {
      await page.goto(`${origin}/render.html#${key}`);
      await page.evaluate('makePart()');
      alive();
      // Remotion의 사용 신호가 끝난 뒤에 닫는다
      for (let i = 0; i < 60 && (signals.size || i < 3); i++) await wait(200);
    };
    await Promise.race([work(), stopped]);
  } finally {
    clearTimeout(watch);
    fs.closeSync(rooms.get(key)!.file);
    rooms.delete(key);
    await close().catch(() => {});
    fs.rmSync(home, {recursive: true, force: true, maxRetries: 10, retryDelay: 200});
  }
  const inside = {layout: seen.layout.sort((a, b) => a.frame - b.frame), captions: seen.captions.filter((c) => c.from >= part.first && c.from <= part.last)};
  writeJson(`${out}.json`, inside);
  fs.renameSync(`${out}.part`, out);
  return inside;
}

/** 다시 압축하지 않고 붙이면서 소리를 한 번에 얹는다. 구간마다 소리를 넣으면 이음새에서 끊긴다 */
export async function join(files: string[], sound: string, out: string, signal?: AbortSignal) {
  const list = path.join(path.dirname(out), 'parts.txt'), part = out.replace(/\.mp4$/, '.part.mp4');
  writeText(list, files.map((f) => `file '${path.basename(f)}'\n`).join(''));
  await ff('ffmpeg', ['-y', '-v', 'error', '-f', 'concat', '-safe', '0', '-i', list, '-i', sound, '-map', '0:v', '-map', '1:a', '-c:v', 'copy', '-bsf:v', 'h264_metadata=colour_primaries=1:transfer_characteristics=1:matrix_coefficients=1',
    '-color_primaries', 'bt709', '-color_trc', 'bt709', '-colorspace', 'bt709', '-c:a', 'aac', '-b:a', '320k', '-movflags', '+faststart', part], {signal});
  fs.rmSync(list);
  fs.renameSync(part, out);
}

/* ───────── 처음부터 끝까지 ───────── */

const clock = (frame: number) => new Date((frame / FPS) * 1000).toISOString().slice(11, 23).replace('.', ',');
export const srtOf = (captions: CaptionPart[]) => captions.map((c, i) => `${i + 1}\n${clock(c.from)} --> ${clock(c.from + c.frames)}\n${c.lines.join('\n')}\n`).join('\n');

/** 영상, 자막, 기록을 잇따라 바꾼다. 기록을 먼저 치우므로 그 사이에 꺼져도 다른 영상이 "완성"으로 보이지 않는다 */
function replaceFilm(folder: string, made: string, srt: string, film: FilmFile) {
  const json = path.join(folder, 'film.json'), old = path.join(folder, 'old.json');
  if (fs.existsSync(json)) rename(json, old);
  try {
    rename(made, path.join(folder, 'film.mp4'));
  } catch (e) {
    if (fs.existsSync(old)) rename(old, json);
    throw e;
  }
  writeText(path.join(folder, 'film.srt'), srt);
  writeJson(json, film);
}

/** 서버가 켜진 주소를 알아야 숨은 화면을 열 수 있다 */
export const runFilm = (door: Door) => async (work: Work) => {
  const {project: id, signal} = work, count = await heavyPart(work, 'render', () => makeFilm(door, work));
  // 여기부터는 이 서버가 하는 일이 거의 없어 다음 사람에게 차례를 넘긴다
  if (!readProject(id).publish) {
    work.step('설명 작성', count, count);
    // 설명을 받지 못해도 영상은 다 만들었다. 완성 화면에서 다시 쓸 수 있다
    await writePublish(id, signal).catch((e: unknown) => { signal.throwIfAborted(); console.error(e); work.log('설명을 쓰지 못했습니다'); });
  }
  // 모으지 못해도 영상은 다 만들었다. 까닭은 완성 화면에 보이고 거기서 다시 모은다
  await keepFilm(id).catch((e: unknown) => { console.error(e); work.log('영상과 자료를 저장 폴더에 모으지 못했습니다'); });
};
/** 영상 파일을 다 만들고 장면의 수를 돌려준다 */
async function makeFilm(door: Door, work: Work): Promise<number> {
  const {project: id, signal} = work, started = Date.now(), {parts, view} = assertCanFilm(id), {project, script, media, research, edit: {look}} = parts, dir = projectDir(id), folder = path.join(dir, 'render'), at = (name: string) => path.join(folder, name);
  fs.mkdirSync(folder, {recursive: true});
  const {timeline} = timelineOf(parts, view), orientation = project.format === 'short' ? 'portrait' : 'landscape', channel = channelOf(look, orientation), count = view.board.length;
  const wrong = checkPlan({dir, script, research, media}, timeline).filter((p) => p.check !== '되풀이');
  if (wrong.length) throw new AppError('not_ready', `${wrong[0]!.where.replace(/장면 (\w+)/, (all, x: string) => { const n = timeline.scenes.findIndex((s) => s.id === x) + 1; return n ? `${n}번 장면` : all; })}: ${wrong[0]!.message}`, '표시한 곳을 고친 뒤 다시 눌러 주세요.');
  const used = new Set(timeline.scenes.flatMap((s) => [s.pick, s.insert?.media])), mine = media.media.filter((m) => used.has(m.id));
  const sceneOf = (id: string) => timeline.scenes.findIndex((s) => s.pick === id || s.insert?.media === id) + 1;
  for (const m of mine) if (m.kind === 'clip' && !(await canPlay(path.join(dir, 'assets', m.file!)))) throw new AppError('not_ready', `${sceneOf(m.id)}번 장면의 영상 클립을 재생할 수 없습니다`, '그 장면에서 다른 자료를 고르거나 파일을 다시 넣어 주세요.');
  const maps = mapsOf(mine);
  const logo = look.logo.kind === 'image' ? look.logo.file : null, back = look.caption.back.kind === 'image' ? look.caption.back.file : null;
  const propsOf = (link: (m: Media['media'][number]) => string, narration: FilmProps['narration'], image: (name: string | null) => string | null): FilmProps =>
    ({channel, orientation, timeline, assets: Object.fromEntries(mine.flatMap((m): [string, Asset][] => { const asset = assetOf(m, research.materials, link); return asset ? [[m.id, asset]] : []; })), maps, narration, logo: image(logo), back: image(back)});
  const step = (done: number) => work.step('장면 합성', done, count);

  step(0);
  const said = view.lines.map((l) => ({file: voiceFile(id, l.id), start: l.start, seconds: l.seconds, key: view.sounds[l.id]!})), hasSound = parts.edit.music.length + parts.edit.effects.length > 0;
  const pieces = hasSound ? piecesWith(parts, {lines: view.lines, timeline}, await voiceLoudness(said, signal)) : [];
  const {file: sound, music} = await mixFilm({lines: said, total: timeline.frames / FPS, folder, pieces, fileOf: (x) => soundFile(dir, parts.sounds.sounds, x), signal});
  signal.throwIfAborted();
  const props = propsOf((m) => `/api/media/${id}/asset/${m.id}`, [], (name) => name && `/api/media/${id}/image/${name}`), files = new Map(mine.map((m) => [m.id, m.sha256]));
  const plan = partsOfFilm(timeline).map((part) => { const from = printPart(props, part, files); return {...part, from, file: `${from}.mp4`}; });
  const seen: Seen = {layout: [], captions: []}, add = (s: Seen) => { seen.layout.push(...s.layout); seen.captions.push(...s.captions); };
  let why: string | null = null, /** 마지막으로 그린 프레임 */ reached = 0;
  for (const part of plan) {
    const file = at(part.file), done = (frame: number) => view.board.filter((b) => (b.start + b.seconds) * FPS <= frame + 1).length;
    if (fs.existsSync(file) && fs.existsSync(`${file}.json`)) { add(JSON.parse(fs.readFileSync(`${file}.json`, 'utf8')) as Seen); step(done(part.last)); continue; }
    for (let turn = 0; ; turn++) {
      // 앞 창이 닫히고 메모리가 돌아오는 데 몇 초 걸린다
      for (let i = 0; i < 20 && limits.free() < limits.memory; i++) await wait(1000, undefined, {signal});
      assertMemory();
      let last = -1;
      try {
        add(await drawPart(door, id, props, part, file, signal, (n) => { reached = part.first + n; const now = done(reached - 1); if (now !== last) step(last = now); }));
        break;
      } catch (e) {
        signal.throwIfAborted();
        if (isFull(e)) throw e;
        console.error(e);
        if (turn) { why = `${plan.indexOf(part) + 1}번째 구간: ${(e as Error).message.split('\n')[0]!.slice(0, 200)}`; break; }
      } finally {
        fs.rmSync(`${file}.part`, {force: true});
      }
    }
    if (why) break;
  }

  // 점검을 마칠 때까지 앞서 만든 영상은 그대로 둔다
  const out = at('new.mp4');
  try {
    if (why) {
      // 두 번 멈추면 예비 방식으로 처음부터 만든다
      work.log('숨은 브라우저로 만들지 못해 예비 방식으로 만듭니다');
      let last = -1;
      step(0);
      reached = 0;
      Object.assign(seen, await renderFilm((link) => propsOf((m) => link(path.join(dir, 'assets', m.file!)), [{src: link(sound), from: 0}], (name) => name && link(imageFile(name, dir))), out, (ratio) => { reached = Math.floor(ratio * timeline.frames); const now = Math.floor(ratio * count); if (now !== last) step(last = now); }, signal).catch((e: unknown) => {
        if (signal.aborted || isFull(e)) throw e;
        console.error(e);
        const n = Math.max(1, timeline.scenes.findLastIndex((s) => s.from <= reached) + 1);
        throw new AppError('broken', `${n}번 장면쯤에서 영상을 만들지 못했습니다`, '그 장면의 자료를 바꾸거나, 다른 프로그램을 닫고 다시 만들어 주세요.');
      }));
    } else {
      work.step('자막과 음성 맞추기', count, count);
      await join(plan.map((p) => at(p.file)), sound, out, signal);
    }
    signal.throwIfAborted();

    work.step('영상 점검', count, count);
    const {problems, measured} = await checkFile(out, orientation, timeline.frames, restsOf(view.lines)), took = (Date.now() - started) / 1000, seconds = timeline.frames / FPS;
    const film: FilmFile = {
      v: VERSION, from: view.film.from, seconds, frames: timeline.frames, size: fs.statSync(out).size, made: new Date().toISOString(), way: why ? 'backup' : 'web', why, took,
      problems: [...checkLayout(seen.layout, timeline, props.assets, channel, orientation), ...problems, ...offOf(music).map((m) => ({check: '음악 크기', where: parts.sounds.sounds.find((s) => s.id === m.sound)?.title ?? m.sound, message: `말보다 ${m.got.toFixed(1)} 낮습니다. 고른 값은 ${m.want}입니다`}))], measured: {...measured, ...(music.length && {music})},
      credits: creditsOf(parts, view), voice: voiceIn(null, parts.project.voice), chapters: chaptersIn(parts, view, null), parts: why ? [] : plan,
    };
    replaceFilm(folder, out, srtOf(seen.captions), film);
  } finally {
    for (const file of [out, out.replace('.mp4', '.part.mp4')]) fs.rmSync(file, {force: true});
  }
  record({project: id, tool: 'film', task: 'render', role: null, ok: true, count: 1, seconds: timeline.frames / FPS, took: (Date.now() - started) / 1000});
  // 지금 영상에 쓰지 않는 구간과 음성을 지운다
  const keep = new Set(['film.mp4', 'film.srt', 'film.json', KEPT, ...plan.flatMap((p) => [p.file, `${p.file}.json`])]);
  for (const name of fs.readdirSync(folder)) if (!keep.has(name)) fs.rmSync(at(name), {force: true});
  return count;
}

/* ───────── 다운로드 ───────── */

/** 받을 파일. 이름은 영상의 제목으로 한다 */
export function filmFile(id: string, what: 'mp4' | 'srt') {
  const file = path.join(projectDir(id), 'render', `film.${what}`);
  if (!readFilm(id) || !fs.existsSync(file)) throw new AppError('not_found', '만든 영상이 없습니다', '영상 만들기를 먼저 눌러 주세요.');
  return file;
}
export const fileTitle = (id: string) => safeName(readProject(id).title, 80) || '영상';
export const attachment = (id: string, end: string) => `attachment; filename*=UTF-8''${encodeURIComponent(`${fileTitle(id)}${end}`).replace(/['()*]/g, (c) => `%${c.charCodeAt(0).toString(16).toUpperCase()}`)}`;
