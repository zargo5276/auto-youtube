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

export async function startApp(dir: string, port: number) {
  fs.writeFileSync(path.join(dir, '.env'), fs.existsSync(path.join(dir, '.env')) ? fs.readFileSync(path.join(dir, '.env')) : '');
  if (!fs.existsSync(path.join(dir, 'fake.json'))) fs.writeFileSync(path.join(dir, 'fake.json'), '{}');
  const models = path.join(dir, 'data/models'), real = path.join(import.meta.dirname, '../data/models');
  // 음성 모델은 복사하지 않고 잇는다(junction)
  if (!fs.existsSync(models) && fs.existsSync(real)) { fs.mkdirSync(path.join(dir, 'data'), {recursive: true}); fs.symlinkSync(real, models, 'junction'); }
  const child = spawn(process.execPath, [path.join(import.meta.dirname, 'app.ts'), String(port)], {
    env: {...process.env, DATA_DIR: path.join(dir, 'data'), ENV_FILE: path.join(dir, '.env'), CLAUDE_BIN: path.join(import.meta.dirname, 'fake-claude.ts'), TEMP: dir, TMP: dir},
    stdio: ['ignore', 'pipe', 'inherit'],
  });
  await new Promise<void>((done, fail) => { child.stdout.once('data', () => done()); child.once('exit', () => fail(new Error('검사용 서버가 켜지지 않았다'))); });
  const url = `http://127.0.0.1:${port}`;
  const call = async (method: string, at: string, body?: unknown, headers: Record<string, string> = {}) => {
    const res = await fetch(`${url}/api${at}`, {method, headers: {'x-app': '1', ...(body !== undefined && {'content-type': 'application/json'}), ...headers}, body: body === undefined ? undefined : JSON.stringify(body)});
    // 검사에서는 답의 모양을 값으로 확인한다
    return {status: res.status, body: (await res.json()) as any};
  };
  /** 정리하지 않고 갑자기 끈다 */
  const kill = () => new Promise<void>((done) => { child.once('exit', () => done()); child.kill('SIGKILL'); });
  return {url, call, kill, data: path.join(dir, 'data')};
}
