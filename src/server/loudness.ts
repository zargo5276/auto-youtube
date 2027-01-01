import fs from 'node:fs';

/** 소리 파일(WAV)을 조금씩 읽고, 들리는 크기(LUFS)를 잰다. 음성과 음악의 크기를 맞추는 계산이 모두 이것을 쓴다 */

/* ───────── WAV: 통째로 올리지 않고 필요한 곳만 읽는다 ───────── */

export type Wav = {rate: number; channels: number; frames: number; /** from번째 장부터 count장. 파일 밖은 0이고, 한 채널이면 양쪽에 같은 소리를 준다 */ read: (from: number, count: number) => [Float32Array, Float32Array]; close: () => void};
export function openWav(file: string): Wav {
  const fd = fs.openSync(file, 'r');
  try {
    const size = fs.fstatSync(fd).size, head = Buffer.alloc(12), chunk = Buffer.alloc(8), format = Buffer.alloc(16);
    fs.readSync(fd, head, 0, 12, 0);
    if (head.toString('latin1', 0, 4) !== 'RIFF' || head.toString('latin1', 8, 12) !== 'WAVE') throw new Error('WAV 파일이 아닙니다');
    let at = 12, data = 0, bytes = 0;
    while (at + 8 <= size && !data) {
      fs.readSync(fd, chunk, 0, 8, at);
      const name = chunk.toString('latin1', 0, 4), length = chunk.readUInt32LE(4);
      if (name === 'fmt ') fs.readSync(fd, format, 0, 16, at + 8);
      if (name === 'data') { data = at + 8; bytes = Math.min(length, size - data); }
      at += 8 + length + (length % 2);
    }
    const channels = format.readUInt16LE(2), rate = format.readUInt32LE(4), bits = format.readUInt16LE(14), step = (bits / 8) * channels;
    if (!data || ![1, 2].includes(channels) || ![16, 24].includes(bits)) throw new Error('읽을 수 없는 WAV 파일입니다');
    const frames = Math.floor(bytes / step), top = 2 ** (bits - 1);
    const read: Wav['read'] = (from, count) => {
      const left = new Float32Array(count), right = channels === 2 ? new Float32Array(count) : left, first = Math.max(0, from), last = Math.min(frames, from + count);
      if (last <= first) return [left, right];
      const raw = Buffer.allocUnsafe((last - first) * step);
      fs.readSync(fd, raw, 0, raw.length, data + first * step);
      const value = bits === 16 ? (i: number) => raw.readInt16LE(i) / top : (i: number) => raw.readIntLE(i, 3) / top;
      for (let i = 0, p = 0, to = first - from; i < last - first; i++, to++) { left[to] = value(p); p += bits / 8; if (channels === 2) { right[to] = value(p); p += bits / 8; } }
      return [left, right];
    };
    return {rate, channels, frames, read, close: () => fs.closeSync(fd)};
  } catch (e) {
    fs.closeSync(fd);
    throw e;
  }
}

/** 차례로 이어 쓰는 16비트 WAV */
export function writeWav(file: string, rate: number, channels: 1 | 2) {
  const fd = fs.openSync(file, 'w');
  let bytes = 0;
  fs.writeSync(fd, Buffer.alloc(44), 0, 44, 0);
  return {
    write(left: Float32Array, right: Float32Array = left) {
      const raw = Buffer.allocUnsafe(left.length * 2 * channels), put = (v: number, at: number) => raw.writeInt16LE(Math.max(-32768, Math.min(32767, Math.round(v * 32768))), at);
      for (let i = 0, p = 0; i < left.length; i++) { put(left[i]!, p); p += 2; if (channels === 2) { put(right[i]!, p); p += 2; } }
      fs.writeSync(fd, raw, 0, raw.length, 44 + bytes);
      bytes += raw.length;
    },
    close() {
      const b = Buffer.alloc(44);
      b.write('RIFF', 0); b.writeUInt32LE(36 + bytes, 4); b.write('WAVEfmt ', 8); b.writeUInt32LE(16, 16); b.writeUInt16LE(1, 20); b.writeUInt16LE(channels, 22);
      b.writeUInt32LE(rate, 24); b.writeUInt32LE(rate * 2 * channels, 28); b.writeUInt16LE(2 * channels, 32); b.writeUInt16LE(16, 34); b.write('data', 36); b.writeUInt32LE(bytes, 40);
      fs.writeSync(fd, b, 0, 44, 0);
      fs.closeSync(fd);
    },
  };
}

/* ───────── 들리는 크기: ITU-R BS.1770의 거르개와 문턱 ───────── */

