import {createHash, randomBytes} from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import {Readable, Transform} from 'node:stream';
import {pipeline} from 'node:stream/promises';
import type {ReadableStream} from 'node:stream/web';
import {madeName} from '../order.ts';
import type {AiMade, Media} from '../schema.ts';
import {download} from './connect/download.ts';
import type {Found} from './connect/found.ts';
import {clipsOfNasa} from './connect/nasa.ts';
import {COLORS, ff, TooSlow} from './ffmpeg.ts';
import {AppError, editPart, isFull, projectDir, readPart, readProject, SERVER_MODE, sha256} from './files.ts';
import {heavyGuard, inHeavy} from './heavy.ts';
import {assertTurns, spendTurn} from './limits.ts';
import {freeMemory} from './memory.ts';
import {restReader} from './reader.ts';

/** 자료 표(media.json)와 그림 파일 */

export type Item = Media['media'][number];
export type Kind = 'jpg' | 'png' | 'mp4' | 'webm';

/** 이름이나 보낸 쪽의 말이 아니라 파일의 앞부분으로 종류를 정한다. SVG와 HTML은 여기에 없어 거절된다 */
export function kindOf(head: Buffer): Kind | null {
  if (head.subarray(0, 3).equals(Buffer.from([0xff, 0xd8, 0xff]))) return 'jpg';
  if (head.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]))) return 'png';
  if (head.subarray(4, 8).toString('latin1') === 'ftyp') return /^(heic|heix|mif1|avif)/.test(head.subarray(8, 12).toString('latin1')) ? null : 'mp4';
  if (head.subarray(0, 4).equals(Buffer.from([0x1a, 0x45, 0xdf, 0xa3]))) return 'webm';
  return null;
}

export const nextId = (letter: string, used: {id: string}[]) => {
  let n = used.reduce((max, {id}) => Math.max(max, Number(new RegExp(`^${letter}(\\d+)$`).exec(id)?.[1] ?? 0)), 0);
  return () => `${letter}${++n}`;
};

/** 찾은 것을 표에 더하고 작은 그림을 받는다. 이미 있는 것은 다시 받지 않는다. 표에 있는 번호를 모두 돌려준다 */
export async function addFound(project: string, found: Found[], signal: AbortSignal): Promise<string[]> {
  const same = (m: Item, f: Found) => m.source === f.source && m.source_id === f.source_id, ids: string[] = [];
  const queue = found.filter((f, i) => found.findIndex((g) => g.source === f.source && g.source_id === f.source_id) === i);
  const worker = async () => {
    for (let f = queue.shift(); f; f = queue.shift()) {
      const {thumb_url, ...about} = f, old = readPart(project, 'media').media.find((m) => same(m, about as Found));
      if (old) { ids.push(old.id); continue; }
      const thumb = await saveThumb(project, thumb_url, signal);
      if (!thumb) continue; // 그림을 볼 수 없으면 고를 수도 없다
      editPart(project, 'media', ({media}) => {
        const id = nextId('m', media)();
        ids.push(id);
        return {media: [...media, {...about, id, thumb, file: null, sha256: null, received: null, relation: null, relation_reason: null, keep: false, allowed: false, drawn: null, ai: null}]};
      });
    }
  };
  await Promise.all(Array.from({length: 4}, worker));
  return ids;
}

/** 없어진 추천 주제의 작은 그림을 지운다. 다른 추천이나 자료가 같은 그림을 쓰면 둔다 */
export function dropThumbs(project: string, names: (string | null)[]) {
  const dir = path.join(projectDir(project), 'thumbs'), used = new Set([...readProject(project).ideas, ...readPart(project, 'media').media].map((x) => x.thumb));
  for (const name of names) if (name && !used.has(name)) for (const file of [name, `view-${path.parse(name).name}.jpg`]) fs.rmSync(path.join(dir, file), {force: true});
}
/* ───────── 먼저 보일 그림 ───────── */

