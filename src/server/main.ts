import {serve} from '@hono/node-server';
import {execFileSync, spawn} from 'node:child_process';
import path from 'node:path';
import {parseArgs} from 'node:util';
import {createApp, SERVER} from './app.ts';
import {closeDown} from './close.ts';
import {forgetSecrets} from './env.ts';
import {DATA, ROOT} from './files.ts';
import {log, openLog} from './log.ts';
import {finishRestore, isRestoring} from './restore.ts';
import {tidy} from './tidy.ts';
import {makeLogin} from './login.ts';
import {doorOf, SiteError, siteOf, withFile, type Site} from './site.ts';
import {useVault} from './vault.ts';

/** 되살리다 멈춘 자료가 있으면 돌려놓는다. 못 하면 켜지 않는다. 빈 자료로 시작하지 않는다 */
function settleRestore() {
  try { const said = finishRestore(); if (said) console.log(said); } catch (e) { console.error((e as Error).message); process.exit(1); }
}
/** 포트를 잡은 바로 뒤에 한 번 더 본다. 되살리기는 표시를 둔 뒤에 포트를 보므로, 둘이 함께 시작해도 한쪽은 멈춘다 */
function stopIfRestoring() {
  if (isRestoring()) { console.error('켜는 사이에 되살리기를 시작했습니다. 끝난 뒤 다시 켜 주세요.'); process.exit(1); }
}

/** 인터넷에 올린 서버로 켠다(SERVER_MODE=1). 화면은 상자를 만들 때 이미 묶어 두었다. 켠 뒤로는 돌아오지 않는다 */
async function openSite(site: Site): Promise<never> {
  const {url, port, hash, google, secret, keys} = site, door = doorOf(site);
  // 뒤에서 켜는 브라우저와 프로그램에 넘어가지 않게 한다
  forgetSecrets();
  openLog();
  useVault(keys);
  // 로그인 부품은 쓸 때만 읽는다
  const login = google ? await (await import('./auth.ts')).makeGoogleLogin({origin: url!.origin, secret, google}, path.join(DATA, 'auth.db')) : makeLogin({hash, secret}, path.join(DATA, 'login.json'));
  const app = createApp({ports: [port], site: {url, port, login, ...door, log}});
  const server = serve({serverOptions: SERVER, fetch: app.fetch, hostname: '0.0.0.0', port}, () => {
    stopIfRestoring();
    tidy(login.drop, login.members);
    if (google?.open && !google.ready) console.log(`SIGNUP_OPEN이 켜져 있지만 새 가입을 열지 않았습니다. 빠진 값: ${door.missing.join(', ')}. 이미 가입한 사람과 초대한 이메일은 그대로 들어옵니다.`);
    else if (google?.open) console.log('누구나 가입할 수 있게 열려 있습니다(SIGNUP_OPEN=1). 허락한 이메일만 받으려면 그 값을 지우고 다시 켜 주세요.');
    console.log(url ? `서버를 켰습니다. ${url.origin}` : '서버를 켰지만 사이트의 주소가 없어 바깥에서 열 수 없습니다. 주소를 만든 뒤 다시 켜 주세요.');
  });
  server.on('error', (e: NodeJS.ErrnoException) => { console.error(`서버를 켜지 못했습니다. ${e.code}`); process.exit(1); });
  let ending = false;
  const end = async () => {
    if (ending) return;
    ending = true;
    console.log('끄라는 신호를 받아 하던 일을 멈춥니다');
    await closeDown(server).catch((e: unknown) => console.error(e));
    console.log('안전하게 껐습니다');
    process.exit(0);
  };
  process.on('SIGTERM', end);
  process.on('SIGINT', end);
  return new Promise<never>(() => {});
}

/** 화면을 묶고 서버를 켠다. --open은 브라우저까지 열고, --dev는 고치는 대로 바뀌는 화면(5173)을 함께 켠다. --local-ai는 이 PC의 AI 프로그램(Ollama 등) 주소를 받는다. 배포할 때는 쓰지 않는다 */
const {values} = parseArgs({options: {open: {type: 'boolean', default: false}, dev: {type: 'boolean', default: false}, 'local-ai': {type: 'boolean', default: false}}});
const site = (() => { try { return siteOf(process.env.SERVER_MODE ? withFile(process.env, process.env.ENV_FILE ?? path.join(ROOT, '.env')) : process.env, process.argv.slice(2)); } catch (e) { if (!(e instanceof SiteError)) throw e; console.error(`서버를 켜지 않았습니다. ${e.message}`); return process.exit(1); } })();
if (site) { settleRestore(); await openSite(site); }

const PORT = 24317, WEB_PORT = 5173, VITE = path.join(ROOT, 'node_modules/vite/bin/vite.js');
const OPENER = {win32: 'explorer.exe', darwin: 'open'}[process.platform as string] ?? 'xdg-open';
const url = `http://127.0.0.1:${values.dev ? WEB_PORT : PORT}`;
const show = () => { if (values.open) spawn(OPENER, [url], {detached: true, stdio: 'ignore'}).on('error', () => {}).unref(); };

/** 같은 작업실이 이미 켜져 있는지 본다 */
const isRunning = () => fetch(`http://127.0.0.1:${PORT}/`, {signal: AbortSignal.timeout(2000)}).then((r) => r.text(), () => '').then((page) => page.includes('<title>영상 작업실</title>'));

if (!values.dev && (await isRunning())) {
  console.log(`작업실이 이미 켜져 있습니다. ${url}`);
  show();
  process.exit(0);
}
settleRestore();
// 개발용으로 켜도 영상을 뽑는 숨은 화면은 묶은 것을 쓴다
execFileSync(process.execPath, [VITE, 'build', '--logLevel', 'warn'], {cwd: ROOT, stdio: 'inherit'});

const server = serve({serverOptions: SERVER, fetch: createApp({ports: values.dev ? [PORT, WEB_PORT] : [PORT]}).fetch, hostname: '127.0.0.1', port: PORT}, () => {
  stopIfRestoring();
  // 포트를 잡은 뒤에 한다. 이미 켜진 서버가 하던 일을 건드리지 않는다
  tidy();
  if (values.dev) spawn(process.execPath, [VITE], {cwd: ROOT, stdio: 'inherit'});
  console.log(`작업실을 켰습니다. ${url}\n끄려면 이 창을 닫으세요.`);
  show();
});
server.on('error', (e: NodeJS.ErrnoException) => {
  if (e.code === 'EADDRINUSE') console.error(`포트 ${PORT}을 다른 프로그램이 쓰고 있습니다. 그 프로그램을 끄고 다시 켜 주세요.`);
  else if (e.code === 'EACCES') console.error(`윈도가 포트 ${PORT}을 예약해 두어 켤 수 없습니다. PC를 다시 시작한 뒤 켜 주세요.`);
  else console.error(e);
  process.exit(1);
});
