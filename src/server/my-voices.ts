import {randomBytes} from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import type {ReadableStream} from 'node:stream/web';
import {LIMITS} from '../look.ts';
import {NAME, SPEAK, usdOfSpoken, usdToSpeak, type Reader, type Speaker} from '../models.ts';
import {checksOf, worst} from '../my-voice.ts';
import {MyVoice, MyVoiceId, VERSION, type Clone, type Measured} from '../schema.ts';
import {assertPaid} from './connect/ask.ts';
import {pause} from './connect/found.ts';
import {keyOf} from './connect/keys.ts';
import {DOOR, dropRemote, SpeakTrouble, type Paid, type Sample, type Spoken, type Why} from './connect/speak.ts';
import {ff, TooSlow} from './ffmpeg.ts';
import {account, own} from './account.ts';
import {AppError, isFull, print, readSaved, rename, TEMP, writeJson} from './files.ts';
import {integrated, measureWav, openWav, writeWav} from './loudness.ts';
import {limits} from './media.ts';
import {headOf, receive, soundKind, tooSlow} from './sounds.ts';
import {record} from './usage.ts';

/**
 * 내 목소리. 녹음은 data/voices/<번호>/에만 두고, 이용자가 어디로 무엇이 가는지 보고 허락했을 때만 그 회사로 샘플을 보낸다.
 * 회사에 만든 목소리는 보내기 전부터 voice.json에 적는다. 답을 받지 못하고 꺼져도 그쪽에 남은 것을 잃지 않는다.
 */

const homeOf = () => path.join(account().dir, 'voices'), WAV = 'voice.wav', RATE = 44100;
const dirOf = (id: string) => path.join(homeOf(), MyVoiceId.parse(id));
const now = () => new Date().toISOString();
/** 지금 회사와 이야기하는 목소리. 두 번 눌러 둘을 만들거나, 만드는 사이에 지우지 못하게 한다 */
const talking = new Set<string>();

/* ───────── 목록 ───────── */

const lost = () => new AppError('not_found', '목소리를 찾을 수 없습니다', '삭제한 목소리일 수 있습니다. 다른 목소리를 골라 주세요.');
export function voiceOf(id: string): MyVoice {
  const v = MyVoiceId.safeParse(id).success ? readSaved(path.join(dirOf(id), 'voice.json'), MyVoice) : null;
  if (!v) throw lost();
  return v;
}
const save = (v: MyVoice) => { writeJson(path.join(dirOf(v.id), 'voice.json'), v); return v; };
const change = (id: string, edit: (v: MyVoice) => Partial<MyVoice>) => { const v = voiceOf(id); return save({...v, ...edit(v)}); };
/** 화면에 보낼 것. 회사가 준 번호는 보내지 않는다 */
const shown = ({clones, original, ...v}: MyVoice) => ({
  ...v, /** 녹음이 이 PC에 있는가. 없으면 회사에 남은 목소리를 지우려고 이름만 둔 것이다 */ here: original !== null,
  clones: clones.map(({remote, ...c}) => ({...c, /** 보냈지만 만들어졌는지 모른다 */ unsure: remote === null && !talking.has(own(v.id)), busy: talking.has(own(v.id))})),
  /** 한 문장을 읽어 본 모델과 그때(1970년부터의 밀리초). 다시 읽으면 주소가 바뀌게 한다 */
  tried: Object.fromEntries((Object.keys(SPEAK) as Speaker[]).flatMap((maker) => SPEAK[maker].models.flatMap(({id: model}) => { const made = fs.statSync(tryFile(v.id, {maker, model}), {throwIfNoEntry: false}); return made ? [[model, Math.round(made.mtimeMs)] as const] : []; }))) as Record<string, number>,
});
export type Mine = ReturnType<typeof shown>;
export function myVoices() {
  const voices: Mine[] = [], broken: string[] = [];
  for (const id of fs.existsSync(homeOf()) ? fs.readdirSync(homeOf()).filter((name) => MyVoiceId.safeParse(name).success) : []) {
    // 하나가 깨져도 나머지는 보인다
    try { const v = readSaved(path.join(dirOf(id), 'voice.json'), MyVoice); if (v) voices.push(shown(v)); else if (fs.readdirSync(dirOf(id)).length) broken.push(id); } catch (e) { if (!(e instanceof AppError)) throw e; broken.push(id); }
  }
  return {voices: voices.toSorted((a, b) => (a.made < b.made ? 1 : -1)), broken};
}

/* ───────── 녹음 넣기와 검사 ───────── */

