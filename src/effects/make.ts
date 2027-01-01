import fs from 'node:fs';
import path from 'node:path';
import {loudest, Meter, writeWav} from '../server/loudness.ts';

/**
 * 기본 효과음 넷을 계산으로 만든다. 남의 소리를 쓰지 않아 저장소에 함께 둘 수 있다.
 * 만드는 법: node src/effects/make.ts. 같은 코드는 늘 같은 파일을 낸다
 */
const RATE = 48000, TOP = 0.5, {PI, sin, exp, min, max} = Math;
/** 늘 같은 잡음 */
function noise(seed: number) { let s = seed; return () => { s = (s * 1664525 + 1013904223) >>> 0; return (s / 2 ** 31) - 1; }; }
/** 가운데 높이(Hz)가 바뀌는 띠 거르개 */
function band(q: number) { let low = 0, mid = 0; return (x: number, hz: number) => { const f = 2 * sin((PI * min(hz, RATE / 6)) / RATE), high = x - low - q * mid; mid += f * high; low += f * mid; return mid; }; }
/** 0에서 부드럽게 올라 끝에서 0으로 내려온다 */
const edges = (t: number, long: number, up: number, down: number) => { const a = min(1, t / up), z = min(1, max(0, long - t) / down); return (0.5 - 0.5 * Math.cos(PI * a)) * (0.5 - 0.5 * Math.cos(PI * z)); };

const SOUNDS: Record<string, [seconds: number, make: () => (t: number) => number]> = {
  /** 톡: 나무를 손끝으로 두드리는 짧은 소리. 높이가 빨리 내려온다 */
  tok: [0.16, () => { let turn = 0; const n = noise(7), b = band(0.5); return (t) => { turn += (2 * PI * (520 + 420 * exp(-t / 0.012))) / RATE; return edges(t, 0.16, 0.002, 0.05) * (exp(-t / 0.028) * sin(turn) + 0.5 * exp(-t / 0.004) * b(n(), 1800)); }; }],
  /** 둥: 낮은 북. 작은 스피커에서도 들리게 두 배, 세 배 높이를 조금 섞는다 */
  dung: [1.2, () => { let turn = 0; return (t) => { turn += (2 * PI * (74 + 34 * exp(-t / 0.05))) / RATE; return edges(t, 1.2, 0.006, 0.4) * (exp(-t / 0.3) * sin(turn) + 0.4 * exp(-t / 0.16) * sin(2 * turn) + 0.18 * exp(-t / 0.08) * sin(3 * turn)); }; }],
  /** 펜: 형광펜으로 한 번 긋는 소리. 종이의 결만큼 조금씩 떨린다 */
  pen: [0.6, () => { const n = noise(21), g = noise(5), b = band(0.9); let grain = 0; return (t) => { grain += (g() - grain) * 0.004; return edges(t, 0.6, 0.06, 0.2) * (0.75 + 6 * grain) * b(n(), 2300 + 900 * t) * 0.9; }; }],
  /** 휙: 바람처럼 커졌다 작아진다 */
  whoosh: [0.8, () => { const n = noise(3), b = band(0.8); return (t) => { const p = t / 0.8, swell = sin(PI * p ** 0.8) ** 2; return edges(t, 0.8, 0.12, 0.25) * swell * b(n(), 350 + 1300 * sin(PI * p)); }; }],
};

const table: Record<string, {seconds: number; lufs: number}> = {};
for (const [id, [seconds, make]] of Object.entries(SOUNDS)) {
  const at = make(), wave = Float32Array.from({length: Math.round(seconds * RATE)}, (_, i) => at(i / RATE)), most = wave.reduce((n, x) => max(n, Math.abs(x)), 0);
  for (let i = 0; i < wave.length; i++) wave[i]! *= TOP / most;
  const out = writeWav(path.join(import.meta.dirname, `${id}.wav`), RATE, 1), meter = new Meter(RATE);
  out.write(wave); out.close();
  meter.push(wave); meter.flush();
  table[id] = {seconds, lufs: Math.round(loudest(meter.parts)! * 100) / 100};
}
fs.writeFileSync(path.join(import.meta.dirname, 'table.json'), JSON.stringify(table, null, 2) + '\n');
console.log(table);
