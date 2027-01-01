import {createHash, randomBytes} from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import {Readable, Transform} from 'node:stream';
import {pipeline} from 'node:stream/promises';
import type {ReadableStream} from 'node:stream/web';
import {LIMITS} from '../look.ts';
import type {Edit, FilmFile, Sound, SoundInfo, Sounds} from '../schema.ts';
import {isBasic, refusal} from '../sound.ts';
import {ff, TooSlow} from './ffmpeg.ts';
import {AppError, editPart, isFull, projectDir, readEdit, readFilm, readPart, rename, writeJson} from './files.ts';
import {integrated, loudest, measureWav} from './loudness.ts';
import {kindOf, limits, nextId} from './media.ts';
import {soundFile} from './mix.ts';
import {soundCredit} from './view.ts';

/** 이용자가 올린 음악과 효과음. 표는 sounds.json, 파일은 sounds 폴더에 있다 */

const MB = 1024 * 1024, minutes = (s: number) => (s >= 60 ? `${Math.floor(s / 60)}분${s % 60 ? ` ${s % 60}초` : ''}` : `${s}초`);
/** 정한 시간 안에 읽지 못한 파일. 일부러 오래 걸리게 만든 것일 수 있다 */
export const tooSlow = () => new AppError('bad_file', '파일을 읽는 데 너무 오래 걸려 멈췄습니다', '짧게 자르거나 다른 형식으로 저장해 다시 넣어 주세요.');
const notSound = () => new AppError('bad_file', '사용할 수 없는 소리 파일입니다', 'MP3, M4A, AAC, WAV, OGG 파일을 넣어 주세요.');

/** 이름이나 보낸 쪽의 말이 아니라 파일의 앞부분으로 종류를 정한다. 재생 목록처럼 다른 파일을 가리키는 것은 여기에 없어 거절된다 */
export function soundKind(head: Buffer): 'mp3' | 'aac' | 'm4a' | 'wav' | 'ogg' | null {
  const text = (from: number, to: number) => head.toString('latin1', from, to);
  if (text(0, 4) === 'RIFF' && text(8, 12) === 'WAVE') return 'wav';
  if (text(0, 4) === 'OggS') return 'ogg';
  if (text(4, 8) === 'ftyp') return 'm4a';
  if (text(0, 3) === 'ID3') return 'mp3';
  if (head[0] !== 0xff || (head[1]! & 0xe0) !== 0xe0) return null;
  // 층(layer)이 0이면 AAC, 1이면 MP3다
  return (head[1]! & 0xf6) === 0xf0 ? 'aac' : (head[1]! & 0x06) === 0x02 ? 'mp3' : null;
}

type Probe = {streams?: {codec_type?: string; disposition?: {attached_pic?: number}}[]; format?: {duration?: string}};
/** 받는 대로 쓰고, 넘치면 바로 멈춘다 */
export async function receive(body: ReadableStream<Uint8Array>, file: string, most: number, /** 이용자가 창을 닫아 전송이 끊겼는가 */ signal?: AbortSignal) {
  let size = 0;
  const limit = new Transform({transform(chunk: Buffer, _, next) { size += chunk.length; next(size > most * MB ? new AppError('bad_file', '파일이 너무 큽니다', `${most}MB보다 작은 파일을 넣어 주세요.`) : null, chunk); }});
  await pipeline(Readable.fromWeb(body), limit, fs.createWriteStream(file), {signal});
  if (!size) throw new AppError('bad_file', '비어 있는 파일입니다', '다른 파일을 넣어 주세요.');
}
export const headOf = (file: string) => { const head = Buffer.alloc(16), fd = fs.openSync(file, 'r'); try { fs.readSync(fd, head, 0, 16, 0); } finally { fs.closeSync(fd); } return head; };
async function hashOf(file: string) { const h = createHash('sha256'); for await (const chunk of fs.createReadStream(file, {highWaterMark: MB})) h.update(chunk as Buffer); return h.digest('hex'); }

/**
 * 파일을 끝까지 풀어 본다. 푼 것(48kHz WAV)을 미리보기와 완성본이 함께 읽어 두 곳의 시각이 어긋나지 않는다.
 * MP3는 브라우저와 FFmpeg가 앞의 빈 곳을 다르게 다룬다
 */
