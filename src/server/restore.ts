import {randomInt} from 'node:crypto';
import fs from 'node:fs';
import net from 'node:net';
import path from 'node:path';
import {DatabaseSync} from 'node:sqlite';
import {pathToFileURL} from 'node:url';
import {z} from 'zod';
import {DATA, inAccount, isAccountId, OWNER, USERS} from './account.ts';
import {EARLIER, isSecret, NOTE, PEOPLE, SKIP} from './backup.ts';
import {AppError, KEY_FILE, listProjects, readEdit, readFilm, readPart, readProject, readSettings, rename, SEALED} from './files.ts';

/**
 * 백업을 되살린다: npm run restore -- <백업.tar 또는 모아 둔 폴더>. 앱을 끄고 한다.
 * 순서: 임시 자리에 푼다 → 읽을 수 있는지 본다 → 옮긴다는 표시(restoring.json)를 둔다 → 앱이 꺼져 있는지 다시 본다 → 지금 자료를 before-restore/<때>로 옮긴다 → 풀어 둔 것을 옮겨 넣는다 → 표시를 지운다.
 * 옮기기 전에 멈추면 지금 자료는 그대로이고, 옮기다 실패하면 되돌려 놓는다. 되돌리지 못했거나 도중에 꺼졌으면 표시가 남고, 앱이나 이 명령을 다시 켤 때 마저 되돌린다(finishRestore).
 * 백업에 없는 것(API 키, 음성 모델, 받아 둔 것)은 지금 것을 그대로 둔다. 화면에서 받은 백업에는 회원의 자료가 없으므로, 그때는 지금 있는 회원의 자료도 건드리지 않는다.
 */
const no = (message: string): never => { throw new Error(message); };
const BROKEN = '백업 파일이 깨졌거나 끝까지 받지 못했습니다. 다시 받은 파일로 해 주세요. 지금 자료는 그대로입니다.';

/* ───────── 풀기 ───────── */

