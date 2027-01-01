import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import {test} from 'node:test';
import {ROOT} from '../src/server/files.ts';

test('로그인 전 화면의 글자가 작은 글꼴에 모두 있다', () => {
  const make = fs.readFileSync(path.join(ROOT, 'src/web/fonts/make.py'), 'utf8'), files = [...make.match(/^FILES = \[(.*)\]$/m)![1]!.matchAll(/'([^']+)'/g)].map((m) => m[1]!);
  const has = new Set(fs.readFileSync(path.join(ROOT, 'src/web/fonts/first.txt'), 'utf8')), text = files.map((f) => fs.readFileSync(path.join(ROOT, f), 'utf8')).join('');
  const missing = [...new Set(text)].filter((c) => c >= ' ' && !has.has(c));
  assert.deepEqual(missing, [], '글을 고쳤으면 python src/web/fonts/make.py로 글꼴을 다시 만든다');
});