/** 만드는 중인 것. 같은 그림을 두 번 만들지 않고, 함께 부르면 하나씩 만든다 */
const lights = new Map<string, Promise<string | null>>();
let lightTurn: Promise<unknown> = Promise.resolve();
/**
 * 큰 자리에 원본보다 먼저 보일 가로세로 960 이하의 그림. 원본은 1MB쯤이라 느린 인터넷에서 몇 초 동안 빈 자리가 보인다. 처음 볼 때 한 번 만들어 thumbs에 두고, 원본이 바뀌면 다시 만든다.
 * 영상에는 쓰지 않는다. 만들지 못하면 null이고, 부르는 쪽이 작은 그림을 쓴다
 */
export function lightOf(project: string, source: string, name: string): Promise<string | null> {
  const out = path.join(projectDir(project), 'thumbs', `view-${name}.jpg`), made = fs.statSync(out, {throwIfNoEntry: false}), from = fs.statSync(source, {throwIfNoEntry: false});
  if (!from) return Promise.resolve(null);
  if (made && made.mtimeMs >= from.mtimeMs) return Promise.resolve(out);
  const going = lights.get(out);
  if (going) return going;
  const part = out.replace(/\.jpg$/, '.part.jpg');
  const work = lightTurn.then(async () => {
    try {
      await ff('ffmpeg', ['-y', '-v', 'error', '-threads', '1', '-i', source, '-frames:v', '1', '-vf', "scale=w='min(960,iw)':h='min(960,ih)':force_original_aspect_ratio=decrease:force_divisible_by=2", '-q:v', '5', part], {seconds: limits.probe});
      fs.renameSync(part, out);
      return out;
    } catch (e) { console.error(e); fs.rmSync(part, {force: true}); return null; }
  }).finally(() => lights.delete(out));
  lightTurn = work;
  lights.set(out, work);
  return work;
}

/** 작은 그림을 받아 thumbs에 둔다. 받지 못하면 null */
export async function saveThumb(project: string, url: string, signal?: AbortSignal) {
  try {
    const {status, bytes} = await download(url, {bytes: 3 * 1024 * 1024, seconds: 20, signal}), kind = kindOf(bytes);
    if (status !== 200 || (kind !== 'jpg' && kind !== 'png')) return null;
    const name = `${sha256(bytes).slice(0, 16)}.${kind}`, dir = path.join(projectDir(project), 'thumbs');
    fs.mkdirSync(dir, {recursive: true});
    fs.writeFileSync(path.join(dir, name), bytes);
    return name;
  } catch (e) {
    signal?.throwIfAborted();
    if (!(e instanceof AppError)) throw e;
    return null;
  }
}

