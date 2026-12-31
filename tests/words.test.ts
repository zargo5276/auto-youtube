import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import {test} from 'node:test';
import {ROOT} from '../src/server/files.ts';

// docs/21-화면-용어.md의 "쓰지 않는 말"이 화면에 남아 있는지 본다. 구버전 시안은 보지 않는다.
const banned = () => {
  const doc = fs.readFileSync(path.join(ROOT, 'docs/21-화면-용어.md'), 'utf8');
  const list = doc.split(/화면에 있으면 안 되는 말\r?\n/)[1]?.split('-->')[0];
  assert.ok(list, '21-화면-용어.md에서 검사용 목록을 찾지 못했다');
  return list.trim().split(/\r?\n/);
};
const strip = (text: string) =>
  text
    .replace(/<!--[\s\S]*?-->|\/\*[\s\S]*?\*\/|^\s*\/\/.*$/gm, '')
    .replace(/data:[a-z/+-]+;base64,[A-Za-z0-9+/=]+/g, '');
const screens = () => {
  const files = ['docs/design/화면-모음-신버전.html', 'docs/design/사이트-시안-4.html'].map((f) => path.join(ROOT, f));
  const web = path.join(ROOT, 'src/web');
  if (fs.existsSync(web))
    for (const f of fs.readdirSync(web, {recursive: true, encoding: 'utf8'})) if (/\.tsx?$/.test(f)) files.push(path.join(web, f));
  return files.filter((f) => fs.existsSync(f));
};

test('화면에 어색한 말이 없다', () => {
  const words = banned();
  assert.ok(words.length > 10);
  const found = screens().flatMap((file) => {
    const text = strip(fs.readFileSync(file, 'utf8'));
    return words.filter((w) => text.includes(w)).map((w) => `${path.basename(file)}: ${w}`);
  });
  assert.deepEqual(found, []);
});
