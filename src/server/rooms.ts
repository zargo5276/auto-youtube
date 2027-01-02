import {randomBytes} from 'node:crypto';
import fs from 'node:fs';
import type {FilmProps} from '../video/Film.tsx';
import type {FrameLayout} from '../video/layout.ts';
import type {CaptionPart} from '../video/timeline.ts';
import {account, type Account} from './account.ts';
import {AppError, isFull, writeJson} from './files.ts';

/** 그리는 화면(render.html)이 구간 하나의 할 일을 받고 결과를 보내는 자리. 이름은 구간마다 바뀌는 암호다. 숨긴 브라우저(film.ts)와 접속한 브라우저(visitor.ts)가 함께 쓴다 */

export type Part = {first: number; last: number};
/** 접속한 브라우저가 보내는 것은 믿지 않는다. 크기와 순서를 본다 */
type Guard = {/** 가장 큰 크기 */ most: number; /** 지금까지 받은 끝 */ end: number; /** 지금 받고 있는 조각의 수 */ receiving: number; /** 받을 때마다 부른다. 새 내용이 늘었으면 grew가 참이다 */ touch: (grew: boolean) => void};
type Room = {/** 이 구간의 주인. 남이 암호를 알아도 열지 못한다 */ who: Account; project: string; task: {props: FilmProps} & Part; file: number; /** 디스크가 가득 찼을 때 */ stop: () => void; guard?: Guard};
const rooms = new Map<string, Room>();

export function openRoom(task: Room['task'], project: string, file: string, stop: () => void, guard?: Guard): string {
  const key = randomBytes(24).toString('hex');
  rooms.set(key, {who: account(), project, task, file: fs.openSync(file, 'w'), stop, guard});
  return key;
}
/** 닫으면 그 암호로는 더 쓸 수 없다. 늦게 온 것이 다음 구간에 섞이지 않는다 */
export function closeRoom(key: string) {
  const room = rooms.get(key);
  if (!room) return;
  rooms.delete(key);
  fs.closeSync(room.file);
}
const roomOf = (key: string) => {
  const room = rooms.get(key);
  if (!room || room.who.id !== account().id) throw new AppError('not_found', '없는 주소입니다', '화면을 새로 고쳐 주세요.');
  return room;
};
/** 그리는 화면이 연 구간의 주인과 영상. 문(app.ts)이 이 사람의 이 영상만 열어 준다 */
export const ownerOf = (key: string): {who: Account; project: string} | null => rooms.get(key) ?? null;
export const taskOf = (key: string) => roomOf(key).task;

/** 한 번에 보내는 가장 큰 크기. 서버가 통째로 메모리에 올린다 */
export const CHUNK = 8 * 1024 ** 2;
/** 접속한 브라우저에서 한 구간에 함께 받는 수. 창은 하나씩 보내지만, 끊긴 것을 서버가 아직 모를 때 다시 보낸 것까지 받는다 */
const TOGETHER = 2;
/** 보낸 내용을 읽기 전에 그 구간의 주인인지 보고 자리를 잡는다. 읽는 동안 메모리를 쓰므로 수를 묶는다 */
export async function receiving(key: string, read: () => Promise<unknown>) {
  const {guard} = roomOf(key);
  if (guard && guard.receiving >= TOGETHER) throw new AppError('crowded', '앞서 보낸 것을 받는 중입니다', '잠시 뒤 다시 보내 주세요.');
  if (guard) guard.receiving++;
  try { await read(); } finally { if (guard) guard.receiving--; }
}
/** 머리 부분은 나중에 채우려고 비워 두고 건너뛴다. 그보다 멀리 건너뛰는 것은 순서가 틀린 것이다 */
const SKIP = 1024 ** 2;
/** 머리 부분을 나중에 고쳐 쓰므로 적힌 위치에 쓴다 */
export function receivePart(key: string, at: number, bytes: Uint8Array) {
  const room = roomOf(key), {guard} = room;
  if (guard) {
    const wrong = at > guard.end + SKIP || at + bytes.length > guard.most || (guard.end === 0 && (at !== 0 || String.fromCharCode(...bytes.subarray(4, 8)) !== 'ftyp'));
    if (wrong) throw new AppError('bad_file', '보낸 영상 구간의 형식이 올바르지 않습니다', '영상 만들기를 다시 눌러 주세요.');
  }
  try {
    fs.writeSync(room.file, bytes, 0, bytes.length, at);
    if (guard) { const end = Math.max(guard.end, at + bytes.length), grew = end > guard.end; guard.end = end; guard.touch(grew); }
  } catch (e) {
    if (isFull(e)) room.stop();
    throw e;
  }
}

/** 그리면서 잰 글자의 자리와 나뉜 자막 */
export type Seen = {layout: FrameLayout[]; captions: CaptionPart[]};
/** 다 받은 구간을 제 이름으로 둔다. 이름이 있으면 다시 만들지 않는다 */
export function sealPart(out: string, {first, last}: Part, {layout, captions}: Seen): Seen {
  const inside = {layout: layout.sort((a, b) => a.frame - b.frame), captions: captions.filter((c) => c.from >= first && c.from <= last)};
  writeJson(`${out}.json`, inside);
  fs.renameSync(`${out}.part`, out);
  return inside;
}
