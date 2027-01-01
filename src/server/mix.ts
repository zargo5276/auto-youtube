import fs from 'node:fs';
import path from 'node:path';
import type {Sound} from '../schema.ts';
import {isBasic} from '../sound.ts';
import {FPS} from '../video/input.ts';
import type {Piece} from '../video/sound.ts';
import {ff, TARGET} from './ffmpeg.ts';
import {AppError, ROOT} from './files.ts';
import {integrated, Meter, openWav, writeWav, type Wav} from './loudness.ts';
import {mixNarration} from './voice.ts';

/**
 * 음성, 음악, 효과음을 한 파일로 섞는다. 10초씩 읽고 써서 긴 영상도 메모리를 조금만 쓴다.
 * 언제 얼마나 크게 나는지는 미리보기와 같은 목록(video/sound.ts)을 따른다. 여기서는 전체를 -14 LUFS로 맞추고 넘치는 꼭대기만 누른다.
 * loudnorm은 꼭대기가 넘치면 전체의 크기를 출렁이게 바꿔 음성과 음악의 차이를 지키지 못한다
 */

export const RATE = 48000;
const CHUNK = RATE * 10, STEP = RATE / FPS, MOST_OFF = 1.5;
/** AAC로 압축하면 꼭대기가 조금 커진다. 그만큼 남긴다 */
const CEILING = 10 ** ((TARGET.peak - 0.7) / 20);

/** 소리 파일의 자리. 없으면 null */
export function soundFile(dir: string, sounds: Sound[], id: string) {
  const file = isBasic(id) ? path.join(ROOT, 'src/effects', `${id}.wav`) : path.join(dir, 'sounds', sounds.find((s) => s.id === id)?.file ?? '없음');
  return fs.existsSync(file) ? file : null;
}

