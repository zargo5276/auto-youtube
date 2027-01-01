import {RenderInternals} from '@remotion/renderer';

/** Remotion에 든 ffmpeg와 ffprobe를 켠다. 따로 설치하지 않아도 된다 */
export async function ff(bin: 'ffmpeg' | 'ffprobe', args: string[]) {
  const {stdout, stderr} = await RenderInternals.callFf({bin, args, indent: false, logLevel: 'error', binariesDirectory: null, cancelSignal: undefined});
  return {stdout: String(stdout), stderr: String(stderr)};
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

/** 풀어낸 화면을 모아 두지 않고 흘려받는다. signal이 끊기면 ffmpeg도 끈다 */
export async function ffStream(args: string[], signal: AbortSignal, each: (chunk: Buffer) => void) {
  signal.throwIfAborted();
  const task = RenderInternals.callFf({bin: 'ffmpeg', args, indent: false, logLevel: 'error', binariesDirectory: null, cancelSignal: undefined, options: {buffer: false, stdin: 'ignore'}}), kill = () => void task.kill('SIGKILL');
  let errors = '';
  task.stderr!.on('data', (b: Buffer) => { errors = (errors + b.toString()).slice(-4000); });
  signal.addEventListener('abort', kill, {once: true});
  // 끝을 먼저 기다리기 시작해야, 읽는 사이에 실패해도 놓치지 않는다
  const ended = task.then(() => null, (e: Error) => e);
  try {
    for await (const chunk of task.stdout!) each(chunk as Buffer);
  } catch (e) { kill(); await ended; signal.throwIfAborted(); throw e; } finally { signal.removeEventListener('abort', kill); }
  const failed = await ended;
  signal.throwIfAborted();
  if (failed) throw new Error(`ffmpeg: ${errors || failed.message}`);
}