const PHOTO_MB = 40, CLIP_MB = 80;
/** 고른 자료의 원본을 받는다. 받지 못하면 null이다. 영상 클립은 후보로 보일 때 미리 받는다 */
export async function receive(project: string, id: string, signal: AbortSignal, /** 이용자가 눌러 바로 받는 것이다. 이 사람의 무거운 일이 이미 있으면 거절한다 */ once = false): Promise<Item | null> {
  const m = readPart(project, 'media').media.find((x) => x.id === id);
  if (!m || m.file || m.drawn) return m ?? null;
  const clip = m.kind === 'clip';
  try {
    const urls = m.source === 'nasa' && clip ? await clipsOfNasa(m.source_id!, signal) : m.file_url ? [m.file_url] : [];
    for (const url of urls) {
      // 너무 큰 것은 받지 않고 다음 크기로 넘어간다
      const got = await download(url, {bytes: (clip ? CLIP_MB : PHOTO_MB) * 1024 * 1024, seconds: 120, signal}).catch((e: unknown) => { if (e instanceof AppError) return null; throw e; });
      const kind = got?.status === 200 ? kindOf(got.bytes) : null;
      if (!got || !kind || clip !== (kind === 'mp4' || kind === 'webm')) continue;
      // 받는 사이에 폴더를 직접 옮겼으면 되살리지 않고 여기서 멈춘다
      const dir = path.join(projectDir(project), 'assets'), part = path.join(dir, `${randomBytes(8).toString('hex')}.part.${kind}`);
      fs.mkdirSync(dir, {recursive: true});
      let kept: Awaited<ReturnType<typeof settle>> & {name: string; sha: string};
      try {
        fs.writeFileSync(part, got.bytes);
        const settled = await settle(project, part, kind, {signal, once}), sha = await hashOf(settled.file), name = `${sha.slice(0, 16)}.${settled.kind}`;
        fs.renameSync(settled.file, path.join(dir, name));
        kept = {...settled, name, sha};
      } finally {
        fs.rmSync(part, {force: true});
      }
      const {name, sha, width, height, seconds} = kept;
      editPart(project, 'media', ({media}) => ({media: media.map((x) => (x.id === id ? {...x, file: name, sha256: sha, received: new Date().toISOString().slice(0, 10), width, height, seconds: clip ? seconds : null} : x))}));
      return readPart(project, 'media').media.find((x) => x.id === id) ?? null;
    }
  } catch (e) {
    signal.throwIfAborted();
    if (isFull(e) || (once && e instanceof AppError && ['busy', 'limit', 'not_ready'].includes(e.code))) throw e;
    if (!(e instanceof AppError)) console.error(`자료를 받지 못했습니다: ${(e as Error).name}`);
  }
  return null;
}
/** 자료처에서 다시 받을 수 있는 것. 이용자가 넣은 것, AI로 만든 것, 직접 그린 것은 파일을 지우면 되찾지 못한다 */
const again = (m: Item) => m.source !== 'mine' && m.source !== 'made' && m.ai === null && (m.file_url !== null || (m.source === 'nasa' && m.kind === 'clip' && m.source_id !== null));
/** 보려고 받았지만 쓰지 않는 자료의 파일을 지운다. 다시 고르면 다시 받는다. 다시 받을 수 없는 것은 넘겨받아도 지우지 않는다 */
export function dropUnused(project: string, ids: string[]) {
  const used = new Set(readPart(project, 'scenes').scenes.flatMap((s) => [s.pick, s.insert?.media]));
  // 바꾸기 전에 비교하는 자료와 되돌리면 다시 쓸 자료도 쓰는 것이다
  const {scenes: drafts, undo} = readPart(project, 'trials');
  for (const s of [...drafts.map((d) => d.draft), ...undo.map((u) => u.before)]) used.add(s.pick);
  const gone = readPart(project, 'media').media.filter((m) => ids.includes(m.id) && !used.has(m.id) && m.file && again(m));
  const {media} = editPart(project, 'media', (old) => ({media: old.media.map((m) => (gone.some((g) => g.id === m.id) ? {...m, file: null, sha256: null, received: null} : m))}));
  for (const {file} of gone) if (!media.some((m) => m.file === file)) fs.rmSync(path.join(projectDir(project), 'assets', file!), {force: true});
}

/* ───────── 내 파일 ───────── */

const BIGGEST = 500 * 1024 * 1024;
const notOurs = () => new AppError('bad_file', '사용할 수 없는 파일입니다', 'JPG, PNG 사진이나 MP4, MOV, WebM 영상 클립을 넣어 주세요.');

/** 이용자가 고른 파일. 메모리에 통째로 올리지 않고 받는 대로 쓴다 */
export async function addFile(project: string, body: ReadableStream<Uint8Array>, about: {title: string; allowed: boolean; credit: string; ai?: Made}, signal?: AbortSignal) {
  const dir = path.join(projectDir(project), 'assets'), part = path.join(dir, `${randomBytes(8).toString('hex')}.part`);
  fs.mkdirSync(dir, {recursive: true});
  try {
    let size = 0, head: Buffer | null = Buffer.alloc(0);
    const free = heavyGuard();
    // 앞부분만 보고 받을 수 없는 것을 먼저 거절한다. 영상은 형식을 바꿔야 할 수 있어 이 사람의 무거운 일이 있으면 받지 않는다
    const peek = async (chunk: Buffer) => {
      if (!head || (head = Buffer.concat([head, chunk.subarray(0, 16)])).length < 12) return;
      const kind = kindOf(head);
      head = null;
      if (!kind) throw notOurs();
      if (kind === 'mp4' || kind === 'webm') await free();
    };
    const limit = new Transform({transform(chunk: Buffer, _, next) {
      size += chunk.length;
      peek(chunk).then(() => next(size > BIGGEST ? new AppError('bad_file', '파일이 너무 큽니다', '500MB보다 작은 파일을 넣어 주세요.') : null, chunk), next);
    }});
    await pipeline(Readable.fromWeb(body), limit, fs.createWriteStream(part), {signal});
    return await keepFile(project, part, {...about, page_url: null}, {signal, once: true});
  } catch (e) {
    if (signal?.aborted) throw new AppError('changed', '파일 추가를 취소했습니다', '받은 파일은 지웠습니다.');
    throw e;
  } finally {
    fs.rmSync(part, {force: true});
  }
}

