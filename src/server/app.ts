import {zValidator} from '@hono/zod-validator';
import {serveStatic} from '@hono/node-server/serve-static';
import {Hono, type Context, type MiddlewareHandler} from 'hono';
import {bodyLimit} from 'hono/body-limit';
import {HTTPException} from 'hono/http-exception';
import {getCookie} from 'hono/cookie';
import {streamSSE} from 'hono/streaming';
import {spawn} from 'node:child_process';
import {randomBytes, timingSafeEqual} from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import type {ReadableStream as NodeStream} from 'node:stream/web';
import {z} from 'zod';
import {FIELDS, ITEMS} from '../brief.ts';
import {LIMITS} from '../look.ts';
import {KEYS, SPEAKERS} from '../models.ts';
import {AiChoice, AiCustom, AiMade, Asks, BriefPatch, Edit, EffectPatch, ImageName, JobKind, JobOptions, Look, LookPatch, MakeAsk, MusicPatch, MyVoice, MyVoiceId, NewProject, ProjectId, ProjectPatch, SceneLookPatch, ScenePatch, Script, SettingsPatch, SoundInfo, SoundPatch, Template} from '../schema.ts';
import {EFFECT_IDS} from '../sound.ts';
import {askId, confirmAsks, moveOld, runFind, runRefine, saveAsks} from './asks.ts';
import {aiSetup, checkKey, chooseAi, KeyPut, removeKey, setCustom, setKey} from './ai-settings.ts';
import {lastPlan, refreshPlan} from './connect/claude.ts';
import {
  AppError, copyProject, editPart, imageFile, forget, FULL, isFull, listProjects, patchProject, pixabayKey, projectDir, PROJECTS, readJob, readPart, readProject, readSettings, restoreProject, ROOT, lastBefore, print, readFilm, SERVER_MODE,
  saveEdit, savePixabayKey, swapBefore, storage, trashProject, writeSettings,
} from './files.ts';
import {backupStream} from './backup.ts';
import {assertCanFilm, assertSure, attachment, filmFile, fileTitle, PASS, receivePart, runFilm, taskOf} from './film.ts';
import {assertIdle, assertNoJob, CLOSING, isClosing, listen, news, startJob, stopJob, tell, whileWriting, type News, type Runner} from './jobs.ts';
import {assertZip, keepFilm, keptOf, zipOf} from './keep.ts';
import {LONGEST, type Login, type Who} from './login.ts';
import {addFile, addFromUrl, addImage, sendFile} from './media.ts';
import {shapeOf as mapShapeOf} from './map.ts';
import {soundFile, voiceLoudness} from './mix.ts';
import {WATCH} from '../youtube.ts';
import {addProof, addSound, dropSound, lostSounds, patchSound} from './sounds.ts';
import {patchScenes, putMedia, searchFor} from './pick.ts';
import {planOf, planOfHelp, planOfSource, withPermit} from './quote.ts';
import {makeShorts, shortsOf, suggestEnds, suggestShorts} from './shorts.ts';
import {home, stateOf} from './state.ts';
import {
  addSource, checkedPrint, checkLines, closeIssue, confirmScript, lineHelp, newSection, newTitles, pasteScript, runFacts, runMore, runOutline, runResearch, runScript,
  MOST_LINES, LONGEST_LINE, saveLines, saveSections, shapeOf, textOfScript, writePublish,
} from './story.ts';
import {templateWords} from './drafts.ts';
import {askEdit} from './edit-ask.ts';
import {briefWith, mergeBrief, hideIdea, recommend, recommendBrief, recount, saveBrief, type Told} from './topic.ts';
import {measureVideo, measuring} from './measure.ts';
import {readTube} from './tube.ts';
import {addTemplate, applyTemplate, newProject, removeTemplate, renameTemplate, saveTemplate, templateImage, templates, useTemplate} from './templates.ts';
import {addVoice, checkClone, dropClone, makeClone, myVoices, nameVoice, removeVoice, tryFile, voiceOf, voiceSound} from './my-voices.ts';
import {hideMake, makesOf, readyMakes, resumeMakes, startMakes, stopMakes} from './makes.ts';
import {madeOutside, polishOrder} from './orders.ts';
import {applyTrials, dropTrials, runCompare, trialsOf, undoTrials} from './trials.ts';
import {monthOf, usageOf, usageOfProject} from './usage.ts';
import {chaptersIn, creditsOf, creditText, NO_SOUNDS, partsOf, readAsks, timelineOf, useNow, viewOf} from './view.ts';
import {assertNotReading, hasVoiceModel, pickTake, retake, retune, runDub, sample, sayTry, toSay, tryMine, voiceFile, wavesOf} from './voice.ts';

export const DIST = path.join(ROOT, 'build');

/** 미리보기(@remotion/player 4.0.552)가 화면에 넣는 모양 하나만 허락한다. 판을 올리면 화면 검사가 새 값을 알려 준다 */
const PLAYER_STYLE = "'sha256-gv/jBVmnD9LQSRVG0n8AQ31cGwpFmZCCHvcOF0Z+Em8='";

/** 영상을 뽑는 숨은 화면(render.html)만 더 연다. 알갱이 그림(data:)을 읽고, Remotion이 만드는 모양과 일꾼(blob:)을 쓰고, 사용 신호를 보낸다 */
const SIGNAL = 'https://www.remotion.pro';

/** 다른 웹 페이지가 이 서버를 부르지 못하게 한다. 규칙마다의 까닭은 docs/11 4장 */
function gate(ports: number[]): MiddlewareHandler<Env> {
  const hosts = ports.flatMap((port) => [`127.0.0.1:${port}`, `localhost:${port}`]);
  return async (c, next) => {
    const origin = c.req.header('origin'), site = c.req.header('sec-fetch-site');
    const safe = hosts.includes(c.req.header('host') ?? '')
      && (origin === undefined || hosts.some((host) => origin === `http://${host}`))
      && (site === undefined || site === 'same-origin' || site === 'none')
      && (['GET', 'HEAD'].includes(c.req.method) || c.req.header('x-app') === '1');
    if (!safe) throw new AppError('blocked', '이 주소에서 온 요청은 받지 않습니다', '주소창에 http://127.0.0.1:24317 을 입력해 열어 주세요.');
    await next();
    protect(c);
  };
}
function protect(c: Context) {
  const film = c.req.path === '/render.html';
  c.header('content-security-policy', `default-src 'self'; style-src 'self' ${film ? "'unsafe-inline'" : PLAYER_STYLE}; img-src 'self' data: blob:; media-src 'self' data: blob:; object-src 'none';${film ? ` connect-src 'self' data: ${SIGNAL}; worker-src blob:;` : ''} base-uri 'none'; form-action 'self'; frame-ancestors 'none'`);
  c.header('x-content-type-options', 'nosniff');
  c.header('referrer-policy', 'no-referrer');
  c.header('cross-origin-resource-policy', 'same-origin');
}

type Env = {Variables: {/** 서버 모드에서 로그인한 사람 */ who: Who}};
/** 서버 모드에서만 있다. pass는 숨은 화면이 쓰는 암호다 */
export type SiteDoor = {url: URL | null; port: number; login: Login};
/** 상태 확인. 켜져 있다는 것 말고는 아무것도 알리지 않는다 */
const HEALTH = '/health', LOGIN = '/api/login';
const same = (a: string, b: string) => a.length === b.length && timingSafeEqual(Buffer.from(a), Buffer.from(b));
/** 숨은 화면이 여는 것. 이 밖의 주소는 암호가 맞아도 열지 않는다 */
const forFilm = (method: string, at: string) => /^\/api\/render\/[0-9a-f]+$/.test(at) ? ['GET', 'PUT'].includes(method) : method === 'GET' && (at.startsWith('/api/media/') || !at.startsWith('/api'));

