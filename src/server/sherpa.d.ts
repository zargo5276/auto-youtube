declare module 'sherpa-onnx-node' {
  type Audio = {samples: Float32Array; sampleRate: number};
  class OfflineTts {
    constructor(config: object);
    static createAsync(config: object): Promise<OfflineTts>;
    generate(request: {text: string; generationConfig: GenerationConfig}): Audio;
    /** onProgress가 거짓을 돌려주면 멈춘다 */
    generateAsync(request: {text: string; generationConfig: GenerationConfig; onProgress?: (info: {progress: number}) => boolean}): Promise<Audio>;
  }
  class GenerationConfig {
    constructor(options: {sid: number; speed: number; numSteps: number; extra: {lang: string}});
  }
  const sherpa: {
    OfflineTts: typeof OfflineTts;
    GenerationConfig: typeof GenerationConfig;
    readWave(file: string): Audio;
    writeWave(file: string, audio: Audio): void;
  };
  export default sherpa;
}