/** 이용자가 붙여넣은 그림 주소. 이용 조건을 모르므로 물어볼 것으로 둔다 */
export async function addFromUrl(project: string, url: string) {
  const {status, bytes} = await download(url, {bytes: 20 * 1024 * 1024, seconds: 30});
  if (status !== 200) throw new AppError('broken', '주소를 열지 못했습니다', '주소를 확인해 주세요.');
  if (!['jpg', 'png'].includes(kindOf(bytes) ?? '')) throw new AppError('bad_file', '사진 파일의 주소가 아닙니다', '사진에서 마우스 오른쪽 버튼을 눌러 이미지 주소를 복사하거나, 파일로 추가해 주세요.');
  const dir = path.join(projectDir(project), 'assets'), part = path.join(dir, `${randomBytes(8).toString('hex')}.part`);
  fs.mkdirSync(dir, {recursive: true});
  try {
    fs.writeFileSync(part, bytes);
    return await keepFile(project, part, {title: new URL(url).hostname, allowed: false, credit: '', page_url: url});
  } finally {
    fs.rmSync(part, {force: true});
  }
}

/** 검사에서 바꾸는 자리. 올린 파일을 살펴보는 시간, 영상을 바꾸는 시간, 소리를 푸는 시간, 영상을 재는 시간의 한계(초). 가장 큰 파일을 느린 서버에서 다뤄도 넘지 않게 넉넉히 둔다 */
export const limits = {probe: 120, convert: 3600, sound: 600, watch: 3600};
/** signal이 끊기면 바꾸던 것도 멈춘다. once면 이 사람의 무거운 일이 이미 있을 때 기다리지 않고 거절한다 */
type Care = {signal?: AbortSignal; once?: boolean};
type Made = (kind: 'image' | 'clip') => AiMade;
type About = {title: string; allowed: boolean; credit: string; page_url: string | null; /** AI로 만든 것이면 그 기록 */ ai?: Made};
/** AI로 만든 것은 이용 조건 대신 만든 방법을 적는다 */
const madeBy = (kind: Item['kind'], ai: Made) => { const made = ai(kind === 'clip' ? 'clip' : 'image'), name = madeName(kind); return {ai: made, title: name, use: 'ok' as const, allowed: true, license: name, credit: `${name}, ${made.tool}`}; };
export async function keepFile(project: string, part: string, about: About, how: Care = {}): Promise<Item> {
  const head = Buffer.alloc(16), file = fs.openSync(part, 'r');
  fs.readSync(file, head, 0, 16, 0);
  fs.closeSync(file);
  const kind = kindOf(head);
  if (!kind) throw notOurs();
  // Remotion에 든 ffmpeg는 파일의 확장자를 보고 여는 것이 있다
  const probed = `${part}.${kind}`;
  fs.renameSync(part, probed);
  try {
    return await register(project, probed, kind, about, how);
  } finally {
    fs.rmSync(probed, {force: true});
  }
}

/** 그림이나 영상 클립의 크기와 길이. 열 수 없는 파일이면 오류다 */
export async function measure(file: string, signal?: AbortSignal) {
  const {stdout} = await ff('ffprobe', ['-v', 'error', '-select_streams', 'v:0', '-show_entries', 'stream=width,height:format=duration', '-of', 'json', file], {signal, seconds: limits.probe});
  const probe = JSON.parse(stdout) as {streams?: {width?: number; height?: number}[]; format?: {duration?: string}}, size = probe.streams?.[0];
  if (!size?.width || !size.height) throw notOurs();
  return {width: size.width, height: size.height, seconds: Number(probe.format?.duration) || null};
}

