import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {Readable} from 'node:stream';
import {pipeline} from 'node:stream/promises';
import {backup, DatabaseSync} from 'node:sqlite';
import {pathToFileURL} from 'node:url';
import {account, DATA, OWNER, USERS} from './account.ts';
import {KEEP, KEPT, KEY_FILE, SEALED} from './files.ts';
import {LOGS} from './log.ts';

/**
 * 자료 폴더에서 옮기거나 백업할 것. 새로 생긴 자료를 빠뜨리지 않게, 넣을 것이 아니라 뺄 것을 적는다.
 * 비밀(API 키, 로그인 기록)은 언제나 뺀다. 음성 모델, 받아 둔 검색 결과, 만드는 중인 것, 예시 영상은 다시 만들 수 있어 뺀다. 서버의 기록과 되살리기 전의 자료도 뺀다. 지우는 중인 것도 넣지 않는다.
 */
/** 되살리기 전에 쓰던 자료를 옮겨 두는 폴더와, 옮기는 동안만 있는 표시 (restore.ts) */
export const EARLIER = 'before-restore', NOTE = 'restoring.json';
export const SKIP: ReadonlySet<string> = new Set(['models', 'cache', 'temp', 'bundle', 'check', 'leaving', 'examples', /* 공유 주소. 옛 백업을 되살려 끈 공유가 다시 켜지지 않게 한다 */ 'shares', 'login.json', LOGS, EARLIER, NOTE, KEY_FILE]);
/** 회원의 표. 도는 중에 파일째 베끼면 반쪽이 될 수 있고 로그인한 기록도 들어 있어, 그대로 넣지 않는다 */
export const PEOPLE = 'auth.db';
/** 화면에서 받는 주인의 백업에서 빼는 것. 자료 폴더에 함께 있는 남의 것이다. 회원의 폴더에는 없다 */
const OTHERS = [USERS];
/** 운영자의 백업에만 넣는 회원의 표. 누가 어느 폴더의 주인인지 되찾을 수 있게 이름과 이메일은 두고, 로그인한 기록은 지운다 */
async function peopleOf(data: string, folder: string) {
  const file = path.join(folder, PEOPLE), from = new DatabaseSync(path.join(data, PEOPLE), {readOnly: true});
  try { await backup(from, file); } finally { from.close(); }
  const to = new DatabaseSync(file);
  try { to.exec('PRAGMA journal_mode = DELETE; DELETE FROM "session"; DELETE FROM "verification"; VACUUM'); } finally { to.close(); }
  return file;
}
/** 잠근 키도 넣지 않는다. 여는 열쇠가 샜을 때 백업까지 함께 새지 않게 한다 */
export const isSecret = (name: string) => name === SEALED || /^\.env|\.env$|\.pem$|secret|credential/i.test(name);

/** 그 사이에 지운 것만 없는 것으로 본다. 읽지 못한 것을 말없이 빼면 백업이 온전한 줄 안다 */
const ifGone = <T,>(value: T) => (e: NodeJS.ErrnoException): T => { if (e.code === 'ENOENT') return value; throw e; };

type Item = {/** 자료 폴더부터의 자리. 빗금은 언제나 / */ name: string; file: string; size: number; time: Date};
export async function* itemsOf(data = DATA, inside = '', mine = false): AsyncGenerator<Item> {
  if (!inside && !mine && fs.existsSync(path.join(data, PEOPLE))) {
    const folder = fs.mkdtempSync(path.join(os.tmpdir(), 'studio-people-'));
    try { const file = await peopleOf(data, folder), s = fs.statSync(file); yield {name: PEOPLE, file, size: s.size, time: s.mtime}; } finally { fs.rmSync(folder, {recursive: true, force: true, maxRetries: 5}); }
  }
  for (const f of await fs.promises.readdir(path.join(data, inside), {withFileTypes: true}).catch(ifGone([]))) {
    const name = inside ? `${inside}/${f.name}` : f.name;
    if (isSecret(f.name) || f.name.endsWith('.part') || (!inside && (SKIP.has(f.name) || f.name.startsWith(PEOPLE) || (mine && OTHERS.includes(f.name.toLowerCase()))))) continue;
    // 저장 폴더는 언제든 다시 모을 수 있고, 그대로 넣으면 영상이 두 번 들어간다
    if (/^(?:users\/[^/]+\/)?(?:projects|trash)\/[^/]+\/(.+)$/.exec(name)?.[1] === KEEP || name.endsWith(`/render/${KEPT}`)) continue;
    // 휴지통에 넣은 때는 옮기지 않는다. 이 PC에서는 지우지 않던 것을 서버가 켜자마자 지우지 않고, 서버에서 처음 본 때부터 센다(files.ts의 emptyOldTrash)
    if (/^(?:users\/[^/]+\/)?trash\/[^/]+\.json$/.test(name)) continue;
    if (f.isDirectory()) yield* itemsOf(data, name, mine);
    else { const s = await fs.promises.stat(path.join(data, name)).catch(ifGone(null)); if (s && !s.isFile()) throw new Error(`백업할 수 없는 파일입니다: ${name}`); if (s) yield {name, file: path.join(data, name), size: s.size, time: s.mtime}; }
  }
}

