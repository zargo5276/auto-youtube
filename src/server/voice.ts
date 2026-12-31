import {randomBytes} from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import sherpa from 'sherpa-onnx-node';
import {ff, normalize} from './ffmpeg.ts';
import {AppError, DATA, editPart, patchProject, print, projectDir, readBefore, readPart, readProject, readSettings, sha256} from './files.ts';
import {tell, whileWriting, type Work} from './jobs.ts';
import {reviewScript, splitScenes} from './story.ts';
import {record} from './usage.ts';
import {printScript, printVoice, readingOf, VOICE} from './view.ts';

const NAME = VOICE.model;
const MODEL = path.join(DATA, 'models', NAME);
const SETTING = {speed: VOICE.speed, numSteps: VOICE.numSteps};
/** 앞뒤의 조용한 부분은 이만큼만 남긴다(초). 구절 사이의 쉼은 편집표가 정한다 */
const EDGE = VOICE.edge, QUIET = 0.01;

export const hasVoiceModel = () => fs.existsSync(MODEL);
function openModel() {
  if (!hasVoiceModel()) throw new Error(`음성 모델이 없습니다. https://github.com/k2-fsa/sherpa-onnx/releases/download/tts-models/${NAME}.tar.bz2 를 받아 ${path.dirname(MODEL)}에 푸세요`);
  return new sherpa.OfflineTts(config());
}
function config() {
  const at = (f: string) => path.join(MODEL, f);
  return {maxNumSentences: 1, model: {numThreads: 4, provider: 'cpu', supertonic: {
    durationPredictor: at('duration_predictor.int8.onnx'), textEncoder: at('text_encoder.int8.onnx'), vectorEstimator: at('vector_estimator.int8.onnx'),
    vocoder: at('vocoder.int8.onnx'), ttsJson: at('tts.json'), unicodeIndexer: at('unicode_indexer.bin'), voiceStyle: at('voice.bin'),
  }}};
}

class Silent extends Error {}
export function trim(samples: Float32Array, rate: number) {
  const loud = (s: number) => Math.abs(s) > QUIET, edge = Math.round(EDGE * rate);
  const first = samples.findIndex(loud);
  if (first < 0) throw new Silent('소리가 없는 음성이 나왔습니다');
  return samples.slice(Math.max(0, first - edge), samples.findLastIndex(loud) + edge);
}

/** 예비 방식(make)에서 문장마다 음성을 만든다. 글과 목소리가 그대로면 전에 만든 것을 쓴다 */
export function speak(lines: {id: string; text: string}[], voice: number, folder: string) {
  fs.mkdirSync(folder, {recursive: true});
  let model: ReturnType<typeof openModel> | undefined;
  return lines.map(({id, text}) => {
    const file = `${sha256(JSON.stringify([NAME, SETTING, EDGE, voice, text])).slice(0, 16)}.wav`, full = path.join(folder, file);
    if (!fs.existsSync(full)) {
      model ??= openModel();
      const {samples, sampleRate} = model.generate({text, generationConfig: new sherpa.GenerationConfig({sid: voice, ...SETTING, extra: {lang: 'ko'}})});
      sherpa.writeWave(`${full}.part`, {samples: trim(samples, sampleRate), sampleRate});
      fs.renameSync(`${full}.part`, full);
    }
    const {samples, sampleRate} = sherpa.readWave(full);
    return {id, text, file: full, seconds: samples.length / sampleRate};
  });
}

/** 문장의 음성을 편집표의 자리에 놓아 한 파일로 만들고 소리 크기를 맞춘다 */
export async function mixNarration(lines: {file: string; start: number}[], total: number, folder: string) {
  fs.mkdirSync(folder, {recursive: true});
  const waves = lines.map((l) => sherpa.readWave(l.file)), rate = waves[0]!.sampleRate, samples = new Float32Array(Math.ceil(total * rate) + rate);
  waves.forEach((w, i) => samples.set(w.samples, Math.round(lines[i]!.start * rate)));
  const raw = path.join(folder, 'raw.wav'), out = path.join(folder, 'narration.wav');
  sherpa.writeWave(raw, {samples: samples.subarray(0, Math.round(total * rate)), sampleRate: rate});
  await normalize(raw, out);
  fs.rmSync(raw);
  return out;
}

/* ───────── 문장마다 더빙 ───────── */

let opened: ReturnType<typeof sherpa.OfflineTts.createAsync> | null = null, turn: Promise<unknown> = Promise.resolve();
/** 한 번에 하나씩 한다. 메모리가 8GB라 모델을 하나만 올린다 */
function inTurn<T>(work: () => Promise<T>): Promise<T> {
  const mine = turn.then(work, work);
  turn = mine.catch(() => {});
  return mine;
}

const noModel = () => new AppError('not_ready', '음성 모델이 없습니다', 'data\\models 폴더에 음성 모델을 넣은 뒤 다시 시도해 주세요.');
/**
 * 글을 소리 파일로 만든다. 음성 서비스를 바꿔 끼울 자리는 이 함수 하나다.
 * 만드는 동안 서버가 다른 요청에 답할 수 있게 비동기로 부른다.
 */