async function decode(from: string, to: string, kind: Sound['kind'], signal?: AbortSignal) {
  const [least, most] = kind === 'music' ? LIMITS.song : LIMITS.effect;
  const {stdout, stderr} = await ff('ffprobe', ['-v', 'warning', '-show_entries', 'stream=codec_type:stream_disposition=attached_pic:format=duration', '-of', 'json', from], {signal, seconds: limits.probe}).catch((e: unknown) => { signal?.throwIfAborted(); throw isFull(e) ? e : e instanceof TooSlow ? tooSlow() : notSound(); }), probe = JSON.parse(stdout) as Probe;
  // 앨범 그림은 영상이 아니다
  if (!probe.streams?.some((s) => s.codec_type === 'audio') || probe.streams.some((s) => s.codec_type === 'video' && !s.disposition?.attached_pic)) throw notSound();
  await ff('ffmpeg', ['-y', '-v', 'error', '-i', from, '-map', '0:a:0', '-t', String(most + 1), '-ar', '48000', '-ac', '2', '-c:a', 'pcm_s16le', to], {signal, seconds: limits.sound}).catch((e: unknown) => { signal?.throwIfAborted(); throw isFull(e) ? e : e instanceof TooSlow ? tooSlow() : new AppError('bad_file', '파일이 깨져 있어 읽을 수 없습니다', '파일을 다시 받아 넣어 주세요.'); });
  const {seconds, parts} = await measureWav(to, signal), told = Number(probe.format?.duration);
  if (seconds > most) throw new AppError('bad_file', `${kind === 'music' ? '음악' : '효과음'}이 너무 깁니다`, `${minutes(most)}까지 넣을 수 있습니다. 잘라서 넣어 주세요.`);
  if (seconds < least) throw new AppError('bad_file', `${kind === 'music' ? '음악' : '효과음'}이 너무 짧습니다`, `${kind === 'music' ? `${least}초보다 긴 음악을` : '소리가 들어 있는 파일을'} 넣어 주세요.`);
  // 길이가 적혀 있지 않은 MP3와 AAC는 앞부분으로 어림한 값이라 끊긴 파일인지 알 수 없다. 막지 않고 알린다
  const less = told > 0 && told <= most && seconds < told * 0.9 - 0.2, guessed = /Estimating duration from bitrate/i.test(stderr);
  if (less && !guessed) throw new AppError('bad_file', '파일이 중간에 끊겨 있습니다', '파일을 다시 받아 넣어 주세요.');
  const lufs = kind === 'music' ? integrated(parts) : loudest(parts);
  if (lufs === null) throw new AppError('bad_file', '소리가 들어 있지 않은 파일입니다', '재생해서 소리가 나는지 확인해 주세요.');
  const round = (x: number) => Math.round(x * 10) / 10;
  // 1초마다의 크기. 들리지 않는 곳은 -70으로 적는다
  const levels = kind === 'effect' ? [] : Array.from({length: Math.ceil(parts.length / 10)}, (_, i) => { const mine = parts.slice(i * 10, i * 10 + 10), e = mine.reduce((n, x) => n + x, 0) / mine.length; return e > 0 ? Math.max(-70, round(-0.691 + 10 * Math.log10(e))) : -70; });
  return {made: {seconds, lufs: Math.round(lufs * 100) / 100, levels}, unsure: less};
}

