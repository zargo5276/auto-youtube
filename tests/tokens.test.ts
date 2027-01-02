import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import {test} from 'node:test';
import {ROOT} from '../src/server/files.ts';

const WEB = path.join(ROOT, 'src/web');
const files = fs.readdirSync(WEB, {recursive: true, encoding: 'utf8'}).filter((f) => /\.(css|tsx?)$/.test(f)).map((f) => ({name: f, text: fs.readFileSync(path.join(WEB, f), 'utf8')}));

test('색 번호는 tokens.css에만 있다', () => {
  const found = files.filter((f) => f.name !== 'tokens.css').flatMap(({name, text}) => (text.match(/#[0-9a-f]{3,8}\b|\b(?:rgb|hsl|oklch)a?\(/gi) ?? []).map((color) => `${name}: ${color}`));
  assert.deepEqual(found, []);
});

test('화면이 쓰는 색 이름이 tokens.css에 모두 있다', () => {
  const css = files.filter((f) => f.name.endsWith('.css')), tokens = css.find((f) => f.name === 'tokens.css')!.text;
  const made = new Set([...tokens.matchAll(/(--[\w-]+):/g)].map((m) => m[1]!)), used = new Set(css.flatMap((f) => [...f.text.matchAll(/var\((--[\w-]+)/g)].map((m) => m[1]!)));
  // 화면이 그때그때 넣는 값과 한 파일 안에서만 쓰는 크기
  const local = new Set(['--count', '--at', '--side', '--space', '--clip', '--rest', '--gut', '--film', '--tall', '--w', '--pad', '--n', '--k', '--L', '--ls', '--gap', '--lt', '--me']);
  assert.deepEqual([...used].filter((n) => !made.has(n) && !local.has(n)), []);
});
