import {createHash, randomInt} from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import {z} from 'zod';
import {Before, Asks, FilmFile, FIRST_SETTINGS, FIRST_TEMPLATE, Job, LENGTHS, Library, Media, Project, ProjectId, Research, Reviews, Scenes, Script, Settings, Template, VERSION, VoiceTakes,
  type Format,} from '../schema.ts';

export const ROOT = path.resolve(import.meta.dirname, '../..');
/** 검사는 임시 폴더로 한다 */
export const DATA = process.env.DATA_DIR ? path.resolve(process.env.DATA_DIR) : path.join(ROOT, 'data');
export const PROJECTS = path.join(DATA, 'projects');
const TRASH = path.join(DATA, 'trash'), TEMP = path.join(DATA, 'temp');

/* ───────── 오류 ───────── */

const STATUS = {
  bad_input: 400, blocked: 403, not_found: 404, busy: 409, changed: 409, not_ready: 409, newer_version: 409, bad_file: 415,
  claude_limit: 429, source_limit: 429, broken: 500,
} as const;
export type ErrorCode = keyof typeof STATUS;

/** 화면에 그대로 보이는 오류. 무슨 일인지(message)와 다음에 할 일(next)을 담는다 */
export class AppError extends Error {
  code: ErrorCode;
  next: string;
  /** 사용량이 다시 차오르는 때 */
  resetsAt: string | null;
  constructor(code: ErrorCode, message: string, next: string, resetsAt: string | null = null) {
    super(message);
    this.code = code;
    this.next = next;
    this.resetsAt = resetsAt;
  }
  get status() { return STATUS[this.code]; }
  get body() { return {code: this.code, message: this.message, next: this.next}; }
}

/** 디스크가 가득 차서 난 오류인가. ffmpeg는 글로만 알린다 */
export const isFull = (e: unknown): boolean => e === FULL || (e instanceof Error && ((e as NodeJS.ErrnoException).code === 'ENOSPC' || /ENOSPC|no space left on device/i.test(e.message) || isFull(e.cause)));
export const FULL = new AppError('broken', '디스크에 빈 공간이 없습니다', '필요 없는 파일을 지운 뒤 다시 시도해 주세요.');

/* ───────── 읽기와 쓰기 ───────── */

/** 윈도에서는 백신이나 탐색기가 파일을 잠깐 잡고 있으면 이름 바꾸기가 막힌다. 쉬었다 다시 한다 */
export function rename(from: string, to: string) {
  for (let wait = 5; ; wait *= 2) {
    try {
      return fs.renameSync(from, to);
    } catch (e) {
      if (wait > 700 || !['EPERM', 'EACCES', 'EBUSY'].includes((e as NodeJS.ErrnoException).code ?? '')) throw e;
      Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, wait);
    }
  }
}

/** 쓰다 멈춰도 반쪽 파일이 남지 않게 임시 파일에 쓰고 이름을 바꾼다. 읽고 고치고 쓰는 동안 다른 요청이 끼어들지 못하게 기다리지 않는 함수를 쓴다 */
export function writeText(file: string, text: string) {
  fs.mkdirSync(path.dirname(file), {recursive: true});
  try {
    fs.writeFileSync(`${file}.part`, text, {flush: true});
  } catch (e) {
    fs.rmSync(`${file}.part`, {force: true});
    throw e;
  }
  rename(`${file}.part`, file);
}
export const writeJson = (file: string, data: unknown) => writeText(file, JSON.stringify(data, null, 2) + '\n');

/** 저장한 파일을 읽는다. 없으면 null. 더 새로운 버전의 파일은 열지 않아 덮어쓰는 일도 없다 */
function readSaved<T extends z.ZodType>(file: string, shape: T): z.infer<T> | null {
  if (!fs.existsSync(file)) return null;
  let data: unknown;
  try {
    data = JSON.parse(fs.readFileSync(file, 'utf8'));
  } catch {
    throw new AppError('broken', `${path.basename(file)} 파일을 읽을 수 없습니다`, '폴더를 열어 파일을 확인해 주세요. 백업이 있으면 되돌려 주세요.');
  }
  const version = z.object({v: z.number()}).safeParse(data);
  if (version.success && version.data.v > VERSION) throw new AppError('newer_version', '더 새로운 버전에서 만든 영상입니다', '이 사이트를 최신 버전으로 바꾼 뒤 열어 주세요.');
  const parsed = shape.safeParse(data);
  if (!parsed.success) {
    console.error(`${file}\n${z.prettifyError(parsed.error)}`);
    throw new AppError('broken', `${path.basename(file)} 파일의 내용이 올바르지 않습니다`, '폴더를 열어 파일을 확인해 주세요. 백업이 있으면 되돌려 주세요.');
  }
  return parsed.data;
}