const STEP = 0.02, FLOOR = -90, /** 이보다 작으면 녹음한 소리가 아니라 완전한 무음이다. 16비트의 가장 작은 값이 -90dB다 */ MUTE = -88, db = (x: number) => (x > 0 ? Math.max(FLOOR, 20 * Math.log10(x)) : FLOOR);
/**
 * 20ms마다의 크기(dB)에서 말한 곳을 가른다. bar보다 크면 말이다. 모두 더해 1초도 안 되는 가장 큰 소리는 마이크를 건드린 소리로 보고 기준에 쓰지 않는다.
 * 파일의 앞뒤나 끊긴 곳의 완전한 무음은 방의 조용함이 아니므로 뺀다.
 */
function speechIn(frames: number[]) {
  const sorted = frames.filter((x) => x > MUTE).toSorted((a, b) => a - b), at = (all: number[], p: number) => all[Math.min(all.length - 1, Math.floor(all.length * p))] ?? FLOOR;
  const top = sorted[Math.max(0, sorted.length - 1 - Math.round(1 / STEP))] ?? FLOOR, quiet = at(sorted, 0.05), bar = top <= -60 ? Infinity : Math.max(top - 25, Math.min(quiet + 6, top - 6)), voiced = sorted.filter((x) => x > bar);
  return {bar, quiet, loud: at(voiced, 0.9), seconds: voiced.length * STEP};
}
/** 두 채널이면 하나로 만들며 끝까지 찬 곳을 채널마다 센다. 섞은 뒤에는 반으로 줄어 찾지 못한다. 한쪽에만 소리가 있으면 그쪽만 쓴다 */
async function toMono(from: string, to: string, signal: AbortSignal): Promise<number> {
  const wav = openWav(from), size = wav.rate * 10, one = wav.channels === 1, all = [0, 1].map(() => ({clips: 0, run: 0, last: -Infinity, energy: 0}));
  try {
    for (let at = 0; at < wav.frames; at += size) {
      signal.throwIfAborted();
      const both = wav.read(at, Math.min(size, wav.frames - at));
      for (const [c, side] of all.entries()) {
        if (c && one) continue;
        for (let i = 0, one = both[c]!; i < one.length; i++) {
          const x = Math.abs(one[i]!);
          side.energy += x * x;
          side.run = x >= 0.998 ? side.run + 1 : 0;
          // 잇달아 세 번 끝까지 차면 찢어진 것이다. 0.05초 안에 또 나오면 같은 곳으로 센다
          if (side.run === 3) { if (at + i - side.last > wav.rate * 0.05) side.clips++; side.last = at + i; }
        }
      }
      await new Promise(setImmediate);
    }
    // 20dB 넘게 차이 나면 작은 쪽은 목소리가 아니다
    const [l, r] = all.map((x) => x.energy) as [number, number], only = one || l > r * 100 ? 0 : r > l * 100 ? 1 : null, out = writeWav(to, wav.rate, 1);
    try { for (let at = 0; at < wav.frames; at += size) { signal.throwIfAborted(); const both = wav.read(at, Math.min(size, wav.frames - at)); out.write(only !== null ? both[only] : both[0].map((x, i) => (x + both[1][i]!) / 2)); await new Promise(setImmediate); } } finally { out.close(); }
    return only === null ? Math.max(all[0]!.clips, all[1]!.clips) : all[only]!.clips;
  } finally { wav.close(); }
}
/** 녹음 하나를 처음부터 끝까지 잰다. rate는 올린 파일의 표본율이고, clips는 하나로 만들며 센 찢어진 곳이다 */
export async function measureVoice(file: string, rate: number, clips: number, signal?: AbortSignal): Promise<Measured> {
  const wav = openWav(file), size = Math.round(wav.rate * STEP), frames: number[] = [];
  let peak = 0;
  try {
    for (let at = 0; at < wav.frames; at += wav.rate * 10) {
      signal?.throwIfAborted();
      const [left] = wav.read(at, Math.min(wav.rate * 10, wav.frames - at));
      for (let i = 0; i < left.length; i += size) { let sum = 0, n = 0; for (let k = i; k < Math.min(left.length, i + size); k++, n++) sum += left[k]! ** 2; frames.push(db(Math.sqrt(sum / n))); }
      for (const x of left) peak = Math.max(peak, Math.abs(x));
      await new Promise(setImmediate);
    }
  } finally { wav.close(); }
  const {loud, quiet, seconds: spoken} = speechIn(frames), {seconds, parts} = await measureWav(file, signal);
  return {seconds, spoken: Math.min(seconds, spoken), rate, lufs: integrated(parts), peak: peak > 0 ? db(peak) : null, clips, noise: !spoken ? null : Math.round((loud - quiet) * 10) / 10};
}