/** 인터넷에 올린 서버의 문. 적어 둔 것만 열고 나머지는 모두 막는다. 규칙마다의 까닭은 docs/11 4장 */
function siteGate({url, port, login}: SiteDoor, pass: string): MiddlewareHandler<Env> {
  return async (c, next) => {
    const {method} = c.req, at = c.req.path, host = c.req.header('host') ?? '', reading = ['GET', 'HEAD'].includes(method);
    if (at === HEALTH && reading) return c.text('ok');
    if (host === `127.0.0.1:${port}`) {
      // 이 프로그램이 켠 숨은 화면. 주소만으로는 믿지 않는다. 앞에 있는 프록시도 이 주소로 보낼 수 있다
      if (!same(getCookie(c, PASS) ?? '', pass) || !forFilm(method, at) || (!reading && c.req.header('x-app') !== '1')) throw shut();
      await next();
      return protect(c);
    }
    const origin = c.req.header('origin'), site = c.req.header('sec-fetch-site');
    const safe = url !== null && host.toLowerCase() === url.host && (origin === undefined || origin === url.origin) && (site === undefined || site === 'same-origin' || (reading && !at.startsWith('/api') ? true : site === 'none' && reading)) && (reading || c.req.header('x-app') === '1');
    if (!safe) throw shut();
    // https로 온 것을 프록시가 풀어서 넘긴다. http로 들어왔다면 비밀번호와 쿠키가 그대로 보이므로 옮긴다
    if (url.protocol === 'https:' && c.req.header('x-forwarded-proto') === 'http') {
      if (!reading) throw shut();
      return c.redirect(`${url.origin}${at}`, 308);
    }
    // 화면의 파일에는 이용자의 것이 없다. /api로 시작하는 것은 로그인 하나만 빼고 모두 로그인해야 한다
    if (at.startsWith('/api') && at !== LOGIN) {
      const who = await login.who(c);
      if (!who) throw new AppError('signed_out', '로그인이 필요합니다', '비밀번호를 입력해 로그인해 주세요.');
      c.set('who', who);
    }
    if (at === '/render.html') throw new AppError('not_found', '없는 주소입니다', '화면을 새로 고쳐 주세요.');
    if (!reading && isClosing()) throw CLOSING;
    await next();
    protect(c);
    c.header('x-robots-tag', 'noindex, nofollow');
    c.header('cross-origin-opener-policy', 'same-origin');
    if (url.protocol === 'https:') c.header('strict-transport-security', 'max-age=31536000');
    if (at.startsWith('/api') && !c.res.headers.has('cache-control')) c.header('cache-control', 'no-store');
  };
}
const shut = () => new AppError('blocked', '이 주소에서 온 요청은 받지 않습니다', '주소창에 사이트의 주소를 직접 입력해 열어 주세요.');

/** 받은 값은 오류 글에 넣지 않는다. API 키가 섞일 수 있다 */
const badInput = () => new AppError('bad_input', '보낸 내용의 형식이 올바르지 않습니다', '입력한 내용을 확인해 주세요.');
const body = <T extends z.ZodType>(shape: T) => zValidator('json', shape, (result) => { if (!result.success) throw badInput(); });
const query = <T extends z.ZodType>(shape: T) => zValidator('query', shape, (result) => { if (!result.success) throw badInput(); });
const jsonOf = (text: string): unknown => { try { return JSON.parse(text); } catch { throw badInput(); } };
const inPath = zValidator('param', z.object({p: ProjectId}), (result) => {
  if (!result.success) throw new AppError('not_found', '없는 영상입니다', '내 영상에서 다시 열어 주세요.');
});

const Id = z.string().regex(/^[\w-]{1,60}$/);
const inside = <T extends z.ZodRawShape>(shape: T) => zValidator('param', z.object({p: ProjectId, ...shape}), (result) => {
  if (!result.success) throw new AppError('not_found', '없는 주소입니다', '화면을 새로 고쳐 주세요.');
});
const Request = z.string().trim().max(500).optional(), From = z.string().regex(/^[0-9a-f]{16}$/);
/** 짧은 AI 도움 */
const Help = z.discriminatedUnion('task', [
  z.strictObject({task: z.literal('ideas'), fields: z.array(z.enum(FIELDS)).max(FIELDS.length).optional(), like: z.string().trim().min(1).max(LIMITS.brief).optional()}),
  z.strictObject({task: z.literal('count'), topic: z.string().min(1).max(LIMITS.brief)}),
  z.strictObject({task: z.literal('brief'), item: z.enum(ITEMS).optional(), request: Request}),
  z.strictObject({task: z.literal('titles')}),
  z.strictObject({task: z.literal('publish')}),
  z.strictObject({task: z.literal('section'), id: Id, request: Request}),
  z.strictObject({task: z.literal('line'), id: Id, job: z.enum(['rewrite', 'shorter', 'longer', 'easier', 'tone', 'free', 'hooks', 'continue']), request: Request}),
]);
const line = Script.shape.lines.element.shape, SentLine = z.strictObject({id: Id, section_id: Id, text: z.string().max(LONGEST_LINE), source_ids: line.source_ids, checked: line.checked, read_as: line.read_as, gap: line.gap, gap_was: line.gap_was});
const section = Script.shape.sections.element.shape, SentSection = z.strictObject({id: Id, name: z.string().max(60), content: z.string().max(1000), seconds: z.number().min(1).max(960), source_ids: section.source_ids, shows: section.shows});
const ask = Asks.shape.asks.element.shape, SentAsk = z.strictObject({scope: ask.scope, target: Id.nullable(), raw: z.string().max(500), exclude: z.string().max(200), must: z.boolean(), use: ask.use, edited: z.string().max(500).nullable()});
/** 쇼츠의 첫 문장이나 끝 문장을 대신할 글 */
const ShortsLine = z.strictObject({text: z.string().trim().min(1).max(LIMITS.caption), kind: line.kind, source_ids: line.source_ids});
/** 저장하기 전의 템플릿 */
const Shaped = z.strictObject({look: Look, pace: Template.shape.pace_seconds});
const inKey = zValidator('param', z.object({name: z.enum(KEYS)}), (result) => { if (!result.success) throw badInput(); });
const ReaderIn = z.strictObject({maker: z.enum(SPEAKERS), model: z.string().regex(/^[\w.-]{1,80}$/)});
const inVoice = zValidator('param', z.object({v: MyVoiceId}), (r) => { if (!r.success) throw new AppError('not_found', '없는 목소리입니다', '화면을 새로 고쳐 주세요.'); });
const inClone = zValidator('param', z.object({v: MyVoiceId, maker: z.enum(SPEAKERS)}), (r) => { if (!r.success) throw new AppError('not_found', '없는 목소리입니다', '화면을 새로 고쳐 주세요.'); });
const inTemplate = zValidator('param', z.object({t: Id}), (result) => { if (!result.success) throw new AppError('not_found', '없는 템플릿입니다', '화면을 새로 고쳐 주세요.'); });
const EditPatch = Edit.pick({template: true, base: true}).extend({look: LookPatch, scenes: z.array(ScenePatch.pick({motion: true, transition: true, shift: true}).extend({id: Id, look: SceneLookPatch.nullable().optional()})).max(2000), gaps: z.array(z.strictObject({id: Id, gap: line.gap, was: line.gap_was})).max(MOST_LINES), pace_seconds: Template.shape.pace_seconds.nullable(), music: MusicPatch, effects: EffectPatch}).partial();
const RUN: Partial<Record<JobKind, Runner>> = {research: runResearch, more: runMore, outline: runOutline, script: runScript, facts: runFacts, dub: runDub, refine: runRefine, compare: runCompare, find: runFind};

