import fs from 'node:fs';
import sherpa from 'sherpa-onnx-node';

/**
 * 음성 모델을 올려 읽는 일꾼. reader.ts가 따로 켠다. 모델을 내리는 길이 부품에 없어, 이 프로그램을 끄는 것이 메모리를 돌려주는 유일한 방법이다.
 * 자료 폴더와 비밀 값을 모른다. 글을 받아 소리만 돌려준다.
 */
export type ToRead = {id: number; text: string; config: object; how: {sid: number; speed: number; numSteps: number; extra: {lang: string}}};
export type FromChild = {id: number; samples: Float32Array; sampleRate: number} | {id: number; error: string};

// 메모리가 모자라면 서버가 아니라 이 프로그램이 먼저 꺼지게 한다. 리눅스에서만 있는 파일이다
if (process.platform === 'linux') try { fs.writeFileSync('/proc/self/oom_score_adj', '1000'); } catch { /* 막힌 상자에서도 읽기는 된다 */ }

let model: ReturnType<typeof sherpa.OfflineTts.createAsync> | null = null;
const stopped = new Set<number>();
process.on('message', async (m: ToRead | {stop: number}) => {
  if ('stop' in m) return void stopped.add(m.stop);
  const {id, text, config, how} = m, say = (answer: FromChild) => process.send!(answer);
  try {
    model ??= sherpa.OfflineTts.createAsync(config);
    const {samples, sampleRate} = await (await model).generateAsync({text, generationConfig: new sherpa.GenerationConfig(how), onProgress: () => !stopped.has(id)});
    say({id, samples, sampleRate});
  } catch (e) { model = null; say({id, error: e instanceof Error ? e.message : String(e)}); }
  stopped.delete(id);
});
// 서버가 꺼지면 함께 꺼진다
process.on('disconnect', () => process.exit(0));