const unreadable = () => new AppError('bad_file', '읽을 수 없는 녹음 파일입니다', '녹음한 원본(WAV, M4A, MP3)을 다시 올려 주세요.');
export type NewVoice = Pick<MyVoice, 'name' | 'owner' | 'source' | 'script'>;
/** 올린 그대로의 파일과, 검사하고 보낼 때 쓰는 WAV를 함께 둔다. 다 만든 뒤에 목록에 나온다 */
export async function addVoice(body: ReadableStream<Uint8Array>, about: NewVoice, signal: AbortSignal): Promise<Mine> {
  if (myVoices().voices.filter((v) => v.here).length >= LIMITS.voices) throw new AppError('bad_input', `목소리는 ${LIMITS.voices}개까지 저장할 수 있습니다`, '쓰지 않는 목소리를 삭제해 주세요.');
  let id: string;
  do id = `v${randomBytes(4).toString('hex')}`; while (fs.existsSync(dirOf(id)));
  const temp = path.join(homeOf(), `${id}.part`), raw = path.join(temp, 'raw');
  fs.mkdirSync(temp, {recursive: true});
  try {
    await receive(body, raw, LIMITS.voiceFile, signal);
    const type = soundKind(headOf(raw));
    if (!type) throw new AppError('bad_file', '사용할 수 없는 녹음 파일입니다', 'WAV, M4A, MP3, AAC, OGG 파일을 올려 주세요. 동영상은 올릴 수 없습니다.');
    const original = path.join(temp, `original.${type}`), wav = path.join(temp, WAV), both = path.join(temp, 'both.wav');
    fs.renameSync(raw, original);
    const cannot = (e: unknown) => { signal.throwIfAborted(); throw isFull(e) ? e : e instanceof TooSlow ? tooSlow() : unreadable(); };
    const {streams} = JSON.parse((await ff('ffprobe', ['-v', 'error', '-show_entries', 'stream=codec_type,sample_rate,channels:stream_disposition=attached_pic', '-of', 'json', original], {signal, seconds: limits.probe}).catch(cannot)).stdout) as {streams?: {codec_type?: string; sample_rate?: string; channels?: number; disposition?: {attached_pic?: number}}[]}, sound = streams?.find((s) => s.codec_type === 'audio'), rate = Number(sound?.sample_rate);
    if (!sound || !(rate > 0) || streams!.some((s) => s.codec_type === 'video' && !s.disposition?.attached_pic)) throw unreadable();
    // 표본율을 바꾸면 찢어진 곳의 모양이 달라져 찾지 못한다. 녹음한 그대로 둔다
    await ff('ffmpeg', ['-y', '-v', 'error', '-i', original, '-map', '0:a:0', '-t', String(LIMITS.voiceSeconds + 1), '-ar', String(Math.min(48000, Math.round(rate))), '-ac', sound.channels === 1 ? '1' : '2', '-c:a', 'pcm_s16le', both], {signal, seconds: limits.sound}).catch(cannot);
    const clips = await toMono(both, wav, signal);
    fs.rmSync(both);
    const measured = await measureVoice(wav, Math.round(rate), clips, signal);
    if (measured.seconds > LIMITS.voiceSeconds) throw new AppError('bad_file', '녹음이 너무 깁니다', `${LIMITS.voiceSeconds / 60}분보다 짧게 잘라 올려 주세요. 1~3분이면 충분합니다.`);
    if (measured.seconds < 1) throw new AppError('bad_file', '녹음이 너무 짧습니다', '파일이 끊겼을 수 있습니다. 녹음한 원본을 다시 올려 주세요.');
    if (measured.lufs === null || measured.spoken === 0) throw new AppError('bad_file', '녹음에서 목소리를 찾지 못했습니다', '마이크가 켜져 있는지 확인하고 다시 녹음해 주세요.');
    signal.throwIfAborted();
    const v: MyVoice = {v: VERSION, id, ...about, made: now(), agreed: now(), original: `original.${type}`, measured, clones: []};
    writeJson(path.join(temp, 'voice.json'), v);
    rename(temp, dirOf(id));
    return shown(v);
  } catch (e) {
    if (signal.aborted) throw new AppError('changed', '올리기를 취소했습니다', '녹음을 저장하지 않았습니다.');
    throw e;
  } finally { fs.rmSync(temp, {recursive: true, force: true}); }
}
export const nameVoice = (id: string, name: string) => shown(change(id, () => ({name})));
export function voiceSound(id: string) {
  const file = path.join(dirOf(voiceOf(id).id), WAV);
  if (!fs.existsSync(file)) throw lost();
  return file;
}
/** 앱이 꺼져 남은 반쪽 폴더와, 지운 목소리가 남긴 복제 음성을 지운다. 이용자의 녹음은 지우지 않는다. 켤 때 부른다 */
export function clearHalfVoices() {
  for (const name of fs.existsSync(homeOf()) ? fs.readdirSync(homeOf()) : []) {
    const dir = path.join(homeOf(), name);
    if (/^v[0-9a-f]{8}\.part$/.test(name)) { fs.rmSync(dir, {recursive: true, force: true}); continue; }
    if (!MyVoiceId.safeParse(name).success) continue;
    try {
      const v = readSaved(path.join(dir, 'voice.json'), MyVoice), gone = !v || v.original === null;
      for (const f of fs.readdirSync(dir)) if (/^(got|send)-/.test(f) || (gone && /^try-/.test(f))) fs.rmSync(path.join(dir, f), {force: true});
      if (!fs.readdirSync(dir).length) fs.rmdirSync(dir);
    } catch (e) { console.error(e); }
  }
}

