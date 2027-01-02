import {spawn, type ChildProcess} from 'node:child_process';
import {randomBytes} from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {setTimeout as wait} from 'node:timers/promises';
import {chromium} from 'playwright-core';
import {Project, Scenes, Script} from '../schema.ts';
import {ff} from './ffmpeg.ts';
import {DATA, ROOT} from './files.ts';
import {BROWSER, limits} from './film.ts';
import {makeHash} from './login.ts';
import {freeMemory} from './memory.ts';
import {printPick, printScript} from './view.ts';

/**
 * 이 컴퓨터(특히 리눅스 상자)에서 앱이 제대로 도는지 한 번에 본다: npm run check:server
 * 서버 모드로 앱을 하나 더 켜고, 저장소의 예시로 음성부터 영상 한 편까지 만든다. 진짜 자료와 API 키는 쓰지 않고, 돈이 드는 요청과 바깥으로 나가는 요청이 없다.
 * 만든 영상과 화면은 자료 폴더의 check에 둔다. 다음에 돌리면 지난번 기록이 남아 있는지로 볼륨을 확인한다.
 */
const PORT = 24318, SITE = `http://localhost:${PORT}`, OUT = path.join(DATA, 'check'), LAST = path.join(OUT, 'last.json'), home = fs.mkdtempSync(path.join(os.tmpdir(), 'studio-check-')), data = path.join(home, 'data');
const TIMES = Math.max(1, Number(process.env.CHECK_TIMES ?? 1));
const password = randomBytes(18).toString('base64url'), P = '20260101-chek', folder = path.join(data, 'projects', P);
const results: {name: string; ok: boolean | null; say: string}[] = [], began = Date.now(), seconds = (from: number) => `${((Date.now() - from) / 1000).toFixed(1)}초`, mb = (bytes: number) => `${Math.round(bytes / 1024 ** 2)}MB`;
const tell = (name: string, ok: boolean | null, say: string) => { results.push({name, ok, say}); console.log(`[${ok === null ? '모름' : ok ? '통과' : '실패'}] ${name}: ${say}`); };
class Failed extends Error {}
const must = (ok: unknown, why: string) => { if (!ok) throw new Failed(why); };
/** 하나가 실패해도 나머지를 본다 */
async function look(name: string, work: () => Promise<string>): Promise<boolean> {
  try { tell(name, true, await work()); return true; } catch (e) { tell(name, false, e instanceof Failed ? e.message : String((e as Error).stack ?? e).slice(0, 900)); return false; }
}

/** 저장소의 예시를 "확인을 모두 마친 영상"으로 만든다. 음성만 없다 */
function prepare() {
  fs.cpSync(path.join(ROOT, 'samples/space-sandwich'), folder, {recursive: true});
  const read = (name: string) => JSON.parse(fs.readFileSync(path.join(folder, name), 'utf8')), write = (name: string, value: unknown) => fs.writeFileSync(path.join(folder, name), JSON.stringify(value));
  const script = Script.parse(read('script.json')), scenes = Scenes.parse(read('scenes.json')), at = new Date().toISOString();
  // 긴 영상을 볼 때는 예시를 여러 번 잇는다: CHECK_TIMES=16이면 약 10분
  if (TIMES > 1) {
    const ids = new Map<string, string>(), name = (id: string, n: number) => { const made = String(script.lines.length * n + script.lines.findIndex((l) => l.id === id) + 1).padStart(2, '0'); ids.set(`${n}/${id}`, made); return made; }, all = Array.from({length: TIMES}, (_, n) => n);
    script.lines = all.flatMap((n) => script.lines.map((l) => ({...l, id: name(l.id, n)})));
    scenes.scenes = all.flatMap((n) => scenes.scenes.map((s) => ({...s, id: ids.get(`${n}/${s.line_id}`)! + s.id.slice(s.line_id.length), line_id: ids.get(`${n}/${s.line_id}`)!})));
    write('script.json', script);
  }
  write('scenes.json', {...scenes, scenes: scenes.scenes.map((s) => ({...s, pick_from: printPick(s)}))});
  write('project.json', Project.parse({...read('project.json'), id: P, confirmed: {script: {at, from: printScript(script.lines)}, asks: null, watched: null}, publish: {description: '점검', first: '점검', title_fix: null, title_reason: null, by: 'user', from: '0'.repeat(16)}}));
  return script.lines.map((l) => l.id);
}

