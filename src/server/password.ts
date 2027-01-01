import {randomBytes, randomInt} from 'node:crypto';
import {createInterface} from 'node:readline/promises';
import {Writable} from 'node:stream';
import {makeHash, SHORTEST, weak} from './login.ts';

/** 서버에 넣을 두 값을 만든다: npm run password. 비밀번호는 화면에 보이지 않고 어디에도 저장하지 않는다 */

/** 0과 O, 1과 l처럼 헷갈리는 글자는 뺀다 */
const LETTERS = 'abcdefghijkmnpqrstuvwxyz23456789';
const random = () => Array.from({length: 5}, () => Array.from({length: 4}, () => LETTERS[randomInt(LETTERS.length)]).join('')).join('-');

/** Google로 로그인하는 서버에는 비밀번호가 없다. 쿠키에 서명하는 값과 회원의 API 키를 잠그는 값만 만든다 */
if (process.argv.includes('--google')) {
  console.log(`아래 두 줄을 서버의 환경 변수나 .env에 넣어 주세요.\n\nLOGIN_SECRET=${randomBytes(32).toString('base64url')}\nKEYS_SECRET=${randomBytes(32).toString('base64url')}\n\n이 두 값은 대화, 문서, 화면 사진에 남기지 마세요. LOGIN_SECRET을 바꾸면 모두 로그아웃되고, KEYS_SECRET을 바꾸면 저장한 API 키를 모두 다시 넣어야 합니다.`);
  process.exit(0);
}

let quiet = false;
const out = new Writable({write(chunk, _encoding, done) { if (!quiet) process.stdout.write(chunk as Buffer); done(); }});
const input = createInterface({input: process.stdin, output: out, terminal: process.stdin.isTTY === true}), lines = input[Symbol.asyncIterator]();
async function ask(text: string) {
  process.stdout.write(text);
  quiet = true;
  const {value, done} = await lines.next();
  quiet = false;
  process.stdout.write('\n');
  if (done) { console.error('입력이 끝나 멈췄습니다.'); process.exit(1); }
  return value;
}

console.log(`사이트에 로그인할 비밀번호를 정합니다. ${SHORTEST}자 이상이어야 하고, 입력하는 글자는 보이지 않습니다.\n그냥 Enter를 누르면 안전한 비밀번호를 만들어 드립니다.\n`);
let password = '';
for (;;) {
  password = await ask('비밀번호: ');
  if (!password) { password = random(); console.log(`만든 비밀번호: ${password}\n지금 비밀번호 관리 앱이나 종이에 적어 두세요. 다시 보여 드리지 않습니다.`); break; }
  const why = weak(password);
  if (why) { console.log(`쓸 수 없습니다. ${why}\n`); continue; }
  if ((await ask('한 번 더: ')) === password) break;
  console.log('두 번 입력한 것이 다릅니다. 처음부터 다시 해 주세요.\n');
}
input.close();
console.log(`\n아래 두 줄을 서버의 환경 변수에 넣어 주세요. 비밀번호 자체는 넣지 않습니다.\n\nLOGIN_HASH=${await makeHash(password)}\nLOGIN_SECRET=${randomBytes(32).toString('base64url')}\n\n이 두 값도 대화, 문서, 화면 사진에 남기지 마세요. 비밀번호를 바꾸려면 다시 실행해 두 값을 모두 바꾸면 됩니다.`);