export const sha256 = (data: string | Buffer) => createHash('sha256').update(data).digest('hex');
/** 만들 때 본 것의 지문. 무엇을 넣는지는 docs/11의 "다시 확인" 표를 따른다 */
export const print = (...parts: unknown[]) => sha256(JSON.stringify(parts)).slice(0, 16);

/* ───────── 영상 폴더 ───────── */

const now = () => new Date().toISOString();
const isFolder = (dir: string) => fs.statSync(dir, {throwIfNoEntry: false})?.isDirectory() ?? false;
/** 우리가 만든 영상 폴더만. 시험 영상처럼 이름이 다른 폴더는 보지 않고 손대지 않는다 */
const foldersIn = (dir: string) => (isFolder(dir) ? fs.readdirSync(dir, {withFileTypes: true}).filter((f) => f.isDirectory() && ProjectId.safeParse(f.name).success).map((f) => f.name) : []);

/** 영상 폴더의 자리. 번호의 모양이 다르거나 폴더가 없으면 오류다 */
export function projectDir(id: string) {
  const dir = path.join(PROJECTS, ProjectId.safeParse(id).success ? id : '');
  if (dir === PROJECTS || !isFolder(dir)) throw new AppError('not_found', '프로젝트 폴더를 찾을 수 없습니다', '폴더를 옮겼다면 data\\projects 안으로 되돌려 주세요.');
  return dir;
}

export function readProject(id: string): Project {
  const project = readSaved(path.join(projectDir(id), 'project.json'), Project);
  if (!project) throw new AppError('broken', 'project.json 파일이 없습니다', '폴더를 열어 파일을 확인해 주세요. 백업이 있으면 되돌려 주세요.');
  return project;
}
/** 디스크가 가득 차 쓰지 못한 작업의 상태. 이것이 없으면 실패한 작업이 계속 도는 것으로 보인다 */
const unsaved = new Map<string, Job>();
export const readJob = (id: string) => unsaved.get(id) ?? readSaved(path.join(projectDir(id), 'job.json'), Job);
export function writeJob(id: string, job: Job) {
  try {
    writeJson(path.join(projectDir(id), 'job.json'), job);
    unsaved.delete(id);
  } catch (e) {
    if (!isFull(e)) throw e;
    unsaved.set(id, structuredClone(job));
  }
}
/** 마지막으로 만든 영상의 기록. 영상 파일이 없으면 만든 적이 없는 것이다 */
export const readFilm = (id: string) => (fs.existsSync(path.join(projectDir(id), 'render/film.mp4')) ? readSaved(path.join(projectDir(id), 'render/film.json'), FilmFile) : null);
/** 영상 한 편의 나머지 자료. 파일이 없으면 빈 것으로 시작한다 */
const PARTS = {research: Research, script: Script, asks: Asks, scenes: Scenes, media: Media, voice: VoiceTakes, reviews: Reviews};
type Parts = {[K in keyof typeof PARTS]: z.infer<(typeof PARTS)[K]>};
const EMPTY: Parts = {
  research: {v: VERSION, from: null, status: 'ok', premise: null, pages: [], searches: [], materials: [], last_card: 0, directions: [], missing: [], notes: []},
  script: {v: VERSION, titles: [], promise: '', outline_from: null, from: null, sections: [], template: null, lines: [], last_line: 0, missing: [], notes: []},
  asks: {v: VERSION, sources: 'auto', reference_ok: false, keep_picked: true, asks: [], questions: []},
  scenes: {v: VERSION, scenes: []}, media: {v: VERSION, media: []}, voice: {v: VERSION, lines: []}, reviews: {v: VERSION, script: null, scenes: null},
};
const readPartIn = <K extends keyof Parts>(dir: string, name: K) => (readSaved(path.join(dir, `${name}.json`), PARTS[name]) ?? structuredClone(EMPTY[name])) as Parts[K];
export const readPart = <K extends keyof Parts>(id: string, name: K) => readPartIn(projectDir(id), name);
/** 읽고 고치고 쓰기를 한 번에 끝낸다. 그 사이에 다른 요청이 끼어들지 못한다 */
export function editPart<K extends keyof Parts>(id: string, name: K, change: (old: Parts[K]) => Partial<Parts[K]>): Parts[K] {
  const old = readPart(id, name), next = PARTS[name].parse({...old, ...change(old)}) as Parts[K];
  writeJson(path.join(projectDir(id), `${name}.json`), next);
  return next;
}
const beforeNow = (id: string): Before => {
  const {title, confirmed} = readProject(id);
  return {v: VERSION, title, confirmed: confirmed.script, script: readPart(id, 'script'), scenes: readPart(id, 'scenes'), voice: readPart(id, 'voice'), reviews: readPart(id, 'reviews')};
};
const writeBefore = (id: string, before: Before) => writeJson(path.join(projectDir(id), 'history', `before-${now().replace(/[:.]/g, '-')}.json`), before);
/** 대본을 통째로 바꾸기 전의 것을 남긴다 */
export function keepBefore(id: string) {
  const before = beforeNow(id), last = readBefore(id);
  // 구성만 새로 만든 뒤에 대본을 쓰면 구성을 바꾸기 전으로 되돌아가야 한다
  if (last && print(last.script.lines, last.voice.lines) === print(before.script.lines, before.voice.lines)) return;
  writeBefore(id, before);
}
/** 앞의 것과 맞바꾼다 */
export function swapBefore(id: string) {
  const old = readBefore(id);
  if (!old) throw new AppError('not_found', '이전 대본이 없습니다', '지금 대본은 그대로 있습니다.');
  writeBefore(id, beforeNow(id));
  // 지운 음성 파일은 되돌릴 수 없다
  const dir = path.join(projectDir(id), 'voice'), here = (file: string) => fs.existsSync(path.join(dir, file));
  const voice = old.voice.lines.map((v) => ({...v, takes: v.takes.filter((t) => here(t.file))})).filter((v) => here(v.out.file) && v.takes.some((t) => t.id === v.take));
  editPart(id, 'script', () => old.script);
  editPart(id, 'scenes', () => old.scenes);
  editPart(id, 'voice', () => ({lines: voice}));
  editPart(id, 'reviews', () => old.reviews);
  patchProject(id, {title: old.title, confirmed: {...readProject(id).confirmed, script: old.confirmed}});
}

