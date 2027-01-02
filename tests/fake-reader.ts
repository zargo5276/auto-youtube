/** reader-child.ts를 대신하는 가짜 일꾼. 모델 없이 정해 둔 소리를 낸다 */
type Ask = {id: number; text: string};
const stopped = new Set<number>();
process.on('message', async (m: Ask | {stop: number}) => {
  if ('stop' in m) return void stopped.add(m.stop);
  // 살아 있지만 답하지 않는다. 중지도 듣지 않는다
  if (m.text === '먹통') return;
  if (m.text === '꺼지기') process.exit(137);
  if (m.text === '오류') return void process.send!({id: m.id, error: '모델을 열 수 없음'});
  while (m.text === '천천히' && !stopped.has(m.id)) await new Promise((go) => setTimeout(go, 10));
  process.send!({id: m.id, samples: Float32Array.from({length: 2400}, (_, i) => Math.sin(i / 5) * 0.5), sampleRate: 24000, pid: process.pid, secret: process.env.LOGIN_SECRET});
});
process.on('disconnect', () => process.exit(0));
