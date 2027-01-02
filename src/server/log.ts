import fs from 'node:fs';
import path from 'node:path';
import {DATA} from './account.ts';

/**
 * 서버의 기록 (docs/43). 한 줄에 하나씩 JSON으로, 올린 곳의 기록(stdout)과 자료 폴더의 logs/에 함께 적는다.
 * 요청은 날짜.log, 오류와 로그인 거절은 날짜.errors.log다. 누구나 부를 수 있는 주소를 많이 불러 요청의 기록을 밀어내도 오류는 남는다.
 * 남기는 것: 시각, 요청 번호, 정해 둔 주소의 꼴, 상태, 걸린 시간, 거절한 까닭, 오류의 이름과 자리.
 * 남기지 않는 것: 쿠키, 키, 이메일, 주제와 대본, 영상의 번호, 보낸 내용, 주소의 ? 뒤. 오류의 글도 적지 않는다. JSON을 읽지 못한 오류처럼 내용의 일부가 들어 있는 것이 있다.
 */
export const LOGS = 'logs';
/** 검사에서 바꾸는 자리. 하루의 파일이 size를 넘으면 앞의 것 하나만 남기고, days가 지난 것은 지운다. 같은 거절이나 오류는 every 동안 first번까지만 그대로 적고 나머지는 센다. 서로 다른 것도 kinds가지까지만 따로 센다 */
export const keep = {size: 1024 * 1024, days: 14, first: 3, every: 600_000, kinds: 200, now: () => Date.now()};
export type Line = Record<string, string | number | boolean | null | undefined | string[]>;

const EMAIL = /[^\s@<>"']+@[^\s@<>"']+\.[^\s@<>"']+/g;
const AT = /^\s+at (?:.* \()?(?:(?:file:\/\/)?[^()]*?\/?((?:src|node_modules|tests)\/[\w@.+/-]+\.\w+:\d+:\d+)|(node:[\w/]+:\d+:\d+))\)?$/;
/** 오류가 난 자리. 파일:줄:칸만 적는다. 오류의 글에도 "at"으로 시작하는 줄이 있을 수 있어, 글을 떼고 맨 끝에 이어진 줄만 본다 */
function placesOf(e: Error) {
  const stack = String(e.stack ?? ''), start = e.message ? stack.indexOf(e.message) : -1, rows = (start < 0 ? stack : stack.slice(start + e.message.length)).split('\n'), from = rows.findLastIndex((l) => !/^\s+at /.test(l)) + 1;
  return rows.slice(from).flatMap((l) => { const m = AT.exec(l.replaceAll('\\', '/')); return m ? [m[1] ?? m[2]!] : []; }).slice(0, 6);
}
/** 이름과 코드는 프로그램의 낱말일 때만 적는다 */
const word = (x: unknown) => (typeof x === 'string' && /^[\w.-]{1,60}$/.test(x) ? x : undefined);
export function faultOf(e: unknown): Line {
  if (!(e instanceof Error)) return {error: typeof e};
  return {error: word(e.name) ?? 'Error', code: word((e as NodeJS.ErrnoException).code), at: placesOf(e), ...(e.cause instanceof Error && {cause: word(e.cause.name) ?? 'Error'})};
}

const folder = () => path.join(DATA, LOGS), dayOf = (ms: number) => new Date(ms).toISOString().slice(0, 10);
/** 로그인하지 못하고 돌아간 것 */
const isLogin = ({kind, path: at, refused}: Line) => kind === 'request' && refused !== undefined && /^\/api\/(login|auth)(\/|$)/.test(String(at));
let last = '';
function toFile(text: string, part: '' | '.errors') {
  const day = dayOf(keep.now()), file = path.join(folder(), `${day}${part}.log`);
  if (day !== last) {
    fs.mkdirSync(folder(), {recursive: true});
    const oldest = dayOf(keep.now() - keep.days * 86_400_000);
    for (const name of fs.readdirSync(folder())) if (/^\d{4}-\d\d-\d\d(\.errors)?(\.1)?\.log$/.test(name) && name.slice(0, 10) <= oldest) fs.rmSync(path.join(folder(), name), {force: true});
    last = day;
  }
  if ((fs.statSync(file, {throwIfNoEntry: false})?.size ?? 0) + Buffer.byteLength(text) > keep.size) fs.renameSync(file, path.join(folder(), `${day}${part}.1.log`));
  fs.appendFileSync(file, text);
}
/** 기록하지 못해도(디스크가 가득 참) 서비스는 멈추지 않는다 */
function write(line: Line) {
  const text = `${JSON.stringify({at: new Date(keep.now()).toISOString(), ...line})}\n`;
  process.stdout.write(text);
  try { toFile(text, line.kind === 'error' || line.kind === 'crash' || isLogin(line) ? '.errors' : ''); } catch { last = ''; }
}
let held = new Map<string, {line: Line; times: number}>(), since = 0;
/** 세어 둔 것을 한 줄씩 적고 새로 센다. again은 그대로 적지 않은 횟수다 */
function settle() {
  const all = held;
  held = new Map();
  for (const {line, times} of all.values()) if (times > keep.first) write({...line, again: times - keep.first});
}
/** 같은 거절과 오류가 쏟아지면 처음 몇 번만 그대로 적고 나머지는 세어 한 줄로 적는다. 된 요청은 모두 적는다 */
export function log(line: Line) {
  const now = keep.now(), status = Number(line.status ?? 0);
  if (now - since >= keep.every || now < since) { settle(); since = now; }
  if (line.kind === 'error' || (line.kind === 'request' && status < 500 && (status >= 400 || line.refused !== undefined))) {
    const {id: _id, ms: _ms, ...rest} = line, own = JSON.stringify(rest), known = held.has(own) || held.size < keep.kinds, key = known ? own : String(line.kind);
    const had = held.get(key) ?? {line: known ? rest : {kind: line.kind, rest: true}, times: 0};
    held.set(key, had);
    if (++had.times > keep.first) return;
  }
  write(line);
}

/** 서버를 켤 때 한 번. 곳곳에서 적던 글과 오류(console)도 오류의 글을 뺀 꼴로 바꿔 적는다. 적는 쪽도 이용자의 글이나 AI의 답을 넘기지 않는다 */
export function openLog() {
  const say = (kind: string) => (...all: unknown[]) => log({kind, ...Object.assign({}, ...all.filter((x) => x instanceof Error).map(faultOf)), say: all.filter((x) => typeof x === 'string').join(' ').split('\n')[0]!.slice(0, 300).replace(EMAIL, '(이메일)').replace(/\b(users|projects|trash|shares)([\\/])[\w-]+/g, '$1$2:x') || undefined});
  console.error = console.warn = say('error');
  console.log = say('info');
  setInterval(() => { if (keep.now() - since >= keep.every) { settle(); since = keep.now(); } }, keep.every).unref();
  process.on('exit', settle);
  // 잡지 못한 오류는 적고 꺼진다. 올린 곳이 다시 켠다
  process.on('uncaughtException', (e) => { log({kind: 'crash', ...faultOf(e)}); process.exit(1); });
}
