import {zValidator} from '@hono/zod-validator';
import {serveStatic} from '@hono/node-server/serve-static';
import {Hono, type MiddlewareHandler} from 'hono';
import {HTTPException} from 'hono/http-exception';
import {streamSSE} from 'hono/streaming';
import {spawn} from 'node:child_process';
import path from 'node:path';
import type {ReadableStream as NodeStream} from 'node:stream/web';
import {z} from 'zod';
import {Asks, JobKind, JobOptions, NewProject, ProjectId, ProjectPatch, ScenePatch, Script, SettingsPatch, Template} from '../schema.ts';
import {askId, confirmAsks, runFind, runRefine, saveAsks} from './asks.ts';
import {lastPlan, refreshPlan} from './connect/claude.ts';
import {
  AppError, copyProject, createProject, editPart, forget, FULL, isFull, listProjects, logoFile, patchProject, pixabayKey, projectDir, PROJECTS, readJob, readPart, readProject, readProjectTemplate, readSettings, readTemplate, restoreProject, ROOT, lastBefore, print, readFilm,
  savePixabayKey, swapBefore, storage, trashProject, writeSettings, writeTemplate,
} from './files.ts';
import {assertCanFilm, assertSure, attachment, filmFile, receivePart, runFilm, taskOf} from './film.ts';
import {assertIdle, assertNoJob, listen, news, startJob, stopJob, tell, type News, type Runner} from './jobs.ts';
import {addFile, addFromUrl, addLogo, sendFile} from './media.ts';
import {shapeOf as mapShapeOf} from './map.ts';
import {patchScenes, putMedia, searchFor} from './pick.ts';
import {home, stateOf} from './state.ts';
import {
  addSource, checkedPrint, closeIssue, confirmScript, decideSuggestion, lineHelp, newSection, newTitles, pasteScript, recommend, refineTopic, resetTopic, runMore, runOutline, runResearch, runScript,
  MOST_LINES, LONGEST_LINE, saveLines, saveSections, shapeOf, textOfScript, writePublish,
} from './story.ts';
import {monthOf, usageOf, usageOfProject} from './usage.ts';
import {creditsOf, creditText, partsOf, readAsks, timelineOf, useNow, viewOf} from './view.ts';
import {hasVoiceModel, pickTake, retake, retune, runDub, sample, voiceFile, wavesOf} from './voice.ts';

export const DIST = path.join(ROOT, 'build');

/** 미리보기(@remotion/player 4.0.552)가 화면에 넣는 모양 하나만 허락한다. 판을 올리면 화면 검사가 새 값을 알려 준다 */
const PLAYER_STYLE = "'sha256-gv/jBVmnD9LQSRVG0n8AQ31cGwpFmZCCHvcOF0Z+Em8='";

/** 영상을 뽑는 숨은 화면(render.html)만 더 연다. 알갱이 그림(data:)을 읽고, Remotion이 만드는 모양과 일꾼(blob:)을 쓰고, 사용 신호를 보낸다 */
const SIGNAL = 'https://www.remotion.pro';

/** 다른 웹 페이지가 이 서버를 부르지 못하게 한다. 규칙마다의 까닭은 docs/11 4장 */
function gate(ports: number[]): MiddlewareHandler {
  const hosts = ports.flatMap((port) => [`127.0.0.1:${port}`, `localhost:${port}`]);
  return async (c, next) => {
    const origin = c.req.header('origin'), site = c.req.header('sec-fetch-site');
    const safe = hosts.includes(c.req.header('host') ?? '')
      && (origin === undefined || hosts.some((host) => origin === `http://${host}`))
      && (site === undefined || site === 'same-origin' || site === 'none')
      && (['GET', 'HEAD'].includes(c.req.method) || c.req.header('x-app') === '1');
    if (!safe) throw new AppError('blocked', '이 주소에서 온 요청은 받지 않습니다', '주소창에 http://127.0.0.1:24317 을 입력해 열어 주세요.');
    await next();
    const film = c.req.path === '/render.html';
    c.header('content-security-policy', `default-src 'self'; style-src 'self' ${film ? "'unsafe-inline'" : PLAYER_STYLE}; img-src 'self' data: blob:; media-src 'self' data: blob:; object-src 'none';${film ? ` connect-src 'self' data: ${SIGNAL}; worker-src blob:;` : ''} base-uri 'none'; form-action 'self'; frame-ancestors 'none'`);
    c.header('x-content-type-options', 'nosniff');
    c.header('referrer-policy', 'no-referrer');
    c.header('cross-origin-resource-policy', 'same-origin');
  };
}

