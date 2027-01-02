import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import {test} from 'node:test';
import {ROOT} from '../src/server/files.ts';

const open = (f: string) => fs.readFileSync(path.join(ROOT, f), 'utf8'), make = open('src/web/fonts/make.py');
/** make.py에 적은 파일의 이름. 글 화면의 폴더는 통째로 본다 */
const filesOf = (name: string) => [...make.match(new RegExp(`^${name} = \\[(.*)\\]$`, 'm'))![1]!.matchAll(/'(src\/[^'{]+)'/g)].map((m) => m[1]!);
const info = fs.readdirSync(path.join(ROOT, 'src/web/info')).filter((f) => /\.tsx?$/.test(f)).map((f) => `src/web/info/${f}`);
for (const [what, short, files] of [['로그인 전 화면', 'first', filesOf('FILES')], ['글 화면', 'read', [...info, ...filesOf('READ')]]] as const) test(`${what}의 글자가 작은 글꼴에 모두 있다`, () => {
  assert.ok(files.length > 5);
  const has = new Set(open(`src/web/fonts/${short}.txt`)), missing = [...new Set(files.map(open).join(''))].filter((c) => c >= ' ' && !has.has(c));
  assert.deepEqual(missing, [], '글을 고쳤으면 python src/web/fonts/make.py로 글꼴을 다시 만든다');
});
