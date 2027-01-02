import {randomBytes} from 'node:crypto';
import fs from 'node:fs';
import net from 'node:net';
import path from 'node:path';
import {z} from 'zod';
import {voiceIn, VOICE_NOTE} from '../my-voice.ts';
import type {Credit, Project, Research} from '../schema.ts';
import {LICENSES} from '../sound.ts';
import {account, OWNER} from './account.ts';
import {AppError, projectDir, readFilm, readProject, writeJson} from './files.ts';
import {noticeOf} from './notice.ts';
import {cutOff} from './outflow.ts';
import {stateOf} from './state.ts';
import {creditsOf, partsOf, viewOf} from './view.ts';

/**
 * 보기 전용 공유. 운영자가 자기 완성 영상 하나를 로그인 없이 보는 주소로 연다. 회원은 아직 쓸 수 없다. 신고와 삭제를 맡을 준비가 되지 않았다.
 *
 * 보안의 모형
 * - 보일 것은 켤 때 따로 적어 둔 사본이다. 보는 사람의 요청은 영상의 자료를 읽지 않는다. 그 뒤에 고친 대본이나 새로 모은 자료가 새지 않는다.
 * - 보는 사람에게는 계정을 정하지 않는다. 실수로 자료를 열려고 하면 account()가 멈춘다.
 * - 주소는 192비트 난수다. 모양이 맞지 않으면 파일을 찾지도 않는다. 끄면 사본을 지우므로 바로 없는 주소가 되고, 다시 켜면 새 주소다.
 * - 영상을 다시 만들면 공유가 멈춘다. 새 영상은 운영자가 보고 다시 눌러야 같은 주소로 나간다. 지우면 공유도 지운다.
 */
export const SHARES = 'shares';
const HOME = path.join(OWNER.dir, SHARES), TOKEN = /^[A-Za-z0-9_-]{32}$/;
const fileOf = (token: string) => path.join(HOME, `${token}.json`);