/** 받은 값은 오류 글에 넣지 않는다. API 키가 섞일 수 있다 */
const badInput = () => new AppError('bad_input', '보낸 내용의 형식이 올바르지 않습니다', '입력한 내용을 확인해 주세요.');
const body = <T extends z.ZodType>(shape: T) => zValidator('json', shape, (result) => { if (!result.success) throw badInput(); });
const query = <T extends z.ZodType>(shape: T) => zValidator('query', shape, (result) => { if (!result.success) throw badInput(); });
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
  z.strictObject({task: z.literal('topic'), request: Request}),
  z.strictObject({task: z.literal('ideas')}),
  z.strictObject({task: z.literal('titles')}),
  z.strictObject({task: z.literal('publish')}),
  z.strictObject({task: z.literal('section'), id: Id, request: Request}),
  z.strictObject({task: z.literal('line'), id: Id, job: z.enum(['rewrite', 'shorter', 'longer', 'easier', 'tone', 'free', 'hooks', 'continue']), request: Request}),
]);
const line = Script.shape.lines.element.shape, SentLine = z.strictObject({id: Id, section_id: Id, text: z.string().max(LONGEST_LINE), source_ids: line.source_ids, checked: line.checked, read_as: line.read_as, gap: line.gap});
const section = Script.shape.sections.element.shape, SentSection = z.strictObject({id: Id, name: z.string().max(60), content: z.string().max(1000), seconds: z.number().min(1).max(960), source_ids: section.source_ids, shows: section.shows});
const ask = Asks.shape.asks.element.shape, SentAsk = z.strictObject({scope: ask.scope, target: Id.nullable(), raw: z.string().max(500), exclude: z.string().max(200), must: z.boolean(), use: ask.use, edited: z.string().max(500).nullable()});
const RUN: Partial<Record<JobKind, Runner>> = {research: runResearch, more: runMore, outline: runOutline, script: runScript, dub: runDub, refine: runRefine, find: runFind};

const openInExplorer = (target: string) => void spawn('explorer.exe', [target], {detached: true, stdio: 'ignore'}).on('error', (e) => console.error(e)).unref();
const PixabayKey = z.strictObject({key: z.string().trim().regex(/^[A-Za-z0-9-]{10,80}$/)});

/** 서버가 바쁜 사이(예비 방식의 준비가 몇 초를 통째로 쓴다)에 쉬던 연결을 끊으면, 그 연결로 온 요청이 끊긴다(ECONNRESET). 기본은 5초라 길게 잡는다 */
export const SERVER = {keepAliveTimeout: 600_000};

export type AppOptions = {
  /** 허용할 주소의 포트. 개발할 때만 화면의 포트를 더한다 */
  ports: number[];
  jobs?: Partial<Record<JobKind, Runner>>;
  openFolder?: (dir: string) => void;
};

/** 화면 하나가 쓰는 한 편의 모든 자료 */
function all(p: string) {
  const project = readProject(p), job = readJob(p), parts = partsOf(project), view = viewOf(parts), {research, script, scenes, media, voice, reviews} = parts, film = readFilm(p), credits = creditsOf(parts, view.board, timelineOf(parts, view).rows);
  return {project, job, state: stateOf(project, job, parts, view), usage: usageOfProject(p), view, research, script, scenes, media: {...media, media: media.media.map((m) => ({...m, use: useNow(m)}))}, voice, reviews, asks: parts.asks, template: readProjectTemplate(p), before: lastBefore(p), film, credits, /** 완성한 영상의 출처. 그 뒤에 자료를 바꿔도 그대로다 */ film_credits: film?.credits ?? credits, credit_text: creditText(film?.credits ?? credits)};
}

