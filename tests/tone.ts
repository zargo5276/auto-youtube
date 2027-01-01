import {writeWav} from '../src/server/loudness.ts';

/** 시험용 소리는 모두 계산으로 만든다. 음성은 1000Hz, 음악은 250Hz라 섞은 뒤에도 따로 잴 수 있다 */
export const VOICE_HZ = 1000, SONG_HZ = 250;
export function toneFile(file: string, seconds: number, hz: number, level: (t: number) => number = () => 0.25, rate = 48000, channels: 1 | 2 = 1) {
  const out = writeWav(file, rate, channels);
  for (let at = 0, n = Math.round(seconds * rate); at < n; at += rate) out.write(Float32Array.from({length: Math.min(rate, n - at)}, (_, i) => level((at + i) / rate) * Math.sin((2 * Math.PI * hz * (at + i)) / rate)));
  out.close();
  return file;
}
/** 0.1초 칸마다 그 높이의 세기(진폭) */
export function amplitudes(wave: Float32Array, rate: number, hz: number, size = rate / 10) {
  return Array.from({length: Math.floor(wave.length / size)}, (_, k) => {
    let a = 0, b = 0;
    for (let i = 0; i < size; i++) { const w = (2 * Math.PI * hz * i) / rate, x = wave[k * size + i]!; a += x * Math.cos(w); b += x * Math.sin(w); }
    return (2 * Math.hypot(a, b)) / size;
  });
}