/** 가장 나중에 남겨 둔 것의 이름. 바뀌었으면 대본이 통째로 바뀐 것이다 */
export function lastBefore(id: string) {
  const dir = path.join(projectDir(id), 'history');
  return (fs.existsSync(dir) ? fs.readdirSync(dir) : []).filter((f) => f.startsWith('before-')).sort().at(-1) ?? null;
}
export function readBefore(id: string) {
  const last = lastBefore(id);
  return last ? readSaved(path.join(projectDir(id), 'history', last), Before) : null;
}

export const readProjectTemplate = (id: string) => readSaved(path.join(projectDir(id), 'template.json'), Template) ?? FIRST_TEMPLATE;

export const listProjects = () => foldersIn(PROJECTS);
export const titleFrom = (topic: string) => topic.trim().slice(0, 100).trim() || '새 영상';

function newId() {
  const d = new Date(), day = `${d.getFullYear()}${String(d.getMonth() + 1).padStart(2, '0')}${String(d.getDate()).padStart(2, '0')}`;
  for (;;) {
    const id = `${day}-${Array.from({length: 4}, () => 'abcdefghijkmnpqrstuvwxyz23456789'[randomInt(32)]).join('')}`;
    if (![PROJECTS, TRASH, TEMP].some((dir) => fs.existsSync(path.join(dir, id)))) return id;
  }
}

/** 만들다 꺼져도 반쪽 폴더가 목록에 나오지 않게 temp에서 다 만든 뒤 옮긴다 */
function moveIn(id: string) {
  fs.mkdirSync(PROJECTS, {recursive: true});
  rename(path.join(TEMP, id), path.join(PROJECTS, id));
}

export function createProject(topic: string, format: Format): Project {
  const id = newId(), at = now(), dir = path.join(TEMP, id);
  const project: Project = {
    v: VERSION, id, created: at, updated: at, title: titleFrom(topic), topic: topic.trim(), detail: '',
    original: null, understood: null, suggestions: [], format, target_seconds: LENGTHS[format][0]!, style: {name: 'story', pace: 'mid'},
    direction: null, pasted: false, voice: readSettings().voice, confirmed: {script: null, asks: null, watched: null}, publish: null,
  };
  writeJson(path.join(dir, 'project.json'), project);
  // 나중에 템플릿을 바꿔도 전에 만든 영상은 그대로이게 베껴 둔다
  const template = readTemplate(), logo = template.logo.file && path.join(LOGOS, template.logo.file), kept = logo && fs.existsSync(logo) ? template : {...template, logo: {...template.logo, kind: template.logo.kind === 'image' ? ('none' as const) : template.logo.kind, file: null}};
  writeJson(path.join(dir, 'template.json'), kept);
  if (logo && kept.logo.file) fs.copyFileSync(logo, path.join(dir, kept.logo.file));
  moveIn(id);
  return project;
}

