import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {after, test} from 'node:test';
import {checkFile} from '../src/server/check.ts';
import {ff} from '../src/server/ffmpeg.ts';
import {ROOT} from '../src/server/files.ts';

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'check-'));
after(() => fs.rmSync(tmp, {recursive: true}));
/** 4초짜리 시험 영상. sound는 tone의 종류 */
async function film(name: string, size: string, sound: string | null) {
  const file = path.join(tmp, `${name}.mp4`), wav = path.join(tmp, `${name}.wav`), still = path.join(tmp, 'still.png');
  // 큰 사진을 장마다 다시 푸는 데 시간이 다 들어, 한 번만 줄여 둔다
  if (!fs.existsSync(still)) await ff('ffmpeg', ['-y', '-v', 'error', '-i', path.join(ROOT, 'samples/space-sandwich/assets/s65-20428.jpg'), '-vf', 'scale=1920:1080', still]);
  if (sound) fs.writeFileSync(wav, tone(sound));
  await ff('ffmpeg', ['-y', '-v', 'error', '-loop', '1', '-framerate', '30', '-t', '4', '-i', still, ...(sound ? ['-i', wav, '-c:a', 'aac'] : []),
    '-vf', `scale=${size.replace('x', ':')}:out_range=tv,format=yuv420p`, '-pix_fmt', 'yuv420p', '-c:v', 'libx264', '-preset', 'ultrafast', '-colorspace', 'bt709', '-color_primaries', 'bt709', '-color_trc', 'bt709', file]);
  return file;
}
/** 4초짜리 1000Hz 소리. 'good', 'quiet', 'gap'(1초부터 2.5초까지 무음) */
function tone(kind: string) {
  const rate = 48000, n = rate * 4, b = Buffer.alloc(44 + n * 2);
  b.write('RIFF', 0); b.writeUInt32LE(36 + n * 2, 4); b.write('WAVEfmt ', 8); b.writeUInt32LE(16, 16); b.writeUInt16LE(1, 20); b.writeUInt16LE(1, 22);
  b.writeUInt32LE(rate, 24); b.writeUInt32LE(rate * 2, 28); b.writeUInt16LE(2, 32); b.writeUInt16LE(16, 34); b.write('data', 36); b.writeUInt32LE(n * 2, 40);
  for (let i = 0; i < n; i++) {
    const t = i / rate, on = kind === 'quiet' ? 0.03 : kind === 'gap' && t > 1 && t < 2.5 ? 0 : 0.28;
    b.writeInt16LE(Math.round(Math.sin(2 * Math.PI * 1000 * t) * on * 32767), 44 + i * 2);
  }
  return b;
}
const checks = async (file: string, frames = 120) => (await checkFile(file, 'landscape', frames)).problems.map((p) => p.check);
test('완성 파일: 바른 것은 통과하고 틀린 것은 저마다 잡힌다', async () => {
  const good = await film('good', '1920x1080', 'good');
  assert.deepEqual(await checks(good), []);
  assert.deepEqual(await checks(good, 150), ['길이']);
  assert.deepEqual(await checks(await film('small', '1280x720', 'good')), ['해상도']);
  assert.deepEqual(await checks(await film('quiet', '1920x1080', 'quiet')), ['소리 크기']);
  assert.deepEqual(await checks(await film('gap', '1920x1080', 'gap')), ['무음']);
  assert.deepEqual(await checks(await film('mute', '1920x1080', null)), ['소리']);
});
