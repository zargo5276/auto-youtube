import fs from 'node:fs';
import path from 'node:path';
import {z} from 'zod';
import type {JobKind} from '../schema.ts';
import {account, DATA, inAccount, isAccountId, SERVER_MODE} from './account.ts';
import {listProjects, readPart, SEALED, writeJson} from './files.ts';
import type {Member} from './login.ts';
import {filmsMade} from './usage.ts';

/**
 * 운영 지표 (docs/41 7-11). 합계만 센다. 이름, 이메일, 주제, 영상의 번호, 누가 무엇을 했는지는 나가지 않는다. 지운 계정은 합계에서도 빠진다.
 * 회원이 처음 지나간 때만 그 회원의 폴더(firsts.json)에 적고, 연 횟수와 실패한 수는 날마다의 수로 자료 폴더(counts.json)에 적는다.
 */

/* ───────── 회원이 처음 지나간 때 ───────── */

const First = z.string().nullable().default(null), Firsts = z.strictObject({v: z.literal(1), /** API 키를 연결했다 */ key: First, /** 대본을 확정했다 */ script: First, /** 완성한 영상을 받았다 */ download: First});
const firstsFile = () => path.join(account().dir, 'firsts.json');
function readFirsts() { try { return Firsts.parse(JSON.parse(fs.readFileSync(firstsFile(), 'utf8'))); } catch { return Firsts.parse({v: 1}); } }
/** 회원만 센다. 운영자, 이 PC, 예시를 보는 사람은 세지 않는다. 적지 못해도 하던 일은 그대로 된다 */
export function mark(what: 'key' | 'script' | 'download') {
  if (!SERVER_MODE || !isAccountId(account().id)) return;
  const now = readFirsts();
  if (now[what] === null) try { writeJson(firstsFile(), {...now, [what]: new Date().toISOString()}); } catch (e) { console.error(e); }
}

/* ───────── 날마다의 수 ───────── */

const Counts = z.strictObject({v: z.literal(1), days: z.record(z.iso.date(), z.record(z.string(), z.int().min(0)))}), FILE = path.join(DATA, 'counts.json'), KEPT_DAYS = 90, DAY = 86_400_000;
let counts: z.infer<typeof Counts> | null = null, dirty = false;
const load = () => (counts ??= (() => { try { return Counts.parse(JSON.parse(fs.readFileSync(FILE, 'utf8'))); } catch { return {v: 1 as const, days: {}}; } })());
/** 볼 때마다 파일을 쓰지 않는다. 10분마다, 그리고 끌 때 적는다. 갑자기 꺼지면 그 사이의 수는 빠진다 */
export function count(what: 'home' | 'example' | `failed.${JobKind}`) {
  if (!SERVER_MODE) return;
  const day = (load().days[new Date().toISOString().slice(0, 10)] ??= {});
  day[what] = (day[what] ?? 0) + 1;
  dirty = true;
}
export function saveCounts() {
  if (!dirty) return;
  const oldest = new Date(Date.now() - KEPT_DAYS * DAY).toISOString().slice(0, 10), {days} = load();
  for (const day of Object.keys(days)) if (day < oldest) delete days[day];
  try { writeJson(FILE, counts); dirty = false; } catch (e) { console.error(e); }
}

/* ───────── 합계 ───────── */

/** 사람이 이보다 적으면 비율을 숨긴다. 비율을 다시 계산할 수 있는 수도 함께 숨긴다. 회원이 이보다 적으면 회원의 수가 하나도 나가지 않는다 */
export const FEW = 5;
const rate = (part: number, whole: number, people = whole) => (people < FEW || !whole ? null : Math.round((part / whole) * 1000) / 1000);

export function statsOf(members: Member[], now = Date.now()) {
  const all = members.map(({account: who, joined, confirmed}) => inAccount(who, () => {
    const films = filmsMade(), firsts = readFirsts(), first = films.length ? Math.min(...films.map((f) => Date.parse(f.at))) : null;
    const scenes = first === null ? [] : listProjects().flatMap((id) => { try { return readPart(id, 'scenes').scenes.filter((s) => s.first_pick !== null && s.pick !== null); } catch { return []; } });
    return {
      joined, confirmed, key: firsts.key !== null || fs.existsSync(path.join(who.dir, SEALED)), script: firsts.script !== null || first !== null, film: first !== null, soon: first !== null && first - joined <= 7 * DAY,
      second: new Set(films.map((f) => f.project)).size > 1, download: firsts.download !== null, scenes: scenes.length, changed: scenes.filter((s) => s.pick !== s.first_pick).length,
    };
  }));
  const many = (what: 'confirmed' | 'key' | 'script' | 'film' | 'soon' | 'second' | 'download') => all.filter((m) => m[what]).length, sum = (what: 'scenes' | 'changed') => all.reduce((n, m) => n + m[what], 0);
  const since = new Date(now - 29 * DAY).toISOString().slice(0, 10), seen: Record<string, number> = {};
  for (const [day, had] of Object.entries(load().days)) if (day >= since) for (const [what, n] of Object.entries(had)) seen[what] = (seen[what] ?? 0) + n;
  const film = many('film'), some = (n: number) => (all.length < FEW ? null : n), finished = (n: number) => (all.length < FEW || film < FEW ? null : n), {bavail, blocks} = fs.statfsSync(DATA);
  return {
    /** 회원의 수. 운영자는 빼고 센다. 다섯보다 적으면 null이다 */
    path: {joined: some(all.length), confirmed: some(many('confirmed')), key: some(many('key')), script: some(many('script')), film: some(film), download: some(many('download'))},
    joined_week: some(all.filter((m) => now - m.joined <= 7 * DAY).length), film_week: some(many('soon')),
    /** 완성한 회원 가운데의 수. 완성한 회원이 다섯보다 적으면 null이다 */
    second_film: finished(many('second')), scenes: {picked: finished(sum('scenes')), changed: finished(sum('changed'))},
    /** 비율. 사람이 다섯보다 적으면 null이다 */
    rates: {film: rate(film, all.length), film_week: rate(many('soon'), all.length), second_film: rate(many('second'), film), changed: rate(sum('changed'), sum('scenes'), film)},
    /** 지난 30일 */
    visits: {home: seen.home ?? 0, example: seen.example ?? 0}, failed: Object.fromEntries(Object.entries(seen).filter(([k]) => k.startsWith('failed.')).map(([k, n]) => [k.slice(7), n])) as Partial<Record<JobKind, number>>,
    disk: {used: Math.round((1 - bavail / blocks) * 1000) / 1000},
    /** 서버의 이번 달 비용. 올린 곳만 알아 여기서는 모른다 */
    cost: null,
  };
}