/** 접속한 브라우저가 그리는 서버인가. 이 점검은 늘 서버 모드로 켠다 */
const BY_BROWSER = process.env.FILM_BY !== 'server';
let child: ChildProcess | null = null, cookie = '';
const log: string[] = [];
async function start(env: Record<string, string>) {
  const mine = child = spawn(process.execPath, [path.join(ROOT, 'src/server/main.ts')], {cwd: ROOT, env: {...process.env, SERVER_MODE: '1', FILM_BY: BY_BROWSER ? '' : 'server', SITE_URL: SITE, PORT: String(PORT), DATA_DIR: data, ENV_FILE: path.join(data, 'keys.env'), MODELS_DIR: process.env.MODELS_DIR ?? path.join(DATA, 'models'), FILM_OFFLINE: '1', RAILWAY_ENVIRONMENT: '', RAILWAY_ENVIRONMENT_ID: '', RAILWAY_PUBLIC_DOMAIN: '', ...env}, stdio: ['ignore', 'pipe', 'pipe']});
  for (const out of [mine.stdout!, mine.stderr!]) out.on('data', (b: Buffer) => log.push(String(b)));
  for (let i = 0; i < 300; i++) {
    if (await fetch(`${SITE}/health`).then((r) => r.ok, () => false)) return;
    must(mine.exitCode === null, `켜지지 않았습니다. ${log.join('').slice(-600)}`);
    await wait(200);
  }
  throw new Failed('1분 안에 켜지지 않았습니다');
}
/** 끄라는 신호를 보낸다. 윈도에는 이 신호가 없어 바로 꺼진다 */
const stop = () => new Promise<number | null>((done) => { const c = child; if (!c || c.exitCode !== null || c.signalCode !== null) return done(null); c.once('exit', (code) => done(code)); c.kill('SIGTERM'); });
async function call(method: string, at: string, body?: unknown) {
  const res = await fetch(`${SITE}/api${at}`, {method, headers: {'x-app': '1', origin: SITE, cookie, ...(body !== undefined && {'content-type': 'application/json'})}, body: body === undefined ? undefined : JSON.stringify(body)});
  const got = res.headers.getSetCookie()[0]?.split(';')[0];
  if (got) cookie = got;
  return res;
}
const ok = async (method: string, at: string, body?: unknown) => { const res = await call(method, at, body), text = await res.text(); must(res.ok, `${method} ${at}: ${res.status} ${text.slice(0, 300)}`); return JSON.parse(text); };

console.log(`${os.type()} ${os.release()} ${process.arch}, Node ${process.version}, CPU ${os.availableParallelism()}개, 전체 메모리 ${mb(os.totalmem())}, 쓸 수 있는 메모리 ${mb(freeMemory())} (운영체제가 말하는 값 ${mb(os.freemem())})\n`);
let before: {at: string} | null = null;
try { before = JSON.parse(fs.readFileSync(LAST, 'utf8')) as {at: string}; } catch { /* 처음이다 */ }
tell('지난 점검의 기록', before ? true : null, before ? `${before.at}의 기록이 남아 있습니다. 껐다 켜거나 다시 올린 뒤라면 볼륨이 자료를 지킨 것입니다` : '처음 돌렸습니다. 서버를 다시 시작한 뒤 한 번 더 돌리면 자료가 남는지 알 수 있습니다');
await look('자료 폴더에 쓰기', async () => { fs.mkdirSync(OUT, {recursive: true}); fs.writeFileSync(LAST, JSON.stringify({at: new Date().toISOString()})); const {bavail, bsize} = fs.statfsSync(DATA); return `${DATA}, 빈 공간 ${mb(bavail * bsize)}`; });