type Filter = {b: [number, number, number]; a: [number, number]};
/** 표준은 48kHz의 값만 준다. 다른 표본 수에서도 같은 모양이 되게 계산한다(libebur128과 같은 식) */
function filtersOf(rate: number): [Filter, Filter] {
  const shelf = (): Filter => { const k = Math.tan((Math.PI * 1681.974450955533) / rate), q = 0.7071752369554196, vh = 10 ** (3.999843853973347 / 20), vb = vh ** 0.4996667741545416, a0 = 1 + k / q + k * k; return {b: [(vh + (vb * k) / q + k * k) / a0, (2 * (k * k - vh)) / a0, (vh - (vb * k) / q + k * k) / a0], a: [(2 * (k * k - 1)) / a0, (1 - k / q + k * k) / a0]}; };
  const low = (): Filter => { const k = Math.tan((Math.PI * 38.13547087602444) / rate), q = 0.5003270373238773, a0 = 1 + k / q + k * k; return {b: [1, -2, 1], a: [(2 * (k * k - 1)) / a0, (1 - k / q + k * k) / a0]}; };
  return [shelf(), low()];
}
const lufs = (energy: number) => -0.691 + 10 * Math.log10(energy);
const mean = (all: number[]) => all.reduce((n, x) => n + x, 0) / all.length;

/** 0.1초마다의 세기를 모은다. 문장마다 따로 재고 이어 붙여도 된다 */
export class Meter {
  /** 0.1초 칸마다 두 채널을 더한 세기 */
  readonly parts: number[] = [];
  #size: number; #sum = 0; #n = 0; #filters; #state = [new Float64Array(4), new Float64Array(4)];
  constructor(rate: number) { this.#size = Math.round(rate / 10); this.#filters = filtersOf(rate); }
  push(left: Float32Array, right: Float32Array = left) {
    const [{b: p, a: q}, {a: r}] = this.#filters, one = left === right;
    for (let i = 0; i < left.length; i++) {
      let sum = 0;
      for (let c = 0; c < (one ? 1 : 2); c++) {
        // 뒤집은 직접형 II. 상태는 거르개마다 둘이다
        const s = this.#state[c]!, x = (c ? right : left)[i]!, y = p[0] * x + s[0]!, z = y + s[2]!;
        s[0] = p[1] * x - q[0] * y + s[1]!; s[1] = p[2] * x - q[1] * y; s[2] = -2 * y - r[0] * z + s[3]!; s[3] = y - r[1] * z;
        sum += z * z;
      }
      this.#sum += one ? sum * 2 : sum;
      if (++this.#n === this.#size) this.flush();
    }
  }
  /** 다 찬 칸이 아니어도 적는다. 짧은 소리의 끝에서 쓴다 */
  flush() { if (!this.#n) return; this.parts.push(this.#sum / this.#size); this.#sum = this.#n = 0; }
}
/** 0.4초 창의 세기. 짧은 소리는 뒤가 조용한 것으로 본다 */
const windows = (parts: number[]) => (parts.length < 4 ? [parts.reduce((n, x) => n + x, 0) / 4] : Array.from({length: parts.length - 3}, (_, i) => mean(parts.slice(i, i + 4))));
/** 전체의 들리는 크기. 조용한 곳은 빼고 잰다. 소리가 없으면 null이다 */
export function integrated(parts: number[]): number | null {
  const loud = windows(parts).filter((e) => e > 0 && lufs(e) > -70);
  if (!loud.length) return null;
  const gate = lufs(mean(loud)) - 10;
  return lufs(mean(loud.filter((e) => lufs(e) > gate)));
}
/** 가장 크게 들리는 0.4초. 효과음처럼 짧은 소리는 이것으로 잰다 */
export function loudest(parts: number[]): number | null {
  const most = Math.max(0, ...windows(parts));
  return most > 0 && lufs(most) > -70 ? lufs(most) : null;
}

/** 10초씩 읽어 잰다. 그 사이 서버가 다른 요청에 답한다 */
export async function measureWav(file: string, signal?: AbortSignal) {
  const wav = openWav(file);
  try {
    const meter = new Meter(wav.rate), step = wav.rate * 10;
    for (let at = 0; at < wav.frames; at += step) { signal?.throwIfAborted(); meter.push(...wav.read(at, Math.min(step, wav.frames - at))); await new Promise(setImmediate); }
    meter.flush();
    return {seconds: wav.frames / wav.rate, parts: meter.parts};
  } finally { wav.close(); }
}
