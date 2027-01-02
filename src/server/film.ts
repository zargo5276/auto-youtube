import fs from 'node:fs';
import path from 'node:path';
import {setTimeout as wait} from 'node:timers/promises';
import {chromium} from 'playwright-core';
import {z} from 'zod';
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
import {BY_VISITOR} from './account.ts';
import {AppError, DATA, FULL, isFull, imageFile, KEEP, KEPT, print, projectDir, readFilm, readProject, safeName, SERVER_MODE, writeJson, writeText} from './files.ts';
import {isHeavyBusy} from './heavy.ts';
import {quietEnv} from './env.ts';
import {heavyPart, isBusy, isClosing, type Work} from './jobs.ts';
import {keepFilm} from './keep.ts';
import {holdDisk} from './limits.ts';
import {mapsOf} from './map.ts';
import {markText} from './notice.ts';
import {canPlay} from './media.ts';
import {freeMemory} from './memory.ts';
import {isReading, restReader} from './reader.ts';
import {renderFilm} from './render.ts';
import {bring, SCRATCH, scratchOf} from './scratch.ts';
import {closeRoom, openRoom, sealPart, type Part, type Seen} from './rooms.ts';
import {keptSeen} from './seen.ts';
import {replaceFilm} from './swap.ts';
import {writePublish} from './story.ts';
import {record} from './usage.ts';
import {mixFilm, offOf, type Mixed, soundFile, voiceLoudness} from './mix.ts';
import {lostSounds} from './sounds.ts';
import {BITS, closeSeat, drawByVisitor, openSeat} from './visitor.ts';
import {chaptersIn, creditsOf, partsOf, piecesWith, timelineOf, viewOf, type View} from './view.ts';
import {voiceFile} from './voice.ts';

/** 영상 만들기. 지킬 것과 까닭은 docs/13 8장에 있다. 지문이 같은 구간은 건너뛰므로, 멈춘 뒤에 이어서 하거나 장면 하나만 고쳐도 그 구간만 다시 만든다 */

/** 검사에서 바꾸는 자리 */
export const limits = {
  /** 구간 하나의 길이(초)와, 끊을 곳을 찾는 한계 */
  part: 60, longest: 90,
  /** 구간을 시작할 때 있어야 하는 빈 메모리(바이트). 리눅스 상자에서는 모자라면 서버가 통째로 꺼진다. 재 보니 2GB에서는 3분 영상에서 꺼졌고, 4GB에서는 10분 영상에 2.1GB를 더 썼다 */
  memory: (SERVER_MODE && process.platform === 'linux' ? 2.2 : 1.1) * 1024 ** 3, free: () => freeMemory(),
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
  if (free < limits.memory) throw new AppError('not_ready', `빈 메모리가 부족합니다. 지금 ${gb(free)}GB, 필요한 양 ${gb(limits.memory)}GB`, SERVER_MODE ? '1분쯤 뒤에 다시 눌러 주세요. 계속되면 서버의 메모리를 4GB로 늘려 주세요.' : '쓰지 않는 프로그램을 닫고 다시 눌러 주세요.');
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
  // 접속한 브라우저가 그리면 서버는 소리를 섞고 붙이기만 해서 그만한 메모리가 들지 않는다
  // 쉬고 있는 음성 일꾼의 메모리도 그리기 전에 내린다
  if (!BY_VISITOR && !isHeavyBusy() && !isReading()) assertMemory();
  return {parts, view};
}

/* ───────── 구간 ───────── */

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

