import {z} from 'zod';
import type {FilmProps} from '../video/Film.tsx';
import {FPS, SIZE} from '../video/input.ts';
import {account} from './account.ts';
import {AppError, FULL} from './files.ts';
import {COLORS, ff} from './ffmpeg.ts';
import {closeRoom, openRoom, sealPart, type Part, type Seen} from './rooms.ts';
import {cleanSeen} from './seen.ts';

/**
 * 서버 모드에서 영상의 구간은 접속한 사람의 브라우저가 그린다 (docs/34 4장). 서버는 할 일을 주고, 받은 것을 확인하고, 연락이 끊기면 쉰다.
 * 그리는 창은 한 번에 하나다. 창마다 지은 번호(tab)로 가리고, 창이 바뀌면 구간의 암호도 바꿔 앞의 창이 보낸 것을 받지 않는다.
 */

/** 검사에서 바꾸는 자리(초) */
export const patience = {/** 아무 연락이 없으면 작업을 쉰다 */ away: 180, /** 이만큼 연락이 없는 창의 자리는 다른 창이 가져간다 */ lease: 100, /** 창이 보이는데 그림이 늘지 않으면 그 구간을 다시 그린다 */ stall: 120, /** 가려진 창에서, 또는 창을 바꿔 가며 이만큼 그림이 늘지 않으면 쉰다 */ hidden: 600, /** 떠난다고 알린 창이 그 전에 보낸 연락은 늦게 닿아도 이만큼 받지 않는다 */ left: 5,
  /** 구간 하나에 주는 전체 시간. 영상 1초마다 slowest초이고 적어도 least초다. 잰 값(docs/34 8장)은 보이는 창 2.5초, 내린 창 3초라 그보다 13배 넘게 느려야 걸린다. 60초 구간이면 40분이고, 약 100MB를 0.4Mbps로도 보낼 수 있다 */ slowest: 40, least: 600};
/** render.tsx가 정한 1초의 크기(비트) */
export const BITS = 12_000_000;
/** 그림이 복잡하면 정한 크기를 잠깐 넘는다 */
const mostOf = ({first, last}: Part) => Math.ceil(((last - first + 1) / FPS) * (BITS / 8) * 2) + 4 * 1024 ** 2;

type Drawing = {project: string; props: FilmProps; part: Part; out: string; /** 지금 열려 있는 암호 */ key: string | null; checking: boolean; /** 맡기기 시작한 때 */ began: number; /** 그림이 마지막으로 늘어난 때. 다른 창이 넘겨받아도 그대로다 */ moved: number; /** 지금 창이 넘겨받은 때 */ given: number; frame: number; onFrame: (frame: number) => void; end: PromiseWithResolvers<Seen>};
type Seat = {project: string; /** 그리는 창. 없으면 먼저 온 창이 맡는다 */ tab: string | null; hidden: boolean; seen: number; /** 방금 떠난 창 */ left: {tab: string; at: number} | null; drawing: Drawing | null};
/** 한 사람의 작업은 하나뿐이라 자리도 하나다 */
const seats = new Map<string, Seat>();
const mine = (project: string) => { const seat = seats.get(account().id); return seat?.project === project ? seat : null; };

export function openSeat(project: string) { seats.set(account().id, {project, tab: null, hidden: false, seen: Date.now(), left: null, drawing: null}); }
export function closeSeat(project: string) { if (mine(project)) seats.delete(account().id); }

/** 구간을 처음부터 다시 그리게 한다 */
function restart(d: Drawing) { if (d.key) closeRoom(d.key); d.key = null; }
function hand(seat: Seat, d: Drawing) {
  seat.seen = d.given = Date.now();
  d.frame = 0;
  d.key = openRoom({props: d.props, ...d.part}, d.project, `${d.out}.part`, () => d.end.reject(FULL), {most: mostOf(d.part), end: 0, receiving: 0, touch: (grew) => { seat.seen = Date.now(); if (grew) d.moved = seat.seen; }});
}

export const Beat = z.strictObject({tab: z.uuid(), /** 이 창이 그리고 있는 구간 */ key: z.string().max(64).nullable(), /** 그 구간에서 그린 장 수 */ frame: z.int().min(0).max(10_000_000), /** 창이 가려지거나 내려가 있다 */ hidden: z.boolean(), /** 그리지 못한 까닭 */ failed: z.string().max(300).nullable(), /** 다른 창이 그리고 있어도 가져온다 */ take: z.boolean()});
/** none은 그릴 것이 없는 때, other는 다른 창이 그리는 때다. key가 바뀌면 그 구간을 새로 그린다 */
export type Answer = {state: 'none' | 'other'} | {state: 'mine'; key: string | null};
/** 창이 몇 초마다 보내는 연락 */
export function beat(project: string, {tab, key, frame, hidden, failed, take}: z.infer<typeof Beat>): Answer {
  const seat = mine(project), now = Date.now();
  if (!seat) return {state: 'none'};
  if (seat.left?.tab === tab && now - seat.left.at < patience.left * 1000) return {state: 'other'};
  const d = seat.drawing;
  if (seat.tab !== tab) {
    if (seat.tab !== null && !take && now - seat.seen < patience.lease * 1000) return {state: 'other'};
    seat.tab = tab;
    if (d) restart(d);
  }
  Object.assign(seat, {seen: now, hidden});
  if (d?.key && key === d.key) {
    if (failed !== null) d.end.reject(new Error(`접속한 브라우저: ${failed.replace(/\s+/g, ' ')}`));
    else if (frame > d.frame && frame <= d.part.last - d.part.first + 1) { d.frame = frame; d.moved = now; d.onFrame(frame); }
  }
  // 확인하는 중이거나 그리지 못했다고 알린 구간은 곧 끝난다. 다음 연락 때 새 구간을 준다
  if (d && !d.key && !d.checking) hand(seat, d);
  return {state: 'mine', key: failed === null ? d?.key ?? null : null};
}
/** 창을 닫거나 새로 고친다. 기다리지 않고 바로 다른 창이 맡을 수 있다 */
export function leaveSeat(project: string, tab: string) {
  const seat = mine(project);
  if (!seat) return;
  seat.left = {tab, at: Date.now()};
  if (seat.tab !== tab) return;
  seat.tab = null;
  if (seat.drawing) restart(seat.drawing);
}