const read = (text: string, speaker: number, file: string, signal?: AbortSignal) => inTurn(async () => {
  signal?.throwIfAborted();
  if (!hasVoiceModel()) throw noModel();
  opened ??= sherpa.OfflineTts.createAsync(config());
  const model = await opened.catch((e: unknown) => { opened = null; throw e; }), generationConfig = new sherpa.GenerationConfig({sid: speaker, ...SETTING, extra: {lang: 'ko'}});
  const {samples, sampleRate} = await model.generateAsync({text, generationConfig, onProgress: () => !signal?.aborted});
  signal?.throwIfAborted();
  const sound = trim(samples, sampleRate);
  // 읽는 사이에 영상 폴더가 옮겨졌으면 되살리지 않고 여기서 멈춘다
  if (!fs.existsSync(path.dirname(file))) fs.mkdirSync(path.dirname(file));
  sherpa.writeWave(`${file}.part`, {samples: sound, sampleRate});
  fs.renameSync(`${file}.part`, file);
  return sound.length / sampleRate;
});

const folderOf = (id: string) => path.join(projectDir(id), 'voice');

/** 속도와 높낮이를 적용한 파일. AI를 다시 부르지 않는다. 바꾸지 않았으면 만든 음성을 그대로 쓴다 */
async function tune(id: string, take: {id: string; file: string; seconds: number}, {speed, pitch}: {speed: number; pitch: number}) {
  const from = print(take.id, speed, pitch), dir = folderOf(id);
  if (speed === 1 && pitch === 0) return {file: take.file, seconds: take.seconds, from};
  const file = `${take.id}-${from.slice(0, 6)}.wav`, full = path.join(dir, file), rate = sherpa.readWave(path.join(dir, take.file)).sampleRate, up = 2 ** (pitch / 12);
  if (!fs.existsSync(full)) {
    const part = `${full.slice(0, -4)}.part.wav`;
    await ff('ffmpeg', ['-y', '-v', 'error', '-i', path.join(dir, take.file), '-af', `asetrate=${Math.round(rate * up)},aresample=${rate},atempo=${(speed / up).toFixed(6)}`, '-c:a', 'pcm_s16le', part]);
    fs.renameSync(part, full);
  }
  const {samples, sampleRate} = sherpa.readWave(full);
  return {file, seconds: samples.length / sampleRate, from};
}

/** 문장 하나를 읽어 음성에 더한다. 글이나 목소리가 바뀌었으면 앞의 음성은 버린다 */
async function readLine(id: string, lineId: string, signal?: AbortSignal) {
  const {voice} = readProject(id), line = readPart(id, 'script').lines.find((l) => l.id === lineId);
  if (!line) throw new AppError('not_found', '없는 문장입니다', '화면을 새로 고쳐 주세요.');
  const text = readingOf(line, readSettings().readings), from = printVoice(text, voice.speaker), old = readPart(id, 'voice').lines.find((v) => v.line_id === lineId), kept = old?.takes.filter((t) => t.from === from) ?? [];
  if (kept.length >= 3) throw new AppError('bad_input', '음성은 문장마다 3개까지 만들 수 있습니다', '만든 음성 가운데 하나를 골라 주세요.');
  const takeId = `${lineId}-${randomBytes(4).toString('hex')}`, file = `${takeId}.wav`, started = Date.now();
  const seconds = await read(text, voice.speaker, path.join(folderOf(id), file), signal).catch((e: unknown) => {
    if (!(e instanceof Silent)) throw e;
    throw new AppError('bad_input', `${lineId}번 문장에서 소리가 나오지 않았습니다`, '문장을 고치거나, 더빙에서 발음을 적어 주세요.');
  }), take = {id: takeId, file, seconds, from, made: new Date().toISOString()};
  record({project: id, tool: 'voice', task: 'dub', role: null, ok: true, count: 1, chars: text.length, seconds, took: (Date.now() - started) / 1000});
  const out = await tune(id, take, readProject(id).voice);
  editPart(id, 'voice', ({lines}) => {
    // 읽는 사이에 같은 문장을 또 읽었을 수 있다
    const now = lines.find((v) => v.line_id === lineId)?.takes.filter((t) => t.from === from).slice(-2) ?? [];
    return {lines: [...lines.filter((v) => v.line_id !== lineId), {line_id: lineId, takes: [...now, take], take: takeId, out}]};
  });
}

export async function retake(id: string, lineId: string) {
  await whileWriting(id, () => readLine(id, lineId));
  tell(id);
}