/** 숨은 화면이 열 주소와, 서버 모드에서 문을 지날 암호 */
export type Door = {origin: string; pass?: string; /** 파일의 정보에 적을 서비스의 이름 */ name?: string | null};
/** 숨길 브라우저. 리눅스에서 Edge가 H.264로 압축하지 못하면 FILM_BROWSER=chrome으로 바꾼다 */
export const BROWSER = process.env.FILM_BROWSER || 'msedge';
/** 숨은 화면이 서버 모드의 문을 지나는 쿠키의 이름. 값은 켤 때마다 바뀌고 이 프로그램 안에서만 안다 */
export const PASS = 'inside';
/** 어느 구간을 그리는 화면인지 알리는 쿠키. 이것으로 누구의 일인지 정한다 */
export const ROOM = 'room';
/** 숨긴 Edge를 새로 켜서 한 구간을 소리 없이 뽑는다. 창마다 폴더가 따로라 앞 구간의 것이 메모리에 쌓이지 않는다 */
export async function drawPart({origin, pass}: Door, project: string, props: FilmProps, part: Part, out: string, stop: AbortSignal, onFrame: (frame: number) => void): Promise<Seen> {
  const late = new AbortController(), key = openRoom({props, ...part}, project, `${out}.part`, () => late.abort(FULL)), home = path.join(DATA, 'temp', `edge-${key.slice(0, 12)}`), seen: Seen = {layout: [], captions: []}, signal = AbortSignal.any([stop, late.signal]);
  fs.mkdirSync(home, {recursive: true});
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
      // 서버의 기록에는 대본이 들어갈 수 있는 글을 빼고 오류의 이름만 적는다
      const text = m.text(), fault = SERVER_MODE ? /\b[A-Z]\w*Error\b/.exec(text)?.[0] ?? '오류' : text.slice(0, 300);
      if (text.startsWith(LAYOUT_LOG)) seen.layout.push(JSON.parse(text.slice(LAYOUT_LOG.length)) as FrameLayout);
      else if (text.startsWith(CAPTIONS_LOG)) seen.captions = JSON.parse(text.slice(CAPTIONS_LOG.length)) as CaptionPart[];
      else if (m.type() === 'error') console.error(`숨은 화면: ${fault}`);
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
    closeRoom(key);
    await close().catch(() => {});
    fs.rmSync(home, {recursive: true, force: true, maxRetries: 10, retryDelay: 200});
  }
  return sealPart(out, part, seen);
}

/** 다시 압축하지 않고 붙이면서 소리를 한 번에 얹는다. 구간마다 소리를 넣으면 이음새에서 끊긴다 */
export async function join(files: string[], sound: string, out: string, signal?: AbortSignal, mark?: string) {
  const list = path.join(path.dirname(out), 'parts.txt'), part = out.replace(/\.mp4$/, '.part.mp4');
  writeText(list, files.map((f) => `file '${path.basename(f)}'\n`).join(''));
  await ff('ffmpeg', ['-y', '-v', 'error', '-f', 'concat', '-safe', '0', '-i', list, '-i', sound, '-map', '0:v', '-map', '1:a', '-c:v', 'copy', '-bsf:v', 'h264_metadata=colour_primaries=1:transfer_characteristics=1:matrix_coefficients=1',
    '-color_primaries', 'bt709', '-color_trc', 'bt709', '-colorspace', 'bt709', '-c:a', 'aac', '-b:a', '320k', ...tagsOf(mark), '-movflags', '+faststart', part], {signal});
  fs.rmSync(list);
  fs.renameSync(part, out);
}
/** 파일의 정보에 담는 AI 표시. 재생기와 업로드하는 곳마다 읽는 칸이 달라 둘에 같은 글을 적는다 */
const tagsOf = (mark?: string) => (mark ? ['-metadata', `comment=${mark}`, '-metadata', `description=${mark}`] : []);
/** 예비 방식이 만든 파일에 같은 표시를 넣는다. 그림과 소리는 다시 압축하지 않는다 */
export async function markFile(file: string, mark: string, signal?: AbortSignal) {
  const part = file.replace(/\.mp4$/, '.part.mp4');
  await ff('ffmpeg', ['-y', '-v', 'error', '-i', file, '-map', '0', '-c', 'copy', ...tagsOf(mark), '-movflags', '+faststart', part], {signal});
  fs.renameSync(part, file);
}

/* ───────── 처음부터 끝까지 ───────── */

const clock = (frame: number) => new Date((frame / FPS) * 1000).toISOString().slice(11, 23).replace('.', ',');
export const srtOf = (captions: CaptionPart[]) => captions.map((c, i) => `${i + 1}\n${clock(c.from)} --> ${clock(c.from + c.frames)}\n${c.lines.join('\n')}\n`).join('\n');

