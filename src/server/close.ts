import type {ServerType} from '@hono/node-server';
import {setTimeout as wait} from 'node:timers/promises';
import {closeJobs, isWriting} from './jobs.ts';
import {closeMakes} from './makes.ts';
import {closeHelps} from './quote.ts';
import {saveCounts} from './stats.ts';

/** 기다리는 가장 긴 시간(초). 올린 곳이 강제로 끄는 때(railway.json의 60초)보다 짧아야 한다 */
export const patience = {paid: 45, files: 5};

/**
 * 서버를 끄라는 신호를 받으면 하던 일을 안전하게 멈춘다. 새 일은 받지 않는다.
 * 돈을 내고 시킨 것과 화면이 기다리던 짧은 AI 도움은 결과나 작업 번호를 받을 때까지 기다린다. 나머지는 끊고 "중단됨"으로 적어, 다시 켜면 이어서 할 수 있다.
 */
export async function closeDown(server: Pick<ServerType, 'close'>) {
  server.close();
  await Promise.all([closeJobs(), closeMakes(patience.paid), closeHelps(patience.paid)]);
  for (let i = 0; i < patience.files * 10 && isWriting(); i++) await wait(100);
  saveCounts();
  // 마지막 답이 화면에 닿을 틈을 준다
  await wait(300);
}
