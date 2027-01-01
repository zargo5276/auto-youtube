/** 브라우저에서 마이크를 녹음해 WAV로 만든다. 소음 제거와 자동 음량은 목소리를 바꾸므로 끈다 */

export type Recording = {file: File; seconds: number};
export type MicTrouble = 'denied' | 'none' | 'broken';
const troubleOf = (e: unknown): MicTrouble => (e instanceof DOMException && ['NotAllowedError', 'SecurityError'].includes(e.name) ? 'denied' : e instanceof DOMException && ['NotFoundError', 'OverconstrainedError'].includes(e.name) ? 'none' : 'broken');

function wavOf(blocks: Float32Array[], rate: number) {
  const n = blocks.reduce((sum, b) => sum + b.length, 0), view = new DataView(new ArrayBuffer(44 + n * 2)), text = (at: number, s: string) => { for (let i = 0; i < s.length; i++) view.setUint8(at + i, s.charCodeAt(i)); };
  text(0, 'RIFF'); view.setUint32(4, 36 + n * 2, true); text(8, 'WAVEfmt '); view.setUint32(16, 16, true); view.setUint16(20, 1, true); view.setUint16(22, 1, true);
  view.setUint32(24, rate, true); view.setUint32(28, rate * 2, true); view.setUint16(32, 2, true); view.setUint16(34, 16, true); text(36, 'data'); view.setUint32(40, n * 2, true);
  let at = 44;
  for (const b of blocks) for (const s of b) { view.setInt16(at, Math.max(-32768, Math.min(32767, Math.round(s * 32768))), true); at += 2; }
  return new File([view], 'recording.wav', {type: 'audio/wav'});
}

/** onLevel은 지금 크기(0~1)와 지난 시간(초)을 1초에 열 번쯤 준다. most초가 되면 저절로 끝낸다. onLost는 마이크가 빠진 것이다 */
export async function startRecording({most, onLevel, onEnd}: {most: number; onLevel: (level: number, seconds: number) => void; onEnd: () => void}): Promise<{stop: () => Promise<Recording>; cancel: () => void} | MicTrouble> {
  let stream: MediaStream | null = null, context: AudioContext | null = null;
  const close = () => { for (const t of stream?.getTracks() ?? []) t.stop(); void context?.close().catch(() => {}); };
  try {
    stream = await navigator.mediaDevices.getUserMedia({audio: {echoCancellation: false, noiseSuppression: false, autoGainControl: false, channelCount: 1}});
    // 무선 이어폰은 통화 품질(8~16kHz)로 들어온다. 브라우저가 48kHz로 늘리기 전의 값으로 담아야 녹음 품질을 바르게 잰다
    const own = stream.getAudioTracks()[0]?.getSettings().sampleRate;
    try { context = new AudioContext(own ? {sampleRate: Math.min(48000, own)} : {}); } catch { context = new AudioContext(); }
    await context.audioWorklet.addModule('/recorder.js');
    await context.resume();
    const from = context.createMediaStreamSource(stream), node = new AudioWorkletNode(context, 'recorder', {numberOfOutputs: 0}), blocks: Float32Array[] = [], {sampleRate} = context;
    let frames = 0, top = 0, told = 0, over = false;
    const end = () => { if (!over) { over = true; onEnd(); } };
    node.port.onmessage = ({data}: MessageEvent<Float32Array>) => {
      if (over) return;
      blocks.push(data);
      frames += data.length;
      for (const s of data) top = Math.max(top, Math.abs(s));
      if (frames - told >= sampleRate / 10) { onLevel(top, frames / sampleRate); told = frames; top = 0; }
      if (frames / sampleRate >= most) end();
    };
    // 녹음하는 사이 마이크를 뽑으면 거기까지를 녹음으로 둔다
    for (const t of stream.getTracks()) t.onended = end;
    from.connect(node);
    return {stop: async () => { over = true; close(); return {file: wavOf(blocks, sampleRate), seconds: frames / sampleRate}; }, cancel: () => { over = true; close(); }};
  } catch (e) {
    close();
    return troubleOf(e);
  }
}
