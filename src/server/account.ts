import {AsyncLocalStorage} from 'node:async_hooks';
import fs from 'node:fs';
import path from 'node:path';

/**
 * 지금 누구의 일인가. 요청의 문(app.ts)이 정하고, 그 요청에서 이어지는 일은 모두 이 계정의 폴더만 읽고 쓴다 (docs/36 4장).
 * 이 PC에서 혼자 켜면 언제나 주인이고 계정 폴더가 곧 자료 폴더다. 서버 모드에서 누구인지 모르면 주인으로 보지 않고 멈춘다.
 */

export const ROOT = path.resolve(import.meta.dirname, '../..');
/** 검사는 임시 폴더로 한다 */
export const DATA = process.env.DATA_DIR ? path.resolve(process.env.DATA_DIR) : path.join(ROOT, 'data');
/** 인터넷에 올린 서버로 켰는가. 이 PC에서 켜면 언제나 거짓이다. 나머지 설정은 site.ts가 본다 */
export const SERVER_MODE = process.env.SERVER_MODE === '1';
/** 영상의 그림을 접속한 사람의 브라우저가 그리는가. 서버 모드의 기본이다. 메모리가 넉넉한 서버에서 FILM_BY=server로 켜면 이 PC에서처럼 서버가 숨긴 브라우저로 그린다 */
export const BY_VISITOR = SERVER_MODE && process.env.FILM_BY !== 'server';

export type Account = {id: string; /** 이 사람의 자료 폴더 */ dir: string};
/** 이 PC의 나. 서버 모드에서는 비밀번호로 들어온 운영자다. 이미 있는 자료를 옮기지 않게 자료 폴더를 그대로 쓴다 */
export const OWNER: Account = {id: 'owner', dir: DATA};
export const USERS = 'users';
/** 번호는 서버가 만든다. 폴더의 이름이 되므로 모양을 좁게 둔다. 윈도는 대문자와 소문자를 같은 폴더로 본다 */
const ACCOUNT_ID = /^[a-z0-9]{8,40}$/;
export const isAccountId = (id: string) => ACCOUNT_ID.test(id);
export function accountOf(id: string): Account {
  if (!ACCOUNT_ID.test(id)) throw new Error('계정 번호의 모양이 다릅니다');
  return {id, dir: path.join(DATA, USERS, id)};
}
/** 서버를 켜고 끌 때처럼 모두를 차례로 볼 때만 쓴다 */
export function allAccounts(): Account[] {
  const home = path.join(DATA, USERS);
  if (!SERVER_MODE || !fs.existsSync(home)) return [OWNER];
  return [OWNER, ...fs.readdirSync(home, {withFileTypes: true}).filter((f) => f.isDirectory() && ACCOUNT_ID.test(f.name)).map((f) => accountOf(f.name))];
}

const store = new AsyncLocalStorage<Account>();
/** work와 거기서 이어지는 일을 모두 이 사람의 일로 한다 */
export const inAccount = <T>(who: Account, work: () => T): T => store.run(who, work);
export function account(): Account {
  const who = store.getStore();
  if (who) return who;
  // 이용자에게 보일 오류(AppError)가 아니라 프로그램의 잘못이다. 500으로 끝나고 아무것도 쓰지 않는다
  if (SERVER_MODE) throw new Error('누구의 일인지 모르는 채로 자료를 열려고 했습니다');
  return OWNER;
}
export const isOwner = () => account().id === OWNER.id;
/** 메모리에 적는 표시. 두 사람의 영상 번호가 같아도 섞이지 않는다 */
export const own = (id: string) => `${account().id}/${id}`;