/** 폴더 밖을 가리키거나 윈도에서 다른 파일이 되는 이름이면 통째로 그만둔다. 우리가 만든 백업에는 없는 이름이다 */
function assertName(name: string) {
  const bits = name.split('/'), low = bits[0]!.toLowerCase();
  // 윈도에서는 대문자로 적어도 같은 파일이다. 회원의 표를 다른 이름으로 끼워 넣지 못하게 한다
  if (((low === PEOPLE || low === USERS) && low !== bits[0]) || /[\\:*?"<>|\p{Cc}]/u.test(name) || bits.some((b) => b === '' || b === '.' || b === '..' || /[. ]$/.test(b))) no('백업에 쓸 수 없는 이름의 파일이 있어 멈췄습니다. 이 앱에서 만든 백업인지 확인해 주세요. 지금 자료는 그대로입니다.');
}
/** 백업에 넣지 않는 것이 들어 있으면 풀지 않고 지나간다. 남이 넣은 키로 바뀌지 않게 한다. 윈도에서는 대문자로 적어도 같은 파일이므로 소문자로 견준다 */
const isLeft = (given: string) => { const name = given.toLowerCase(), bits = name.split('/'); return SKIP.has(bits[0]!) || bits.some(isSecret) || name.endsWith('.part') || /^auth\.db-/.test(name); };

const BLOCK = 512;
/** tar에서 파일과 이름만 읽는다. 링크나 장치는 받지 않는다 */
function unpack(file: string, to: string) {
  const fd = fs.openSync(file, 'r'), block = Buffer.alloc(BLOCK), chunk = Buffer.alloc(1 << 20);
  const read = (into: Buffer, length: number) => { for (let n = 0; n < length;) { const got = fs.readSync(fd, into, n, length - n, null); if (!got) no(BROKEN); n += got; } };
  const text = (at: number, length: number) => { const part = block.subarray(at, at + length), end = part.indexOf(0); return part.toString('utf8', 0, end < 0 ? length : end); };
  const number = (at: number, length: number) => { const t = text(at, length).trim(); return /^[0-7]+$/.test(t) ? parseInt(t, 8) : no(BROKEN); };
  let long: string | null = null, count = 0;
  try {
    for (;;) {
      read(block, BLOCK);
      if (block.every((x) => x === 0)) { read(block, BLOCK); if (!block.every((x) => x === 0)) no(BROKEN); return count; }
      if (block.reduce((n, x, i) => n + (i >= 148 && i < 156 ? 32 : x), 0) !== number(148, 8)) no(BROKEN);
      const size = number(124, 12), type = text(156, 1) || '0', pad = (BLOCK - (size % BLOCK)) % BLOCK, front = text(345, 155);
      if (type === 'x' || type === 'g') {
        if (size > chunk.length) no(BROKEN);
        const all = Buffer.alloc(size);
        read(all, size); read(chunk, pad);
        // 한 줄은 "길이 이름=값"이다
        for (let at = 0; type === 'x' && at < size;) { const length = parseInt(all.toString('latin1', at, at + 12), 10); if (!(length > 0)) no(BROKEN); const line = all.toString('utf8', at, at + length - 1), m = /^\d+ path=(.*)$/s.exec(line); if (m) long = m[1]!; at += length; }
        continue;
      }
      if (type !== '0' && type !== '5') no('백업에 링크가 들어 있어 멈췄습니다. 이 앱에서 만든 백업인지 확인해 주세요. 지금 자료는 그대로입니다.');
      const name = (long ?? (front ? `${front}/${text(0, 100)}` : text(0, 100))).replace(/^\.\//, '').replace(/\/$/, '');
      long = null;
      if (type === '5') { if (size) no(BROKEN); continue; }
      assertName(name);
      const skip = isLeft(name), out = path.join(to, name);
      if (!skip) fs.mkdirSync(path.dirname(out), {recursive: true});
      // 같은 이름이 두 번 나오면 여기서 멈춘다
      const into = skip ? null : fs.openSync(out, 'wx');
      try { for (let left = size; left > 0;) { const n = Math.min(left, chunk.length); read(chunk, n); if (into !== null) fs.writeSync(into, chunk, 0, n); left -= n; } } finally { if (into !== null) fs.closeSync(into); }
      read(chunk, pad);
      if (!skip) count++;
    }
  } finally { fs.closeSync(fd); }
}
function copyIn(from: string, to: string, inside = ''): number {
  let count = 0;
  for (const f of fs.readdirSync(path.join(from, inside), {withFileTypes: true})) {
    const name = inside ? `${inside}/${f.name}` : f.name;
    if (isLeft(name)) continue;
    assertName(name);
    if (f.isDirectory()) { count += copyIn(from, to, name); continue; }
    if (!f.isFile()) no('폴더에 링크가 들어 있어 멈췄습니다. 지금 자료는 그대로입니다.');
    fs.mkdirSync(path.dirname(path.join(to, name)), {recursive: true});
    fs.copyFileSync(path.join(from, name), path.join(to, name));
    count++;
  }
  return count;
}

/* ───────── 읽을 수 있는지 보기 ───────── */

/** 이 프로그램보다 새 판에서 만든 것이면 그만둔다. 읽지 못하는 영상은 세어 알린다. 백업할 때 이미 깨져 있었을 수 있다 */
function look(folder: string) {
  let videos = 0, broken = 0;
  const members = fs.existsSync(path.join(folder, USERS)) ? fs.readdirSync(path.join(folder, USERS)).filter(isAccountId) : [];
  for (const who of [{id: OWNER.id, dir: folder}, ...members.map((id) => ({id, dir: path.join(folder, USERS, id)}))]) inAccount(who, () => {
    const safely = (work: () => unknown) => { try { work(); return true; } catch (e) { if (!(e instanceof AppError)) throw e; if (e.code === 'newer_version') no(`이 백업은 더 새 판의 앱에서 만들었습니다. ${e.next} 지금 자료는 그대로입니다.`); return false; } };
    if (!safely(readSettings)) broken++;
    for (const id of listProjects()) { videos++; if (!safely(() => { readProject(id); for (const part of ['research', 'script', 'scenes', 'media', 'voice', 'asks', 'sounds'] as const) readPart(id, part); readEdit(id); readFilm(id); })) broken++; }
  });
  return {videos, members: members.length, broken};
}
/** 표에 적힌 회원의 번호. 표를 읽을 수 없으면 오류다 */
function peopleIn(file: string): string[] {
  const db = new DatabaseSync(file, {readOnly: true});
  try { if ((db.prepare('PRAGMA quick_check').get() as {quick_check: string}).quick_check !== 'ok') no(BROKEN); return (db.prepare('SELECT "id" FROM "user"').all() as {id: string}[]).map((u) => u.id); } finally { db.close(); }
}

/* ───────── 바꿔 넣기 ───────── */

const ON = '앱이 켜져 있어 되살리지 않았습니다. 앱의 창을 닫은 뒤 다시 해 주세요. 지금 자료는 그대로입니다.';
/** 옮기는 동안만 있는 표시. kept는 before-restore 안의 폴더 이름, old는 거기로 옮길 지금 자료, had는 백업에서 넣을 것이다 */
const Note = z.strictObject({v: z.literal(1), pid: z.int(), at: z.iso.datetime(), kept: z.string(), old: z.array(z.string()), had: z.array(z.string())});
type Note = z.infer<typeof Note>;
/** 옮기는 일은 몇 초면 끝난다. 이보다 오래된 표시는 그 번호를 다른 프로그램이 이어받은 것으로 본다 */
const LONGEST = 600_000;
const isAlive = (pid: number) => { try { process.kill(pid, 0); return true; } catch (e) { return (e as NodeJS.ErrnoException).code === 'EPERM'; } };
const isMoving = ({pid, at}: Note) => pid !== process.pid && Math.abs(Date.now() - Date.parse(at)) < LONGEST && isAlive(pid);
const stoppedAt = (data: string, kept: string) => path.join(data, EARLIER, `${kept}-stopped`);
/** 어디까지 옮겼든 쓰던 자료로 돌려놓는다. 몇 번을 해도 같다. 넣던 것은 지우지 않고 <때>-stopped로 비켜 둔다. 멈추지 않고 이어서 하는 때는 무엇을 넣었는지(placed) 알므로, 그것만 임시 자리(room)로 되돌린다 */
function putBack(data: string, {kept, old, had}: Note, now?: {placed: Set<string>; room: string}) {
  const from = path.join(data, EARLIER, kept), same = (n: string) => old.find((o) => o.toLowerCase() === n.toLowerCase());
  for (const n of new Set([...had, ...old])) {
    const was = same(n), here = path.join(data, n), ours = now?.placed.has(n), aside = ours ? now!.room : stoppedAt(data, kept);
    // 그 사이에 남이 만든 파일은 그대로 둔다
    if (now && !ours && was === undefined) continue;
    // 쓰던 것이 아직 옮겨지지 않았으면 여기 있는 것이 쓰던 것이다
    if (!fs.existsSync(here) || (was !== undefined && !fs.existsSync(path.join(from, was)))) continue;
    fs.mkdirSync(aside, {recursive: true});
    rename(here, path.join(aside, n));
  }
  for (const n of old) if (fs.existsSync(path.join(from, n))) rename(path.join(from, n), path.join(data, n));
  // 빈 폴더만 지운다. 다른 것이 들어 있으면 둔다
  for (const d of [from, path.join(data, EARLIER)]) try { fs.rmdirSync(d); } catch { /* 비어 있지 않거나 없다 */ }
}
const stuck = (data: string, {kept, old}: Note, e: unknown) => new Error(`되살리다 멈춘 자료를 원래대로 돌려놓지 못했습니다(${(e as NodeJS.ErrnoException).code ?? (e as Error).name}). ${old.length ? `쓰던 자료는 지워지지 않았고 ${path.join(data, EARLIER, kept)}에 있습니다. ` : ''}그 폴더를 옮기거나 지우지 마세요. 자료 폴더를 연 프로그램을 닫고 앱이나 이 명령을 다시 켜면 마저 돌려놓습니다.`);
/** 앱과 이 명령을 켤 때 먼저 부른다. 되살리다 멈춘 것이 없으면 null, 쓰던 자료로 돌려놓았으면 알릴 말이다. 되살리는 중이거나 돌려놓지 못하면 오류이고, 그때는 앱을 켜지 않는다. 빈 자료로 시작하면 자료가 사라진 줄 안다 */
export function finishRestore(data = DATA): string | null {
  const file = path.join(data, NOTE);
  if (!fs.existsSync(file)) return null;
  const note = (() => { try { return Note.parse(JSON.parse(fs.readFileSync(file, 'utf8'))); } catch { return null; } })();
  // 표시를 끝까지 적은 뒤에 옮기기 시작하므로, 읽을 수 없으면 아직 아무것도 옮기지 않았다
  if (!note) { fs.rmSync(file, {force: true}); return null; }
  if (isMoving(note)) throw new Error('백업을 되살리는 중입니다. 끝난 뒤 다시 켜 주세요.');
  const aside = stoppedAt(data, note.kept);
  try { putBack(data, note); fs.rmSync(file, {force: true}); } catch (e) { throw stuck(data, note, e); }
  return `되살리기가 도중에 멈춰 있어 쓰던 자료로 돌려놓았습니다. 백업의 자료를 쓰려면 앱을 끄고 되살리기를 다시 해 주세요.${fs.existsSync(aside) ? ` 백업에서 옮기던 것은 ${aside}에 있고 지워도 됩니다.` : ''}`;
}
/** 켜진 뒤에도 표시가 있는가. 켜는 사이에 되살리기를 시작한 것이다 */
export const isRestoring = (data = DATA) => fs.existsSync(path.join(data, NOTE));

export type Restored = {files: number; videos: number; members: number; broken: number; /** 지금 것을 옮겨 둔 폴더. 옮길 것이 없었으면 null */ kept: string | null; /** 백업한 뒤에 계정을 지웠는데 되살아난 회원의 수 */ revived: number};
/** isBusy는 앱이 켜져 있는지 보는 일이다. 표시를 둔 뒤에 본다. 그보다 늦게 켜지는 앱은 표시를 보고 멈춘다 */
export async function restoreFrom(source: string, data = DATA, isBusy: () => Promise<boolean> = async () => false): Promise<Restored> {
  finishRestore(data);
  const from = path.resolve(source), stat = fs.statSync(from, {throwIfNoEntry: false}) ?? no('백업 파일을 찾을 수 없습니다. 적은 이름을 확인해 주세요.');
  const inside = path.relative(data, from);
  if (stat.isDirectory() && (!inside || (!inside.startsWith('..') && !path.isAbsolute(inside) && !inside.startsWith(EARLIER)))) no('지금 쓰는 자료 폴더에서는 되살릴 수 없습니다. 백업해 둔 파일이나 폴더를 적어 주세요.');
  fs.mkdirSync(data, {recursive: true});
  const {bavail, bsize} = fs.statfsSync(data);
  if (stat.isFile() && bavail * bsize < stat.size * 1.05 + 50 * 1024 ** 2) no('디스크에 빈 공간이 모자랍니다. 백업의 크기만큼 비운 뒤 다시 해 주세요. 지금 자료는 그대로입니다.');
  const room = path.join(data, 'temp', `restore-${randomInt(2 ** 47).toString(36)}`);
  fs.mkdirSync(room, {recursive: true});
  try {
    const files = stat.isDirectory() ? copyIn(from, room) : unpack(from, room), had = fs.readdirSync(room);
    if (!['projects', 'trash', USERS, 'settings.json'].some((n) => had.includes(n))) no('이 앱의 백업이 아닙니다. 지금 자료는 그대로입니다.');
    const seen = look(room), withPeople = had.includes(PEOPLE) || had.includes(USERS), book = path.join(data, PEOPLE);
    const people = had.includes(PEOPLE) ? peopleIn(path.join(room, PEOPLE)) : [], now = had.includes(PEOPLE) && fs.existsSync(book) ? new Set(peopleIn(book)) : null;
    const isPeople = (name: string) => { const low = name.toLowerCase(); return low === USERS || low === PEOPLE || low.startsWith(`${PEOPLE}-`); };
    const old = fs.readdirSync(data).filter((n) => !SKIP.has(n.toLowerCase()) && (isPeople(n) ? withPeople : !isSecret(n)));
    const note: Note = {v: 1, pid: process.pid, at: new Date().toISOString(), kept: new Date().toISOString().replace(/[:.]/g, '-'), old, had}, kept = old.length ? path.join(data, EARLIER, note.kept) : null, file = path.join(data, NOTE);
    // 남겨 두는 파일과 겹치면 옮기기 전에 멈춘다
    if (had.some((n) => fs.existsSync(path.join(data, n)) && !old.some((o) => o.toLowerCase() === n.toLowerCase()))) no('백업에 지금 쓰는 파일과 이름이 겹치는 것이 있어 멈췄습니다. 이 앱에서 만든 백업인지 확인해 주세요. 지금 자료는 그대로입니다.');
    const move = (a: string, b: string) => { if (fs.existsSync(b)) throw Object.assign(new Error('이미 있는 파일'), {code: 'EEXIST'}); rename(a, b); };
    const placed = new Set<string>(), fd = fs.openSync(file, 'wx');
    try { fs.writeFileSync(fd, JSON.stringify(note)); fs.fsyncSync(fd); } finally { fs.closeSync(fd); }
    if (await isBusy().catch((e: unknown) => { fs.rmSync(file, {force: true}); throw e; })) { fs.rmSync(file, {force: true}); no(ON); }
    try {
      if (kept) fs.mkdirSync(kept, {recursive: true});
      for (const n of old) move(path.join(data, n), path.join(kept!, n));
      for (const n of had) { move(path.join(room, n), path.join(data, n)); placed.add(n); }
      // 회원의 API 키는 백업에 없다. 같은 회원이면 지금 쓰던 것을 이어서 쓰게 한다
      if (kept && withPeople) for (const id of fs.existsSync(path.join(data, USERS)) ? fs.readdirSync(path.join(data, USERS)) : []) for (const key of [SEALED, KEY_FILE]) { const was = path.join(kept, USERS, id, key); if (fs.existsSync(was)) fs.copyFileSync(was, path.join(data, USERS, id, key)); }
      fs.rmSync(file, {force: true, maxRetries: 5});
    } catch (e) {
      try { putBack(data, note, {placed, room}); fs.rmSync(file, {force: true, maxRetries: 5}); } catch (again) { throw stuck(data, note, again); }
      no(`자료를 옮기지 못해 원래대로 돌려놓았습니다(${(e as NodeJS.ErrnoException).code ?? (e as Error).name}). 자료 폴더를 연 프로그램을 닫고 다시 해 주세요.`);
    }
    return {files, ...seen, kept, revived: now ? people.filter((id) => !now.has(id)).length : 0};
  } finally { fs.rmSync(room, {recursive: true, force: true, maxRetries: 5}); }
}

/** 앱이 켜져 있는가. 켜진 채로 바꾸면 앱이 옛 자료를 덮어쓴다 */
export const isOn = (port: number) => new Promise<boolean>((done) => { const s = net.connect({host: '127.0.0.1', port, timeout: 2000}); const end = (on: boolean) => { s.destroy(); done(on); }; s.once('connect', () => end(true)); s.once('error', () => end(false)); s.once('timeout', () => end(false)); });

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const from = process.argv[2];
  if (!from) { console.error('쓰는 법: npm run restore -- <백업.tar 또는 모아 둔 폴더>'); process.exit(2); }
  const isBusy = async () => { for (const port of new Set([24317, Number(process.env.PORT) || 24317])) if (await isOn(port)) return true; return false; };
  try {
    if (await isBusy()) no(ON);
    const before = finishRestore();
    if (before) console.log(before);
    const {files, videos, members, broken, kept, revived} = await restoreFrom(from, DATA, isBusy);
    console.log([`파일 ${files}개를 되살렸습니다. 영상 ${videos}편${members ? `, 회원 ${members}명` : ''}입니다.`,
      ...(broken ? [`그 가운데 ${broken}개는 읽을 수 없습니다. 백업할 때 이미 깨져 있었을 수 있습니다.`] : []),
      ...(revived ? [`백업한 뒤에 계정을 삭제한 회원 ${revived}명이 함께 되살아났습니다. 다시 삭제해 주세요.`] : []),
      ...(kept ? [`쓰던 자료는 ${kept}에 그대로 있습니다. 되살린 것을 확인한 뒤 그 폴더를 지워도 됩니다.`] : []), 'API 키는 백업에 들어 있지 않습니다. 새 컴퓨터라면 설정에서 다시 넣어 주세요.'].join('\n'));
  } catch (e) { console.error(e instanceof Error ? e.message : String(e)); process.exit(1); }
}
