import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import {test} from 'node:test';
import {isPage, OPEN} from '../src/pages.ts';
import {ROOT} from '../src/server/files.ts';
import {UNSURE_DAYS} from '../src/server/goodbye.ts';
import {MEMBER, TRASH_DAYS} from '../src/server/limits.ts';
import {LONG, SHORT} from '../src/server/login.ts';
import {ALLOWED, PRICE_PAGES, PRICED} from '../src/web/numbers.ts';
import {RELEASES} from '../src/web/info/releases.ts';

/** 이용 요금, 약관, 처리방침에 적은 것이 프로그램이 하는 일과 같은가 */
const open = (f: string) => fs.readFileSync(path.join(ROOT, f), 'utf8').replaceAll('\r\n', '\n');

test('글로 알리는 한도는 서버가 막는 값과 같다', () => {
  const HOUR = 3_600_000, MB = 1024 * 1024;
  assert.deepEqual({...ALLOWED}, {videos: MEMBER.videos, megabytes: MEMBER.bytes / MB, file: MEMBER.file / MB, turns: MEMBER.turns, film_days: MEMBER.filmDays, trash_days: TRASH_DAYS, unsure_days: UNSURE_DAYS, stay_hours: SHORT / HOUR, keep_days: LONG / HOUR / 24});
});

test('바뀐 점에는 올린 버전이 모두 있고 날짜가 CHANGELOG와 같다', () => {
  const log = new Map([...open('CHANGELOG.md').matchAll(/^## \[(\d+\.\d+)\.0\] - (\S+)$/gm)].map((m) => [m[1]!, m[2]!])), shown = new Map(RELEASES.map((r) => [r.version, r.on]));
  assert.ok(log.size >= 3);
  for (const [version, on] of log) assert.equal(shown.get(version), on, `releases.ts의 ${version}에 날짜를 적는다`);
  for (const [version, on] of shown) if (on !== null) assert.ok(log.has(version), `${version}은 CHANGELOG에 없다`);
});

test('가격을 확인한 페이지는 https이고, 확인한 날짜가 있다', () => {
  for (const url of Object.values(PRICE_PAGES)) assert.equal(new URL(url).protocol, 'https:');
  assert.match(PRICED.on, /^\d{4}-\d\d-\d\d$/);
});

test('법 문서와 가입 확인, 지표는 이 PC에서는 없는 주소다', () => {
  for (const at of ['/pricing', '/contact', '/terms', '/privacy', '/welcome', '/admin']) { assert.ok(isPage(at, true), at); assert.ok(!isPage(at, false), at); }
  for (const at of ['/', '/help', '/updates']) assert.ok(isPage(at, false), at);
  assert.ok(Object.keys(OPEN).every((at) => isPage(at, true)));
});

test('처리방침에 적은 Remotion의 사용 신호는 부품이 실제로 보내는 것과 같다', () => {
  const sent = open('node_modules/@remotion/licensing/dist/register-usage-event.js');
  for (const name of ['event', 'host', 'succeeded', 'idempotencyKey', 'apiKey', 'isStill', 'isProduction']) assert.ok(sent.includes(name), name);
  const body = /JSON\.stringify\(\{([\s\S]*?)\}\)/.exec(sent)![1]!.split(',').map((l) => l.split(':')[0]!.trim()).filter(Boolean).toSorted();
  assert.deepEqual(body, ['apiKey', 'event', 'host', 'idempotencyKey', 'isProduction', 'isStill', 'succeeded'], '보내는 것이 늘었으면 src/web/info/Privacy.tsx를 고친다');
});