function confirmWatched(p: string) {
  const project = readProject(p), view = viewOf(partsOf(project)), {film, board} = view, left = board.filter((b) => b.why).length;
  assertSure(view);
  if (left) throw new AppError('not_ready', `확인할 장면이 ${left}개 있습니다`, '표시한 장면을 고친 뒤 다시 확인해 주세요.');
  return patchProject(p, {confirmed: {...project.confirmed, watched: {at: new Date().toISOString(), ...film}}});
}

function api({ports, jobs, openFolder = openInExplorer}: AppOptions) {
  const run = {...RUN, render: runFilm(`http://127.0.0.1:${ports[0]}`), ...jobs};
  return new Hono()
    .get('/home', (c) => c.json(home()))
    .post('/open', (c) => { openFolder(PROJECTS); return c.json({ok: true}); })
    .post('/projects', body(NewProject), (c) => {
      const {topic, format} = c.req.valid('json'), {id} = createProject(topic, format);
      tell(id);
      return c.json({id});
    })
    .get('/projects/:p', inPath, (c) => {
      return c.json(all(c.req.valid('param').p));
    })
    .patch('/projects/:p', inPath, body(ProjectPatch), (c) => {
      const {p} = c.req.valid('param'), patch = c.req.valid('json'), before = readProject(p);
      if (patch.direction && !readPart(p, 'research').directions.some((d) => d.id === patch.direction)) throw badInput();
      const project = patchProject(p, patch);
      tell(p);
      // 속도와 높낮이는 기다리지 않게 답을 먼저 보내고 뒤에서 맞춘다
      if (before.voice.speed !== project.voice.speed || before.voice.pitch !== project.voice.pitch) retune(p).catch((e: unknown) => console.error(e));
      return c.json({project});
    })
    .post('/projects/:p/copy', inPath, async (c) => {
      const {p} = c.req.valid('param');
      assertIdle(p);
      const {id} = await copyProject(p);
      tell(id);
      return c.json({id});
    })
    .post('/projects/:p/open', inPath, (c) => { openFolder(projectDir(c.req.valid('param').p)); return c.json({ok: true}); })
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
      startJob(p, kind, work, options);
      return c.json({ok: true}, 202);
    })
    .delete('/projects/:p/job', inPath, async (c) => { await stopJob(c.req.valid('param').p); return c.json({ok: true}); })
    .post('/projects/:p/help', inPath, body(Help), async (c) => {
      const {p} = c.req.valid('param'), json = c.req.valid('json');
      const made = {ideas: null, options: null, note: null, publish: null} as {publish: Awaited<ReturnType<typeof writePublish>> | null; ideas: Awaited<ReturnType<typeof recommend>> | null; options: Awaited<ReturnType<typeof lineHelp>>['options'] | null; note: string | null};
      if (json.task === 'topic') await refineTopic(p, json.request || undefined);
      if (json.task === 'ideas') made.ideas = await recommend(p, home().videos.filter((v) => v.id !== p).map((v) => v.title));
      if (json.task === 'titles') await newTitles(p);
      if (json.task === 'publish') made.publish = await writePublish(p);
      if (json.task === 'section') await newSection(p, json.id, json.request || undefined);
      if (json.task === 'line') Object.assign(made, await lineHelp(p, json.id, json.job, json.request || undefined));
      tell(p);
      return c.json(made);
    })
    .patch('/projects/:p/suggestions', inPath, body(z.union([z.strictObject({at: z.int().min(0), state: z.enum(['open', 'applied', 'skipped'])}), z.strictObject({reset: z.literal(true)})])), (c) => {
      const {p} = c.req.valid('param'), json = c.req.valid('json'), project = 'reset' in json ? resetTopic(p) : decideSuggestion(p, json.at, json.state);
      tell(p);
      return c.json({project});
    })
    .post('/projects/:p/sources', inPath, body(z.strictObject({text: z.string().trim().min(20).max(30_000).optional(), url: z.url().max(2000).optional(), title: z.string().max(200).optional()}).refine((s) => Boolean(s.text) !== Boolean(s.url))), async (c) => {
      const {p} = c.req.valid('param'), {materials} = await addSource(p, c.req.valid('json'));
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
      assertNoJob(p);
      await retake(p, l);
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
    .patch('/projects/:p/scenes', inPath, body(z.array(ScenePatch.extend({id: Id})).min(1).max(2000)), (c) => {
      const {p} = c.req.valid('param');
      patchScenes(p, c.req.valid('json'));
      tell(p);
      return c.json(all(p));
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
    .patch('/projects/:p/media/:m', inside({m: Id}), body(z.strictObject({keep: z.boolean(), /** 이용 조건을 확인하고 쓰기로 했다 */ allowed: z.boolean()}).partial()), (c) => {
      const {p, m} = c.req.valid('param'), change = c.req.valid('json');
      editPart(p, 'media', ({media}) => ({media: media.map((x) => (x.id === m ? {...x, ...change} : x))}));
      tell(p);
      return c.json({ok: true});
    })
    .post('/projects/:p/media', inPath, body(z.strictObject({url: z.url().max(2000)})), async (c) => {
      const {p} = c.req.valid('param'), {id} = await addFromUrl(p, c.req.valid('json').url);
      tell(p);
      return c.json({id});
    })
    // 파일은 그대로 보낸다. 묶음 양식(multipart)은 통째로 메모리에 올라간다(docs/11 3장)
    .put('/projects/:p/files', inPath, query(z.object({name: z.string().max(200), allowed: z.enum(['0', '1']), credit: z.string().trim().max(120).default('')})), async (c) => {
      const {p} = c.req.valid('param'), {name, allowed, credit} = c.req.valid('query');
      if (!c.req.raw.body) throw badInput();
      const {id} = await addFile(p, c.req.raw.body as NodeStream, {title: name, allowed: allowed === '1', credit});
      tell(p);
      return c.json({id});
    })
    // 만든 영상과 자막, 출처. save가 있으면 파일로 받는다
    .get('/media/:p/film/:what', inside({what: z.enum(['mp4', 'srt', 'credits'])}), query(z.object({save: z.literal('1').optional(), v: z.string().optional()})), (c) => {
      const {p, what} = c.req.valid('param'), more: Record<string, string> = c.req.valid('query').save ? {'content-disposition': attachment(p, what === 'credits' ? ' 출처.txt' : `.${what}`)} : {};
      if (what === 'credits') return c.body(`\ufeff${all(p).credit_text}\n`, 200, {'content-type': 'text/plain; charset=utf-8', ...more});
      return sendFile(filmFile(p, what), c.req.header('range'), more);
    })
    // 숨은 화면만 쓴다. key는 구간마다 바뀌는 암호다
    .get('/render/:key', (c) => c.json(taskOf(c.req.param('key'))))
    .put('/render/:key', query(z.object({at: z.coerce.number().int().min(0)})), async (c) => {
      receivePart(c.req.param('key'), c.req.valid('query').at, new Uint8Array(await c.req.arrayBuffer()));
      return c.json({ok: true});
    })
    .get('/media/:p/:kind/:id', inside({kind: z.enum(['asset', 'thumb', 'voice']), id: Id}), query(z.object({take: Id.optional(), v: z.string().optional()})), (c) => {
      const {p, kind, id} = c.req.valid('param'), range = c.req.header('range');
      if (kind === 'voice') return sendFile(voiceFile(p, id, c.req.valid('query').take), range);
      const found = readPart(p, 'media').media.find((m) => m.id === id), name = kind === 'thumb' ? found?.thumb : found?.file;
      if (!name) throw new AppError('not_found', '파일을 찾을 수 없습니다', '화면을 새로 고쳐 주세요.');
      return sendFile(path.join(projectDir(p), kind === 'thumb' ? 'thumbs' : 'assets', name), range);
    })
    .get('/voices/:speaker', zValidator('param', z.object({speaker: z.coerce.number().int().min(0).max(9)}), (r) => { if (!r.success) throw badInput(); }), async (c) => sendFile(await sample(c.req.valid('param').speaker), c.req.header('range')))
    // 내 글이나 이전 대본의 구조. AI를 부르지 않고 센다
    .post('/shape', body(z.union([z.strictObject({text: z.string().min(1).max(60_000)}), z.strictObject({project: ProjectId})])), (c) => {
      const json = c.req.valid('json');
      return c.json(shapeOf('text' in json ? json.text : textOfScript(readPart(json.project, 'script'))));
    })
    .get('/scripts', (c) => c.json(listProjects().flatMap((id) => {
      try { const text = textOfScript(readPart(id, 'script')); return text ? [{id, title: readProject(id).title, ...shapeOf(text)}] : []; } catch { return []; }
    })))
    .get('/template', (c) => c.json({template: readTemplate()}))
    .put('/template', body(Template), (c) => { writeTemplate(c.req.valid('json')); return c.json({template: readTemplate()}); })
    .put('/template/logo', async (c) => {
      if (Number(c.req.header('content-length') ?? Infinity) > 5 * 1024 * 1024) throw new AppError('bad_file', '파일이 너무 큽니다', '5MB보다 작은 이미지를 올려 주세요.');
      return c.json({file: await addLogo(Buffer.from(await c.req.arrayBuffer()))});
    })
    // p가 있으면 그 영상에 베껴 둔 로고다
    .get('/template/logo/:file', query(z.object({p: ProjectId.optional()})), (c) => sendFile(logoFile(c.req.param('file'), c.req.valid('query').p), c.req.header('range')))
    .get('/settings', async (c) => c.json({settings: readSettings(), pixabay: pixabayKey() !== null, voice: hasVoiceModel(), storage: await storage()}))
    .patch('/settings', body(SettingsPatch), (c) => {
      const settings = {...readSettings(), ...c.req.valid('json')};
      writeSettings(settings);
      return c.json({settings});
    })
    .put('/settings/pixabay', body(PixabayKey), (c) => { savePixabayKey(c.req.valid('json').key); return c.json({pixabay: true}); })
    .get('/usage', query(z.object({month: z.string().regex(/^\d{4}-(0[1-9]|1[0-2])$/).optional()})), (c) => {
      const titles = new Map(home().videos.map((v) => [v.id, v.title]));
      return c.json({...usageOf(c.req.valid('query').month ?? monthOf(new Date()), titles), now: monthOf(new Date())});
    })
    .get('/plan', (c) => c.json({plan: lastPlan()}))
    .post('/usage/refresh', async (c) => c.json({plan: await refreshPlan()}))
    .get('/events', (c) => streamSSE(c, async (stream) => {
      const send = (n: News) => void stream.writeSSE({data: JSON.stringify(n)});
      // 붙는 순간 지금 상태를 통째로 보낸다. 그래서 끊긴 사이의 알림을 따로 모아 두지 않는다
      send(news());
      const leave = listen(send), beat = setInterval(() => void stream.write(': \n\n'), 25_000);
      await new Promise<void>((done) => stream.onAbort(done));
      clearInterval(beat);
      leave();
    }))
    .all('*', () => { throw new AppError('not_found', '없는 주소입니다', '화면을 새로 고쳐 주세요.'); });
}
export type Api = ReturnType<typeof api>;

export function createApp(options: AppOptions) {
  const app = new Hono();
  app.use(gate(options.ports));
  app.onError((e, c) => {
    if (isFull(e)) return c.json({error: FULL.body}, FULL.status);
    if (!(e instanceof AppError) && !(e instanceof HTTPException && e.status < 500)) console.error(e);
    const known = e instanceof AppError ? e : e instanceof HTTPException && e.status < 500 ? badInput() : new AppError('broken', '작업실에서 오류가 났습니다', '다시 시도해 주세요. 계속되면 작업실을 껐다 켜 주세요.');
    return c.json({error: known.body}, known.status);
  });
  app.route('/api', api(options));
  app.use(serveStatic({root: DIST}));
  // 화면 안의 주소로 바로 열거나 새로 고쳐도 같은 화면이 나온다
  app.get('*', serveStatic({root: DIST, path: 'index.html'}));
  return app;
}
