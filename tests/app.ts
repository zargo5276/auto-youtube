import {serve} from '@hono/node-server';
import fs from 'node:fs';
import {setTimeout as wait} from 'node:timers/promises';
import {createApp, SERVER} from '../src/server/app.ts';
import {clearTemp, DATA} from '../src/server/files.ts';
import {closeDown} from '../src/server/close.ts';
import {limits} from '../src/server/film.ts';
import {makeLogin} from '../src/server/login.ts';
import {siteOf} from '../src/server/site.ts';
import {markInterrupted, type Runner} from '../src/server/jobs.ts';
import {clearHalfVoices, waits} from '../src/server/my-voices.ts';
import {local} from '../src/server/connect/custom.ts';
import {hosts} from '../src/server/connect/reply.ts';
import {useFakeWeb} from './fake-web.ts';

/**
 * 검사용 서버. 따로 켜고 갑자기 끌 수 있게 프로그램 하나로 둔다. 웹은 가짜다. 폴더에 slow.txt가 있으면 "조사"는 멈출 때까지 도는 시험용 일이다.
 * crash.txt에 적은 수만큼 파일의 이름을 바꾸려는 순간 갑자기 꺼진다. 쓰는 도중에 꺼진 것과 같다.
 * film.json의 part는 영상 구간의 길이(초), free는 빈 메모리(GB)라고 속일 값, stall은 멈춘 것으로 볼 초다 */
if (!process.env.DATA_DIR) throw new Error('검사는 임시 데이터 폴더로만 한다');
const port = Number(process.argv[2]);
useFakeWeb();
// ai.json이 있으면 AI 회사와 검색을 그 가짜 서버로 돌린다. 없으면 열리지 않는 주소라 진짜 회사에 닿지 않는다
const ai = `${process.env.TEMP}/ai.json`, nowhere = 'http://127.0.0.1:9';
for (const name of Object.keys(hosts)) hosts[name as keyof typeof hosts] = nowhere;
if (fs.existsSync(ai)) Object.assign(hosts, JSON.parse(fs.readFileSync(ai, 'utf8')));
waits.every = 0.05;
local.allowed = fs.existsSync(ai);
const forever: Runner = async (work) => {
  for (let i = 1; ; i++) {
    work.step('자료 조사', Math.min(i, 9), 10);
    await wait(30, undefined, {signal: work.signal});
  }
};
// 숨은 브라우저가 밖으로 나가지 못하게 한다. Remotion의 사용 신호도 보내지 않는다
limits.browser = ['--host-resolver-rules=MAP * ~NOTFOUND, EXCLUDE 127.0.0.1'];
const film = () => (fs.existsSync(`${process.env.TEMP}/film.json`) ? JSON.parse(fs.readFileSync(`${process.env.TEMP}/film.json`, 'utf8')) : {}) as {part?: number; free?: number; stall?: number};
limits.part = film().part ?? 60;
limits.longest = limits.part * 1.5;
limits.stall = film().stall ?? 120;
limits.free = () => (film().free ?? 8) * 1024 ** 3;
// 폴더에 full.txt가 있으면 디스크가 가득 찬 것처럼 쓰기가 실패한다
const real = {writeFileSync: fs.writeFileSync, writeSync: fs.writeSync, createWriteStream: fs.createWriteStream}, isFull = () => fs.existsSync(`${process.env.TEMP}/full.txt`);
const full = () => Object.assign(new Error('ENOSPC: no space left on device, write'), {code: 'ENOSPC'});
fs.writeFileSync = ((...a: Parameters<typeof fs.writeFileSync>) => { if (isFull()) throw full(); real.writeFileSync(...a); }) as typeof fs.writeFileSync;
fs.writeSync = ((...a: Parameters<typeof fs.writeSync>) => { if (isFull()) throw full(); return real.writeSync(...a); }) as typeof fs.writeSync;
fs.createWriteStream = ((...a: Parameters<typeof fs.createWriteStream>) => { const out = real.createWriteStream(...a); if (isFull()) out._write = (_chunk, _encoding, done) => done(full()); return out; }) as typeof fs.createWriteStream;
const crash = `${process.env.TEMP}/crash.txt`, rename = fs.renameSync;
fs.renameSync = (from, to) => {
  if (fs.existsSync(crash)) { const n = Number(fs.readFileSync(crash, 'utf8')); if (n <= 1) { fs.rmSync(crash); process.kill(process.pid, 'SIGKILL'); } real.writeFileSync(crash, String(n - 1)); }
  rename(from, to);
};
const site = siteOf({...process.env, PORT: String(port)});
const app = createApp({
  ports: [port], ...(site && {site: {url: site.url, port, login: makeLogin(site, `${DATA}/login.json`)}}),
  ...(!site && {openFolder: (dir: string) => fs.appendFileSync(`${DATA}/opened.txt`, `${dir}\n`)}),
  jobs: fs.existsSync(`${process.env.TEMP}/slow.txt`) ? {research: forever} : {},
});
const server = serve({serverOptions: SERVER, fetch: app.fetch, hostname: '127.0.0.1', port}, () => {
  clearTemp();
  clearHalfVoices();
  markInterrupted();
  console.log('ready');
});
// 윈도에서는 끄라는 신호(SIGTERM)를 보낼 수 없어, 신호를 받은 뒤에 하는 일을 글로 시킨다
if (process.send) process.once('message', () => void closeDown(server).then(() => process.exit(0)));