/** 쉬는 것은 실패가 아니다. 만든 구간은 남고 "이어서 만들기"로 잇는다 */
const REST = {
  away: '만들던 창이 닫혔거나 인터넷이 끊겼습니다. PC에서 이어서 만들어 주세요.',
  hidden: '창이 오래 가려져 있어 멈췄습니다. 창을 앞에 두고 이어서 만들어 주세요.',
  slow: '한 부분을 만드는 데 너무 오래 걸려 멈췄습니다. 다른 프로그램을 닫거나 더 빠른 PC에서 이어서 만들어 주세요.',
};
const resting = (why: keyof typeof REST) => new AppError('resting', '영상 만들기를 쉬고 있습니다', REST[why]);

/** 구간 하나를 접속한 브라우저에 맡기고 기다린다 */
export async function drawByVisitor(project: string, props: FilmProps, part: Part, out: string, signal: AbortSignal, onFrame: (frame: number) => void): Promise<Seen> {
  const seat = mine(project);
  if (!seat) throw new Error('그릴 자리가 없습니다');
  const d: Drawing = {project, props, part, out, key: null, checking: false, began: Date.now(), moved: Date.now(), given: Date.now(), frame: 0, onFrame, end: Promise.withResolvers()}, stop = () => d.end.reject(signal.reason), most = Math.max(patience.least, patience.slowest * ((part.last - part.first + 1) / FPS));
  // 소리를 섞는 차례를 기다리는 동안에는 창이 없어도 된다. 그릴 때부터 센다
  seat.seen = Date.now();
  seat.drawing = d;
  d.end.promise.catch(() => {});
  signal.addEventListener('abort', stop, {once: true});
  const watch = setInterval(() => {
    const now = Date.now(), quiet = (now - seat.seen) / 1000, still = (now - d.moved) / 1000, held = (now - d.given) / 1000;
    if (d.checking) return;
    if (quiet > patience.away) d.end.reject(resting('away'));
    else if ((now - d.began) / 1000 > most) d.end.reject(resting('slow'));
    else if (still > patience.hidden) d.end.reject(resting('hidden'));
    else if (d.key && !seat.hidden && quiet < 30 && Math.min(still, held) > patience.stall) d.end.reject(new Error('접속한 브라우저: 진행이 없어 멈췄습니다'));
  }, 250);
  try {
    signal.throwIfAborted();
    return sealPart(out, part, await d.end.promise);
  } finally {
    clearInterval(watch);
    signal.removeEventListener('abort', stop);
    restart(d);
    seat.drawing = null;
  }
}

let checking: Promise<unknown> = Promise.resolve();
/** 다 보낸 구간을 확인하고 받는다 */
export async function finishPart(key: string, {layout, captions}: Seen) {
  const d = seats.get(account().id)?.drawing;
  if (!d || d.key !== key) throw new AppError('not_found', '없는 주소입니다', '화면을 새로 고쳐 주세요.');
  d.checking = true;
  restart(d);
  // 여럿이 함께 보내도 하나씩 본다. 메모리가 작은 서버에서 ffprobe가 겹치지 않게 한다
  const turn = checking.then(() => checkPart(`${d.out}.part`, d.props, d.part));
  checking = turn.catch(() => {});
  try {
    await turn;
    d.end.resolve(cleanSeen({layout, captions}, d.props, d.part));
  } catch (e) {
    d.end.reject(e);
    throw new AppError('bad_file', '보낸 영상 구간의 형식이 올바르지 않습니다', '영상 만들기를 다시 눌러 주세요.');
  }
}
/** 정한 크기의 H.264 영상 하나가 장 수까지 맞게 들었는가. 형식을 정해 놓고 열어, 다른 파일을 가리키는 글 같은 것을 읽지 않는다 */
async function checkPart(file: string, {orientation}: FilmProps, {first, last}: Part) {
  const {stdout} = await ff('ffprobe', ['-v', 'error', '-protocol_whitelist', 'file', '-f', 'mp4', '-count_packets', '-show_entries', 'stream=codec_name,width,height,r_frame_rate,nb_read_packets,pix_fmt', '-of', 'json', file], {seconds: 60});
  const {streams} = JSON.parse(stdout) as {streams: Record<string, unknown>[]}, [v] = streams, want = SIZE[orientation];
  const got = [streams.length, v?.codec_name, v?.width, v?.height, v?.r_frame_rate, Number(v?.nb_read_packets), COLORS.includes(String(v?.pix_fmt))], right = [1, 'h264', want.width, want.height, `${FPS}/1`, last - first + 1, true];
  if (got.join() !== right.join()) throw new Error(`접속한 브라우저: 구간이 ${got.join()}입니다. ${right.join()}이어야 합니다`);
}
