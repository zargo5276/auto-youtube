import fs from 'node:fs';
import path from 'node:path';
import {account, DATA, isAccountId, isOwner, SERVER_MODE} from './account.ts';
import {AppError, KEEP, listProjects, listTrash, sizeOf, storage} from './files.ts';
import {dropScratch, isApart, SCRATCH, scratch, sweepScratch} from './scratch.ts';
import {countToday, record} from './usage.ts';

/**
 * 회원 한 사람이 쓸 수 있는 만큼 (docs/36 4-5). 값은 모두 여기에서 고친다. 운영자와 이 PC에서 혼자 켠 때에는 한도가 없다.
 * 서버 한 대를 여럿이 나눠 쓰므로 한 사람이 디스크와 차례를 모두 차지하지 못하게 한다. 돈에는 한도를 두지 않는다. 쓸 때마다 금액을 확인받는다.
 */
const MB = 1024 * 1024;
export const MEMBER = {/** 영상의 수. 휴지통에 있는 것도 센다 */ videos: 3, /** 자료와 음성의 크기. 완성 영상은 빼고 센다 */ bytes: 100 * MB, /** 올리는 파일 하나 */ file: 50 * MB, /** 하루에 서버가 대신 하는 큰 일: 전체 더빙, 영상 만들기, 올린 영상 바꾸기와 분석 */ turns: 10, /** 완성 영상을 두는 날 */ filmDays: 30};
/** 로그인하지 않은 사람에게 보내는 영상(공유한 영상과 예시 영상). outflow.ts가 센다 */
export const PUBLIC = {/** 한 주소에서 함께 여는 연결. 한 교실이나 사무실은 같은 주소로 들어오므로 넉넉히 둔다 */ each: 30, /** 서버 전체가 하루에 보내는 양 */ day: 20 * 1024 ** 3};
/** 휴지통에 두는 날. 서버에서만 저절로 비운다. 이 PC에서는 스스로 지우지 않는다 */
export const TRASH_DAYS = 30;
/** 서버의 디스크에 이만큼도 남지 않으면 새로 올리기를 모두 멈춘다 */
export const disk = {spare: 100 * MB, free: () => { const {bavail, bsize} = fs.statfsSync(DATA); return bavail * bsize; }};

export const isLimited = () => SERVER_MODE && !isOwner();
const videosNow = () => listProjects().length + listTrash().length;
/** 완성 영상과 그것을 모아 둔 폴더는 30일 뒤에 지우므로 세지 않는다 */
const bytesNow = () => sizeOf(account().dir, (name, depth) => (depth === 2 && (name === 'render' || name === KEEP)));
const mb = (bytes: number) => `${Math.round(bytes / MB)}MB`;

/** 지금 만들고 있는 영상의 수. 복사는 몇 초가 걸려, 그 사이에 또 누른 것까지 세지 않으면 한도를 넘는다 */
const making = new Map<string, number>();
/** 영상을 하나 더 만들기 전에. 기다리지 않고 자리를 잡는다. 돌려주는 것은 다 만들었거나 실패한 뒤에 한 번 부른다 */
export function holdVideo(): () => void {
  if (!isLimited()) return () => {};
  const {id} = account(), now = making.get(id) ?? 0;
  if (videosNow() + now < MEMBER.videos) {
    making.set(id, now + 1);
    return () => { const left = making.get(id)! - 1; if (left) making.set(id, left); else making.delete(id); };
  }
  const trash = listTrash().length;
  throw new AppError('limit', `영상은 ${MEMBER.videos}편까지 만들 수 있습니다`, trash ? `휴지통에 있는 ${trash}편도 셉니다. 설정의 저장에서 완전히 삭제하면 새로 만들 수 있습니다.` : '필요 없는 영상을 휴지통으로 옮긴 뒤, 설정의 저장에서 완전히 삭제해 주세요.');
}