/* ───────── 까닭 ───────── */

const later = '잠시 뒤 다시 시도해 주세요.', site = '그 회사 사이트에서 확인해 주세요.';
const WHY: Record<Why, [string, string]> = {
  refused: ['이 내용을 읽지 않겠다고 했습니다', '문장을 고쳐 다시 시도해 주세요.'], minute: ['짧은 시간에 너무 많이 요청했습니다', '1~2분 뒤 다시 시도해 주세요.'], day: ['사용 한도가 모두 찼습니다', `한도가 언제 풀리는지 ${site}`],
  money: ['잔액이나 남은 사용량이 부족합니다', `결제 상태를 ${site}`], key: ['API 키가 올바르지 않습니다', '설정에서 API 키를 다시 넣어 주세요.'], scope: ['이 API 키에 목소리를 쓰는 권한이 없습니다', `이 키로 목소리(Voices)와 음성 만들기(Text to Speech)를 할 수 있게 켜져 있는지 ${site}`], unsure: ['API 키를 받지 않았습니다', `API 키가 올바르지 않거나, 이 키에 목소리 기능의 권한이 꺼져 있습니다. 키를 다시 넣거나 키의 권한을 ${site}`],
  denied: ['이 API 키나 요금제로는 쓸 수 없습니다', `요금제와 키의 권한을 ${site}`],
  model: ['읽는 모델을 찾을 수 없습니다', '모델이 없어졌거나 이름이 바뀌었을 수 있습니다.'], request: ['요청을 받지 않았습니다', '문장이 너무 길거나 읽을 수 없는 글자가 있는지 확인해 주세요.'],
  gone: ['그 회사에 이 목소리가 없습니다', '왼쪽 메뉴의 목소리에서 “상태 확인”을 눌러 주세요. API 키를 다른 계정의 것으로 바꿨을 수도 있습니다.'], audio: ['녹음을 받지 않았습니다', '더 조용한 곳에서 쉬지 않고 이어 읽어 다시 녹음해 주세요.'], full: ['만들 수 있는 목소리의 수가 모두 찼습니다', '쓰지 않는 목소리를 그 회사 사이트에서 삭제해 주세요.'],
  busy: ['그 회사의 서버에 문제가 생겼습니다', later], late: ['답이 너무 늦어 기다리기를 멈췄습니다', later], offline: ['연결이 끊겼습니다', '인터넷 연결을 확인하고 다시 시도해 주세요.'], broken: ['받은 음성을 쓸 수 없습니다', later],
};
const PAID: Record<Paid, string> = {no: '요금은 나가지 않았습니다.', maybe: '요금이 나갔을 수 있습니다.', yes: '요금은 나갔습니다.'};
/** money는 읽기처럼 돈이 드는 일일 때만 적는다 */
const errorOf = (e: SpeakTrouble, maker: Speaker, {money = false, more = ''} = {}) => { const [message, next] = WHY[e.why]; return new AppError(['minute', 'day', 'money'].includes(e.why) ? 'ai_limit' : ['key', 'scope', 'unsure', 'denied', 'model', 'gone', 'full'].includes(e.why) ? 'not_ready' : ['refused', 'request', 'audio'].includes(e.why) ? 'bad_input' : 'broken', `${NAME[maker]}: ${message}`, [next, money && PAID[e.paid], more].filter(Boolean).join(' ')); };
const keyFor = (maker: Speaker) => { const key = keyOf(maker); if (!key) throw new AppError('not_ready', `${NAME[maker]} API 키가 없습니다`, '설정에서 API 키를 넣거나 다른 목소리를 골라 주세요.'); return key; };

/* ───────── 회사에 목소리 만들기, 확인하기, 지우기 ───────── */