/** 이 상자의 진짜 로그인 설정이 섞이지 않게 비운다. 점검은 비밀번호로 한다 */
const env = {GOOGLE_CLIENT_ID: '', GOOGLE_CLIENT_SECRET: '', KEYS_SECRET: '', LOGIN_HASH: await makeHash(password), LOGIN_SECRET: randomBytes(32).toString('base64url')};
let least = freeMemory();
const first = least, meter = setInterval(() => { least = Math.min(least, freeMemory()); }, 400);
try {
  const lines = prepare();
  if (await look('서버 모드로 켜고 로그인', async () => {
    const from = Date.now();
    await start(env);
    const took = seconds(from), closed = await call('GET', '/home');
    must(closed.status === 401, `로그인하지 않았는데 ${closed.status}로 답했습니다`);
    await ok('POST', '/login', {password, keep: false});
    await ok('GET', '/home');
    return `켜는 데 ${took}. 로그인 전에는 막히고, 로그인한 뒤에 열립니다`;
  })) {
    // 접속한 사람의 브라우저가 그리는 서버에서는 이 상자의 브라우저가 그 사람을 대신한다. 메모리가 작은 상자에서는 브라우저를 켤 수 없어 건너뛴다
    const poor = BY_BROWSER && freeMemory() < limits.memory;
    if (poor) tell('브라우저와 글꼴', null, `빈 메모리가 ${mb(freeMemory())}라 이 상자에서 브라우저를 켜지 않았습니다. 그림은 접속한 사람의 브라우저가 그립니다`);
    else await look(`브라우저(${BROWSER})와 H.264 압축, 글꼴`, async () => {
      const browser = await chromium.launch({channel: BROWSER, args: ['--host-resolver-rules=MAP * ~NOTFOUND, EXCLUDE localhost']});
      try {
        const page = await browser.newPage();
        await page.goto(SITE);
        const found = await page.evaluate(async () => {
          const config = {codec: 'avc1.640028', width: 1920, height: 1080, bitrate: 12_000_000, framerate: 30}, can = 'VideoEncoder' in window && (await VideoEncoder.isConfigSupported(config)).supported === true;
          let made = 0, wrong = '';
          if (can) {
            const encoder = new VideoEncoder({output: (chunk) => { made += chunk.byteLength; }, error: (e) => { wrong = e.message; }}), canvas = new OffscreenCanvas(1920, 1080), draw = canvas.getContext('2d')!;
            encoder.configure(config);
            for (let i = 0; i < 10; i++) { draw.fillStyle = `hsl(${i * 30} 60% 50%)`; draw.fillRect(0, 0, 1920, 1080); const frame = new VideoFrame(canvas, {timestamp: i * 33_333}); encoder.encode(frame); frame.close(); }
            await encoder.flush().catch((e: Error) => { wrong ||= e.message; });
          }
          // 글꼴이 없으면 서로 다른 글자가 같은 네모로 그려진다
          const shape = (text: string) => { const c = new OffscreenCanvas(80, 80), d = c.getContext('2d')!; d.font = '60px sans-serif'; d.fillText(text, 4, 64); return [...d.getImageData(0, 0, 80, 80).data].join(); }, differs = (a: string, b: string) => shape(a) !== shape(b);
          await document.fonts.load('400 20px Pretendard', '가');
          return {can, made, wrong, own: document.fonts.check('400 20px Pretendard', '가'), korean: differs('가', '힣'), hanja: differs('漢', '國'), emoji: differs('😀', '🚀')};
        });
        must(found.can, `이 브라우저(${browser.version()})는 H.264로 압축하지 못합니다. Dockerfile의 BROWSER를 ${BROWSER === 'chrome' ? 'msedge' : 'chrome'}으로 바꿔 다시 만들어 보세요. 그대로 쓰면 더 느린 예비 방식으로 만듭니다`);
        must(!found.wrong && found.made > 0, `압축하다 실패했습니다. ${found.wrong}`);
        must(found.own && found.korean && found.hanja, `글꼴이 모자랍니다. Pretendard ${found.own}, 한글 ${found.korean}, 한자 ${found.hanja}`);
        return `${browser.version()}, H.264 압축 됨, 한글과 한자 글꼴 있음, 이모지 글꼴 ${found.emoji ? '있음' : '없음'}`;
      } finally { await browser.close(); }
    });
    const voiced = await look('음성 만들기', async () => {
      const from = Date.now();
      for (const l of lines) await ok('POST', `/projects/${P}/lines/${l}/take`);
      const {view} = await ok('GET', `/projects/${P}`);
      return `${lines.length}문장, ${view.total.toFixed(1)}초 분량을 ${seconds(from)}에 만듦`;
    });
    if (voiced && poor) tell('영상 한 편 만들기', null, `빈 메모리가 ${mb(freeMemory())}라 이 상자에서 브라우저를 켜지 않았습니다. PC의 Chrome으로 사이트를 열어 영상 하나를 만들어 확인하세요`);
    else if (voiced) await look('영상 한 편 만들기', async () => {
      for (const l of (await ok('GET', `/projects/${P}`)).view.lines) if (l.need === 'check') await ok('POST', `/projects/${P}/lines/${l.id}/check`);
      await ok('POST', `/projects/${P}/confirm`, {what: 'watched'});
      const from = Date.now(), visitor = BY_BROWSER ? await chromium.launch({channel: BROWSER, args: ['--host-resolver-rules=MAP * ~NOTFOUND, EXCLUDE localhost']}) : null;
      try {
        await ok('POST', `/projects/${P}/job`, {kind: 'render'});
        if (visitor) {
          const page = await visitor.newPage();
          await page.goto(SITE);
          const entered = await page.evaluate(async (body) => (await fetch('/api/login', {method: 'POST', headers: {'x-app': '1', 'content-type': 'application/json'}, body})).status, JSON.stringify({password, keep: false}));
          must(entered === 200, `그릴 브라우저가 로그인하지 못했습니다(${entered})`);
          await page.goto(`${SITE}/p/${P}/done`);
        }
        for (;;) {
          const {job, film} = await ok('GET', `/projects/${P}`);
          if (job.state === 'running') { must(Date.now() - from < TIMES * 5 * 60_000 + 30 * 60_000, '정한 시간이 지나도 끝나지 않았습니다'); await wait(1000); continue; }
          must(job.state === 'done' && film, `${job.error?.message ?? job.state}. ${job.error?.next ?? ''}`);
          const saved = path.join(OUT, 'film.mp4');
          fs.copyFileSync(path.join(folder, 'render/film.mp4'), saved);
          await ff('ffmpeg', ['-y', '-v', 'error', '-ss', '4', '-i', saved, '-frames:v', '1', path.join(OUT, 'frame.png')]);
          must(film.way === 'web', `기본 방식이 되지 않아 예비 방식으로 만들었습니다(${seconds(from)}). ${film.why}`);
          return `${film.seconds.toFixed(1)}초 영상을 ${seconds(from)}에 만듦, ${mb(film.size)}, 점검에서 찾은 것 ${film.problems.length}개${film.problems.map((p: {message: string}) => ' (' + p.message + ')').join('')}. 글꼴과 화면은 ${path.join(OUT, 'frame.png')}에서 눈으로 확인하세요`;
        }
      } finally { await visitor?.close(); }
    });
    await look('껐다 켜도 남아 있는가', async () => {
      const code = await stop();
      if (process.platform !== 'win32') must(code === 0 && log.join('').includes('안전하게 껐습니다'), `끄라는 신호에 안전하게 끝나지 않았습니다(종료 ${code})`);
      await start(env);
      const {film, view} = await ok('GET', `/projects/${P}`);
      must(!voiced || view.dubbed, '음성이 사라졌습니다');
      return `${film ? '영상과 ' : ''}로그인이 그대로입니다${process.platform === 'win32' ? '. 윈도에는 끄라는 신호가 없어 안전하게 멈추는지는 보지 못했습니다' : ', 끄라는 신호에도 안전하게 멈췄습니다'}`;
    });
    await look('비밀이 기록에 없는가', async () => { must(![password, env.LOGIN_HASH, env.LOGIN_SECRET].some((x) => log.join('').includes(x)), '서버의 기록에 비밀번호나 열쇠가 있습니다'); return `기록 ${log.join('').length}자에 비밀번호와 열쇠가 없습니다`; });
  }
} finally {
  clearInterval(meter);
  await stop();
  if (results.some((r) => r.ok === false)) console.log(`\n서버가 마지막에 적은 것\n${log.join('').split('\n').filter((l) => /오류|못했|브라우저|[Ee]rror/.test(l)).slice(-15).join('\n').slice(-3000)}`);
  fs.rmSync(home, {recursive: true, force: true, maxRetries: 10, retryDelay: 300});
}
const peak = (() => { try { return Number(fs.readFileSync('/sys/fs/cgroup/memory.peak', 'utf8')); } catch { return null; } })();
console.log(`\n시작할 때 쓸 수 있던 메모리 ${mb(first)}, 가장 적게 남은 때 ${mb(least)}. 점검하는 동안 많아야 ${mb(first - least)}를 더 썼습니다(다른 프로그램이 쓴 것도 들어 있습니다).${peak ? ` 상자가 켜진 뒤 가장 많이 쓴 메모리는 ${mb(peak)}입니다.` : ''}`);
const bad = results.filter((r) => r.ok === false).length;
console.log(`전체 ${seconds(began)}. ${bad ? `${bad}개가 실패했습니다` : '실패한 것이 없습니다'}.`);
fs.writeFileSync(path.join(OUT, 'result.json'), JSON.stringify({at: new Date().toISOString(), system: `${os.type()} ${os.release()} ${process.arch}`, results, memory: {first, least, peak}}, null, 2));
process.exit(bad ? 1 : 0);