/** 문장에 쓸 음성을 고른다 */
export async function pickTake(id: string, lineId: string, takeId: string) {
  const take = readPart(id, 'voice').lines.find((v) => v.line_id === lineId)?.takes.find((t) => t.id === takeId);
  if (!take) throw new AppError('not_found', '없는 음성입니다', '화면을 새로 고쳐 주세요.');
  const out = await tune(id, take, readProject(id).voice);
  editPart(id, 'voice', ({lines}) => ({lines: lines.map((v) => (v.line_id === lineId ? {...v, take: takeId, out} : v))}));
}

/** 속도나 높낮이를 바꾸면 만든 음성을 모두 다시 맞춘다. 도는 사이에 또 바꾸면 새 값으로 다시 돈다 */
export const retune = (id: string) => whileWriting(id, async () => {
  for (const {line_id} of readPart(id, 'voice').lines) {
    const {voice} = readProject(id), now = readPart(id, 'voice').lines.find((v) => v.line_id === line_id), take = now?.takes.find((t) => t.id === now.take);
    if (!now || !take || now.out.from === print(take.id, voice.speed, voice.pitch)) continue;
    const out = await tune(id, take, voice);
    editPart(id, 'voice', ({lines}) => ({lines: lines.map((v) => (v.line_id === line_id && v.take === take.id ? {...v, out} : v))}));
  }
  tell(id);
});

/** 전체 더빙. 바뀐 문장만 검토하고, 나누고, 읽는다 */
export async function runDub(work: Work) {
  const {project: id, signal} = work, confirmed = readProject(id).confirmed;
  // Claude를 쓰기 전에 본다
  if (!hasVoiceModel()) throw noModel();
  if (confirmed.script?.from !== printScript(readPart(id, 'script').lines)) throw new AppError('not_ready', '대본을 확정하지 않았습니다', '남은 문장을 확인한 뒤 다시 시작해 주세요.');
  if (await reviewScript(work)) {
    patchProject(id, {confirmed: {...readProject(id).confirmed, script: null}});
    throw new AppError('not_ready', '검토에서 수정할 문장을 찾아 더빙을 멈췄습니다', '표시한 문장을 고치거나 그대로 사용을 누른 뒤 다시 시작해 주세요.');
  }
  await splitScenes(work);
  const {lines} = readPart(id, 'script'), isRead = (lineId: string) => {
    const line = readPart(id, 'script').lines.find((l) => l.id === lineId), v = readPart(id, 'voice').lines.find((x) => x.line_id === lineId);
    return !line || (v !== undefined && v.takes.find((t) => t.id === v.take)?.from === printVoice(readingOf(line, readSettings().readings), readProject(id).voice.speaker));
  };
  for (const [i, line] of lines.entries()) {
    signal.throwIfAborted();
    work.step('더빙', i, lines.length);
    if (!isRead(line.id)) await readLine(id, line.id, signal);
  }
  work.step('더빙', lines.length, lines.length);
  await retune(id);
  clean(id);
}

/** 쓰지 않는 음성 파일을 지운다 */
function clean(id: string) {
  // 되돌리면 돌아올 음성도 남긴다
  const used = new Set([...readPart(id, 'voice').lines, ...(readBefore(id)?.voice.lines ?? [])].flatMap((v) => [v.out.file, ...v.takes.map((t) => t.file)])), dir = folderOf(id);
  for (const name of fs.existsSync(dir) ? fs.readdirSync(dir) : []) if (!used.has(name)) fs.rmSync(path.join(dir, name), {force: true});
}

/** 목소리 견본. 한 번 만들면 다시 쓴다 */
export async function sample(speaker: number) {
  const file = path.join(DATA, 'cache', `voice-${speaker}.wav`);
  fs.mkdirSync(path.dirname(file), {recursive: true});
  if (!fs.existsSync(file)) await read('안녕하세요. 이 목소리로 대본을 처음부터 끝까지 읽어 드립니다.', speaker, file);
  return file;
}

const PER_SECOND = 20, waves = new Map<string, number[]>();
/** 타임라인에 그릴 문장마다의 소리 크기. 파일 이름이 같으면 내용도 같다 */
export const wavesOf = (id: string) => readPart(id, 'voice').lines.flatMap(({line_id, out}) => {
  const file = path.join(folderOf(id), out.file);
  if (!waves.has(file)) {
    if (!fs.existsSync(file)) return [];
    const {samples, sampleRate} = sherpa.readWave(file), size = Math.round(sampleRate / PER_SECOND);
    waves.set(file, Array.from({length: Math.ceil(samples.length / size)}, (_, i) => Math.round(samples.subarray(i * size, (i + 1) * size).reduce((n, s) => Math.max(n, Math.abs(s)), 0) * 100) / 100));
  }
  return [{line: line_id, levels: waves.get(file)!}];
});

export function voiceFile(id: string, lineId: string, takeId?: string) {
  const v = readPart(id, 'voice').lines.find((x) => x.line_id === lineId), file = takeId ? v?.takes.find((t) => t.id === takeId)?.file : v?.out.file;
  if (!file) throw new AppError('not_found', '음성이 없습니다', '음성을 다시 만들어 주세요.');
  return path.join(folderOf(id), file);
}
