import {spawn} from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

/** 검사용 서버를 임시 폴더로 켠다. 진짜 data, .env, claude는 쓰지 않는다 */
export const tempFolder = () => fs.mkdtempSync(path.join(os.tmpdir(), 'studio-test-'));

/** 이은 것부터 끊고 지운다. 진짜 모델은 건드리지 않는다 */
export function removeFolder(dir: string) {
  const models = path.join(dir, 'data/models');
  if (fs.lstatSync(models, {throwIfNoEntry: false})?.isSymbolicLink()) fs.unlinkSync(models);
  fs.rmSync(dir, {recursive: true, force: true, maxRetries: 5});
}

/** 앞의 검사가 보여 준 추천 주제를 지운다. 다른 영상에서 최근에 보여 준 것은 추천에서 빠지므로, 가짜 AI의 정해진 답이 모자라지 않게 한다 */
export function forgetIdeas(data: string) {
  const root = path.join(data, 'projects');
  for (const id of fs.existsSync(root) ? fs.readdirSync(root) : []) {
    const file = path.join(root, id, 'project.json');
    try { const p = JSON.parse(fs.readFileSync(file, 'utf8')); if (p.ideas?.length) fs.writeFileSync(file, JSON.stringify({...p, ideas: []})); } catch { /* 일부러 깨뜨린 영상 */ }
  }
}

/** env를 주면 서버 모드처럼 다르게 켠다. log에는 이 서버가 찍은 글이 모두 모인다 */
export async function startApp(dir: string, port: number, env: Record<string, string> = {}) {
  fs.writeFileSync(path.join(dir, '.env'), fs.existsSync(path.join(dir, '.env')) ? fs.readFileSync(path.join(dir, '.env')) : '');
  if (!fs.existsSync(path.join(dir, 'fake.json'))) fs.writeFileSync(path.join(dir, 'fake.json'), '{}');
  const models = path.join(dir, 'data/models'), real = path.join(import.meta.dirname, '../data/models');
  // 음성 모델은 복사하지 않고 잇는다(junction)
  if (!fs.existsSync(models) && fs.existsSync(real)) { fs.mkdirSync(path.join(dir, 'data'), {recursive: true}); fs.symlinkSync(real, models, 'junction'); }
  const child = spawn(process.execPath, [path.join(import.meta.dirname, 'app.ts'), String(port)], {
    env: {...process.env, DATA_DIR: path.join(dir, 'data'), ENV_FILE: path.join(dir, '.env'), CLAUDE_BIN: path.join(import.meta.dirname, 'fake-claude.ts'), TEMP: dir, TMP: dir, TMPDIR: dir, ...env},
    stdio: ['ignore', 'pipe', Object.keys(env).length ? 'pipe' : 'inherit', 'ipc'],
  }), log: string[] = [];
  child.stdout!.on('data', (b: Buffer) => log.push(String(b)));
  child.stderr?.on('data', (b: Buffer) => log.push(String(b)));
  await new Promise<void>((done, fail) => { child.stdout!.once('data', () => done()); child.once('exit', () => fail(new Error(`검사용 서버가 켜지지 않았다 ${log.join('')}`))); });
  const url = `http://127.0.0.1:${port}`;
  const call = async (method: string, at: string, body?: unknown, headers: Record<string, string> = {}) => {
    const res = await fetch(`${url}/api${at}`, {method, headers: {'x-app': '1', ...(body !== undefined && {'content-type': 'application/json'}), ...headers}, body: body === undefined ? undefined : JSON.stringify(body)});
    // 검사에서는 답의 모양을 값으로 확인한다
    return {status: res.status, body: (await res.json()) as any};
  };
  /** 정리하지 않고 갑자기 끈다 */
  const kill = () => new Promise<void>((done) => { child.once('exit', () => done()); child.kill('SIGKILL'); });
  /** 끄라는 신호를 받은 것처럼 안전하게 끈다 */
  const close = () => new Promise<number | null>((done) => { child.once('exit', (code) => done(code)); child.send('close'); });
  return {url, call, kill, close, log, data: path.join(dir, 'data')};
}
