import {serve} from '@hono/node-server';
import {execFileSync, spawn} from 'node:child_process';
import path from 'node:path';
import {parseArgs} from 'node:util';
import {createApp, SERVER} from './app.ts';
import {clearOldCache} from './cache.ts';
import {clearTemp, ROOT} from './files.ts';
import {markInterrupted} from './jobs.ts';

/** 화면을 묶고 서버를 켠다. --open은 브라우저까지 열고, --dev는 고치는 대로 바뀌는 화면(5173)을 함께 켠다 */
const {values} = parseArgs({options: {open: {type: 'boolean', default: false}, dev: {type: 'boolean', default: false}}});
const PORT = 24317, WEB_PORT = 5173, VITE = path.join(ROOT, 'node_modules/vite/bin/vite.js');
const url = `http://127.0.0.1:${values.dev ? WEB_PORT : PORT}`;
const show = () => { if (values.open) spawn('explorer.exe', [url], {detached: true, stdio: 'ignore'}).unref(); };

/** 같은 작업실이 이미 켜져 있는지 본다 */
const isRunning = () => fetch(`http://127.0.0.1:${PORT}/`, {signal: AbortSignal.timeout(2000)}).then((r) => r.text(), () => '').then((page) => page.includes('<title>영상 작업실</title>'));

if (!values.dev && (await isRunning())) {
  console.log(`작업실이 이미 켜져 있습니다. ${url}`);
  show();
  process.exit(0);
}
// 개발용으로 켜도 영상을 뽑는 숨은 화면은 묶은 것을 쓴다
execFileSync(process.execPath, [VITE, 'build', '--logLevel', 'warn'], {cwd: ROOT, stdio: 'inherit'});

const server = serve({serverOptions: SERVER, fetch: createApp({ports: values.dev ? [PORT, WEB_PORT] : [PORT]}).fetch, hostname: '127.0.0.1', port: PORT}, () => {
  // 포트를 잡은 뒤에 한다. 이미 켜진 서버가 하던 일을 건드리지 않는다
  clearTemp();
  clearOldCache();
  markInterrupted();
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