/** 표본 사이의 꼭대기를 4배로 촘촘히 어림할 때 쓰는 값 */
const TAPS = 12, BETWEEN = [1, 2, 3].map((k) => Array.from({length: TAPS}, (_, i) => { const x = i - TAPS / 2 + 1 - k / 4, w = 0.5 + 0.5 * Math.cos((Math.PI * x) / (TAPS / 2)); return (x === 0 ? 1 : Math.sin(Math.PI * x) / (Math.PI * x)) * w; }));
/** 꼭대기가 오기 5ms 전부터 부드럽게 눌렀다가 0.1초에 걸쳐 되돌린다. 조각이 이어지는 곳에서도 상태를 잇는다 */
export class Limiter {
  static readonly LATE = RATE / 200 + TAPS;
  #ceiling; #left = new Float32Array(Limiter.LATE + TAPS); #right = new Float32Array(Limiter.LATE + TAPS); #need = new Float32Array(0); #env = 1; #sum = RATE / 200; #ring = new Float32Array(RATE / 200).fill(1); #at = 0;
  constructor(ceiling: number) { this.#ceiling = ceiling; }
  /** 넣은 만큼 돌려준다. 소리는 LATE만큼 늦게 나온다 */
  push(left: Float32Array, right: Float32Array): [Float32Array, Float32Array] {
    const {LATE} = Limiter, W = RATE / 200, back = LATE + TAPS, n = left.length, l = new Float32Array(back + n), r = new Float32Array(back + n);
    l.set(this.#left); r.set(this.#right); l.set(left, back); r.set(right, back);
    // need[i]는 l[i + back - TAPS / 2]를 넘치지 않게 할 값이다. 앞의 W개는 지난번 것이다
    const need = new Float32Array(W + n).fill(1), near = this.#ceiling * 0.6;
    need.set(this.#need.length ? this.#need : new Float32Array(W).fill(1));
    for (let i = 0; i < n; i++) {
      const at = i + back - TAPS / 2;
      let top = 0;
      for (const x of [l, r]) {
        const a = Math.abs(x[at]!), b = Math.abs(x[at + 1] ?? 0);
        if (a > top) top = a;
        if (a > near || b > near) for (const taps of BETWEEN) { let sum = 0; for (let k = 0; k < TAPS; k++) sum += x[at - TAPS / 2 + 1 + k]! * taps[k]!; if (Math.abs(sum) > top) top = Math.abs(sum); }
      }
      if (top > this.#ceiling) need[W + i] = this.#ceiling / top;
    }
    const out: [Float32Array, Float32Array] = [new Float32Array(n), new Float32Array(n)], release = 1 / (0.1 * RATE), queue: number[] = [];
    let head = 0;
    const add = (i: number) => { while (queue.length > head && need[queue.at(-1)!]! >= need[i]!) queue.pop(); queue.push(i); };
    for (let i = 1; i < W; i++) add(i);
    for (let i = 0; i < n; i++) {
      add(W + i);
      while (queue[head]! <= i) head++;
      // 앞으로 5ms 안의 가장 낮은 값으로 내려가고, 천천히 올라온다. 5ms 동안의 평균이라 꺾이지 않는다
      this.#env = Math.min(need[queue[head]!]!, this.#env + (1 - this.#env) * release);
      this.#sum += this.#env - this.#ring[this.#at]!; this.#ring[this.#at] = this.#env; this.#at = (this.#at + 1) % W;
      const g = Math.min(1, this.#sum / W), at = i + back - TAPS / 2 - W + 1;
      out[0][i] = l[at]! * g; out[1][i] = r[at]! * g;
    }
    // 더하고 빼며 쌓인 오차를 지운다
    this.#sum = this.#ring.reduce((s, x) => s + x, 0);
    this.#left = l.slice(-back); this.#right = r.slice(-back); this.#need = need.slice(-W);
    return out;
  }
  /** 나오는 소리가 늦는 표본 수 */
  static readonly DELAY = TAPS / 2 + RATE / 200 - 1;
}

/** 문장의 음성을 제자리에 놓아 48kHz 한 채널로. 한꺼번에 메모리에 올리지 않는다 */
async function voiceTrack(lines: {file: string; start: number}[], total: number, folder: string, signal?: AbortSignal) {
  const raw = path.join(folder, 'voice-raw.wav'), out = path.join(folder, 'voice-48k.wav');
  let rate = 0, at = 0, track: ReturnType<typeof writeWav> | null = null;
  try {
    for (const {file, start} of lines) {
      signal?.throwIfAborted();
      const wav = openWav(file);
      try {
        track ??= writeWav(raw, rate = wav.rate, 1);
        const from = Math.round(start * rate), end = Math.min(wav.frames, Math.round(total * rate) - from);
        if (from > at) { track.write(new Float32Array(from - at)); at = from; }
        const skip = at - from;
        for (let i = skip; i < end; i += CHUNK) { const n = Math.min(CHUNK, end - i); track.write(wav.read(i, n)[0]); at += n; }
      } finally { wav.close(); }
    }
    track?.close(); track = null;
    await ff('ffmpeg', ['-y', '-v', 'error', '-i', raw, '-ar', String(RATE), '-ac', '1', '-c:a', 'pcm_s16le', out]);
    return out;
  } finally { track?.close(); fs.rmSync(raw, {force: true}); }
}

export type Mixed = {file: string; /** 곡마다 말하는 동안의 음성과 음악의 실제 차이(LU) */ music: {sound: string; want: number; got: number}[]};
/** 음악과 효과음이 없으면 전과 똑같이 음성만 놓는다 */
export async function mixFilm({lines, total, folder, pieces, fileOf, signal}: {lines: {file: string; start: number; seconds: number}[]; total: number; folder: string; pieces: Piece[]; fileOf: (id: string) => string | null; signal?: AbortSignal}): Promise<Mixed> {
  if (!pieces.length) return {file: await mixNarration(lines, total, folder), music: []};
  fs.mkdirSync(folder, {recursive: true});
  const missing = pieces.find((p) => !fileOf(p.sound));
  if (missing) throw new AppError('not_ready', `${missing.kind === 'music' ? '음악' : '효과음'} 파일이 없습니다`, '편집의 소리에서 빼거나 다시 넣어 주세요.');
  const length = Math.round(total * RATE), voicePath = await voiceTrack(lines, total, folder, signal), out = path.join(folder, 'narration.wav'), open = new Map<string, Wav>();
  try {
    const voice = openWav(voicePath);
    open.set('voice', voice);
    for (const p of pieces) if (!open.has(p.sound)) { const wav = openWav(fileOf(p.sound)!); open.set(p.sound, wav); if (wav.rate !== RATE) throw new Error(`${p.sound}: ${wav.rate}Hz`); }
    /** 이 자리부터 n개를 더한다 */
    const add = (kind: Piece['kind'], from: number, n: number, left: Float32Array, right: Float32Array) => {
      for (const p of pieces) {
        if (p.kind !== kind) continue;
        const start = p.from * STEP, first = Math.max(from, start), last = Math.min(from + n, start + p.frames * STEP);
        if (last <= first) continue;
        const [l, r] = open.get(p.sound)!.read(p.trim * STEP + first - start, last - first);
        let frame = -1, a = 0, b = 0;
        for (let i = 0, at = first - start; i < l.length; i++, at++) {
          const f = Math.floor(at / STEP);
          if (f !== frame) { frame = f; a = p.gain(f); b = p.gain(f + 1); }
          const g = a + ((b - a) * (at - f * STEP)) / STEP;
          left[first - from + i]! += l[i]! * g; right[first - from + i]! += r[i]! * g;
        }
      }
    };
    /** 처음부터 끝까지 10초씩. 사이마다 서버가 다른 요청에 답한다 */
    const each = async (use: (left: Float32Array, right: Float32Array, voice: Float32Array, music: [Float32Array, Float32Array]) => void) => {
      for (let at = 0; at < length; at += CHUNK) {
        signal?.throwIfAborted();
        const n = Math.min(CHUNK, length - at), [said] = voice.read(at, n), music: [Float32Array, Float32Array] = [new Float32Array(n), new Float32Array(n)];
        add('music', at, n, ...music);
        const left = new Float32Array(n), right = new Float32Array(n);
        for (let i = 0; i < n; i++) { left[i] = said[i]! + music[0][i]!; right[i] = said[i]! + music[1][i]!; }
        add('effect', at, n, left, right);
        use(left, right, said, music);
        await new Promise(setImmediate);
      }
    };
    const whole = new Meter(RATE), said = new Meter(RATE), song = new Meter(RATE), hasMusic = pieces.some((p) => p.kind === 'music');
    await each((l, r, v, m) => { whole.push(l, r); if (hasMusic) { said.push(v); song.push(...m); } });
    const loud = integrated(whole.parts);
    let gain = loud === null ? 1 : 10 ** ((TARGET.lufs - loud) / 20);
    // 꼭대기를 누르면 조금 작아진다. 다시 재어 0.3 넘게 어긋나면 맞춘다
    for (let turn = 0; turn < 3; turn++) {
      const limiter = new Limiter(CEILING), meter = new Meter(RATE), file = writeWav(out, RATE, 2);
      let skip = Limiter.DELAY, left = length;
      const put = ([l, r]: [Float32Array, Float32Array]) => { const from = Math.min(skip, l.length), to = Math.min(l.length, from + left); skip -= from; left -= to - from; const a = l.subarray(from, to), b = r.subarray(from, to); file.write(a, b); meter.push(a, b); };
      try {
        await each((l, r) => { for (let i = 0; i < l.length; i++) { l[i]! *= gain; r[i]! *= gain; } put(limiter.push(l, r)); });
        put(limiter.push(new Float32Array(Limiter.DELAY), new Float32Array(Limiter.DELAY)));
      } finally { file.close(); }
      const now = integrated(meter.parts);
      if (now === null || Math.abs(now - TARGET.lufs) <= 0.3) break;
      gain *= 10 ** ((TARGET.lufs - now) / 20);
    }
    return {file: out, music: hasMusic ? apart(lines, pieces, said.parts, song.parts) : []};
  } finally { for (const wav of open.values()) wav.close(); fs.rmSync(voicePath, {force: true}); }
}

/** 섞은 소리에서 다시 잰다. 말하는 0.1초 칸 가운데 음악이 커지거나 작아지는 중이 아닌 곳만 본다 */
function apart(lines: {start: number; seconds: number}[], pieces: Piece[], said: number[], song: number[]) {
  const talk = said.map((_, i) => lines.some((l) => l.start <= i / 10 && l.start + l.seconds >= (i + 1) / 10)), voice = integrated(said.filter((_, i) => talk[i]));
  return [...new Set(pieces.filter((p) => p.kind === 'music').map((p) => p.sound))].flatMap((sound) => {
    const mine = pieces.filter((p) => p.sound === sound), level = integrated(song.filter((_, i) => talk[i] && mine.some((p) => { const f = (i / 10) * FPS - p.from; return f >= 0 && f + 3 <= p.frames && [f, f + 3].every((x) => Math.abs(p.gain(x) / p.level - 1) < 0.02); })));
    return voice === null || level === null ? [] : [{sound, want: mine[0]!.below, got: Math.round((voice - level) * 100) / 100}];
  });
}
/** 고른 차이에서 벗어난 곡 */
export const offOf = (music: Mixed['music']) => music.filter((m) => Math.abs(m.got - m.want) > MOST_OFF);

/** 음성 파일마다 잰 세기. 켜져 있는 동안만 기억한다 */
const known = new Map<string, number[]>();
/** 음성 전체의 크기(LUFS). 미리보기와 완성본이 음악의 크기를 여기에 맞춘다. key는 파일의 지문이다 */
export async function voiceLoudness(lines: {file: string; key: string}[], signal?: AbortSignal): Promise<number | null> {
  const parts: number[] = [];
  for (const {file, key} of lines) {
    signal?.throwIfAborted();
    const at = `${file} ${key}`;
    let mine = known.get(at);
    if (!mine) {
      const wav = openWav(file), meter = new Meter(wav.rate);
      try { for (let i = 0; i < wav.frames; i += wav.rate * 10) meter.push(...wav.read(i, Math.min(wav.rate * 10, wav.frames - i))); } finally { wav.close(); }
      meter.flush();
      known.set(at, mine = meter.parts);
      await new Promise(setImmediate);
    }
    parts.push(...mine);
  }
  return integrated(parts);
}