/** 지금 받고 있는 것의 크기. 여럿을 함께 올려 한도를 넘기지 못하게 한다 */
const coming = new Map<string, number>();
/** 올리는 파일의 크기. 저장하지 않고 재기만 하는 것도 본다 */
export function assertFile(size: number | null) {
  if (!isLimited()) return;
  if (size === null) throw new AppError('bad_input', '파일의 크기를 알 수 없습니다', '화면을 새로 고친 뒤 다시 올려 주세요.');
  if (size > MEMBER.file) throw new AppError('too_large', '파일이 너무 큽니다', `${mb(MEMBER.file)}보다 작은 파일을 넣어 주세요.`);
}
/** 만들고 있는 영상들이 앞으로 쓸 크기 */
const promised = new Map<symbol, number>();
const spare = () => disk.free() - [...promised.values()].reduce((a, b) => a + b, 0);
/** 서버의 디스크에 이만큼을 더 쓸 수 있는가. 저장하지 않고 재기만 하는 파일도 받는 동안에는 디스크를 쓴다 */
export function assertDisk(size: number) {
  if (SERVER_MODE && spare() - size < disk.spare) throw new AppError('limit', '서버의 저장 공간이 부족해 새로 넣을 수 없습니다', '만들어 둔 영상은 그대로 있습니다. 잠시 뒤 다시 시도하거나 운영자에게 알려 주세요.');
}
/** 영상을 만드는 동안 쓸 자리를 잡아 둔다. 몇 분을 그린 뒤에 모자란 것을 알게 되지 않도록 먼저 본다. set은 남은 크기를 고치고, 0이면 푼다 */
/** 임시 디스크를 쓸 때 거기에 쓸 크기 */
const lent = new Map<symbol, number>();
/** size는 만드는 동안 쓸 크기, final은 그 가운데 자료 폴더에 남는 완성본의 크기다. 임시 디스크를 쓰면 두 곳을 따로 본다 */
export function holdDisk(size: number, final = size, isBusy: (id: string) => boolean = () => true): (left: number, final?: number) => void {
  if (!SERVER_MODE) return () => {};
  if (isApart()) {
    const key = Symbol(), left = () => scratch.free() - [...lent.values()].reduce((a, b) => a + b, 0) - size;
    if (spare() - final < disk.spare) throw new AppError('limit', `서버의 저장 공간이 부족해 영상을 만들 수 없습니다. 필요한 양 ${mb(final)}`, '필요 없는 영상을 완전히 삭제하거나 운영자에게 알려 주세요.');
    if (left() < disk.spare) sweepScratch(isBusy, () => left() < disk.spare);
    if (left() < disk.spare) throw new AppError('limit', `서버의 임시 저장 공간이 부족해 영상을 만들 수 없습니다. 필요한 양 ${mb(size)}`, '다른 영상이 만들어지는 중일 수 있습니다. 잠시 뒤 다시 시도하거나 운영자에게 알려 주세요.');
    lent.set(key, size);
    promised.set(key, final);
    return (now, end = now) => { if (now > 0) { lent.set(key, now); promised.set(key, end); } else { lent.delete(key); promised.delete(key); } };
  }
  // 임시 폴더를 따로 적었어도 같은 디스크면 완성본을 옮기는 동안 둘이 함께 있다
  if (SCRATCH) size += final;
  if (spare() - size < disk.spare) throw new AppError('limit', `서버의 저장 공간이 부족해 영상을 만들 수 없습니다. 필요한 양 ${mb(size)}`, '만들어 둔 구간은 그대로 있습니다. 필요 없는 영상을 완전히 삭제하거나 운영자에게 알려 주세요.');
  const key = Symbol();
  promised.set(key, size);
  return (left, end = left) => { if (left > 0) promised.set(key, left + (SCRATCH ? end : 0)); else promised.delete(key); };
}
/** 사람마다 마지막으로 재는 것 */
const sizing = new Map<string, Promise<unknown>>();
/**
 * 자료가 늘어나는 일을 하기 전에. size는 늘어날 크기이고, 모르면 0이다. whole은 용량에 세지 않는 완성 영상까지 더해 디스크에 쓸 크기다. 돌려주는 것은 끝난 뒤에 부른다.
 * 한 사람의 것은 온 차례대로 하나씩 재고 잡는다. 함께 재면 서로의 크기를 몰라 한도를 넘거나, 들어갈 것까지 모두 거절한다
 */
export async function holdRoom(size = 0, whole = size): Promise<() => void> {
  assertDisk(whole);
  if (!isLimited()) return () => {};
  const {id} = account();
  const take = async () => {
    // 재는 사이에 끝난 것은 잰 값에 들지 않았을 수 있어, 재기 전에 잡혀 있던 것으로 센다
    const held = coming.get(id) ?? 0, used = await bytesNow();
    if (used + held + size > MEMBER.bytes || used >= MEMBER.bytes) throw new AppError('limit', '저장할 수 있는 용량을 모두 썼습니다', `한 사람이 ${mb(MEMBER.bytes)}까지 쓸 수 있고 지금 ${mb(used)}를 쓰고 있습니다. 설정의 저장에서 휴지통을 비우거나, 필요 없는 영상과 목소리를 삭제해 주세요.`);
    coming.set(id, (coming.get(id) ?? 0) + size);
  };
  const turn = (sizing.get(id) ?? Promise.resolve()).then(take, take);
  sizing.set(id, turn);
  try { await turn; } finally { if (sizing.get(id) === turn) sizing.delete(id); }
  return () => { const left = (coming.get(id) ?? 0) - size; if (left > 0) coming.set(id, left); else coming.delete(id); };
}
/** 영상 폴더를 통째로 베끼는 동안 그만큼 자리를 잡아 둔다 */
export async function holdCopy(from: string) {
  if (!SERVER_MODE) return () => {};
  const skip = (...names: string[]) => (name: string, depth: number) => depth === 0 && names.includes(name);
  return holdRoom(await sizeOf(from, skip(KEEP, 'render')), await sizeOf(from, skip(KEEP)));
}