/* ───────── 하나로 묶어 받기 ───────── */

const BLOCK = 512, padding = (size: number) => Buffer.alloc((BLOCK - (size % BLOCK)) % BLOCK);
/** tar의 머리 한 칸. ZIP의 옛 양식은 4GB까지라 tar를 쓴다. 윈도 10부터 풀 수 있다 */
function head(name: string, size: number, time: Date, type: '0' | 'x') {
  const b = Buffer.alloc(BLOCK), octal = (n: number, at: number, length: number) => b.write(n.toString(8).padStart(length - 1, '0'), at, 'latin1');
  b.write(name, 0, 100);
  octal(0o644, 100, 8); octal(0, 108, 8); octal(0, 116, 8); octal(size, 124, 12); octal(Math.floor(time.getTime() / 1000), 136, 12);
  b.write('        ', 148); b.write(type, 156); b.write('ustar\x0000', 257, 'latin1');
  octal(b.reduce((n, x) => n + x, 0), 148, 7);
  return b;
}
/** 이름이 길거나 한글이면 이름만 적은 칸을 앞에 둔다(pax) */
function heads({name, size, time}: Item) {
  if (/^[\x20-\x7e]{1,99}$/.test(name)) return head(name, size, time, '0');
  const rest = Buffer.byteLength(` path=${name}\n`);
  let length = rest;
  while (rest + String(length).length !== length) length = rest + String(length).length;
  const line = Buffer.from(`${length} path=${name}\n`);
  return Buffer.concat([head('name', line.length, time, 'x'), line, padding(line.length), head('file', size, time, '0')]);
}
async function* bytes(data: string, mine = false) {
  for await (const item of itemsOf(data, '', mine)) {
    // 옮기는 사이에 지워졌으면 건너뛴다. 읽기 시작한 것은 적은 크기만큼 보낸다
    const file = await fs.promises.open(item.file).catch(ifGone(null));
    if (!file) continue;
    try {
      const {size} = await file.stat();
      yield heads({...item, size});
      let left = size;
      while (left > 0) {
        const {bytesRead, buffer} = await file.read(Buffer.allocUnsafe(Math.min(left, 1 << 20)), 0);
        if (!bytesRead) throw new Error('백업하는 사이에 파일이 줄었습니다');
        left -= bytesRead;
        yield buffer.subarray(0, bytesRead);
      }
      yield padding(size);
    } finally {
      await file.close();
    }
  }
  yield Buffer.alloc(BLOCK * 2);
}
/** 지금 사람의 것만. 파일은 답을 보내는 동안 천천히 읽으므로 폴더를 먼저 정해 둔다 */
export const backupStream = (data = account().dir) => Readable.toWeb(Readable.from(bytes(data, data === OWNER.dir))) as unknown as globalThis.ReadableStream;

/* ───────── 이 PC에서 모으기: npm run backup -- <파일.tar 또는 폴더> ───────── */

/** 앱에서 내려받는 것과 같은 파일을 만든다 */
export async function packTo(to: string, data = DATA) {
  const folder = path.resolve(to);
  if (fs.existsSync(folder)) throw new Error('이미 있는 파일입니다. 다른 이름을 적어 주세요.');
  let count = 0, size = 0;
  for await (const item of itemsOf(data)) { count++; size += item.size; }
  await pipeline(Readable.from(bytes(data)), fs.createWriteStream(folder, {flags: 'wx'}));
  return {folder, count, size};
}

/** 옮길 것만 골라 빈 폴더에 복사한다 */
export async function gatherTo(to: string, data = DATA) {
  const folder = path.resolve(to), rest = path.relative(data, folder);
  if (!rest || (!rest.startsWith('..') && !path.isAbsolute(rest))) throw new Error('자료 폴더 안에는 모을 수 없습니다. 다른 곳을 적어 주세요.');
  if (fs.existsSync(folder) && fs.readdirSync(folder).length) throw new Error('이미 파일이 있는 폴더입니다. 없는 폴더나 빈 폴더를 적어 주세요.');
  let count = 0, size = 0;
  for await (const item of itemsOf(data)) {
    const out = path.join(folder, item.name);
    fs.mkdirSync(path.dirname(out), {recursive: true});
    await fs.promises.copyFile(item.file, out);
    count++;
    size += item.size;
  }
  return {folder, count, size};
}
if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const to = process.argv[2];
  if (!to) { console.error('쓰는 법: npm run backup -- <만들 파일.tar 또는 복사할 빈 폴더>'); process.exit(2); }
  const {folder, count, size} = await (to.endsWith('.tar') ? packTo : gatherTo)(to).catch((e: unknown) => { console.error((e as Error).message); return process.exit(1); });
  console.log(`${folder}에 자료 파일 ${count}개, ${(size / 1024 ** 2).toFixed(0)}MB를 모았습니다. API 키와 로그인 기록은 넣지 않았습니다.`);
}
