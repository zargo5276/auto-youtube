/**
 * 가려진 창에서는 브라우저가 시계(setTimeout)를 1초에 한 번, 1분 뒤부터는 1분에 한 번만 울리고 그리기 신호(requestAnimationFrame)는 아예 멈춘다.
 * 영상을 그리는 부품이 그 시계를 기다려 1분에 한 장도 그리지 못한다(2027-01-02에 재 봄). 일꾼(Worker)의 시계는 느려지지 않으므로 그것으로 잰다.
 * 영상을 그리는 숨은 화면(render.tsx)에서만 쓴다.
 */
export function keepTime() {
  const url = URL.createObjectURL(new Blob(['onmessage = ({data: [id, ms]}) => setTimeout(() => postMessage(id), ms)'], {type: 'text/javascript'})), worker = new Worker(url);
  URL.revokeObjectURL(url);
  const waiting = new Map<number, () => void>(), stopReal = window.clearTimeout.bind(window), drawReal = window.requestAnimationFrame.bind(window), cancelReal = window.cancelAnimationFrame.bind(window);
  // 진짜 시계의 번호와 겹치지 않게 큰 수에서 시작한다
  let last = 2 ** 40;
  const after = (run: () => void, ms: number) => { const id = ++last; waiting.set(id, run); worker.postMessage([id, ms]); return id; };
  worker.onmessage = ({data}: MessageEvent<number>) => { const run = waiting.get(data); waiting.delete(data); run?.(); };
  window.setTimeout = ((run: TimerHandler, ms?: number, ...all: unknown[]) => after(() => { if (typeof run === 'function') run(...all); }, Number(ms) || 0)) as typeof window.setTimeout;
  window.clearTimeout = (id) => { if (!waiting.delete(Number(id))) stopReal(id); };
  // 보이는 창에서는 진짜 신호가 먼저 온다. 가려지면 오지 않으므로 잠깐 뒤에 대신 부른다
  window.requestAnimationFrame = (run) => {
    let real = 0;
    const id = after(() => { cancelReal(real); run(performance.now()); }, document.hidden ? 0 : 100);
    real = drawReal((now) => { if (waiting.delete(id)) run(now); });
    return id;
  };
  window.cancelAnimationFrame = (id) => { if (!waiting.delete(id)) cancelReal(id); };
}
