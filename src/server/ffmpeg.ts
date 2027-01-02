import {RenderInternals} from '@remotion/renderer';
import fs from 'node:fs';
import {quietEnv} from './env.ts';

/** 비밀 값을 물려주지 않는다. macOS에서는 Remotion이 폴더를 하나 알려 줘야 해서, 그곳에서는 이것을 비워 둔다 */
const APART = () => (process.platform === 'darwin' ? {} : {env: quietEnv(), extendEnv: false});

/** 받는 색 형식. 리눅스의 Chrome은 밝기를 0~255로 적어 yuvj420p로 나온다. 파일에 그렇게 적혀 있어 재생기는 같은 색으로 보인다 */
export const COLORS = ['yuv420p', 'yuvj420p'];
/** 메모리가 모자라면 서버가 아니라 이 프로그램이 먼저 꺼지게 한다. 리눅스에서만 있는 파일이고, 막힌 곳이면 그대로 둔다 */
const firstToGo = (pid: number | undefined) => { if (process.platform === 'linux' && pid) try { fs.writeFileSync(`/proc/${pid}/oom_score_adj`, '1000'); } catch { /* 이미 끝났거나 막혀 있다 */ } };

/** 정한 시간 안에 끝나지 않아 껐다. 올린 파일이 일부러 오래 걸리게 만들어졌을 수 있다 */
export class TooSlow extends Error {}
/** Remotion에 든 ffmpeg와 ffprobe를 켠다. 따로 설치하지 않아도 된다. signal이 끊기거나 seconds가 지나면 그 프로그램도 끈다 */
export async function ff(bin: 'ffmpeg' | 'ffprobe', args: string[], {signal, seconds}: {signal?: AbortSignal; seconds?: number} = {}) {
  signal?.throwIfAborted();
  const task = RenderInternals.callFf({bin, args, indent: false, logLevel: 'error', binariesDirectory: null, cancelSignal: undefined, options: APART()}), kill = () => void task.kill('SIGKILL');
  firstToGo(task.pid);
  let slow = false;
  const late = seconds === undefined ? null : setTimeout(() => { slow = true; kill(); }, seconds * 1000);
  signal?.addEventListener('abort', kill, {once: true});
  try {
    const {stdout, stderr} = await task;
    signal?.throwIfAborted();
    return {stdout: String(stdout), stderr: String(stderr)};
  } catch (e) {
    signal?.throwIfAborted();
    throw slow ? new TooSlow(`${bin}: ${seconds}초가 지나 껐습니다`) : e;
  } finally {
    if (late) clearTimeout(late);
    signal?.removeEventListener('abort', kill);
  }
}

export type Loudness = {input_i: string; input_tp: string; input_lra: string; input_thresh: string; target_offset: string};
export const TARGET = {lufs: -14, peak: -1.5};
const NORM = `loudnorm=I=${TARGET.lufs}:TP=${TARGET.peak}:LRA=11`;

export async function measureLoudness(file: string, before = ''): Promise<Loudness> {
  const {stderr} = await ff('ffmpeg', ['-hide_banner', '-i', file, '-vn', '-af', `${before}${NORM}:print_format=json`, '-f', 'null', '-']);
  return JSON.parse(stderr.slice(stderr.lastIndexOf('{'), stderr.lastIndexOf('}') + 1)) as Loudness;
}

/** 두 번에 나눠 소리 크기를 맞춘다. 먼저 재고, 그 값으로 고친다 */
export async function normalize(from: string, to: string) {
  // 완성 영상은 두 채널이다. 한 채널로 맞추면 완성본에서 3 LU 커진다
  const stereo = 'aformat=channel_layouts=stereo,';
  const m = await measureLoudness(from, stereo);
  await ff('ffmpeg', ['-y', '-v', 'error', '-i', from, '-af',
    `${stereo}${NORM}:measured_I=${m.input_i}:measured_TP=${m.input_tp}:measured_LRA=${m.input_lra}:measured_thresh=${m.input_thresh}:offset=${m.target_offset}:linear=true`,
    '-ar', '48000', to]);
}

/** 풀어낸 화면을 모아 두지 않고 흘려받는다. signal이 끊기거나 seconds가 지나면 ffmpeg도 끈다 */
export async function ffStream(args: string[], {signal, seconds}: {signal: AbortSignal; seconds: number}, each: (chunk: Buffer) => void) {
  signal.throwIfAborted();
  const task = RenderInternals.callFf({bin: 'ffmpeg', args, indent: false, logLevel: 'error', binariesDirectory: null, cancelSignal: undefined, options: {...APART(), buffer: false, stdin: 'ignore'}}), kill = () => void task.kill('SIGKILL');
  firstToGo(task.pid);
  let errors = '', slow = false;
  const late = setTimeout(() => { slow = true; kill(); }, seconds * 1000), tooSlow = () => new TooSlow(`ffmpeg: ${seconds}초가 지나 껐습니다`);
  task.stderr!.on('data', (b: Buffer) => { errors = (errors + b.toString()).slice(-4000); });
  signal.addEventListener('abort', kill, {once: true});
  // 끝을 먼저 기다리기 시작해야, 읽는 사이에 실패해도 놓치지 않는다
  const ended = task.then(() => null, (e: Error) => e);
  try {
    for await (const chunk of task.stdout!) each(chunk as Buffer);
  } catch (e) { kill(); await ended; signal.throwIfAborted(); throw slow ? tooSlow() : e; } finally { clearTimeout(late); signal.removeEventListener('abort', kill); }
  const failed = await ended;
  signal.throwIfAborted();
  if (slow) throw tooSlow();
  if (failed) throw new Error(`ffmpeg: ${errors || failed.message}`);
}
