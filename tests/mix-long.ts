import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {after, test} from 'node:test';
import {mixCheck} from './mix-check.ts';

/** 가장 긴 영상(16분)을 섞는다. 오래 걸려 test:film에서 돌린다 */
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'studio-test-sound-'));
after(() => fs.rmSync(tmp, {recursive: true, force: true}));
test('16분을 섞는 동안 메모리가 200MB 넘게 늘지 않고, 크기와 시각이 맞는다', async () => { const used = await mixCheck(tmp, 16); assert.ok(used < 200, `${used}MB`); });