const Web = z.string().regex(/^https?:\/\//).nullable();
const Page = z.strictObject({
  title: z.string(), format: z.enum(['long', 'short']), seconds: z.number(), made: z.string(), /** AI로 만든 음성과 그림 */ notes: z.array(z.string()),
  lines: z.array(z.strictObject({start: z.number(), text: z.string(), section: z.string(), sources: z.array(z.strictObject({name: z.string(), title: z.string().nullable(), url: Web, quote: z.string().nullable(), ko: z.string().nullable()}))})),
  credits: z.array(z.strictObject({title: z.string(), by: z.string().nullable(), license: z.string().nullable(), license_url: Web, url: Web, ai: z.boolean(), starts: z.array(z.number())})),
});
export type SharedPage = z.infer<typeof Page>;
/** made는 보여 줄 완성 파일을 만든 때다. 지금 파일과 다르면 열지 않는다 */
const Share = z.strictObject({v: z.literal(1), project: z.string(), at: z.string(), film: z.strictObject({made: z.string(), size: z.number()}), page: Page});
type Share = z.infer<typeof Share>;

/* ───────── 보일 것 ───────── */

/** 한글 주소도 이메일이다. 빗금이 든 것은 주소의 일부다(medium.com/@이름) */
const EMAIL = /[^\s@<>"'“”(),;:/\\]+@[^\s@<>"'“”(),;:/\\]+\.[^\s@<>"'“”(),;:/\\.]+/gu;
/** 경로의 끝. 빈칸이 든 이름이 있어 확장자까지 지우고, 확장자가 없으면 그 줄의 나머지를 지운다. 남기는 것보다 더 지우는 쪽이 낫다 */
const TAIL = String.raw`(?:[^:*?"<>|\r\n]*?\.[A-Za-z0-9]{1,5}(?![\w.\\/])|[^:*?"<>|\r\n]*)`;
const PLACE = new RegExp([String.raw`\bfile:${TAIL}(?::?[\\/]${TAIL})?`, String.raw`(?<![A-Za-z])[A-Za-z]:[\\/](?!/)${TAIL}`, String.raw`\\\\[^\s\\/]+[\\/]${TAIL}`, String.raw`(?<![\w/.:])(?:/[a-z])?/(?:home|root|app|data|srv|opt|etc|Users|Volumes|private|mnt|var|tmp)/[^\s"'<>]+`, String.raw`(?<![\w/])~/[^\s"'<>]+`].join('|'), 'gi');
/** 글에 섞인 이메일, 폴더 경로, 안에서만 열리는 주소는 지운다 */
const clean = (text: string) => text.replace(PLACE, '').replace(/https?:\/\/[^\s"'<>]+/gi, (url) => (webOf(url) === null ? '' : url)).replace(EMAIL, '').replace(/ {2,}/g, ' ').trim();
/** 이름만으로 안쪽인 것. 숫자로 적은 주소는 안팎을 가리지 않고 모두 뺀다 */
const INSIDE = /(?:^|\.)(?:localhost|local|localdomain|internal|intranet|lan|home|corp|private|test|invalid|home\.arpa)$/;
const hasEmail = (url: string) => { let text = url; try { text = decodeURIComponent(url); } catch { /* 풀 수 없으면 그대로 본다 */ } return text.search(EMAIL) >= 0; };
/** 누구나 열 수 있는 웹 주소만. 아이디와 비밀번호가 든 주소는 그것을 뺀다 */
function webOf(url: string | null): string | null {
  if (!url || !URL.canParse(url)) return null;
  const u = new URL(url);
  const host = u.hostname.replace(/\.$/, '');
  if (!['http:', 'https:'].includes(u.protocol) || host.startsWith('[') || net.isIP(host) || INSIDE.test(host) || !host.includes('.')) return null;
  u.username = u.password = '';
  if (hasEmail(u.href)) u.search = u.hash = '';
  return hasEmail(u.href) ? null : u.href;
}
/** 만든 사람과 제목을 적어야 하는 조건인가. 그 밖의 조건으로 허락받은 것은 프로그램이 알 수 없어 적어야 하는 것으로 본다 */
const FREE = new Set<string>(Object.values(LICENSES).flatMap((t) => ('credit' in t || t === LICENSES.other ? [] : [t.name])));
const SOUND = {music: '직접 준비한 음악', effect: '직접 준비한 효과음'} as const;
/** 직접 올린 사진과 소리의 제목은 파일 이름일 수 있어 적지 않는다. 적어야 하는 조건의 소리만 제목을 두고, 켜는 창에서 먼저 보여 준다. 사진의 출처(by)는 보이려고 적은 것이라 둔다 */
const creditOf = (c: Credit): SharedPage['credits'][number] => (c.source === 'music' || c.source === 'effect') && FREE.has(c.license) ? {title: SOUND[c.source], by: null, license: c.license, license_url: webOf(c.license_url), url: null, ai: c.ai, starts: c.starts}
  : c.source === 'mine' ? {title: '직접 준비한 자료', by: c.by && clean(c.by), license: clean(c.license) || null, license_url: webOf(c.license_url), url: null, ai: c.ai, starts: c.starts}
  : ({title: clean(c.title) || '자료', by: c.by && clean(c.by), license: c.license ? clean(c.license) : null, license_url: webOf(c.license_url), url: webOf(c.url), ai: c.ai, starts: c.starts});
/** 웹에서 연 근거만 옮긴다. 직접 붙여넣은 글은 이용자의 메모일 수 있어 있다는 것만 적는다 */
function sourceOf(id: string, {materials, pages}: Research) {
  const m = materials.find((x) => x.id === id), p = m && pages.find((x) => x.id === m.page_id), url = webOf(p?.url ?? null);
  if (!m) return [];
  return [url ? {name: clean(m.publisher) || new URL(url).hostname, title: clean(p!.title) || null, url, quote: clean(m.quote) || null, ko: m.quote_ko && clean(m.quote_ko)} : {name: '직접 준비한 자료', title: null, url: null, quote: null, ko: null}];
}

/** 지금 완성 영상의 것만 모은다. 완성한 뒤에 고쳤으면 근거가 영상과 맞지 않아 켤 수 없다 */
function pageOf(project: Project): Pick<Share, 'film' | 'page'> {
  const film = readFilm(project.id), parts = partsOf(project), view = viewOf(parts);
  if (!film) throw new AppError('not_ready', '완성한 영상이 없습니다', '영상을 만든 뒤에 공유할 수 있습니다.');
  if (stateOf(project, null, parts, view).status !== 'done') throw new AppError('not_ready', '완성한 뒤에 수정한 영상입니다', '영상을 다시 만들면 공유할 수 있습니다. 근거가 영상과 맞아야 합니다.');
  const {script, research} = parts, credits = film.credits ?? creditsOf(parts, view), names = new Map(script.sections.map((s) => [s.id, s.name])), notice = noticeOf(film, credits);
  return {film: {made: film.made, size: film.size}, page: {
    title: clean(project.title) || '영상', format: project.format, seconds: film.seconds, made: film.made.slice(0, 10), notes: [VOICE_NOTE[voiceIn(film, project.voice)], ...(notice.scenes.length ? [`${notice.scenes.map((n) => `${n}번`).join(', ')} 장면의 그림은 AI로 만들었습니다.`] : [])],
    lines: script.lines.map((l, i) => ({start: view.lines[i]!.start, text: clean(l.text), section: clean(names.get(l.section_id) ?? ''), sources: l.source_ids.flatMap((id) => sourceOf(id, research))})),
    credits: credits.map(creditOf),
  }};
}

/* ───────── 켜고 끄기 (운영자) ───────── */

function mine(id: string) {
  if (account().id !== OWNER.id) throw new AppError('not_found', '없는 주소입니다', '화면을 새로 고쳐 주세요.');
  return path.basename(projectDir(id));
}
const all = (): [token: string, share: Share][] => (fs.existsSync(HOME) ? fs.readdirSync(HOME) : []).flatMap((f) => { const token = f.replace(/\.json$/, ''), s = f.endsWith('.json') && TOKEN.test(token) ? read(token) : null; return s ? [[token, s]] : []; });
/** 영상은 조각으로 나뉘어 오므로 조각마다 파일을 읽지 않는다. 지웠거나 고쳤는지는 물을 때마다 본다 */
function cached<T>(kept: Map<string, {stamp: string; value: T | null}>, file: string, parse: (text: string) => T | null): T | null {
  const now = fs.statSync(file, {throwIfNoEntry: false}), stamp = now && `${now.mtimeMs} ${now.size} ${now.ino}`, had = kept.get(file);
  if (!stamp) { kept.delete(file); return null; }
  if (had?.stamp === stamp) return had.value;
  let value: T | null = null;
  try { value = parse(fs.readFileSync(file, 'utf8')); } catch { /* 깨진 파일은 없는 것이다 */ }
  // 시계의 한 칸 안에 같은 크기로 다시 쓰면 시각과 크기가 그대로다. 막 쓴 파일은 담아 두지 않는다
  if (Date.now() - now.mtimeMs > 2000) kept.set(file, {stamp, value}); else kept.delete(file);
  return value;
}
const shares = new Map<string, {stamp: string; value: Share | null}>(), films = new Map<string, {stamp: string; value: string | null}>();
/** 읽지 못하면 그 주소는 열리지 않는다. 주소가 곧 열쇠라 기록에는 적지 않는다 */
const read = (token: string) => cached(shares, fileOf(token), (text) => { const s = Share.safeParse(JSON.parse(text)); if (!s.success) console.error('공유 파일을 읽지 못했습니다'); return s.success ? s.data : null; });

/** 켜면 나갈 출처. 켤 수 없는 때에는 null이다 */
export function shareable(id: string): SharedPage['credits'] | null {
  mine(id);
  try { return pageOf(readProject(id)).page.credits; } catch (e) { if (e instanceof AppError) return null; throw e; }
}
/** live는 지금 완성 영상이 그대로 열려 있는가. 거짓이면 다시 만들어 공유가 멈춘 것이다 */
export type Shared = {token: string; at: string; live: boolean};
export function shareOf(id: string): Shared | null {
  const project = mine(id), found = all().find(([, s]) => s.project === project);
  return found ? {token: found[0], at: found[1].at, live: filmOf(found[1]) !== null} : null;
}
/** 켜거나, 이미 켠 주소를 지금 완성 영상으로 바꾼다 */
export function openShare(id: string): Shared {
  const project = mine(id), token = all().find(([, s]) => s.project === project)?.[0] ?? randomBytes(24).toString('base64url');
  const share = Share.parse({v: 1, project, at: new Date().toISOString(), ...pageOf(readProject(id))});
  // 읽지 못해 남아 있던 것도 지운다. 나중에 읽히게 되어 되살아나지 않는다
  dropShares(project, token);
  writeJson(fileOf(token), share);
  return shareOf(id)!;
}
export function closeShare(id: string) { const project = mine(id); dropShares(project); }
/** 영상을 휴지통에 넣을 때도 부른다. 되돌려도 공유는 꺼져 있다 */
export function dropShares(project: string, /** 남길 주소 */ but?: string) {
  for (const name of fs.existsSync(HOME) ? fs.readdirSync(HOME) : []) {
    const token = name.split('.')[0]!, file = path.join(HOME, name);
    // 양식에 맞지 않아도 번호는 읽힐 수 있다. 번호조차 없는 것은 누구의 것도 아니고 열리지도 않는다
    if (name === `${but}.json` || ![project, undefined].includes(numberIn(file))) continue;
    fs.rmSync(file, {force: true});
    shares.delete(file);
    cutOff(token);
  }
}
const numberIn = (file: string) => /"project"\s*:\s*"([^"\\]+)"/.exec(fs.readFileSync(file, 'utf8'))?.[1];

/* ───────── 보는 사람 ───────── */

/** 이 두 주소만 로그인 없이 연다 */
const SEEN = /^\/api\/shared\/[A-Za-z0-9_-]{32}(?:\/film)?$/;
export const isShared = (method: string, at: string) => ['GET', 'HEAD'].includes(method) && SEEN.test(at);
const gone = () => new AppError('not_found', '없는 페이지입니다', '공유가 끝났거나 주소가 바뀌었습니다.');
/** 켤 때 본 그 파일이 그대로 있으면 그 경로. 번호는 우리가 적은 것이지만 폴더 밖으로 나가지 않는지 한 번 더 본다 */
function filmOf({project, film}: Share): string | null {
  const dir = path.join(OWNER.dir, 'projects', project, 'render'), file = path.join(dir, 'film.mp4');
  if (!/^[\w-]+$/.test(project)) return null;
  const made = cached(films, path.join(dir, 'film.json'), (text) => String((JSON.parse(text) as {made?: unknown}).made));
  return made === film.made && fs.statSync(file, {throwIfNoEntry: false})?.size === film.size ? file : null;
}
function openedBy(token: string): {share: Share; file: string} {
  const share = TOKEN.test(token) ? read(token) : null, file = share && filmOf(share);
  if (!share || !file) throw gone();
  return {share, file};
}
export const sharedPage = (token: string): SharedPage => openedBy(token).share.page;
export const sharedFilm = (token: string): string => openedBy(token).file;
/** 화면의 주소(/s/…)가 지금 열려 있는가. 아니면 404로 답한다 */
export const isOpenShare = (at: string) => { const token = /^\/s\/([^/]+)\/?$/.exec(at)?.[1]; try { return token !== undefined && Boolean(openedBy(token)); } catch { return false; } };
