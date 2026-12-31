import assert from 'node:assert/strict';
import fs from 'node:fs';
import {test} from 'node:test';

// docs/17-기술스택.md의 1장이 package.json과 같은지 본다. 부품을 바꾸고 문서를 안 고치면 실패한다.
test('기술스택 문서가 package.json과 같다', () => {
  const pkg = JSON.parse(fs.readFileSync(new URL('../package.json', import.meta.url), 'utf8'));
  const doc = fs.readFileSync(new URL('../docs/17-기술스택.md', import.meta.url), 'utf8');
  const table = doc.split('## 1. ')[1]?.split('\n## ')[0] ?? '';
  const written = Object.fromEntries([...table.matchAll(/^\| `([^`]+)` \| ([^| ]+) \|/gm)].map((m) => [m[1], m[2]]));
  assert.deepEqual(written, {...pkg.dependencies, ...pkg.devDependencies});
});