/** 한 목소리의 일은 하나씩 한다. 읽는 사이에 지우면 복제 음성이 남는다 */
export async function talk<T>(id: string, work: () => Promise<T>): Promise<T> {
  const key = own(id);
  if (talking.has(key)) throw new AppError('busy', '이 목소리의 다른 작업이 진행 중입니다', '끝난 뒤 다시 눌러 주세요.');
  talking.add(key);
  try { return await work(); } finally { talking.delete(key); }
}
const setClone = (id: string, maker: Speaker, next: Partial<Clone> | null) => change(id, ({clones}) => ({clones: next === null ? clones.filter((c) => c.maker !== maker) : clones.map((c) => (c.maker === maker ? {...c, ...next} : c))}));

/** 만들 때와 같은 키인지 견줄 지문. 키는 길고 무작위라 지문으로 알아낼 수 없다 */
const accountOf = (maker: Speaker, key: string) => print('voice-account', maker, key);
/** 지우지 않고 알리는 두 까닭 */
const otherKey = (maker: Speaker) => new AppError('not_ready', `${NAME[maker]}: 목소리를 만들 때와 다른 API 키입니다`, '다른 계정의 키면 목소리가 앞의 계정에 남습니다. 만들 때 쓴 키로 바꾸거나, “상태 확인”으로 같은 계정인지 먼저 확인해 주세요.');
const notThere = (maker: Speaker) => new AppError('not_ready', `${NAME[maker]}에서 이 목소리를 찾지 못했습니다`, '다른 계정에 남아 있을 수 있습니다. 그 회사 사이트에서 확인한 뒤 기록을 삭제할지 정해 주세요.');

/** 조용한 곳에서 끊어 회사가 바라는 길이로 자르고, 크기를 -20 LUFS로 맞춘다. 가장 큰 소리는 -3dB을 넘기지 않는다. 소음은 지우지 않는다 */
export async function sampleFor(id: string, maker: Speaker): Promise<Sample & {seconds: number}> {
  const {measured: {lufs}} = voiceOf(id), wav = openWav(voiceSound(id)), [least, most] = SPEAK[maker].sample, temp = path.join(dirOf(id), `send-${randomBytes(4).toString('hex')}`), out = `${temp}.wav`;
  try {
    const size = Math.round(wav.rate * STEP), [all] = wav.read(0, Math.min(wav.frames, Math.round((most + 30) * wav.rate))), level = (at: number) => { let sum = 0; for (let i = at; i < Math.min(all.length, at + size); i++) sum += all[i]! ** 2; return Math.sqrt(sum / size); };
    const steps = Array.from({length: Math.floor(all.length / size)}, (_, i) => level(i * size)), {bar} = speechIn(steps.map(db)), voiced = steps.map((x) => db(x) > bar), saidIn = (from: number, to: number) => voiced.slice(from, to).filter(Boolean).length * STEP;
    // 말이 이어지는 곳부터 보낸다. 마이크를 건드린 소리 하나에서 시작하지 않는다
    const first = Math.max(0, voiced.findIndex((x, i) => x && saidIn(i, i + 1 / STEP) >= 0.5) - 5);
    let end = Math.min(steps.length, first + Math.floor(most / STEP));
    // 끝의 3초 안에서 가장 조용한 곳. 낱말의 가운데를 자르지 않는다
    if (end < steps.length) for (let i = end - 1, best = Infinity, from = end; i > from - 3 / STEP && i > first; i--) if (steps[i]! < best) { best = steps[i]!; end = i + 1; }
    if (saidIn(first, end) < least) throw new AppError('not_ready', `이어서 말한 곳이 ${NAME[maker]}에 보낼 만큼 길지 않습니다`, `녹음의 앞부분 ${most}초 안에서 ${least}초 넘게 말해야 합니다. 시작하면 오래 쉬지 말고 이어 읽어 다시 녹음해 주세요.`);
    const part = all.slice(first * size, end * size), gain = 10 ** (Math.min(-20 - (lufs ?? -20), -3 - db(part.reduce((n, x) => Math.max(n, Math.abs(x)), 0))) / 20), cut = part.map((x) => x * gain), file = writeWav(out, wav.rate, 1);
    file.write(cut);
    file.close();
    // ElevenLabs는 MP3 192kbps를 권한다. WAV로는 2분이 10MB를 넘는다
    if (maker === 'elevenlabs') await ff('ffmpeg', ['-y', '-v', 'error', '-i', out, '-c:a', 'libmp3lame', '-b:a', '192k', `${temp}.mp3`]);
    const type = maker === 'elevenlabs' ? 'mp3' as const : 'wav' as const;
    return {bytes: fs.readFileSync(`${temp}.${type}`), type, seconds: cut.length / wav.rate};
  } finally {
    wav.close();
    for (const type of ['wav', 'mp3']) fs.rmSync(`${temp}.${type}`, {force: true});
  }
}