export function patchProject(id: string, patch: Partial<Omit<Project, 'v' | 'id' | 'created' | 'updated'>>): Project {
  const old = readProject(id), next: Project = {...old, ...patch, updated: now()};
  if (patch.topic !== undefined && patch.title === undefined && old.title === titleFrom(old.topic)) next.title = titleFrom(patch.topic);
  if (patch.format && patch.target_seconds === undefined && !LENGTHS[patch.format].includes(next.target_seconds)) next.target_seconds = LENGTHS[patch.format][0]!;
  const parsed = Project.safeParse(next);
  if (!parsed.success) throw new AppError('bad_input', parsed.error.issues[0]!.message, '입력한 내용을 확인해 주세요.');
  writeJson(path.join(projectDir(id), 'project.json'), parsed.data);
  return parsed.data;
}

export async function copyProject(id: string): Promise<Project> {
  const old = readProject(id), copy = newId(), dir = path.join(TEMP, copy), at = now();
  const project: Project = {...old, id: copy, created: at, updated: at, title: `${old.title.slice(0, 96)} 복사본`};
  try {
    await fs.promises.cp(projectDir(id), dir, {recursive: true});
    writeJson(path.join(dir, 'project.json'), project);
    moveIn(copy);
  } catch (e) {
    fs.rmSync(dir, {recursive: true, force: true});
    throw e;
  }
  return project;
}

function move(from: string, to: string) {
  if (fs.existsSync(to)) throw new AppError('changed', '같은 번호의 폴더가 이미 있습니다', '폴더를 열어 둘 중 하나를 다른 곳으로 옮겨 주세요.');
  fs.mkdirSync(path.dirname(to), {recursive: true});
  try {
    rename(from, to);
  } catch {
    throw new AppError('busy', '다른 프로그램이 이 폴더의 파일을 쓰고 있습니다', '열어 둔 폴더나 영상을 닫고 다시 시도해 주세요.');
  }
}
export function trashProject(id: string) {
  move(projectDir(id), path.join(TRASH, id));
  forget(id);
}
export function restoreProject(id: string) {
  if (!foldersIn(TRASH).includes(id)) throw new AppError('not_found', '휴지통에 없는 영상입니다', '화면을 새로 고쳐 주세요.');
  move(path.join(TRASH, id), path.join(PROJECTS, id));
}
export const listTrash = () => foldersIn(TRASH).map((id) => ({id, title: titleOf(path.join(TRASH, id)) ?? id}));

function titleOf(dir: string) {
  try { return readSaved(path.join(dir, 'project.json'), Project)?.title ?? null; } catch { return null; }
}

/** 서버를 켤 때 한 번. 만들다 만 폴더를 치운다 */
export const clearTemp = () => fs.rmSync(TEMP, {recursive: true, force: true});

/** 폴더 하나의 크기(바이트) */
async function sizeOf(dir: string): Promise<number> {
  let total = 0;
  for (const f of await fs.promises.readdir(dir, {withFileTypes: true}).catch(() => [])) {
    const at = path.join(dir, f.name);
    total += f.isDirectory() ? await sizeOf(at) : ((await fs.promises.stat(at).catch(() => null))?.size ?? 0);
  }
  return total;
}
export async function storage() {
  const ids = listProjects();
  let bytes = 0;
  for (const id of ids) bytes += await sizeOf(path.join(PROJECTS, id));
  const inside = path.relative(ROOT, PROJECTS);
  return {folder: inside.startsWith('..') ? PROJECTS : inside, videos: ids.length, bytes, trash: listTrash()};
}

/* ───────── data 바로 아래의 파일 ───────── */

const SETTINGS = path.join(DATA, 'settings.json'), LIBRARY = path.join(DATA, 'library.json');
export const readSettings = () => readSaved(SETTINGS, Settings) ?? FIRST_SETTINGS;
export const writeSettings = (settings: Settings) => writeJson(SETTINGS, settings);
export const readTemplate = () => readSaved(path.join(DATA, 'template.json'), Template) ?? FIRST_TEMPLATE;