/** 오늘 더 시킬 수 있는가. 큰 파일을 받거나 금액을 묻기 전에 부른다 */
export function assertTurns() {
  if (isLimited() && countToday('server') >= MEMBER.turns) throw new AppError('limit', `오늘 할 수 있는 작업 ${MEMBER.turns}번을 모두 썼습니다`, '전체 더빙, 영상 만들기, 올린 영상 바꾸기와 분석을 합친 횟수입니다. 내일 다시 할 수 있습니다.');
}
/** 차례가 와서 정말 시작한 때에 적는다. 기다리다 그만둔 것은 세지 않는다. 기다리는 사이에 다른 일로 횟수를 다 썼을 수 있어 다시 본다 */
export function spendTurn(task: string, project: string | null) {
  assertTurns();
  if (isLimited()) record({project, tool: 'server', task, role: null, ok: true, count: 1});
}

/** 설정 화면에 보일 것. 한도가 없는 사람에게는 null이다 */
export async function limitsNow() {
  if (!isLimited()) return null;
  return {videos: {used: videosNow(), most: MEMBER.videos}, bytes: {used: await bytesNow(), most: MEMBER.bytes}, turns: {used: countToday('server'), most: MEMBER.turns}, file: MEMBER.file, film_days: MEMBER.filmDays};
}

/** 완성한 때. 완성하지 않고 둔 구간만 있으면 마지막 구간을 만든 때다 */
function madeAt(folder: string) {
  const at = (name: string) => fs.statSync(path.join(folder, name), {throwIfNoEntry: false})?.mtimeMs, all = fs.existsSync(folder) ? fs.readdirSync(folder).flatMap((name) => at(name) ?? []) : [];
  return at('film.mp4') ?? (all.length ? Math.max(...all) : undefined);
}
/** 저절로 지워지는 때와 남은 날. 오늘 지워지면 0이다 */
const leftOf = (from: number, days: number, now: number) => { const until = from + days * 86_400_000; return {until: new Date(until).toISOString(), days_left: Math.max(0, Math.ceil((until - now) / 86_400_000))}; };
/** 회원의 완성 영상이 지워질 때. 운영자와 이 PC, 예시 영상은 지우지 않으므로 null이다 */
export function filmLeft(id: string, now = Date.now()) {
  if (!isLimited() || !isAccountId(account().id)) return null;
  const folder = path.join(account().dir, 'projects', id, 'render');
  return fs.existsSync(path.join(folder, 'film.mp4')) ? leftOf(madeAt(folder)!, MEMBER.filmDays, now) : null;
}
/** 휴지통에 넣은 영상이 지워질 때. 서버에서만 지운다. 넣은 때를 모르면 처음 본 날부터 세므로 아직 null이다 */
const trashLeft = (at: number | null, now = Date.now()) => (SERVER_MODE && at !== null ? leftOf(at, TRASH_DAYS, now) : null);
/** 설정의 저장에 보일 것 */
export async function storageNow() { const {trash, ...rest} = await storage(); return {...rest, trash: trash.map((t) => ({...t, /** 저절로 지워지는 때와 남은 날 */ left: trashLeft(t.at)}))}; }
/** 서버를 켤 때와 하루에 한 번, 사람마다. 회원의 완성 영상을 오래되면 지운다. 대본과 자료는 그대로라 다시 만들 수 있다. isBusy가 참인 영상은 쓰는 중이라 다음 날 다시 본다 */
export function dropOldFilms(now: number, isBusy: (id: string) => boolean) {
  if (!isLimited()) return;
  for (const id of listProjects()) {
    if (isBusy(id)) continue;
    const dir = path.join(account().dir, 'projects', id), made = madeAt(path.join(dir, 'render'));
    if (made === undefined || now - made < MEMBER.filmDays * 86_400_000) continue;
    for (const name of ['render', KEEP, 'thumbs/view-film.jpg']) fs.rmSync(path.join(dir, name), {recursive: true, force: true});
    dropScratch(id);
  }
}