/** 만들어진 뒤에도 회사가 준비하는 데 시간이 걸릴 수 있다. 이만큼 기다리고 남으면 나중에 확인한다 */
export const waits = {every: 2, times: 30};
/** 그쪽에서 찾지 못했으면 거짓이다 */
async function settle(id: string, maker: Speaker, remote: string, key: string, signal: AbortSignal): Promise<boolean> {
  for (let i = 0; ; i++) {
    const state = await DOOR[maker].look(remote, key, signal);
    if (state === 'gone') { setClone(id, maker, {state: 'lost'}); return false; }
    if (state === 'failed') {
      // 심사에서 떨어진 목소리는 쓸 수 없다. 그쪽에 남기지 않는다
      await dropRemote(maker, remote, key, signal).then(() => setClone(id, maker, null), () => {});
      throw errorOf(new SpeakTrouble('audio'), maker);
    }
    // 이 키로 찾았으므로 같은 계정이다
    setClone(id, maker, {state, account: accountOf(maker, key)});
    if (state !== 'waiting' || i >= waits.times) return true;
    await pause.wait(waits.every * 1000, signal);
  }
}

/** 샘플을 그 회사로 보내 목소리를 만든다. 어디로 무엇이 가는지 확인했다는 표시가 없으면 app.ts가 받지 않는다 */
export const makeClone = (id: string, {maker, model}: Reader, signal: AbortSignal) => talk(id, async () => {
  const v = voiceOf(id), {bound, models, sample: [least]} = SPEAK[maker], bad = checksOf(v).find((c) => c.grade === 'bad');
  if (!models.some((m) => m.id === model)) throw new AppError('bad_input', '없는 모델입니다', '화면을 새로 고쳐 주세요.');
  if (v.original === null) throw lost();
  if (v.clones.some((c) => c.maker === maker)) throw new AppError('busy', `${NAME[maker]}에 이미 만든 목소리입니다`, '다시 만들려면 먼저 그 회사에서 삭제해 주세요.');
  if (worst(checksOf(v)) === 'bad') throw new AppError('not_ready', `녹음을 다시 해야 합니다: ${bad!.name}`, bad!.tip ?? '다시 녹음해 주세요.');
  if (v.measured.spoken < least) throw new AppError('not_ready', `${NAME[maker]}에는 ${least}초보다 긴 녹음이 필요합니다`, '1분 대본을 끝까지 읽어 다시 녹음해 주세요.');
  const key = keyFor(maker), {seconds, ...sample} = await sampleFor(id, maker);
  change(id, ({clones}) => ({clones: [...clones, {maker, model: bound ? model : null, state: 'asked', remote: null, account: accountOf(maker, key), seconds, agreed: now(), at: now()}]}));
  let made: Awaited<ReturnType<(typeof DOOR)[Speaker]['make']>>;
  try {
    made = await DOOR[maker].make({sample, tag: id, model, key, signal});
  } catch (e) {
    // 받지 않았다고 답했거나 보내지 못했으면 그쪽에 없다. 모르는 것은 적어 둔 채로 남긴다
    const sure = e instanceof SpeakTrouble && e.paid === 'no';
    if (sure) setClone(id, maker, null);
    if (signal.aborted) throw new AppError('changed', '목소리 만들기를 중지했습니다', '녹음을 이미 보냈을 수 있습니다. 목소리 메뉴에서 상태를 확인해 주세요.');
    if (!(e instanceof SpeakTrouble)) throw e;
    console.error(`${NAME[maker]} 목소리: ${e.why}`);
    throw errorOf(e, maker, {more: sure ? '' : '녹음이 그쪽에 남았을 수 있으니 “상태 확인”을 눌러 주세요.'});
  }
  setClone(id, maker, {remote: made.remote, state: made.state});
  if (made.state === 'waiting') await settled(id, maker, made.remote, key, signal);
  return shownNow(id);
});
/** 만들기는 끝났으므로, 상태를 묻다가 끊긴 것은 실패라고 하지 않는다 */
const settled = (id: string, maker: Speaker, remote: string, key: string, signal: AbortSignal) => settle(id, maker, remote, key, signal).then((there) => { if (!there) throw errorOf(new SpeakTrouble('gone'), maker); }).catch((e: unknown) => { if (e instanceof AppError) throw e; if (!(e instanceof SpeakTrouble) && !signal.aborted) throw e; });
/** talk 안에서 돌려줄 때는 이미 끝난 것으로 보인다 */
const shownNow = (id: string): Mine => { const v = shown(voiceOf(id)); return {...v, clones: v.clones.map((c, i) => ({...c, busy: false, unsure: voiceOf(id).clones[i]!.remote === null}))}; };