const LOGOS = path.join(DATA, 'logo');
/** 로고 이미지의 자리. 영상마다 베껴 둔 것이 있으면 그 폴더에서 찾는다 */
export function logoFile(name: string, id?: string) {
  const file = path.join(id ? projectDir(id) : LOGOS, z.string().regex(/^[0-9a-f]{16}-\d+x\d+\.(png|jpg)$/).safeParse(name).success ? name : '없음');
  if (!fs.existsSync(file)) throw new AppError('not_found', '로고 이미지를 찾을 수 없습니다', '로고 이미지를 다시 올려 주세요.');
  return file;
}
export function saveLogo(bytes: Buffer, {width, height, kind}: {width: number; height: number; kind: 'png' | 'jpg'}) {
  const name = `${sha256(bytes).slice(0, 16)}-${width}x${height}.${kind}`;
  fs.mkdirSync(LOGOS, {recursive: true});
  fs.writeFileSync(path.join(LOGOS, name), bytes);
  return name;
}
/** 새 영상부터 쓴다. 전에 만든 영상은 저마다의 template.json과 로고를 가지고 있다 */
export function writeTemplate(template: Template) {
  if (template.logo.file) logoFile(template.logo.file);
  if (template.logo.kind === 'image' && !template.logo.file) throw new AppError('bad_input', '로고 이미지가 없습니다', '이미지를 올리거나 로고를 텍스트로 바꿔 주세요.');
  writeJson(path.join(DATA, 'template.json'), template);
  for (const name of fs.existsSync(LOGOS) ? fs.readdirSync(LOGOS) : []) if (name !== template.logo.file) fs.rmSync(path.join(LOGOS, name), {force: true});
}

const readLibrary = () => readSaved(LIBRARY, Library) ?? {v: VERSION, videos: {}};
/** 지금 있는 영상을 적어 두고, 전에 있었는데 폴더가 없어진 영상을 돌려준다 */
export function lostVideos(present: {id: string; title: string}[]) {
  const library = readLibrary(), old = library.videos;
  const fresh = present.filter(({id, title}) => old[id]?.title !== title);
  if (fresh.length) writeJson(LIBRARY, {...library, videos: {...old, ...Object.fromEntries(fresh.map(({id, title}) => [id, {title, seen: now()}]))}});
  const here = new Set(listProjects());
  return Object.entries(old).filter(([id]) => !here.has(id)).map(([id, {title}]) => ({id, title}));
}
export function forget(id: string) {
  const library = readLibrary();
  if (!(id in library.videos)) return;
  delete library.videos[id];
  writeJson(LIBRARY, library);
}

/* ───────── API 키 ───────── */

const ENV = process.env.ENV_FILE ? path.resolve(process.env.ENV_FILE) : path.join(ROOT, '.env');
const readEnv = () => (fs.existsSync(ENV) ? fs.readFileSync(ENV, 'utf8') : '');
const KEY_LINE = /^[ \t]*PIXABAY_API_KEY[ \t]*=[ \t]*(.*?)[ \t]*$/m;
/** 이 값은 Pixabay에 보내는 요청에만 쓴다. 화면, 기록, 오류에 넣지 않는다 */
export const pixabayKey = () => KEY_LINE.exec(readEnv())?.[1]?.replace(/^(["'])(.*)\1$/, '$2') || null;
/** 다른 줄은 그대로 두고 이 키의 줄만 바꾼다 */
export function savePixabayKey(key: string) {
  const text = readEnv(), line = `PIXABAY_API_KEY=${key}`;
  writeText(ENV, KEY_LINE.test(text) ? text.replace(KEY_LINE, () => line) : `${text}${text && !text.endsWith('\n') ? '\n' : ''}${line}\n`);
}

/* ───────── 예비 방식(make)이 읽는 폴더 ───────── */

/** 영상 폴더 하나를 통째로 읽는다. data 밖의 표본도 같은 양식이다 */
export function loadProject(folder: string) {
  const dir = path.resolve(folder), part = <K extends keyof Parts>(name: K) => readPartIn(dir, name), project = readSaved(path.join(dir, 'project.json'), Project);
  if (!project) throw new Error(`${dir}에 project.json이 없습니다`);
  return {dir, project, template: readSaved(path.join(dir, 'template.json'), Template) ?? FIRST_TEMPLATE, research: part('research'), script: part('script'), scenes: part('scenes'), media: part('media'), voice: part('voice')};
}
export type Loaded = ReturnType<typeof loadProject>;
