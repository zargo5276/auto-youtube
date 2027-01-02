import {serve} from '@hono/node-server';
import fs from 'node:fs';
import {setTimeout as wait} from 'node:timers/promises';
import {createApp, SERVER} from '../src/server/app.ts';
import {DATA} from '../src/server/files.ts';
import {closeDown} from '../src/server/close.ts';
import {limits} from '../src/server/film.ts';
import {makeLogin} from '../src/server/login.ts';
import {doorOf, siteOf} from '../src/server/site.ts';
import {log, openLog} from '../src/server/log.ts';
import {tidy} from '../src/server/tidy.ts';
import {useVault} from '../src/server/vault.ts';
import {patience} from '../src/server/visitor.ts';
import type {Runner} from '../src/server/jobs.ts';
import {waits} from '../src/server/my-voices.ts';
import {local} from '../src/server/connect/custom.ts';
import {hosts} from '../src/server/connect/reply.ts';
import {useFakeWeb} from './fake-web.ts';

/**
 * 검사용 서버. 따로 켜고 갑자기 끌 수 있게 프로그램 하나로 둔다. 웹은 가짜다. 폴더에 slow.txt가 있으면 "조사"는 멈출 때까지 도는 시험용 일이다.
 * crash.txt에 적은 수만큼 파일의 이름을 바꾸려는 순간 갑자기 꺼진다. 쓰는 도중에 꺼진 것과 같다.
 * film.json의 part는 영상 구간의 길이(초), free는 빈 메모리(GB)라고 속일 값, stall은 멈춘 것으로 볼 초, away는 접속한 브라우저의 연락이 끊겼다고 볼 초다 */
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
const film = () => (fs.existsSync(`${process.env.TEMP}/film.json`) ? JSON.parse(fs.readFileSync(`${process.env.TEMP}/film.json`, 'utf8')) : {}) as {part?: number; free?: number; stall?: number; away?: number};
limits.part = film().part ?? 60;
limits.longest = limits.part * 1.5;
limits.stall = film().stall ?? 120;
patience.away = film().away ?? patience.away;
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
/** 가짜 Google. 화면 시험이 Google에서 돌아올 때의 code에 누구인지를 적어 온다 (screens-google.ts) */
async function googleDoor() {
  const {url, secret, google, keys} = site!, before = globalThis.fetch;
  useVault(keys);
  globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
    if (!String(input instanceof Request ? input.url : input).startsWith('https://oauth2.googleapis.com/token')) return before(input, init);
    const code = new URLSearchParams(String(init?.body ?? await (input as Request).text())).get('code')!, now = Math.floor(Date.now() / 1000), claims = {iss: 'https://accounts.google.com', aud: google!.id, email_verified: true, hd: 'example.com', iat: now, exp: now + 3600, ...JSON.parse(Buffer.from(code, 'base64url').toString('utf8'))};
    return Response.json({access_token: 'x', expires_in: 3600, token_type: 'Bearer', scope: 'openid email profile', id_token: ['{"alg":"RS256","kid":"k"}', JSON.stringify(claims), 'x'].map((x) => Buffer.from(x).toString('base64url')).join('.')});
  }) as typeof fetch;
  const login = await (await import('../src/server/auth.ts')).makeGoogleLogin({origin: url!.origin, secret, google: google!}, `${DATA}/auth.db`);
  // 가입 확인을 보는 시험(ASK_AGREE=1)이 아니면 로그인하는 대로 확인한 것으로 한다
  if (process.env.ASK_AGREE === '1') return login;
  return {...login, who: async (c: Parameters<typeof login.who>[0]) => { const who = await login.who(c); if (who && login.confirmed(who) !== 'yes') login.confirm(who); return who; }};
}
if (site) openLog();
const login = !site ? null : site.google ? await googleDoor() : makeLogin({hash: site.hash, secret: site.secret}, `${DATA}/login.json`);
const app = createApp({
  ports: [port], ...(site && {site: {url: site.url, port, login: login!, ...doorOf(site), log}}),
  ...(!site && {openFolder: (dir: string) => fs.appendFileSync(`${DATA}/opened.txt`, `${dir}\n`)}),
  jobs: fs.existsSync(`${process.env.TEMP}/slow.txt`) ? {research: forever} : {},
});
const server = serve({serverOptions: SERVER, fetch: app.fetch, hostname: '127.0.0.1', port}, () => {
  tidy(login?.drop, login?.members);
  console.log('ready');
});
// 윈도에서는 끄라는 신호(SIGTERM)를 보낼 수 없어, 신호를 받은 뒤에 하는 일을 글로 시킨다
if (process.send) process.once('message', () => void closeDown(server).then(() => process.exit(0)));