const openInExplorer = (target: string) => void spawn('explorer.exe', [target], {detached: true, stdio: 'ignore'}).on('error', (e) => console.error(e)).unref();
const noFolder = () => { throw new AppError('not_ready', '서버의 폴더는 열 수 없습니다', '다운로드를 눌러 파일로 받아 주세요.'); };
const PixabayKey = z.strictObject({key: z.string().trim().regex(/^[A-Za-z0-9-]{10,80}$/)});

/** 서버가 바쁜 사이(예비 방식의 준비가 몇 초를 통째로 쓴다)에 쉬던 연결을 끊으면, 그 연결로 온 요청이 끊긴다(ECONNRESET). 기본은 5초라 길게 잡는다 */
export const SERVER = {keepAliveTimeout: 600_000};

export type AppOptions = {
  /** 허용할 주소의 포트. 개발할 때만 화면의 포트를 더한다 */
  ports: number[];
  jobs?: Partial<Record<JobKind, Runner>>;
  openFolder?: (dir: string) => void;
  /** 인터넷에 올린 서버일 때만. 없으면 이 PC에서만 열린다 */
  site?: SiteDoor;
};

/** 화면 하나가 쓰는 한 편의 모든 자료 */
function all(p: string) {
  const project = readProject(p), job = readJob(p), parts = partsOf(project), view = viewOf(parts), {research, script, scenes, media, voice, reviews, edit} = parts, film = readFilm(p), credits = creditsOf(parts, view), {sounds} = parts.sounds;
  return {project, job, state: stateOf(project, job, parts, view), usage: usageOfProject(p), view, research, script, scenes, media: {...media, media: media.media.map((m) => ({...m, use: useNow(m)}))}, voice, reviews, asks: parts.asks, /** 바뀐 요청의 전후 비교 */ trials: trialsOf(p, scenes.scenes), edit, /** 유료 AI에 시킨 이미지와 영상 가운데 끝나지 않은 것과 실패한 것 */ makes: makesOf(p), /** 올린 음악과 효과음 */ sounds, /** 넣었지만 파일을 찾을 수 없는 소리 */ lost_sounds: lostSounds(p, edit, sounds), /** 소리의 표를 읽을 수 없다 */ sounds_broken: parts.sounds === NO_SOUNDS, before: lastBefore(p), film, /** 저장 폴더에 모은 것 */ kept: film && keptOf(p, film), credits, /** 완성한 영상의 출처. 그 뒤에 자료를 바꿔도 그대로다 */ film_credits: film?.credits ?? credits, credit_text: creditText(film?.credits ?? credits), /** 구간으로 저절로 만든 유튜브 챕터. 완성한 영상의 시각이다 */ chapters: chaptersIn(parts, view, film)};
}

function confirmWatched(p: string) {
  const project = readProject(p), view = viewOf(partsOf(project)), {film, board} = view, left = board.filter((b) => b.why).length;
  assertSure(view);
  if (left) throw new AppError('not_ready', `확인할 장면이 ${left}개 있습니다`, '표시한 장면을 고친 뒤 다시 확인해 주세요.');
  return patchProject(p, {confirmed: {...project.confirmed, watched: {at: new Date().toISOString(), ...film}}});
}