const cloneOf = (id: string, maker: Speaker) => { const c = voiceOf(id).clones.find((x) => x.maker === maker); if (!c) throw new AppError('not_found', `${NAME[maker]}에 만든 목소리가 없습니다`, '화면을 새로 고쳐 주세요.'); return c; };
/** 답을 받지 못했던 것은 번호로 찾고, 준비 중이던 것은 다시 묻는다 */
export const checkClone = (id: string, maker: Speaker, signal: AbortSignal) => talk(id, async () => {
  const {remote} = cloneOf(id, maker), key = keyFor(maker);
  try {
    const found = remote ?? await DOOR[maker].find(id, key, signal);
    if (found === null) { setClone(id, maker, {state: 'lost'}); return {found: false, voice: shownNow(id)}; }
    setClone(id, maker, {remote: found});
    return {found: await settle(id, maker, found, key, signal), voice: shownNow(id)};
  } catch (e) { if (e instanceof SpeakTrouble) throw errorOf(e, maker); throw e; }
});

async function dropOne(id: string, maker: Speaker, signal: AbortSignal) {
  const {remote, account} = cloneOf(id, maker), key = keyFor(maker);
  if (account !== null && account !== accountOf(maker, key)) throw otherKey(maker);
  const found = remote ?? await DOOR[maker].find(id, key, signal);
  if (found === null || !await dropRemote(maker, found, key, signal)) { setClone(id, maker, {state: 'lost'}); throw notThere(maker); }
  forget(id, maker);
}
function forget(id: string, maker: Speaker) {
  setClone(id, maker, null);
  for (const m of SPEAK[maker].models) fs.rmSync(tryFile(id, {maker, model: m.id}), {force: true});
}
const stays = (maker: Speaker) => `목소리가 아직 ${NAME[maker]}에 남아 있습니다.`;
/** 그 회사의 것만 지운다. 녹음은 이 PC에 남는다. onlyRecord면 회사에 묻지 않고 기록만 지운다. 찾지 못한 것에만 된다 */
export const dropClone = (id: string, maker: Speaker, onlyRecord: boolean, signal: AbortSignal) => talk(id, async () => {
  if (onlyRecord) {
    if (cloneOf(id, maker).state !== 'lost') throw new AppError('bad_input', '회사에 있는지 먼저 확인해야 합니다', '“상태 확인”을 누른 뒤 정해 주세요.');
    forget(id, maker);
  } else try { await dropOne(id, maker, signal); } catch (e) { if (e instanceof SpeakTrouble) throw errorOf(e, maker, {more: stays(maker)}); throw e; }
  const v = voiceOf(id);
  // 이 PC에서 먼저 지운 목소리는 남은 회사가 없으면 끝이다
  if (v.original === null && !v.clones.length) { fs.rmSync(dirOf(id), {recursive: true, force: true}); return null; }
  return shownNow(id);
});
/**
 * 회사의 것을 먼저 지우고 이 PC의 파일을 지운다. 하나라도 지우지 못하면 이 PC의 것도 남기고 알린다.
 * onlyHere면 이 PC의 녹음만 지우고, 회사에 남은 것을 나중에 지울 수 있게 이름과 번호는 둔다.
 */
export const removeVoice = (id: string, onlyHere: boolean, signal: AbortSignal) => talk(id, async () => {
  const {clones} = voiceOf(id), left: {maker: Speaker; why: AppError}[] = [];
  if (!onlyHere) for (const {maker} of clones) await dropOne(id, maker, signal).catch((e: unknown) => { if (e instanceof SpeakTrouble) e = errorOf(e, maker); if (!(e instanceof AppError)) throw e; left.push({maker, why: e}); });
  if (left.length) throw new AppError('broken', `${left.map((x) => NAME[x.maker]).join(', ')}에서 목소리를 삭제하지 못했습니다`, `${left[0]!.why.message}. 그 회사에 남아 있을 수 있어 녹음도 삭제하지 않았습니다. 다시 시도하거나 이 PC에서만 삭제할 수 있습니다.`);
  if (!voiceOf(id).clones.length) { fs.rmSync(dirOf(id), {recursive: true, force: true}); return null; }
  change(id, () => ({original: null}));
  for (const name of fs.readdirSync(dirOf(id))) if (name !== 'voice.json') fs.rmSync(path.join(dirOf(id), name), {force: true});
  return shownNow(id);
});

/* ───────── 읽기 ───────── */