/** 브라우저와 예비 방식이 모두 재생하는 것. HEVC는 PC에 따라 다르고, ProRes와 10비트는 열리지 않는다 */
const PLAYS = ['h264', 'vp8', 'vp9', 'av1'];
type Looked = {streams?: {codec_name?: string; pix_fmt?: string; width?: number; height?: number; side_data_list?: {rotation?: number}[]}[]; frames?: {side_data_list?: {side_data_type?: string}[]}[]};
/** 색의 모양마다 한 장이 차지하는 크기. 모르는 것은 가장 크게 본다 */
export const frameBytes = (w: number, h: number, pix: string) => w * h * (/420|nv12|p010/.test(pix) ? 1.5 : /422/.test(pix) ? 2 : /gray/.test(pix) ? 1 : 4) * (/^(yuvj?4[0-4]\d|nv12|gray|gbr|rgb24|bgr24)p?$/.test(pix) ? 1 : 2);
async function look(file: string, signal?: AbortSignal) {
  const {stdout} = await ff('ffprobe', ['-v', 'error', '-select_streams', 'v:0', '-read_intervals', '%+#1', '-show_frames', '-show_entries', 'stream=codec_name,pix_fmt,width,height:stream_side_data=rotation:frame=width:frame_side_data=side_data_type', '-of', 'json', file], {signal, seconds: limits.probe});
  const {streams, frames} = JSON.parse(stdout) as Looked, s = streams?.[0];
  return {/** 화면 한 장을 풀었을 때의 크기(바이트) */ frame: frameBytes(s?.width ?? 0, s?.height ?? 0, s?.pix_fmt ?? ''), plays: PLAYS.includes(s?.codec_name ?? '') && COLORS.includes(s?.pix_fmt ?? ''), turned: Boolean(s?.side_data_list?.some((d) => d.rotation) || frames?.[0]?.side_data_list?.some((d) => d.side_data_type?.includes('displaymatrix')))};
}
/** 만들기 전에 다시 본다. 이 확인이 없던 때에 넣은 파일이 있을 수 있다 */
export const canPlay = (file: string) => look(file).then((x) => x.plays, () => false);

/* 영상을 바꾸는 두 가지 방법. 메모리는 풀어낸 화면 한 장의 크기에 따라 늘어난다. 값은 잰 것에 여유를 더했다 (docs/34 8장) */
type Way = {read: string[]; write: string[]; need: (frame: number) => number};
const MB = 1024 * 1024;
/** 코어를 모두 쓴다. 이 PC에서만 쓴다 */
const FAST: Way = {read: [], write: [], need: (frame) => 600 * MB + 14 * frame};
/** 한 장씩 풀고, 한 장을 둘로 나눠 압축하고, 앞을 조금만 내다본다. 메모리는 40% 안팎이고 시간은 두 배쯤 든다 */
const LEAN: Way = {read: ['-threads', '1'], write: ['-threads', '2', '-filter_threads', '1', '-x264-params', 'sliced-threads=1:sync-lookahead=0:rc-lookahead=5'], need: (frame) => 220 * MB + 7 * frame};
/** 검사에서 바꾸는 자리 */
export const memory = {free: () => freeMemory()};
/** 시작하기 전에 쓸 방법을 정한다. 서버에서 모자라면 거절한다. 시작하면 서버까지 꺼질 수 있다. 이 PC는 모자라면 디스크를 빌려 써서 느려질 뿐이라 거절하지 않는다 */
async function wayFor(frame: number): Promise<Way> {
  if (!SERVER_MODE) return memory.free() >= FAST.need(frame) ? FAST : LEAN;
  const need = LEAN.need(frame), mb = (n: number) => `${Math.round(n / MB)}MB`;
  // 쉬고 있는 음성 일꾼이 쥔 메모리를 먼저 돌려받는다
  if (memory.free() < need) await restReader();
  const free = memory.free();
  if (free < need) throw new AppError('not_ready', `서버의 메모리가 부족해 이 영상의 형식을 바꿀 수 없습니다. 지금 ${mb(free)}, 필요한 양 ${mb(need)}`, 'H.264로 저장한 MP4 파일은 바꾸지 않고 바로 쓸 수 있습니다. 화면이 큰 영상이면 1920×1080으로 줄여 다시 넣거나, 1분쯤 뒤에 다시 시도해 주세요.');
  return LEAN;
}
/** 여러 파일을 함께 넣어도 바꾸기는 하나씩 한다. 서버에서는 무거운 일의 줄이 이미 그렇게 하고, 이 PC에서는 여기서 기다린다 */
let converting: Promise<unknown> = Promise.resolve();
function oneByOne<T>(work: () => Promise<T>, signal?: AbortSignal): Promise<T> {
  const go = () => { signal?.throwIfAborted(); return work(); }, mine = converting.then(go, go);
  converting = mine.catch(() => {});
  return mine;
}