/** 서버가 켜진 주소를 알아야 숨은 화면을 열 수 있다 */
export const runFilm = (door: Door) => async (work: Work) => {
  const {project: id, signal} = work, count = BY_VISITOR ? await makeByVisitor(door, work) : await heavyPart(work, 'render', () => makeFilm(door, work, {heavy: (run) => run(), hold: () => {}}));
  // 여기부터는 이 서버가 하는 일이 거의 없어 다음 사람에게 차례를 넘긴다
  if (!readProject(id).publish) {
    work.step('설명 작성', count, count);
    // 설명을 받지 못해도 영상은 다 만들었다. 완성 화면에서 다시 쓸 수 있다
    await writePublish(id, signal).catch((e: unknown) => { signal.throwIfAborted(); console.error(e); work.log('설명을 쓰지 못했습니다'); });
  }
  // 모으지 못해도 영상은 다 만들었다. 까닭은 완성 화면에 보이고 거기서 다시 모은다
  await keepFilm(id).catch((e: unknown) => { console.error(e); work.log('영상과 자료를 저장 폴더에 모으지 못했습니다'); });
};
/** 영상을 만드는 동안의 도움. heavy는 서버가 무겁게 일하는 곳을 감싸고, hold는 앞으로 쓸 디스크를 잡아 둔다 */
type Help = {heavy: <T>(run: () => Promise<T>, spend: boolean) => Promise<T>; hold: (left: number, final: number) => void};
/** 접속한 브라우저가 그리는 동안에는 줄에 서지 않아 다른 사람을 막지 않는다. 소리 섞기와 구간 붙이기만 줄에 선다 */
async function makeByVisitor(door: Door, work: Work) {
  const room: {set?: (left: number, final: number) => void} = {};
  openSeat(work.project);
  /** 횟수를 세지 않고 서버가 무거운 일을 했다 */
  let free = false;
  try {
    return await makeFilm(door, work, {heavy: (run, spend) => heavyPart(work, 'render', () => { free ||= !spend; return run(); }, spend), hold: (left, final) => { if (room.set) room.set(left, final); else room.set = holdDisk(left, final, isBusy); }});
  } catch (e) {
    // 쉬는 것과 서버가 꺼지는 것은 이용자가 그만둔 것이 아니라 세지 않는다
    if (free && !isClosing() && !(e instanceof AppError && e.code === 'resting')) countStop(work.project);
    throw e;
  } finally { closeSeat(work.project); room.set?.(0, 0); }
}
/** 소리를 섞거나 붙이는 도중에 그만둔 것을 횟수를 세지 않고 다시 해 주는 수. 그다음에는 하루 횟수를 한 번 세고 처음부터 다시 센다. 그리는 동안 중지하거나 창을 닫은 것은 서버의 일이 거의 없어 세지 않는다 */
const AGAIN = 5;
/** 멈췄다 이어서 할 때 쓴다. from은 하루 횟수를 이미 센 영상의 지문이고, music은 소리를 다 섞었으면 그 결과, stops는 무거운 일의 도중에 그만둔 수다 */
const Begun = z.object({from: z.string(), music: z.array(z.object({sound: z.string(), want: z.number(), got: z.number()})).nullable(), stops: z.int().min(0)}), BEGUN = 'begun.json', NARRATION = 'narration.wav';
const begunFile = (id: string) => path.join(projectDir(id), 'render', BEGUN);
function readBegun(id: string) { try { return Begun.parse(JSON.parse(fs.readFileSync(begunFile(id), 'utf8'))); } catch { return null; } }
const begun = (id: string, from: string) => { const x = readBegun(id); return x?.from === from ? x : null; };
function countStop(id: string) { const x = readBegun(id); if (x) writeJson(begunFile(id), {...x, stops: x.stops + 1}); }
/** 이어서 만드는 것이라 하루 횟수를 다시 세지 않는가 */
export const isCounted = (id: string) => BY_VISITOR && (begun(id, viewOf(partsOf(readProject(id))).film.from)?.stops ?? AGAIN) < AGAIN;
/** 영상 파일을 다 만들고 장면의 수를 돌려준다 */
async function makeFilm(door: Door, work: Work, {heavy, hold}: Help): Promise<number> {
  const {project: id, signal} = work, started = Date.now(), {parts, view} = assertCanFilm(id), {project, script, media, research, edit: {look}} = parts, dir = projectDir(id), /** 완성본이 남는 곳 */ home = path.join(dir, 'render'), /** 만드는 동안의 파일을 두는 곳. 임시 디스크를 쓰지 않으면 같은 곳이다 */ folder = scratchOf(id) ?? home, at = (name: string) => path.join(folder, name);
  for (const d of [home, folder]) fs.mkdirSync(d, {recursive: true});
  // 지난번에 옮기다 끊긴 것
  fs.rmSync(path.join(home, 'new.mp4.part'), {force: true});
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
  const mix = async () => mixFilm({lines: said, total: timeline.frames / FPS, folder, pieces: hasSound ? piecesWith(parts, {lines: view.lines, timeline}, await voiceLoudness(said, signal)) : [], fileOf: (x) => soundFile(dir, parts.sounds.sounds, x), signal});
  const props = propsOf((m) => `/api/media/${id}/asset/${m.id}`, [], (name) => name && `/api/media/${id}/image/${name}`), files = new Map(mine.map((m) => [m.id, m.sha256]));
  const plan = partsOfFilm(timeline).map((part) => { const from = printPart(props, part, files); return {...part, from, file: `${from}.mp4`}; });
  const bytesOf = (frames: number) => Math.ceil((frames / FPS) * (BITS / 8)), isMade = ({file}: {file: string}) => fs.existsSync(at(file)) && fs.existsSync(at(`${file}.json`));
  /** 남은 구간, 완성본, 모아 두는 폴더에 쓸 크기 */
  const needed = () => plan.reduce((n, p) => n + (isMade(p) ? 0 : bytesOf(p.last - p.first + 1)), 2 * bytesOf(timeline.frames)), final = bytesOf(timeline.frames);
  work.size?.(plan.reduce((n, p) => n + (isMade(p) ? 0 : p.last - p.first + 1), 0) / FPS);
  const from = view.film.from, was = BY_VISITOR ? begun(id, from) : null;
  const sweep = (keep: Set<string>) => { for (const d of new Set([home, folder])) for (const name of fs.readdirSync(d)) if (!keep.has(name) && !(d === folder && name === KEEP)) fs.rmSync(path.join(d, name), {recursive: true, force: true}); };
  /** 하루 횟수를 아직 세지 않았다. 처음으로 무거운 일을 할 때 한 번 센다 */
  let owed = was === null || was.stops >= AGAIN;
  const note = (music: Mixed['music'] | null) => { if (BY_VISITOR) writeJson(path.join(home, BEGUN), {from, music, stops: owed ? 0 : was?.stops ?? 0}); };
  // 더빙에 쓴 음성 모델이 올라 있으면 수백 MB를 쥐고 있다. 줄에서 기다리는 사이에 앞사람이 올리기도 하므로 차례가 온 뒤에 내린다
  const turn = <T>(run: () => Promise<T>) => heavy(async () => { await restReader(); return run(); }, owed);
  if (BY_VISITOR) {
    // 고치기 전의 구간을 쌓아 두지 않는다
    const keep = new Set(['film.mp4', 'film.srt', 'film.json', KEPT, ...(was ? [BEGUN, NARRATION] : []), ...plan.flatMap((p) => [p.file, `${p.file}.json`])]);
    sweep(keep);
  }
  hold(needed(), final);
  const {file: sound, music} = was?.music && fs.existsSync(at(NARRATION)) ? {file: at(NARRATION), music: was.music} : await turn(async () => { note(null); const made = await mix(); note(made.music); owed = false; return made; });
  signal.throwIfAborted();
  const seen: Seen = {layout: [], captions: []}, add = (s: Seen) => { seen.layout.push(...s.layout); seen.captions.push(...s.captions); };
  let why: string | null = null, /** 마지막으로 그린 프레임 */ reached = 0;
  for (const part of plan) {
    const file = at(part.file), done = (frame: number) => view.board.filter((b) => (b.start + b.seconds) * FPS <= frame + 1).length;
    hold(needed(), final);
    const kept = !isMade(part) ? null : BY_VISITOR ? keptSeen(`${file}.json`, props, part) : JSON.parse(fs.readFileSync(`${file}.json`, 'utf8')) as Seen;
    if (kept) { add(kept); step(done(part.last)); continue; }
    for (let turn = 0; ; turn++) {
      // 앞 창이 닫히고 메모리가 돌아오는 데 몇 초 걸린다
      if (!BY_VISITOR) { await restReader(); for (let i = 0; i < 20 && limits.free() < limits.memory; i++) await wait(1000, undefined, {signal}); assertMemory(); }
      let last = -1;
      try {
        const onFrame = (n: number) => { reached = part.first + n; const now = done(reached - 1); if (now !== last) step(last = now); };
        add(await (BY_VISITOR ? drawByVisitor(id, props, part, file, signal, onFrame) : drawPart(door, id, props, part, file, signal, onFrame)));
        break;
      } catch (e) {
        signal.throwIfAborted();
        if (isFull(e) || (BY_VISITOR && e instanceof AppError)) throw e;
        console.error(e);
        if (turn) { why = `${plan.indexOf(part) + 1}번째 구간: ${(e as Error).message.split('\n')[0]!.slice(0, 200)}`; break; }
      } finally {
        fs.rmSync(`${file}.part`, {force: true});
      }
    }
    if (why) break;
  }

  const stuck = (next: string) => new AppError('broken', `${Math.max(1, timeline.scenes.findLastIndex((s) => s.from <= reached) + 1)}번 장면쯤에서 영상을 만들지 못했습니다`, next);
  // 서버에는 그릴 브라우저가 없어 예비 방식으로 넘어가지 않는다
  if (why && BY_VISITOR) throw stuck('다른 프로그램을 닫고 이어서 만들어 주세요. 또 멈추면 다른 PC의 Chrome이나 Edge로 열거나, 그 장면의 자료를 바꿔 주세요.');

  // 점검을 마칠 때까지 앞서 만든 영상은 그대로 둔다
  const out = at('new.mp4'), credits = creditsOf(parts, view), mark = markText(credits, media.media, project.voice, door.name);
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
        throw stuck('그 장면의 자료를 바꾸거나, 다른 프로그램을 닫고 다시 만들어 주세요.');
      }));
      await markFile(out, mark, signal);
    } else {
      work.step('자막과 음성 맞추기', count, count);
      await turn(() => { if (owed) note(music); owed = false; return join(plan.map((p) => at(p.file)), sound, out, signal, mark); });
    }
    signal.throwIfAborted();

    work.step('영상 점검', count, count);
    const {problems, measured} = await turn(() => checkFile(out, orientation, timeline.frames, restsOf(view.lines))), took = (Date.now() - started) / 1000, seconds = timeline.frames / FPS;
    const film: FilmFile = {
      v: VERSION, from: view.film.from, seconds, frames: timeline.frames, size: fs.statSync(out).size, made: new Date().toISOString(), way: why ? 'backup' : 'web', why, took,
      problems: [...checkLayout(seen.layout, timeline, props.assets, channel, orientation), ...problems, ...offOf(music).map((m) => ({check: '음악 크기', where: parts.sounds.sounds.find((s) => s.id === m.sound)?.title ?? m.sound, message: `말보다 ${m.got.toFixed(1)} 낮습니다. 고른 값은 ${m.want}입니다`}))], measured: {...measured, ...(music.length && {music})},
      credits, marked: true, voice: voiceIn(null, parts.project.voice), chapters: chaptersIn(parts, view, null), parts: why ? [] : plan,
    };
    replaceFilm(home, SCRATCH ? await bring(out, path.join(home, 'new.mp4'), signal) : out, srtOf(seen.captions), film);
  } finally {
    for (const file of [out, out.replace('.mp4', '.part.mp4'), path.join(home, 'new.mp4.part')]) fs.rmSync(file, {force: true});
  }
  record({project: id, tool: 'film', task: 'render', role: null, ok: true, count: 1, seconds: timeline.frames / FPS, took: (Date.now() - started) / 1000});
  // 지금 영상에 쓰지 않는 구간과 음성을 지운다
  const keep = new Set(['film.mp4', 'film.srt', 'film.json', KEPT, ...plan.flatMap((p) => [p.file, `${p.file}.json`])]);
  sweep(keep);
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