/** 이 목소리로 읽을 수 있는지. 돈이 나가기 전에 본다 */
export function assertReader(id: string, {maker, model}: Reader) {
  const v = voiceOf(id), c = v.clones.find((x) => x.maker === maker && (x.model === null || x.model === model));
  if (!c || !c.remote || c.state !== 'ready') throw new AppError('not_ready', `“${v.name}” 목소리를 아직 ${NAME[maker]}에서 쓸 수 없습니다`, '왼쪽 메뉴의 목소리에서 상태를 확인하거나 다른 목소리를 골라 주세요.');
  return {remote: c.remote, key: keyFor(maker)};
}

/**
 * 한 문장을 읽어 44.1kHz 소리로 돌려준다. 앞의 문장까지는 이미 저장되어 있다. 다른 회사나 기본 목소리로 저절로 넘기지 않는다.
 * 요금이 나갔을 수 있는 실패는 스스로 다시 시키지 않는다. 다시 할지는 이용자가 정한다.
 */
export async function speakMine(text: string, {id, ...reader}: Reader & {id: string}, {project, task, signal}: {project: string | null; task: string; signal: AbortSignal}): Promise<{samples: Float32Array; rate: number}> {
  const {maker, model} = reader, {remote, key} = assertReader(id, reader), started = Date.now();
  assertPaid(reader);
  const count = (ok: boolean, spoken: Pick<Spoken, 'tokens'> | null, seconds?: number) => record({
    project, tool: maker, task, role: null, ok, count: 1, chars: text.length, took: (Date.now() - started) / 1000, ...(seconds !== undefined && {seconds}),
    ...(spoken?.tokens && {models: {[model]: {...spoken.tokens, cache_read: 0, cache_write: 0}}}),
    // Qwen이 토큰 수를 주지 않으면 금액을 모른다고 적는다
    ...(spoken && (maker === 'elevenlabs' ? {est_usd: usdToSpeak(reader, text.length)} : spoken.tokens && {est_usd: usdOfSpoken(spoken.tokens.input, spoken.tokens.output)})),
  });
  for (let tries = 0; ; ) {
    let spoken: Spoken | null = null;
    try {
      spoken = await DOOR[maker].speak({text, remote, model, key, signal, most: LIMITS.spokenSize});
      const {samples, rate} = await opened(spoken), seconds = samples.length / rate, n = Math.max(3, text.replace(/\s/g, '').length);
      // 도중에 끊기거나 같은 말을 되풀이한 음성은 길이가 글과 크게 다르다
      if (seconds < n * LIMITS.perLetter[0] || seconds > n * LIMITS.perLetter[1] + 3) throw new SpeakTrouble('broken', 'yes');
      count(true, spoken, seconds);
      return {samples, rate};
    } catch (e) {
      if (signal.aborted) { if (!spoken) count(false, null); else count(true, spoken); throw signal.reason; }
      if (!(e instanceof SpeakTrouble)) { if (spoken) count(true, spoken); throw e; }
      if (e.why === 'minute' && tries < 2 && (e.wait ?? 20) <= 70) { tries++; await pause.wait(((e.wait ?? 20 * tries) + 1) * 1000, signal); continue; }
      if (e.paid !== 'no') count(e.paid === 'yes', spoken ?? (e.paid === 'yes' ? e : null));
      if (e.why === 'gone') setClone(id, maker, {state: 'lost'});
      console.error(`${NAME[maker]} 읽기: ${e.why}`);
      throw errorOf(e, maker, {money: true});
    }
  }
}
/** 받은 것을 풀어 본다. 풀리지 않으면 쓸 수 없는 음성이다 */
async function opened({bytes, type}: Spoken) {
  fs.mkdirSync(TEMP, {recursive: true});
  const temp = path.join(TEMP, `got-${randomBytes(4).toString('hex')}`), from = `${temp}.${type}`, to = `${temp}.out.wav`;
  try {
    fs.writeFileSync(from, bytes);
    await ff('ffmpeg', ['-y', '-v', 'error', '-i', from, '-map', '0:a:0', '-ar', String(RATE), '-ac', '1', '-c:a', 'pcm_s16le', to]).catch((e: unknown) => { throw isFull(e) ? e : new SpeakTrouble('broken', 'yes'); });
    const wav = openWav(to);
    try { return {samples: wav.read(0, wav.frames)[0], rate: wav.rate}; } finally { wav.close(); }
  } finally { for (const f of [from, to]) fs.rmSync(f, {force: true}); }
}
/** 만든 목소리를 들어 보는 짧은 음성 */
export const TRY = '안녕하세요. 이 목소리로 대본을 처음부터 끝까지 읽어 드립니다.';
export const tryFile = (id: string, {maker, model}: Reader) => path.join(dirOf(id), `try-${maker}-${model}.wav`);