function api({ports, jobs, site, openFolder = site ? noFolder : openInExplorer}: AppOptions, pass: string) {
  const run = {...RUN, render: runFilm({origin: `http://127.0.0.1:${ports[0]}`, ...(site && {pass})}), ...jobs};
  /** 이 PC에서 켠 것에는 로그인이 없다 */
  const door = () => { if (!site) throw new AppError('not_found', '없는 주소입니다', '화면을 새로 고쳐 주세요.'); return site.login; };
  return new Hono<Env>()
    .get('/login', async (c) => c.json({in: !site || (await site.login.who(c)) !== null}))
    .post('/login', async (c, next) => { if (!(Number(c.req.header('content-length')) <= 4096)) throw badInput(); await next(); }, body(z.strictObject({password: z.string().min(1).max(LONGEST * 2), /** 브라우저를 닫아도 로그인을 유지한다 */ keep: z.boolean()})), async (c) => {
      const {password, keep} = c.req.valid('json');
      await door().enter(c, password, keep);
      return c.json({ok: true});
    })
    .delete('/login', query(z.object({everywhere: z.literal('1').optional()})), async (c) => {
      const who = await door().who(c);
      return c.json({ok: true, /** 거짓이면 다시 켰을 때 되살아날 수 있다 */ saved: !who || door().leave(c, who, c.req.valid('query').everywhere === '1')});
    })
    // 자료를 하나로 묶어 받는다. 비밀과 다시 만들 수 있는 것은 빠진다
    .get('/backup.tar', (c) => c.body(backupStream(), 200, {'content-type': 'application/x-tar', 'content-disposition': `attachment; filename="studio-backup-${new Date().toISOString().slice(0, 10)}.tar"`}))
    .get('/home', (c) => c.json(home()))
    .post('/open', (c) => { openFolder(PROJECTS); return c.json({ok: true}); })
    .post('/projects', body(NewProject), (c) => {
      const {topic, format} = c.req.valid('json'), {id} = newProject(topic, format);
      tell(id);
      return c.json({id});
    })
    .get('/projects/:p', inPath, (c) => {
      return c.json(all(c.req.valid('param').p));
    })
    .patch('/projects/:p', inPath, body(ProjectPatch.extend({/** 되돌릴 때 함께 돌려놓을 세부 항목. 있으면 방향의 것을 이어받지 않는다 */ brief: BriefPatch.optional()})), (c) => {
      const {p} = c.req.valid('param'), {brief, ...patch} = c.req.valid('json'), before = readProject(p);
      if (patch.direction && !readPart(p, 'research').directions.some((d) => d.id === patch.direction)) throw badInput();
      const direction = patch.direction && patch.direction !== before.direction ? readPart(p, 'research').directions.find((d) => d.id === patch.direction) : null;
      const project = patchProject(p, {...patch, ...(before.brief && (brief ? {brief: mergeBrief(before.brief, brief)} : direction && {brief: briefWith(before.brief, direction)}))});
      tell(p);
      // 속도와 높낮이는 기다리지 않게 답을 먼저 보내고 뒤에서 맞춘다
      if (before.voice.speed !== project.voice.speed || before.voice.pitch !== project.voice.pitch) retune(p).catch((e: unknown) => console.error(e));
      return c.json({project, /** 바꾸기 전의 세부 항목 */ was: before.brief});
    })
    .post('/projects/:p/copy', inPath, async (c) => {
      const {p} = c.req.valid('param');
      assertIdle(p);
      const {id} = await copyProject(p);
      tell(id);
      return c.json({id});
    })
    // 완성한 롱폼에서 쇼츠를 만든다. 원본의 파일은 읽기만 한다
    .get('/projects/:p/shorts', inPath, (c) => c.json(shortsOf(c.req.valid('param').p)))
    .post('/projects/:p/shorts/suggest', inPath, body(z.strictObject({again: z.boolean()})), async (c) => {
      const {p} = c.req.valid('param'), {again} = c.req.valid('json');
      await withPermit(c.req.header('x-pay'), {p, shorts: again}, planOfHelp('shorts'), () => suggestShorts(p, again));
      tell(p);
      return c.json(shortsOf(p));
    })
    .post('/projects/:p/shorts/ends', inPath, body(z.strictObject({from: Id, to: Id, again: z.boolean()})), async (c) => {
      const {p} = c.req.valid('param'), {again, ...range} = c.req.valid('json');
      await withPermit(c.req.header('x-pay'), {p, ends: range, again}, planOfHelp('ends'), () => suggestEnds(p, range, again));
      tell(p);
      return c.json(shortsOf(p));
    })
    .post('/projects/:p/shorts', inPath, body(z.strictObject({from: Id, to: Id, seen: From, title: z.string().max(100).nullable(), question: z.string().max(300).nullable(), first: ShortsLine.nullable(), last: ShortsLine.nullable()})), async (c) => {
      const {p} = c.req.valid('param');
      // 음성을 다시 맞추거나 자료를 받는 중이면 반쪽 파일을 옮길 수 있다
      assertIdle(p);
      const made = await makeShorts(p, c.req.valid('json'));
      tell(made.id);
      return c.json(made);
    })
    .post('/projects/:p/open', inPath, (c) => { openFolder(projectDir(c.req.valid('param').p)); return c.json({ok: true}); })
    // 폴더의 자리는 받지 않는다. 영상의 번호로만 찾는다
    .post('/projects/:p/keep', inPath, body(z.strictObject({open: z.boolean()})), async (c) => {
      const {p} = c.req.valid('param');
      assertNoJob(p);
      if (site && c.req.valid('json').open) noFolder();
      const {folder, names} = await keepFilm(p);
      if (c.req.valid('json').open) openFolder(folder); else assertZip(folder, names);
      return c.json({files: names.length});
    })
    .post('/projects/:p/trash', inPath, (c) => {
      const {p} = c.req.valid('param');
      assertIdle(p);
      trashProject(p);
      tell(p);
      return c.json({ok: true});
    })
    .post('/trash/:p/restore', inPath, (c) => {
      const {p} = c.req.valid('param');
      restoreProject(p);
      tell(p);
      return c.json({ok: true});
    })
    .delete('/library/:p', inPath, (c) => {
      const {p} = c.req.valid('param');
      forget(p);
      tell(p);
      return c.json({ok: true});
    })
    .post('/projects/:p/job', inPath, body(JobOptions.extend({kind: JobKind})), (c) => {
      const {p} = c.req.valid('param'), {kind, ...options} = c.req.valid('json'), work = run[kind];
      readProject(p);
      if (!work) throw new AppError('not_ready', '아직 만들지 않은 기능입니다', '다음 버전에서 사용할 수 있습니다.');
      if (kind === 'render') assertCanFilm(p);
      if (kind === 'dub') assertNotReading(p);
      withPermit(c.req.header('x-pay'), {p, kind, options}, planOf(p, kind, options), () => startJob(p, kind, work, options), [], kind === 'dub' ? toSay(p) : null);
      return c.json({ok: true}, 202);
    })
    .delete('/projects/:p/job', inPath, async (c) => { await stopJob(c.req.valid('param').p); return c.json({ok: true}); })
    .post('/projects/:p/help', inPath, body(Help), async (c) => {
      const {p} = c.req.valid('param'), json = c.req.valid('json');
      const made = {brief: null, options: null, note: null, publish: null} as {publish: Awaited<ReturnType<typeof writePublish>> | null; brief: Told | null; options: Awaited<ReturnType<typeof lineHelp>>['options'] | null; note: string | null};
      await withPermit(c.req.header('x-pay'), {p, json}, planOfHelp(json.task), async () => {
        if (json.task === 'ideas') await recommend(p, json, () => tell(p));
        if (json.task === 'count') await recount(p, json.topic, () => tell(p));
        if (json.task === 'brief') made.brief = await recommendBrief(p, {item: json.item, request: json.request || undefined});
        if (json.task === 'titles') await newTitles(p);
        if (json.task === 'publish') made.publish = await writePublish(p);
        if (json.task === 'section') await newSection(p, json.id, json.request || undefined);
        if (json.task === 'line') Object.assign(made, await lineHelp(p, json.id, json.job, json.request || undefined));
      });
      tell(p);
      return c.json(made);
    })
    .patch('/projects/:p/ideas', inPath, body(z.strictObject({topic: z.string().min(1).max(LIMITS.brief), hidden: z.boolean()})), (c) => {
      const {p} = c.req.valid('param'), {topic, hidden} = c.req.valid('json');
      hideIdea(p, topic, hidden, () => tell(p));
      tell(p);
      return c.json(all(p));
    })
    .patch('/projects/:p/brief', inPath, body(BriefPatch), (c) => {
      const {p} = c.req.valid('param');
      saveBrief(p, c.req.valid('json'));
      tell(p);
      return c.json(all(p));
    })
    .post('/projects/:p/sources', inPath, body(z.strictObject({text: z.string().trim().min(20).max(30_000).optional(), url: z.url().max(2000).optional(), title: z.string().max(200).optional()}).refine((s) => Boolean(s.text) !== Boolean(s.url))), async (c) => {
      const {p} = c.req.valid('param'), json = c.req.valid('json'), {materials} = await withPermit(c.req.header('x-pay'), {p, json}, planOfSource(p), () => addSource(p, json));
      tell(p);
      return c.json({materials});
    })
    .post('/projects/:p/paste', inPath, body(z.strictObject({text: z.string().min(1).max(60_000)})), (c) => {
      const {p} = c.req.valid('param');
      assertIdle(p);
      pasteScript(p, c.req.valid('json').text);
      tell(p);
      return c.json({ok: true});
    })
    .put('/projects/:p/sections', inPath, body(z.strictObject({from: From, sections: z.array(SentSection).min(1).max(MOST_LINES)})), (c) => {
      const {p} = c.req.valid('param'), {from, sections} = c.req.valid('json');
      saveSections(p, from, sections);
      tell(p);
      return c.json(all(p));
    })
    .put('/projects/:p/lines', inPath, body(z.strictObject({from: From, lines: z.array(SentLine).min(1).max(MOST_LINES)})), (c) => {
      const {p} = c.req.valid('param'), {from, lines} = c.req.valid('json');
      saveLines(p, from, lines);
      tell(p);
      return c.json(all(p));
    })
    // 창을 닫을 때 쓰던 문장 하나만 보낸다. 닫히면서 보내는 요청은 64KB까지라 목록을 보낼 수 없다
    .patch('/projects/:p/lines/:l', inside({l: Id}), body(z.strictObject({text: z.string().trim().min(1).max(LONGEST_LINE)})), (c) => {
      const {p, l} = c.req.valid('param'), {text} = c.req.valid('json'), {lines} = readPart(p, 'script');
      saveLines(p, print(lines), lines.map((x) => (x.id === l ? {...x, text} : x)));
      tell(p);
      return c.json({ok: true});
    })
    .post('/projects/:p/script/swap', inPath, (c) => {
      const {p} = c.req.valid('param');
      assertIdle(p);
      swapBefore(p);
      tell(p);
      return c.json(all(p));
    })
    .post('/projects/:p/lines/check', inPath, body(z.strictObject({lines: z.array(Id).min(1).max(2000)})), (c) => {
      const {p} = c.req.valid('param');
      const checked = checkLines(p, c.req.valid('json').lines);
      tell(p);
      return c.json({...all(p), /** 확인한 문장 수. 화면이 본 뒤에 바뀐 문장은 빠진다 */ checked});
    })
    .post('/projects/:p/lines/:l/check', inside({l: Id}), (c) => {
      const {p, l} = c.req.valid('param');
      editPart(p, 'script', (s) => ({lines: s.lines.map((x) => (x.id === l ? {...x, checked: checkedPrint(p, x)} : x))}));
      tell(p);
      return c.json(all(p));
    })
    .post('/projects/:p/issues/:at/accept', inside({at: z.coerce.number().int().min(0)}), (c) => {
      const {p, at} = c.req.valid('param');
      closeIssue(p, at);
      tell(p);
      return c.json({ok: true});
    })
    .post('/projects/:p/confirm', inPath, body(z.strictObject({what: z.enum(['script', 'asks', 'watched'])})), (c) => {
      const {p} = c.req.valid('param');
      ({script: confirmScript, asks: confirmAsks, watched: confirmWatched})[c.req.valid('json').what](p);
      tell(p);
      return c.json({ok: true});
    })
    .post('/projects/:p/lines/:l/take', inside({l: Id}), async (c) => {
      const {p, l} = c.req.valid('param');
      assertNotReading(p, l);
      await withPermit(c.req.header('x-pay'), {p, take: l}, [], () => retake(p, l), [], toSay(p, l));
      return c.json({ok: true});
    })
    .patch('/projects/:p/voice', inPath, body(z.strictObject({line: Id, take: Id})), async (c) => {
      const {p} = c.req.valid('param'), {line: l, take} = c.req.valid('json');
      await pickTake(p, l, take);
      tell(p);
      return c.json({ok: true});
    })
    .put('/projects/:p/asks', inPath, body(z.strictObject({from: From, asks: z.array(SentAsk).max(MOST_LINES)})), (c) => {
      const {p} = c.req.valid('param'), {from, asks} = c.req.valid('json');
      saveAsks(p, from, asks);
      tell(p);
      return c.json(all(p));
    })
    // 창을 닫을 때 쓰던 칸 하나만 보낸다
    .post('/projects/:p/trials/apply', inPath, body(z.strictObject({scenes: z.array(Id).max(MOST_LINES)})), (c) => {
      const {p} = c.req.valid('param');
      assertNoJob(p);
      const count = applyTrials(p, c.req.valid('json').scenes);
      tell(p);
      return c.json({count});
    })
    .post('/projects/:p/trials/undo', inPath, (c) => { const {p} = c.req.valid('param'); assertNoJob(p); const count = undoTrials(p); tell(p); return c.json({count}); })
    .delete('/projects/:p/trials', inPath, (c) => { const {p} = c.req.valid('param'); assertNoJob(p); dropTrials(p); tell(p); return c.json({ok: true}); })
    .post('/projects/:p/asks/old/:o', inside({o: Id}), body(z.strictObject({to: z.strictObject({scope: z.enum(['section', 'phrase']), target: Id}).nullable()})), (c) => {
      const {p, o} = c.req.valid('param');
      moveOld(p, o, c.req.valid('json').to);
      return c.json(all(p));
    })
    .patch('/projects/:p/asks/one', inPath, body(SentAsk), (c) => {
      const {p} = c.req.valid('param'), sent = c.req.valid('json'), {asks} = readAsks(p);
      saveAsks(p, print(asks), [...asks.filter((a) => a.id !== askId(sent)).map(({scope, target, raw, exclude, must, use, edited}) => ({scope, target, raw, exclude, must, use, edited})), sent]);
      tell(p);
      return c.json({ok: true});
    })
    .post('/projects/:p/questions/:q', inside({q: Id}), body(z.strictObject({answer: z.string().max(300)})), (c) => {
      const {p, q} = c.req.valid('param'), {answer} = c.req.valid('json');
      editPart(p, 'asks', ({questions}) => {
        if (!questions.some((x) => x.id === q && x.options.some((o) => o.label === answer))) throw badInput();
        return {questions: questions.map((x) => (x.id === q ? {...x, answer} : x))};
      });
      tell(p);
      return c.json({ok: true});
    })
    .patch('/projects/:p/asks', inPath, body(Asks.pick({sources: true, reference_ok: true}).partial()), (c) => {
      const {p} = c.req.valid('param'), change = c.req.valid('json');
      editPart(p, 'asks', () => change);
      tell(p);
      return c.json({ok: true});
    })
    .post('/projects/:p/scenes/:s/pick', inside({s: Id}), body(z.strictObject({media: Id, at: z.number().min(0).max(60).optional()})), async (c) => {
      const {p, s} = c.req.valid('param'), {media, at} = c.req.valid('json');
      assertNoJob(p);
      await putMedia(p, s, media, at);
      tell(p);
      return c.json({ok: true});
    })
    // 유료 AI로 이미지와 영상 클립을 만든다. 금액을 확인해야 시작하고, 바로 답한 뒤 뒤에서 만든다
    .post('/projects/:p/makes', inPath, body(z.strictObject({makes: z.array(MakeAsk).min(1).max(LIMITS.makes)})), (c) => {
      const {p} = c.req.valid('param'), list = readyMakes(p, c.req.valid('json').makes);
      withPermit(c.req.header('x-pay'), {p, list}, [], () => { startMakes(p, list).catch((e: unknown) => console.error(e)); }, list);
      return c.json({ok: true}, 202);
    })
    // 이미 시킨 것만 받는다. 새로 시키지 않아 금액을 묻지 않는다
    .post('/projects/:p/makes/resume', inPath, (c) => { resumeMakes(c.req.valid('param').p).catch((e: unknown) => console.error(e)); return c.json({ok: true}, 202); })
    .delete('/projects/:p/makes', inPath, (c) => { stopMakes(c.req.valid('param').p); return c.json({ok: true}); })
    .delete('/projects/:p/makes/:k', inside({k: Id}), (c) => { const {p, k} = c.req.valid('param'); hideMake(p, k); tell(p); return c.json({ok: true}); })
    // 주문 글의 제안만 돌려준다. 고른 것은 화면이 장면에 저장한다
    .post('/projects/:p/scenes/:s/order', inside({s: Id}), async (c) => {
      const {p, s} = c.req.valid('param'), made = await withPermit(c.req.header('x-pay'), {p, order: s}, [{task: 'order'}], () => polishOrder(p, s));
      tell(p);
      return c.json(made);
    })
    .patch('/projects/:p/scenes', inPath, body(z.array(ScenePatch.extend({id: Id})).min(1).max(2000)), (c) => {
      const {p} = c.req.valid('param');
      patchScenes(p, c.req.valid('json'));
      tell(p);
      return c.json(all(p));
    })
    // 영상의 모양. 바뀐 칸만 받는다. 여러 장면과 간격을 함께 바꾸는 일도 한 번에 보내, 되돌리기 한 번으로 돌아온다
    .patch('/projects/:p/edit', inPath, body(EditPatch), (c) => {
      const {p} = c.req.valid('param');
      saveEdit(p, c.req.valid('json'));
      tell(p);
      return c.json(all(p));
    })
    .post('/projects/:p/edit/template', inPath, body(z.strictObject({id: Id})), (c) => {
      const {p} = c.req.valid('param');
      applyTemplate(p, c.req.valid('json').id);
      tell(p);
      return c.json(all(p));
    })
    // 제안만 돌려준다. 고른 것은 화면이 위의 길로 적용한다
    .post('/projects/:p/edit/ask', inPath, body(z.strictObject({text: z.string().trim().min(1).max(LIMITS.request), /** 보고 있는 화면 방향. 자막 자리는 방향마다 따로다 */ side: z.enum(['landscape', 'portrait']), target: z.union([z.strictObject({section: Id}), z.strictObject({scene: Id})]).nullable()})), async (c) => {
      const {p} = c.req.valid('param'), {text, target, side} = c.req.valid('json'), made = await withPermit(c.req.header('x-pay'), {p, text, target, side}, [{task: 'edit'}], () => askEdit(p, text, target, side));
      tell(p);
      return c.json(made);
    })
    .put('/projects/:p/images', inPath, async (c) => {
      const {p} = c.req.valid('param');
      readProject(p);
      if (Number(c.req.header('content-length') ?? Infinity) > 5 * 1024 * 1024) throw new AppError('bad_file', '파일이 너무 큽니다', '5MB보다 작은 이미지를 올려 주세요.');
      return c.json({file: await addImage(p, Buffer.from(await c.req.arrayBuffer()))});
    })
    .post('/projects/:p/search', inPath, body(z.strictObject({q: z.string().trim().min(1).max(100)})), async (c) => {
      const {p} = c.req.valid('param'), groups = await searchFor(p, c.req.valid('json').q);
      tell(p);
      return c.json({groups});
    })
    .get('/projects/:p/waves', inPath, (c) => c.json({lines: wavesOf(c.req.valid('param').p)}))
    .get('/projects/:p/maps/:m', inside({m: Id}), (c) => {
      const {p, m} = c.req.valid('param'), drawn = readPart(p, 'media').media.find((x) => x.id === m)?.drawn;
      return c.json({shape: (drawn && 'region_at' in drawn && mapShapeOf(drawn)) || null});
    })
    .patch('/projects/:p/media/:m', inside({m: Id}), body(z.strictObject({keep: z.boolean(), /** 이용 조건을 확인하고 쓰기로 했다 */ allowed: z.boolean(), /** 완성 영상에 "AI로 만든 이미지"를 적는가 */ label: z.boolean()}).partial()), (c) => {
      const {p, m} = c.req.valid('param'), {label, ...change} = c.req.valid('json');
      editPart(p, 'media', ({media}) => ({media: media.map((x) => (x.id === m ? {...x, ...change, ...(label !== undefined && x.ai && {ai: {...x.ai, label}})} : x))}));
      tell(p);
      return c.json({ok: true});
    })
    .post('/projects/:p/media', inPath, body(z.strictObject({url: z.url().max(2000)})), async (c) => {
      const {p} = c.req.valid('param'), {id} = await addFromUrl(p, c.req.valid('json').url);
      tell(p);
      return c.json({id});
    })
    // 파일은 그대로 보낸다. 묶음 양식(multipart)은 통째로 메모리에 올라간다(docs/11 3장)
    // 적은 것은 주소에 담는다. 본문은 파일 그대로라 메모리에 올리지 않고 받는다
    .put('/projects/:p/sounds', inPath, query(z.object({kind: z.enum(['music', 'effect']), allowed: z.literal('1'), info: z.string().max(4000)})), async (c) => {
      const {p} = c.req.valid('param'), {kind, info} = c.req.valid('query'), told = SoundInfo.safeParse(jsonOf(info));
      if (!c.req.raw.body || !told.success) throw badInput();
      const made = await whileWriting(p, () => addSound(p, c.req.raw.body as unknown as NodeStream<Uint8Array>, kind, told.data, c.req.raw.signal));
      tell(p);
      return c.json(made);
    })
    .patch('/projects/:p/sounds/:s', inside({s: Id}), body(SoundPatch), (c) => {
      const {p, s} = c.req.valid('param');
      patchSound(p, s, c.req.valid('json'));
      tell(p);
      return c.json(all(p));
    })
    .put('/projects/:p/sounds/:s/proof', inside({s: Id}), async (c) => {
      const {p, s} = c.req.valid('param');
      if (!c.req.raw.body) throw badInput();
      await whileWriting(p, () => addProof(p, s, c.req.raw.body as unknown as NodeStream<Uint8Array>));
      tell(p);
      return c.json({ok: true});
    })
    .delete('/projects/:p/sounds/:s', inside({s: Id}), (c) => {
      const {p, s} = c.req.valid('param');
      dropSound(p, s);
      tell(p);
      return c.json(all(p));
    })
    // 미리보기가 음악의 크기를 음성에 맞추는 데 쓴다. 처음에는 음성을 모두 읽어 몇 초가 걸릴 수 있어 따로 받는다
    .get('/projects/:p/loudness', inPath, async (c) => {
      const {p} = c.req.valid('param'), {lines} = readPart(p, 'voice');
      const ready = readPart(p, 'script').lines.flatMap((l) => { const v = lines.find((x) => x.line_id === l.id); return v ? [{file: voiceFile(p, l.id), key: v.out.from}] : []; });
      // 음성 파일이 하나 없어도 미리보기는 돈다
      return c.json({lufs: await voiceLoudness(ready).catch((e: unknown) => { console.error(e); return null; })});
    })
    // tool과 scene이 있으면 이용자가 밖의 AI로 만들어 온 것이다. 그 장면의 주문 글을 함께 기록한다
    .put('/projects/:p/files', inPath, query(z.object({name: z.string().max(200), allowed: z.enum(['0', '1']), credit: z.string().trim().max(120).default(''), tool: AiMade.shape.tool.optional(), scene: Id.optional()})), async (c) => {
      const {p} = c.req.valid('param'), {name, allowed, credit, tool, scene} = c.req.valid('query'), ai = tool && scene ? madeOutside(p, scene, tool) : undefined;
      if (!c.req.raw.body || Boolean(tool) !== Boolean(scene)) throw badInput();
      const {id} = await addFile(p, c.req.raw.body as NodeStream, {title: name, allowed: allowed === '1', credit, ai});
      tell(p);
      return c.json({id});
    })
    // 만든 영상과 자막, 출처. save가 있으면 파일로 받는다
    .get('/media/:p/film/:what', inside({what: z.enum(['mp4', 'srt', 'credits'])}), query(z.object({save: z.literal('1').optional(), v: z.string().optional()})), (c) => {
      const {p, what} = c.req.valid('param'), more: Record<string, string> = c.req.valid('query').save ? {'content-disposition': attachment(p, what === 'credits' ? ' 출처.txt' : `.${what}`)} : {};
      if (what === 'credits') return c.body(`\ufeff${all(p).credit_text}\n`, 200, {'content-type': 'text/plain; charset=utf-8', ...more});
      return sendFile(filmFile(p, what), c.req.header('range'), more);
    })
    .get('/media/:p/keep.zip', inPath, async (c) => {
      const {p} = c.req.valid('param');
      assertNoJob(p);
      const {folder, names} = await keepFilm(p), {size, body} = await zipOf(folder, names, fileTitle(p));
      return c.body(body, 200, {'content-type': 'application/zip', 'content-length': String(size), 'content-disposition': attachment(p, '.zip')});
    })
    // 숨은 화면만 쓴다. key는 구간마다 바뀌는 암호다
    .get('/render/:key', (c) => c.json(taskOf(c.req.param('key'))))
    .put('/render/:key', query(z.object({at: z.coerce.number().int().min(0)})), async (c) => {
      receivePart(c.req.param('key'), c.req.valid('query').at, new Uint8Array(await c.req.arrayBuffer()));
      return c.json({ok: true});
    })
    // 추천 주제의 작은 그림. 카드에 적힌 것만 준다
    .get('/media/:p/idea/:file', inside({file: z.string().regex(/^[0-9a-f]{16}\.(jpg|png)$/)}), (c) => {
      const {p, file} = c.req.valid('param');
      if (!readProject(p).ideas.some((x) => x.thumb === file)) throw new AppError('not_found', '파일을 찾을 수 없습니다', '화면을 새로 고쳐 주세요.');
      return sendFile(path.join(projectDir(p), 'thumbs', file), c.req.header('range'));
    })
    // 아래의 길이 image도 kind로 받으므로 먼저 둔다
    .get('/media/:p/image/:file', inside({file: ImageName}), (c) => sendFile(imageFile(c.req.valid('param').file, projectDir(c.req.valid('param').p)), c.req.header('range')))
    .get('/media/effect/:id', zValidator('param', z.object({id: z.enum(EFFECT_IDS)}), (result) => { if (!result.success) throw new AppError('not_found', '없는 주소입니다', '화면을 새로 고쳐 주세요.'); }), (c) => sendFile(soundFile('', [], c.req.valid('param').id)!, c.req.header('range')))
    .get('/media/:p/sound/:id', inside({id: Id}), (c) => {
      const {p, id} = c.req.valid('param'), file = soundFile(projectDir(p), readPart(p, 'sounds').sounds, id);
      if (!file) throw new AppError('not_found', '소리 파일을 찾을 수 없습니다', '다시 넣어 주세요.');
      return sendFile(file, c.req.header('range'));
    })
    .get('/media/:p/:kind/:id', inside({kind: z.enum(['asset', 'thumb', 'voice']), id: Id}), query(z.object({take: Id.optional(), v: z.string().optional()})), (c) => {
      const {p, kind, id} = c.req.valid('param'), range = c.req.header('range');
      if (kind === 'voice') return sendFile(voiceFile(p, id, c.req.valid('query').take), range);
      const found = readPart(p, 'media').media.find((m) => m.id === id), name = kind === 'thumb' ? found?.thumb : found?.file;
      if (!name) throw new AppError('not_found', '파일을 찾을 수 없습니다', '화면을 새로 고쳐 주세요.');
      return sendFile(path.join(projectDir(p), kind === 'thumb' ? 'thumbs' : 'assets', name), range);
    })
    // 내 목소리. 녹음을 밖으로 보내는 것은 clones 하나뿐이고, 확인했다는 표시 둘이 없으면 받지 않는다
    .get('/my-voices', (c) => c.json(myVoices()))
    .put('/my-voices', query(MyVoice.pick({name: true, owner: true, source: true, script: true}).extend({/** 내 목소리이거나 허락받았다 */ agreed: z.literal('1')})), async (c) => {
      const {agreed: _, ...about} = c.req.valid('query'), {body} = c.req.raw;
      if (!body) throw badInput();
      return c.json(await addVoice(body as NodeStream<Uint8Array>, about, c.req.raw.signal));
    })
    .patch('/my-voices/:v', inVoice, body(MyVoice.pick({name: true})), (c) => c.json(nameVoice(c.req.valid('param').v, c.req.valid('json').name)))
    .delete('/my-voices/:v', inVoice, query(z.strictObject({only: z.literal('here').optional()})), async (c) => c.json({voice: await removeVoice(c.req.valid('param').v, c.req.valid('query').only === 'here', c.req.raw.signal)}))
    .get('/my-voices/:v/sound', inVoice, (c) => sendFile(voiceSound(c.req.valid('param').v), c.req.header('range')))
    .post('/my-voices/:v/clones', inVoice, body(ReaderIn.extend({/** 들어 보았다 */ heard: z.literal(true), /** 어디로 무엇이 가는지 보고 허락했다 */ agreed: z.literal(true)})), async (c) => c.json(await makeClone(c.req.valid('param').v, c.req.valid('json'), c.req.raw.signal)))
    .post('/my-voices/:v/clones/:maker/check', inClone, async (c) => c.json(await checkClone(c.req.valid('param').v, c.req.valid('param').maker, c.req.raw.signal)))
    .delete('/my-voices/:v/clones/:maker', inClone, query(z.strictObject({/** 찾지 못한 목소리의 기록만 지운다 */ only: z.literal('record').optional()})), async (c) => c.json({voice: await dropClone(c.req.valid('param').v, c.req.valid('param').maker, c.req.valid('query').only === 'record', c.req.raw.signal)}))
    .post('/my-voices/:v/try', inVoice, body(ReaderIn), async (c) => {
      const {v} = c.req.valid('param'), reader = c.req.valid('json');
      await withPermit(c.req.header('x-pay'), {v, try: reader}, [], () => tryMine(v, reader, c.req.raw.signal), [], sayTry(v, reader));
      return c.json({ok: true});
    })
    .get('/my-voices/:v/try/:maker/:model', zValidator('param', ReaderIn.extend({v: MyVoiceId}), (r) => { if (!r.success) throw badInput(); }), (c) => { const {v, ...reader} = c.req.valid('param'); voiceOf(v); return sendFile(tryFile(v, reader), c.req.header('range')); })
    .get('/voices/:speaker', zValidator('param', z.object({speaker: z.coerce.number().int().min(0).max(9)}), (r) => { if (!r.success) throw badInput(); }), async (c) => sendFile(await sample(c.req.valid('param').speaker), c.req.header('range')))
    // 내 글이나 이전 대본의 구조. AI를 부르지 않고 센다
    .post('/shape', body(z.union([z.strictObject({text: z.string().min(1).max(60_000)}), z.strictObject({project: ProjectId})])), (c) => {
      const json = c.req.valid('json');
      return c.json(shapeOf('text' in json ? json.text : textOfScript(readPart(json.project, 'script'))));
    })
    .get('/scripts', (c) => c.json(listProjects().flatMap((id) => {
      try { const text = textOfScript(readPart(id, 'script')); return text ? [{id, title: readProject(id).title, ...shapeOf(text)}] : []; } catch { return []; }
    })))
    .get('/templates', (c) => c.json(templates()))
    .post('/templates', body(z.strictObject({project: ProjectId, name: Template.shape.name}).or(z.strictObject({project: ProjectId, into: Id}))), (c) => {
      const {project, ...to} = c.req.valid('json'), {id} = saveTemplate(project, to);
      tell(project);
      return c.json({id, ...templates()});
    })
    // 후보만 돌려준다. 고친 뒤 아래의 길로 저장한다
    .post('/templates/words', body(z.strictObject({request: z.string().trim().min(1).max(LIMITS.request), now: Shaped.optional(), before: z.array(Shaped).max(6).optional()})), async (c) => {
      const json = c.req.valid('json');
      return c.json(await withPermit(c.req.header('x-pay'), {template: json}, planOfHelp('template'), () => templateWords(json)));
    })
    // 받아서 재고 지운다. 저장하는 것은 없고, 화면을 떠나면 멈춘다
    .put('/templates/video', query(z.object({allowed: z.literal('1')})), async (c) => {
      if (!c.req.raw.body) throw badInput();
      return c.json(await measureVideo(c.req.raw.body as unknown as NodeStream<Uint8Array>, Number(c.req.header('content-length')) || null, c.req.raw.signal));
    })
    // 내려받지 않는다. 주소를 Gemini 무료에 보내 읽은 것만 돌려준다
    .post('/templates/youtube', body(z.strictObject({url: z.string().max(500), from: z.int().min(0).max(LIMITS.tubeStart), minutes: z.literal(WATCH)})), async (c) => c.json(await readTube(c.req.valid('json'), c.req.raw.signal)))
    .get('/templates/video', (c) => c.json({now: measuring()}))
    .put('/templates', body(Template.pick({name: true, look: true, pace_seconds: true, from: true})), (c) => {
      const {id} = addTemplate(c.req.valid('json'));
      return c.json({id, ...templates()});
    })
    .patch('/templates/:t', inTemplate, body(z.strictObject({name: Template.shape.name})), (c) => { renameTemplate(c.req.valid('param').t, c.req.valid('json').name); return c.json(templates()); })
    .delete('/templates/:t', inTemplate, (c) => { removeTemplate(c.req.valid('param').t); return c.json(templates()); })
    .post('/templates/:t/use', inTemplate, (c) => { useTemplate(c.req.valid('param').t); return c.json(templates()); })
    .get('/templates/:t/image/:file', (c) => sendFile(templateImage(c.req.param('t'), c.req.param('file')), c.req.header('range')))
    .get('/settings', async (c) => c.json({settings: readSettings(), pixabay: pixabayKey() !== null, ai: aiSetup(), voice: hasVoiceModel(), storage: await storage()}))
    .patch('/settings', body(SettingsPatch), (c) => {
      const settings = {...readSettings(), ...c.req.valid('json')};
      writeSettings(settings);
      return c.json({settings});
    })
    .put('/settings/pixabay', body(PixabayKey), (c) => { savePixabayKey(c.req.valid('json').key); return c.json({pixabay: true}); })
    // 글 AI. 키는 받기만 하고 돌려주지 않는다
    .put('/settings/ai', body(AiChoice.omit({custom: true}).extend({/** 무료 Gemini의 안내를 읽었다 */ agreed: z.boolean()})), (c) => { chooseAi(c.req.valid('json')); return c.json({ok: true}); })
    .put('/settings/keys', body(KeyPut), async (c) => c.json(await setKey(c.req.valid('json'), c.req.raw.signal)))
    .put('/settings/custom', body(AiCustom.extend({key: KeyPut.shape.key.nullable()})), async (c) => c.json(await setCustom(c.req.valid('json'), c.req.raw.signal)))
    .post('/settings/keys/:name/check', inKey, async (c) => c.json(await checkKey(c.req.valid('param').name, c.req.raw.signal)))
    .delete('/settings/keys/:name', inKey, (c) => { removeKey(c.req.valid('param').name); return c.json({ok: true}); })
    .get('/usage', query(z.object({month: z.string().regex(/^\d{4}-(0[1-9]|1[0-2])$/).optional()})), (c) => {
      const titles = new Map(home().videos.map((v) => [v.id, v.title]));
      return c.json({...usageOf(c.req.valid('query').month ?? monthOf(new Date()), titles), now: monthOf(new Date())});
    })
    .get('/plan', (c) => c.json({plan: lastPlan()}))
    .post('/usage/refresh', async (c) => c.json({plan: await refreshPlan()}))
    .get('/events', (c) => streamSSE(c, async (stream) => {
      // 로그아웃하거나 기한이 끝나면 열려 있던 알림도 끊는다
      const who = c.get('who'), end = Promise.withResolvers<void>(), ok = () => { const yes = !site || site.login.alive(who); if (!yes) end.resolve(); return yes; };
      const send = (n: News) => { if (ok()) void stream.writeSSE({data: JSON.stringify(n)}); };
      // 붙는 순간 지금 상태를 통째로 보낸다. 그래서 끊긴 사이의 알림을 따로 모아 두지 않는다
      send(news());
      const leave = listen(send), beat = setInterval(() => { if (ok()) void stream.write(': \n\n'); }, 25_000);
      stream.onAbort(() => end.resolve());
      await end.promise;
      clearInterval(beat);
      leave();
    }))
    .all('*', () => { throw new AppError('not_found', '없는 주소입니다', '화면을 새로 고쳐 주세요.'); });
}
export type Api = ReturnType<typeof api>;