/** 어디서 그려도 똑같이 보이게 다듬는다. 돌려 찍었다는 표시는 그림에 적용하고(그리는 쪽마다 다르게 읽는다), 재생할 수 없는 영상은 H.264로 바꾼다. 다듬을 것이 없으면 그대로 둔다 */
async function settle(project: string, file: string, kind: Kind, {signal, once}: Care = {}) {
  const clip = kind === 'mp4' || kind === 'webm', {plays, turned, frame} = await look(file, signal).catch(() => { signal?.throwIfAborted(); throw notOurs(); });
  if (!turned && (plays || !clip)) return {file, kind, ...(await measure(file, signal))};
  const to: Kind = clip ? 'mp4' : kind, out = `${file}.new.${to}`;
  try {
    // ffmpeg는 읽을 때 돌리라는 표시를 스스로 적용한다
    const turn = (way: Way) => ff('ffmpeg', ['-y', '-v', 'error', ...(clip ? way.read : []), '-i', file, ...(clip ? ['-map', '0:v:0', '-an', '-vf', "scale=w='min(iw,1920)':h='min(ih,1920)':force_original_aspect_ratio=decrease:force_divisible_by=2", '-c:v', 'libx264', '-preset', 'veryfast', '-crf', '18', ...way.write, '-pix_fmt', 'yuv420p', '-movflags', '+faststart'] : ['-frames:v', '1', '-q:v', '2']), out], {signal, seconds: limits.convert});
    // 돈을 내고 만든 것은 한도를 넘었어도 바꿔서 저장한다
    if (clip && once) assertTurns();
    await (clip ? inHeavy(() => oneByOne(async () => { const way = await wayFor(frame); if (once) spendTurn('convert', project); await turn(way); }, signal), {signal, once}) : turn(FAST));
    const size = await measure(out, signal);
    fs.rmSync(file);
    return {file: out, kind: to, ...size};
  } catch (e) {
    fs.rmSync(out, {force: true});
    signal?.throwIfAborted();
    if (isFull(e) || (e instanceof AppError && ['busy', 'limit', 'not_ready'].includes(e.code))) throw e;
    if (e instanceof TooSlow) throw new AppError('bad_file', '이 영상을 바꾸는 데 너무 오래 걸려 멈췄습니다', '짧게 자르거나, H.264로 저장한 MP4 파일로 다시 넣어 주세요.');
    throw clip ? new AppError('bad_file', '이 영상을 재생할 수 있는 형식으로 바꾸지 못했습니다', 'H.264로 저장한 MP4 파일로 다시 넣어 주세요.') : notOurs();
  }
}
async function hashOf(file: string) {
  const hash = createHash('sha256');
  await pipeline(fs.createReadStream(file), hash);
  return hash.digest('hex');
}

