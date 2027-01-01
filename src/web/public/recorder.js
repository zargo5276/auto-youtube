/* 마이크의 소리를 줄이거나 바꾸지 않고 그대로 넘긴다. 녹음은 recorder.ts가 모아 WAV로 만든다 */
class Recorder extends AudioWorkletProcessor {
  process([input]) {
    if (input[0]) this.port.postMessage(input[0].slice());
    return true;
  }
}
registerProcessor('recorder', Recorder);