export function createApp(options: AppOptions) {
  const app = new Hono<Env>(), pass = randomBytes(32).toString('hex'), {site} = options;
  if (SERVER_MODE !== Boolean(site)) throw new Error('서버 모드의 설정이 맞지 않습니다');
  app.use(site ? siteGate(site, pass) : gate(options.ports));
  app.onError((e, c) => {
    if (isFull(e)) return c.json({error: FULL.body}, FULL.status);
    if (!(e instanceof AppError) && !(e instanceof HTTPException && e.status < 500)) console.error(e);
    const known = e instanceof AppError ? e : e instanceof HTTPException && e.status < 500 ? badInput() : new AppError('broken', '작업실에서 오류가 났습니다', '다시 시도해 주세요. 계속되면 작업실을 껐다 켜 주세요.');
    // 막힌 요청의 답도 어디에 남겨 두지 않는다
    if (site) { protect(c); c.header('cache-control', 'no-store'); }
    if (known instanceof AppError && known.code === 'too_many' && known.resetsAt) c.header('retry-after', String(Math.max(1, Math.ceil((Date.parse(known.resetsAt) - Date.now()) / 1000))));
    return c.json({error: known.body}, known.status);
  });
  // 가장 긴 대본(600문장)도 2MB쯤이다. 올리는 파일은 JSON이 아니고 저마다 한도가 있다
  const small = bodyLimit({maxSize: 8 * 1024 ** 2, onError: () => { throw new AppError('too_large', '보낸 내용이 너무 큽니다', '내용을 나눠 저장해 주세요.'); }});
  app.use('/api/*', (c, next) => (c.req.header('content-type')?.toLowerCase().includes('json') ? small(c, next) : next()));
  app.route('/api', api(options, pass));
  // 화면이 서버 모드인지 처음부터 알게 표시를 넣는다
  if (site) {
    const page = fs.readFileSync(path.join(DIST, 'index.html'), 'utf8').replace('<head>', '<head>\n<meta name="site" content="server">');
    app.use(async (c, next) => (c.req.path === '/render.html' || /^\/(assets\/[^/]+|[\w-]+\.(?:svg|js))$/.test(c.req.path) ? next() : c.html(page, 200, {'cache-control': 'no-cache'})));
  }
  app.use(serveStatic({root: DIST}));
  // 화면 안의 주소로 바로 열거나 새로 고쳐도 같은 화면이 나온다
  app.get('*', serveStatic({root: DIST, path: 'index.html'}));
  return app;
}