async function register(project: string, given: string, givenKind: Kind, {title, allowed, credit, page_url, ai}: About, how: Care): Promise<Item> {
  const {file: part, kind, ...size} = await settle(project, given, givenKind, how), sha = await hashOf(part), name = `${sha.slice(0, 16)}.${kind}`, dir = projectDir(project), clip = kind === 'mp4' || kind === 'webm';
  const thumb = `${sha.slice(0, 16)}.jpg`;
  fs.mkdirSync(path.join(dir, 'thumbs'), {recursive: true});
  await ff('ffmpeg', ['-y', '-v', 'error', '-i', part, '-frames:v', '1', '-vf', "scale='min(500,iw)':-2", path.join(dir, 'thumbs', thumb)], {signal: how.signal, seconds: limits.probe}).catch((e: unknown) => { fs.rmSync(part, {force: true}); how.signal?.throwIfAborted(); throw isFull(e) ? e : notOurs(); });
  fs.renameSync(part, path.join(dir, 'assets', name));
  let made!: Item;
  editPart(project, 'media', ({media}) => {
    const old = media.find((m) => m.sha256 === sha);
    // 다시 올리며 허락이나 출처를 적었으면 기록에 더한다. 적었던 것을 빼지는 않는다
    // AI로 만든 것은 다시 올려도 이용 조건과 출처가 그대로다
    const more = old && {allowed: old.allowed || allowed, ...(old.source === 'mine' && !old.ai && {credit: credit || old.credit, ...(allowed && {use: 'ok' as const, license: '사용 허락 확인함'})})};
    // 이 앱이 만든 파일을 밖에서 만든 것으로 다시 넣으면 만든 기록은 두고 장면만 옮긴다
    const by = old && ai && old.source === 'mine' && madeBy(old.kind, ai), ours = old?.ai?.model && by && !by.ai.model;
    made = old ? {...old, ...more, ...(ours ? {ai: {...old.ai!, scene: by.ai.scene}} : by)} : {
      id: nextId('m', media)(), kind: clip ? 'clip' : 'photo', source: 'mine', source_id: null, title: title.slice(0, 200) || '내 파일', description: '', date: null, author: null, page_url,
      license: allowed ? '사용 허락 확인함' : '이용 조건 모름', use: allowed ? 'ok' : 'ask', credit, file_url: null, thumb, width: size.width, height: size.height, seconds: clip ? size.seconds : null,
      file: name, sha256: sha, received: new Date().toISOString().slice(0, 10), relation: null, relation_reason: null, keep: true, allowed, drawn: null, ai: null, ...(ai && madeBy(clip ? 'clip' : 'photo', ai)),
    };
    return {media: old ? media.map((m) => (m === old ? made : m)) : [...media, made]};
  });
  return made;
}

/** 로고 이미지. PNG와 JPG만 받는다. SVG에는 실행되는 글이 들어갈 수 있어 받지 않는다 */
/** 로고나 자막 배경으로 쓸 이미지를 영상 폴더에 넣고 이름을 돌려준다 */
export async function addImage(project: string, bytes: Buffer) {
  const kind = kindOf(bytes), wrong = () => new AppError('bad_file', '사용할 수 없는 이미지입니다', '배경이 투명한 PNG나 JPG를 올려 주세요.');
  if (kind !== 'png' && kind !== 'jpg') throw wrong();
  const part = path.join(projectDir(project), `image-${randomBytes(8).toString('hex')}.${kind}`);
  try {
    fs.writeFileSync(part, bytes);
    const {width, height} = await measure(part).catch(() => { throw wrong(); });
    const name = `${sha256(bytes).slice(0, 16)}-${width}x${height}.${kind}`;
    fs.writeFileSync(path.join(projectDir(project), name), bytes);
    return name;
  } finally {
    fs.rmSync(part, {force: true});
  }
}

/* ───────── 화면에 보내기 ───────── */

const TYPES: Record<string, string> = {jpg: 'image/jpeg', png: 'image/png', svg: 'image/svg+xml', mp4: 'video/mp4', webm: 'video/webm', wav: 'audio/wav', srt: 'text/plain; charset=utf-8'};

/** 파일을 보낸다. 건너뛰며 들을 수 있게 구간 요청(Range)을 받는다 */
export function sendFile(file: string, range: string | undefined, more: Record<string, string> = {}): Response {
  const size = fs.statSync(file, {throwIfNoEntry: false})?.size;
  if (size === undefined) throw new AppError('not_found', '파일을 찾을 수 없습니다', '다시 만들거나 다시 찾아 주세요.');
  const asked = /^bytes=(\d*)-(\d*)$/.exec(range ?? ''), headers: Record<string, string> = {'content-type': TYPES[path.extname(file).slice(1)] ?? 'application/octet-stream', 'accept-ranges': 'bytes', 'cache-control': 'private, max-age=3600', ...more};
  let start = 0, end = size - 1;
  if (asked && (asked[1] || asked[2])) {
    start = asked[1] ? Number(asked[1]) : Math.max(0, size - Number(asked[2]));
    if (asked[1] && asked[2]) end = Math.min(end, Number(asked[2]));
    if (start > end) return new Response(null, {status: 416, headers: {'content-range': `bytes */${size}`}});
    headers['content-range'] = `bytes ${start}-${end}/${size}`;
  }
  headers['content-length'] = String(end - start + 1);
  return new Response(Readable.toWeb(fs.createReadStream(file, {start, end})) as unknown as globalThis.ReadableStream, {status: headers['content-range'] ? 206 : 200, headers});
}