function assertInfo(info: SoundInfo) {
  const no = refusal(info);
  if (no) throw new AppError('bad_input', no.message, no.next);
}
/** 표를 읽을 수 없으면 history로 옮기고 새로 시작한다. 거기에 적혀 있던 번호는 다시 쓰지 않는다 */
function openTable(project: string): number {
  try { readPart(project, 'sounds'); return 0; } catch (e) {
    if (!(e instanceof AppError && e.code === 'broken')) throw e;
    const file = path.join(projectDir(project), 'sounds.json'), text = fs.readFileSync(file, 'utf8'), to = path.join(projectDir(project), 'history', `sounds-${new Date().toISOString().replace(/[:.]/g, '-')}.json`);
    fs.mkdirSync(path.dirname(to), {recursive: true});
    rename(file, to);
    return Math.max(0, ...[...text.matchAll(/"id":\s*"s(\d{1,6})"|"last_sound":\s*(\d{1,6})/g)].map((m) => Number(m[1] ?? m[2])));
  }
}
/** 완성한 영상에 든 소리면 그 영상의 출처도 고친다. 뒤에 바꿔 넣은 다른 소리는 번호가 달라 섞이지 않는다 */
function creditFilm(project: string, sound: Sound) {
  const film = readFilm(project), same = (c: {id: string; source: string}) => c.id === sound.id && c.source === sound.kind;
  if (film?.credits?.some(same)) writeJson(path.join(projectDir(project), 'render', 'film.json'), {...film, credits: film.credits.map((c) => (same(c) ? {...c, ...soundCredit(sound)} : c))} satisfies FilmFile);
}
/** 올린 것을 표에 더하고 번호를 돌려준다. 같은 파일을 다시 올리면 하나만 두고 적은 것을 새로 바꾼다. unsure는 파일이 끊겼는지 알 수 없다는 뜻이다 */
export async function addSound(project: string, body: ReadableStream<Uint8Array>, kind: Sound['kind'], info: SoundInfo, /** 이용자가 창을 닫아 전송이 끊겼는가 */ signal?: AbortSignal): Promise<{id: string; unsure: boolean}> {
  assertInfo(info);
  const dir = path.join(projectDir(project), 'sounds'), name = randomBytes(8).toString('hex'), part = path.join(dir, `${name}.part`), wav = path.join(dir, `${name}.out.wav`);
  fs.mkdirSync(dir, {recursive: true});
  // WAV를 올리면 받은 파일이 .part.wav가 되므로 푼 것의 이름은 달라야 한다
  let named = part;
  try {
    await receive(body, part, LIMITS.soundSize, signal);
    const type = soundKind(headOf(part));
    if (!type) throw notSound();
    // ffmpeg는 확장자를 보고 여는 것이 있다
    fs.renameSync(part, named = `${part}.${type}`);
    const sha = await hashOf(named), {made, unsure} = await decode(named, wav, kind, signal), short = sha.slice(0, 16), file = `${short}-48k.wav`, original = `${short}.${type}`;
    signal?.throwIfAborted();
    const last = openTable(project), {edit} = readEdit(project), inUse = [...edit.music, ...edit.effects.map((x) => ({id: x.sound}))];
    let row!: Sound;
    editPart(project, 'sounds', ({sounds, last_sound}): Partial<Sounds> => {
      const old = sounds.find((s) => s.sha256 === sha && s.kind === kind);
      const id = old?.id ?? nextId('s', [...sounds, ...inUse, {id: `s${Math.max(last, last_sound)}`}])();
      rename(named, path.join(dir, original)); rename(wav, path.join(dir, file));
      row = {...info, id, kind, file, original, sha256: sha, ...made, proof: old?.proof ?? null, allowed: true};
      return {sounds: old ? sounds.map((s) => (s === old ? row : s)) : [...sounds, row], last_sound: Math.max(last, last_sound, Number(id.slice(1)))};
    });
    creditFilm(project, row);
    return {id: row.id, unsure};
  } catch (e) {
    if (signal?.aborted) throw new AppError('changed', '올리기를 취소했습니다', '음원을 넣지 않았습니다.');
    throw e;
  } finally {
    for (const f of [part, named, wav]) fs.rmSync(f, {force: true});
  }
}
const soundOf = (project: string, id: string) => { const s = readPart(project, 'sounds').sounds.find((x) => x.id === id); if (!s) throw new AppError('not_found', '소리를 찾을 수 없습니다', '화면을 새로 고쳐 주세요.'); return s; };
export function patchSound(project: string, id: string, info: Partial<SoundInfo>) {
  assertInfo({...soundOf(project, id), ...info});
  editPart(project, 'sounds', ({sounds}) => ({sounds: sounds.map((s) => (s.id === id ? {...s, ...info} : s))}));
  creditFilm(project, soundOf(project, id));
}
/** 이용 허락을 보여 주는 파일. 분쟁이 나면 낸다 */
export async function addProof(project: string, id: string, body: ReadableStream<Uint8Array>, signal?: AbortSignal) {
  soundOf(project, id);
  const dir = path.join(projectDir(project), 'sounds'), part = path.join(dir, `${randomBytes(8).toString('hex')}.part`);
  fs.mkdirSync(dir, {recursive: true});
  try {
    await receive(body, part, LIMITS.proofSize, signal);
    const bytes = fs.readFileSync(part), picture = kindOf(bytes.subarray(0, 16)), isText = () => { try { return !new TextDecoder('utf-8', {fatal: true}).decode(bytes).includes('\0'); } catch { return false; } };
    const type = picture === 'jpg' || picture === 'png' ? picture : bytes.toString('latin1', 0, 5) === '%PDF-' ? 'pdf' : isText() ? 'txt' : null;
    if (!type) throw new AppError('bad_file', '사용할 수 없는 증명 파일입니다', 'PDF, JPG, PNG, TXT 파일을 넣어 주세요.');
    const name = `proof-${(await hashOf(part)).slice(0, 16)}.${type}`;
    fs.renameSync(part, path.join(dir, name));
    editPart(project, 'sounds', ({sounds}) => ({sounds: sounds.map((s) => (s.id === id ? {...s, proof: name} : s))}));
  } catch (e) {
    if (signal?.aborted) throw new AppError('changed', '올리기를 취소했습니다', '증명 파일을 넣지 않았습니다.');
    throw e;
  } finally {
    fs.rmSync(part, {force: true});
  }
}
/** 영상에 넣지 않은 것만 지운다 */
export function dropSound(project: string, id: string) {
  const mine = soundOf(project, id), {edit} = readEdit(project), dir = path.join(projectDir(project), 'sounds');
  if (edit.music.some((m) => m.id === id) || edit.effects.some((x) => x.sound === id)) throw new AppError('not_ready', '영상에 넣은 소리입니다', '영상에서 먼저 빼 주세요.');
  const {sounds} = editPart(project, 'sounds', (old) => ({sounds: old.sounds.filter((s) => s.id !== id), last_sound: Math.max(old.last_sound, Number(id.slice(1)))})), used = new Set(sounds.flatMap((s) => [s.file, s.original, s.proof]));
  for (const name of [mine.file, mine.original, mine.proof]) if (name && !used.has(name)) fs.rmSync(path.join(dir, name), {force: true});
}

/** 영상에 넣었는데 파일이나 표의 줄이 없어진 소리의 번호 */
export function lostSounds(project: string, edit: Pick<Edit, 'music' | 'effects'>, sounds: Sound[]) {
  const dir = projectDir(project);
  return [...new Set([...edit.music.map((m) => m.id), ...edit.effects.map((x) => x.sound)])].filter((id) => !isBasic(id) && !soundFile(dir, sounds, id));
}
